import { createHmac, timingSafeEqual } from 'node:crypto';
import type { IncomingHttpHeaders } from 'node:http';
import type { LiveEvent } from '../src/contracts/index.js';
import {
  isDouyinMsgType,
  normalizeDouyinEnvelope,
  type DouyinMsgType,
} from '../src/adapters/normalize.js';

/**
 * Compliant official Douyin Open Platform "直播小玩法" (Live Mini-Play) webhook
 * receiver skeleton. Strictly handles server-pushed official webhook envelopes
 * (`live_comment`, `live_gift`, `live_like`, `live_fansclub`) without any
 * unofficial protocol scraping or reverse-engineered clients.
 */

export interface RateLimiterOptions {
  /** Maximum burst tokens per client IP (default: 60). */
  capacity?: number;
  /** Tokens refilled per second (default: 20). */
  refillPerSec?: number;
  /** Injectable clock for deterministic testing. */
  now?: () => number;
}

export interface RateLimiter {
  allow(key: string, cost?: number): boolean;
  reset(): void;
  size(): number;
}

interface BucketState {
  tokens: number;
  lastRefillMs: number;
}

const DEFAULT_BUCKET_CAPACITY = 60;
const DEFAULT_REFILL_PER_SEC = 20;
const DEFAULT_MAX_SKEW_MS = 5 * 60 * 1000;
const BUCKET_TTL_MS = 10 * 60 * 1000;

/**
 * Simple in-memory per-IP token-bucket rate limiter.
 */
export function createRateLimiter(options: RateLimiterOptions = {}): RateLimiter {
  const capacity = options.capacity ?? DEFAULT_BUCKET_CAPACITY;
  const refillPerSec = options.refillPerSec ?? DEFAULT_REFILL_PER_SEC;
  const now = options.now ?? Date.now;
  const buckets = new Map<string, BucketState>();
  let ops = 0;

  function pruneStale(nowMs: number): void {
    for (const [key, state] of buckets) {
      if (nowMs - state.lastRefillMs > BUCKET_TTL_MS) {
        buckets.delete(key);
      }
    }
  }

  return {
    allow(key: string, cost = 1): boolean {
      const nowMs = now();
      ops += 1;
      if (ops % 256 === 0) {
        pruneStale(nowMs);
      }

      const existing = buckets.get(key);
      const bucket: BucketState = existing ?? {
        tokens: capacity,
        lastRefillMs: nowMs,
      };

      const elapsedSec = Math.max(0, (nowMs - bucket.lastRefillMs) / 1000);
      bucket.tokens = Math.min(capacity, bucket.tokens + elapsedSec * refillPerSec);
      bucket.lastRefillMs = nowMs;

      if (bucket.tokens < cost) {
        buckets.set(key, bucket);
        return false;
      }

      bucket.tokens -= cost;
      buckets.set(key, bucket);
      return true;
    },
    reset(): void {
      buckets.clear();
    },
    size(): number {
      return buckets.size;
    },
  };
}

/**
 * Computes the placeholder HMAC-SHA256 hex signature over `timestamp`, `nonce`, and `rawBody`.
 * Operators connecting a live Douyin Open Platform app should confirm the canonical string
 * and digest algorithm in their active app console webhook specification.
 */
