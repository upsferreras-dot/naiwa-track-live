import {
  SKIN_IDS,
  type AnimationClipName,
  type BasePose,
  type CameraMode,
  type CommandHandler,
  type ConnectionState,
  type ControlAction,
  type GameCommand,
  type GameRules,
  type GiftKey,
  type HudSnapshot,
  type IGameplayCore,
  type LiveEvent,
  type MvpEntry,
  type QualityTier,
  type SkinId,
  type SnapshotHandler,
  type StreamMode,
  type ToastLevel,
  type WeatherMode,
} from '../contracts/index.js';
import { ActionQueue, type QueueEntry } from './actionQueue.js';
import { RunnerRoster } from './runnerRoster.js';

export interface GameplayCoreOptions {
  streamMode?: StreamMode;
  nowMs?: number;
}

interface QueuedActionPayload {
  eventId: string;
  userId: string;
  nickname: string;
  durationSec: number;
  action?: AnimationClipName;
  giftKey?: GiftKey;
  giftLabel?: string;
  timeScale?: number;
}

const ACTION_LABELS: Record<AnimationClipName, string> = {
  idle: '待机',
  walk: '散步',
  run: '跑步',
  stifle: '憋笑',
  laugh: '大笑',
  palm_fist: '上掌下拳',
  stumble: '踉跄',
};

const DEFAULT_PREVIEW_DURATION_BY_CLIP: Record<AnimationClipName, number> = {
  idle: 2.5,
  walk: 2.5,
  run: 2.0,
  stifle: 2.5,
  laugh: 2.0,
  palm_fist: 2.67,
  stumble: 2.0,
};

const BGM_SCOPE_LABELS: Record<'action' | 'gift' | 'default', string> = {
  action: '动作',
  gift: '礼物',
  default: '默认',
};

function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) {
    return 0.7;
  }
  return Math.max(0, Math.min(1, volume));
}

function formatDuration(sec: number): string {
  const rounded = Math.round(sec * 100) / 100;
  return Math.abs(Math.round(rounded * 10) - rounded * 10) < 1e-6
    ? rounded.toFixed(1)
    : rounded.toFixed(2);
}

interface PendingEggBatch {
  eventId: string;
  userId: string;
  nickname: string;
  count: number;
}

const DEMO_NICKNAMES = [
  '蛙仔一号',
  '雨夜飞蛙',
  '奶泡冲刺',
  '铁腿小青',
  '绿皮小超人',
  '夜跑课代表',
  '水坑跳跃王',
  '蛙鸣闪电',
  '早八不迟到',
  '严苛教练员',
  '奶蛋守护者',
  '雨衣小选手',
];

const DEFAULT_TOAST_TTL_SEC = 3.5;
const WARNING_TOAST_TTL_SEC = 4.0;
const SNAPSHOT_THROTTLE_MS = 100;
const MAX_SINGLE_EVENT_REPEATS = 20;
const MAX_KEYWORD_SENTENCE_LEN = 16;

function cloneRules(rules: GameRules): GameRules {
  return JSON.parse(JSON.stringify(rules)) as GameRules;
}

/**
 * Deterministic game rules engine managing round timer, runner roster capacity,
 * egg-rain batch throttling, FIFO action queues, team effects, toast state,
 * MVP leaderboard, and throttled HUD snapshots.
 */
export class GameplayCore implements IGameplayCore {
  readonly rules: GameRules;

  private readonly roster: RunnerRoster;
  private readonly singleQueue: ActionQueue<QueuedActionPayload>;
  private readonly sprintQueue: ActionQueue<QueuedActionPayload>;
  private readonly commandHandlers = new Set<CommandHandler>();
  private readonly snapshotHandlers = new Set<SnapshotHandler>();
  private readonly skinLabels = new Map<SkinId, string>();

  private nowMs: number;
  private lastSnapshotEmitMs: number;

  private roundNumber = 1;
  private roundRemainingSec: number;
  private activeTeamAction: AnimationClipName | null = null;
  private activeTeamRemainingSec = 0;

  private eggCount = 0;
  private totalEvents = 0;
  private totalGifts = 0;
  private fps = 60;

  private pendingEggBatch: PendingEggBatch | null = null;
  private lastEggFlushMs: number | null = null;

  private lastRoundMvp: MvpEntry[] = [];

  private toastMessage: string | null = null;
  private toastLevel: ToastLevel = 'info';
  private toastRemainingSec = 0;

  private cameraMode: CameraMode;
  private weather: WeatherMode;
  private quality: QualityTier;
  private basePose: BasePose;
  private audioEnabled: boolean;
  private bgmVolume: number;
  private activeBgmLabel: string | null = null;
  private hatEnabled: boolean;
  private readonly streamMode: StreamMode;
  private connectionState: ConnectionState;

  private demoSeedCounter = 0;
  private previewSeq = 0;

