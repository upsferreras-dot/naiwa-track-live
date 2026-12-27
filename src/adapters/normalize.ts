import {
  CAMERA_MODES,
  QUALITY_TIERS,
  WEATHER_MODES,
  isAnimationClipName,
  isBasePose,
  isGiftKey,
  type CameraMode,
  type ControlAction,
  type ControlEnvelope,
  type GiftKey,
  type LiveEvent,
  type LiveEventSource,
  type LiveEventType,
  type QualityTier,
  type StressTestPreset,
  type WeatherMode,
} from '../contracts/index.js';

/**
 * Pure ES2022 normalizers shared by browser adapters and the local Node gateway.
 * Avoids DOM-only globals so `tsconfig.server.json` (NodeNext) compiles cleanly.
 */

export const DOUYIN_MSG_TYPES = [
  'live_comment',
  'live_gift',
  'live_like',
  'live_fansclub',
] as const;
export type DouyinMsgType = (typeof DOUYIN_MSG_TYPES)[number];

export const STRESS_TEST_PRESETS: readonly StressTestPreset[] = [
  'light',
  'medium',
  'heavy',
  'burst_gifts',
  'egg_flood',
] as const;

const LIVE_EVENT_TYPES: readonly LiveEventType[] = [
  'join',
  'comment',
  'gift',
  'like',
  'fansclub',
];

const LIVE_EVENT_SOURCES: readonly LiveEventSource[] = ['mock', 'ws', 'douyin_open'];

const MAX_NICKNAME_LEN = 18;
const MAX_CONTENT_LEN = 120;
const MAX_ID_LEN = 96;
const MAX_GIFT_NAME_LEN = 32;
const MAX_GIFT_COUNT = 999;
const MAX_DIAMOND_COUNT = 1_000_000;
const MAX_LIKE_COUNT = 10_000;
const SECONDS_THRESHOLD = 1e12;

let eventSeq = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripControlAndCollapse(value: string): string {
  // Remove ASCII C0/DEL control characters and collapse whitespace runs.
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function truncateCodePoints(value: string, maxLen: number): string {
  const chars = Array.from(value);
  return chars.length <= maxLen ? value : chars.slice(0, maxLen).join('');
}

export function isDouyinMsgType(value: string): value is DouyinMsgType {
  return (DOUYIN_MSG_TYPES as readonly string[]).includes(value);
}

function isLiveEventType(value: unknown): value is LiveEventType {
  return typeof value === 'string' && (LIVE_EVENT_TYPES as readonly string[]).includes(value);
}

function isLiveEventSource(value: unknown): value is LiveEventSource {
  return typeof value === 'string' && (LIVE_EVENT_SOURCES as readonly string[]).includes(value);
}

function isStressTestPreset(value: unknown): value is StressTestPreset {
  return typeof value === 'string' && (STRESS_TEST_PRESETS as readonly string[]).includes(value);
}

function isCameraMode(value: unknown): value is CameraMode {
  return typeof value === 'string' && (CAMERA_MODES as readonly string[]).includes(value);
}

function isWeatherMode(value: unknown): value is WeatherMode {
  return typeof value === 'string' && (WEATHER_MODES as readonly string[]).includes(value);
}

function isQualityTier(value: unknown): value is QualityTier {
  return typeof value === 'string' && (QUALITY_TIERS as readonly string[]).includes(value);
}

const EXACT_GIFT_ALIASES: Record<string, GiftKey> = {
  小心心: 'heart',
  小爱心: 'heart',
  比心: 'heart',
  heart: 'heart',
  人气票: 'ticket',
  ticket: 'ticket',
  大啤酒: 'beer',
  啤酒: 'beer',
  干杯: 'beer',
  beer: 'beer',
  棒棒糖: 'lollipop',
  小棒棒糖: 'lollipop',
  lollipop: 'lollipop',
  鲜花: 'flower',
  花束: 'flower',
  flower: 'flower',
  玫瑰: 'flower',
  玫瑰花: 'flower',
  小玫瑰: 'flower',
  rose: 'flower',
};

const SUBSTRING_GIFT_RULES: readonly [string, GiftKey][] = [
  ['大啤酒', 'beer'],
  ['啤酒', 'beer'],
  ['棒棒糖', 'lollipop'],
  ['人气票', 'ticket'],
  ['小心心', 'heart'],
  ['鲜花', 'flower'],
  ['玫瑰', 'flower'],
];

const MAX_BGM_URL_LEN = 2048;
const MAX_BGM_KEY_LEN = 64;
const MAX_PREVIEW_DURATION_SEC = 30;

function sanitizeBgmUrl(raw: unknown): { valid: true; value: string | null } | { valid: false } {
  if (raw === null || raw === undefined) {
    return { valid: true, value: null };
  }
  if (typeof raw !== 'string') {
    return { valid: false };
  }
  const cleaned = stripControlAndCollapse(raw);
  if (!cleaned) {
    return { valid: true, value: null };
  }
  if (cleaned.length > MAX_BGM_URL_LEN) {
    return { valid: false };
  }
  // Allow single-leading-slash relative paths (not protocol-relative `//`) and `./` paths.
  if ((cleaned.startsWith('/') && !cleaned.startsWith('//')) || cleaned.startsWith('./')) {
    return { valid: true, value: cleaned };
  }
  // Allow safe audio data URLs only.
  if (/^data:audio\/[a-z0-9.+-]+[;,]/i.test(cleaned)) {
    return { valid: true, value: cleaned };
  }
  // Allow http/https/blob URLs that parse cleanly.
  if (/^(?:https?:|blob:)/i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'blob:') {
        return { valid: true, value: cleaned };
      }
    } catch {
      return { valid: false };
    }
  }
  return { valid: false };
}

