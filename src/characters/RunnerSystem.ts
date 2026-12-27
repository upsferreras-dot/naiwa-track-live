import * as THREE from 'three';
import {
  ANIMATION_CLIP_NAMES,
  SKIN_IDS,
  type AnimationClipName,
  type BasePose,
  type IRunnerSystem,
  type ISceneController,
  type RunnerAnimState,
  type RunnerStateSummary,
  type SkinId,
  type SkinVariant,
} from '../contracts/index.js';
import {
  DEFAULT_ASSET_STATS,
  cloneModelSharingGeometry,
  createProceduralFrogFallback,
  createProceduralSantaHatFallback,
  disposeObjectTreeResources,
  loadCharacterAssets,
  type AssetStats,
  type LoadedAssetsBundle,
  type LoadedNaiwaAsset,
} from './modelLoader.js';
import { NameLabelPool } from './nameLabels.js';
import {
  SKIN_VISUAL_PRESETS,
  attachRigToHeadBone,
  createSharedSkinAssets,
  createSkinAccessoryRig,
  type SharedSkinAssets,
  type SkinAccessoryRig,
} from './skins.js';
import {
  createLaughFaceRig,
  createSharedLaughFaceAssets,
  type LaughFaceRig,
  type SharedLaughFaceAssets,
} from './laughFace.js';

export interface RunnerSystemOptions {
  maxRunners?: number;
  laneCount?: number;
  hatEnabled?: boolean;
  basePose?: BasePose;
  /** Desired pack jogging speed in meters per second. */
  jogSpeedMps?: number;
  /** Desired pack walking speed in meters per second. */
  walkSpeedMps?: number;
  /** Desired sprint speed boost in meters per second. */
  sprintSpeedMps?: number;
  skins?: SkinVariant[];
  baseModelUrl?: string;
  santaHatUrl?: string;
  eggUrl?: string;
  statsUrl?: string;
  onAssetsLoaded?: (bundle: LoadedAssetsBundle) => void;
}

const DEMO_NICKNAMES: readonly string[] = [
  '夜跑小明',
  '铁头娃',
  '早八人',
  '操场战神',
  '干饭王',
  '熬夜冠军',
  '脆皮大学生',
  '体测救命',
  '冰美式',
  '奶盖三分糖',
  '追风少年',
  '躺平选手',
  '晚风蛙蛙',
  '蛙泳冠军',
  '考研上岸',
  '早睡困难户',
  '奶茶续命',
  '雨夜狂奔',
  '燃脂达人',
  '膝盖告急',
  '八百米哭包',
  '热身一小时',
  '咕噜咕噜蛙',
  '下班冲刺',
];

const MAX_SPLASH_PUFFS = 36;
const DEFAULT_SPRINT_TIMESCALE = 1.45;
const CROSSFADE_SEC = 0.2;

interface RunnerEntry {
  userId: string;
  nickname: string;
  skinId: SkinId;
  lane: number;
  currentLane: number;
  slotIndex: number;
  rowIndex: number;
  rowOffsetMeters: number;
  progress: number;
  phaseOffset: number;
  animState: RunnerAnimState;
  isSprinting: boolean;
  sprintRemainingSec: number;
  sprintTimeScale: number;
  actionOverride: AnimationClipName | null;
  actionRemainingSec: number;
  actionTimeScale: number;
  actionTriggerSeq: number;
  isTeamAction: boolean;
  spotlightRemainingSec: number;
  spotlightLeadMeters: number;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  modelRoot: THREE.Group;
  activeModelUrl: string;
  useNativeRig: boolean;
  accessoryRig: SkinAccessoryRig;
  laughFaceRig: LaughFaceRig | null;
  labelSprite: THREE.Sprite;
  auraRing: THREE.Mesh;
  auraMat: THREE.MeshBasicMaterial;
  comicHalo: THREE.Group;
  mixer: THREE.AnimationMixer | null;
  actions: Partial<Record<AnimationClipName, THREE.AnimationAction>>;
  currentActionState: AnimationClipName | null;
  currentAppliedSeq: number;
  skinMeshes: THREE.Mesh[];
  splashCooldown: number;
}

interface SplashPuff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  lifetime: number;
  vx: number;
  vy: number;
  vz: number;
}

function wrapProgress(p: number): number {
  const m = p % 1;
  return m < 0 ? m + 1 : m;
}

function shortestWrappedDelta(from: number, to: number): number {
  let d = to - from;
  if (d > 0.5) d -= 1;
  if (d < -0.5) d += 1;
  return d;
}

function isSpecialAction(clip: AnimationClipName): boolean {
  return (
    clip === 'laugh' ||
    clip === 'palm_fist' ||
    clip === 'stifle' ||
    clip === 'stumble'
  );
}

export class RunnerSystem implements IRunnerSystem {
  private readonly sceneController: ISceneController;
  private readonly maxRunners: number;
  private readonly laneCount: number;
  private readonly jogSpeedMps: number;
  private readonly walkSpeedMps: number;
  private readonly sprintSpeedMps: number;
  private readonly options: RunnerSystemOptions;

  private readonly container = new THREE.Group();
  private readonly splashContainer = new THREE.Group();
  private readonly runners = new Map<string, RunnerEntry>();
  private readonly labelPool = new NameLabelPool();
  private sharedSkinAssets: SharedSkinAssets;
  private readonly sharedLaughFaceAssets: SharedLaughFaceAssets;

  private assets: LoadedAssetsBundle | null = null;
  private baseFrogTemplate: THREE.Group;
  private santaHatTemplate: THREE.Group;
  private stats: AssetStats = { ...DEFAULT_ASSET_STATS };
  private baseSkinSourceMat: THREE.MeshStandardMaterial | null = null;
  private readonly tintedSkinMaterials = new Map<SkinId, THREE.MeshStandardMaterial>();

  private readonly auraGeom: THREE.RingGeometry;
  private readonly sparkTexture: THREE.CanvasTexture | null;
  private readonly sparkGoldMat: THREE.SpriteMaterial;
  private readonly sparkPinkMat: THREE.SpriteMaterial;
  private readonly splashGeom: THREE.SphereGeometry;
  private readonly splashPuffs: SplashPuff[] = [];
  private splashCursor = 0;

  private trackPerimeterMeters = 120;
  private packLeadProgress = 0.08;
  private hatEnabled: boolean;
  private basePose: BasePose;
  private teamAction: AnimationClipName | null = null;
  private teamActionRemainingSec = 0;
  private teamActionTimeScale = 1.0;
  private nextTriggerSeq = 1;
  private spotlightUserId: string | null = null;
  private demoSeedCounter = 0;
  private disposed = false;

