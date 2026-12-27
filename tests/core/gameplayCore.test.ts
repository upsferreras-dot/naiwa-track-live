import { describe, expect, it, vi } from 'vitest';
import rulesJson from '../../config/rules.json';
import {
  ANIMATION_CLIP_NAMES,
  SKIN_IDS,
  type GameRules,
  type LiveEvent,
} from '../../src/contracts/index.js';
import { ActionQueue, GameplayCore, RunnerRoster } from '../../src/core/index.js';

const rules = rulesJson as GameRules;

let eventCounter = 0;
function makeEvent(overrides: Partial<LiveEvent> & Pick<LiveEvent, 'type' | 'userId'>): LiveEvent {
  eventCounter += 1;
  return {
    id: `evt_${eventCounter}`,
    nickname: overrides.nickname ?? `观众_${overrides.userId}`,
    timestamp: overrides.timestamp ?? 1000,
    source: overrides.source ?? 'mock',
    ...overrides,
  };
}

describe('ActionQueue', () => {
  it('enforces max depth and drops oldest low-priority item when higher priority arrives', () => {
    const queue = new ActionQueue<string>({
      concurrency: 1,
      maxDepth: 2,
      maxWaitSec: 90,
      cooldownMs: 0,
      nowMs: 0,
    });

    expect(queue.enqueue('a1', 'u1', 'active', 5, 0).status).toBe('started');
    expect(queue.enqueue('q1', 'u2', 'low-1', 3, 10, { priority: 0 }).status).toBe('queued');
    expect(queue.enqueue('q2', 'u3', 'low-2', 3, 20, { priority: 0 }).status).toBe('queued');
    expect(queue.depth).toBe(2);

    // Equal priority is rejected when full to preserve FIFO fairness.
    const rejected = queue.enqueue('q3', 'u4', 'equal', 3, 30, { priority: 0 });
    expect(rejected.status).toBe('dropped');
    expect(rejected.reason).toBe('queue_full');
    expect(queue.droppedCount).toBe(1);

    // Higher priority evicts the oldest lowest-priority queued item (low-1).
    const preempted = queue.enqueue('q4', 'u5', 'high', 3, 40, { priority: 1 });
    expect(preempted.status).toBe('queued');
    expect(preempted.evicted?.id).toBe('q1');
    expect(preempted.position).toBe(1);
    expect(queue.droppedCount).toBe(2);
    expect(queue.getWaitingItems().map((item) => item.id)).toEqual(['q4', 'q2']);
  });

  it('expires stale waiting entries after maxWaitSec', () => {
    const queue = new ActionQueue<string>({
      concurrency: 1,
      maxDepth: 10,
      maxWaitSec: 90,
      cooldownMs: 0,
      nowMs: 0,
    });

    queue.enqueue('a1', 'u1', 'active', 120, 0);
    queue.enqueue('q1', 'u2', 'stale', 3.5, 0);
    expect(queue.tick(50).expired).toHaveLength(0);
    queue.enqueue('q2', 'u3', 'fresh', 3.5, 50_000);

    const mid = queue.tick(39.9);
    expect(mid.expired).toHaveLength(0);
    expect(queue.depth).toBe(2);

    const expiredTick = queue.tick(0.1);
    expect(expiredTick.expired.map((item) => item.id)).toEqual(['q1']);
    expect(queue.expiredCount).toBe(1);
    expect(queue.getWaitingItems().map((item) => item.id)).toEqual(['q2']);
  });

  it('merges rapid duplicate actions within cooldownMs without starving subsequent actions', () => {
    const queue = new ActionQueue<string>({
      concurrency: 1,
      maxDepth: 10,
      maxWaitSec: 90,
      cooldownMs: 150,
      nowMs: 1000,
    });

    expect(queue.enqueue('e1', 'u1', 'beer', 3.5, 1000).status).toBe('started');
    const dup1 = queue.enqueue('e2', 'u1', 'beer', 3.5, 1050);
    expect(dup1.status).toBe('merged');
    expect(queue.mergedCount).toBe(1);
    expect(queue.depth).toBe(0);

    const dup2 = queue.enqueue('e3', 'u1', 'beer', 3.5, 1149);
    expect(dup2.status).toBe('merged');
    expect(queue.mergedCount).toBe(2);
    expect(queue.depth).toBe(0);

    // At exactly 150ms after the accepted action, the next action is accepted.
    const next = queue.enqueue('e4', 'u1', 'beer', 3.5, 1150);
    expect(next.status).toBe('queued');
    expect(next.position).toBe(1);
  });
});

