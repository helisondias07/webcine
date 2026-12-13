import {
  CLOSE_CODE,
  CLOSE_REASON,
  decodeMessage,
  encodeMessage,
  type DeniedPayload,
} from "../../../shared/protocol";

/**
 * Minimal room transport for the edge build.
 *
 * The room used to be a Socket.IO namespace (`io(serverPath + roomId)`). The
 * new path is one JSON WebSocket per client at `/room/<roomId>`, owned by the
 * room Durable Object (see `shared/protocol.ts`). This adapter keeps the small
 * Socket.IO surface the components already use (`on`, `off`, `emit`,
 * `connected`, `active`, `disconnect`, `connect`), so no component had to be
 * rewritten around a second event system.
 *
 * There is no ack callback on this path: `CMD:localCopy` answers through
 * `REC:localCopyResult` with the per-attempt `req`, as the G1 contract says.
 */

type Listener = (...args: any[]) => void;
type WebSocketFactory = (url: string) => WebSocket;

export interface RoomSocketOptions {
  clientId: string;
  sessionId: string;
  password?: string;
  /** Test seam; production always uses the browser WebSocket. */
  createWebSocket?: WebSocketFactory;
}

const MAX_QUEUED_FRAMES = 200;
const RECONNECT_BASE_MS = 500;
const RECONNECT_MAX_MS = 5000;

/** Close codes where retrying would repeat the same refusal. */
const REFUSAL_CLOSE_CODES = new Set<number>([
  CLOSE_CODE.sessionInvalid,
  CLOSE_CODE.passwordRequired,
  CLOSE_CODE.roomNotFound,
  CLOSE_CODE.roomFull,
  CLOSE_CODE.roomLocked,
]);

/** The room accepted the socket and then ended it on purpose. */
const POST_ACCEPT_CLOSE_CODES = new Set<number>([
  CLOSE_CODE.replaced,
  CLOSE_CODE.kicked,
]);

export class RoomSocket {
  connected = false;
  /** Socket.IO's `active`: false only after a refusal that must not retry. */
  active = true;

