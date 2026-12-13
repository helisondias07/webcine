import { describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { decodeMessage, encodeMessage } from "../../shared/protocol.ts";
import { RoomDO } from "../../worker/room-do.ts";

// D1 (G4): the Durable Object hibernates after ~10 s idle and comes back with
// an empty module. These cases rebuild the object over the same SQLite file,
// which is what a wake does, so an in-memory-only copy group fails them.
//
// node:sqlite stands in for the Durable Object SqlStorage: same SQL dialect,
// same `exec(query, ...bindings).toArray()` shape the room uses.

const TOKEN = "a".repeat(64);
const OTHER_TOKEN = "b".repeat(64);
const REQ_A = "1".repeat(32);
const REQ_B = "2".repeat(32);

type SqlValue = string | number | null;

function sqlOver(db: DatabaseSync) {
  return {
    // Durable Object exec runs eagerly and returns a cursor; execute here too,
    // otherwise the schema DDL (which only calls exec) would never apply.
    exec(query: string, ...bindings: SqlValue[]) {
      const rows = db.prepare(query).all(...bindings);
      return { toArray: () => rows };
    },
  };
}

function stateOver(db: DatabaseSync): DurableObjectState {
  return {
    storage: {
      sql: sqlOver(db),
      setAlarm: async () => {},
      deleteAlarm: async () => {},
      getAlarm: async () => null,
    },
    acceptWebSocket: () => {},
    getWebSockets: () => [],
    blockConcurrencyWhile: async (fn: () => Promise<void>) => fn(),
  } as unknown as DurableObjectState;
}

function roomOver(db: DatabaseSync): RoomDO {
  return new RoomDO(stateOver(db), {} as never);
}

function openRoom(db: DatabaseSync): void {
  // The room itself exists; only the copy group is under test here.
  db.prepare(
    "INSERT INTO room_meta (id, room_id, created_at, updated_at) VALUES (1, 'sala-d1', 1, 1)",
  ).run();
  for (const clientId of ["host", "viewer"]) {
    db.prepare(
      "INSERT INTO sessions (client_id, session_hash, epoch, joined_at) VALUES (?, ?, 1, 1)",
    ).run(clientId, `hash-${clientId}`);
  }
}

type WireFrame = { t?: string; d?: Record<string, unknown> };

function socketOf(clientId: string) {
  const frames: WireFrame[] = [];
  const ws = {
    deserializeAttachment: () => ({ clientId, epoch: 1, status: "live" }),
    send: (raw: string) => frames.push(decodeMessage(raw) as WireFrame),
    close: () => {},
    accept: () => {},
  } as unknown as WebSocket;
  return { ws, frames };
}

async function send(
  room: RoomDO,
  ws: WebSocket,
  type: string,
  data?: unknown,
): Promise<void> {
  await room.webSocketMessage(ws, encodeMessage(type, data));
}

function lastResult(frames: WireFrame[]): Record<string, unknown> {
  const results = frames.filter((frame) => frame.t === "REC:localCopyResult");
  expect(results.length).toBeGreaterThan(0);
  return results[results.length - 1].d ?? {};
}

describe("copy clock survives a Durable Object wake (D1)", () => {
  it("keeps the offset and the playing state across a rebuilt instance", async () => {
    const db = new DatabaseSync(":memory:");
    const first = roomOver(db);
    openRoom(db);

    const host = socketOf("host");
    await send(first, host.ws, "CMD:localCopy", { token: TOKEN, req: REQ_A });
    expect(lastResult(host.frames)).toMatchObject({ ok: true, time: 0, playing: false });

    await send(first, host.ws, "CMD:play");
    await send(first, host.ws, "CMD:seek", 42.5);

    // Wake: a brand new object over the same SQLite file.
    const second = roomOver(db);
    const viewer = socketOf("viewer");
    await send(second, viewer.ws, "CMD:localCopy", { token: TOKEN, req: REQ_B });
    const result = lastResult(viewer.frames);
    expect(result.ok).toBe(true);
    expect(result.playing).toBe(true);
    expect(Math.abs(Number(result.time) - 42.5)).toBeLessThan(0.5);

    db.close();
  });

  it("keeps the refusal for a different copy after the wake", async () => {
    const db = new DatabaseSync(":memory:");
    const first = roomOver(db);
    openRoom(db);
    const host = socketOf("host");
    await send(first, host.ws, "CMD:localCopy", { token: TOKEN, req: REQ_A });
    await send(first, host.ws, "CMD:play");
    await send(first, host.ws, "CMD:seek", 12);

    const second = roomOver(db);
    const stranger = socketOf("viewer");
    await send(second, stranger.ws, "CMD:localCopy", {
      token: OTHER_TOKEN,
      req: REQ_B,
    });
    expect(lastResult(stranger.frames)).toMatchObject({
      ok: false,
      reason: "different",
      different: true,
    });

    // The original token still gets the real clock.
    await send(second, stranger.ws, "CMD:localCopy", { token: TOKEN, req: REQ_A });
    const accepted = lastResult(stranger.frames);
    expect(accepted.ok).toBe(true);
    expect(Math.abs(Number(accepted.time) - 12)).toBeLessThan(0.5);

    db.close();
  });

  it("persists a pause and a clear, not only the running clock", async () => {
    const db = new DatabaseSync(":memory:");
    const first = roomOver(db);
    openRoom(db);
    const host = socketOf("host");
    await send(first, host.ws, "CMD:localCopy", { token: TOKEN, req: REQ_A });
    await send(first, host.ws, "CMD:play");
    await send(first, host.ws, "CMD:seek", 30);
    await send(first, host.ws, "CMD:pause");

    const second = roomOver(db);
    const viewer = socketOf("viewer");
    await send(second, viewer.ws, "CMD:localCopy", { token: TOKEN, req: REQ_B });
    const paused = lastResult(viewer.frames);
    expect(paused.ok).toBe(true);
    expect(Math.abs(Number(paused.time) - 30)).toBeLessThan(0.5);
    expect(paused.playing).toBe(false);

    // Leaving the comparison (token null) is durable too: the next wake is
    // clean and does not resurrect the old offset.
    await send(second, viewer.ws, "CMD:localCopy", { token: null });
    await send(second, host.ws, "CMD:localCopy", { token: null });
    const third = roomOver(db);
    const late = socketOf("viewer");
    await send(third, late.ws, "CMD:localCopy", { token: TOKEN, req: REQ_A });
    expect(lastResult(late.frames)).toMatchObject({
      ok: true,
      time: 0,
      playing: false,
    });

    db.close();
  });

  it("starts clean when the stored snapshot is missing or malformed", () => {
    const db = new DatabaseSync(":memory:");
    const room = roomOver(db);
    expect(room).toBeDefined();
    openRoom(db);
    db.prepare(
      "INSERT INTO local_copy_members (client_id, token) VALUES ('ghost', 'nao-e-token')",
    ).run();
    db.prepare(
      "INSERT INTO local_copy_state (id, offset, since) VALUES (1, 999, 1)",
    ).run();
    const rebuilt = roomOver(db);
    const late = socketOf("viewer");
    return send(rebuilt, late.ws, "CMD:localCopy", {
      token: TOKEN,
      req: REQ_A,
    }).then(() => {
      // The malformed member and the orphan offset are dropped, so this is a
      // first join in a clean group.
      expect(lastResult(late.frames)).toMatchObject({
        ok: true,
        time: 0,
        playing: false,
      });
      db.close();
    });
  });
});