describe('RunnerRoster', () => {
  it('enforces maxActiveRunners = 36 with deterministic LRU eviction of idle runners', () => {
    const roster = new RunnerRoster({ maxActiveRunners: 36, maxWaitingQueue: 60 });

    for (let i = 1; i <= 36; i += 1) {
      const res = roster.ensureRunner(`u${i}`, `用户${i}`, i * 100);
      expect(res.status).toBe('joined');
    }
    expect(roster.activeCount).toBe(36);

    // Refresh u1 so u2 becomes the least-recently-active runner.
    expect(roster.ensureRunner('u1', '用户1', 5000).status).toBe('refreshed');

    const overflow = roster.ensureRunner('u37', '用户37', 5100);
    expect(overflow.status).toBe('joined');
    expect(overflow.evicted?.userId).toBe('u2');
    expect(roster.activeCount).toBe(36);
    expect(roster.hasActive('u2')).toBe(false);
    expect(roster.hasActive('u37')).toBe(true);
  });

  it('queues newcomers in waiting when all 36 active runners are busy and promotes later', () => {
    const roster = new RunnerRoster({ maxActiveRunners: 36, maxWaitingQueue: 2 });

    for (let i = 1; i <= 36; i += 1) {
      roster.ensureRunner(`u${i}`, `用户${i}`, i * 10);
    }

    const busyAll = () => true;
    expect(roster.ensureRunner('u37', '用户37', 500, { isBusy: busyAll }).status).toBe('queued');
    expect(roster.ensureRunner('u38', '用户38', 510, { isBusy: busyAll }).status).toBe('queued');
    expect(roster.ensureRunner('u39', '用户39', 520, { isBusy: busyAll }).status).toBe('waiting_full');
    expect(roster.activeCount).toBe(36);
    expect(roster.waitingCount).toBe(2);

    const promoted = roster.promoteWaiting(600, (id) => id !== 'u5');
    expect(promoted).toHaveLength(1);
    expect(promoted[0].entry.userId).toBe('u37');
    expect(promoted[0].evicted?.userId).toBe('u5');
    expect(roster.waitingCount).toBe(1);
    expect(roster.hasActive('u37')).toBe(true);
  });

  it('prefers evicting idle demo runners before real viewers and ranks MVPs cleanly', () => {
    const roster = new RunnerRoster({ maxActiveRunners: 2, maxWaitingQueue: 5 });
    roster.ensureRunner('real_1', '真观众', 100, { isDemo: false });
    roster.ensureRunner('demo_1', '陪跑蛙', 200, { isDemo: true });

    const joinRes = roster.ensureRunner('real_2', '新观众', 300, { isDemo: false });
    expect(joinRes.evicted?.userId).toBe('demo_1');

    roster.recordGift('real_2', '新观众', 2, 40, 310);
    roster.recordGift('real_1', '真观众', 1, 20, 320);
    expect(roster.getMvpList(2).map((m) => m.userId)).toEqual(['real_2', 'real_1']);
  });

  it('cycles skins deterministically through all SKIN_IDS and updates score', () => {
    const roster = new RunnerRoster({ maxActiveRunners: 10, maxWaitingQueue: 10 });
    roster.ensureRunner('u1', '小明', 0);

    const seen = [
      roster.getNextSkin('u1', 10),
      roster.getNextSkin('u1', 10),
      roster.getNextSkin('u1', 10),
      roster.getNextSkin('u1', 10),
    ];
    expect(seen).toEqual([SKIN_IDS[1], SKIN_IDS[2], SKIN_IDS[3], SKIN_IDS[0]]);
    expect(roster.getEntry('u1')?.score).toBe(40);
  });
});

