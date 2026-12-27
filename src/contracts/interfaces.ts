import type { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three';
import type { ControlAction, GameCommand, HudSnapshot } from './commands.js';
import type {
  AnimationClipName,
  BasePose,
  CameraMode,
  ConnectionState,
  GiftKey,
  LiveEvent,
  LiveEventSource,
  QualityTier,
  RunnerAnimState,
  SkinId,
  WeatherMode,
} from './events.js';
import type { BgmConfig, GameRules } from './rules.js';

export interface CameraFocusTarget {
  position: Vector3;
  lookAt?: Vector3;
  mode: 'single' | 'team';
}

export interface RunnerStateSummary {
  userId: string;
  nickname: string;
  skinId: SkinId;
  lane: number;
  animState: RunnerAnimState;
  progress: number;
  isFocused: boolean;
}

export interface ISceneController {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  readonly renderer: WebGLRenderer;
  setCameraMode(mode: CameraMode): void;
  getCameraMode(): CameraMode;
  setWeather(weather: WeatherMode): void;
  getWeather(): WeatherMode;
  setQuality(quality: QualityTier): void;
  getQuality(): QualityTier;
  setFocusTarget(target: CameraFocusTarget | null): void;
  setPackAnchor?(position: Vector3 | null): void;
  setTeamHeroActive(active: boolean): void;
  getTrackPoint(progress: number, lane: number, out?: Vector3): Vector3;
  getTrackTangent(progress: number, lane: number, out?: Vector3): Vector3;
  update(dt: number, elapsedSec: number): void;
  render(): void;
  resize(width: number, height: number): void;
  dispose(): void;
}

export interface IRunnerSystem {
  init(): Promise<void>;
  addOrGetRunner(userId: string, nickname: string, skinId?: SkinId): boolean;
  removeRunner(userId: string): boolean;
  hasRunner(userId: string): boolean;
  setRunnerSkin(userId: string, skinId: SkinId): boolean;
  setBasePose(pose: BasePose): void;
  triggerSprint(userId: string, durationSec: number, timeScale?: number): boolean;
  triggerAction(
    userId: string,
    action: AnimationClipName,
    durationSec: number,
    timeScale?: number,
  ): boolean;
  triggerTeamAction(
    action: AnimationClipName,
    durationSec: number,
    timeScale?: number,
  ): void;
  setSpotlightRunner?(userId: string | null, durationSec?: number, leadMeters?: number): void;
  clearActions?(): void;
  /** @deprecated Prefer `triggerAction`. */
  triggerBengbuzhu?(userId: string, durationSec: number): boolean;
  /** @deprecated Prefer `triggerTeamAction`. */
  triggerTeamBengbuzhu?(durationSec: number): void;
  setHatEnabled(enabled: boolean): void;
  getRunnerWorldPosition(userId: string, out?: Vector3): Vector3 | null;
  getActiveCount(): number;
  getSummaries(): RunnerStateSummary[];
  reset(seedDemoCount?: number): void;
  update(dt: number, elapsedSec: number): void;
  dispose(): void;
}

export interface IEggRainSystem {
  spawnEggs(count: number, origin?: Vector3): number;
  getActiveEggCount(): number;
  getMaxEggs(): number;
  setQuality(quality: QualityTier): void;
  clear(): void;
  update(dt: number, elapsedSec: number): void;
  dispose(): void;
}

export interface IAudioController {
  setEnabled(enabled: boolean): void;
  isEnabled(): boolean;
  setWeather(weather: WeatherMode): void;
  playJoin(): void;
  playEggBounce(): void;
  playSkinChange(): void;
  playSprint(): void;
  playActionBgm(
    actionName: string,
    options?: { giftKey?: GiftKey; durationSec?: number; volume?: number },
  ): void;
  stopActionBgm(fadeMs?: number): void;
  setBgmVolume(volume: number): void;
  getBgmVolume(): number;
  getActiveBgmLabel(): string | null;
  registerBgmUrl(scope: 'action' | 'gift' | 'default', key: string, url: string | null): void;
  configureBgm?(config: BgmConfig): void;
  /** @deprecated Prefer `playActionBgm`. */
  playBengbuzhu?(team?: boolean): void;
  playRoundReset(): void;
  unlock(): Promise<void>;
  dispose(): void;
}

export type LiveEventHandler = (event: LiveEvent) => void;
export type ConnectionStateHandler = (state: ConnectionState) => void;

export interface ILiveEventAdapter {
  readonly source: LiveEventSource;
  readonly connectionState: ConnectionState;
  start(): Promise<void> | void;
  stop(): Promise<void> | void;
  onEvent(handler: LiveEventHandler): () => void;
  onConnectionChange(handler: ConnectionStateHandler): () => void;
  injectEvent?(event: LiveEvent): void;
}

export type CommandHandler = (commands: GameCommand[]) => void;
export type SnapshotHandler = (snapshot: HudSnapshot) => void;

export interface IGameplayCore {
  readonly rules: GameRules;
  ingestEvent(event: LiveEvent): GameCommand[];
  applyControlAction(action: ControlAction): GameCommand[];
  tick(dt: number, nowMs?: number): GameCommand[];
  resetRound(nowMs?: number): GameCommand[];
  getSnapshot(): HudSnapshot;
  getRules(): GameRules;
  onCommands(handler: CommandHandler): () => void;
  onSnapshot(handler: SnapshotHandler): () => void;
}
