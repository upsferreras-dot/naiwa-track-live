/**
 * Core event, animation, gift, skin, camera, weather, quality, and connection primitives
 * shared across browser modules, tests, and the local Node gateway.
 */

export type LiveEventType = 'join' | 'comment' | 'gift' | 'like' | 'fansclub';

export type LiveEventSource = 'mock' | 'ws' | 'douyin_open';

export const ANIMATION_CLIP_NAMES = [
  'idle',
  'walk',
  'run',
  'stifle',
  'laugh',
  'palm_fist',
  'stumble',
] as const;
export type AnimationClipName = (typeof ANIMATION_CLIP_NAMES)[number];

export const BASE_POSES = ['run', 'walk', 'idle'] as const;
export type BasePose = (typeof BASE_POSES)[number];

export const GIFT_KEYS = ['heart', 'ticket', 'beer', 'lollipop', 'flower'] as const;
export type GiftKey = (typeof GIFT_KEYS)[number];

export const SKIN_IDS = [
  'naiwa_default',
  'naiwa_muscle',
  'naiwa_cute',
  'naiwa_masked',
] as const;
export type SkinId = (typeof SKIN_IDS)[number];

export type RunnerAnimState = AnimationClipName;

export const CAMERA_MODES = ['auto', 'wide', 'low_puddle', 'closeup', 'team_hero'] as const;
export type CameraMode = (typeof CAMERA_MODES)[number];

export const WEATHER_MODES = ['rainy', 'drizzle', 'clear_night'] as const;
export type WeatherMode = (typeof WEATHER_MODES)[number];

export const QUALITY_TIERS = ['high', 'balanced', 'lite'] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];

export type ToastLevel = 'info' | 'success' | 'warning' | 'error';

export type StreamMode = 'demo' | 'live_ws' | 'douyin_open';

export type ConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

/**
 * Normalized inbound live-room interaction event consumed by GameplayCore.
 */
export interface LiveEvent {
  id: string;
  type: LiveEventType;
  userId: string;
  nickname: string;
  timestamp: number;
  content?: string;
  giftKey?: GiftKey;
  giftName?: string;
  giftCount?: number;
  diamondCount?: number;
  likeCount?: number;
  source: LiveEventSource;
}

export function isAnimationClipName(value: string): value is AnimationClipName {
  return (ANIMATION_CLIP_NAMES as readonly string[]).includes(value);
}

export function isBasePose(value: string): value is BasePose {
  return (BASE_POSES as readonly string[]).includes(value);
}

export function isGiftKey(value: string): value is GiftKey {
  return (GIFT_KEYS as readonly string[]).includes(value);
}

export function isSkinId(value: string): value is SkinId {
  return (SKIN_IDS as readonly string[]).includes(value);
}
