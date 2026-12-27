export interface ActionQueueOptions<T> {
  concurrency: number;
  maxDepth: number;
  maxWaitSec: number;
  cooldownMs: number;
  nowMs?: number;
  /** Optional custom merge hook invoked when a duplicate user action hits cooldown. */
  mergePayload?: (existing: T, incoming: T) => T;
}

export interface EnqueueOptions {
  /** Higher value takes precedence when evicting overflow; equal priority stays strict FIFO. */
  priority?: number;
  /** Bypasses per-user cooldown check (used for intentional combo repeats within one gift event). */
  bypassCooldown?: boolean;
  /** Optional external check for a shared global queue depth cap across multiple queues. */
  globalDepthLimitReached?: boolean;
}

export interface QueueEntry<T> {
  id: string;
  userId: string;
  payload: T;
  durationSec: number;
  enqueuedAtMs: number;
  priority: number;
  seq: number;
  mergedCount: number;
}

export interface ActiveQueueEntry<T> {
  entry: QueueEntry<T>;
  remainingSec: number;
  startedAtMs: number;
}

export type EnqueueStatus = 'started' | 'queued' | 'merged' | 'dropped';

export interface EnqueueResult<T> {
  status: EnqueueStatus;
  /** 0 when started immediately, 1-based position in waiting queue when queued, or 0 when dropped. */
  position: number;
  entry: QueueEntry<T>;
  evicted?: QueueEntry<T>;
  reason?: 'queue_full';
}

export interface QueueTickResult<T> {
  started: Array<QueueEntry<T>>;
  completed: Array<QueueEntry<T>>;
  expired: Array<QueueEntry<T>>;
}

const COMPLETION_EPSILON = 1e-6;

/**
 * Deterministic FIFO action queue with concurrency cap, depth backpressure,
 * max-wait TTL expiration, and per-user cooldown merge protection.
 */
export class ActionQueue<T> {
  private readonly concurrency: number;
  private readonly maxDepth: number;
  private readonly maxWaitMs: number;
  private readonly cooldownMs: number;
  private readonly mergePayload?: (existing: T, incoming: T) => T;

  private readonly waiting: Array<QueueEntry<T>> = [];
  private readonly active: Array<ActiveQueueEntry<T>> = [];
  private readonly lastAcceptedByUser = new Map<string, number>();

  private nowMs: number;
  private nextSeq = 1;
  private _droppedCount = 0;
  private _expiredCount = 0;
  private _mergedCount = 0;

  constructor(options: ActionQueueOptions<T>) {
    this.concurrency = Math.max(1, Math.floor(options.concurrency));
    this.maxDepth = Math.max(0, Math.floor(options.maxDepth));
    this.maxWaitMs = Math.max(0, options.maxWaitSec * 1000);
    this.cooldownMs = Math.max(0, options.cooldownMs);
    this.nowMs = options.nowMs ?? 0;
    this.mergePayload = options.mergePayload;
  }

  get depth(): number {
    return this.waiting.length;
  }

  get activeCount(): number {
    return this.active.length;
  }

  get droppedCount(): number {
    return this._droppedCount;
  }

  get expiredCount(): number {
    return this._expiredCount;
  }

  get mergedCount(): number {
    return this._mergedCount;
  }

  getWaitingItems(): ReadonlyArray<QueueEntry<T>> {
    return this.waiting.map((item) => ({ ...item }));
  }

  getActiveItems(): ReadonlyArray<ActiveQueueEntry<T>> {
    return this.active.map((item) => ({
      entry: { ...item.entry },
      remainingSec: item.remainingSec,
      startedAtMs: item.startedAtMs,
    }));
  }

  isUserActive(userId: string): boolean {
    return this.active.some((item) => item.entry.userId === userId);
  }

  hasUser(userId: string): boolean {
    return (
      this.isUserActive(userId) ||
      this.waiting.some((item) => item.userId === userId)
    );
  }

  enqueue(
    id: string,
    userId: string,
    payload: T,
    durationSec: number,
    nowMs?: number,
    options?: EnqueueOptions,
  ): EnqueueResult<T> {
    const currentNow = this.syncClock(nowMs);
    this.pruneExpired(currentNow);

    const priority = options?.priority ?? 0;
    const safeDuration = Math.max(0, durationSec);

    if (!options?.bypassCooldown && this.cooldownMs > 0) {
      const lastAccepted = this.lastAcceptedByUser.get(userId);
      if (lastAccepted !== undefined && currentNow - lastAccepted < this.cooldownMs) {
        const merged = this.mergeExistingUserEntry(userId, payload);
        if (merged) {
          this._mergedCount += 1;
          return {
            status: 'merged',
            position: merged.position,
            entry: { ...merged.entry },
          };
        }
        // User's previous item finished inside the cooldown window; still coalesce.
        this._mergedCount += 1;
        const phantomEntry: QueueEntry<T> = {
          id,
          userId,
          payload,
          durationSec: safeDuration,
          enqueuedAtMs: currentNow,
          priority,
          seq: this.nextSeq++,
          mergedCount: 1,
        };
        return {
          status: 'merged',
          position: 0,
          entry: phantomEntry,
        };
      }
    }

    const entry: QueueEntry<T> = {
      id,
      userId,
      payload,
      durationSec: safeDuration,
      enqueuedAtMs: currentNow,
      priority,
      seq: this.nextSeq++,
      mergedCount: 0,
    };

    // Fast path: start immediately when a concurrency slot is open and nothing is waiting.
    if (this.active.length < this.concurrency && this.waiting.length === 0) {
      this.active.push({
        entry,
        remainingSec: safeDuration,
        startedAtMs: currentNow,
      });
      this.lastAcceptedByUser.set(userId, currentNow);
      return {
        status: 'started',
        position: 0,
        entry: { ...entry },
      };
    }

    let evicted: QueueEntry<T> | undefined;
    const isFull =
      this.waiting.length >= this.maxDepth || Boolean(options?.globalDepthLimitReached);

    if (isFull) {
      const evictIndex = this.findOldestLowerPriorityIndex(priority);
      if (evictIndex !== -1) {
        const [removed] = this.waiting.splice(evictIndex, 1);
        evicted = removed;
        this._droppedCount += 1;
      } else {
        this._droppedCount += 1;
        return {
          status: 'dropped',
          position: 0,
          entry: { ...entry },
          reason: 'queue_full',
        };
      }
    }

    const insertIndex = this.findInsertIndex(priority);
    this.waiting.splice(insertIndex, 0, entry);
    this.lastAcceptedByUser.set(userId, currentNow);

    return {
      status: 'queued',
      position: insertIndex + 1,
      entry: { ...entry },
      ...(evicted ? { evicted: { ...evicted } } : {}),
    };
  }