describe('GameplayCore', () => {
  it('maps all 5 active gifts to their exact durations, actions, and timeScales', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });

    const heartCmds = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'g_heart', giftKey: 'heart', timestamp: 0 }),
    );
    expect(heartCmds.some((c) => c.kind === 'change_skin')).toBe(false);
    expect(heartCmds.find((c) => c.kind === 'sprint')).toMatchObject({
      kind: 'sprint',
      userId: 'g_heart',
      giftKey: 'heart',
      durationSec: 1.45,
      timeScale: 1.45,
    });
    expect(heartCmds.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'single',
      userId: 'g_heart',
      giftKey: 'heart',
      durationSec: 1.45,
    });

    const ticketCmds = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'g_ticket', giftKey: 'ticket', timestamp: 0 }),
    );
    expect(ticketCmds.find((c) => c.kind === 'sprint')).toMatchObject({
      kind: 'sprint',
      userId: 'g_ticket',
      giftKey: 'ticket',
      durationSec: 1.45,
      timeScale: 1.45,
    });

    const beerCmds = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'g_beer', giftKey: 'beer', timestamp: 0 }),
    );
    expect(beerCmds.find((c) => c.kind === 'play_action_single')).toMatchObject({
      kind: 'play_action_single',
      userId: 'g_beer',
      action: 'laugh',
      giftKey: 'beer',
      durationSec: 2.0,
      timeScale: 1.0,
    });
    expect(beerCmds.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'single',
      userId: 'g_beer',
      action: 'laugh',
      giftKey: 'beer',
      durationSec: 2.0,
    });

    // Lollipop sent while beer is active must queue behind it (serialized single spotlight).
    const lollipopQueued = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'g_lollipop', giftKey: 'lollipop', timestamp: 0 }),
    );
    expect(lollipopQueued.filter((c) => c.kind === 'play_action_single')).toHaveLength(0);
    const lollipopTick = core.tick(2.0);
    expect(lollipopTick.find((c) => c.kind === 'play_action_single')).toMatchObject({
      kind: 'play_action_single',
      userId: 'g_lollipop',
      action: 'palm_fist',
      giftKey: 'lollipop',
      durationSec: 2.67,
      timeScale: 1.0,
    });
    expect(lollipopTick.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'single',
      userId: 'g_lollipop',
      action: 'palm_fist',
      giftKey: 'lollipop',
      durationSec: 2.67,
    });
    expect(core.getSnapshot().toastMessage).toContain('上掌下拳 2.67s');
    expect(core.getSnapshot().toastMessage).not.toContain('抱拳');

    const flowerCmds = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'g_flower', giftKey: 'flower', timestamp: 2000 }),
    );
    expect(flowerCmds.find((c) => c.kind === 'play_action_team')).toMatchObject({
      kind: 'play_action_team',
      userId: 'g_flower',
      action: 'laugh',
      giftKey: 'flower',
      durationSec: 3.0,
      timeScale: 1.0,
    });
    expect(flowerCmds.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'team',
      userId: null,
      action: 'laugh',
      giftKey: 'flower',
      durationSec: 3.0,
    });
    expect(core.getSnapshot().activeTeamAction).toBe('laugh');
    expect(core.getSnapshot().activeTeamRemainingSec).toBe(3.0);
  });

  it('strictly serializes mixed beer and lollipop gifts in exact FIFO order with concurrency = 1', () => {
    const core = new GameplayCore(rules, { nowMs: 1000 });
    const started: Array<{ userId: string; action: string; durationSec: number }> = [];
    const sequence: Array<{ userId: string; giftKey: 'beer' | 'lollipop'; action: string; durationSec: number }> = [
      { userId: 'u1', giftKey: 'beer', action: 'laugh', durationSec: 2.0 },
      { userId: 'u2', giftKey: 'lollipop', action: 'palm_fist', durationSec: 2.67 },
      { userId: 'u3', giftKey: 'beer', action: 'laugh', durationSec: 2.0 },
      { userId: 'u4', giftKey: 'lollipop', action: 'palm_fist', durationSec: 2.67 },
      { userId: 'u5', giftKey: 'beer', action: 'laugh', durationSec: 2.0 },
    ];

    for (const item of sequence) {
      const cmds = core.ingestEvent(
        makeEvent({
          type: 'gift',
          userId: item.userId,
          nickname: `观众_${item.userId}`,
          giftKey: item.giftKey,
          giftCount: 1,
          timestamp: 1000,
        }),
      );
      for (const cmd of cmds) {
        if (cmd.kind === 'play_action_single') {
          started.push({ userId: cmd.userId, action: cmd.action, durationSec: cmd.durationSec });
        }
      }
    }

    const snap0 = core.getSnapshot();
    expect(started).toEqual([{ userId: 'u1', action: 'laugh', durationSec: 2.0 }]);
    expect(snap0.activeSingleActions).toBe(1);
    expect(snap0.queueDepth).toBe(4);
    expect(snap0.toastMessage).toContain('排队第 4 位');

    for (let i = 1; i < sequence.length; i += 1) {
      const prev = sequence[i - 1];
      const next = sequence[i];
      // Mid-clip tick must not interrupt or advance the queue.
      expect(
        core.tick(prev.durationSec - 0.1).filter((c) => c.kind === 'play_action_single'),
      ).toHaveLength(0);
      const tickCmds = core.tick(0.1);
      const singles = tickCmds.filter((c) => c.kind === 'play_action_single');
      const focuses = tickCmds.filter((c) => c.kind === 'focus_runner');

      expect(singles).toHaveLength(1);
      expect(singles[0]).toMatchObject({
        userId: next.userId,
        action: next.action,
        giftKey: next.giftKey,
        durationSec: next.durationSec,
      });
      expect(focuses).toHaveLength(1);
      expect(focuses[0]).toMatchObject({
        mode: 'single',
        userId: next.userId,
        action: next.action,
        giftKey: next.giftKey,
      });
      started.push({
        userId: singles[0].userId,
        action: singles[0].action,
        durationSec: singles[0].durationSec,
      });
      expect(core.getSnapshot().queueDepth).toBe(sequence.length - 1 - i);
    }

    expect(started).toEqual(
      sequence.map(({ userId, action, durationSec }) => ({ userId, action, durationSec })),
    );
    core.tick(sequence[sequence.length - 1].durationSec);
    expect(core.getSnapshot().activeSingleActions).toBe(0);
    expect(core.getSnapshot().queueDepth).toBe(0);
  });

  it('enforces sprint queue concurrency = 3 and drains remaining sprints FIFO', () => {
    const core = new GameplayCore(rules, { nowMs: 2000 });
    const started: string[] = [];

    for (let i = 1; i <= 6; i += 1) {
      const cmds = core.ingestEvent(
        makeEvent({
          type: 'gift',
          userId: `sp_${i}`,
          giftKey: 'ticket',
          giftCount: 1,
          timestamp: 2000,
        }),
      );
      for (const cmd of cmds) {
        if (cmd.kind === 'sprint') {
          started.push(cmd.userId);
        }
      }
    }

    expect(started).toEqual(['sp_1', 'sp_2', 'sp_3']);
    expect(core.getSnapshot().activeSprints).toBe(3);
    expect(core.getSnapshot().queueDepth).toBe(3);

    const drained = core.tick(1.45).filter((c) => c.kind === 'sprint');
    expect(drained.map((c) => c.userId)).toEqual(['sp_4', 'sp_5', 'sp_6']);
    expect(core.getSnapshot().activeSprints).toBe(3);
    expect(core.getSnapshot().queueDepth).toBe(0);
  });

  it('enforces maxQueueDepth cap across queues and expires stale queued gifts', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });

    // 1 active + 200 queued fills the queue to exact maxQueueDepth.
    for (let i = 1; i <= 205; i += 1) {
      core.ingestEvent(
        makeEvent({
          type: 'gift',
          userId: `q_${i}`,
          giftKey: 'beer',
          timestamp: 0,
        }),
      );
    }

    expect(core.getSnapshot().queueDepth).toBe(rules.queue.maxQueueDepth);
    expect(core.getQueueStats().singleDropped).toBe(4);
    expect(core.getSnapshot().toastLevel).toBe('warning');

    // Advance past maxWaitSec (90s) in realistic chunks.
    // 44 clips finish (44 * 2.0 = 88.0s), then at 90s the remaining waiting items expire.
    for (let i = 0; i < 44; i += 1) {
      core.tick(2.0);
    }
    expect(core.getQueueStats().singleExpired).toBe(0);
    core.tick(2.0);
    expect(core.getQueueStats().singleExpired).toBeGreaterThan(0);
    expect(core.getSnapshot().queueDepth).toBe(0);
  });

  it('merges duplicate beer gifts from the same viewer within singleCooldownMs', () => {
    const core = new GameplayCore(rules, { nowMs: 5000 });
    core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'u_dup', giftKey: 'beer', timestamp: 5000 }),
    );
    const dupCmds = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'u_dup', giftKey: 'beer', timestamp: 5080 }),
    );

    expect(dupCmds.filter((c) => c.kind === 'play_action_single')).toHaveLength(0);
    expect(core.getSnapshot().activeSingleActions).toBe(1);
    expect(core.getSnapshot().queueDepth).toBe(0);
    expect(core.getQueueStats().singleMerged).toBe(1);

    // After 150ms passes, the viewer can queue another beer.
    core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'u_dup', giftKey: 'beer', timestamp: 5150 }),
    );
    expect(core.getSnapshot().queueDepth).toBe(1);
  });

  it('extends flower team laugh timer smoothly and caps at teamExtendCapSec (15s)', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });

    const c1 = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'r1', giftKey: 'flower', timestamp: 0 }),
    );
    expect(c1.find((c) => c.kind === 'play_action_team')).toMatchObject({
      action: 'laugh',
      giftKey: 'flower',
      durationSec: 3.0,
    });
    expect(c1.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'team',
      userId: null,
      action: 'laugh',
      giftKey: 'flower',
    });

    core.tick(1.0);
    expect(core.getSnapshot().activeTeamRemainingSec).toBeCloseTo(2.0, 2);

    // Extend repeatedly past 15s cap (2.0 + 5 * 3.0 = 17.0 -> capped to 15.0).
    for (let i = 2; i <= 5; i += 1) {
      core.ingestEvent(
        makeEvent({ type: 'gift', userId: `r${i}`, giftKey: 'flower', timestamp: 1000 }),
      );
    }
    const capped = core.ingestEvent(
      makeEvent({ type: 'gift', userId: 'r6', giftKey: 'flower', timestamp: 1000 }),
    );

    expect(core.getSnapshot().activeTeamAction).toBe('laugh');
    expect(core.getSnapshot().activeTeamRemainingSec).toBe(rules.queue.teamExtendCapSec);
    expect(capped.find((c) => c.kind === 'play_action_team')).toMatchObject({
      action: 'laugh',
      giftKey: 'flower',
      durationSec: rules.queue.teamExtendCapSec,
    });
    expect(core.getSnapshot().toastMessage).toContain('15.0s');

    core.tick(15.0);
    expect(core.getSnapshot().activeTeamRemainingSec).toBe(0);
    expect(core.getSnapshot().activeTeamAction).toBeNull();
  });

  it('supports alsoChangeSkin on heart sprint when enabled in rules', () => {
    const customRules: GameRules = JSON.parse(JSON.stringify(rules)) as GameRules;
    customRules.gifts.heart.alsoChangeSkin = true;
    const core = new GameplayCore(customRules, { nowMs: 0 });
    const skins: string[] = [];

    const first = core.ingestEvent(
      makeEvent({
        type: 'gift',
        userId: 'heart_user',
        nickname: '小绿',
        giftKey: 'heart',
        timestamp: 0,
      }),
    );
    expect(first.some((c) => c.kind === 'join_runner' && c.userId === 'heart_user')).toBe(true);
    expect(first.some((c) => c.kind === 'sprint' && c.giftKey === 'heart')).toBe(true);
    const firstSkin = first.find((c) => c.kind === 'change_skin');
    expect(firstSkin?.kind).toBe('change_skin');
    if (firstSkin?.kind === 'change_skin' && firstSkin.skinId) {
      skins.push(firstSkin.skinId);
    }

    for (let i = 1; i <= 3; i += 1) {
      const cmds = core.ingestEvent(
        makeEvent({
          type: 'gift',
          userId: 'heart_user',
          nickname: '小绿',
          giftKey: 'heart',
          timestamp: i * 500,
        }),
      );
      expect(cmds.some((c) => c.kind === 'join_runner')).toBe(false);
      const skinCmd = cmds.find((c) => c.kind === 'change_skin');
      if (skinCmd?.kind === 'change_skin' && skinCmd.skinId) {
        skins.push(skinCmd.skinId);
      }
    }

    expect(skins).toEqual([SKIN_IDS[1], SKIN_IDS[2], SKIN_IDS[3], SKIN_IDS[0]]);
  });

  it('supports set_base_pose, preview_action across all 7 clips, set_bgm_volume, and set_bgm_url', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });
    expect(core.getSnapshot().basePose).toBe('run');
    expect(core.getSnapshot().bgmVolume).toBe(0.7);
    expect(core.getSnapshot().activeBgmLabel).toBeNull();

    // Base pose switch emits set_base_pose and updates snapshot.
    const poseCmds = core.applyControlAction({ kind: 'set_base_pose', pose: 'idle' });
    expect(poseCmds).toEqual([{ kind: 'set_base_pose', pose: 'idle', timestamp: 0 }]);
    expect(core.getSnapshot().basePose).toBe('idle');

    // Previewing while no runners exist auto-joins preview_actor.
    const firstPreview = core.applyControlAction({ kind: 'preview_action', action: 'stifle' });
    expect(firstPreview.some((c) => c.kind === 'join_runner' && c.userId === 'preview_actor')).toBe(true);
    expect(firstPreview.find((c) => c.kind === 'play_action_single')).toMatchObject({
      userId: 'preview_actor',
      action: 'stifle',
    });
    expect(firstPreview.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'single',
      userId: 'preview_actor',
      action: 'stifle',
    });

    // Rapidly preview all 7 clips including stifle and stumble (bypasses cooldown).
    for (const clip of ANIMATION_CLIP_NAMES) {
      const cmds = core.applyControlAction({
        kind: 'preview_action',
        action: clip,
        scope: 'single',
        durationSec: 1.8,
      });
      expect(cmds.find((c) => c.kind === 'play_action_single')).toMatchObject({
        userId: 'preview_actor',
        action: clip,
        durationSec: 1.8,
      });
      expect(cmds.find((c) => c.kind === 'focus_runner')).toMatchObject({
        mode: 'single',
        userId: 'preview_actor',
        action: clip,
        durationSec: 1.8,
      });
    }

    // Team preview emits play_action_team + team focus and updates team HUD state.
    const teamPreview = core.applyControlAction({
      kind: 'preview_action',
      action: 'stumble',
      scope: 'team',
      durationSec: 4.0,
    });
    expect(teamPreview.find((c) => c.kind === 'play_action_team')).toMatchObject({
      action: 'stumble',
      durationSec: 4.0,
    });
    expect(teamPreview.find((c) => c.kind === 'focus_runner')).toMatchObject({
      mode: 'team',
      userId: null,
      action: 'stumble',
      durationSec: 4.0,
    });
    expect(core.getSnapshot().activeTeamAction).toBe('stumble');
    expect(core.getSnapshot().activeTeamRemainingSec).toBe(4.0);

    // BGM volume clamps cleanly to [0, 1].
    core.applyControlAction({ kind: 'set_bgm_volume', volume: 1.8 });
    expect(core.getSnapshot().bgmVolume).toBe(1);
    core.applyControlAction({ kind: 'set_bgm_volume', volume: -0.4 });
    expect(core.getSnapshot().bgmVolume).toBe(0);
    core.applyControlAction({ kind: 'set_bgm_volume', volume: 0.45 });
    expect(core.getSnapshot().bgmVolume).toBe(0.45);

    // set_bgm_url updates toast cleanly and setActiveBgmLabel updates snapshot.
    core.applyControlAction({
      kind: 'set_bgm_url',
      scope: 'gift',
      key: 'beer',
      url: '/audio/beer.mp3',
    });
    expect(core.getSnapshot().toastLevel).toBe('success');
    expect(core.getSnapshot().toastMessage).toContain('beer');

    core.applyControlAction({
      kind: 'set_bgm_url',
      scope: 'gift',
      key: 'beer',
      url: null,
    });
    expect(core.getSnapshot().toastLevel).toBe('info');

    core.setActiveBgmLabel('大笑 BGM');
    expect(core.getSnapshot().activeBgmLabel).toBe('大笑 BGM');
    core.setActiveBgmLabel(null);
    expect(core.getSnapshot().activeBgmLabel).toBeNull();
  });

  it('throttles burst 666 egg comments to maxPerBatch per batchWindowMs', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });
    const immediateCounts: number[] = [];

    for (let i = 1; i <= 10; i += 1) {
      const cmds = core.ingestEvent(
        makeEvent({
          type: 'comment',
          userId: `egg_${i}`,
          content: '666',
          timestamp: i * 10,
        }),
      );
      for (const cmd of cmds) {
        if (cmd.kind === 'spawn_eggs') {
          immediateCounts.push(cmd.count);
        }
      }
    }

    // Only the first comment emits immediately (4 eggs); the next 9 batch inside the 250ms window.
    expect(immediateCounts).toEqual([4]);

    // Still inside the 250ms window (at t=200ms).
    expect(core.tick(0.1).filter((c) => c.kind === 'spawn_eggs')).toHaveLength(0);

    // Crosses 250ms window -> flushes a single capped batch of 12 eggs.
    const flushed = core.tick(0.06).filter((c) => c.kind === 'spawn_eggs');
    expect(flushed).toHaveLength(1);
    expect(flushed[0].count).toBe(rules.eggRain.maxPerBatch);

    // No leftover backlog after flush.
    expect(core.tick(0.5).filter((c) => c.kind === 'spawn_eggs')).toHaveLength(0);
  });

  it('filters keyword triggers cleanly and supports like/fansclub joins', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });

    // Long unrelated sentence containing keyword should not trigger false join/egg.
    const longNoise = core.ingestEvent(
      makeEvent({
        type: 'comment',
        userId: 'noise',
        content: '刚才看到一篇很长很长的帖子里面写了加入666不知道啥意思',
        timestamp: 0,
      }),
    );
    expect(longNoise).toHaveLength(0);

    // Concise comment joins runner cleanly.
    const joinCmds = core.ingestEvent(
      makeEvent({
        type: 'comment',
        userId: 'joiner',
        nickname: '小明',
        content: '  加入跑步 ',
        timestamp: 100,
      }),
    );
    expect(joinCmds).toHaveLength(1);
    expect(joinCmds[0].kind).toBe('join_runner');
    expect(core.getSnapshot().toastMessage).toBe('小明 加入了严苛训练');

    // Fansclub auto-joins with bonus score.
    const fcCmds = core.ingestEvent(
      makeEvent({
        type: 'fansclub',
        userId: 'fan_1',
        nickname: '铁粉',
        timestamp: 200,
      }),
    );
    expect(fcCmds.some((c) => c.kind === 'join_runner')).toBe(true);
    expect(core.getSnapshot().mvpList[0]).toMatchObject({ userId: 'fan_1', score: 15 });

    // Like joins runner idempotently.
    const likeCmds1 = core.ingestEvent(
      makeEvent({ type: 'like', userId: 'liker', likeCount: 3, timestamp: 300 }),
    );
    const likeCmds2 = core.ingestEvent(
      makeEvent({ type: 'like', userId: 'liker', likeCount: 2, timestamp: 400 }),
    );
    expect(likeCmds1.some((c) => c.kind === 'join_runner')).toBe(true);
    expect(likeCmds2.some((c) => c.kind === 'join_runner')).toBe(false);
  });

  it('wraps round countdown, emits round_reset, preserves MVP summary, and notifies listeners once', () => {
    const core = new GameplayCore(rules, { nowMs: 0 });
    const commandListener = vi.fn();
    const snapshotListener = vi.fn();
    core.onCommands(commandListener);
    core.onSnapshot(snapshotListener);

    core.applyControlAction({
      kind: 'live_event',
      event: makeEvent({
        type: 'gift',
        userId: 'champ',
        nickname: '冠军蛙',
        giftKey: 'beer',
        timestamp: 0,
      }),
    });
    expect(commandListener).toHaveBeenCalledTimes(1);

    core.applyControlAction({ kind: 'set_weather', weather: 'clear_night' });
    core.applyControlAction({ kind: 'set_camera', mode: 'closeup' });
    core.applyControlAction({ kind: 'set_quality', quality: 'high' });
    core.applyControlAction({ kind: 'set_audio', enabled: true });
    core.applyControlAction({ kind: 'set_hat', enabled: false });
    core.applyControlAction({ kind: 'set_base_pose', pose: 'walk' });
    core.applyControlAction({ kind: 'set_bgm_volume', volume: 0.55 });
    core.setActiveBgmLabel('默认音乐');
    core.setEggCount(18);
    core.setFps(58);
    core.setConnectionState('connected');

    const beforeReset = core.getSnapshot();
    expect(beforeReset.weather).toBe('clear_night');
    expect(beforeReset.cameraMode).toBe('closeup');
    expect(beforeReset.quality).toBe('high');
    expect(beforeReset.audioEnabled).toBe(true);
    expect(beforeReset.hatEnabled).toBe(false);
    expect(beforeReset.basePose).toBe('walk');
    expect(beforeReset.bgmVolume).toBe(0.55);
    expect(beforeReset.activeBgmLabel).toBe('默认音乐');
    expect(beforeReset.eggCount).toBe(18);
    expect(beforeReset.fps).toBe(58);
    expect(beforeReset.mvpList[0]?.userId).toBe('champ');

    const resetCmds = core.tick(rules.roundDurationSec);
    expect(resetCmds.some((c) => c.kind === 'round_reset' && c.roundNumber === 2)).toBe(true);

    const afterReset = core.getSnapshot();
    expect(afterReset.roundNumber).toBe(2);
    expect(afterReset.roundRemainingSec).toBe(rules.roundDurationSec);
    expect(afterReset.eggCount).toBe(0);
    expect(afterReset.activeTeamAction).toBeNull();
    expect(afterReset.activeTeamRemainingSec).toBe(0);
    expect(afterReset.basePose).toBe('walk');
    expect(afterReset.bgmVolume).toBe(0.55);
    expect(afterReset.activeBgmLabel).toBe('默认音乐');
    expect(afterReset.toastMessage).toContain('第 2 回合开始');
    expect(afterReset.toastMessage).toContain('冠军蛙');
    expect(afterReset.mvpList).toHaveLength(0);
    expect(core.getLastRoundMvp()[0]).toMatchObject({ userId: 'champ', score: 20 });

    // Demo pack spawns runners and emits join commands.
    const demoCmds = core.applyControlAction({ kind: 'spawn_demo_pack', count: 4 });
    expect(demoCmds.filter((c) => c.kind === 'join_runner')).toHaveLength(4);
    expect(snapshotListener).toHaveBeenCalled();

    // Stress test control action is a safe no-op inside GameplayCore.
    expect(core.applyControlAction({ kind: 'stress_test', preset: 'heavy' })).toEqual([]);
  });
});
