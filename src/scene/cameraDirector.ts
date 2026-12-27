import { PerspectiveCamera, Vector3 } from 'three';
import type { CameraFocusTarget, CameraMode } from '../contracts/index.js';
import {
  getDistanceFromOvalSpine,
  getTrackNormalOutward,
  getTrackPoint,
  getTrackProgressNearPoint,
  getTrackTangent,
  getTrackTangentNearPoint,
  LANE_WIDTH,
  normalizeProgress,
  TRACK_INNER_RADIUS,
  TRACK_PERIMETER,
  TRACK_SEGMENTS,
} from './trackMath.js';

export interface CameraDirector {
  setMode(mode: CameraMode): void;
  getMode(): CameraMode;
  setFocusTarget(target: CameraFocusTarget | null): void;
  setPackAnchor(position: Vector3 | null): void;
  setTeamHeroActive(active: boolean): void;
  updateAspect(width: number, height: number): void;
  getFocusCenter(out?: Vector3): Vector3;
  update(dt: number, elapsedSec: number): void;
  snap(): void;
}

/**
 * Smooth virtual camera director tuned for 9:16 portrait livestream framing.
 *
 * Key invariant: runners jog forward along +tangent facing straight ahead, so the camera
 * always positions itself on the FRONT side (+arc ahead along the track spine) looking back
 * along the track — showcasing cute faces, eyes, Santa hats, cream bellies, and labels!
 */
