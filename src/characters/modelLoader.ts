import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/examples/jsm/utils/SkeletonUtils.js';
import {
  ANIMATION_CLIP_NAMES,
  type AnimationClipName,
  type SkinId,
  type SkinVariant,
} from '../contracts/index.js';

export interface HeadBoneAttachment {
  localPositionUnscaled: { x: number; y: number; z: number };
  localRotationEulerXYZRad: [number, number, number];
  localScaleToPreserveWorldSize: number;
}

export interface AssetStats {
  headAnchor: { x: number; y: number; z: number };
  headAnchorY: number;
  headCrownRadiusX: number;
  headCrownRadiusZ: number;
  eyeTopY: number;
  headTopY: number;
  scaleToTargetHeight: number;
  scaledGroundOffsetY: number;
  headBoneName: string;
  headBoneAttachment: HeadBoneAttachment;
  eggRadius: number;
  eggHeight: number;
  isFallback: boolean;
}

export const DEFAULT_ASSET_STATS: AssetStats = {
  // Derived from public/models/stats.json `naiwaV9` (raw height 1.609 m -> scaled 1.40 m, minY=0, +Z forward)
  headAnchor: { x: 0, y: 1.356, z: 0.033 },
  headAnchorY: 1.356,
  headCrownRadiusX: 0.115,
  headCrownRadiusZ: 0.114,
  eyeTopY: 1.3469,
  headTopY: 1.4,
  scaleToTargetHeight: 0.87010566,
  scaledGroundOffsetY: -0.005221,
  headBoneName: 'head',
  headBoneAttachment: {
    localPositionUnscaled: { x: 0, y: -0.012926, z: 0.272431 },
    localRotationEulerXYZRad: [Math.PI / 2, 0, 0],
    localScaleToPreserveWorldSize: 1.149286,
  },
  eggRadius: 0.21,
  eggHeight: 0.42,
  isFallback: true,
};

export type ClassifiedAnimationClips = Record<AnimationClipName, THREE.AnimationClip | null>;

export interface LoadedNaiwaAsset {
  template: THREE.Group;
  animations: THREE.AnimationClip[];
  classifiedClips: ClassifiedAnimationClips;
  hasSkeletalClips: boolean;
  hasMorphTargets: boolean;
  isV9Rig: boolean;
  modelScale: number;
  modelOffsetY: number;
  stats: AssetStats;
  isFallback: boolean;
  modelUrl: string;
}

export interface LoadedPropAsset {
  template: THREE.Group;
  isFallback: boolean;
  modelUrl: string;
}

export interface LoadedAssetsBundle {
  baseFrog: LoadedNaiwaAsset;
  skinModels: Partial<Record<SkinId, LoadedNaiwaAsset>>;
  santaHat: LoadedPropAsset;
  naidanEgg: LoadedPropAsset;
  stats: AssetStats;
}

export interface ModelLoaderOptions {
  baseModelUrl?: string;
  santaHatUrl?: string;
  eggUrl?: string;
  statsUrl?: string;
  skins?: SkinVariant[];
}

export interface MaterialRuleReport {
  meshCount: number;
  vertexColoredMeshes: number;
  solidColorMeshes: number;
  blushMeshes: string[];
  skinMeshes: string[];
}

const DEFAULT_BASE_MODEL_URL = '/models/naiwa_v9.glb?v=9';
const DEFAULT_SANTA_HAT_URL = '/models/santa_hat.glb';
const DEFAULT_EGG_URL = '/models/naidan_egg.glb';
const DEFAULT_STATS_URL = '/models/stats.json';