  constructor(rules: GameRules, options?: GameplayCoreOptions) {
    this.rules = cloneRules(rules);
    this.nowMs = options?.nowMs ?? Date.now();
    this.lastSnapshotEmitMs = this.nowMs - SNAPSHOT_THROTTLE_MS;

    this.roundRemainingSec = Math.max(1, this.rules.roundDurationSec);
    this.cameraMode = this.rules.defaults.cameraMode;
    this.weather = this.rules.defaults.weather;
    this.quality = this.rules.defaults.quality;
    this.basePose = this.rules.defaults.basePose;
    this.audioEnabled = this.rules.defaults.audioEnabled;
    this.bgmVolume = clampVolume(this.rules.defaults.bgmVolume);
    this.hatEnabled = this.rules.defaults.hatEnabled;
    this.streamMode = options?.streamMode ?? 'demo';
    this.connectionState =
      this.streamMode === 'demo' ? 'connected' : 'disconnected';

    for (const variant of this.rules.skins) {
      this.skinLabels.set(variant.id, variant.label);
    }

    this.roster = new RunnerRoster({
      maxActiveRunners: this.rules.maxActiveRunners,
      maxWaitingQueue: this.rules.maxWaitingQueue,
    });

    const singleConcurrency =
      this.rules.queue.singleActionConcurrency ??
      this.rules.queue.singleLaughConcurrency ??
      1;
    this.singleQueue = new ActionQueue<QueuedActionPayload>({
      concurrency: singleConcurrency,
      maxDepth: this.rules.queue.maxQueueDepth,
      maxWaitSec: this.rules.queue.maxWaitSec,
      cooldownMs: this.rules.queue.singleCooldownMs,
      nowMs: this.nowMs,
    });

    this.sprintQueue = new ActionQueue<QueuedActionPayload>({
      concurrency: this.rules.queue.sprintConcurrency,
      maxDepth: this.rules.queue.maxQueueDepth,
      maxWaitSec: this.rules.queue.maxWaitSec,
      cooldownMs: this.rules.queue.singleCooldownMs,
      nowMs: this.nowMs,
    });
  }

  ingestEvent(event: LiveEvent): GameCommand[] {
    const commands = this.handleIngestEvent(event);
    this.emitCommandsAndSnapshot(commands, true);
    return commands;
  }

  applyControlAction(action: ControlAction): GameCommand[] {
    const commands = this.handleControlAction(action);
    this.emitCommandsAndSnapshot(commands, true);
    return commands;
  }

  tick(dt: number, nowMs?: number): GameCommand[] {
    const safeDt = Number.isFinite(dt) ? Math.max(0, dt) : 0;
    if (nowMs !== undefined && Number.isFinite(nowMs) && nowMs >= this.nowMs) {
      this.nowMs = nowMs;
    } else {
      this.nowMs += safeDt * 1000;
    }

    const commands: GameCommand[] = [];
    let snapshotDirty = false;

    // 1. Flush throttled egg rain batch if window elapsed.
    const flushedEgg = this.flushPendingEggsIfReady();
    if (flushedEgg) {
      commands.push(flushedEgg);
      snapshotDirty = true;
    }

    // 2. Advance active team action timer.
    if (this.activeTeamRemainingSec > 0) {
      this.activeTeamRemainingSec = Math.max(
        0,
        this.activeTeamRemainingSec - safeDt,
      );
      if (this.activeTeamRemainingSec <= 1e-6) {
        this.activeTeamRemainingSec = 0;
        this.activeTeamAction = null;
        snapshotDirty = true;
      }
    }

    // 3. Advance FIFO action queues (single spotlight action first so it holds camera priority).
    const singleTick = this.singleQueue.tick(safeDt, this.nowMs);
    const sprintTick = this.sprintQueue.tick(safeDt, this.nowMs);

    for (const entry of singleTick.started) {
      commands.push(...this.buildSingleStartCommands(entry));
      const clip = entry.payload.action ?? 'laugh';
      const actionLabel = ACTION_LABELS[clip];
      const prefix = entry.payload.giftLabel
        ? `${entry.payload.nickname} 送出${entry.payload.giftLabel}！`
        : `${entry.payload.nickname} `;
      this.setToast(
        `${prefix}开始${actionLabel} ${formatDuration(entry.payload.durationSec)}s`,
        'success',
      );
      snapshotDirty = true;
    }

    for (const entry of sprintTick.started) {
      commands.push(...this.buildSprintStartCommands(entry));
      this.setToast(
        `${entry.payload.nickname} 冲刺登场！全速 ${formatDuration(entry.payload.durationSec)}s`,
        'info',
      );
      snapshotDirty = true;
    }

    const expiredTotal = singleTick.expired.length + sprintTick.expired.length;
    if (expiredTotal > 0) {
      this.setToast(`排队超时，已清理 ${expiredTotal} 个过期动作`, 'warning');
      snapshotDirty = true;
    }

    if (
      singleTick.completed.length > 0 ||
      sprintTick.completed.length > 0
    ) {
      snapshotDirty = true;
    }

    // 4. Promote waiting runners onto the track when busy runners become idle.
    const promoted = this.roster.promoteWaiting(this.nowMs, (id) =>
      this.isRunnerBusy(id),
    );
    for (const item of promoted) {
      commands.push({
        kind: 'join_runner',
        eventId: `promote_${this.nowMs}_${item.entry.userId}`,
        userId: item.entry.userId,
        nickname: item.entry.nickname,
        skinId: item.entry.skinId,
        timestamp: this.nowMs,
      });
      snapshotDirty = true;
    }

    // 5. Update toast TTL.
    if (this.toastMessage !== null) {
      this.toastRemainingSec -= safeDt;
      if (this.toastRemainingSec <= 1e-6) {
        this.toastMessage = null;
        this.toastLevel = 'info';
        this.toastRemainingSec = 0;
        snapshotDirty = true;
      }
    }

    // 6. Advance round countdown and wrap cleanly.
    this.roundRemainingSec -= safeDt;
    if (this.roundRemainingSec <= 1e-6) {
      commands.push(...this.performRoundReset());
      snapshotDirty = true;
    }

    if (commands.length > 0) {
      this.notifyCommands(commands);
    }
    if (snapshotDirty || this.nowMs - this.lastSnapshotEmitMs >= SNAPSHOT_THROTTLE_MS) {
      this.emitSnapshot(false);
    }

    return commands;
  }

