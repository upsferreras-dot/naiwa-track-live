import type {
  AnimationClipName,
  BasePose,
  CameraMode,
  ConnectionState,
  GiftKey,
  LiveEvent,
  QualityTier,
  SkinId,
  StreamMode,
  ToastLevel,
  WeatherMode,
} from './events.js';

/**
 * Commands emitted by GameplayCore and dispatched to scene/character/effect/audio systems.
 */
export type GameCommand =
  | {
      kind: 'join_runner';
      eventId: string;
      userId: string;
      nickname: string;
      skinId?: SkinId;
      timestamp: number;
    }
  | {
      kind: 'spawn_eggs';
      eventId: string;
      userId: string;
      nickname: string;
      count: number;
      timestamp: number;
    }
  | {
      kind: 'change_skin';
      eventId: string;
      userId: string;
      nickname: string;
      skinId?: SkinId;
      timestamp: number;
    }
  | {
      kind: 'sprint';
      eventId: string;
      userId: string;
      nickname: string;
      durationSec: number;
      giftKey?: GiftKey;
      timeScale?: number;
      timestamp: number;
    }
  | {
      kind: 'play_action_single';
      eventId: string;
      userId: string;
      nickname: string;
      action: AnimationClipName;
      giftKey?: GiftKey;
      durationSec: number;
      timeScale?: number;
      timestamp: number;
    }
  | {
      kind: 'play_action_team';
      eventId: string;
      userId: string;
      nickname: string;
      action: AnimationClipName;
      giftKey?: GiftKey;
      durationSec: number;
      timeScale?: number;
      timestamp: number;
    }
  | {
      kind: 'set_base_pose';
      pose: BasePose;
      timestamp: number;
    }
  | {
      kind: 'round_reset';
      roundNumber: number;
      timestamp: number;
    }
  | {
      kind: 'focus_runner';
      userId: string | null;
      mode: 'single' | 'team' | 'auto';
      durationSec: number;
      action?: AnimationClipName;
      giftKey?: GiftKey;
      timestamp: number;
    };

export type StressTestPreset =
  | 'light'
  | 'medium'
  | 'heavy'
  | 'burst_gifts'
  | 'egg_flood';

/**
 * Control panel actions sent from `/control.html` (via BroadcastChannel or WebSocket).
 */
export type ControlAction =
  | { kind: 'live_event'; event: LiveEvent }
  | { kind: 'stress_test'; preset: StressTestPreset; count?: number; durationSec?: number }
  | { kind: 'set_camera'; mode: CameraMode }
  | { kind: 'set_weather'; weather: WeatherMode }
  | { kind: 'set_quality'; quality: QualityTier }
  | { kind: 'set_audio'; enabled: boolean }
  | { kind: 'set_hat'; enabled: boolean }
  | { kind: 'set_base_pose'; pose: BasePose }
  | { kind: 'preview_action'; action: AnimationClipName; scope?: 'single' | 'team'; durationSec?: number }
  | { kind: 'set_bgm_volume'; volume: number }
  | { kind: 'set_bgm_url'; scope: 'action' | 'gift' | 'default'; key: string; url: string | null }
  | { kind: 'reset_round' }
  | { kind: 'spawn_demo_pack'; count?: number };

export interface ControlEnvelope {
  channel: 'naiwa-control';
  payload: ControlAction;
  timestamp: number;
}

export interface MvpEntry {
  userId: string;
  nickname: string;
  score: number;
  giftCount: number;
  eggCount: number;
  skinId: SkinId;
}

/**
 * Immutable snapshot consumed by the stream overlay HUD and `/control.html`.
 */
export interface HudSnapshot {
  roundNumber: number;
  roundRemainingSec: number;
  roundDurationSec: number;
  activeRunners: number;
  maxRunners: number;
  waitingCount: number;
  queueDepth: number;
  activeSingleActions: number;
  activeSprints: number;
  activeTeamAction: AnimationClipName | null;
  activeTeamRemainingSec: number;
  basePose: BasePose;
  eggCount: number;
  totalEvents: number;
  totalGifts: number;
  mvpList: MvpEntry[];
  toastMessage: string | null;
  toastLevel: ToastLevel;
  fps: number;
  cameraMode: CameraMode;
  weather: WeatherMode;
  quality: QualityTier;
  audioEnabled: boolean;
  bgmVolume: number;
  activeBgmLabel: string | null;
  hatEnabled: boolean;
  streamMode: StreamMode;
  connectionState: ConnectionState;
}