export function createCameraDirector(camera: PerspectiveCamera): CameraDirector {
  let mode: CameraMode = 'auto';
  let focusTarget: CameraFocusTarget | null = null;
  let packAnchor: Vector3 | null = null;
  let teamHeroActive = false;
  let portraitMode = true;
  let wasSingleFocus = false;

  const desiredPos = new Vector3(-13.8, 2.55, 10.6);
  const desiredLook = new Vector3(-15.3, 1.05, -2.5);
  const currentPos = desiredPos.clone();
  const currentLook = desiredLook.clone();

  const tmpTrackPt = new Vector3();
  const tmpTangent = new Vector3();
  const tmpNormal = new Vector3();
  const tmpFocus = new Vector3();

  // Initialize camera immediately to the hero wide portrait shot.
  camera.position.copy(currentPos);
  camera.lookAt(currentLook);

  const computeTargetPose = (elapsedSec: number) => {
    // 1. Dynamic single/team gift focus takes immediate priority when provided!
    if (focusTarget) {
      tmpFocus.copy(focusTarget.position);
      getTrackTangentNearPoint(tmpFocus, tmpTangent);
      const progress = getTrackProgressNearPoint(tmpFocus);
      const isOnCurve =
        (progress >= TRACK_SEGMENTS.s1End && progress < TRACK_SEGMENTS.c1End) ||
        progress >= TRACK_SEGMENTS.s2End;

      const focusDist = getDistanceFromOvalSpine(tmpFocus.x, tmpFocus.z);
      const focusLane = Math.max(0.5, Math.min(4.5, (focusDist - TRACK_INNER_RADIUS) / LANE_WIDTH - 0.5));

      if (focusTarget.mode === 'single') {
        // Centered ~13°–18° front-3/4 hero closeup on the inner turf side (safely inside fenceR=19.55),
        // locked strictly onto tmpFocus so the spotlight hero stays dead-center (X ~ 50%) unclipped!
        const aheadArc = portraitMode ? 5.1 : 4.3;
        const camProgress = normalizeProgress(progress + aheadArc / TRACK_PERIMETER);
        getTrackPoint(camProgress, focusLane, desiredPos);
        getTrackNormalOutward(camProgress, tmpNormal);
        const sideOffset = isOnCurve ? -0.95 : -1.15;
        desiredPos.addScaledVector(tmpNormal, sideOffset);
        desiredPos.y = portraitMode ? 1.28 : 1.2;

        if (focusTarget.lookAt) {
          desiredLook.copy(focusTarget.lookAt);
          if (desiredLook.y < 0.35) desiredLook.y = Math.max(0.84, tmpFocus.y + 0.86);
        } else {
          desiredLook.set(tmpFocus.x, Math.max(0.84, tmpFocus.y + 0.86), tmpFocus.z);
        }
      } else {
        // Follow the oval curve along arc-length so packs on curved sections stay dead-center horizontally.
        const isHeroTeam = teamHeroActive || mode === 'team_hero';
        const aheadArc = isHeroTeam ? (portraitMode ? 9.8 : 8.6) : portraitMode ? 10.6 : 9.4;
        const camProgress = normalizeProgress(progress + aheadArc / TRACK_PERIMETER);
        const camLane = isOnCurve ? 2.5 : Math.max(1.5, Math.min(3.5, focusLane));
        getTrackPoint(camProgress, camLane, desiredPos);
        getTrackNormalOutward(camProgress, tmpNormal);

        const sideOffset = isOnCurve
          ? Math.sin(elapsedSec * 0.34) * 0.32
          : isHeroTeam
            ? Math.sin(elapsedSec * 0.42) * 0.55 - 0.25
            : Math.sin(elapsedSec * 0.28) * 0.65 - 0.35;

        desiredPos.addScaledVector(tmpNormal, sideOffset);
        desiredPos.y = isHeroTeam ? (portraitMode ? 1.72 : 1.58) : mode === 'low_puddle' ? 0.56 : 2.38;

        desiredLook.set(tmpFocus.x, isHeroTeam ? 1.05 : 0.96, tmpFocus.z);
        if (!isOnCurve) {
          desiredLook.addScaledVector(tmpTangent, -0.45);
        }
      }

      clampCameraSafe(desiredPos);
      return;
    }

    // 2. No explicit gift focus -> follow the live moving runner pack around the entire 360° oval!
    // Runners approach along +tangent, so position the camera ahead (+arc) looking back at the pack.
    const activeShot: CameraMode = teamHeroActive
      ? 'team_hero'
      : mode === 'auto'
        ? pickAutoShot(elapsedSec)
        : mode;

    const anchorProgress = packAnchor
      ? getTrackProgressNearPoint(packAnchor)
      : TRACK_SEGMENTS.heroMidProgress;
    const isOnCurve =
      (anchorProgress >= TRACK_SEGMENTS.s1End && anchorProgress < TRACK_SEGMENTS.c1End) ||
      anchorProgress >= TRACK_SEGMENTS.s2End;

    getTrackPoint(anchorProgress, 2.5, tmpTrackPt);
    getTrackTangent(anchorProgress, 2.5, tmpTangent);
    getTrackNormalOutward(anchorProgress, tmpNormal);

    // Subtle organic handheld sway so live stream never looks rigidly frozen.
    const swayX = Math.sin(elapsedSec * 0.31) * 0.28;
    const swayY = Math.sin(elapsedSec * 0.47) * 0.06;

    const lookCenter = packAnchor ? tmpFocus.copy(packAnchor) : tmpTrackPt;
    const curveCenterScale = isOnCurve ? 0.35 : 1.0;

    switch (activeShot) {
      case 'low_puddle': {
        // Low wet-track puddle-skimming tracking shot ahead of the moving pack!
        const aheadArc = portraitMode ? 9.8 : 8.6;
        const camProgress = normalizeProgress(anchorProgress + aheadArc / TRACK_PERIMETER);
        getTrackPoint(camProgress, 2.5, desiredPos);
        getTrackNormalOutward(camProgress, tmpNormal);
        desiredPos.addScaledVector(tmpNormal, (-1.15 + swayX * 0.7) * curveCenterScale);
        desiredPos.y = 0.56 + swayY * 0.5;
        desiredLook.set(lookCenter.x, 1.0, lookCenter.z);
        if (!isOnCurve) desiredLook.addScaledVector(tmpTangent, -1.4);
        break;
      }
      case 'closeup': {
        // Front-3/4 dolly tracking closeup keeping hats & nicknames below the top-left HUD.
        const aheadArc = portraitMode ? 6.5 : 5.75;
        const camProgress = normalizeProgress(anchorProgress + aheadArc / TRACK_PERIMETER);
        getTrackPoint(camProgress, 2.5, desiredPos);
        getTrackNormalOutward(camProgress, tmpNormal);
        desiredPos.addScaledVector(tmpNormal, (-0.75 + swayX * 0.45) * curveCenterScale);
        desiredPos.y = 1.48 + swayY * 0.45;
        desiredLook.set(lookCenter.x, 0.82, lookCenter.z);
        if (!isOnCurve) desiredLook.addScaledVector(tmpTangent, -0.35);
        break;
      }
      case 'team_hero': {
        // Symmetrical low-wide heroic angle centered across all 6 lanes following the moving squad.
        const aheadArc = portraitMode ? 9.8 : 8.6;
        const camProgress = normalizeProgress(anchorProgress + aheadArc / TRACK_PERIMETER);
        getTrackPoint(camProgress, 2.5, desiredPos);
        getTrackNormalOutward(camProgress, tmpNormal);
        desiredPos.addScaledVector(tmpNormal, Math.sin(elapsedSec * 0.45) * 0.35);
        desiredPos.y = 1.66 + swayY * 0.6;
        desiredLook.set(lookCenter.x, 1.06, lookCenter.z);
        if (!isOnCurve) desiredLook.addScaledVector(tmpTangent, -0.6);
        break;
      }
      case 'wide':
      default: {
        // Dynamic ~38° front-3/4 diagonal pack shot inspired by the "马克操" video:
        // Shows cute deadpan faces AND the FULL high-knee / front-kick / rear-kick leg arcs!
        const aheadArc = portraitMode ? 8.2 : 7.4;
        const camProgress = normalizeProgress(anchorProgress + aheadArc / TRACK_PERIMETER);
        getTrackPoint(camProgress, 2.5, desiredPos);
        getTrackNormalOutward(camProgress, tmpNormal);
        const sideDiag = isOnCurve ? -3.6 : -4.4 - (mode === 'auto' ? Math.sin(elapsedSec * 0.24) * 0.65 : swayX);
        desiredPos.addScaledVector(tmpNormal, sideDiag);
        desiredPos.y = (portraitMode ? 1.95 : 1.85) + swayY;
        desiredLook.set(lookCenter.x, 0.94, lookCenter.z);
        if (!isOnCurve) desiredLook.addScaledVector(tmpTangent, -0.8);
        break;
      }
    }

    clampCameraSafe(desiredPos);
  };

  const pickAutoShot = (elapsedSec: number): CameraMode => {
    // Smooth 24-second editorial cycle: 11s hero wide -> 7s low wet puddle reflection -> 6s close front-3/4.
    const cycle = ((elapsedSec % 24) + 24) % 24;
    if (cycle < 11) return 'wide';
    if (cycle < 18) return 'low_puddle';
    return 'closeup';
  };

  const clampCameraSafe = (p: Vector3) => {
    p.y = Math.max(0.36, Math.min(8.5, p.y));
    // Keep camera inside perimeter buildings.
    p.x = Math.max(-28.5, Math.min(22.5, p.x));
    p.z = Math.max(-29.0, Math.min(31.5, p.z));
  };

  return {
    setMode(nextMode: CameraMode) {
      mode = nextMode;
    },
    getMode(): CameraMode {
      return mode;
    },
    setFocusTarget(target: CameraFocusTarget | null) {
      focusTarget = target
        ? {
            position: target.position.clone(),
            lookAt: target.lookAt ? target.lookAt.clone() : undefined,
            mode: target.mode,
          }
        : null;
    },
    setPackAnchor(position: Vector3 | null) {
      if (!position) {
        packAnchor = null;
        return;
      }
      if (!packAnchor) {
        packAnchor = position.clone();
      } else {
        packAnchor.copy(position);
      }
    },
    setTeamHeroActive(active: boolean) {
      teamHeroActive = active;
    },
    updateAspect(width: number, height: number) {
      const w = Math.max(1, width);
      const h = Math.max(1, height);
      const aspect = w / h;
      portraitMode = aspect < 0.85;
      camera.aspect = aspect;
      // Vertical FOV tuned for 9:16 portrait (56°) vs landscape desktop testing (46°).
      camera.fov = portraitMode ? 56 : 46;
      camera.updateProjectionMatrix();
    },
    getFocusCenter(out = new Vector3()): Vector3 {
      return out.copy(currentLook);
    },
    update(dt: number, elapsedSec: number) {
      computeTargetPose(elapsedSec);
      const isSingle = focusTarget?.mode === 'single';
      const cutToSingle =
        isSingle && (!wasSingleFocus || currentLook.distanceTo(desiredLook) > 1.8);
      wasSingleFocus = isSingle;

      const lambdaPos = isSingle ? 11.0 : 4.2;
      const lambdaLook = isSingle ? 24.0 : 5.2;
      const clampedDt = Math.min(0.1, Math.max(0, dt));
      const aPos = cutToSingle ? 1.0 : 1 - Math.exp(-lambdaPos * clampedDt);
      const aLook = cutToSingle ? 1.0 : 1 - Math.exp(-lambdaLook * clampedDt);

      currentPos.lerp(desiredPos, aPos);
      currentLook.lerp(desiredLook, aLook);

      camera.position.copy(currentPos);
      camera.lookAt(currentLook);
    },
    snap() {
      computeTargetPose(0);
      currentPos.copy(desiredPos);
      currentLook.copy(desiredLook);
      camera.position.copy(currentPos);
      camera.lookAt(currentLook);
    },
  };
}