  resetRound(nowMs?: number): GameCommand[] {
    if (nowMs !== undefined && Number.isFinite(nowMs) && nowMs >= this.nowMs) {
      this.nowMs = nowMs;
    }
    const commands = this.performRoundReset();
    this.emitCommandsAndSnapshot(commands, true);
    return commands;
  }

  getSnapshot(): HudSnapshot {
    return {
      roundNumber: this.roundNumber,
      roundRemainingSec: Math.max(0, Number(this.roundRemainingSec.toFixed(3))),
      roundDurationSec: this.rules.roundDurationSec,
      activeRunners: this.roster.activeCount,
      maxRunners: this.rules.maxActiveRunners,
      waitingCount: this.roster.waitingCount,
      queueDepth: this.getTotalQueueDepth(),
      activeSingleActions: this.singleQueue.activeCount,
      activeSprints: this.sprintQueue.activeCount,
      activeTeamAction: this.activeTeamAction,
      activeTeamRemainingSec: Math.max(
        0,
        Number(this.activeTeamRemainingSec.toFixed(3)),
      ),
      basePose: this.basePose,
      eggCount: this.eggCount,
      totalEvents: this.totalEvents,
      totalGifts: this.totalGifts,
      mvpList: this.roster.getMvpList(5),
      toastMessage: this.toastMessage,
      toastLevel: this.toastLevel,
      fps: this.fps,
      cameraMode: this.cameraMode,
      weather: this.weather,
      quality: this.quality,
      audioEnabled: this.audioEnabled,
      bgmVolume: this.bgmVolume,
      activeBgmLabel: this.activeBgmLabel,
      hatEnabled: this.hatEnabled,
      streamMode: this.streamMode,
      connectionState: this.connectionState,
    };
  }

  getRules(): GameRules {
    return cloneRules(this.rules);
  }

  getLastRoundMvp(): MvpEntry[] {
    return this.lastRoundMvp.map((entry) => ({ ...entry }));
  }

  getQueueStats(): {
    singleDepth: number;
    singleActive: number;
    singleDropped: number;
    singleExpired: number;
    singleMerged: number;
    sprintDepth: number;
    sprintActive: number;
    sprintDropped: number;
    sprintExpired: number;
    sprintMerged: number;
  } {
    return {
      singleDepth: this.singleQueue.depth,
      singleActive: this.singleQueue.activeCount,
      singleDropped: this.singleQueue.droppedCount,
      singleExpired: this.singleQueue.expiredCount,
      singleMerged: this.singleQueue.mergedCount,
      sprintDepth: this.sprintQueue.depth,
      sprintActive: this.sprintQueue.activeCount,
      sprintDropped: this.sprintQueue.droppedCount,
      sprintExpired: this.sprintQueue.expiredCount,
      sprintMerged: this.sprintQueue.mergedCount,
    };
  }

  setEggCount(count: number): void {
    this.eggCount = Math.max(0, Math.floor(count));
  }

  setFps(fps: number): void {
    this.fps = Math.max(0, Number.isFinite(fps) ? fps : 0);
  }

  setActiveBgmLabel(label: string | null): void {
    const normalized = label && label.trim().length > 0 ? label.trim() : null;
    if (this.activeBgmLabel !== normalized) {
      this.activeBgmLabel = normalized;
      this.emitSnapshot(true);
    }
  }

  setConnectionState(state: ConnectionState): void {
    if (this.connectionState !== state) {
      this.connectionState = state;
      this.emitSnapshot(true);
    }
  }

  onCommands(handler: CommandHandler): () => void {
    this.commandHandlers.add(handler);
    return () => {
      this.commandHandlers.delete(handler);
    };
  }

