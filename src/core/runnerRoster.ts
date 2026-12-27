import { SKIN_IDS, type MvpEntry, type SkinId } from '../contracts/index.js';

export interface RunnerEntry {
  userId: string;
  nickname: string;
  skinId: SkinId;
  score: number;
  giftCount: number;
  eggCount: number;
  lastActiveAtMs: number;
  joinedAtMs: number;
  isDemo: boolean;
}

interface InternalRunnerEntry extends RunnerEntry {
  insertionSeq: number;
}

export interface RunnerRosterOptions {
  maxActiveRunners: number;
  maxWaitingQueue: number;
}

export interface EnsureRunnerOptions {
  skinId?: SkinId;
  isDemo?: boolean;
  isBusy?: (userId: string) => boolean;
}

export interface EnsureRunnerResult {
  status: 'joined' | 'refreshed' | 'queued' | 'waiting_full';
  entry: RunnerEntry;
  evicted?: RunnerEntry;
}

export interface PromotedRunner {
  entry: RunnerEntry;
  evicted?: RunnerEntry;
}

/**
 * Manages active runner capacity (up to `maxActiveRunners`), a bounded waiting queue
 * (`maxWaitingQueue`), gentle LRU eviction of idle runners, skin cycling, and MVP ranking.
 */
export class RunnerRoster {
  private readonly maxActiveRunners: number;
  private readonly maxWaitingQueue: number;

  private readonly active = new Map<string, InternalRunnerEntry>();
  private readonly waiting: InternalRunnerEntry[] = [];
  private readonly records = new Map<string, InternalRunnerEntry>();

  private nextSeq = 1;

  constructor(options: RunnerRosterOptions) {
    this.maxActiveRunners = Math.max(1, Math.floor(options.maxActiveRunners));
    this.maxWaitingQueue = Math.max(0, Math.floor(options.maxWaitingQueue));
  }

  get activeCount(): number {
    return this.active.size;
  }

  get waitingCount(): number {
    return this.waiting.length;
  }

  hasActive(userId: string): boolean {
    return this.active.has(userId);
  }

  getEntry(userId: string): RunnerEntry | null {
    const found = this.records.get(userId);
    return found ? this.cloneEntry(found) : null;
  }

  getActiveRunners(): RunnerEntry[] {
    return Array.from(this.active.values(), (entry) => this.cloneEntry(entry));
  }

  getWaitingRunners(): RunnerEntry[] {
    return this.waiting.map((entry) => this.cloneEntry(entry));
  }

  /**
   * Places a viewer onto the active track or refreshes them if already active.
   * When full, gently evicts the least-recently-active non-busy runner (preferring demo bots).
   * If every active runner is currently busy, queues the newcomer in `waiting`.
   */
  ensureRunner(
    userId: string,
    nickname: string,
    nowMs: number,
    options?: EnsureRunnerOptions,
  ): EnsureRunnerResult {
    const existingActive = this.active.get(userId);
    if (existingActive) {
      existingActive.nickname = nickname;
      existingActive.lastActiveAtMs = nowMs;
      if (options?.isDemo === false) {
        existingActive.isDemo = false;
      }
      if (options?.skinId) {
        existingActive.skinId = options.skinId;
      }
      return {
        status: 'refreshed',
        entry: this.cloneEntry(existingActive),
      };
    }

    const waitingIndex = this.waiting.findIndex((item) => item.userId === userId);
    if (waitingIndex !== -1) {
      const existingWaiting = this.waiting[waitingIndex];
      existingWaiting.nickname = nickname;
      existingWaiting.lastActiveAtMs = nowMs;
      if (options?.isDemo === false) {
        existingWaiting.isDemo = false;
      }
      if (options?.skinId) {
        existingWaiting.skinId = options.skinId;
      }
      return {
        status: 'queued',
        entry: this.cloneEntry(existingWaiting),
      };
    }

    const record = this.getOrCreateRecord(userId, nickname, nowMs, options);

    if (this.active.size < this.maxActiveRunners) {
      this.active.set(userId, record);
      return {
        status: 'joined',
        entry: this.cloneEntry(record),
      };
    }

    const victim = this.findEvictionCandidate(options?.isBusy);
    if (victim) {
      this.active.delete(victim.userId);
      this.active.set(userId, record);
      return {
        status: 'joined',
        entry: this.cloneEntry(record),
        evicted: this.cloneEntry(victim),
      };
    }

    if (this.waiting.length < this.maxWaitingQueue) {
      this.waiting.push(record);
      return {
        status: 'queued',
        entry: this.cloneEntry(record),
      };
    }

    return {
      status: 'waiting_full',
      entry: this.cloneEntry(record),
    };
  }

