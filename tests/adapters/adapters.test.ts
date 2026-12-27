import { describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import type { AddressInfo } from 'node:net';
import type { ControlAction, LiveEvent } from '../../src/contracts/index.js';
import {
  MockEventAdapter,
  WsEventAdapter,
  createControlEnvelope,
  mapGiftKey,
  normalizeControlAction,
  normalizeControlEnvelope,
  normalizeDouyinEnvelope,
  normalizeDouyinMessage,
  normalizeLiveEvent,
  sanitizeNickname,
} from '../../src/adapters/index.js';
import {
  computeWebhookSignature,
  createRateLimiter,
  handleDouyinWebhook,
} from '../../server/douyinOpenWebhook.js';
import { createGatewayServer } from '../../server/index.js';

describe('normalize utilities', () => {
  it('maps Chinese and English gift names to GiftKey including legacy rose -> flower', () => {
    expect(mapGiftKey('小心心')).toBe('heart');
    expect(mapGiftKey('人气票')).toBe('ticket');
    expect(mapGiftKey('大啤酒')).toBe('beer');
    expect(mapGiftKey('啤酒')).toBe('beer');
    expect(mapGiftKey('棒棒糖')).toBe('lollipop');
    expect(mapGiftKey('鲜花')).toBe('flower');
    expect(mapGiftKey('玫瑰')).toBe('flower');
    expect(mapGiftKey('rose')).toBe('flower');
    expect(mapGiftKey(undefined, 'rose')).toBe('flower');
    expect(mapGiftKey('闪耀小心心')).toBe('heart');
    expect(mapGiftKey(undefined, 'beer')).toBe('beer');
    expect(mapGiftKey(undefined, 'lollipop')).toBe('lollipop');
    expect(mapGiftKey(undefined, 'flower')).toBe('flower');
    expect(mapGiftKey('未知火箭')).toBeUndefined();
  });

  it('sanitizes and truncates nicknames safely by Unicode code points', () => {
    expect(sanitizeNickname('  你好\u0007\n世界  ')).toBe('你好 世界');
    expect(sanitizeNickname('')).toBe('神秘奶蛙');
    const longEmojiName = '🐸'.repeat(30);
    expect(Array.from(sanitizeNickname(longEmojiName))).toHaveLength(18);
  });

  it('normalizes all 4 official Douyin msg_type payloads', () => {
    const comment = normalizeDouyinMessage('live_comment', {
      msg_id: 'c_1',
      sec_openid: 'user_comment_1',
      nickname: '跑者A',
      content: '666',
      timestamp: 1_760_000_000,
    });
    expect(comment).toEqual({
      id: 'c_1',
      type: 'comment',
      userId: 'user_comment_1',
      nickname: '跑者A',
      timestamp: 1_760_000_000_000,
      content: '666',
      source: 'douyin_open',
    });

    const gift = normalizeDouyinMessage('live_gift', {
      msg_id: 'g_1',
      sec_openid: 'user_gift_1',
      nickname: '大佬B',
      gift_name: '大啤酒',
      gift_num: 3,
      gift_value: 6,
      timestamp: 1_760_000_005_000,
    });
    expect(gift).toEqual({
      id: 'g_1',
      type: 'gift',
      userId: 'user_gift_1',
      nickname: '大佬B',
      timestamp: 1_760_000_005_000,
      giftKey: 'beer',
      giftName: '大啤酒',
      giftCount: 3,
      diamondCount: 6,
      source: 'douyin_open',
    });

    const like = normalizeDouyinMessage('live_like', {
      msg_id: 'l_1',
      sec_openid: 'user_like_1',
      nickname: '点赞C',
      like_num: 12,
      timestamp: 1_760_000_010,
    });
    expect(like).toEqual({
      id: 'l_1',
      type: 'like',
      userId: 'user_like_1',
      nickname: '点赞C',
      timestamp: 1_760_000_010_000,
      likeCount: 12,
      source: 'douyin_open',
    });

    const fansclub = normalizeDouyinMessage('live_fansclub', {
      msg_id: 'f_1',
      sec_openid: 'user_fan_1',
      nickname: '铁粉D',
      fansclub_reason_type: 1,
      timestamp: 1_760_000_020,
    });
    expect(fansclub).toEqual({
      id: 'f_1',
      type: 'fansclub',
      userId: 'user_fan_1',
      nickname: '铁粉D',
      timestamp: 1_760_000_020_000,
      content: 'fansclub_1',
      source: 'douyin_open',
    });
  });

  it('rejects malformed payloads cleanly with null', () => {
    expect(normalizeLiveEvent(null)).toBeNull();
    expect(normalizeLiveEvent({})).toBeNull();
    expect(normalizeLiveEvent({ type: 'unknown', userId: 'u1' })).toBeNull();
    expect(normalizeLiveEvent({ type: 'comment', content: 'hi' })).toBeNull();
    expect(normalizeLiveEvent({ type: 'comment', userId: 'u1', content: '   ' })).toBeNull();
    expect(normalizeLiveEvent({ type: 'gift', userId: 'u1' })).toBeNull();
    expect(normalizeLiveEvent({ type: 'gift', userId: 'u1', giftName: '玫瑰', giftCount: -1 })).toBeNull();
    expect(normalizeDouyinMessage('unsupported_type', { sec_openid: 'u1' })).toBeNull();
    expect(normalizeDouyinMessage('live_comment', { sec_openid: 'u1', content: '' })).toBeNull();
  });

  it('normalizes Douyin envelope arrays and skips malformed items', () => {
    const events = normalizeDouyinEnvelope('live_gift', {
      data: [
        { sec_openid: 'u1', gift_name: '小心心', gift_num: 1 },
        { sec_openid: '', gift_name: '玫瑰', gift_num: 1 },
        { sec_openid: 'u2', gift_name: '啤酒', gift_num: 2 },
      ],
    });
    expect(events).toHaveLength(2);
    expect(events[0].giftKey).toBe('heart');
    expect(events[1].giftKey).toBe('beer');
    expect(events[1].giftCount).toBe(2);
  });

  it('validates ControlAction and ControlEnvelope payloads', () => {
    expect(normalizeControlAction({ kind: 'set_camera', mode: 'closeup' })).toEqual({
      kind: 'set_camera',
      mode: 'closeup',
    });
    expect(normalizeControlAction({ kind: 'set_camera', mode: 'invalid' })).toBeNull();
    expect(normalizeControlAction({ kind: 'stress_test', preset: 'heavy', count: 300 })).toEqual({
      kind: 'stress_test',
      preset: 'heavy',
      count: 300,
    });

    // New v9 control actions.
    expect(normalizeControlAction({ kind: 'set_base_pose', pose: 'walk' })).toEqual({
      kind: 'set_base_pose',
      pose: 'walk',
    });
    expect(normalizeControlAction({ kind: 'set_base_pose', pose: 'dance' })).toBeNull();

    expect(
      normalizeControlAction({
        kind: 'preview_action',
        action: 'stifle',
        scope: 'single',
        durationSec: 2.5,
      }),
    ).toEqual({
      kind: 'preview_action',
      action: 'stifle',
      scope: 'single',
      durationSec: 2.5,
    });
    expect(normalizeControlAction({ kind: 'preview_action', action: 'stumble', scope: 'team' })).toEqual({
      kind: 'preview_action',
      action: 'stumble',
      scope: 'team',
    });
    expect(normalizeControlAction({ kind: 'preview_action', action: 'invalid_clip' })).toBeNull();
    expect(normalizeControlAction({ kind: 'preview_action', action: 'laugh', scope: 'solo' })).toBeNull();
    expect(normalizeControlAction({ kind: 'preview_action', action: 'laugh', durationSec: -1 })).toBeNull();

    expect(normalizeControlAction({ kind: 'set_bgm_volume', volume: 1.5 })).toEqual({
      kind: 'set_bgm_volume',
      volume: 1,
    });
    expect(normalizeControlAction({ kind: 'set_bgm_volume', volume: -0.2 })).toEqual({
      kind: 'set_bgm_volume',
      volume: 0,
    });
    expect(normalizeControlAction({ kind: 'set_bgm_volume', volume: Number.NaN })).toBeNull();
    expect(normalizeControlAction({ kind: 'set_bgm_volume', volume: '0.5' })).toBeNull();

    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'action',
        key: 'palm_fist',
        url: 'https://example.com/palm.mp3',
      }),
    ).toEqual({
      kind: 'set_bgm_url',
      scope: 'action',
      key: 'palm_fist',
      url: 'https://example.com/palm.mp3',
    });
    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'gift',
        key: 'rose',
        url: '/audio/flower.ogg',
      }),
    ).toEqual({
      kind: 'set_bgm_url',
      scope: 'gift',
      key: 'flower',
      url: '/audio/flower.ogg',
    });
    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'default',
        key: 'default',
        url: '   ',
      }),
    ).toEqual({
      kind: 'set_bgm_url',
      scope: 'default',
      key: 'default',
      url: null,
    });
    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'action',
        key: 'laugh',
        url: 'javascript:alert(1)',
      }),
    ).toBeNull();
    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'action',
        key: 'laugh',
        url: '//evil.example/a.mp3',
      }),
    ).toBeNull();
    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'gift',
        key: 'unknown_gift',
        url: '/audio/x.mp3',
      }),
    ).toBeNull();
    expect(
      normalizeControlAction({
        kind: 'set_bgm_url',
        scope: 'action',
        key: 'not_a_clip',
        url: '/audio/x.mp3',
      }),
    ).toBeNull();

    const env = normalizeControlEnvelope(
      createControlEnvelope({ kind: 'set_hat', enabled: false }, 12345),
    );
    expect(env?.channel).toBe('naiwa-control');
    expect(env?.payload).toEqual({ kind: 'set_hat', enabled: false });
    expect(normalizeControlEnvelope({ channel: 'other', payload: { kind: 'reset_round' } })).toBeNull();
  });
});