  onSnapshot(handler: SnapshotHandler): () => void {
    this.snapshotHandlers.add(handler);
    return () => {
      this.snapshotHandlers.delete(handler);
    };
  }

  private handleIngestEvent(event: LiveEvent): GameCommand[] {
    if (Number.isFinite(event.timestamp) && event.timestamp > this.nowMs) {
      this.nowMs = event.timestamp;
    }

    this.totalEvents += 1;
    const commands: GameCommand[] = [];

    switch (event.type) {
      case 'join': {
        commands.push(...this.ensureRunnerAndBuildJoin(event.id, event.userId, event.nickname, 1));
        break;
      }
      case 'comment': {
        const text = (event.content ?? '').trim().toLowerCase();
        if (!text) {
          break;
        }
        if (this.matchesKeyword(text, this.rules.join.allowCommentKeywords)) {
          commands.push(
            ...this.ensureRunnerAndBuildJoin(event.id, event.userId, event.nickname, 1),
          );
        }
        if (this.matchesKeyword(text, this.rules.eggRain.commentKeywords)) {
          const eggCmd = this.handleEggTrigger(event);
          if (eggCmd) {
            commands.push(eggCmd);
          }
        }
        break;
      }
      case 'like': {
        if (this.rules.join.allowLike) {
          const bump = Math.min(Math.max(1, Math.floor(event.likeCount ?? 1)), 10);
          const joinCmds = this.ensureRunnerAndBuildJoin(
            event.id,
            event.userId,
            event.nickname,
            0,
            false,
          );
          commands.push(...joinCmds);
          this.roster.addScore(event.userId, bump, this.nowMs);
        }
        break;
      }
      case 'fansclub': {
        if (this.rules.join.allowFansclub) {
          const joinCmds = this.ensureRunnerAndBuildJoin(
            event.id,
            event.userId,
            event.nickname,
            0,
            false,
          );
          commands.push(...joinCmds);
          this.roster.addScore(event.userId, 15, this.nowMs);
          this.setToast(`${event.nickname} 加入粉丝团！欢迎上场`, 'success');
        }
        break;
      }
      case 'gift': {
        commands.push(...this.handleGiftEvent(event));
        break;
      }
    }

    return commands;
  }

