import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import type { ControlEnvelope } from '../src/contracts/index.js';
import {
  createControlEnvelope,
  normalizeControlAction,
  normalizeControlEnvelope,
  normalizeLiveEvent,
} from '../src/adapters/normalize.js';
import {
  createRateLimiter,
  handleDouyinWebhook,
  type RateLimiter,
} from './douyinOpenWebhook.js';

const DEFAULT_PORT = 8787;
const HEARTBEAT_INTERVAL_MS = 25_000;
const MAX_EVENT_BODY_BYTES = 1 * 1024 * 1024;
const MAX_WEBHOOK_BODY_BYTES = 2 * 1024 * 1024;

export interface GatewayServerOptions {
  port?: number;
  host?: string;
  env?: NodeJS.ProcessEnv;
  rateLimiter?: RateLimiter;
  heartbeatIntervalMs?: number;
}

export interface GatewayServerHandle {
  server: Server;
  wss: WebSocketServer;
  broadcast(envelope: ControlEnvelope): number;
  close(): Promise<void>;
}

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, X-Nonce-Str, X-Timestamp, X-Signature, X-Msg-Type, X-Roomid',
  );
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  setCorsHeaders(res);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;

    req.on('data', (chunk: Buffer) => {
      if (aborted) {
        return;
      }
      total += chunk.byteLength;
      if (total > maxBytes) {
        aborted = true;
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (!aborted) {
        resolve(Buffer.concat(chunks).toString('utf8'));
      }
    });

    req.on('error', (err) => {
      if (!aborted) {
        reject(err);
      }
    });
  });
}

function parseInboundEnvelope(raw: unknown): ControlEnvelope | null {
  const envelope = normalizeControlEnvelope(raw, 'ws');
  if (envelope) {
    return envelope;
  }
  const action = normalizeControlAction(raw, 'ws');
  if (action) {
    return createControlEnvelope(action);
  }
  const event = normalizeLiveEvent(raw, 'ws');
  if (event) {
    return createControlEnvelope({ kind: 'live_event', event });
  }
  return null;
}

/**
 * Creates the local HTTP + WebSocket gateway server:
 * - `GET /api/health`
 * - `POST /api/event`
 * - `POST /api/douyin/webhook`
 * - `WS /ws` (broadcasts `ControlEnvelope` to all connected peers with 25s ping/pong)
 */
export function createGatewayServer(
  options: GatewayServerOptions = {},
): GatewayServerHandle {
  const startedAt = Date.now();
  const env = options.env ?? process.env;
  const rateLimiter = options.rateLimiter ?? createRateLimiter();
  const heartbeatIntervalMs = options.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS;

  const wss = new WebSocketServer({ noServer: true });
  const aliveMap = new WeakMap<WebSocket, boolean>();

  function broadcast(envelope: ControlEnvelope): number {
    const serialized = JSON.stringify(envelope);
    let sent = 0;
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
        sent += 1;
      }
    }
    return sent;
  }

  wss.on('connection', (ws: WebSocket) => {
    aliveMap.set(ws, true);

    ws.on('pong', () => {
      aliveMap.set(ws, true);
    });

    ws.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      let parsed: unknown;
      try {
        parsed = JSON.parse(text) as unknown;
      } catch {
        return;
      }
      const envelope = parseInboundEnvelope(parsed);
      if (envelope) {
        broadcast(envelope);
      }
    });

    ws.on('error', () => {
      // Prevent unhandled socket error events from crashing the gateway.
    });
  });

  const heartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveMap.get(client) === false) {
        client.terminate();
        continue;
      }
      aliveMap.set(client, false);
      if (client.readyState === WebSocket.OPEN) {
        client.ping();
      }
    }
  }, heartbeatIntervalMs);
  heartbeatTimer.unref?.();

  const server = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const rawUrl = req.url ?? '/';
    const url = new URL(rawUrl, 'http://127.0.0.1');
    const pathname = url.pathname;

    if (method === 'OPTIONS') {
      setCorsHeaders(res);
      res.writeHead(204);
      res.end();
      return;
    }

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, {
        ok: true,
        clients: wss.clients.size,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
        mode: 'local-gateway',
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/event') {
      let rawBody: string;
      try {
        rawBody = await readRawBody(req, MAX_EVENT_BODY_BYTES);
      } catch (err) {
        const isTooLarge = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE';
        sendJson(res, isTooLarge ? 413 : 400, {
          ok: false,
          error: isTooLarge ? 'Payload too large' : 'Failed to read request body',
        });
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(rawBody) as unknown;
      } catch {
        sendJson(res, 400, { ok: false, error: 'Invalid JSON payload' });
        return;
      }

      const envelope = parseInboundEnvelope(parsed);
      if (!envelope) {
        sendJson(res, 400, {
          ok: false,
          error: 'Expected a valid LiveEvent, ControlAction, or ControlEnvelope',
        });
        return;
      }

      const broadcasted = broadcast(envelope);
      sendJson(res, 200, {
        ok: true,
        broadcasted,
        action: envelope.payload.kind,
      });
      return;
    }

    if (method === 'POST' && pathname === '/api/douyin/webhook') {
      let rawBody: string;
      try {
        rawBody = await readRawBody(req, MAX_WEBHOOK_BODY_BYTES);
      } catch (err) {
        const isTooLarge = err instanceof Error && err.message === 'PAYLOAD_TOO_LARGE';
        sendJson(res, isTooLarge ? 413 : 400, {
          ok: false,
          error: isTooLarge ? 'Payload too large' : 'Failed to read request body',
        });
        return;
      }

      const result = handleDouyinWebhook({
        headers: req.headers,
        rawBody,
        clientIp: req.socket.remoteAddress ?? 'unknown',
        env,
        rateLimiter,
      });

      if (result.status !== 200) {
        sendJson(res, result.status, result.body);
        return;
      }

      let broadcasted = 0;
      for (const event of result.events) {
        broadcasted += broadcast(
          createControlEnvelope({ kind: 'live_event', event }),
        );
      }

      sendJson(res, 200, {
        ...result.body,
        broadcasted,
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  async function close(): Promise<void> {
    clearInterval(heartbeatTimer);
    for (const client of wss.clients) {
      client.terminate();
    }
    await new Promise<void>((resolve) => {
      wss.close(() => resolve());
    });
    if (server.listening) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    }
  }

  return { server, wss, broadcast, close };
}

function startCliServer(): void {
  const rawPort = Number(process.env.PORT ?? DEFAULT_PORT);
  const port = Number.isFinite(rawPort) && rawPort > 0 ? rawPort : DEFAULT_PORT;
  const host = process.env.HOST ?? '127.0.0.1';
  const gateway = createGatewayServer({ port, host });

  gateway.server.listen(port, host, () => {
    console.log(`[gateway] listening on http://${host}:${port} (ws://${host}:${port}/ws)`);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    console.log(`[gateway] received ${signal}, shutting down...`);
    void gateway
      .close()
      .then(() => process.exit(0))
      .catch((err) => {
        console.error('[gateway] error during shutdown:', err);
        process.exit(1);
      });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

const isDirectEntry =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectEntry) {
  startCliServer();
}