interface RawStatsJson {
  headAnchorY?: number;
  headAnchor?: { x?: number; y?: number; z?: number };
  scaleToTargetHeight?: number;
  scaledGroundOffsetY?: number;
  naiwaV9?: {
    scaleToTargetHeight?: number;
    scaledGroundOffsetY?: number;
    headInfo?: {
      eyeTopY_scaled?: number;
      headTopY_scaled?: number;
      headAnchorY?: number;
      headAnchor?: { x?: number; y?: number; z?: number };
      crownSpanX_atAnchor_scaled?: number;
      crownSpanZ_atAnchor_scaled?: number;
      headBoneName?: string;
      headBoneAttachment?: {
        localPositionUnscaled?: { x?: number; y?: number; z?: number };
        localRotationEulerXYZRad?: [number, number, number];
        localScaleToPreserveWorldSize?: number;
      };
    };
  };
  naiwa?: {
    headInfo?: {
      eyeTopY?: number;
      headTopY?: number;
      headAnchorY?: number;
      headAnchor?: { x?: number; y?: number; z?: number };
      headCrownRadiusX?: number;
      headCrownRadiusZ?: number;
    };
  };
  naidanEgg?: {
    dimensions?: {
      height?: number;
      approxRadiusXZ?: number;
    };
  };
}

function emptyClassifiedClips(): ClassifiedAnimationClips {
  return {
    idle: null,
    walk: null,
    run: null,
    stifle: null,
    laugh: null,
    palm_fist: null,
    stumble: null,
  };
}

function parseAssetStats(raw: RawStatsJson): AssetStats {
  const v9 = raw.naiwaV9;
  const v9Head = v9?.headInfo;
  const legacyHead = raw.naiwa?.headInfo;

  const rawAnchor = v9Head?.headAnchor ?? raw.headAnchor ?? legacyHead?.headAnchor;
  const headAnchorY =
    typeof v9Head?.headAnchorY === 'number'
      ? v9Head.headAnchorY
      : typeof raw.headAnchorY === 'number'
        ? raw.headAnchorY
        : typeof legacyHead?.headAnchorY === 'number'
          ? legacyHead.headAnchorY
          : DEFAULT_ASSET_STATS.headAnchor.y;

  const scaleToTargetHeight =
    typeof v9?.scaleToTargetHeight === 'number' && v9.scaleToTargetHeight > 0
      ? v9.scaleToTargetHeight
      : typeof raw.scaleToTargetHeight === 'number' && raw.scaleToTargetHeight > 0
        ? raw.scaleToTargetHeight
        : DEFAULT_ASSET_STATS.scaleToTargetHeight;

  const scaledGroundOffsetY =
    typeof v9?.scaledGroundOffsetY === 'number'
      ? v9.scaledGroundOffsetY
      : typeof raw.scaledGroundOffsetY === 'number'
        ? raw.scaledGroundOffsetY
        : DEFAULT_ASSET_STATS.scaledGroundOffsetY;

  const rawAttach = v9Head?.headBoneAttachment;
  const rawAttachPos = rawAttach?.localPositionUnscaled;
  const rawAttachRot = rawAttach?.localRotationEulerXYZRad;

  const headBoneAttachment: HeadBoneAttachment = {
    localPositionUnscaled: {
      x:
        typeof rawAttachPos?.x === 'number'
          ? rawAttachPos.x
          : DEFAULT_ASSET_STATS.headBoneAttachment.localPositionUnscaled.x,
      y:
        typeof rawAttachPos?.y === 'number'
          ? rawAttachPos.y
          : DEFAULT_ASSET_STATS.headBoneAttachment.localPositionUnscaled.y,
      z:
        typeof rawAttachPos?.z === 'number'
          ? rawAttachPos.z
          : DEFAULT_ASSET_STATS.headBoneAttachment.localPositionUnscaled.z,
    },
    localRotationEulerXYZRad:
      Array.isArray(rawAttachRot) &&
      rawAttachRot.length === 3 &&
      rawAttachRot.every((v) => typeof v === 'number')
        ? [rawAttachRot[0], rawAttachRot[1], rawAttachRot[2]]
        : [...DEFAULT_ASSET_STATS.headBoneAttachment.localRotationEulerXYZRad],
    localScaleToPreserveWorldSize:
      typeof rawAttach?.localScaleToPreserveWorldSize === 'number' &&
      rawAttach.localScaleToPreserveWorldSize > 0
        ? rawAttach.localScaleToPreserveWorldSize
        : 1 / scaleToTargetHeight,
  };

  const eggHeight = raw.naidanEgg?.dimensions?.height ?? DEFAULT_ASSET_STATS.eggHeight;
  const eggRadius =
    raw.naidanEgg?.dimensions?.approxRadiusXZ ?? Math.max(0.16, eggHeight * 0.42);

  return {
    headAnchor: {
      x: typeof rawAnchor?.x === 'number' ? rawAnchor.x : DEFAULT_ASSET_STATS.headAnchor.x,
      y: typeof rawAnchor?.y === 'number' ? rawAnchor.y : headAnchorY,
      z: typeof rawAnchor?.z === 'number' ? rawAnchor.z : DEFAULT_ASSET_STATS.headAnchor.z,
    },
    headAnchorY,
    headCrownRadiusX:
      typeof v9Head?.crownSpanX_atAnchor_scaled === 'number'
        ? v9Head.crownSpanX_atAnchor_scaled * 0.5
        : legacyHead?.headCrownRadiusX ?? DEFAULT_ASSET_STATS.headCrownRadiusX,
    headCrownRadiusZ:
      typeof v9Head?.crownSpanZ_atAnchor_scaled === 'number'
        ? v9Head.crownSpanZ_atAnchor_scaled * 0.5
        : legacyHead?.headCrownRadiusZ ?? DEFAULT_ASSET_STATS.headCrownRadiusZ,
    eyeTopY: v9Head?.eyeTopY_scaled ?? legacyHead?.eyeTopY ?? DEFAULT_ASSET_STATS.eyeTopY,
    headTopY: v9Head?.headTopY_scaled ?? legacyHead?.headTopY ?? DEFAULT_ASSET_STATS.headTopY,
    scaleToTargetHeight,
    scaledGroundOffsetY,
    headBoneName: v9Head?.headBoneName ?? DEFAULT_ASSET_STATS.headBoneName,
    headBoneAttachment,
    eggRadius,
    eggHeight,
    isFallback: false,
  };
}