  private handleControlAction(action: ControlAction): GameCommand[] {
    switch (action.kind) {
      case 'live_event':
        return this.handleIngestEvent(action.event);
      case 'set_camera':
        this.cameraMode = action.mode;
        return [];
      case 'set_weather':
        this.weather = action.weather;
        return [];
      case 'set_quality':
        this.quality = action.quality;
        return [];
      case 'set_audio':
        this.audioEnabled = action.enabled;
        return [];
      case 'set_hat':
        this.hatEnabled = action.enabled;
        return [];
      case 'set_base_pose':
        this.basePose = action.pose;
        this.setToast(`基础姿态切换：${ACTION_LABELS[action.pose]}`, 'info');
        return [
          {
            kind: 'set_base_pose',
            pose: action.pose,
            timestamp: this.nowMs,
          },
        ];
      case 'preview_action': {
        this.previewSeq += 1;
        const scope = action.scope ?? 'single';
        const rawDuration =
          action.durationSec !== undefined &&
          Number.isFinite(action.durationSec) &&
          action.durationSec > 0
            ? action.durationSec
            : scope === 'team'
              ? 3.0
              : DEFAULT_PREVIEW_DURATION_BY_CLIP[action.action];
        const actionLabel = ACTION_LABELS[action.action];

        if (scope === 'team') {
          const durationSec = Math.min(this.rules.queue.teamExtendCapSec, rawDuration);
          this.activeTeamAction = action.action;
          this.activeTeamRemainingSec = durationSec;
          this.setToast(
            `预览全队动作：${actionLabel} ${formatDuration(durationSec)}s`,
            'info',
          );
          return [
            {
              kind: 'play_action_team',
              eventId: `preview_team_${this.nowMs}_${this.previewSeq}`,
              userId: 'preview_actor',
              nickname: '动作预览',
              action: action.action,
              durationSec: Number(durationSec.toFixed(3)),
              timeScale: 1.0,
              timestamp: this.nowMs,
            },
            {
              kind: 'focus_runner',
              userId: null,
              mode: 'team',
              durationSec: Number(durationSec.toFixed(3)),
              action: action.action,
              timestamp: this.nowMs,
            },
          ];
        }

        const commands: GameCommand[] = [];
        const existingRunners = this.roster.getActiveRunners();
        let heroUserId: string;
        let heroNickname: string;

        if (existingRunners.length > 0) {
          heroUserId = existingRunners[0].userId;
          heroNickname = existingRunners[0].nickname;
          this.roster.ensureRunner(heroUserId, heroNickname, this.nowMs, {
            isBusy: (id) => this.isRunnerBusy(id),
          });
        } else {
          heroUserId = 'preview_actor';
          heroNickname = '预览奶蛙';
          const joinRes = this.roster.ensureRunner(heroUserId, heroNickname, this.nowMs, {
            isDemo: true,
            isBusy: (id) => this.isRunnerBusy(id),
          });
          if (joinRes.status === 'joined') {
            commands.push({
              kind: 'join_runner',
              eventId: `preview_join_${this.nowMs}_${this.previewSeq}`,
              userId: joinRes.entry.userId,
              nickname: joinRes.entry.nickname,
              skinId: joinRes.entry.skinId,
              timestamp: this.nowMs,
            });
          }
        }

        this.setToast(
          `预览动作：${heroNickname} · ${actionLabel} ${formatDuration(rawDuration)}s`,
          'info',
        );
        commands.push(
          {
            kind: 'play_action_single',
            eventId: `preview_single_${this.nowMs}_${this.previewSeq}`,
            userId: heroUserId,
            nickname: heroNickname,
            action: action.action,
            durationSec: Number(rawDuration.toFixed(3)),
            timeScale: 1.0,
            timestamp: this.nowMs,
          },
          {
            kind: 'focus_runner',
            userId: heroUserId,
            mode: 'single',
            durationSec: Number(rawDuration.toFixed(3)),
            action: action.action,
            timestamp: this.nowMs,
          },
        );
        return commands;
      }
      case 'set_bgm_volume':
        if (Number.isFinite(action.volume)) {
          this.bgmVolume = Math.max(0, Math.min(1, action.volume));
        }
        return [];
      case 'set_bgm_url': {
        const scopeLabel = BGM_SCOPE_LABELS[action.scope];
        if (action.url) {
          this.setToast(`已更新音乐源：${scopeLabel}/${action.key}`, 'success');
        } else {
          this.setToast(`已清除音乐源：${scopeLabel}/${action.key}`, 'info');
        }
        return [];
      }
      case 'reset_round':
        return this.performRoundReset();
      case 'spawn_demo_pack': {
        const count = Math.max(
          1,
          Math.min(Math.floor(action.count ?? 6), this.rules.maxActiveRunners),
        );
        const commands: GameCommand[] = [];
        for (let i = 0; i < count; i += 1) {
          const idx = this.demoSeedCounter++;
          const nickname = DEMO_NICKNAMES[idx % DEMO_NICKNAMES.length];
          const skinId = SKIN_IDS[idx % SKIN_IDS.length];
          const userId = `demo_${idx + 1}`;
          const res = this.roster.ensureRunner(userId, nickname, this.nowMs, {
            skinId,
            isDemo: true,
            isBusy: (id) => this.isRunnerBusy(id),
          });
          if (res.status === 'joined') {
            commands.push({
              kind: 'join_runner',
              eventId: `demo_join_${this.nowMs}_${idx + 1}`,
              userId: res.entry.userId,
              nickname: res.entry.nickname,
              skinId: res.entry.skinId,
              timestamp: this.nowMs,
            });
          }
        }
        if (commands.length > 0) {
          this.setToast(`已补充 ${commands.length} 位陪跑奶蛙`, 'info');
        }
        return commands;
      }
      case 'stress_test':
        return [];
    }
  }

  private ensureRunnerAndBuildJoin(
    eventId: string,
    userId: string,
    nickname: string,
    initialJoinScore: number,
    showToast = true,
  ): GameCommand[] {
    const res = this.roster.ensureRunner(userId, nickname, this.nowMs, {
      isDemo: false,
      isBusy: (id) => this.isRunnerBusy(id),
    });

    if (res.status === 'joined') {
      if (initialJoinScore > 0) {
        this.roster.addScore(userId, initialJoinScore, this.nowMs);
      }
      if (showToast) {
        this.setToast(`${nickname} 加入了严苛训练`, 'info');
      }
      return [
        {
          kind: 'join_runner',
          eventId,
          userId: res.entry.userId,
          nickname: res.entry.nickname,
          skinId: res.entry.skinId,
          timestamp: this.nowMs,
        },
      ];
    }

    if (res.status === 'queued' && showToast) {
      this.setToast(`${nickname} 已进入候场区（第 ${this.roster.waitingCount} 位）`, 'warning');
    }

    return [];
  }

  private handleEggTrigger(event: LiveEvent): GameCommand | null {
    const eggsPerTrigger = Math.max(1, this.rules.eggRain.eggsPerTrigger);
    const maxPerBatch = Math.max(1, this.rules.eggRain.maxPerBatch);
    const batchWindowMs = Math.max(0, this.rules.eggRain.batchWindowMs);

    this.roster.recordEggContribution(
      event.userId,
      event.nickname,
      eggsPerTrigger,
      eggsPerTrigger,
      this.nowMs,
    );

    const windowElapsed =
      this.lastEggFlushMs === null ||
      this.nowMs - this.lastEggFlushMs >= batchWindowMs;

    if (windowElapsed) {
      const total = (this.pendingEggBatch?.count ?? 0) + eggsPerTrigger;
      const emitCount = Math.min(maxPerBatch, total);
      this.pendingEggBatch = null;
      this.lastEggFlushMs = this.nowMs;
      return {
        kind: 'spawn_eggs',
        eventId: event.id,
        userId: event.userId,
        nickname: event.nickname,
        count: emitCount,
        timestamp: this.nowMs,
      };
    }

    if (this.pendingEggBatch) {
      this.pendingEggBatch.count = Math.min(
        maxPerBatch,
        this.pendingEggBatch.count + eggsPerTrigger,
      );
      this.pendingEggBatch.eventId = event.id;
      this.pendingEggBatch.userId = event.userId;
      this.pendingEggBatch.nickname = event.nickname;
    } else {
      this.pendingEggBatch = {
        eventId: event.id,
        userId: event.userId,
        nickname: event.nickname,
        count: Math.min(maxPerBatch, eggsPerTrigger),
      };
    }

    return null;
  }