  /**
   * Attempts to promote waiting runners onto the track when slots are free or
   * when previously busy active runners have become idle.
   */
  promoteWaiting(
    nowMs: number,
    isBusy?: (userId: string) => boolean,
  ): PromotedRunner[] {
    const promoted: PromotedRunner[] = [];

    while (this.waiting.length > 0) {
      if (this.active.size < this.maxActiveRunners) {
        const next = this.waiting.shift();
        if (!next) {
          break;
        }
        next.lastActiveAtMs = nowMs;
        this.active.set(next.userId, next);
        promoted.push({ entry: this.cloneEntry(next) });
        continue;
      }

      const victim = this.findEvictionCandidate(isBusy);
      if (!victim) {
        break;
      }

      const next = this.waiting.shift();
      if (!next) {
        break;
      }
      this.active.delete(victim.userId);
      next.lastActiveAtMs = nowMs;
      this.active.set(next.userId, next);
      promoted.push({
        entry: this.cloneEntry(next),
        evicted: this.cloneEntry(victim),
      });
    }

    return promoted;
  }

  removeRunner(userId: string): boolean {
    const removedActive = this.active.delete(userId);
    const waitingIdx = this.waiting.findIndex((item) => item.userId === userId);
    if (waitingIdx !== -1) {
      this.waiting.splice(waitingIdx, 1);
      return true;
    }
    return removedActive;
  }

  /**
   * Cycles deterministically through `SKIN_IDS`:
   * `naiwa_default` -> `naiwa_muscle` -> `naiwa_cute` -> `naiwa_masked` -> wrap.
   */
  getNextSkin(userId: string, scoreDelta = 0): SkinId {
    const record = this.records.get(userId);
    if (!record) {
      return SKIN_IDS[0];
    }
    const currentIndex = SKIN_IDS.indexOf(record.skinId);
    const nextSkin = SKIN_IDS[(currentIndex + 1) % SKIN_IDS.length];
    record.skinId = nextSkin;
    if (scoreDelta !== 0) {
      record.score = Math.max(0, record.score + scoreDelta);
    }
    return nextSkin;
  }

  addScore(userId: string, delta: number, nowMs?: number): void {
    const record = this.records.get(userId);
    if (!record) {
      return;
    }
    record.score = Math.max(0, record.score + delta);
    if (nowMs !== undefined) {
      record.lastActiveAtMs = nowMs;
    }
  }

  recordGift(
    userId: string,
    nickname: string,
    giftCount: number,
    scoreDelta: number,
    nowMs: number,
  ): void {
    const record = this.getOrCreateRecord(userId, nickname, nowMs, {
      isDemo: false,
    });
    record.giftCount += Math.max(0, giftCount);
    record.score = Math.max(0, record.score + scoreDelta);
    record.lastActiveAtMs = nowMs;
  }

  recordEggContribution(
    userId: string,
    nickname: string,
    eggCount: number,
    scoreDelta: number,
    nowMs: number,
  ): void {
    const record = this.getOrCreateRecord(userId, nickname, nowMs, {
      isDemo: false,
    });
    record.eggCount += Math.max(0, eggCount);
    record.score = Math.max(0, record.score + scoreDelta);
    record.lastActiveAtMs = nowMs;
  }