  /**
   * Advances active execution timers, expires stale waiting entries, and starts
   * queued entries as concurrency slots open up.
   */
  tick(dtSec: number, nowMs?: number): QueueTickResult<T> {
    const safeDt = Math.max(0, dtSec);
    const currentNow =
      nowMs !== undefined ? this.syncClock(nowMs) : (this.nowMs += safeDt * 1000);

    const completed: Array<QueueEntry<T>> = [];
    for (let i = this.active.length - 1; i >= 0; i -= 1) {
      const slot = this.active[i];
      slot.remainingSec -= safeDt;
      if (slot.remainingSec <= COMPLETION_EPSILON) {
        this.active.splice(i, 1);
        completed.push({ ...slot.entry });
      }
    }
    completed.reverse();

    const expired = this.pruneExpired(currentNow);
    const started = this.drain(currentNow);

    return { started, completed, expired };
  }

  pruneExpired(nowMs?: number): Array<QueueEntry<T>> {
    if (this.maxWaitMs <= 0) {
      return [];
    }
    const currentNow = this.syncClock(nowMs);
    const expired: Array<QueueEntry<T>> = [];

    for (let i = this.waiting.length - 1; i >= 0; i -= 1) {
      const item = this.waiting[i];
      if (currentNow - item.enqueuedAtMs >= this.maxWaitMs) {
        this.waiting.splice(i, 1);
        this._expiredCount += 1;
        expired.push({ ...item });
      }
    }

    expired.reverse();
    return expired;
  }

  drain(nowMs?: number): Array<QueueEntry<T>> {
    const currentNow = this.syncClock(nowMs);
    const started: Array<QueueEntry<T>> = [];

    while (this.active.length < this.concurrency && this.waiting.length > 0) {
      const next = this.waiting.shift();
      if (!next) {
        break;
      }
      this.active.push({
        entry: next,
        remainingSec: next.durationSec,
        startedAtMs: currentNow,
      });
      started.push({ ...next });
    }

    return started;
  }

  clear(options?: { resetStats?: boolean; resetCooldowns?: boolean }): void {
    this.waiting.length = 0;
    this.active.length = 0;
    if (options?.resetCooldowns) {
      this.lastAcceptedByUser.clear();
    }
    if (options?.resetStats) {
      this._droppedCount = 0;
      this._expiredCount = 0;
      this._mergedCount = 0;
    }
  }

  private syncClock(nowMs?: number): number {
    if (nowMs !== undefined && Number.isFinite(nowMs) && nowMs > this.nowMs) {
      this.nowMs = nowMs;
    }
    return this.nowMs;
  }

  private mergeExistingUserEntry(
    userId: string,
    incoming: T,
  ): { entry: QueueEntry<T>; position: number } | null {
    const waitingIdx = this.waiting.findIndex((item) => item.userId === userId);
    if (waitingIdx !== -1) {
      const existing = this.waiting[waitingIdx];
      existing.mergedCount += 1;
      if (this.mergePayload) {
        existing.payload = this.mergePayload(existing.payload, incoming);
      }
      return { entry: existing, position: waitingIdx + 1 };
    }

    const activeSlot = this.active.find((item) => item.entry.userId === userId);
    if (activeSlot) {
      activeSlot.entry.mergedCount += 1;
      if (this.mergePayload) {
        activeSlot.entry.payload = this.mergePayload(
          activeSlot.entry.payload,
          incoming,
        );
      }
      return { entry: activeSlot.entry, position: 0 };
    }

    return null;
  }

  private findInsertIndex(priority: number): number {
    // Keep strictly higher priorities ahead while preserving FIFO within equal priority.
    for (let i = 0; i < this.waiting.length; i += 1) {
      if (this.waiting[i].priority < priority) {
        return i;
      }
    }
    return this.waiting.length;
  }

  private findOldestLowerPriorityIndex(incomingPriority: number): number {
    let candidateIdx = -1;
    let lowestPriority = incomingPriority;
    let oldestSeq = Number.POSITIVE_INFINITY;

    for (let i = 0; i < this.waiting.length; i += 1) {
      const item = this.waiting[i];
      if (item.priority < lowestPriority) {
        lowestPriority = item.priority;
        oldestSeq = item.seq;
        candidateIdx = i;
      } else if (
        item.priority === lowestPriority &&
        item.priority < incomingPriority &&
        item.seq < oldestSeq
      ) {
        oldestSeq = item.seq;
        candidateIdx = i;
      }
    }

    return candidateIdx;
  }
}