  private flushPendingEggsIfReady(): GameCommand | null {
    if (!this.pendingEggBatch) {
      return null;
    }
    const batchWindowMs = Math.max(0, this.rules.eggRain.batchWindowMs);
    if (
      this.lastEggFlushMs !== null &&
      this.nowMs - this.lastEggFlushMs < batchWindowMs
    ) {
      return null;
    }
    const batch = this.pendingEggBatch;
    this.pendingEggBatch = null;
    this.lastEggFlushMs = this.nowMs;
    return {
      kind: 'spawn_eggs',
      eventId: batch.eventId,
      userId: batch.userId,
      nickname: batch.nickname,
      count: batch.count,
      timestamp: this.nowMs,
    };
  }

  private handleGiftEvent(event: LiveEvent): GameCommand[] {
    if (!event.giftKey) {
      return [];
    }
    const rule = this.rules.gifts[event.giftKey];
    if (!rule) {
      return [];
    }

    const giftCount = Math.max(1, Math.floor(event.giftCount ?? 1));
    this.totalGifts += giftCount;

    const commands: GameCommand[] = [];
    const joinCmds = this.ensureRunnerAndBuildJoin(
      event.id,
      event.userId,
      event.nickname,
      0,
      false,
    );
    commands.push(...joinCmds);

    const scoreDelta = Math.max(1, rule.diamonds) * 10 * giftCount;
    this.roster.recordGift(
      event.userId,
      event.nickname,
      giftCount,
      scoreDelta,
      this.nowMs,
    );

    const repeatCount = Math.min(
      giftCount,
      MAX_SINGLE_EVENT_REPEATS,
      Math.max(1, this.rules.queue.maxQueueDepth),
    );

    const giftKey = event.giftKey;
    switch (rule.action) {
      case 'change_skin': {
        const nextSkin = this.roster.getNextSkin(event.userId, 0);
        const skinLabel = this.skinLabels.get(nextSkin) ?? nextSkin;
        commands.push({
          kind: 'change_skin',
          eventId: event.id,
          userId: event.userId,
          nickname: event.nickname,
          skinId: nextSkin,
          timestamp: this.nowMs,
        });
        if (this.singleQueue.activeCount === 0 && this.activeTeamRemainingSec <= 0) {
          commands.push({
            kind: 'focus_runner',
            userId: event.userId,
            mode: 'single',
            durationSec: 3.0,
            giftKey,
            timestamp: this.nowMs,
          });
        }
        this.setToast(
          `${event.nickname} 送出${rule.label}！换装「${skinLabel}」`,
          'success',
        );
        break;
      }
      case 'sprint': {
        const durationSec = rule.durationSec ?? 1.45;
        const timeScale = rule.timeScale ?? 1.45;
        const clip = rule.clip ?? 'run';
        let skinLabel: string | null = null;
        if (rule.alsoChangeSkin === true) {
          const nextSkin = this.roster.getNextSkin(event.userId, 0);
          skinLabel = this.skinLabels.get(nextSkin) ?? nextSkin;
          commands.push({
            kind: 'change_skin',
            eventId: event.id,
            userId: event.userId,
            nickname: event.nickname,
            skinId: nextSkin,
            timestamp: this.nowMs,
          });
        }

        let startedCount = 0;
        let lastQueuedPosition = 0;
        let droppedCount = 0;
        let mergedCount = 0;

        for (let i = 0; i < repeatCount; i += 1) {
          const itemId = repeatCount === 1 ? event.id : `${event.id}#${i + 1}`;
          const res = this.sprintQueue.enqueue(
            itemId,
            event.userId,
            {
              eventId: itemId,
              userId: event.userId,
              nickname: event.nickname,
              durationSec,
              action: clip,
              giftKey,
              giftLabel: rule.label,
              timeScale,
            },
            durationSec,
            this.nowMs,
            {
              bypassCooldown: i > 0,
              globalDepthLimitReached:
                this.getTotalQueueDepth() >= this.rules.queue.maxQueueDepth,
            },
          );

          if (res.status === 'started') {
            startedCount += 1;
            commands.push(...this.buildSprintStartCommands(res.entry));
          } else if (res.status === 'queued') {
            lastQueuedPosition = res.position;
          } else if (res.status === 'merged') {
            mergedCount += 1;
          } else if (res.status === 'dropped') {
            droppedCount += 1;
          }
        }

        if (droppedCount > 0) {
          this.setToast(
            `动作队列已满，${event.nickname} 的${rule.label}有 ${droppedCount} 次暂未入队`,
            'warning',
          );
        } else if (startedCount > 0 && lastQueuedPosition === 0) {
          const skinSuffix = skinLabel ? `并换装「${skinLabel}」` : '';
          this.setToast(
            `${event.nickname} 送出${rule.label}！全速冲刺 ${formatDuration(durationSec)}s${skinSuffix}`,
            'success',
          );
        } else if (lastQueuedPosition > 0) {
          this.setToast(
            `${event.nickname} 送出${rule.label} → 冲刺排队第 ${lastQueuedPosition} 位`,
            'info',
          );
        } else if (mergedCount > 0) {
          this.setToast(
            `${event.nickname} 连送${rule.label}已合并冷却`,
            'info',
          );
        }
        break;
      }
      case 'laugh_single':
      case 'palm_fist_single':
      case 'stifle_single':
      case 'stumble_single': {
        const defaultClip: AnimationClipName =
          rule.action === 'palm_fist_single'
            ? 'palm_fist'
            : rule.action === 'stifle_single'
              ? 'stifle'
              : rule.action === 'stumble_single'
                ? 'stumble'
                : 'laugh';
        const clip = rule.clip ?? defaultClip;
        const defaultDuration = rule.action === 'palm_fist_single' ? 2.67 : 2.0;
        const durationSec = rule.durationSec ?? defaultDuration;
        const timeScale = rule.timeScale ?? 1.0;
        const actionLabel = ACTION_LABELS[clip];

        let startedCount = 0;
        let lastQueuedPosition = 0;
        let droppedCount = 0;
        let mergedCount = 0;

        for (let i = 0; i < repeatCount; i += 1) {
          const itemId = repeatCount === 1 ? event.id : `${event.id}#${i + 1}`;
          const res = this.singleQueue.enqueue(
            itemId,
            event.userId,
            {
              eventId: itemId,
              userId: event.userId,
              nickname: event.nickname,
              durationSec,
              action: clip,
              giftKey,
              giftLabel: rule.label,
              timeScale,
            },
            durationSec,
            this.nowMs,
            {
              bypassCooldown: i > 0,
              globalDepthLimitReached:
                this.getTotalQueueDepth() >= this.rules.queue.maxQueueDepth,
            },
          );

          if (res.status === 'started') {
            startedCount += 1;
            commands.push(...this.buildSingleStartCommands(res.entry));
          } else if (res.status === 'queued') {
            lastQueuedPosition = res.position;
          } else if (res.status === 'merged') {
            mergedCount += 1;
          } else if (res.status === 'dropped') {
            droppedCount += 1;
          }
        }

        if (droppedCount > 0) {
          this.setToast(
            `动作队列已满（${this.rules.queue.maxQueueDepth}），${event.nickname} 的${rule.label}已忽略`,
            'warning',
          );
        } else if (startedCount > 0 && lastQueuedPosition === 0) {
          this.setToast(
            `${event.nickname} 送出${rule.label}！开始${actionLabel} ${formatDuration(durationSec)}s`,
            'success',
          );
        } else if (lastQueuedPosition > 0) {
          this.setToast(
            `${event.nickname} 送出${rule.label} → 排队第 ${lastQueuedPosition} 位`,
            'info',
          );
        } else if (mergedCount > 0) {
          this.setToast(
            `${event.nickname} 的${rule.label}已合并冷却`,
            'info',
          );
        }
        break;
      }
      case 'laugh_team': {
        const clip = rule.clip ?? 'laugh';
        const baseDurationSec = rule.durationSec ?? 3.0;
        const timeScale = rule.timeScale ?? 1.0;
        const addSec = baseDurationSec * repeatCount;
        this.activeTeamAction = clip;
        this.activeTeamRemainingSec = Math.min(
          this.rules.queue.teamExtendCapSec,
          this.activeTeamRemainingSec + addSec,
        );
        const totalDuration = Number(this.activeTeamRemainingSec.toFixed(3));
        commands.push({
          kind: 'play_action_team',
          eventId: event.id,
          userId: event.userId,
          nickname: event.nickname,
          action: clip,
          giftKey,
          durationSec: totalDuration,
          timeScale,
          timestamp: this.nowMs,
        });
        commands.push({
          kind: 'focus_runner',
          userId: null,
          mode: 'team',
          durationSec: totalDuration,
          action: clip,
          giftKey,
          timestamp: this.nowMs,
        });
        this.setToast(
          `全队${ACTION_LABELS[clip]}！剩余 ${formatDuration(this.activeTeamRemainingSec)}s`,
          'success',
        );
        break;
      }
    }

    return commands;
  }

