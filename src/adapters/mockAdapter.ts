import type {
  ConnectionState,
  ConnectionStateHandler,
  ControlAction,
  GiftKey,
  ILiveEventAdapter,
  LiveEvent,
  LiveEventHandler,
  StressTestPreset,
} from '../contracts/index.js';
import {
  createControlEnvelope,
  makeEventId,
  normalizeControlEnvelope,
} from './normalize.js';

export const CONTROL_CHANNEL_NAME = 'naiwa-control';

export type ControlActionHandler = (action: ControlAction) => void;

export interface MockAdapterOptions {
  /** Channel name for cross-tab `/control.html` communication. */
  channelName?: string;
  /**
   * When true (default), receiving a `stress_test` action over BroadcastChannel
   * automatically triggers `runStressTest(...)` in addition to notifying `onControlAction`.
   */
  autoHandleStressTest?: boolean;
}

interface PresetDefaults {
  count: number;
  durationSec: number;
}

const PRESET_DEFAULTS: Record<StressTestPreset, PresetDefaults> = {
  light: { count: 30, durationSec: 1.5 },
  medium: { count: 100, durationSec: 2.0 },
  heavy: { count: 300, durationSec: 2.2 },
  burst_gifts: { count: 120, durationSec: 1.5 },
  egg_flood: { count: 150, durationSec: 1.5 },
};

const DEMO_NAMES = [
  '熬夜跑者',
  '雨夜蛙王',
  '奶盖汽水',
  '冲刺阿杰',
  '田径小满',
  '不服来跑',
  '冰美式蛙',
  '夜市追风',
  '弹幕战神',
  '大啤酒选手',
  '棒棒糖选手',
  '鲜花骑士',
  '起跑线老王',
  '咕噜奶蛙',
  '汗流浃背',
  '腿软也要冲',
  '弯道超蛙',
];

const EGG_COMMENTS = ['666', '666 冲冲冲', '下蛋', '奶蛋雨来了'];
const JOIN_COMMENTS = ['加入', '加入跑步', '上场'];

const GIFT_CATALOG: readonly { key: GiftKey; name: string; diamonds: number }[] = [
  { key: 'heart', name: '小心心', diamonds: 1 },
  { key: 'ticket', name: '人气票', diamonds: 1 },
  { key: 'beer', name: '大啤酒', diamonds: 2 },
  { key: 'lollipop', name: '棒棒糖', diamonds: 9 },
  { key: 'flower', name: '鲜花', diamonds: 10 },
];

/**
 * Local mock live-event adapter supporting:
 * - Cross-tab `BroadcastChannel('naiwa-control')` without requiring the Node gateway.
 * - Optional `onControlAction` hook for camera, weather, quality, audio, hat, reset, and demo actions.
 * - Built-in cancellable stress-test generator (`light`, `medium`, `heavy`, `burst_gifts`, `egg_flood`).
 */
export class MockEventAdapter implements ILiveEventAdapter {
  readonly source = 'mock' as const;

  private _connectionState: ConnectionState = 'disconnected';
  private readonly channelName: string;
  private readonly autoHandleStressTest: boolean;
  private channel: BroadcastChannel | null = null;
  private readonly eventHandlers = new Set<LiveEventHandler>();
  private readonly controlHandlers = new Set<ControlActionHandler>();
  private readonly stateHandlers = new Set<ConnectionStateHandler>();
  private readonly pendingTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly pendingCancelResolvers = new Set<() => void>();
  private runToken = 0;

  constructor(options: MockAdapterOptions = {}) {
    this.channelName = options.channelName ?? CONTROL_CHANNEL_NAME;
    this.autoHandleStressTest = options.autoHandleStressTest ?? true;
  }

  get connectionState(): ConnectionState {
    return this._connectionState;
  }

  start(): void {
    if (this._connectionState === 'connected') {
      return;
    }

    if (typeof BroadcastChannel !== 'undefined' && !this.channel) {
      const channel = new BroadcastChannel(this.channelName);
      channel.onmessage = (ev: MessageEvent) => {
        const envelope = normalizeControlEnvelope(ev.data, 'mock');
        if (!envelope) {
          return;
        }
        this.handleEnvelopeAction(envelope.payload);
      };
      this.channel = channel;
    }

    this.setConnectionState('connected');
  }

  stop(): void {
    this.cancelStressTest();

    if (this.channel) {
      this.channel.onmessage = null;
      this.channel.close();
      this.channel = null;
    }

    this.setConnectionState('disconnected');
  }