  getMvpList(limit = 5): MvpEntry[] {
    const safeLimit = Math.max(0, Math.floor(limit));
    if (safeLimit === 0) {
      return [];
    }

    return Array.from(this.records.values())
      .filter((entry) => entry.score > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.giftCount !== a.giftCount) return b.giftCount - a.giftCount;
        if (b.eggCount !== a.eggCount) return b.eggCount - a.eggCount;
        if (a.joinedAtMs !== b.joinedAtMs) return a.joinedAtMs - b.joinedAtMs;
        return a.userId.localeCompare(b.userId);
      })
      .slice(0, safeLimit)
      .map((entry) => ({
        userId: entry.userId,
        nickname: entry.nickname,
        score: entry.score,
        giftCount: entry.giftCount,
        eggCount: entry.eggCount,
        skinId: entry.skinId,
      }));
  }

  /** Resets per-round scores/gift/egg counters while preserving active runners on the track. */
  resetRoundScores(): void {
    for (const [userId, entry] of this.records.entries()) {
      entry.score = 0;
      entry.giftCount = 0;
      entry.eggCount = 0;
      const inWaiting = this.waiting.some((item) => item.userId === userId);
      if (!this.active.has(userId) && !inWaiting) {
        this.records.delete(userId);
      }
    }
  }

  clear(): void {
    this.active.clear();
    this.waiting.length = 0;
    this.records.clear();
  }

  private getOrCreateRecord(
    userId: string,
    nickname: string,
    nowMs: number,
    options?: EnsureRunnerOptions,
  ): InternalRunnerEntry {
    const existing = this.records.get(userId);
    if (existing) {
      existing.nickname = nickname;
      existing.lastActiveAtMs = nowMs;
      if (options?.isDemo === false) {
        existing.isDemo = false;
      }
      if (options?.skinId) {
        existing.skinId = options.skinId;
      }
      existing.insertionSeq = this.nextSeq++;
      return existing;
    }

    const created: InternalRunnerEntry = {
      userId,
      nickname,
      skinId: options?.skinId ?? SKIN_IDS[0],
      score: 0,
      giftCount: 0,
      eggCount: 0,
      lastActiveAtMs: nowMs,
      joinedAtMs: nowMs,
      isDemo: options?.isDemo ?? false,
      insertionSeq: this.nextSeq++,
    };
    this.records.set(userId, created);
    return created;
  }

  private findEvictionCandidate(
    isBusy?: (userId: string) => boolean,
  ): InternalRunnerEntry | null {
    let candidate: InternalRunnerEntry | null = null;

    for (const entry of this.active.values()) {
      if (isBusy?.(entry.userId)) {
        continue;
      }
      if (!candidate) {
        candidate = entry;
        continue;
      }
      // Prefer evicting idle demo runners before real viewers, then oldest LRU.
      if (entry.isDemo !== candidate.isDemo) {
        if (entry.isDemo) {
          candidate = entry;
        }
        continue;
      }
      if (entry.lastActiveAtMs !== candidate.lastActiveAtMs) {
        if (entry.lastActiveAtMs < candidate.lastActiveAtMs) {
          candidate = entry;
        }
        continue;
      }
      if (entry.joinedAtMs !== candidate.joinedAtMs) {
        if (entry.joinedAtMs < candidate.joinedAtMs) {
          candidate = entry;
        }
        continue;
      }
      if (entry.insertionSeq < candidate.insertionSeq) {
        candidate = entry;
      }
    }

    return candidate;
  }

  private cloneEntry(entry: InternalRunnerEntry): RunnerEntry {
    return {
      userId: entry.userId,
      nickname: entry.nickname,
      skinId: entry.skinId,
      score: entry.score,
      giftCount: entry.giftCount,
      eggCount: entry.eggCount,
      lastActiveAtMs: entry.lastActiveAtMs,
      joinedAtMs: entry.joinedAtMs,
      isDemo: entry.isDemo,
    };
  }
}