/**
 * Maps a raw gift key or localized Chinese/English gift name to a known `GiftKey`.
 * Legacy `'rose'` / `'玫瑰'` aliases normalize cleanly to `'flower'`.
 */
export function mapGiftKey(giftName?: unknown, giftKey?: unknown): GiftKey | undefined {
  if (typeof giftKey === 'string') {
    const normalizedKey = giftKey.trim().toLowerCase();
    if (normalizedKey === 'rose') {
      return 'flower';
    }
    if (isGiftKey(normalizedKey)) {
      return normalizedKey;
    }
  }

  if (typeof giftName !== 'string') {
    return undefined;
  }

  const cleaned = stripControlAndCollapse(giftName).toLowerCase();
  if (!cleaned) {
    return undefined;
  }

  const exact = EXACT_GIFT_ALIASES[cleaned];
  if (exact) {
    return exact;
  }

  for (const [needle, key] of SUBSTRING_GIFT_RULES) {
    if (cleaned.includes(needle)) {
      return key;
    }
  }

  return undefined;
}

export function sanitizeNickname(raw: unknown, fallback = '神秘奶蛙'): string {
  if (typeof raw !== 'string') {
    return fallback;
  }
  const cleaned = truncateCodePoints(stripControlAndCollapse(raw), MAX_NICKNAME_LEN);
  return cleaned || fallback;
}

export function sanitizeContent(raw: unknown, maxLen = MAX_CONTENT_LEN): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const cleaned = truncateCodePoints(stripControlAndCollapse(raw), maxLen);
  return cleaned || undefined;
}

function sanitizeGiftName(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const cleaned = truncateCodePoints(stripControlAndCollapse(raw), MAX_GIFT_NAME_LEN);
  return cleaned || undefined;
}

function sanitizeUserId(raw: unknown): string | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return String(raw);
  }
  if (typeof raw !== 'string') {
    return null;
  }
  const cleaned = truncateCodePoints(stripControlAndCollapse(raw), MAX_ID_LEN);
  return cleaned || null;
}