  private buildSingleStartCommands(
    entry: QueueEntry<QueuedActionPayload>,
  ): GameCommand[] {
    const action = entry.payload.action ?? 'laugh';
    return [
      {
        kind: 'play_action_single',
        eventId: entry.payload.eventId,
        userId: entry.payload.userId,
        nickname: entry.payload.nickname,
        action,
        ...(entry.payload.giftKey ? { giftKey: entry.payload.giftKey } : {}),
        durationSec: entry.payload.durationSec,
        ...(entry.payload.timeScale !== undefined
          ? { timeScale: entry.payload.timeScale }
          : {}),
        timestamp: this.nowMs,
      },
      {
        kind: 'focus_runner',
        userId: entry.payload.userId,
        mode: 'single',
        durationSec: entry.payload.durationSec,
        action,
        ...(entry.payload.giftKey ? { giftKey: entry.payload.giftKey } : {}),
        timestamp: this.nowMs,
      },
    ];
  }

  private buildSprintStartCommands(
    entry: QueueEntry<QueuedActionPayload>,
  ): GameCommand[] {
    const cmds: GameCommand[] = [
      {
        kind: 'sprint',
        eventId: entry.payload.eventId,
        userId: entry.payload.userId,
        nickname: entry.payload.nickname,
        durationSec: entry.payload.durationSec,
        ...(entry.payload.giftKey ? { giftKey: entry.payload.giftKey } : {}),
        ...(entry.payload.timeScale !== undefined
          ? { timeScale: entry.payload.timeScale }
          : {}),
        timestamp: this.nowMs,
      },
    ];

    if (this.singleQueue.activeCount === 0 && this.activeTeamRemainingSec <= 0) {
      cmds.push({
        kind: 'focus_runner',
        userId: entry.payload.userId,
        mode: 'single',
        durationSec: entry.payload.durationSec,
        action: entry.payload.action ?? 'run',
        ...(entry.payload.giftKey ? { giftKey: entry.payload.giftKey } : {}),
        timestamp: this.nowMs,
      });
    }

    return cmds;
  }

