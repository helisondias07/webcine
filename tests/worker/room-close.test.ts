import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { decodeMessage } from "../../shared/protocol.ts";
import { RoomDO } from "../../worker/room-do.ts";

// Adendo 16h55: a guest-initiated normal close (1000) must get a real Close
// reply and the roster must drop the guest at once, without waiting for the
// runtime to evict the socket. The runtime keeps that socket in
// getWebSockets() while webSocketClose runs, so the fake state does the same.

type SqlValue = string | number | null;

function sqlOver(db: DatabaseSync) {
  return {
    exec(query: string, ...bindings: SqlValue[]) {
      const rows = db.prepare(query).all(...bindings);
      return { toArray: () => rows };
    },
  };
}

type FakeSocket = ReturnType<typeof socketOf>;

function socketOf(
  clientId: string | null,
  epoch: number,
  status: string,
) {
  const frames: Array<{ t?: string; d?: unknown }> = [];
  const attachment: Record<string, unknown> = {
    ...(clientId ? { clientId } : {}),
    epoch,
    status,
  };
  const state: { closed?: { code?: number; reason?: string } } = {};
  const ws = {
    deserializeAttachment: () => ({ ...attachment }),
    serializeAttachment: (next: Record<string, unknown>) => {
      Object.assign(attachment, next);
    },
    send: (raw: string) => {
      frames.push(decodeMessage(raw) as { t?: string; d?: unknown });
    },
    close: (code?: number, reason?: string) => {
      state.closed = { code, reason };
    },
    accept: () => {},
  } as unknown as WebSocket;
  return { ws, frames, state, attachment };
}

function stateOver(db: DatabaseSync, sockets: FakeSocket[]): DurableObjectState {
  return {
    storage: {
      sql: sqlOver(db),
      setAlarm: async () => {},
      deleteAlarm: async () => {},
      getAlarm: async () => null,
    },
    acceptWebSocket: () => {},
    getWebSockets: () => sockets.map((socket) => socket.ws),
    blockConcurrencyWhile: async (fn: () => Promise<void>) => fn(),
  } as unknown as DurableObjectState;
}

function roomOver(db: DatabaseSync, sockets: FakeSocket[]): RoomDO {
  return new RoomDO(stateOver(db, sockets), {} as never);
}

function openRoom(db: DatabaseSync, video = ""): void {
  db.prepare(
    `INSERT INTO room_meta (id, room_id, video, created_at, updated_at)
     VALUES (1, 'sala-saida', ?, 1, 1)`,
  ).run(video);
  db.prepare(
    "INSERT INTO sessions (client_id, session_hash, epoch, joined_at) VALUES ('host', 'h1', 1, 1)",
  ).run();
  db.prepare(
    "INSERT INTO sessions (client_id, session_hash, epoch, joined_at) VALUES ('guest', 'g1', 2, 1)",
  ).run();
  db.prepare(
    "INSERT INTO profiles (client_id, name, updated_at) VALUES ('host', 'Anfitriao', 1)",
  ).run();
  db.prepare(
    "INSERT INTO profiles (client_id, name, updated_at) VALUES ('guest', 'Convidado', 1)",
  ).run();
}

function lastRoster(frames: Array<{ t?: string; d?: unknown }>) {
  const rosters = frames.filter((frame) => frame.t === "roster");
  return rosters.length ? (rosters[rosters.length - 1].d as Array<{ id: string }>) : null;
}

