import * as THREE from 'three';
import type { RunnerAnimState, SkinId } from '../contracts/index.js';
import type { AssetStats } from './modelLoader.js';
import { cloneModelSharingGeometry } from './modelLoader.js';

export interface SkinVisualPreset {
  id: SkinId;
  label: string;
  accentHex: string;
  skinTintHex: number;
  skinRoughness: number;
  skinEmissiveHex: number;
  skinEmissiveIntensity: number;
  hatOffset: { x: number; y: number; z: number };
  hatTiltZ: number;
  hatTiltX: number;
}

export const SKIN_VISUAL_PRESETS: Record<SkinId, SkinVisualPreset> = {
  naiwa_default: {
    id: 'naiwa_default',
    label: '经典奶蛙',
    accentHex: '#6ee7b7',
    skinTintHex: 0xffffff,
    skinRoughness: 0.59,
    skinEmissiveHex: 0x000000,
    skinEmissiveIntensity: 0,
    hatOffset: { x: 0, y: 0, z: 0 },
    hatTiltZ: 0,
    hatTiltX: 0,
  },
  naiwa_muscle: {
    id: 'naiwa_muscle',
    label: '铁血猛蛙',
    accentHex: '#fb7185',
    skinTintHex: 0xffcf99,
    skinRoughness: 0.48,
    skinEmissiveHex: 0x220c04,
    skinEmissiveIntensity: 0.1,
    hatOffset: { x: 0, y: 0.008, z: -0.003 },
    hatTiltZ: 0.04,
    hatTiltX: -0.02,
  },
  naiwa_cute: {
    id: 'naiwa_cute',
    label: '萌系奶蛙',
    accentHex: '#fcd34d',
    skinTintHex: 0xfff3e0,
    skinRoughness: 0.64,
    skinEmissiveHex: 0x2e1a12,
    skinEmissiveIntensity: 0.12,
    hatOffset: { x: -0.008, y: 0.005, z: 0.002 },
    hatTiltZ: -0.055,
    hatTiltX: 0.015,
  },
  naiwa_masked: {
    id: 'naiwa_masked',
    label: '夜行蒙面蛙',
    accentHex: '#38bdf8',
    skinTintHex: 0xb8cbe0,
    skinRoughness: 0.46,
    skinEmissiveHex: 0x06283a,
    skinEmissiveIntensity: 0.16,
    hatOffset: { x: 0, y: 0.007, z: -0.002 },
    hatTiltZ: 0.015,
    hatTiltX: -0.025,
  },
};

/**
 * Builds an elliptical headband/visor band hugging the `naiwa_v9.glb` crown cleanly
 * (centered at `headAnchor` relative origin `(0, 0, 0)` where `+Z` faces forward).
 */