  // Scratch vectors to avoid per-frame GC allocations
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpTan = new THREE.Vector3();
  private readonly tmpCamDist = new THREE.Vector3();
  private readonly tmpBack = new THREE.Vector3();

  constructor(sceneController: ISceneController, options: RunnerSystemOptions = {}) {
    this.sceneController = sceneController;
    this.options = options;
    this.maxRunners = Math.max(1, options.maxRunners ?? 36);
    this.laneCount = Math.max(1, Math.floor(options.laneCount ?? 6));
    this.jogSpeedMps = options.jogSpeedMps ?? 3.4;
    this.walkSpeedMps = options.walkSpeedMps ?? 1.5;
    this.sprintSpeedMps = options.sprintSpeedMps ?? 6.8;
    this.hatEnabled = options.hatEnabled ?? true;
    this.basePose = options.basePose ?? 'run';

    this.container.name = 'RunnerSystem';
    this.splashContainer.name = 'RunnerSplashPuffs';
    this.sceneController.scene.add(this.container);
    this.sceneController.scene.add(this.splashContainer);

    this.sharedSkinAssets = createSharedSkinAssets();
    this.sharedLaughFaceAssets = createSharedLaughFaceAssets();
    this.baseFrogTemplate = createProceduralFrogFallback();
    this.santaHatTemplate = createProceduralSantaHatFallback();
    this.extractBaseSkinMaterial(this.baseFrogTemplate);

    this.auraGeom = new THREE.RingGeometry(0.46, 0.58, 28);
    this.auraGeom.rotateX(-Math.PI / 2);

    this.sparkTexture = createFourPointStarTexture();
    this.sparkGoldMat = new THREE.SpriteMaterial({
      map: this.sparkTexture ?? undefined,
      color: 0xfde047,
      transparent: true,
      opacity: this.sparkTexture ? 0.92 : 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.sparkPinkMat = new THREE.SpriteMaterial({
      map: this.sparkTexture ?? undefined,
      color: 0xf9a8d4,
      transparent: true,
      opacity: this.sparkTexture ? 0.92 : 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.splashGeom = new THREE.SphereGeometry(0.065, 6, 5);
    for (let i = 0; i < MAX_SPLASH_PUFFS; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xbae6fd,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(this.splashGeom, mat);
      mesh.visible = false;
      this.splashContainer.add(mesh);
      this.splashPuffs.push({
        mesh,
        mat,
        active: false,
        age: 0,
        lifetime: 0.45,
        vx: 0,
        vy: 0,
        vz: 0,
      });
    }

    this.measureTrackPerimeter();
  }

  public async init(): Promise<void> {
    if (this.disposed) return;
    this.measureTrackPerimeter();

    const bundle = await loadCharacterAssets({
      baseModelUrl: this.options.baseModelUrl,
      santaHatUrl: this.options.santaHatUrl,
      eggUrl: this.options.eggUrl,
      statsUrl: this.options.statsUrl,
      skins: this.options.skins,
    });

    if (this.disposed) {
      this.disposeBundleTemplates(bundle);
      return;
    }

    const oldFrogTemplate = this.baseFrogTemplate;
    const oldHatTemplate = this.santaHatTemplate;
    const oldSharedSkinAssets = this.sharedSkinAssets;

    this.assets = bundle;
    this.stats = bundle.stats;
    this.baseFrogTemplate = bundle.baseFrog.template;
    this.santaHatTemplate = bundle.santaHat.template;
    this.sharedSkinAssets = createSharedSkinAssets(this.baseFrogTemplate);

    for (const mat of this.tintedSkinMaterials.values()) {
      mat.dispose();
    }
    this.tintedSkinMaterials.clear();
    this.extractBaseSkinMaterial(this.baseFrogTemplate);

    for (const entry of this.runners.values()) {
      this.rebuildRunnerModel(entry, true);
    }

    oldSharedSkinAssets.dispose();
    disposeObjectTreeResources(oldFrogTemplate);
    disposeObjectTreeResources(oldHatTemplate);

    this.options.onAssetsLoaded?.(bundle);
  }

  public getAssetBundle(): LoadedAssetsBundle | null {
    return this.assets;
  }

  public getStats(): AssetStats {
    return this.stats;
  }

  public getPackAnchor(out = new THREE.Vector3()): THREE.Vector3 | null {
    if (this.runners.size === 0) return null;
    const midLane = (this.laneCount - 1) * 0.5;
    let sumBack = 0;
    let count = 0;
    for (const entry of this.runners.values()) {
      if (entry.spotlightRemainingSec > 0) continue;
      sumBack += shortestWrappedDelta(this.packLeadProgress, entry.progress);
      count += 1;
    }
    const avgBack = count > 0 ? Math.max(-0.08, Math.min(0.01, sumBack / count)) : -0.015;
    return this.sceneController.getTrackPoint(
      wrapProgress(this.packLeadProgress + avgBack),
      midLane,
      out,
    );
  }

  public getPackForward(out = new THREE.Vector3()): THREE.Vector3 {
    const midLane = (this.laneCount - 1) * 0.5;
    return this.sceneController.getTrackTangent(this.packLeadProgress, midLane, out).normalize();
  }

  public addOrGetRunner(userId: string, nickname: string, skinId?: SkinId): boolean {
    const existing = this.runners.get(userId);
    if (existing) {
      if (nickname && existing.nickname !== nickname) {
        existing.nickname = nickname;
      }
      if (skinId && existing.skinId !== skinId) {
        this.applyRunnerSkin(existing, skinId);
      }
      return true;
    }

    if (this.runners.size >= this.maxRunners) {
      return false;
    }

    const slotIndex = this.runners.size;
    const lane = this.pickLeastCrowdedLane();
    const rowIndex = Math.floor(slotIndex / this.laneCount);
    const chosenSkin: SkinId = skinId ?? SKIN_IDS[slotIndex % SKIN_IDS.length];
    const rowOffsetMeters = -(rowIndex * 1.95 + (lane % 2) * 0.55);
    const initialProgress = wrapProgress(
      this.packLeadProgress + rowOffsetMeters / Math.max(20, this.trackPerimeterMeters),
    );

    const root = new THREE.Group();
    root.name = `Runner_${userId}`;

    const bodyPivot = new THREE.Group();
    bodyPivot.name = 'BodyPivot';
    root.add(bodyPivot);

    const auraMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const auraRing = new THREE.Mesh(this.auraGeom, auraMat);
    auraRing.position.set(0, 0.03, 0);
    auraRing.visible = false;
    root.add(auraRing);

    const comicHalo = this.createComicHalo();
    comicHalo.visible = false;
    root.add(comicHalo);

    const hasTeamOverride = Boolean(this.teamAction && this.teamActionRemainingSec > 0);
    const initialAnim: RunnerAnimState = hasTeamOverride && this.teamAction
      ? this.teamAction
      : this.basePose;

    const preset = SKIN_VISUAL_PRESETS[chosenSkin];
    const labelSprite = this.labelPool.createLabel(
      nickname,
      preset.accentHex,
      initialAnim,
      hasTeamOverride,
      false,
    );
    root.add(labelSprite);

    const assetForSkin = this.resolveAssetForSkin(chosenSkin);
    const useNativeRig = this.shouldUseNativeRig(assetForSkin);
    const modelRoot = cloneModelSharingGeometry(
      assetForSkin?.template ?? this.baseFrogTemplate,
    );
    this.applyModelRootTransform(modelRoot, assetForSkin);
    bodyPivot.add(modelRoot);

    const accessoryRig = createSkinAccessoryRig(
      this.santaHatTemplate,
      this.stats,
      this.sharedSkinAssets,
    );
    accessoryRig.setHatEnabled(this.hatEnabled);
    attachRigToHeadBone(
      accessoryRig.root,
      modelRoot,
      bodyPivot,
      this.stats,
      Boolean(assetForSkin?.isV9Rig),
    );

    // Completely disable 2D laughFace stickers whenever v9 / morph-target / skeletal rig is loaded!
    let laughFaceRig: LaughFaceRig | null = null;
    if (!useNativeRig) {
      laughFaceRig = createLaughFaceRig(this.sharedLaughFaceAssets);
      bodyPivot.add(laughFaceRig.root);
    }

    const entry: RunnerEntry = {
      userId,
      nickname: nickname || '匿名奶蛙',
      skinId: chosenSkin,
      lane,
      currentLane: lane,
      slotIndex,
      rowIndex,
      rowOffsetMeters,
      progress: initialProgress,
      phaseOffset: rowIndex * 0.08,
      animState: initialAnim,
      isSprinting: false,
      sprintRemainingSec: 0,
      sprintTimeScale: DEFAULT_SPRINT_TIMESCALE,
      actionOverride: hasTeamOverride ? this.teamAction : null,
      actionRemainingSec: hasTeamOverride ? this.teamActionRemainingSec : 0,
      actionTimeScale: hasTeamOverride ? this.teamActionTimeScale : 1.0,
      actionTriggerSeq: hasTeamOverride ? this.nextTriggerSeq++ : 0,
      isTeamAction: hasTeamOverride,
      spotlightRemainingSec: 0,
      spotlightLeadMeters: 0,
      root,
      bodyPivot,
      modelRoot,
      activeModelUrl: assetForSkin?.modelUrl ?? 'fallback',
      useNativeRig,
      accessoryRig,
      laughFaceRig,
      labelSprite,
      auraRing,
      auraMat,
      comicHalo,
      mixer: null,
      actions: {},
      currentActionState: null,
      currentAppliedSeq: -1,
      skinMeshes: [],
      splashCooldown: 0,
    };

    this.collectSkinMeshes(entry);
    this.setupMixerForEntry(entry, assetForSkin);
    this.applyRunnerSkin(entry, chosenSkin);

    this.runners.set(userId, entry);
    this.container.add(root);
    this.placeEntryOnTrack(entry, 0, true);
    return true;
  }

  public removeRunner(userId: string): boolean {
    const entry = this.runners.get(userId);
    if (!entry) return false;
    entry.accessoryRig.root.removeFromParent();
    this.container.remove(entry.root);
    this.labelPool.releaseLabel(entry.labelSprite);
    entry.laughFaceRig?.dispose();
    entry.auraMat.dispose();
    entry.mixer?.stopAllAction();
    if (entry.mixer) {
      entry.mixer.uncacheRoot(entry.modelRoot);
    }
    if (this.spotlightUserId === userId) {
      this.spotlightUserId = null;
    }
    this.runners.delete(userId);
    return true;
  }

  public setSpotlightRunner(
    userId: string | null,
    durationSec = 3.5,
    leadMeters = 3.8,
  ): void {
    if (this.spotlightUserId && this.spotlightUserId !== userId) {
      const prev = this.runners.get(this.spotlightUserId);
      if (prev) {
        prev.spotlightRemainingSec = 0;
        prev.spotlightLeadMeters = 0;
      }
    }

    if (!userId || durationSec <= 0) {
      if (this.spotlightUserId) {
        const prev = this.runners.get(this.spotlightUserId);
        if (prev) {
          prev.spotlightRemainingSec = 0;
          prev.spotlightLeadMeters = 0;
        }
      }
      this.spotlightUserId = null;
      return;
    }

    const entry = this.runners.get(userId);
    if (!entry) return;
    this.spotlightUserId = userId;
    entry.spotlightRemainingSec = Math.max(0.5, durationSec);
    entry.spotlightLeadMeters = Math.max(1.8, leadMeters);
  }

  public hasRunner(userId: string): boolean {
    return this.runners.has(userId);
  }

  public setRunnerSkin(userId: string, skinId: SkinId): boolean {
    const entry = this.runners.get(userId);
    if (!entry) return false;
    this.applyRunnerSkin(entry, skinId);
    return true;
  }

  public setBasePose(pose: BasePose): void {
    this.basePose = pose;
  }

  public triggerSprint(
    userId: string,
    durationSec: number,
    timeScale = DEFAULT_SPRINT_TIMESCALE,
  ): boolean {
    const entry = this.runners.get(userId);
    if (!entry) return false;
    const dur = Math.max(0.4, durationSec);
    entry.sprintRemainingSec = Math.max(entry.sprintRemainingSec, dur);
    entry.sprintTimeScale = Math.max(0.5, timeScale);
    if (!entry.actionOverride || entry.actionRemainingSec <= 0) {
      entry.animState = 'run';
      entry.isSprinting = true;
    }
    return true;
  }

  public triggerAction(
    userId: string,
    action: AnimationClipName,
    durationSec: number,
    timeScale = 1.0,
  ): boolean {
    const entry = this.runners.get(userId);
    if (!entry) return false;
    const dur = Math.max(0.4, durationSec);
    entry.actionOverride = action;
    entry.actionRemainingSec = dur;
    entry.actionTimeScale = Math.max(0.25, timeScale);
    entry.actionTriggerSeq = this.nextTriggerSeq++;
    entry.isTeamAction = false;
    entry.animState = action;
    entry.isSprinting = false;
    return true;
  }

  public triggerTeamAction(
    action: AnimationClipName,
    durationSec: number,
    timeScale = 1.0,
  ): void {
    const dur = Math.max(0.4, durationSec);
    const scale = Math.max(0.25, timeScale);
    const seq = this.nextTriggerSeq++;

    if (this.teamAction === action && this.teamActionRemainingSec > 0) {
      this.teamActionRemainingSec = Math.max(this.teamActionRemainingSec, dur);
    } else {
      this.teamAction = action;
      this.teamActionRemainingSec = dur;
    }
    this.teamActionTimeScale = scale;

    for (const entry of this.runners.values()) {
      entry.actionOverride = action;
      entry.actionRemainingSec = Math.max(entry.actionRemainingSec, dur);
      entry.actionTimeScale = scale;
      entry.actionTriggerSeq = seq;
      entry.isTeamAction = true;
      entry.animState = action;
      entry.isSprinting = false;
    }
  }

  /** @deprecated Prefer `triggerAction(userId, 'laugh', durationSec)`. */
  public triggerBengbuzhu(userId: string, durationSec: number): boolean {
    return this.triggerAction(userId, 'laugh', durationSec, 1.0);
  }

  /** @deprecated Prefer `triggerTeamAction('laugh', durationSec)`. */
  public triggerTeamBengbuzhu(durationSec: number): void {
    this.triggerTeamAction('laugh', durationSec, 1.0);
  }

  public setHatEnabled(enabled: boolean): void {
    this.hatEnabled = enabled;
    for (const entry of this.runners.values()) {
      entry.accessoryRig.setHatEnabled(enabled);
    }
  }

  public getRunnerWorldPosition(userId: string, out = new THREE.Vector3()): THREE.Vector3 | null {
    const entry = this.runners.get(userId);
    if (!entry) return null;
    return out.copy(entry.root.position);
  }

  public getActiveCount(): number {
    return this.runners.size;
  }

  public getSummaries(): RunnerStateSummary[] {
    const list: RunnerStateSummary[] = [];
    for (const entry of this.runners.values()) {
      list.push({
        userId: entry.userId,
        nickname: entry.nickname,
        skinId: entry.skinId,
        lane: entry.lane,
        animState: entry.animState,
        progress: entry.progress,
        isFocused: Boolean(
          entry.actionOverride && entry.actionRemainingSec > 0 && !entry.isTeamAction,
        ),
      });
    }
    return list;
  }

  /**
   * Immediately clears all active single/team actions, sprints, and spotlight overrides
   * while keeping runners in place on the track (used on `round_reset`).
   */
  public clearActions(): void {
    this.teamAction = null;
    this.teamActionRemainingSec = 0;
    this.teamActionTimeScale = 1.0;
    this.spotlightUserId = null;

    for (const entry of this.runners.values()) {
      entry.actionOverride = null;
      entry.actionRemainingSec = 0;
      entry.actionTimeScale = 1.0;
      entry.isTeamAction = false;
      entry.sprintRemainingSec = 0;
      entry.sprintTimeScale = DEFAULT_SPRINT_TIMESCALE;
      entry.spotlightRemainingSec = 0;
      entry.spotlightLeadMeters = 0;
      entry.animState = this.basePose;
      entry.isSprinting = false;
      entry.auraRing.visible = false;
      entry.auraMat.opacity = 0;
      entry.comicHalo.visible = false;

      if (entry.mixer) {
        entry.mixer.stopAllAction();
        entry.currentActionState = null;
        entry.currentAppliedSeq = -1;
        const baseAction =
          entry.actions[this.basePose] ?? entry.actions.run ?? entry.actions.idle;
        if (baseAction) {
          baseAction.setLoop(THREE.LoopRepeat, Infinity);
          baseAction.clampWhenFinished = false;
          baseAction.setEffectiveTimeScale(1.0);
          baseAction.setEffectiveWeight(1.0);
          baseAction.reset().play();
          entry.currentActionState = this.basePose;
        }
        entry.mixer.update(0);
      }
    }
  }

  public reset(seedDemoCount = 0): void {
    const ids = Array.from(this.runners.keys());
    for (const id of ids) {
      this.removeRunner(id);
    }
    for (const puff of this.splashPuffs) {
      puff.active = false;
      puff.mesh.visible = false;
    }

    this.teamAction = null;
    this.teamActionRemainingSec = 0;
    this.teamActionTimeScale = 1.0;
    this.spotlightUserId = null;
    this.packLeadProgress = 0.08;
    this.demoSeedCounter += 1;

    const count = Math.min(this.maxRunners, Math.max(0, Math.floor(seedDemoCount)));
    for (let i = 0; i < count; i += 1) {
      const name = DEMO_NICKNAMES[(i + (this.demoSeedCounter - 1) * 3) % DEMO_NICKNAMES.length];
      const skin = SKIN_IDS[i % SKIN_IDS.length];
      this.addOrGetRunner(`demo-${this.demoSeedCounter}-${i + 1}`, name, skin);
    }
  }

  public update(dt: number, elapsedSec: number): void {
    if (this.disposed) return;
    const clampedDt = Math.min(0.1, Math.max(0, dt));

    if (this.teamActionRemainingSec > 0) {
      this.teamActionRemainingSec = Math.max(0, this.teamActionRemainingSec - clampedDt);
      if (this.teamActionRemainingSec === 0) {
        this.teamAction = null;
      }
    }

    const perim = Math.max(20, this.trackPerimeterMeters);
    const baseSpeedMps =
      this.basePose === 'idle'
        ? 0
        : this.basePose === 'walk'
          ? this.walkSpeedMps
          : this.jogSpeedMps;
    const baseDelta = (baseSpeedMps / perim) * clampedDt;
    const sprintDelta = (this.sprintSpeedMps / perim) * clampedDt;

    // Slow the pack slightly during team actions (or stay stationary when basePose === 'idle').
    const packFactor =
      this.teamActionRemainingSec > 0 && this.teamAction && isSpecialAction(this.teamAction)
        ? 0.28
        : 1.0;
    const packDelta = baseDelta * packFactor;
    this.packLeadProgress = wrapProgress(this.packLeadProgress + packDelta);

    // Group runners by lane for soft anti-clipping spacing.
    const laneGroups = new Map<number, RunnerEntry[]>();
    for (const entry of this.runners.values()) {
      let arr = laneGroups.get(entry.lane);
      if (!arr) {
        arr = [];
        laneGroups.set(entry.lane, arr);
      }
      arr.push(entry);
    }

    const minLaneGapProgress = 1.65 / perim;

    for (const entry of this.runners.values()) {
      if (entry.sprintRemainingSec > 0) {
        entry.sprintRemainingSec = Math.max(0, entry.sprintRemainingSec - clampedDt);
      }
      if (entry.actionRemainingSec > 0) {
        entry.actionRemainingSec = Math.max(0, entry.actionRemainingSec - clampedDt);
        if (entry.actionRemainingSec === 0) {
          entry.actionOverride = null;
          entry.isTeamAction = false;
        }
      }
      if (entry.spotlightRemainingSec > 0) {
        entry.spotlightRemainingSec = Math.max(0, entry.spotlightRemainingSec - clampedDt);
        if (entry.spotlightRemainingSec === 0) {
          entry.spotlightLeadMeters = 0;
          if (this.spotlightUserId === entry.userId) {
            this.spotlightUserId = null;
          }
        }
      }

      if (entry.actionOverride && entry.actionRemainingSec > 0) {
        entry.animState = entry.actionOverride;
        entry.isSprinting = false;
      } else if (entry.sprintRemainingSec > 0) {
        entry.animState = 'run';
        entry.isSprinting = true;
      } else {
        entry.animState = this.basePose;
        entry.isSprinting = false;
      }

      const isSpotlight = entry.spotlightRemainingSec > 0;
      const centerLane = (this.laneCount - 1) * 0.5;
      const targetLane = isSpotlight ? centerLane : entry.lane;
      const laneLerp = 1 - Math.exp(-(isSpotlight ? 5.2 : 2.6) * clampedDt);
      entry.currentLane += (targetLane - entry.currentLane) * laneLerp;

      const leadMeters = isSpotlight
        ? Math.max(entry.spotlightLeadMeters, entry.isSprinting ? 4.2 : 3.6)
        : entry.rowOffsetMeters + (entry.isSprinting ? 2.4 : 0);

      const targetProgress = wrapProgress(this.packLeadProgress + leadMeters / perim);
      const driftError = shortestWrappedDelta(entry.progress, targetProgress);

      if (isSpotlight) {
        entry.progress = wrapProgress(
          entry.progress + packDelta + driftError * (1 - Math.exp(-4.4 * clampedDt)),
        );
      } else if (entry.isSprinting) {
        entry.progress = wrapProgress(
          entry.progress + Math.max(sprintDelta * 0.72, packDelta) + driftError * clampedDt * 2.1,
        );
      } else if (isSpecialAction(entry.animState)) {
        entry.progress = wrapProgress(
          entry.progress + packDelta * 0.85 + driftError * clampedDt * 1.6,
        );
      } else {
        entry.progress = wrapProgress(
          entry.progress + packDelta * 0.9 + driftError * clampedDt * 2.0,
        );
      }
    }

    // Soft longitudinal repulsion within each lane so runners never stack tightly.
    for (const group of laneGroups.values()) {
      if (group.length < 2) continue;
      for (let i = 0; i < group.length; i += 1) {
        for (let j = i + 1; j < group.length; j += 1) {
          const a = group[i];
          const b = group[j];
          const delta = shortestWrappedDelta(a.progress, b.progress);
          const absD = Math.abs(delta);
          if (absD < minLaneGapProgress) {
            const push = (minLaneGapProgress - absD) * 0.5 * clampedDt * 3.5;
            const sign = delta >= 0 ? 1 : -1;
            const aSpot = a.spotlightRemainingSec > 0;
            const bSpot = b.spotlightRemainingSec > 0;
            if (aSpot && !bSpot) {
              b.progress = wrapProgress(b.progress - 2 * push);
            } else if (bSpot && !aSpot) {
              a.progress = wrapProgress(a.progress - 2 * push);
            } else {
              a.progress = wrapProgress(a.progress - sign * push);
              b.progress = wrapProgress(b.progress + sign * push);
            }
          }
        }
      }
    }

    const camPos = this.sceneController.camera.position;

    for (const entry of this.runners.values()) {
      this.placeEntryOnTrack(entry, elapsedSec, false);
      this.animateEntry(entry, clampedDt, elapsedSec);
      entry.accessoryRig.update(
        elapsedSec + entry.phaseOffset,
        entry.skinId,
        entry.animState,
        entry.isSprinting,
      );

      const camDist = this.tmpCamDist.copy(entry.root.position).distanceTo(camPos);
      const laneStagger = ((entry.lane % 3) - 1) * 0.06;
      const lateralOffset = ((entry.lane % 2) - 0.5) * 0.08;
      const preset = SKIN_VISUAL_PRESETS[entry.skinId];
      this.labelPool.updateLabel(
        entry.labelSprite,
        entry.nickname,
        preset.accentHex,
        entry.animState,
        camDist,
        laneStagger,
        this.hatEnabled,
        entry.isTeamAction,
        lateralOffset,
        entry.isSprinting,
      );

      if (entry.isSprinting) {
        entry.splashCooldown -= clampedDt;
        if (entry.splashCooldown <= 0) {
          entry.splashCooldown = 0.085;
          this.emitSplashPuff(entry.root.position, this.tmpTan);
        }
      } else {
        entry.splashCooldown = 0;
      }
    }

    this.updateSplashPuffs(clampedDt);
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    const ids = Array.from(this.runners.keys());
    for (const id of ids) {
      this.removeRunner(id);
    }

    this.sceneController.scene.remove(this.container);
    this.sceneController.scene.remove(this.splashContainer);

    this.labelPool.dispose();
    this.sharedSkinAssets.dispose();
    this.sharedLaughFaceAssets.dispose();
    this.auraGeom.dispose();
    this.sparkGoldMat.dispose();
    this.sparkPinkMat.dispose();
    this.sparkTexture?.dispose();
    this.splashGeom.dispose();
    for (const puff of this.splashPuffs) {
      puff.mat.dispose();
    }
    for (const mat of this.tintedSkinMaterials.values()) {
      mat.dispose();
    }
    this.tintedSkinMaterials.clear();

    if (this.assets) {
      this.disposeBundleTemplates(this.assets);
      this.assets = null;
    } else {
      disposeObjectTreeResources(this.baseFrogTemplate);
      disposeObjectTreeResources(this.santaHatTemplate);
    }
  }

  private shouldUseNativeRig(asset: LoadedNaiwaAsset | null): boolean {
    if (!asset) return false;
    return asset.isV9Rig || asset.hasMorphTargets || asset.hasSkeletalClips;
  }

  private applyModelRootTransform(modelRoot: THREE.Group, asset: LoadedNaiwaAsset | null): void {
    if (asset && asset.isV9Rig) {
      modelRoot.scale.setScalar(asset.modelScale);
      modelRoot.position.set(0, asset.modelOffsetY, 0);
    } else {
      modelRoot.scale.setScalar(1);
      modelRoot.position.set(0, 0, 0);
    }
  }

  private disposeBundleTemplates(bundle: LoadedAssetsBundle): void {
    disposeObjectTreeResources(bundle.baseFrog.template);
    disposeObjectTreeResources(bundle.santaHat.template);
    disposeObjectTreeResources(bundle.naidanEgg.template);
    for (const m of Object.values(bundle.skinModels)) {
      if (m) disposeObjectTreeResources(m.template);
    }
  }

  private measureTrackPerimeter(): void {
    const samples = 48;
    let sum = 0;
    const prev = this.sceneController.getTrackPoint(
      0,
      Math.floor(this.laneCount / 2),
      new THREE.Vector3(),
    );
    const curr = new THREE.Vector3();
    for (let i = 1; i <= samples; i += 1) {
      this.sceneController.getTrackPoint(i / samples, Math.floor(this.laneCount / 2), curr);
      sum += curr.distanceTo(prev);
      prev.copy(curr);
    }
    if (Number.isFinite(sum) && sum > 10) {
      this.trackPerimeterMeters = sum;
    }
  }

  private pickLeastCrowdedLane(): number {
    const counts = new Array<number>(this.laneCount).fill(0);
    for (const entry of this.runners.values()) {
      const idx = Math.min(this.laneCount - 1, Math.max(0, Math.floor(entry.lane)));
      counts[idx] += 1;
    }
    let bestLane = 0;
    let bestCount = counts[0];
    for (let i = 1; i < this.laneCount; i += 1) {
      if (counts[i] < bestCount) {
        bestCount = counts[i];
        bestLane = i;
      }
    }
    return bestLane;
  }

  private extractBaseSkinMaterial(template: THREE.Object3D): void {
    this.baseSkinSourceMat = null;
    template.traverse((obj) => {
      if (this.baseSkinSourceMat || !(obj instanceof THREE.Mesh)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (
          mat instanceof THREE.MeshStandardMaterial &&
          mat.userData.isNaiwaSkin === true &&
          !mat.transparent &&
          !mat.userData.isBlushLayer
        ) {
          this.baseSkinSourceMat = mat;
          return;
        }
      }
    });
  }

  private getSharedSkinMaterial(skinId: SkinId): THREE.MeshStandardMaterial | null {
    const existing = this.tintedSkinMaterials.get(skinId);
    if (existing) return existing;
    if (!this.baseSkinSourceMat) return null;

    const preset = SKIN_VISUAL_PRESETS[skinId];
    const cloned = this.baseSkinSourceMat.clone();
    // Preserve COLOR_0 vertex colors and opaque settings; never touch blush layer!
    cloned.vertexColors = this.baseSkinSourceMat.vertexColors;
    cloned.transparent = false;
    cloned.depthWrite = true;
    cloned.color.setHex(preset.skinTintHex);
    cloned.roughness = preset.skinRoughness;
    cloned.metalness = 0;
    cloned.emissive.setHex(preset.skinEmissiveHex);
    cloned.emissiveIntensity = preset.skinEmissiveIntensity;
    cloned.userData.isNaiwaSkin = true;
    cloned.userData.isBlushLayer = false;
    cloned.needsUpdate = true;
    this.tintedSkinMaterials.set(skinId, cloned);
    return cloned;
  }

  private collectSkinMeshes(entry: RunnerEntry): void {
    entry.skinMeshes = [];
    entry.modelRoot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.userData?.isBlushLayer) return;
      const mat = obj.material;
      if (
        mat instanceof THREE.MeshStandardMaterial &&
        mat.userData.isNaiwaSkin === true &&
        !mat.transparent &&
        !mat.userData.isBlushLayer
      ) {
        entry.skinMeshes.push(obj);
      }
    });
  }

  private resolveAssetForSkin(skinId: SkinId): LoadedNaiwaAsset | null {
    if (!this.assets) return null;
    return this.assets.skinModels[skinId] ?? this.assets.baseFrog;
  }

  private rebuildRunnerModel(entry: RunnerEntry, forceHatRebuild: boolean): void {
    const asset = this.resolveAssetForSkin(entry.skinId);
    entry.accessoryRig.root.removeFromParent();

    entry.mixer?.stopAllAction();
    if (entry.mixer) {
      entry.mixer.uncacheRoot(entry.modelRoot);
      entry.mixer = null;
      entry.actions = {};
      entry.currentActionState = null;
      entry.currentAppliedSeq = -1;
    }

    entry.bodyPivot.remove(entry.modelRoot);
    const nextModel = cloneModelSharingGeometry(asset?.template ?? this.baseFrogTemplate);
    this.applyModelRootTransform(nextModel, asset);
    entry.modelRoot = nextModel;
    entry.activeModelUrl = asset?.modelUrl ?? 'fallback';
    entry.useNativeRig = this.shouldUseNativeRig(asset);
    entry.bodyPivot.add(nextModel);

    if (forceHatRebuild) {
      entry.accessoryRig = createSkinAccessoryRig(
        this.santaHatTemplate,
        this.stats,
        this.sharedSkinAssets,
      );
      entry.accessoryRig.setHatEnabled(this.hatEnabled);
    }

    attachRigToHeadBone(
      entry.accessoryRig.root,
      entry.modelRoot,
      entry.bodyPivot,
      this.stats,
      Boolean(asset?.isV9Rig),
    );

    if (entry.useNativeRig) {
      if (entry.laughFaceRig) {
        entry.laughFaceRig.root.removeFromParent();
        entry.laughFaceRig.dispose();
        entry.laughFaceRig = null;
      }
    } else if (!entry.laughFaceRig) {
      entry.laughFaceRig = createLaughFaceRig(this.sharedLaughFaceAssets);
      entry.bodyPivot.add(entry.laughFaceRig.root);
    }

    this.collectSkinMeshes(entry);
    this.setupMixerForEntry(entry, asset);
    this.applyRunnerSkin(entry, entry.skinId, false);
  }

  private applyRunnerSkin(entry: RunnerEntry, skinId: SkinId, allowSwap = true): void {
    entry.skinId = skinId;

    const targetAsset = this.resolveAssetForSkin(skinId);
    const targetUrl = targetAsset?.modelUrl ?? 'fallback';
    if (allowSwap && targetUrl !== entry.activeModelUrl && this.assets) {
      this.rebuildRunnerModel(entry, false);
      return;
    }

    const isBaseModel = !this.assets?.skinModels[skinId];
    if (isBaseModel) {
      const sharedMat = this.getSharedSkinMaterial(skinId);
      if (sharedMat) {
        for (const mesh of entry.skinMeshes) {
          mesh.material = sharedMat;
        }
      }
    }

    entry.accessoryRig.applySkin(skinId);
  }

  private setupMixerForEntry(entry: RunnerEntry, asset: LoadedNaiwaAsset | null): void {
    if (!asset || !asset.hasSkeletalClips) return;
    const mixer = new THREE.AnimationMixer(entry.modelRoot);
    const actions: Partial<Record<AnimationClipName, THREE.AnimationAction>> = {};
    for (const name of ANIMATION_CLIP_NAMES) {
      const clip = asset.classifiedClips[name];
      if (!clip) continue;
      const action = mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      actions[name] = action;
    }
    entry.mixer = mixer;
    entry.actions = actions;
    entry.currentActionState = null;
    entry.currentAppliedSeq = -1;
  }

  private placeEntryOnTrack(entry: RunnerEntry, _elapsedSec: number, instant: boolean): void {
    this.sceneController.getTrackPoint(entry.progress, entry.currentLane, this.tmpPos);
    this.sceneController.getTrackTangent(entry.progress, entry.currentLane, this.tmpTan);

    if (instant) {
      entry.root.position.copy(this.tmpPos);
    } else {
      entry.root.position.lerp(this.tmpPos, 0.35);
    }

    // Model faces +Z forward, so yaw aligns +Z onto track tangent.
    const yaw = Math.atan2(this.tmpTan.x, this.tmpTan.z);
    entry.root.rotation.set(0, yaw, 0);
  }

  private animateEntry(entry: RunnerEntry, dt: number, elapsedSec: number): void {
    const t = elapsedSec + entry.phaseOffset;
    const isOverride = Boolean(entry.actionOverride && entry.actionRemainingSec > 0);
    const targetClip: AnimationClipName = entry.animState;
    const targetTimeScale = isOverride
      ? entry.actionTimeScale
      : entry.isSprinting
        ? entry.sprintTimeScale
        : 1.0;

    if (entry.mixer) {
      const targetAction =
        entry.actions[targetClip] ??
        entry.actions[this.basePose] ??
        entry.actions.run ??
        entry.actions.idle;

      if (targetAction) {
        const triggerSeq = isOverride ? entry.actionTriggerSeq : 0;
        const needsSwitch =
          entry.currentActionState !== targetClip ||
          (isOverride && entry.currentAppliedSeq !== triggerSeq);

        if (needsSwitch) {
          const prevAction = entry.currentActionState
            ? entry.actions[entry.currentActionState]
            : undefined;
          targetAction.setLoop(THREE.LoopRepeat, Infinity);
          targetAction.clampWhenFinished = false;
          targetAction.setEffectiveTimeScale(targetTimeScale);
          targetAction.reset();

          const clipDur = Math.max(0.05, targetAction.getClip().duration);
          if (isOverride && !entry.isTeamAction) {
            // Single action triggers (beer laugh, lollipop palm_fist, stifle, stumble) start cleanly at frame 0!
            targetAction.time = 0;
          } else if (isOverride && entry.isTeamAction) {
            // Subtle row sync wave so team laugh feels organic yet unified!
            targetAction.time = (entry.rowIndex * 0.08) % clipDur;
          } else {
            targetAction.time = (((elapsedSec + entry.phaseOffset) % clipDur) + clipDur) % clipDur;
          }

          if (prevAction && prevAction !== targetAction) {
            targetAction.crossFadeFrom(prevAction, CROSSFADE_SEC, false).play();
          } else {
            targetAction.fadeIn(CROSSFADE_SEC).play();
          }

          entry.currentActionState = targetClip;
          entry.currentAppliedSeq = triggerSeq;
        } else {
          // Smoothly update speed when switching e.g. normal run (1.0x) <-> sprint (1.45x)
          targetAction.setEffectiveTimeScale(targetTimeScale);
        }
      }

      entry.mixer.update(dt);
      // Keep bodyPivot rock-steady upright when AnimationMixer drives bones + morph targets!
      entry.bodyPivot.position.set(0, 0, 0);
      entry.bodyPivot.rotation.set(0, 0, 0);
      entry.bodyPivot.scale.set(1, 1, 1);
      this.updateAuraAndHalo(entry, t);
      return;
    }

    // --- Minimal procedural fallback ONLY when loading without a skeletal/morph GLB ---
    if (targetClip === 'idle') {
      entry.bodyPivot.position.set(0, 0, 0);
      entry.bodyPivot.rotation.set(0, 0, 0);
      entry.bodyPivot.scale.set(1, 1 + Math.sin(t * 2.8) * 0.018, 1);
      entry.laughFaceRig?.setExpression('neutral');
    } else if (isSpecialAction(targetClip)) {
      const heave = Math.sin(t * 24);
      const bob = Math.abs(Math.sin(t * 10)) * 0.08;
      entry.bodyPivot.position.set(0, bob, 0);
      entry.bodyPivot.rotation.set(targetClip === 'palm_fist' ? 0.08 : -0.18 + heave * 0.05, 0, Math.sin(t * 9) * 0.12);
      entry.bodyPivot.scale.set(1, 1 + heave * 0.04, 1);
      entry.laughFaceRig?.setExpression(
        targetClip === 'laugh' && entry.skinId !== 'naiwa_masked' ? 'wide' : 'neutral',
        SKIN_VISUAL_PRESETS[entry.skinId].skinTintHex,
      );
    } else {
      const freq = entry.isSprinting ? 14 : targetClip === 'walk' ? 6.5 : 9.5;
      const amp = entry.isSprinting ? 0.18 : targetClip === 'walk' ? 0.05 : 0.09;
      entry.bodyPivot.position.set(0, Math.abs(Math.sin(t * freq)) * amp, 0);
      entry.bodyPivot.rotation.set(entry.isSprinting ? 0.24 : 0.08, Math.sin(t * freq) * 0.08, Math.sin(t * freq) * 0.08);
      entry.bodyPivot.scale.set(1, 1, 1);
      entry.laughFaceRig?.setExpression('neutral');
    }

    this.updateAuraAndHalo(entry, t);
  }

  private updateAuraAndHalo(entry: RunnerEntry, t: number): void {
    if (entry.animState === 'laugh') {
      const pulse = 1.0 + Math.sin(t * 14) * 0.16;
      entry.auraRing.visible = true;
      entry.auraRing.rotation.set(0, t * 3.5, 0);
      entry.auraRing.scale.set(pulse * 1.18, 1, pulse * 1.18);
      entry.auraMat.color.setHex(entry.isTeamAction ? 0xf472b6 : 0xfacc15);
      entry.auraMat.opacity = 0.50 + Math.sin(t * 16) * 0.15;

      entry.comicHalo.visible = true;
      entry.comicHalo.position.set(0, 1.48 + Math.sin(t * 11) * 0.04, -0.06);
      const mat = entry.isTeamAction ? this.sparkPinkMat : this.sparkGoldMat;
      entry.comicHalo.children.forEach((child, idx) => {
        if (child instanceof THREE.Sprite) {
          child.material = mat;
          const twinkle = 0.13 + Math.sin(t * 14 + idx * 1.7) * 0.045;
          child.scale.setScalar(twinkle);
        }
      });
    } else if (entry.animState === 'palm_fist') {
      const pulse = 1.0 + Math.sin(t * 10) * 0.10;
      entry.auraRing.visible = true;
      entry.auraRing.rotation.set(0, t * 2.0, 0);
      entry.auraRing.scale.set(pulse * 1.12, 1, pulse * 1.12);
      entry.auraMat.color.setHex(0xf59e0b);
      entry.auraMat.opacity = 0.48 + Math.sin(t * 12) * 0.1;
      entry.comicHalo.visible = false;
    } else if (entry.animState === 'stifle') {
      const pulse = 1.0 + Math.sin(t * 12) * 0.09;
      entry.auraRing.visible = true;
      entry.auraRing.rotation.set(0, t * 1.8, 0);
      entry.auraRing.scale.set(pulse * 1.08, 1, pulse * 1.08);
      entry.auraMat.color.setHex(0xfb7185);
      entry.auraMat.opacity = 0.44 + Math.sin(t * 12) * 0.1;
      entry.comicHalo.visible = false;
    } else if (entry.animState === 'stumble') {
      const pulse = 1.0 + Math.sin(t * 14) * 0.12;
      entry.auraRing.visible = true;
      entry.auraRing.rotation.set(0, -t * 2.8, 0);
      entry.auraRing.scale.set(pulse * 1.12, 1, pulse * 1.12);
      entry.auraMat.color.setHex(0xfb923c);
      entry.auraMat.opacity = 0.46 + Math.sin(t * 14) * 0.12;
      entry.comicHalo.visible = false;
    } else if (entry.isSprinting) {
      const pulse = 0.96 + Math.sin(t * 18) * 0.14;
      entry.auraRing.visible = true;
      entry.auraRing.rotation.set(0, 0, 0);
      entry.auraRing.scale.set(pulse * 1.02, 1, pulse * 1.24);
      entry.auraMat.color.setHex(0x38bdf8);
      entry.auraMat.opacity = 0.44 + Math.sin(t * 18) * 0.12;
      entry.comicHalo.visible = false;
    } else {
      entry.auraRing.visible = false;
      entry.auraMat.opacity = 0;
      entry.comicHalo.visible = false;
    }
  }

  private createComicHalo(): THREE.Group {
    const group = new THREE.Group();
    const positions: readonly [number, number, number][] = [
      [-0.28, 0.10, -0.14],
      [-0.18, 0.24, -0.18],
      [0.18, 0.24, -0.18],
      [0.28, 0.10, -0.14],
    ];
    for (const [x, y, z] of positions) {
      const spark = new THREE.Sprite(this.sparkGoldMat);
      spark.position.set(x, y, z);
      spark.scale.setScalar(0.14);
      spark.renderOrder = 11;
      group.add(spark);
    }
    return group;
  }

  private emitSplashPuff(origin: THREE.Vector3, forward: THREE.Vector3): void {
    const puff = this.splashPuffs[this.splashCursor];
    this.splashCursor = (this.splashCursor + 1) % this.splashPuffs.length;

    this.tmpBack.copy(forward).normalize().multiplyScalar(-0.56);
    const sideSign = Math.random() < 0.5 ? -1 : 1;
    const lateral = sideSign * (0.28 + Math.random() * 0.22);
    puff.active = true;
    puff.age = 0;
    puff.lifetime = 0.30 + Math.random() * 0.12;
    puff.mesh.visible = true;
    puff.mesh.position.set(
      origin.x + this.tmpBack.x + -forward.z * lateral,
      0.06 + Math.random() * 0.05,
      origin.z + this.tmpBack.z + forward.x * lateral,
    );
    puff.mesh.scale.setScalar(0.7 + Math.random() * 0.45);
    puff.vx = this.tmpBack.x * 2.4 + (Math.random() - 0.5) * 0.7;
    puff.vy = 1.2 + Math.random() * 0.7;
    puff.vz = this.tmpBack.z * 2.4 + (Math.random() - 0.5) * 0.7;
    puff.mat.opacity = 0.48;
  }

  private updateSplashPuffs(dt: number): void {
    for (const puff of this.splashPuffs) {
      if (!puff.active) continue;
      puff.age += dt;
      if (puff.age >= puff.lifetime) {
        puff.active = false;
        puff.mesh.visible = false;
        continue;
      }
      const u = puff.age / puff.lifetime;
      puff.vy -= 6.5 * dt;
      puff.mesh.position.x += puff.vx * dt;
      puff.mesh.position.y = Math.max(0.02, puff.mesh.position.y + puff.vy * dt);
      puff.mesh.position.z += puff.vz * dt;
      const s = 1 + u * 1.1;
      puff.mesh.scale.setScalar(s);
      puff.mat.opacity = (1 - u) * 0.44;
    }
  }
}

function createFourPointStarTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const c = size / 2;
  ctx.clearRect(0, 0, size, size);

  const glow = ctx.createRadialGradient(c, c, 2, c, c, c * 0.85);
  glow.addColorStop(0, 'rgba(255, 255, 255, 1)');
  glow.addColorStop(0.28, 'rgba(255, 245, 180, 0.72)');
  glow.addColorStop(1, 'rgba(255, 220, 100, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.save();
  ctx.translate(c, c);
  ctx.beginPath();
  const outer = c * 0.78;
  const inner = c * 0.14;
  for (let i = 0; i < 8; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = (i * Math.PI) / 4;
    const x = Math.cos(angle) * r;
    const y = Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