describe("guest-initiated close (1000)", () => {
  it("answers the Close and drops the guest from the roster at once", async () => {
    const db = new DatabaseSync(":memory:");
    const host = socketOf("host", 1, "live");
    const guest = socketOf("guest", 2, "live");
    // The runtime still lists the closing socket while the handler runs.
    const sockets = [host, guest];
    const room = roomOver(db, sockets);
    openRoom(db);
    db.prepare(
      "INSERT INTO chat (id, msg, timestamp) VALUES ('guest', 'oi', '2026-12-13T19:00:00.000Z')",
    ).run();

    const started = Date.now();
    await room.webSocketClose(guest.ws, 1000, "", true);
    const elapsed = Date.now() - started;

    // A real Close reply, not a silent 1006 ten seconds later.
    expect(guest.state.closed?.code).toBe(1000);
    // The roster the host receives no longer contains the guest.
    expect(lastRoster(host.frames)?.map((entry) => entry.id)).toEqual(["host"]);
    // The leave is bookkeeping only: history stays and no chat event is added.
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM chat WHERE id = 'guest'").get(),
    ).toEqual({ n: 1 });
    expect(host.frames.some((frame) => frame.t === "REC:chat")).toBe(false);
    // Session gone, host session and profile untouched.
    expect(
      db.prepare("SELECT client_id FROM sessions").all(),
    ).toEqual([{ client_id: "host" }]);
    expect(
      db.prepare("SELECT name FROM profiles WHERE client_id = 'host'").get(),
    ).toEqual({ name: "Anfitriao" });
    // The close path is synchronous work; no timer is allowed in it.
    expect(elapsed).toBeLessThan(6000);

    db.close();
  });

  it("keeps a normal close of the sharer inside the reconnect grace", async () => {
    const db = new DatabaseSync(":memory:");
    const host = socketOf("host", 1, "live");
    const guest = socketOf("guest", 2, "live");
    const room = roomOver(db, [host, guest]);
    openRoom(db, "screenshare://guest@Laptop");

    await room.webSocketClose(guest.ws, 1000, "", true);

    const meta = db
      .prepare("SELECT video FROM room_meta WHERE id = 1")
      .get() as { video: string };
    expect(meta.video).toBe("screenshare://guest@Laptop");
    expect(
      db.prepare("SELECT kind FROM alarms").all(),
    ).toEqual([{ kind: "share-grace" }]);

    db.close();
  });

  it("clears an ephemeral share on the explicit leave code", async () => {
    const db = new DatabaseSync(":memory:");
    const host = socketOf("host", 1, "live");
    const guest = socketOf("guest", 2, "live");
    const room = roomOver(db, [host, guest]);
    openRoom(db, "screenshare://guest@Laptop");

    await room.webSocketClose(guest.ws, 4000, "client disconnect", true);

    const meta = db
      .prepare("SELECT video, paused FROM room_meta WHERE id = 1")
      .get() as { video: string; paused: number };
    expect(meta.video).toBe("");
    expect(meta.paused).toBe(1);
    expect(db.prepare("SELECT kind FROM alarms").all()).toEqual([]);

    db.close();
  });
});

describe("early returns in onDisconnect", () => {
  it("answers a replaced socket without a spurious leave", async () => {
    const db = new DatabaseSync(":memory:");
    const host = socketOf("host", 1, "live");
    // The attachment is retired; a newer socket already owns this client id.
    const retired = socketOf("guest", 1, "replaced");
    const room = roomOver(db, [host, retired]);
    db.prepare(
      "INSERT INTO room_meta (id, room_id, created_at, updated_at) VALUES (1, 'sala-saida', 1, 1)",
    ).run();
    db.prepare(
      "INSERT INTO sessions (client_id, session_hash, epoch, joined_at) VALUES ('host', 'h1', 1, 1)",
    ).run();
    db.prepare(
      "INSERT INTO sessions (client_id, session_hash, epoch, joined_at) VALUES ('guest', 'g1', 2, 1)",
    ).run();

    await room.webSocketClose(retired.ws, 1001, "", true);

    expect(retired.state.closed?.code).toBe(1001);
    expect(host.frames.some((frame) => frame.t === "roster")).toBe(false);
    expect(
      db.prepare("SELECT epoch FROM sessions WHERE client_id = 'guest'").get(),
    ).toEqual({ epoch: 2 });

    db.close();
  });

  it("ignores a socket that carries no client id", async () => {
    const db = new DatabaseSync(":memory:");
    const host = socketOf("host", 1, "live");
    const anonymous = socketOf(null, 1, "live");
    const room = roomOver(db, [host, anonymous]);
    db.prepare(
      "INSERT INTO room_meta (id, room_id, created_at, updated_at) VALUES (1, 'sala-saida', 1, 1)",
    ).run();
    db.prepare(
      "INSERT INTO sessions (client_id, session_hash, epoch, joined_at) VALUES ('host', 'h1', 1, 1)",
    ).run();

    await room.webSocketClose(anonymous.ws, 1000, "", true);

    expect(host.frames.some((frame) => frame.t === "roster")).toBe(false);
    expect(
      db.prepare("SELECT client_id FROM sessions").all(),
    ).toEqual([{ client_id: "host" }]);

    db.close();
  });

  it("updates the roster after an abnormal close as well", async () => {
    const db = new DatabaseSync(":memory:");
    const host = socketOf("host", 1, "live");
    const guest = socketOf("guest", 2, "live");
    const room = roomOver(db, [host, guest]);
    openRoom(db);

    await room.webSocketError(guest.ws, new Error("network"));

    expect(lastRoster(host.frames)?.map((entry) => entry.id)).toEqual(["host"]);
    expect(
      db.prepare("SELECT client_id FROM sessions").all(),
    ).toEqual([{ client_id: "host" }]);

    db.close();
  });
});
