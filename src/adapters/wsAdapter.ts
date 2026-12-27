import type {
  ConnectionState,
  ConnectionStateHandler,
  ControlAction,
  ILiveEventAdapter,
  LiveEvent,
  LiveEventHandler,
} from '../contracts/index.js';
import type { ControlActionHandler } from './mockAdapter.js';
import {
  createControlEnvelope,
  normalizeControlEnvelope,
  normalizeLiveEvent,
} from './normalize.js';

export interface WsAdapterOptions {
  /** Override WebSocket endpoint (defaults to `/ws` matching current page protocol). */
  url?: string;
  /** Initial reconnect delay in milliseconds (default: 500ms). */
  reconnectBaseMs?: number;
  /** Maximum reconnect backoff delay in milliseconds (default: 10s). */
  reconnectMaxMs?: number;
  /** Automatically reconnect after unexpected disconnect (default: true). */
  autoReconnect?: boolean;
  /** Optional WebSocket constructor injection for testing. */
  WebSocketImpl?: typeof WebSocket;
}

const DEFAULT_RECONNECT_BASE_MS = 500;
const DEFAULT_RECONNECT_MAX_MS = 10_000;
const WS_READY_STATE_OPEN = 1;

export function resolveDefaultWsUrl(): string {
  if (typeof location !== 'undefined' && location.host) {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws`;
  }
  return 'ws://127.0.0.1:8787/ws';
}

/**
 * WebSocket live-event adapter connecting to the local Node gateway (`/ws`).
 * Automatically reconnects with exponential backoff (500ms -> 10s).
 */
export class WsEventAdapter implements ILiveEventAdapter {
  readonly source = 'ws' as const;

  private _connectionState: ConnectionState = 'disconnected';
  private readonly url: string;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly autoReconnect: boolean;
  private readonly WebSocketImpl: typeof WebSocket | undefined;

  private socket: WebSocket | null = null;
  private stopped = true;
  private reconnectAttempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly eventHandlers = new Set<LiveEventHandler>();
  private readonly controlHandlers = new Set<ControlActionHandler>();
  private readonly stateHandlers = new Set<ConnectionStateHandler>();

  constructor(options: WsAdapterOptions = {}) {
    this.url = options.url ?? resolveDefaultWsUrl();
    this.reconnectBaseMs = options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS;
    this.reconnectMaxMs = options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS;
    this.autoReconnect = options.autoReconnect ?? true;
    this.WebSocketImpl =
      options.WebSocketImpl ??
      (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
  }

  get connectionState(): ConnectionState {
    return this._connectionState;
  }

  start(): void {
    if (!this.stopped && this.socket) {
      return;
    }
    this.stopped = false;
    this.clearReconnectTimer();
    this.openSocket(false);
  }

  stop(): void {
    this.stopped = true;
    this.reconnectAttempt = 0;
    this.clearReconnectTimer();

    if (this.socket) {
      const ws = this.socket;
      this.socket = null;
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        ws.close();
      } catch {
        // Ignore close errors on already-terminated sockets.
      }
    }

    this.setConnectionState('disconnected');
  }

  onEvent(handler: LiveEventHandler): () => void {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  }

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

  /**
   * Sends a `ControlAction` wrapped as a `ControlEnvelope` to the Node gateway.
   * Returns `true` when queued on an open WebSocket connection.
   */
  sendControlAction(action: ControlAction): boolean {
    if (!this.socket || this.socket.readyState !== WS_READY_STATE_OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(createControlEnvelope(action)));
    return true;
  }

  private openSocket(isRetry: boolean): void {
    if (this.stopped) {
      return;
    }
    if (!this.WebSocketImpl) {
      this.setConnectionState('error');
      return;
    }

    this.setConnectionState(isRetry ? 'reconnecting' : 'connecting');

    let ws: WebSocket;
    try {
      ws = new this.WebSocketImpl(this.url);
    } catch {
      this.setConnectionState('error');
      this.scheduleReconnect();
      return;
    }

    this.socket = ws;

    ws.onopen = () => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      this.reconnectAttempt = 0;
      this.setConnectionState('connected');
    };

    ws.onmessage = (ev: MessageEvent) => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      this.handleMessageData(ev.data);
    };

    ws.onerror = () => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      // `close` normally follows `error` and schedules reconnect.
      this.setConnectionState('error');
    };

    ws.onclose = () => {
      if (this.socket !== ws) {
        return;
      }
      this.socket = null;
      if (this.stopped) {
        this.setConnectionState('disconnected');
        return;
      }
      if (this.autoReconnect) {
        this.scheduleReconnect();
      } else {
        this.setConnectionState('disconnected');
      }
    };
  }

  private handleMessageData(rawData: unknown): void {
    if (typeof rawData !== 'string') {
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawData) as unknown;
    } catch {
      return;
    }

    const envelope = normalizeControlEnvelope(parsed, 'ws');
    if (envelope) {
      if (envelope.payload.kind === 'live_event') {
        this.emitEvent(envelope.payload.event);
      } else {
        for (const handler of this.controlHandlers) {
          handler(envelope.payload);
        }
      }
      return;
    }

    const event = normalizeLiveEvent(parsed, 'ws');
    if (event) {
      this.emitEvent(event);
    }
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer !== null) {
      return;
    }
    const delayMs = Math.min(
      this.reconnectBaseMs * Math.pow(2, this.reconnectAttempt),
      this.reconnectMaxMs,
    );
    this.reconnectAttempt += 1;
    this.setConnectionState('reconnecting');

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket(true);
    }, delayMs);
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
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
}