  private readonly base: string;
  private readonly roomId: string;
  private readonly options: RoomSocketOptions;
  private readonly createWebSocket: WebSocketFactory;
  private ws: WebSocket | null = null;
  private listeners = new Map<string, Set<Listener>>();
  private queue: string[] = [];
  private manualClose = false;
  private refused = false;
  private everConnected = false;
  private attempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(base: string, roomId: string, options: RoomSocketOptions) {
    this.base = base;
    this.roomId = roomId;
    this.options = options;
    this.createWebSocket =
      options.createWebSocket ?? ((url: string) => new WebSocket(url));
    // `io()` connects on its own; keep that behaviour without opening before
    // the caller has bound its handlers.
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.open();
    }, 0);
  }

  on(event: string, listener: Listener): this {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
    return this;
  }

  off(event: string, listener?: Listener): this {
    if (!listener) {
      this.listeners.delete(event);
      return this;
    }
    this.listeners.get(event)?.delete(listener);
    return this;
  }

  removeAllListeners(event?: string): this {
    if (event === undefined) {
      this.listeners.clear();
    } else {
      this.listeners.delete(event);
    }
    return this;
  }

  emit(event: string, data?: unknown): this {
    const frame = encodeMessage(event, data);
    if (this.ws && this.ws.readyState === 1 && this.connected) {
      try {
        this.ws.send(frame);
      } catch {
        this.queueFrame(frame);
      }
    } else if (!this.manualClose) {
      this.queueFrame(frame);
    }
    return this;
  }

  connect(): this {
    this.manualClose = false;
    this.refused = false;
    this.active = true;
    this.everConnected = false;
    this.attempts = 0;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    if (!this.ws) {
      this.open();
    }
    return this;
  }

  disconnect(): this {
    this.manualClose = true;
    this.refused = false;
    this.active = false;
    this.connected = false;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = undefined;
    this.queue = [];
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close(4000, "client disconnect");
      } catch {
        // Already closed; the disconnect event goes out below either way.
      }
      this.emitLocal("disconnect", "io client disconnect");
    } else {
      this.emitLocal("disconnect", "io client disconnect");
    }
    return this;
  }

  private open(): void {
    if (this.manualClose || !this.active || this.ws) {
      return;
    }
    const url = this.url();
    let ws: WebSocket;
    try {
      ws = this.createWebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) {
        return;
      }
      this.connected = true;
      this.active = true;
      this.attempts = 0;
      this.everConnected = true;
      this.emitLocal("connect");
      this.flush();
    };
    ws.onmessage = (message: MessageEvent) => {
      if (this.ws !== ws) {
        return;
      }
      const raw =
        typeof message.data === "string" ? message.data : undefined;
      if (raw === undefined) {
        return;
      }
      const frame = decodeMessage(raw);
      if (!frame) {
        return;
      }
      if (frame.t === "denied") {
        this.handleDenied(frame.d);
        return;
      }
      this.emitLocal(frame.t, frame.d);
    };
    ws.onerror = () => {
      // A close event follows; reconnection is handled there.
    };
    ws.onclose = (event: CloseEvent) => this.handleClose(ws, event);
  }

  private handleClose(ws: WebSocket, event: CloseEvent): void {
    if (this.ws !== ws) {
      return;
    }
    this.ws = null;
    this.connected = false;
    if (this.refused) {
      // The `denied` frame already told the app why. The close code is only a
      // best-effort duplicate; do not show a second message or reconnect.
      this.refused = false;
      return;
    }
    if (this.manualClose) {
      return;
    }
    const code = Number(event.code) || 1006;
    const reason =
      CLOSE_REASON[code] ||
      String(event.reason || "").trim() ||
      "Não foi possível conectar à sala. Verifique sua conexão.";

    if (REFUSAL_CLOSE_CODES.has(code)) {
      // One refusal, no reconnect loop. The app shows the message and, for a
      // password, opens the password modal. A refused socket emits no
      // `disconnect` (Socket.IO does the same), so the specific message is not
      // overwritten by the generic "connection ended" text.
      this.active = false;
      this.emitLocal("connect_error", new Error(reason));
      return;
    }

    if (POST_ACCEPT_CLOSE_CODES.has(code)) {
      // `SESSION:replaced` or `kicked` already arrived as a frame; the app
      // reacts to that and only needs the disconnect notification.
      this.active = false;
      this.emitLocal("disconnect", "io server disconnect");
      return;
    }

    this.emitLocal("disconnect", "transport close");
    if (!this.everConnected) {
      // Same shape Socket.IO gives a failed first attempt: the screen can show
      // the reason instead of an endless "starting" state.
      this.emitLocal("connect_error", new Error(reason));
    }
    this.scheduleReconnect();
  }

  private handleDenied(data: unknown): void {
    const payload = (data ?? {}) as Partial<DeniedPayload>;
    const code = Number(payload.code);
    if (!Number.isFinite(code)) {
      return;
    }
    const reason =
      CLOSE_REASON[code] ||
      String(payload.reason ?? "").trim() ||
      "Não foi possível conectar à sala. Verifique sua conexão.";
    this.refused = true;
    this.active = false;
    this.connected = false;
    this.emitLocal("connect_error", new Error(reason));
  }

  private scheduleReconnect(): void {
    if (this.manualClose || !this.active || this.reconnectTimer) {
      return;
    }
    this.attempts += 1;
    const delay = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_BASE_MS * 2 ** Math.min(this.attempts - 1, 4),
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      this.open();
    }, delay);
  }

  private queueFrame(frame: string): void {
    if (this.queue.length >= MAX_QUEUED_FRAMES) {
      this.queue.shift();
    }
    this.queue.push(frame);
  }

  private flush(): void {
    const pending = this.queue;
    this.queue = [];
    for (const frame of pending) {
      try {
        this.ws?.send(frame);
      } catch {
        this.queueFrame(frame);
      }
    }
  }

  private emitLocal(event: string, ...args: unknown[]): void {
    const set = this.listeners.get(event);
    if (!set) {
      return;
    }
    for (const listener of Array.from(set)) {
      try {
        listener(...args);
      } catch {
        // A listener error must not stop the transport or the other listeners.
      }
    }
  }

  private url(): string {
    const base = new URL(this.base);
    const room = this.roomId.replace(/^\/+/, "");
    const url = new URL(
      `/room/${encodeURIComponent(room)}`,
      `${base.protocol}//${base.host}`,
    );
    url.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("clientId", this.options.clientId);
    url.searchParams.set("sessionId", this.options.sessionId);
    if (this.options.password) {
      url.searchParams.set("password", this.options.password);
    }
    return url.toString();
  }
}