function isStandardMaterial(mat: THREE.Material): mat is THREE.MeshStandardMaterial {
  return mat instanceof THREE.MeshStandardMaterial;
}

function isBlushMaterial(mat: THREE.Material): boolean {
  const matName = mat.name || '';
  const lower = matName.toLowerCase();
  return (
    matName.includes('憋笑红晕') ||
    matName.includes('红晕') ||
    lower.includes('blush') ||
    Boolean(mat.transparent) ||
    Boolean(mat.userData?.isBlushLayer)
  );
}

/**
 * Inspects every mesh primitive individually and enforces `naiwa_v9.glb` vertex-color + blush rules:
 * - `奶蛙 · 憋笑红晕` (`BLEND`, `COLOR_0: VEC4`): MUST stay `transparent: true`, `depthWrite: false`,
 *   `vertexColors: true`, `color: 0xffffff`, `isNaiwaSkin = false`, `renderOrder = 2`, NO shadow casting!
 * - `奶蛙 · 原片配色` (`OPAQUE`, `COLOR_0: VEC4`): `vertexColors: true`, `color: 0xffffff`,
 *   `roughness: 0.59`, `metalness: 0`, `isNaiwaSkin = true`, casts/receives shadows!
 * - Legacy static meshes (`Eye`/`Pupil`/`Mouth`) remain safely supported.
 */