  private performRoundReset(): GameCommand[] {
    const mvpList = this.roster.getMvpList(5);
    this.lastRoundMvp = mvpList;

    this.roundNumber += 1;
    this.roundRemainingSec = Math.max(1, this.rules.roundDurationSec);
    this.activeTeamAction = null;
    this.activeTeamRemainingSec = 0;
    this.eggCount = 0;
    this.pendingEggBatch = null;
    this.lastEggFlushMs = null;

    this.singleQueue.clear({ resetCooldowns: true });
    this.sprintQueue.clear({ resetCooldowns: true });
    this.roster.resetRoundScores();

    const topMvp = mvpList[0];
    if (topMvp) {
      this.setToast(
        `第 ${this.roundNumber} 回合开始！本轮 MVP：${topMvp.nickname}（${topMvp.score}分）`,
        'success',
      );
    } else {
      this.setToast(
        `第 ${this.roundNumber} 回合开始！快发送「加入」上场开跑`,
        'info',
      );
    }

    return [
      {
        kind: 'round_reset',
        roundNumber: this.roundNumber,
        timestamp: this.nowMs,
      },
    ];
  }

  private matchesKeyword(normalizedText: string, keywords: string[]): boolean {
    for (const rawKw of keywords) {
      const kw = rawKw.trim().toLowerCase();
      if (!kw) {
        continue;
      }
      if (normalizedText === kw) {
        return true;
      }
      if (
        normalizedText.length <= MAX_KEYWORD_SENTENCE_LEN &&
        normalizedText.includes(kw)
      ) {
        return true;
      }
    }
    return false;
  }

  private getTotalQueueDepth(): number {
    return this.singleQueue.depth + this.sprintQueue.depth;
  }

  private isRunnerBusy(userId: string): boolean {
    return (
      this.singleQueue.isUserActive(userId) ||
      this.sprintQueue.isUserActive(userId)
    );
  }

  private setToast(message: string, level: ToastLevel): void {
    this.toastMessage = message;
    this.toastLevel = level;
    this.toastRemainingSec =
      level === 'warning' || level === 'error'
        ? WARNING_TOAST_TTL_SEC
        : DEFAULT_TOAST_TTL_SEC;
  }

  private emitCommandsAndSnapshot(
    commands: GameCommand[],
    alwaysSnapshot: boolean,
  ): void {
    if (commands.length > 0) {
      this.notifyCommands(commands);
    }
    if (alwaysSnapshot || commands.length > 0) {
      this.emitSnapshot(true);
    }
  }

  private notifyCommands(commands: GameCommand[]): void {
    for (const handler of this.commandHandlers) {
      handler(commands);
    }
  }

  private emitSnapshot(force: boolean): void {
    if (
      !force &&
      this.nowMs - this.lastSnapshotEmitMs < SNAPSHOT_THROTTLE_MS
    ) {
      return;
    }
    this.lastSnapshotEmitMs = this.nowMs;
    const snapshot = this.getSnapshot();
    for (const handler of this.snapshotHandlers) {
      handler(snapshot);
    }
  }
}