function buildCrownBandGeometry(
  rx: number,
  rz: number,
  height: number,
  radialSegments: number,
  thetaStart = 0,
  thetaLength = Math.PI * 2,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const halfH = height * 0.5;

  for (let iy = 0; iy <= 1; iy += 1) {
    const y = iy === 0 ? -halfH : halfH;
    for (let it = 0; it <= radialSegments; it += 1) {
      const u = it / radialSegments;
      const th = thetaStart + u * thetaLength;
      positions.push(Math.sin(th) * rx, y, Math.cos(th) * rz);
      uvs.push(u, iy);
    }
  }

  const stride = radialSegments + 1;
  for (let it = 0; it < radialSegments; it += 1) {
    const i00 = it;
    const i10 = it + 1;
    const i01 = stride + it;
    const i11 = stride + it + 1;
    indices.push(i00, i10, i01, i10, i11, i01);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

export interface SharedSkinAssets {
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  muscleHeadbandGeom: THREE.BufferGeometry;
  muscleRibbonGeom: THREE.BufferGeometry;
  sunglassLensGeom: THREE.BufferGeometry;
  sunglassFrameGeom: THREE.BufferGeometry;
  sunglassBridgeGeom: THREE.BufferGeometry;
  sunglassArmGeom: THREE.BufferGeometry;
  bowWingGeom: THREE.BufferGeometry;
  bowKnotGeom: THREE.BufferGeometry;
  bowTailGeom: THREE.BufferGeometry;
  visorBandGeom: THREE.BufferGeometry;
  visorStripGeom: THREE.BufferGeometry;
  sensorDotGeom: THREE.BufferGeometry;
  crimsonMat: THREE.MeshStandardMaterial;
  matteBlackMat: THREE.MeshStandardMaterial;
  glassLensMat: THREE.MeshStandardMaterial;
  pastelPinkMat: THREE.MeshStandardMaterial;
  pastelCreamMat: THREE.MeshStandardMaterial;
  ninjaDarkMat: THREE.MeshStandardMaterial;
  cyanGlowMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

/**
 * Shared lightweight geometry & material bank for the 4 clean `naiwa_v9.glb` variants.
 * Zero rigid neck collars, zero chest bands, zero snout masks blocking native morph expressions!
 */
export function createSharedSkinAssets(_bodyTemplate?: THREE.Object3D): SharedSkinAssets {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackGeom = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Measured at scaled y=1.352 on naiwa_v9.glb: crown rx≈0.123, rz≈0.126 around z=0.036
  const muscleHeadbandGeom = trackGeom(buildCrownBandGeometry(0.128, 0.132, 0.022, 30));
  const muscleRibbonGeom = trackGeom(new THREE.BoxGeometry(0.022, 0.008, 0.115));

  // Sleek subtle athletic shades sitting 4mm ahead of eye dome (z_scaled max=0.193, blush y=1.261)
  const sunglassLensGeom = trackGeom(new THREE.BoxGeometry(0.072, 0.036, 0.006));
  const sunglassFrameGeom = trackGeom(new THREE.BoxGeometry(0.079, 0.042, 0.005));
  const sunglassBridgeGeom = trackGeom(new THREE.BoxGeometry(0.048, 0.008, 0.007));
  const sunglassArmGeom = trackGeom(new THREE.BoxGeometry(0.006, 0.008, 0.11));

  // Cute pink side hairbow attached cleanly beside the Santa hat brim
  const bowWingGeom = trackGeom(new THREE.SphereGeometry(0.036, 12, 10));
  const bowKnotGeom = trackGeom(new THREE.SphereGeometry(0.016, 10, 8));
  const bowTailGeom = trackGeom(new THREE.BoxGeometry(0.018, 0.056, 0.007));

  // Minimal tactical forehead visor strip above the eyes (no snout mask, no collar!)
  const visorBandGeom = trackGeom(buildCrownBandGeometry(0.129, 0.133, 0.02, 30));
  const visorStripGeom = trackGeom(
    buildCrownBandGeometry(0.133, 0.137, 0.008, 22, -Math.PI * 0.36, Math.PI * 0.72),
  );
  const sensorDotGeom = trackGeom(new THREE.SphereGeometry(0.008, 8, 8));

  const crimsonMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xe11d48,
      emissive: 0x4c0519,
      emissiveIntensity: 0.22,
      roughness: 0.5,
      metalness: 0.04,
      side: THREE.DoubleSide,
    }),
  );
  const matteBlackMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.28,
      metalness: 0.62,
    }),
  );
  const glassLensMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x09111f,
      roughness: 0.1,
      metalness: 0.85,
      transparent: true,
      opacity: 0.56,
    }),
  );
  const pastelPinkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xf9a8d4,
      emissive: 0x831843,
      emissiveIntensity: 0.16,
      roughness: 0.58,
      metalness: 0,
      side: THREE.DoubleSide,
    }),
  );
  const pastelCreamMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      roughness: 0.64,
      metalness: 0,
    }),
  );
  const ninjaDarkMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x111827,
      roughness: 0.52,
      metalness: 0.24,
      side: THREE.DoubleSide,
    }),
  );
  const cyanGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.0,
      roughness: 0.18,
      metalness: 0.3,
      side: THREE.DoubleSide,
    }),
  );

  return {
    geometries,
    materials,
    muscleHeadbandGeom,
    muscleRibbonGeom,
    sunglassLensGeom,
    sunglassFrameGeom,
    sunglassBridgeGeom,
    sunglassArmGeom,
    bowWingGeom,
    bowKnotGeom,
    bowTailGeom,
    visorBandGeom,
    visorStripGeom,
    sensorDotGeom,
    crimsonMat,
    matteBlackMat,
    glassLensMat,
    pastelPinkMat,
    pastelCreamMat,
    ninjaDarkMat,
    cyanGlowMat,
    dispose: () => {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

export interface SkinAccessoryRig {
  root: THREE.Group;
  groups: Record<SkinId, THREE.Group>;
  santaHatSlot: THREE.Group;
  applySkin(skinId: SkinId): void;
  setHatEnabled(enabled: boolean): void;
  update(elapsedSec: number, skinId: SkinId, animState: RunnerAnimState, isSprinting?: boolean): void;
}

/**
 * Mounts a `SkinAccessoryRig` directly onto the cloned `head` bone when available
 * using the exact measured `naiwaV9.headInfo.headBoneAttachment` transform so hat &
 * head accessories follow every bone animation seamlessly, or falls back cleanly
 * to `bodyPivot` at `stats.headAnchor`.
 */
export function attachRigToHeadBone(
  rigRoot: THREE.Object3D,
  modelRoot: THREE.Object3D,
  bodyPivot: THREE.Object3D,
  stats: AssetStats,
  isV9Rig: boolean,
): boolean {
  rigRoot.removeFromParent();
  if (isV9Rig) {
    const headBone = modelRoot.getObjectByName(stats.headBoneName || 'head');
    if (headBone) {
      const att = stats.headBoneAttachment;
      rigRoot.position.set(
        att.localPositionUnscaled.x,
        att.localPositionUnscaled.y,
        att.localPositionUnscaled.z,
      );
      rigRoot.rotation.set(
        att.localRotationEulerXYZRad[0],
        att.localRotationEulerXYZRad[1],
        att.localRotationEulerXYZRad[2],
      );
      rigRoot.scale.setScalar(att.localScaleToPreserveWorldSize);
      headBone.add(rigRoot);
      return true;
    }
  }

  rigRoot.position.set(stats.headAnchor.x, stats.headAnchor.y, stats.headAnchor.z);
  rigRoot.rotation.set(0, 0, 0);
  rigRoot.scale.setScalar(1);
  bodyPivot.add(rigRoot);
  return false;
}

/**
 * Creates a clean head-anchored accessory rig centered at `headAnchor` (scaled meters, +Z forward).
 */
export function createSkinAccessoryRig(
  santaHatTemplate: THREE.Object3D,
  _stats: AssetStats,
  shared: SharedSkinAssets,
): SkinAccessoryRig {
  const root = new THREE.Group();
  root.name = 'SkinAccessories';

  const santaHatSlot = new THREE.Group();
  santaHatSlot.name = 'SantaHatSlot';
  const hatClone = cloneModelSharingGeometry(santaHatTemplate);
  hatClone.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  santaHatSlot.add(hatClone);
  root.add(santaHatSlot);

  // --- 1. Classic Default ("经典奶蛙") — pure v9 golden frog + Santa hat ---
  const defaultGroup = new THREE.Group();
  defaultGroup.name = 'Skin_default';
  root.add(defaultGroup);

  // --- 2. Muscle ("铁血猛蛙") — sleek red forehead headband + subtle dark sunglasses ---
  const muscleGroup = new THREE.Group();
  muscleGroup.name = 'Skin_muscle';

  const headband = new THREE.Mesh(shared.muscleHeadbandGeom, shared.crimsonMat);
  headband.position.set(0, -0.004, 0.003);
  muscleGroup.add(headband);

  const ribbonPivot = new THREE.Group();
  ribbonPivot.position.set(0, -0.004, -0.129);
  const ribbonL = new THREE.Mesh(shared.muscleRibbonGeom, shared.crimsonMat);
  ribbonL.position.set(-0.018, -0.006, -0.056);
  ribbonL.rotation.set(0.24, 0.22, 0);
  const ribbonR = new THREE.Mesh(shared.muscleRibbonGeom, shared.crimsonMat);
  ribbonR.position.set(0.018, -0.006, -0.056);
  ribbonR.rotation.set(0.30, -0.22, 0);
  ribbonPivot.add(ribbonL, ribbonR);
  muscleGroup.add(ribbonPivot);

  // Relative to headAnchor (0, 1.356, 0.033): eye center (0, 1.303, 0.197) -> (0, -0.053, 0.164)
  const shades = new THREE.Group();
  shades.position.set(0, -0.053, 0.164);
  for (const side of [-1, 1]) {
    const lens = new THREE.Mesh(shared.sunglassLensGeom, shared.glassLensMat);
    lens.position.set(side * 0.073, 0, -0.003);
    lens.rotation.y = side * -0.22;
    shades.add(lens);

    const frame = new THREE.Mesh(shared.sunglassFrameGeom, shared.matteBlackMat);
    frame.position.set(side * 0.073, 0, -0.006);
    frame.rotation.y = side * -0.22;
    shades.add(frame);

    const arm = new THREE.Mesh(shared.sunglassArmGeom, shared.matteBlackMat);
    arm.position.set(side * 0.116, 0.004, -0.062);
    arm.rotation.y = side * -0.14;
    shades.add(arm);
  }
  const bridge = new THREE.Mesh(shared.sunglassBridgeGeom, shared.matteBlackMat);
  bridge.position.set(0, 0.007, 0.004);
  shades.add(bridge);
  muscleGroup.add(shades);
  root.add(muscleGroup);

  // --- 3. Cute ("萌系奶蛙") — dainty pink side hairbow beside Santa hat brim (no neck ring!) ---
  const cuteGroup = new THREE.Group();
  cuteGroup.name = 'Skin_cute';

  const bow = new THREE.Group();
  bow.position.set(0.116, 0.009, 0.044);
  bow.rotation.set(0.14, -0.34, -0.44);
  const bowWingL = new THREE.Mesh(shared.bowWingGeom, shared.pastelPinkMat);
  bowWingL.position.set(-0.030, 0, 0);
  bowWingL.scale.set(1.0, 0.68, 0.42);
  const bowWingR = new THREE.Mesh(shared.bowWingGeom, shared.pastelPinkMat);
  bowWingR.position.set(0.030, 0, 0);
  bowWingR.scale.set(1.0, 0.68, 0.42);
  const bowKnot = new THREE.Mesh(shared.bowKnotGeom, shared.pastelCreamMat);
  const bowTailL = new THREE.Mesh(shared.bowTailGeom, shared.pastelPinkMat);
  bowTailL.position.set(-0.015, -0.034, -0.004);
  bowTailL.rotation.z = 0.24;
  const bowTailR = new THREE.Mesh(shared.bowTailGeom, shared.pastelCreamMat);
  bowTailR.position.set(0.015, -0.034, -0.004);
  bowTailR.rotation.z = -0.24;
  bow.add(bowWingL, bowWingR, bowKnot, bowTailL, bowTailR);
  cuteGroup.add(bow);
  root.add(cuteGroup);

  // --- 4. Masked ("夜行蒙面蛙") — minimal tactical forehead visor above eyes (NO collar/snout mask!) ---
  const maskedGroup = new THREE.Group();
  maskedGroup.name = 'Skin_masked';

  const visorBand = new THREE.Mesh(shared.visorBandGeom, shared.ninjaDarkMat);
  visorBand.position.set(0, -0.005, 0.003);
  maskedGroup.add(visorBand);

  const visorStrip = new THREE.Mesh(shared.visorStripGeom, shared.cyanGlowMat);
  visorStrip.position.set(0, -0.005, 0.003);
  maskedGroup.add(visorStrip);

  for (const side of [-1, 1]) {
    const dot = new THREE.Mesh(shared.sensorDotGeom, shared.cyanGlowMat);
    dot.position.set(side * 0.118, -0.005, 0.056);
    maskedGroup.add(dot);
  }
  root.add(maskedGroup);

  const groups: Record<SkinId, THREE.Group> = {
    naiwa_default: defaultGroup,
    naiwa_muscle: muscleGroup,
    naiwa_cute: cuteGroup,
    naiwa_masked: maskedGroup,
  };

  let hatEnabled = true;

  const applySkin = (skinId: SkinId): void => {
    const preset = SKIN_VISUAL_PRESETS[skinId];
    for (const [id, grp] of Object.entries(groups)) {
      grp.visible = id === skinId;
    }
    santaHatSlot.visible = hatEnabled;
    santaHatSlot.position.set(preset.hatOffset.x, preset.hatOffset.y, preset.hatOffset.z);
    santaHatSlot.rotation.set(preset.hatTiltX, 0, preset.hatTiltZ);
  };

  const setHatEnabled = (enabled: boolean): void => {
    hatEnabled = enabled;
    santaHatSlot.visible = enabled;
  };

  const update = (
    elapsedSec: number,
    skinId: SkinId,
    animState: RunnerAnimState,
    isSprinting = false,
  ): void => {
    const highEnergy = isSprinting || animState === 'laugh' || animState === 'stumble';
    const windSpeed = isSprinting ? 15 : highEnergy ? 11 : animState === 'walk' ? 5 : animState === 'idle' ? 2.5 : 8;
    const windAmp = isSprinting ? 0.24 : highEnergy ? 0.17 : animState === 'idle' ? 0.04 : 0.10;

    if (skinId === 'naiwa_muscle') {
      ribbonPivot.rotation.x = Math.sin(elapsedSec * windSpeed) * windAmp;
      ribbonPivot.rotation.y = Math.cos(elapsedSec * windSpeed * 0.7) * windAmp * 0.55;
    } else if (skinId === 'naiwa_cute') {
      bow.rotation.z = -0.44 + Math.sin(elapsedSec * windSpeed * 0.65) * (windAmp * 0.45);
    }
  };

  applySkin('naiwa_default');

  return {
    root,
    groups,
    santaHatSlot,
    applySkin,
    setHatEnabled,
    update,
  };
}