export function applyVertexColorMaterialRules(
  root: THREE.Object3D,
  options?: {
    skinRoughness?: number;
    castShadow?: boolean;
    receiveShadow?: boolean;
    doubleSide?: boolean;
  },
): MaterialRuleReport {
  const skinRoughness = options?.skinRoughness ?? 0.59;
  const castShadow = options?.castShadow ?? true;
  const receiveShadow = options?.receiveShadow ?? true;
  const doubleSide = options?.doubleSide ?? true;

  const report: MaterialRuleReport = {
    meshCount: 0,
    vertexColoredMeshes: 0,
    solidColorMeshes: 0,
    blushMeshes: [],
    skinMeshes: [],
  };

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    report.meshCount += 1;

    const geom = obj.geometry;
    const hasColorAttr = Boolean(geom && geom.getAttribute('color'));
    const lowerObjName = (obj.name || '').toLowerCase();
    const rawObjName = obj.name || '';
    const materials = Array.isArray(obj.material) ? obj.material : [obj.material];

    let allBlush = materials.length > 0;
    const updatedMats = materials.map((rawMat) => {
      const mat = rawMat.clone();
      const rawMatName = mat.name || '';
      const lowerMatName = rawMatName.toLowerCase();
      const blush = isBlushMaterial(mat);
      if (!blush) allBlush = false;

      if (blush) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.vertexColors = hasColorAttr;
        mat.side = THREE.DoubleSide;
        mat.opacity = 1;
        mat.userData.isNaiwaSkin = false;
        mat.userData.isBlushLayer = true;
        if (hasColorAttr) {
          report.vertexColoredMeshes += 1;
        } else {
          report.solidColorMeshes += 1;
        }
        if (isStandardMaterial(mat)) {
          mat.color.setHex(0xffffff);
          mat.roughness = skinRoughness;
          mat.metalness = 0;
        }
        report.blushMeshes.push(obj.name || rawMatName || 'blush_mesh');
        mat.needsUpdate = true;
        return mat;
      }

      const isMouth = lowerMatName.includes('mouth');
      const isEye = lowerObjName.includes('eye') || lowerMatName.includes('iris');
      const isPupil = lowerObjName.includes('pupil') || lowerMatName.includes('pupil');
      const isV9Primary =
        rawMatName.includes('原片配色') ||
        rawObjName.includes('奶蛙') ||
        lowerMatName.includes('primary');
      const isSkin =
        isV9Primary ||
        lowerMatName.includes('golden skin') ||
        (lowerObjName.includes('naiwa_body') && !isMouth && !isEye && !isPupil);

      if (hasColorAttr) {
        mat.vertexColors = true;
        report.vertexColoredMeshes += 1;
        if (isStandardMaterial(mat) && !isMouth) {
          mat.color.setHex(0xffffff);
        }
      } else {
        mat.vertexColors = false;
        report.solidColorMeshes += 1;
      }

      if (doubleSide) {
        mat.side = THREE.DoubleSide;
      }

      if (isStandardMaterial(mat)) {
        if (isSkin) {
          mat.roughness = skinRoughness;
          mat.metalness = 0;
          mat.userData.isNaiwaSkin = true;
          mat.userData.isBlushLayer = false;
          report.skinMeshes.push(obj.name || rawMatName || 'skin_mesh');
        } else if (isEye) {
          mat.roughness = Math.min(mat.roughness, 0.36);
          mat.metalness = 0;
        } else if (isPupil) {
          mat.roughness = Math.min(mat.roughness, 0.25);
          mat.metalness = 0;
        } else if (isMouth) {
          mat.roughness = Math.max(mat.roughness, 0.85);
          mat.metalness = 0;
        }
      }

      mat.needsUpdate = true;
      return mat;
    });

    if (allBlush) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = 2;
      obj.userData.isBlushLayer = true;
    } else {
      obj.castShadow = castShadow;
      obj.receiveShadow = receiveShadow;
      obj.userData.isBlushLayer = false;
    }

    obj.material = Array.isArray(obj.material) ? updatedMats : updatedMats[0];
  });

  return report;
}