  onEvent(handler: LiveEventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

  /**
   * Registers a callback for non-event control actions (`set_camera`, `set_weather`,
   * `set_quality`, `set_audio`, `set_hat`, `reset_round`, `spawn_demo_pack`, `stress_test`).
   * Note: `live_event` payloads are routed exclusively to `onEvent`.
   * When `autoHandleStressTest` is enabled (default), `stress_test` starts `runStressTest`
   * automatically before notifying `onControlAction`.
   */
  onControlAction(handler: ControlActionHandler): () => void {
    this.controlHandlers.add(handler);
    return () => {
      this.controlHandlers.delete(handler);
    };
  }

  onConnectionChange(handler: ConnectionStateHandler): () => void {
    this.stateHandlers.add(handler);
    return () => {
      this.stateHandlers.delete(handler);
    };
  }

  injectEvent(event: LiveEvent): void {
    this.emitEvent(event);
  }

  sendControlAction(action: ControlAction): boolean {
    if (!this.channel) {
      return false;
    }
    this.channel.postMessage(createControlEnvelope(action));
    return true;
  }

  cancelStressTest(): void {
    this.runToken += 1;
    for (const timer of this.pendingTimers) {
      clearTimeout(timer);
    }
    this.pendingTimers.clear();
    for (const resolveCancel of this.pendingCancelResolvers) {
      resolveCancel();
    }
    this.pendingCancelResolvers.clear();
  }

  /**
   * Fires a realistic burst of synthetic live events matching `preset`.
   * Passing `durationSec = 0` emits synchronously. Cancelling via `stop()` or
   * `cancelStressTest()` halts remaining scheduled events and resolves immediately.
   * Starting a new timed run cancels any previous in-flight run.
   * Returns the total number of events actually emitted.
   */
  runStressTest(
    preset: StressTestPreset,
    count?: number,
    durationSec?: number,
  ): Promise<number> {
    const defaults = PRESET_DEFAULTS[preset];
    const totalCount =
      count !== undefined && Number.isFinite(count) && count > 0
        ? Math.floor(count)
        : defaults.count;
    const totalDurationSec =
      durationSec !== undefined && Number.isFinite(durationSec) && durationSec >= 0
        ? durationSec
        : defaults.durationSec;

    const events = this.buildStressEvents(preset, totalCount);
    if (totalDurationSec === 0 || events.length === 0) {
      for (const event of events) {
        this.emitEvent(event);
      }
      return Promise.resolve(events.length);
    }

    this.cancelStressTest();
    const token = this.runToken;
    const totalMs = Math.max(16, Math.round(totalDurationSec * 1000));
    const batchSize = preset === 'heavy' ? 6 : 4;
    const batchCount = Math.ceil(events.length / batchSize);
    const stepMs = batchCount > 1 ? totalMs / (batchCount - 1) : 0;

    return new Promise<number>((resolve) => {
      let emitted = 0;
      let settled = 0;
      let done = false;

      const resolveOnce = () => {
        if (done) {
          return;
        }
        done = true;
        this.pendingCancelResolvers.delete(resolveOnce);
        resolve(emitted);
      };

      this.pendingCancelResolvers.add(resolveOnce);

      for (let b = 0; b < batchCount; b++) {
        const start = b * batchSize;
        const slice = events.slice(start, start + batchSize);
        const delayMs = Math.round(b * stepMs);

        const timer = setTimeout(() => {
          this.pendingTimers.delete(timer);
          settled += 1;
          if (token !== this.runToken || done) {
            resolveOnce();
            return;
          }
          for (const event of slice) {
            this.emitEvent({ ...event, timestamp: Date.now() });
            emitted += 1;
          }
          if (settled === batchCount) {
            resolveOnce();
          }
        }, delayMs);

        this.pendingTimers.add(timer);
      }
    });
  }

  private handleEnvelopeAction(action: ControlAction): void {
    if (action.kind === 'live_event') {
      this.emitEvent(action.event);
      return;
    }

    if (action.kind === 'stress_test' && this.autoHandleStressTest) {
      void this.runStressTest(action.preset, action.count, action.durationSec);
    }

    for (const handler of this.controlHandlers) {
      handler(action);
    }
  }

  private emitEvent(event: LiveEvent): void {
    for (const handler of this.eventHandlers) {
      handler(event);
    }
  }

  private setConnectionState(next: ConnectionState): void {
    if (this._connectionState === next) {
      return;
    }
    this._connectionState = next;
    for (const handler of this.stateHandlers) {
      handler(next);
    }
  }

  private buildStressEvents(preset: StressTestPreset, totalCount: number): LiveEvent[] {
    const events: LiveEvent[] = [];
    const baseTs = Date.now();

    for (let i = 0; i < totalCount; i++) {
      const userIndex = i % 48;
      const userId = `mock_u_${userIndex + 1}`;
      const nickname = `${DEMO_NAMES[userIndex % DEMO_NAMES.length]}${userIndex >= DEMO_NAMES.length ? userIndex : ''}`;
      const id = makeEventId(`stress_${preset}`, `${baseTs}_${i}`);

      if (preset === 'egg_flood') {
        events.push({
          id,
          type: 'comment',
          userId,
          nickname,
          timestamp: baseTs,
          content: EGG_COMMENTS[i % EGG_COMMENTS.length],
          source: 'mock',
        });
        continue;
      }

      if (preset === 'burst_gifts') {
        const gift = GIFT_CATALOG[i % GIFT_CATALOG.length];
        events.push({
          id,
          type: 'gift',
          userId,
          nickname,
          timestamp: baseTs,
          giftKey: gift.key,
          giftName: gift.name,
          giftCount: i % 15 === 0 ? 2 : 1,
          diamondCount: gift.diamonds,
          source: 'mock',
        });
        continue;
      }

      // Deterministic weighted mix for light/medium/heavy so every preset exercises
      // joins, `666` egg rains, and all 5 gifts (`小心心`, `人气票`, `大啤酒`, `棒棒糖`, `鲜花`).
      const slot = i % 20;
      if (slot < 4) {
        events.push({
          id,
          type: slot === 3 ? 'join' : 'comment',
          userId,
          nickname,
          timestamp: baseTs,
          content: slot === 3 ? undefined : JOIN_COMMENTS[i % JOIN_COMMENTS.length],
          source: 'mock',
        });
      } else if (slot < 10) {
        events.push({
          id,
          type: 'comment',
          userId,
          nickname,
          timestamp: baseTs,
          content: EGG_COMMENTS[i % EGG_COMMENTS.length],
          source: 'mock',
        });
      } else {
        const giftIndex = Math.floor((slot - 10) / 2);
        const gift = GIFT_CATALOG[giftIndex];
        events.push({
          id,
          type: 'gift',
          userId,
          nickname,
          timestamp: baseTs,
          giftKey: gift.key,
          giftName: gift.name,
          giftCount: 1,
          diamondCount: gift.diamonds,
          source: 'mock',
        });
      }
    }

    return events;
  }
}
