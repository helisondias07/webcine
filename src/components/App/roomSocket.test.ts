import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RoomSocket } from "./roomSocket";

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  readyState = 0;
  sent: string[] = [];
  closed: { code?: number; reason?: string } | null = null;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(frame: string) {
    this.sent.push(frame);
  }

  close(code?: number, reason?: string) {
    this.readyState = 3;
    this.closed = { code, reason };
    this.onclose?.({ code: code ?? 1000, reason: reason ?? "" } as CloseEvent);
  }

  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  message(t: string, d?: unknown) {
    const raw = JSON.stringify(d === undefined ? { t } : { t, d });
    this.onmessage?.({ data: raw } as MessageEvent);
  }

  serverClose(code: number, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

function makeSocket(password?: string) {
  const socket = new RoomSocket("http://127.0.0.1:8787", "/cinema-ana", {
    clientId: "11111111-1111-4111-8111-111111111111",
    sessionId: "22222222-2222-4222-8222-222222222222",
    password,
    createWebSocket: (url) => new FakeWebSocket(url) as unknown as WebSocket,
  });
  return { socket, ws: () => FakeWebSocket.instances.at(-1)! };
}

describe("RoomSocket", () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens one JSON WebSocket on the room route", () => {
    const { ws } = makeSocket("segredo");
    vi.advanceTimersByTime(0);
    expect(FakeWebSocket.instances).toHaveLength(1);
    const url = new URL(ws().url);
    expect(url.pathname).toBe("/room/cinema-ana");
    expect(url.searchParams.get("clientId")).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
    expect(url.searchParams.get("sessionId")).toBe(
      "22222222-2222-4222-8222-222222222222",
    );
    expect(url.searchParams.get("password")).toBe("segredo");
    expect(url.protocol).toBe("ws:");
  });

  it("emits connect once and sends contract frames", () => {
    const { socket, ws } = makeSocket();
    const connected = vi.fn();
    socket.on("connect", connected);
    vi.advanceTimersByTime(0);
    ws().open();
    expect(connected).toHaveBeenCalledTimes(1);
    expect(socket.connected).toBe(true);
    socket.emit("CMD:name", "Ana");
    expect(ws().sent).toEqual(['{"t":"CMD:name","d":"Ana"}']);
  });

  it("delivers the body of each received frame", () => {
    const { socket, ws } = makeSocket();
    const host = vi.fn();
    socket.on("REC:host", host);
    vi.advanceTimersByTime(0);
    ws().open();
    ws().message("REC:host", { video: "https://x/v.mp4", paused: false });
    expect(host).toHaveBeenCalledWith({
      video: "https://x/v.mp4",
      paused: false,
    });
  });

  it("queues frames sent before the socket opens", () => {
    const { socket, ws } = makeSocket();
    vi.advanceTimersByTime(0);
    socket.emit("CMD:localCopy", { token: null });
    expect(ws().sent).toEqual([]);
    ws().open();
    expect(ws().sent).toEqual(['{"t":"CMD:localCopy","d":{"token":null}}']);
  });

  it("does not reconnect after a refused session", () => {
    const { socket, ws } = makeSocket();
    const errors: Error[] = [];
    const disconnected = vi.fn();
    socket.on("connect_error", (error: Error) => errors.push(error));
    socket.on("disconnect", disconnected);
    vi.advanceTimersByTime(0);
    ws().open();
    ws().serverClose(4401, "sessao");
    expect(socket.active).toBe(false);
    expect(errors.map((error) => error.message)).toEqual([
      "Sessão inválida. Atualize a página e tente novamente.",
    ]);
    expect(disconnected).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("reconnects after a network drop with the same identity", () => {
    const { socket, ws } = makeSocket();
    const disconnected = vi.fn();
    socket.on("disconnect", disconnected);
    vi.advanceTimersByTime(0);
    ws().open();
    ws().serverClose(1006);
    expect(disconnected).toHaveBeenCalledWith("transport close");
    vi.advanceTimersByTime(500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const first = new URL(FakeWebSocket.instances[0].url);
    const second = new URL(FakeWebSocket.instances[1].url);
    expect(second.searchParams.get("clientId")).toBe(
      first.searchParams.get("clientId"),
    );
    expect(second.searchParams.get("sessionId")).toBe(
      first.searchParams.get("sessionId"),
    );
  });

  it("uses the denied frame instead of the close code", () => {
    const { socket, ws } = makeSocket();
    const errors: Error[] = [];
    const disconnected = vi.fn();
    socket.on("connect_error", (error: Error) => errors.push(error));
    socket.on("disconnect", disconnected);
    vi.advanceTimersByTime(0);
    ws().open();
    ws().message("denied", { code: 4401, reason: "sessao" });
    expect(socket.active).toBe(false);
    expect(socket.connected).toBe(false);
    expect(errors.map((error) => error.message)).toEqual([
      "Sessão inválida. Atualize a página e tente novamente.",
    ]);
    ws().serverClose(4401, "sessao");
    expect(disconnected).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("notifies disconnect when the room replaces the session", () => {
    const { socket, ws } = makeSocket();
    const disconnected = vi.fn();
    socket.on("disconnect", disconnected);
    vi.advanceTimersByTime(0);
    ws().open();
    ws().serverClose(4001, "replaced");
    expect(socket.active).toBe(false);
    expect(disconnected).toHaveBeenCalledWith("io server disconnect");
    vi.advanceTimersByTime(30_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it("closes with the explicit-leave code and drops queued frames", () => {
    const { socket, ws } = makeSocket();
    vi.advanceTimersByTime(0);
    ws().open();
    socket.disconnect();
    expect(ws().closed?.code).toBe(4000);
    expect(socket.active).toBe(false);
    socket.emit("CMD:play");
    expect(ws().sent).toHaveLength(0);
  });
});