const CLIP_KEYWORD_MAP: Record<AnimationClipName, readonly string[]> = {
  idle: ['idle', 'stand', 'rest'],
  walk: ['walk', 'stroll'],
  run: ['run', 'jog', 'sprint', 'running'],
  stifle: ['stifle', 'hold_laugh', '憋笑'],
  laugh: ['laugh', 'bengbuzhu', 'silly dance', '狂笑', '大笑'],
  palm_fist: ['palm_fist', 'salute', '抱拳'],
  stumble: ['stumble', 'trip', 'fall', '绊倒'],
};

/**
 * Classifies all 7 embedded `naiwa_v9.glb` animation clips cleanly by exact name first,
 * with safe partial keyword fallbacks for custom rigs.
 */
export function classifyAnimationClips(clips: THREE.AnimationClip[]): ClassifiedAnimationClips {
  const result = emptyClassifiedClips();

  for (const name of ANIMATION_CLIP_NAMES) {
    const exact = clips.find((c) => c.name.trim().toLowerCase() === name);
    if (exact) {
      result[name] = exact;
      continue;
    }
    const keywords = CLIP_KEYWORD_MAP[name];
    let matched: THREE.AnimationClip | null = null;
    for (const kw of keywords) {
      const byExact = clips.find((c) => c.name.trim().toLowerCase() === kw);
      if (byExact) {
        matched = byExact;
        break;
      }
    }
    if (!matched) {
      for (const kw of keywords) {
        const byPartial = clips.find((c) => c.name.toLowerCase().includes(kw));
        if (byPartial) {
          matched = byPartial;
          break;
        }
      }
    }
    result[name] = matched;
  }

  return result;
}

/**
 * Clones a loaded Object3D tree while SHARING all BufferGeometry references across instances.
 * Uses `SkeletonUtils.clone` for SkinnedMeshes (preserving independent bones + `morphTargetInfluences`)
 * and keeps transparent blush layers non-shadow-casting at `renderOrder = 2`.
 */
export function cloneModelSharingGeometry(template: THREE.Object3D): THREE.Group {
  let hasSkinned = false;
  template.traverse((n) => {
    if ((n as THREE.SkinnedMesh).isSkinnedMesh) {
      hasSkinned = true;
    }
  });
  const clone = hasSkinned ? cloneSkeleton(template) : template.clone(true);
  clone.traverse((node) => {
    if (node instanceof THREE.Mesh) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      const isTransparentOnly =
        Boolean(node.userData?.isBlushLayer) ||
        (mats.length > 0 && mats.every((m) => isBlushMaterial(m)));

      if (isTransparentOnly) {
        node.castShadow = false;
        node.receiveShadow = false;
        node.renderOrder = 2;
        node.userData.isBlushLayer = true;
      } else {
        node.castShadow = true;
        node.receiveShadow = true;
      }
      if ((node as THREE.SkinnedMesh).isSkinnedMesh) {
        node.frustumCulled = false;
      }
    }
  });
  if (clone instanceof THREE.Group) return clone;
  const wrapper = new THREE.Group();
  wrapper.add(clone);
  return wrapper;
}

/**
 * Builds a crisp procedural golden frog fallback (~1.40 m tall, feet at Y=0, facing +Z).
 */