describe('douyinOpenWebhook', () => {
  it('verifies HMAC signatures strictly when DOUYIN_SIGN_VERIFY=true', () => {
    const secret = 'test_webhook_secret_key';
    const nowMs = 1_760_000_000_000;
    const timestamp = String(Math.floor(nowMs / 1000));
    const nonce = 'nonce_abc_123';
    const rawBody = JSON.stringify([
      {
        msg_id: 'm1',
        sec_openid: 'open_1',
        nickname: '雨夜跑者',
        gift_name: '玫瑰',
        gift_num: 1,
        timestamp,
      },
    ]);

    const badRes = handleDouyinWebhook({
      headers: {
        'x-msg-type': 'live_gift',
        'x-timestamp': timestamp,
        'x-nonce-str': nonce,
        'x-signature': '0'.repeat(64),
      },
      rawBody,
      clientIp: '127.0.0.1',
      env: { DOUYIN_SIGN_VERIFY: 'true', DOUYIN_WEBHOOK_SECRET: secret },
      rateLimiter: createRateLimiter(),
      nowMs,
    });
    expect(badRes.status).toBe(401);
    expect(badRes.body.ok).toBe(false);

    const missingSecretRes = handleDouyinWebhook({
      headers: { 'x-msg-type': 'live_gift' },
      rawBody,
      clientIp: '127.0.0.1',
      env: { DOUYIN_SIGN_VERIFY: 'true', DOUYIN_WEBHOOK_SECRET: '' },
      rateLimiter: createRateLimiter(),
      nowMs,
    });
    expect(missingSecretRes.status).toBe(500);

    const validSig = computeWebhookSignature(secret, timestamp, nonce, rawBody);
    const okRes = handleDouyinWebhook({
      headers: {
        'x-msg-type': 'live_gift',
        'x-timestamp': timestamp,
        'x-nonce-str': nonce,
        'x-signature': validSig,
      },
      rawBody,
      clientIp: '127.0.0.1',
      env: { DOUYIN_SIGN_VERIFY: 'true', DOUYIN_WEBHOOK_SECRET: secret },
      rateLimiter: createRateLimiter(),
      nowMs,
    });
    expect(okRes.status).toBe(200);
    expect(okRes.events).toHaveLength(1);
    expect(okRes.events[0].giftKey).toBe('flower');
  });

  it('logs a dev warning when DOUYIN_SIGN_VERIFY=false', () => {
    const warn = vi.fn();
    const res = handleDouyinWebhook({
      headers: { 'x-msg-type': 'live_comment' },
      rawBody: JSON.stringify([{ sec_openid: 'u1', nickname: '测试', content: '666' }]),
      clientIp: '127.0.0.1',
      env: { DOUYIN_SIGN_VERIFY: 'false' },
      rateLimiter: createRateLimiter(),
      logger: { warn },
    });
    expect(res.status).toBe(200);
    expect(res.events).toHaveLength(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('enforces per-IP token-bucket rate limits', () => {
    let clockMs = 1_000;
    const limiter = createRateLimiter({
      capacity: 2,
      refillPerSec: 1,
      now: () => clockMs,
    });

    expect(limiter.allow('10.0.0.1')).toBe(true);
    expect(limiter.allow('10.0.0.1')).toBe(true);
    expect(limiter.allow('10.0.0.1')).toBe(false);

    // Different IP has its own bucket.
    expect(limiter.allow('10.0.0.2')).toBe(true);

    // One token refills after 1 second.
    clockMs += 1_000;
    expect(limiter.allow('10.0.0.1')).toBe(true);
    expect(limiter.allow('10.0.0.1')).toBe(false);

    const limitedRes = handleDouyinWebhook({
      headers: { 'x-msg-type': 'live_like' },
      rawBody: JSON.stringify([{ sec_openid: 'u1', like_num: 1 }]),
      clientIp: '10.0.0.1',
      env: { DOUYIN_SIGN_VERIFY: 'false' },
      rateLimiter: limiter,
      logger: { warn: vi.fn() },
    });
    expect(limitedRes.status).toBe(429);
  });
});

describe('MockEventAdapter', () => {
  it('emits injected events and tracks connection state transitions', () => {
    const adapter = new MockEventAdapter();
    const events: LiveEvent[] = [];
    const states: string[] = [];

    adapter.onEvent((ev) => events.push(ev));
    adapter.onConnectionChange((state) => states.push(state));

    adapter.start();
    adapter.injectEvent({
      id: 'inj_1',
      type: 'gift',
      userId: 'u_inj',
      nickname: '奶蛙粉',
      timestamp: Date.now(),
      giftKey: 'ticket',
      giftName: '人气票',
      giftCount: 1,
      source: 'mock',
    });
    adapter.stop();

    expect(states).toEqual(['connected', 'disconnected']);
    expect(events).toHaveLength(1);
    expect(events[0].giftKey).toBe('ticket');
  });

  it('generates 300 mixed events for the heavy stress test preset', async () => {
    const adapter = new MockEventAdapter();
    const events: LiveEvent[] = [];
    adapter.onEvent((ev) => events.push(ev));
    adapter.start();

    const emitted = await adapter.runStressTest('heavy', undefined, 0);
    expect(emitted).toBe(300);
    expect(events).toHaveLength(300);

    const giftKeys = new Set(events.filter((e) => e.type === 'gift').map((e) => e.giftKey));
    expect(giftKeys).toEqual(new Set(['heart', 'ticket', 'beer', 'lollipop', 'flower']));
    expect(events.some((e) => e.type === 'join')).toBe(true);
    expect(events.some((e) => e.type === 'comment' && e.content?.includes('666'))).toBe(true);

    const burstEvents: LiveEvent[] = [];
    const burstAdapter = new MockEventAdapter();
    burstAdapter.onEvent((ev) => burstEvents.push(ev));
    burstAdapter.start();
    const burstEmitted = await burstAdapter.runStressTest('burst_gifts', undefined, 0);
    expect(burstEmitted).toBe(120);
    expect(new Set(burstEvents.map((e) => e.giftKey))).toEqual(
      new Set(['heart', 'ticket', 'beer', 'lollipop', 'flower']),
    );
    burstAdapter.stop();

    adapter.stop();
  });

  it('cancels pending stress-test timers cleanly on stop()', async () => {
    vi.useFakeTimers();
    try {
      const adapter = new MockEventAdapter();
      const events: LiveEvent[] = [];
      adapter.onEvent((ev) => events.push(ev));
      adapter.start();

      const runPromise = adapter.runStressTest('heavy');
      await vi.advanceTimersByTimeAsync(150);
      const countBeforeStop = events.length;
      adapter.stop();
      const emitted = await runPromise;

      expect(countBeforeStop).toBeGreaterThan(0);
      expect(countBeforeStop).toBeLessThan(300);
      expect(emitted).toBe(countBeforeStop);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Gateway server and WsEventAdapter integration', () => {
  it('serves /api/health, broadcasts /api/event and /api/douyin/webhook over /ws', async () => {
    const gateway = createGatewayServer({
      env: { DOUYIN_SIGN_VERIFY: 'false' },
    });

    await new Promise<void>((resolve) => {
      gateway.server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = gateway.server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const wsUrl = `ws://127.0.0.1:${address.port}/ws`;

    const receivedEvents: LiveEvent[] = [];
    const receivedActions: ControlAction[] = [];

    const adapter = new WsEventAdapter({
      url: wsUrl,
      autoReconnect: false,
      WebSocketImpl: WebSocket as unknown as typeof globalThis.WebSocket,
    });

    const connected = new Promise<void>((resolve) => {
      adapter.onConnectionChange((state) => {
        if (state === 'connected') resolve();
      });
    });

    adapter.onEvent((ev) => receivedEvents.push(ev));
    adapter.onControlAction((act) => receivedActions.push(act));
    adapter.start();

    try {
      await connected;

      const healthRes = await fetch(`${baseUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      const health = (await healthRes.json()) as {
        ok: boolean;
        clients: number;
        mode: string;
      };
      expect(health.ok).toBe(true);
      expect(health.clients).toBe(1);
      expect(health.mode).toBe('local-gateway');

      const eventRes = await fetch(`${baseUrl}/api/event`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: 'http_1',
          type: 'gift',
          userId: 'u_http',
          nickname: '网关测试',
          giftName: '大啤酒',
          giftCount: 1,
        }),
      });
      expect(eventRes.status).toBe(200);

      const actionSent = adapter.sendControlAction({
        kind: 'set_weather',
        weather: 'drizzle',
      });
      expect(actionSent).toBe(true);

      const webhookRes = await fetch(`${baseUrl}/api/douyin/webhook`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-msg-type': 'live_comment',
        },
        body: JSON.stringify([
          { msg_id: 'wh_1', sec_openid: 'open_wh', nickname: 'Webhook用户', content: '666' },
        ]),
      });
      expect(webhookRes.status).toBe(200);

      await vi.waitFor(() => {
        expect(receivedEvents).toHaveLength(2);
        expect(receivedActions).toHaveLength(1);
      });

      expect(receivedEvents[0].giftKey).toBe('beer');
      expect(receivedEvents[1].source).toBe('douyin_open');
      expect(receivedActions[0]).toEqual({ kind: 'set_weather', weather: 'drizzle' });
    } finally {
      adapter.stop();
      await gateway.close();
    }
  });
});
