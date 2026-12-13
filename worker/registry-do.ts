import { json } from "./lib/http.ts";
import { ROOM_SLUG_PATTERN, makeRoomName, normalizeSlug, normalizeVanity } from "./lib/validation.ts";

const RESERVATION_TTL_MS = 10 * 60 * 1000;

interface Env {
  ENVIRONMENT?: string;
}

/**
 * Room name and vanity index, one instance. The room itself owns its durable
 * data; this object only answers "does this room id exist" and "which room
 * owns this vanity", in O(1), with the same reservation loop the Express
 * server used (`base`, `base-2`, ... then random names).
 */
export class RegistryDO {
  private ctx: DurableObjectState;
  private env: Env;
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.migrateSchema();
  }

  private migrateSchema(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS reserved (
      room_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      committed INTEGER NOT NULL DEFAULT 0
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS vanities (
      vanity TEXT PRIMARY KEY,
      room_id TEXT NOT NULL UNIQUE
    )`);
  }

  private all<T>(query: string, ...bindings: (string | number | null)[]): T[] {
    return this.sql.exec(query, ...bindings).toArray() as unknown as T[];
  }

  private one<T>(query: string, ...bindings: (string | number | null)[]): T | undefined {
    return this.all<T>(query, ...bindings)[0];
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const body =
      request.method === "POST"
        ? ((await request.json().catch(() => null)) as Record<string, unknown> | null)
        : null;
    switch (url.pathname) {
      case "/reserve":
        return this.reserve(body);
      case "/commit":
        return this.commit(body);
      case "/release":
        return this.release(body);
      case "/exists":
        return this.exists(url);
      case "/register-vanity":
        return this.registerVanity(body);
      case "/register-room":
        return this.registerRoom(body);
      case "/resolve":
        return this.resolve(url);
      case "/stats":
        return this.stats();
      default:
        return json({ error: "not_found" }, { status: 404 });
    }
  }

  private reserve(body: Record<string, unknown> | null): Response {
    this.cleanup();
    const requested = String(body?.baseSlug ?? "");
    const safeBase = normalizeSlug(requested) || makeRoomName();
    for (let i = 0; i < 305; i += 1) {
      const suffix = i === 0 ? "" : `-${i + 1}`;
      const slug = i < 300 ? `${safeBase}${suffix}` : makeRoomName();
      const candidate = `/${slug}`;
      if (!ROOM_SLUG_PATTERN.test(slug)) {
        continue;
      }
      if (this.one("SELECT 1 FROM reserved WHERE room_id = ?", candidate)) {
        continue;
      }
      this.sql.exec(
        "INSERT INTO reserved (room_id, created_at) VALUES (?, ?)",
        candidate,
        Date.now(),
      );
      return json({ ok: true, roomId: candidate });
    }
    return json({ error: "name_unavailable" }, { status: 409 });
  }

  private commit(body: Record<string, unknown> | null): Response {
    const roomId = String(body?.roomId ?? "");
    if (!roomId) {
      return json({ error: "invalid_room" }, { status: 400 });
    }
    this.sql.exec("UPDATE reserved SET committed = 1 WHERE room_id = ?", roomId);
    return json({ ok: true });
  }

  private release(body: Record<string, unknown> | null): Response {
    const roomId = String(body?.roomId ?? "");
    if (roomId) {
      this.sql.exec("DELETE FROM reserved WHERE room_id = ?", roomId);
    }
    return json({ ok: true });
  }

  private exists(url: URL): Response {
    const roomId = String(url.searchParams.get("roomId") ?? "");
    if (!roomId) {
      return json({ exists: false });
    }
    const found = this.one<{ room_id: string }>(
      "SELECT room_id FROM reserved WHERE room_id = ?",
      roomId,
    );
    return json({ exists: Boolean(found), roomId });
  }

  private registerRoom(body: Record<string, unknown> | null): Response {
    const roomId = String(body?.roomId ?? "");
    if (!roomId.startsWith("/")) {
      return json({ error: "invalid_room" }, { status: 400 });
    }
    this.sql.exec(
      `INSERT INTO reserved (room_id, created_at, committed) VALUES (?, ?, 1)
       ON CONFLICT(room_id) DO UPDATE SET committed = 1`,
      roomId,
      Date.now(),
    );
    return json({ ok: true, roomId });
  }

  private resolve(url: URL): Response {    const vanity = normalizeVanity(url.searchParams.get("vanity") ?? "");
    if (!vanity) {
      return json({ roomId: null });
    }
    const found = this.one<{ room_id: string }>(
      "SELECT room_id FROM vanities WHERE vanity = ?",
      vanity,
    );
    return json({ roomId: found?.room_id ?? null, vanity });
  }

  private registerVanity(body: Record<string, unknown> | null): Response {
    const roomId = String(body?.roomId ?? "");
    const raw = body?.vanity;
    if (!roomId) {
      return json({ error: "invalid_room" }, { status: 400 });
    }
    if (raw === null || raw === "" || raw === undefined) {
      this.sql.exec("DELETE FROM vanities WHERE room_id = ?", roomId);
      return json({ ok: true });
    }
    const vanity = normalizeVanity(String(raw));
    if (!vanity) {
      return json({ ok: false, error: "invalid_vanity" }, { status: 400 });
    }
    const owner = this.one<{ room_id: string }>(
      "SELECT room_id FROM vanities WHERE vanity = ?",
      vanity,
    );
    if (owner && owner.room_id !== roomId) {
      return json({ ok: false, error: "vanity_taken" }, { status: 409 });
    }
    this.sql.exec("DELETE FROM vanities WHERE room_id = ?", roomId);
    this.sql.exec(
      `INSERT INTO vanities (vanity, room_id) VALUES (?, ?)
       ON CONFLICT(vanity) DO UPDATE SET room_id = excluded.room_id`,
      vanity,
      roomId,
    );
    return json({ ok: true, vanity });
  }

  private stats(): Response {
    const reserved = Number(
      this.one<{ n: number }>("SELECT COUNT(*) AS n FROM reserved")?.n ?? 0,
    );
    const vanities = Number(
      this.one<{ n: number }>("SELECT COUNT(*) AS n FROM vanities")?.n ?? 0,
    );
    return json({ rooms: reserved, vanities });
  }

  /** A name reserved by a create that never finished is released after 10 min. */
  private cleanup(): void {
    const cutoff = Date.now() - RESERVATION_TTL_MS;
    this.sql.exec(
      "DELETE FROM reserved WHERE committed = 0 AND created_at < ?",
      cutoff,
    );
  }
}