export function createProceduralFrogFallback(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'Naiwa_ProceduralFallback';

  const skinMat = new THREE.MeshStandardMaterial({
    name: 'Naiwa golden skin',
    color: 0xfad22d,
    roughness: 0.59,
    metalness: 0,
  });
  skinMat.userData.isNaiwaSkin = true;

  const bellyMat = new THREE.MeshStandardMaterial({
    name: 'Naiwa belly',
    color: 0xfff8dc,
    roughness: 0.72,
    metalness: 0,
  });

  const brownMat = new THREE.MeshStandardMaterial({
    name: 'Naiwa pads',
    color: 0x6b5231,
    roughness: 0.7,
    metalness: 0,
  });

  const irisMat = new THREE.MeshStandardMaterial({
    name: 'Olive irises',
    color: 0x7ea149,
    roughness: 0.36,
    metalness: 0,
  });

  const pupilMat = new THREE.MeshStandardMaterial({
    name: 'Deep green pupils',
    color: 0x102810,
    roughness: 0.22,
    metalness: 0,
  });

  const torso = new THREE.Mesh(new THREE.SphereGeometry(0.35, 18, 16), skinMat);
  torso.name = 'Naiwa_Body_Torso';
  torso.position.set(0, 0.72, 0);
  torso.scale.set(1.0, 1.12, 1.0);
  root.add(torso);

  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.28, 14, 12), bellyMat);
  belly.position.set(0, 0.72, 0.14);
  belly.scale.set(0.95, 0.96, 0.72);
  root.add(belly);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.14, 16, 14), skinMat);
  head.name = 'Naiwa_Body_Head';
  head.position.set(0, 1.28, 0.04);
  head.scale.set(0.95, 0.92, 1.0);
  root.add(head);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 0.36, 14), skinMat);
  neck.position.set(0, 1.1, 0.02);
  root.add(neck);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.036, 10, 10), irisMat);
    eye.name = side < 0 ? 'Eye.L' : 'Eye.R';
    eye.position.set(side * 0.072, 1.32, 0.158);
    root.add(eye);

    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.017, 8, 8), pupilMat);
    pupil.name = side < 0 ? 'Pupil.L' : 'Pupil.R';
    pupil.position.set(side * 0.078, 1.324, 0.184);
    root.add(pupil);

    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.26, 6, 8), skinMat);
    arm.position.set(side * 0.34, 0.79, 0.06);
    arm.rotation.z = side * 0.65;
    arm.rotation.x = 0.55;
    root.add(arm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), brownMat);
    hand.position.set(side * 0.16, 0.74, 0.31);
    hand.scale.set(1.2, 0.85, 0.7);
    root.add(hand);

    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.048, 0.42, 10), skinMat);
    leg.position.set(side * 0.18, 0.24, 0.0);
    root.add(leg);

    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.06, 0.22), brownMat);
    foot.position.set(side * 0.18, 0.03, 0.04);
    root.add(foot);
  }

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  return root;
}

/**
 * Builds a procedural Santa hat fallback with origin at bottom center of brim.
 */
export function createProceduralSantaHatFallback(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'SantaHat_Fallback';

  const whiteMat = new THREE.MeshStandardMaterial({
    name: 'Santa_Fluffy_White',
    color: 0xf4f2eb,
    roughness: 0.92,
    metalness: 0,
  });
  const redMat = new THREE.MeshStandardMaterial({
    name: 'Santa_Velvet_Red',
    color: 0xc81e24,
    roughness: 0.76,
    metalness: 0,
  });

  const brim = new THREE.Mesh(new THREE.TorusGeometry(0.118, 0.034, 10, 20), whiteMat);
  brim.rotation.x = Math.PI / 2;
  brim.position.y = 0.032;
  root.add(brim);

  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.112, 0.28, 16), redMat);
  cone.position.set(0, 0.17, -0.02);
  cone.rotation.x = -0.22;
  root.add(cone);

  const pom = new THREE.Mesh(new THREE.SphereGeometry(0.038, 10, 10), whiteMat);
  pom.position.set(0, 0.285, -0.095);
  root.add(pom);

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  return root;
}

/**
 * Builds a procedural cute yellow Naidan egg (~0.42 m tall, centered at origin).
 */