export function makeEventId(prefix: string, rawId?: unknown): string {
  if (typeof rawId === 'number' && Number.isFinite(rawId)) {
    return truncateCodePoints(String(rawId), MAX_ID_LEN);
  }
  if (typeof rawId === 'string') {
    const cleaned = truncateCodePoints(stripControlAndCollapse(rawId), MAX_ID_LEN);
    if (cleaned) {
      return cleaned;
    }
  }
  eventSeq = (eventSeq + 1) % 1_000_000;
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${Date.now()}_${eventSeq}_${rand}`;
}

/**
 * Normalizes Unix seconds, Unix milliseconds, or ISO date strings to epoch ms.
 */
export function normalizeTimestamp(raw: unknown, fallback = Date.now()): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < SECONDS_THRESHOLD ? Math.round(raw * 1000) : Math.round(raw);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return fallback;
    }
    const asNum = Number(trimmed);
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < SECONDS_THRESHOLD ? Math.round(asNum * 1000) : Math.round(asNum);
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallback;
}

function parsePositiveInt(
  raw: unknown,
  fallback: number,
  max: number,
): number | null {
  if (raw === undefined || raw === null || raw === '') {
    return fallback;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0) {
    return null;
  }
  return Math.min(Math.floor(num), max);
}

function parseNonNegativeInt(raw: unknown, max: number): number | undefined {
  if (raw === undefined || raw === null || raw === '') {
    return undefined;
  }
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) {
    return undefined;
  }
  return Math.min(Math.floor(num), max);
}

/**
 * Normalizes a raw event object from mock, WebSocket, or HTTP injection into a strict `LiveEvent`.
 * Returns `null` for malformed payloads.
 */
export function normalizeLiveEvent(
  raw: unknown,
  defaultSource: LiveEventSource = 'ws',
): LiveEvent | null {
  if (!isRecord(raw)) {
    return null;
  }

  const type = raw.type;
  if (!isLiveEventType(type)) {
    return null;
  }

  const userId = sanitizeUserId(raw.userId ?? raw.user_id ?? raw.sec_openid ?? raw.open_id);
  if (!userId) {
    return null;
  }

  const source = isLiveEventSource(raw.source) ? raw.source : defaultSource;
  const event: LiveEvent = {
    id: makeEventId(source, raw.id ?? raw.msg_id),
    type,
    userId,
    nickname: sanitizeNickname(raw.nickname ?? raw.nick_name),
    timestamp: normalizeTimestamp(raw.timestamp ?? raw.create_time),
    source,
  };

  if (type === 'comment') {
    const content = sanitizeContent(raw.content);
    if (!content) {
      return null;
    }
    event.content = content;
    return event;
  }

  if (type === 'gift') {
    const giftName = sanitizeGiftName(raw.giftName ?? raw.gift_name);
    const giftKey = mapGiftKey(giftName, raw.giftKey ?? raw.gift_key);
    if (!giftKey && !giftName) {
      return null;
    }
    const giftCount = parsePositiveInt(
      raw.giftCount ?? raw.gift_count ?? raw.gift_num,
      1,
      MAX_GIFT_COUNT,
    );
    if (giftCount === null) {
      return null;
    }
    if (giftKey) {
      event.giftKey = giftKey;
    }
    if (giftName) {
      event.giftName = giftName;
    }
    event.giftCount = giftCount;
    const diamondCount = parseNonNegativeInt(
      raw.diamondCount ?? raw.diamond_count ?? raw.gift_value,
      MAX_DIAMOND_COUNT,
    );
    if (diamondCount !== undefined) {
      event.diamondCount = diamondCount;
    }
    return event;
  }

  if (type === 'like') {
    const likeCount = parsePositiveInt(
      raw.likeCount ?? raw.like_count ?? raw.like_num,
      1,
      MAX_LIKE_COUNT,
    );
    if (likeCount === null) {
      return null;
    }
    event.likeCount = likeCount;
    return event;
  }

  const optionalContent = sanitizeContent(raw.content);
  if (optionalContent) {
    event.content = optionalContent;
  }
  return event;
}

/**
 * Normalizes a single official Douyin Open Platform Live Mini-Play message item.
 * Supported `msg_type` values: `live_comment`, `live_gift`, `live_like`, `live_fansclub`.
 */
export function normalizeDouyinMessage(
  msgType: string,
  item: unknown,
): LiveEvent | null {
  if (!isDouyinMsgType(msgType) || !isRecord(item)) {
    return null;
  }

  const userId = sanitizeUserId(item.sec_openid ?? item.open_id ?? item.user_id ?? item.userId);
  if (!userId) {
    return null;
  }

  const id = makeEventId(msgType, item.msg_id ?? item.id);
  const nickname = sanitizeNickname(item.nickname ?? item.nick_name);
  const timestamp = normalizeTimestamp(item.timestamp ?? item.create_time);

  switch (msgType) {
    case 'live_comment': {
      const content = sanitizeContent(item.content);
      if (!content) {
        return null;
      }
      return {
        id,
        type: 'comment',
        userId,
        nickname,
        timestamp,
        content,
        source: 'douyin_open',
      };
    }

    case 'live_gift': {
      const giftName = sanitizeGiftName(item.gift_name ?? item.giftName);
      const giftKey = mapGiftKey(giftName, item.gift_key ?? item.giftKey);
      if (!giftKey && !giftName) {
        return null;
      }
      const giftCount = parsePositiveInt(
        item.gift_num ?? item.gift_count ?? item.giftCount,
        1,
        MAX_GIFT_COUNT,
      );
      if (giftCount === null) {
        return null;
      }
      const event: LiveEvent = {
        id,
        type: 'gift',
        userId,
        nickname,
        timestamp,
        giftCount,
        source: 'douyin_open',
      };
      if (giftKey) {
        event.giftKey = giftKey;
      }
      if (giftName) {
        event.giftName = giftName;
      }
      const diamondCount = parseNonNegativeInt(
        item.gift_value ?? item.diamond_count ?? item.diamondCount,
        MAX_DIAMOND_COUNT,
      );
      if (diamondCount !== undefined) {
        event.diamondCount = diamondCount;
      }
      return event;
    }

    case 'live_like': {
      const likeCount = parsePositiveInt(
        item.like_num ?? item.like_count ?? item.likeCount,
        1,
        MAX_LIKE_COUNT,
      );
      if (likeCount === null) {
        return null;
      }
      return {
        id,
        type: 'like',
        userId,
        nickname,
        timestamp,
        likeCount,
        source: 'douyin_open',
      };
    }

    case 'live_fansclub': {
      const event: LiveEvent = {
        id,
        type: 'fansclub',
        userId,
        nickname,
        timestamp,
        source: 'douyin_open',
      };
      const reason =
        item.content ??
        (item.fansclub_reason_type !== undefined
          ? `fansclub_${String(item.fansclub_reason_type)}`
          : undefined);
      const content = sanitizeContent(reason);
      if (content) {
        event.content = content;
      }
      return event;
    }
  }
}

/**
 * Normalizes an official Douyin Open Platform webhook payload (array of items,
 * `{ data: [...] }` / `{ messages: [...] }`, or single item object).
 */
export function normalizeDouyinEnvelope(
  msgType: string,
  payload: unknown,
): LiveEvent[] {
  if (!isDouyinMsgType(msgType)) {
    return [];
  }

  let raw = payload;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  }

  let items: unknown[] = [];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (isRecord(raw)) {
    if (Array.isArray(raw.data)) {
      items = raw.data;
    } else if (Array.isArray(raw.messages)) {
      items = raw.messages;
    } else {
      items = [raw];
    }
  } else {
    return [];
  }

  const events: LiveEvent[] = [];
  for (const item of items) {
    const normalized = normalizeDouyinMessage(msgType, item);
    if (normalized) {
      events.push(normalized);
    }
  }
  return events;
}

/**
 * Validates and normalizes a `ControlAction` payload from BroadcastChannel, WS, or HTTP.
 */
export function normalizeControlAction(
  raw: unknown,
  defaultSource: LiveEventSource = 'ws',
): ControlAction | null {
  if (!isRecord(raw) || typeof raw.kind !== 'string') {
    return null;
  }

  switch (raw.kind) {
    case 'live_event': {
      const event = normalizeLiveEvent(raw.event, defaultSource);
      return event ? { kind: 'live_event', event } : null;
    }
    case 'stress_test': {
      if (!isStressTestPreset(raw.preset)) {
        return null;
      }
      const action: ControlAction = { kind: 'stress_test', preset: raw.preset };
      if (typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count > 0) {
        action.count = Math.min(Math.floor(raw.count), 2000);
      }
      if (
        typeof raw.durationSec === 'number' &&
        Number.isFinite(raw.durationSec) &&
        raw.durationSec >= 0
      ) {
        action.durationSec = Math.min(raw.durationSec, 120);
      }
      return action;
    }
    case 'set_camera':
      return isCameraMode(raw.mode) ? { kind: 'set_camera', mode: raw.mode } : null;
    case 'set_weather':
      return isWeatherMode(raw.weather) ? { kind: 'set_weather', weather: raw.weather } : null;
    case 'set_quality':
      return isQualityTier(raw.quality) ? { kind: 'set_quality', quality: raw.quality } : null;
    case 'set_audio':
      return typeof raw.enabled === 'boolean'
        ? { kind: 'set_audio', enabled: raw.enabled }
        : null;
    case 'set_hat':
      return typeof raw.enabled === 'boolean' ? { kind: 'set_hat', enabled: raw.enabled } : null;
    case 'set_base_pose':
      return typeof raw.pose === 'string' && isBasePose(raw.pose)
        ? { kind: 'set_base_pose', pose: raw.pose }
        : null;
    case 'preview_action': {
      if (typeof raw.action !== 'string' || !isAnimationClipName(raw.action)) {
        return null;
      }
      const action: ControlAction = { kind: 'preview_action', action: raw.action };
      if (raw.scope !== undefined) {
        if (raw.scope !== 'single' && raw.scope !== 'team') {
          return null;
        }
        action.scope = raw.scope;
      }
      if (raw.durationSec !== undefined) {
        if (
          typeof raw.durationSec !== 'number' ||
          !Number.isFinite(raw.durationSec) ||
          raw.durationSec <= 0
        ) {
          return null;
        }
        action.durationSec = Math.min(raw.durationSec, MAX_PREVIEW_DURATION_SEC);
      }
      return action;
    }
    case 'set_bgm_volume': {
      if (typeof raw.volume !== 'number' || !Number.isFinite(raw.volume)) {
        return null;
      }
      return {
        kind: 'set_bgm_volume',
        volume: Math.max(0, Math.min(1, raw.volume)),
      };
    }
    case 'set_bgm_url': {
      if (raw.scope !== 'action' && raw.scope !== 'gift' && raw.scope !== 'default') {
        return null;
      }
      if (typeof raw.key !== 'string') {
        return null;
      }
      const rawKey = truncateCodePoints(stripControlAndCollapse(raw.key), MAX_BGM_KEY_LEN);
      let key: string;
      if (raw.scope === 'action') {
        if (!isAnimationClipName(rawKey)) {
          return null;
        }
        key = rawKey;
      } else if (raw.scope === 'gift') {
        const lowerKey = rawKey.toLowerCase();
        const mappedKey = lowerKey === 'rose' ? 'flower' : lowerKey;
        if (!isGiftKey(mappedKey)) {
          return null;
        }
        key = mappedKey;
      } else {
        key = rawKey || 'default';
      }
      const urlCheck = sanitizeBgmUrl(raw.url);
      if (!urlCheck.valid) {
        return null;
      }
      return {
        kind: 'set_bgm_url',
        scope: raw.scope,
        key,
        url: urlCheck.value,
      };
    }
    case 'reset_round':
      return { kind: 'reset_round' };
    case 'spawn_demo_pack': {
      const action: ControlAction = { kind: 'spawn_demo_pack' };
      if (typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count > 0) {
        action.count = Math.min(Math.floor(raw.count), 36);
      }
      return action;
    }
    default:
      return null;
  }
}

export function normalizeControlEnvelope(
  raw: unknown,
  defaultSource: LiveEventSource = 'ws',
): ControlEnvelope | null {
  if (!isRecord(raw) || raw.channel !== 'naiwa-control') {
    return null;
  }
  const payload = normalizeControlAction(raw.payload, defaultSource);
  if (!payload) {
    return null;
  }
  return {
    channel: 'naiwa-control',
    payload,
    timestamp: normalizeTimestamp(raw.timestamp),
  };
}

export function createControlEnvelope(
  payload: ControlAction,
  timestamp = Date.now(),
): ControlEnvelope {
  return {
    channel: 'naiwa-control',
    payload,
    timestamp,
  };
}