export function computeWebhookSignature(
  secret: string,
  timestamp: string,
  nonce: string,
  rawBody: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestamp}\n${nonce}\n${rawBody}`, 'utf8')
    .digest('hex');
}

export interface VerifySignatureParams {
  secret: string;
  timestamp: string;
  nonce: string;
  signature: string;
  rawBody: string;
  nowMs?: number;
  maxSkewMs?: number;
}

export interface VerifySignatureResult {
  valid: boolean;
  reason?: string;
}

function parseTimestampMs(raw: string): number | null {
  const numeric = Number(raw.trim());
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  return numeric < 1e12 ? Math.round(numeric * 1000) : Math.round(numeric);
}

/**
 * Timing-safe HMAC-SHA256 webhook signature verifier with replay-window check.
 */
export function verifyWebhookSignature(
  params: VerifySignatureParams,
): VerifySignatureResult {
  const {
    secret,
    timestamp,
    nonce,
    signature,
    rawBody,
    nowMs = Date.now(),
    maxSkewMs = DEFAULT_MAX_SKEW_MS,
  } = params;

  if (!secret) {
    return { valid: false, reason: 'missing_secret' };
  }
  if (!timestamp || !nonce || !signature) {
    return { valid: false, reason: 'missing_signature_headers' };
  }

  const tsMs = parseTimestampMs(timestamp);
  if (tsMs === null) {
    return { valid: false, reason: 'invalid_timestamp' };
  }
  if (Math.abs(nowMs - tsMs) > maxSkewMs) {
    return { valid: false, reason: 'timestamp_expired' };
  }

  const expectedHex = computeWebhookSignature(secret, timestamp, nonce, rawBody);
  const receivedHex = signature.trim().toLowerCase();

  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const receivedBuf = Buffer.from(receivedHex, 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return { valid: false, reason: 'signature_mismatch' };
  }

  if (!timingSafeEqual(expectedBuf, receivedBuf)) {
    return { valid: false, reason: 'signature_mismatch' };
  }

  return { valid: true };
}

function readHeader(headers: IncomingHttpHeaders, name: string): string {
  const value = headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0]?.trim() ?? '';
  }
  return typeof value === 'string' ? value.trim() : '';
}

export interface DouyinWebhookRequest {
  headers: IncomingHttpHeaders;
  rawBody: string;
  clientIp: string;
  env?: NodeJS.ProcessEnv;
  rateLimiter?: RateLimiter;
  logger?: Pick<Console, 'warn'>;
  nowMs?: number;
}

export type DouyinWebhookResult =
  | {
      status: 200;
      body: {
        ok: true;
        msgType: DouyinMsgType;
        accepted: number;
      };
      events: LiveEvent[];
    }
  | {
      status: 400 | 401 | 429 | 500;
      body: {
        ok: false;
        error: string;
        reason?: string;
      };
      events: [];
    };

const defaultRateLimiter = createRateLimiter();

/**
 * Handles an incoming official Douyin Open Platform webhook HTTP request.
 */
export function handleDouyinWebhook(
  req: DouyinWebhookRequest,
): DouyinWebhookResult {
  const env = req.env ?? process.env;
  const limiter = req.rateLimiter ?? defaultRateLimiter;
  const logger = req.logger ?? console;

  if (!limiter.allow(req.clientIp || 'unknown')) {
    return {
      status: 429,
      body: { ok: false, error: 'Rate limit exceeded' },
      events: [],
    };
  }

  const signVerify = String(env.DOUYIN_SIGN_VERIFY ?? 'false').toLowerCase() === 'true';
  const secret = env.DOUYIN_WEBHOOK_SECRET ?? '';

  if (signVerify) {
    if (!secret) {
      return {
        status: 500,
        body: {
          ok: false,
          error: 'DOUYIN_WEBHOOK_SECRET is required when DOUYIN_SIGN_VERIFY=true',
        },
        events: [],
      };
    }

    const nonce = readHeader(req.headers, 'x-nonce-str');
    const timestamp = readHeader(req.headers, 'x-timestamp');
    const signature = readHeader(req.headers, 'x-signature');
    const check = verifyWebhookSignature({
      secret,
      timestamp,
      nonce,
      signature,
      rawBody: req.rawBody,
      nowMs: req.nowMs,
    });

    if (!check.valid) {
      return {
        status: 401,
        body: {
          ok: false,
          error: 'Invalid webhook signature',
          reason: check.reason,
        },
        events: [],
      };
    }
  } else {
    logger.warn(
      '[douyin-webhook] DEV WARNING: DOUYIN_SIGN_VERIFY is disabled; signature verification skipped. Enable DOUYIN_SIGN_VERIFY=true before production.',
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(req.rawBody) as unknown;
  } catch {
    return {
      status: 400,
      body: { ok: false, error: 'Invalid JSON payload' },
      events: [],
    };
  }

  const headerMsgType = readHeader(req.headers, 'x-msg-type');
  const bodyMsgType =
    typeof parsedBody === 'object' &&
    parsedBody !== null &&
    !Array.isArray(parsedBody) &&
    typeof (parsedBody as Record<string, unknown>).msg_type === 'string'
      ? ((parsedBody as Record<string, unknown>).msg_type as string).trim()
      : '';

  const msgType = headerMsgType || bodyMsgType;
  if (!isDouyinMsgType(msgType)) {
    return {
      status: 400,
      body: {
        ok: false,
        error: `Unsupported or missing msg_type: "${msgType}"`,
      },
      events: [],
    };
  }

  const events = normalizeDouyinEnvelope(msgType, parsedBody);
  return {
    status: 200,
    body: {
      ok: true,
      msgType,
      accepted: events.length,
    },
    events,
  };
}