export function createProceduralEggFallback(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'NaidanEgg_Fallback';

  const yellowMat = new THREE.MeshStandardMaterial({
    name: 'Naidan_Yellow',
    color: 0xfcd34d,
    roughness: 0.42,
    metalness: 0,
  });
  const eyeMat = new THREE.MeshStandardMaterial({
    name: 'Naidan_Eye_Black',
    color: 0x18181b,
    roughness: 0.16,
    metalness: 0,
  });
  const beakMat = new THREE.MeshStandardMaterial({
    name: 'Naidan_Beak_Orange',
    color: 0xf97316,
    roughness: 0.36,
    metalness: 0,
  });

  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.165, 16, 14), yellowMat);
  shell.scale.set(0.97, 1.27, 0.97);
  root.add(shell);

  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), eyeMat);
    eye.position.set(side * 0.056, 0.035, 0.148);
    root.add(eye);
  }

  const beak = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.011, 6, 10, Math.PI), beakMat);
  beak.position.set(0, -0.008, 0.155);
  beak.rotation.x = Math.PI;
  root.add(beak);

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.receiveShadow = true;
    }
  });

  return root;
}

async function fetchStatsJson(statsUrl: string): Promise<AssetStats> {
  if (typeof fetch !== 'function') {
    return { ...DEFAULT_ASSET_STATS };
  }
  try {
    const res = await fetch(statsUrl, { cache: 'no-cache' });
    if (!res.ok) return { ...DEFAULT_ASSET_STATS };
    const json = (await res.json()) as RawStatsJson;
    return parseAssetStats(json);
  } catch {
    return { ...DEFAULT_ASSET_STATS };
  }
}

function loadGltf(loader: GLTFLoader, url: string): Promise<GLTF> {
  return new Promise((resolve, reject) => {
    loader.load(url, resolve, undefined, reject);
  });
}

function detectMorphTargets(root: THREE.Object3D): boolean {
  let found = false;
  root.traverse((obj) => {
    if (found) return;
    if (
      obj instanceof THREE.Mesh &&
      obj.morphTargetDictionary &&
      Object.keys(obj.morphTargetDictionary).length > 0
    ) {
      found = true;
    }
  });
  return found;
}

async function loadNaiwaModel(
  loader: GLTFLoader,
  url: string,
  stats: AssetStats,
): Promise<LoadedNaiwaAsset> {
  try {
    const gltf = await loadGltf(loader, url);
    const template = gltf.scene;
    applyVertexColorMaterialRules(template, {
      skinRoughness: 0.59,
      castShadow: true,
      receiveShadow: true,
      doubleSide: true,
    });
    const animations = gltf.animations ?? [];
    const classifiedClips = classifyAnimationClips(animations);
    const hasSkeletalClips = ANIMATION_CLIP_NAMES.some((k) => Boolean(classifiedClips[k]));
    const hasMorphTargets = detectMorphTargets(template);
    const isV9Rig =
      url.toLowerCase().includes('naiwa_v9') ||
      Boolean(template.getObjectByName(stats.headBoneName)) ||
      Boolean(classifiedClips.laugh && classifiedClips.palm_fist) ||
      hasMorphTargets;

    return {
      template,
      animations,
      classifiedClips,
      hasSkeletalClips,
      hasMorphTargets,
      isV9Rig,
      modelScale: isV9Rig ? stats.scaleToTargetHeight : 1,
      modelOffsetY: isV9Rig ? stats.scaledGroundOffsetY : 0,
      stats,
      isFallback: false,
      modelUrl: url,
    };
  } catch (err) {
    console.warn(`[characters/modelLoader] Failed to load "${url}", using procedural frog fallback.`, err);
    return {
      template: createProceduralFrogFallback(),
      animations: [],
      classifiedClips: emptyClassifiedClips(),
      hasSkeletalClips: false,
      hasMorphTargets: false,
      isV9Rig: false,
      modelScale: 1,
      modelOffsetY: 0,
      stats: { ...stats, isFallback: true },
      isFallback: true,
      modelUrl: url,
    };
  }
}

async function loadPropModel(
  loader: GLTFLoader,
  url: string,
  fallbackFactory: () => THREE.Group,
  label: string,
): Promise<LoadedPropAsset> {
  try {
    const gltf = await loadGltf(loader, url);
    const template = gltf.scene;
    template.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = label === 'santa_hat';
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          const hasColor = Boolean(obj.geometry.getAttribute('color'));
          mat.vertexColors = hasColor;
          mat.needsUpdate = true;
        }
      }
    });
    return { template, isFallback: false, modelUrl: url };
  } catch (err) {
    console.warn(`[characters/modelLoader] Failed to load ${label} "${url}", using procedural fallback.`, err);
    return { template: fallbackFactory(), isFallback: true, modelUrl: url };
  }
}

