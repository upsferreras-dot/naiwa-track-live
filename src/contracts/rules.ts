import type {
  AnimationClipName,
  BasePose,
  CameraMode,
  GiftKey,
  QualityTier,
  SkinId,
  WeatherMode,
} from './events.js';

export type GiftAction =
  | 'sprint'
  | 'laugh_single'
  | 'palm_fist_single'
  | 'laugh_team'
  | 'change_skin'
  | 'stifle_single'
  | 'stumble_single';

export interface JoinRules {
  allowCommentKeywords: string[];
  allowLike: boolean;
  allowFansclub: boolean;
}

export interface EggRainRules {
  commentKeywords: string[];
  eggsPerTrigger: number;
  batchWindowMs: number;
  maxPerBatch: number;
}

export interface GiftRule {
  label: string;
  diamonds: number;
  action: GiftAction;
  clip?: AnimationClipName;
  timeScale?: number;
  durationSec?: number;
  alsoChangeSkin?: boolean;
}

export interface QueueRules {
  singleActionConcurrency: number;
  singleLaughConcurrency: number;
  singlePalmFistConcurrency: number;
  sprintConcurrency: number;
  maxQueueDepth: number;
  maxWaitSec: number;
  teamExtendCapSec: number;
  singleCooldownMs: number;
}

export interface DefaultSettings {
  hatEnabled: boolean;
  audioEnabled: boolean;
  weather: WeatherMode;
  cameraMode: CameraMode;
  quality: QualityTier;
  seedDemoRunners: number;
  basePose: BasePose;
  bgmVolume: number;
  modelUrl: string;
}

export interface SkinVariant {
  id: SkinId;
  label: string;
  description: string;
  accentHex: string;
  /** Optional GLB URL override; null uses the default rigged model with variant styling. */
  modelUrl?: string | null;
}

export interface BgmConfig {
  volume: number;
  fadeMs: number;
  duckAmbientRatio: number;
  defaultUrl: string | null;
  byAction: Record<AnimationClipName, string | null>;
  byGift: Record<GiftKey, string | null>;
}

/**
 * Strongly typed schema matching `config/rules.json`.
 */
export interface GameRules {
  roundDurationSec: number;
  maxActiveRunners: number;
  maxWaitingQueue: number;
  maxEggs: number;
  join: JoinRules;
  eggRain: EggRainRules;
  gifts: Record<GiftKey, GiftRule>;
  queue: QueueRules;
  defaults: DefaultSettings;
  bgm: BgmConfig;
  skins: SkinVariant[];
}