/**
 * Loads `stats.json`, `naiwa_v9.glb`, `santa_hat.glb`, `naidan_egg.glb`, and any
 * optional per-skin `modelUrl` overrides concurrently with safe procedural fallbacks.
 */
export async function loadCharacterAssets(
  options: ModelLoaderOptions = {},
): Promise<LoadedAssetsBundle> {
  const baseModelUrl = options.baseModelUrl ?? DEFAULT_BASE_MODEL_URL;
  const santaHatUrl = options.santaHatUrl ?? DEFAULT_SANTA_HAT_URL;
  const eggUrl = options.eggUrl ?? DEFAULT_EGG_URL;
  const statsUrl = options.statsUrl ?? DEFAULT_STATS_URL;

  const stats = await fetchStatsJson(statsUrl);

  if (typeof window === 'undefined' || typeof fetch !== 'function') {
    return {
      baseFrog: {
        template: createProceduralFrogFallback(),
        animations: [],
        classifiedClips: emptyClassifiedClips(),
        hasSkeletalClips: false,
        hasMorphTargets: false,
        isV9Rig: false,
        modelScale: 1,
        modelOffsetY: 0,
        stats: { ...stats, isFallback: true },
        isFallback: true,
        modelUrl: baseModelUrl,
      },
      skinModels: {},
      santaHat: {
        template: createProceduralSantaHatFallback(),
        isFallback: true,
        modelUrl: santaHatUrl,
      },
      naidanEgg: {
        template: createProceduralEggFallback(),
        isFallback: true,
        modelUrl: eggUrl,
      },
      stats: { ...stats, isFallback: true },
    };
  }

  const loader = new GLTFLoader();
  const basePromise = loadNaiwaModel(loader, baseModelUrl, stats);
  const hatPromise = loadPropModel(
    loader,
    santaHatUrl,
    createProceduralSantaHatFallback,
    'santa_hat',
  );
  const eggPromise = loadPropModel(
    loader,
    eggUrl,
    createProceduralEggFallback,
    'naidan_egg',
  );

  const skinOverrides = (options.skins ?? []).filter(
    (s): s is SkinVariant & { modelUrl: string } =>
      Boolean(s.modelUrl && s.modelUrl.trim().length > 0 && s.modelUrl !== baseModelUrl),
  );

  const skinEntriesPromise = Promise.all(
    skinOverrides.map(async (skin) => {
      const loaded = await loadNaiwaModel(loader, skin.modelUrl, stats);
      return [skin.id, loaded] as const;
    }),
  );

  const [baseFrog, santaHat, naidanEgg, skinEntries] = await Promise.all([
    basePromise,
    hatPromise,
    eggPromise,
    skinEntriesPromise,
  ]);

  const skinModels: Partial<Record<SkinId, LoadedNaiwaAsset>> = {};
  for (const [id, asset] of skinEntries) {
    if (!asset.isFallback) {
      skinModels[id] = asset;
    }
  }

  return {
    baseFrog,
    skinModels,
    santaHat,
    naidanEgg,
    stats,
  };
}

/**
 * Releases all geometries and materials inside a loaded template hierarchy.
 */
export function disposeObjectTreeResources(root: THREE.Object3D): void {
  const seenGeoms = new Set<THREE.BufferGeometry>();
  const seenMats = new Set<THREE.Material>();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.geometry && !seenGeoms.has(obj.geometry)) {
      seenGeoms.add(obj.geometry);
      obj.geometry.dispose();
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (mat && !seenMats.has(mat)) {
        seenMats.add(mat);
        mat.dispose();
      }
    }
  });
}
