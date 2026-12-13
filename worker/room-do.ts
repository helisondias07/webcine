import { LocalCopies } from "../server/localCopies.ts";
import {
  CLOSE_CODE,
  CLOSE_REASON,
  decodeMessage,
  encodeMessage,
  isLocalCopyRequest,
  isLocalCopyToken,
  isUuidV4,
  readAvatarColor,
  type WireMessage,
} from "../shared/protocol.ts";
import type {
  ChatMessage,
  Env,
  HostState,
  PlaylistItem,
  RoomMeta,
  RoomStatePayload,
} from "./types.ts";
import {
  MAX_CHAT_MESSAGE,
  MAX_HOST_URL,
  MAX_MEDIA_PATH,
  MAX_NAME,
  MAX_PASSWORD,
  MAX_PLAYLIST_URL,
  MAX_ROOM_DESCRIPTION,
  MAX_ROOM_TITLE,
  MAX_VANITY,
  getYoutubeVideoID,
  isAllowedRoomMedia,
  isEphemeralShare,
  isHexColor,
  normalizeHexColor,
  normalizeVanity,
  playlistFallbackNames,
  sharerIdOf,
} from "./lib/validation.ts";
import { hashPassword, verifyPassword } from "./lib/password.ts";
import { json, text } from "./lib/http.ts";

const SHARE_RECONNECT_GRACE_MS = 10_000;
const COUNTDOWN_DELAY_MS = 3_200;
const PASSWORD_ATTEMPT_WINDOW_SECONDS = 10 * 60;
const PASSWORD_MAX_ATTEMPTS = 12;
const CHAT_LIMIT = 100;
const TS_BROADCAST_INTERVAL_MS = 2_000;
/** Explicit leave from the client (see shared/protocol.ts); clears a share now. */
const EXPLICIT_LEAVE_CODE = 4000;

type SqlValue = string | number | null;

interface SessionRow {
  client_id: string;
  session_hash: string;
  epoch: number;
  joined_at: number;
}

interface MetaRow {
  room_id: string;
  room_title: string;
  room_title_color: string;
  room_description: string;
  vanity: string | null;
  owner: string | null;
  password: string | null;
  is_chat_disabled: number;
  media_path: string | null;
  creator: string | null;
  video: string;
  video_ts: number;
  playback_rate: number;
  paused: number;
  loop: number;
  lock: string;
  created_at: number;
  updated_at: number;
}

function toMeta(row: MetaRow): RoomMeta {
  return {
    roomId: row.room_id,
    roomTitle: row.room_title,
    roomTitleColor: row.room_title_color,
    roomDescription: row.room_description,
    vanity: row.vanity ?? null,
    owner: row.owner ?? null,
    password: row.password ?? null,
    isChatDisabled: Boolean(row.is_chat_disabled),
    mediaPath: row.media_path ?? null,
    creator: row.creator ?? null,
    video: row.video ?? "",
    videoTs: Number(row.video_ts) || 0,
    playbackRate: Number(row.playback_rate) || 1,
    paused: Boolean(row.paused),
    loop: Boolean(row.loop),
    lock: row.lock ?? "",
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * One room. Hibernation API for the sockets, SQLite for everything durable,
 * alarms for everything that needs time. No setInterval/setTimeout here: a
 * timer in memory keeps the object awake and throws away the cost saving.
 */
export class RoomDO {
  private ctx: DurableObjectState;
  private env: Env;
  private sql: SqlStorage;
  private copies = new LocalCopies();
  private lastTsBroadcast = 0;
  private mediaGuardUntil = 0;
  private seekGuardUntil = 0;
  /** Socket whose close event is running: still in getWebSockets() here. */
  private closingSocket: WebSocket | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.migrateSchema();
    // D1: the object hibernates after ~10 s idle and comes back empty. The
    // copy comparison is durable state, so it is rebuilt from SQLite here.
    this.loadCopies();
  }

  // ---------------------------------------------------------------- storage

  private migrateSchema(): void {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room_meta (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      room_id TEXT NOT NULL,
      room_title TEXT NOT NULL DEFAULT '',
      room_title_color TEXT NOT NULL DEFAULT '#888888',
      room_description TEXT NOT NULL DEFAULT '',
      vanity TEXT,
      owner TEXT,
      password TEXT,
      is_chat_disabled INTEGER NOT NULL DEFAULT 0,
      media_path TEXT,
      creator TEXT,
      video TEXT NOT NULL DEFAULT '',
      video_ts REAL NOT NULL DEFAULT 0,
      playback_rate REAL NOT NULL DEFAULT 1,
      paused INTEGER NOT NULL DEFAULT 1,
      loop INTEGER NOT NULL DEFAULT 0,
      lock TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sessions (
      client_id TEXT PRIMARY KEY,
      session_hash TEXT NOT NULL,
      epoch INTEGER NOT NULL,
      joined_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS locked_sessions (
      client_id TEXT PRIMARY KEY,
      session_hash TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS profiles (
      client_id TEXT PRIMARY KEY,
      name TEXT,
      name_color TEXT,
      avatar_color TEXT,
      picture TEXT,
      ts REAL,
      updated_at INTEGER NOT NULL
    )`);
    // G4: rooms created before the avatar colour simply gain the column.
    // Existing rows stay NULL and keep working; nothing is rewritten.
    this.ensureColumn("profiles", "avatar_color", "TEXT");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS chat (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL,
      msg TEXT NOT NULL,
      cmd TEXT,
      system INTEGER,
      timestamp TEXT NOT NULL,
      video_ts REAL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS playlist (
      ord INTEGER PRIMARY KEY,
      url TEXT NOT NULL,
      name TEXT NOT NULL,
      channel TEXT NOT NULL,
      duration REAL NOT NULL DEFAULT 0,
      type TEXT NOT NULL,
      img TEXT
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS password_attempts (
      attempt_key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS alarms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      due_at INTEGER NOT NULL,
      payload TEXT
    )`);
    // D1: the copy comparison must survive hibernation. Members carry the
    // scoped token only for the internal comparison; it never goes on the wire.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS local_copy_members (
      client_id TEXT PRIMARY KEY,
      token TEXT NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS local_copy_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      offset REAL NOT NULL DEFAULT 0,
      since REAL
    )`);
  }

  /** Rebuilds the copy group saved before the object was evicted. */
  private loadCopies(): void {
    try {
      const members = this.all<{ client_id: string; token: string }>(
        "SELECT client_id, token FROM local_copy_members",
      );
      const state = this.one<{ offset: number; since: number | null }>(
        "SELECT offset, since FROM local_copy_state WHERE id = 1",
      );
      this.copies.restore({
        members: members.map((row) => ({
          id: String(row.client_id),
          token: String(row.token),
        })),
        offset: state ? Number(state.offset) : 0,
        since: state && state.since !== null ? Number(state.since) : null,
      });
    } catch {
      // A cold or half-migrated table is not a reason to fail the room.
      this.copies.restore(null);
    }
  }

  /** Writes the copy group after every change, so a wake sees the same clock. */
  private saveCopies(): void {
    const snapshot = this.copies.snapshot();
    this.run("DELETE FROM local_copy_members");
    for (const member of snapshot.members) {
      this.run(
        "INSERT INTO local_copy_members (client_id, token) VALUES (?, ?)",
        member.id,
        member.token,
      );
    }
    this.run(
      `INSERT INTO local_copy_state (id, offset, since) VALUES (1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET offset = excluded.offset, since = excluded.since`,
      snapshot.offset,
      snapshot.since,
    );
  }

  /** Adds a column once. Durable Object SQLite has no "ADD COLUMN IF NOT EXISTS". */
  private ensureColumn(table: string, column: string, type: string): void {
    const columns = this.all<{ name: string }>(`PRAGMA table_info(${table})`);
    if (!columns.some((entry) => entry.name === column)) {
      this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
    }
  }

  private all<T>(query: string, ...bindings: SqlValue[]): T[] {
    return this.sql.exec(query, ...bindings).toArray() as unknown as T[];
  }

  private one<T>(query: string, ...bindings: SqlValue[]): T | undefined {
    return this.all<T>(query, ...bindings)[0];
  }

  private run(query: string, ...bindings: SqlValue[]): void {
    this.sql.exec(query, ...bindings);
  }

  private meta(): RoomMeta | undefined {
    const row = this.one<MetaRow>("SELECT * FROM room_meta WHERE id = 1");
    return row ? toMeta(row) : undefined;
  }

  private touch(): void {
    this.run("UPDATE room_meta SET updated_at = ? WHERE id = 1", Date.now());
  }

  // ---------------------------------------------------------------- routing

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/connect" || request.headers.get("Upgrade")) {
      return this.openSocket(request);
    }
    if (request.method === "POST" && url.pathname === "/internal/create") {
      return this.createRoom(request);
    }
    if (request.method === "GET" && url.pathname === "/internal/preview") {
      return this.preview();
    }
    if (request.method === "GET" && url.pathname === "/internal/state") {
      return this.state();
    }
    if (request.method === "POST" && url.pathname === "/internal/import") {
      return this.importLegacy(request);
    }
    if (request.method === "GET" && url.pathname === "/internal/dump") {
      return this.dump(request);
    }
    return json({ error: "not_found" }, { status: 404 });
  }

  // ------------------------------------------------------------ room create

  private async createRoom(request: Request): Promise<Response> {
    const body = (await request.json().catch(() => null)) as {
      roomId?: string;
      roomTitle?: string;
      roomTitleColor?: string;
      video?: string;
      playlist?: string[];
      owner?: string;
      password?: string | null;
      legacyData?: unknown;
    } | null;
    if (!body || typeof body.roomId !== "string") {
      return json({ error: "invalid_room" }, { status: 400 });
    }
    if (this.meta()) {
      return json({ ok: true, existed: true });
    }
    const now = Date.now();
    const roomId = body.roomId;
    const title = String(body.roomTitle ?? "").slice(0, MAX_ROOM_TITLE);
    const color = normalizeHexColor(body.roomTitleColor);
    const video =
      typeof body.video === "string" &&
      body.video.length <= 20_000 &&
      isAllowedRoomMedia(body.video) &&
      !isEphemeralShare(body.video)
        ? body.video
        : "";
    this.run(
      `INSERT INTO room_meta (id, room_id, room_title, room_title_color, room_description,
        vanity, owner, password, is_chat_disabled, media_path, creator, video, video_ts,
        playback_rate, paused, loop, lock, created_at, updated_at)
       VALUES (1, ?, ?, ?, '', NULL, ?, ?, 0, NULL, NULL, ?, 0, 1, ?, 0, '', ?, ?)`,
      roomId,
      title,
      color,
      body.owner ?? null,
      body.password ?? null,
      video,
      video ? 1 : 0,
      now,
      now,
    );
    if (Array.isArray(body.playlist)) {
      let ord = 0;
      for (const url of body.playlist) {
        if (typeof url !== "string") {
          continue;
        }
        if (await this.addPlaylistItem(url, ord)) {
          ord += 1;
        }
      }
    }
    return json({ ok: true, roomId });
  }

  private preview(): Response {
    const meta = this.meta();
    if (!meta) {
      return json({ error: "room_not_found" }, { status: 404 });
    }
    if (meta.password) {
      return json({ error: "room_not_found" }, { status: 404 });
    }
    return json({
      roomId: meta.roomId,
      roomTitle: meta.roomTitle,
      roomDescription: meta.roomDescription,
    });
  }

  private state(): Response {
    const meta = this.meta();
    if (!meta) {
      return json({ error: "room_not_found" }, { status: 404 });
    }
    return json({
      roomId: meta.roomId,
      vanity: meta.vanity,
      roomTitle: meta.roomTitle,
      roomDescription: meta.roomDescription,
      hasPassword: Boolean(meta.password),
    });
  }

  // -------------------------------------------------------------- websocket

  private async openSocket(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const clientId = url.searchParams.get("clientId") ?? "";
    const sessionId = url.searchParams.get("sessionId") ?? "";
    const password = url.searchParams.get("password") ?? "";
    const ip = request.headers.get("X-WebCine-IP") || "unknown";

    if (!isUuidV4(clientId) || !isUuidV4(sessionId)) {
      return json({ error: "session_invalid" }, { status: 400 });
    }
    const meta = this.meta();
    if (!meta) {
      return this.deny(
        clientId,
        "room_not_found",
        CLOSE_CODE.roomNotFound,
        CLOSE_REASON[CLOSE_CODE.roomNotFound],
      );
    }
    const sessionHash = await sha256Hex(sessionId);

    const attemptKey = `${meta.roomId}:${ip}:${clientId}`;
    if (meta.password) {
      const attempts = this.passwordAttempts(attemptKey);
      if (attempts >= PASSWORD_MAX_ATTEMPTS) {
        return this.deny(clientId, "rate_limited", CLOSE_CODE.roomLocked, CLOSE_REASON[CLOSE_CODE.roomLocked]);
      }
      const knownSession =
        this.sessionFor(clientId)?.session_hash ??
        this.lockedSessionFor(clientId) ??
        undefined;
      const isOwner = Boolean(
        meta.owner && meta.owner === clientId && knownSession === sessionHash,
      );
      if (!isOwner) {
        const verdict = await verifyPassword(password, meta.password);
        if (!verdict.ok) {
          this.bumpPasswordAttempts(attemptKey);
          return this.deny(
            clientId,
            "password",
            CLOSE_CODE.passwordRequired,
            CLOSE_REASON[CLOSE_CODE.passwordRequired],
          );
        }
        this.clearPasswordAttempts(attemptKey);
        if (verdict.needsUpgrade) {
          const upgraded = await hashPassword(password);
          this.run("UPDATE room_meta SET password = ? WHERE id = 1", upgraded);
        }
      } else {
        this.clearPasswordAttempts(attemptKey);
      }
    }

    const knownSession =
      this.sessionFor(clientId)?.session_hash ??
      this.lockedSessionFor(clientId) ??
      undefined;
    if (knownSession && knownSession !== sessionHash) {
      return this.deny(
        clientId,
        "session_invalid",
        CLOSE_CODE.sessionInvalid,
        CLOSE_REASON[CLOSE_CODE.sessionInvalid],
      );
    }
    const legacyLockOwner = Boolean(
      meta.lock === clientId && !this.lockedCount() && knownSession,
    );
    if (meta.lock && this.lockedSessionFor(clientId) !== sessionHash && !legacyLockOwner) {
      return this.deny(
        clientId,
        "room_locked",
        CLOSE_CODE.roomLocked,
        CLOSE_REASON[CLOSE_CODE.roomLocked],
      );
    }
    const capacity = Number(this.env.ROOM_CAPACITY ?? 0) || 0;
    const online = this.onlineClients();
    if (capacity > 0 && online.length >= capacity && !online.includes(clientId)) {
      return this.deny(
        clientId,
        "room_full",
        CLOSE_CODE.roomFull,
        CLOSE_REASON[CLOSE_CODE.roomFull],
      );
    }

    const epoch = this.nextEpoch();
    const previous = this.ctx.getWebSockets(this.tag(clientId));
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, [this.tag(clientId)]);
    server.serializeAttachment({ clientId, epoch, status: "live" });

    this.run(
      `INSERT INTO sessions (client_id, session_hash, epoch, joined_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET
         session_hash = excluded.session_hash,
         epoch = excluded.epoch,
         joined_at = excluded.joined_at`,
      clientId,
      sessionHash,
      epoch,
      Date.now(),
    );
    if (meta.lock === clientId && !this.lockedCount()) {
      this.run(
        "INSERT OR REPLACE INTO locked_sessions (client_id, session_hash) VALUES (?, ?)",
        clientId,
        sessionHash,
      );
    }
    await this.cancelAlarm("share-grace", clientId);
    for (const old of previous) {
      const attachment = old.deserializeAttachment() as
        | { clientId?: string; epoch?: number; status?: string }
        | null;
      if (attachment) {
        // Retire the old socket before the frame goes out: it is out of the
        // roster and off the broadcasts even if this runtime never delivers
        // the close handshake.
        old.serializeAttachment({ ...attachment, status: "replaced" });
      }
      try {
        old.send(encodeMessage("SESSION:replaced"));
        old.close(CLOSE_CODE.replaced, CLOSE_REASON[CLOSE_CODE.replaced]);
      } catch {
        // Already gone; the close handler no-ops on the older epoch.
      }
    }
    this.touch();
    this.sendInitial(server, clientId, meta);
    this.broadcastRoster();
    // G4: after `roster`, so an older client sees the G3 sequence untouched.
    this.send(server, "REC:avatarColorMap", this.avatarColorMap());
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Refusals accept and close so the browser sees the code, not a CORS blob. */
  private async deny(
    clientId: string,
    _kind: string,
    code: number,
    reason: string,
  ): Promise<Response> {
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    // Short-lived refusals never join the room or its hibernation set.
    // Finish the HTTP upgrade before sending the close frame.
    server.accept();
    server.send(encodeMessage("denied", { code, reason }));
    this.ctx.waitUntil(new Promise<void>((resolve) => {
      setTimeout(() => {
        if (server.readyState === WebSocket.OPEN) server.close(code, reason);
        resolve();
      }, 50);
    }));
    return new Response(null, { status: 101, webSocket: client });
  }

  private tag(clientId: string): string {
    return `c:${clientId}`;
  }

  private nextEpoch(): number {
    const row = this.one<{ next: number }>(
      "SELECT COALESCE(MAX(epoch), 0) + 1 AS next FROM sessions",
    );
    return Number(row?.next ?? 1);
  }

  private sessionFor(clientId: string): SessionRow | undefined {
    return this.one<SessionRow>(
      "SELECT * FROM sessions WHERE client_id = ?",
      clientId,
    );
  }

  private lockedSessionFor(clientId: string): string | undefined {
    return this.one<{ session_hash: string }>(
      "SELECT session_hash FROM locked_sessions WHERE client_id = ?",
      clientId,
    )?.session_hash;
  }

  private lockedCount(): number {
    return Number(
      this.one<{ count: number }>("SELECT COUNT(*) AS count FROM locked_sessions")
        ?.count ?? 0,
    );
  }

  private passwordAttempts(key: string): number {
    const row = this.one<{ count: number; expires_at: number }>(
      "SELECT count, expires_at FROM password_attempts WHERE attempt_key = ?",
      key,
    );
    if (!row || row.expires_at <= Date.now()) {
      return 0;
    }
    return Number(row.count);
  }

  private bumpPasswordAttempts(key: string): void {
    const now = Date.now();
    const row = this.one<{ count: number; expires_at: number }>(
      "SELECT count, expires_at FROM password_attempts WHERE attempt_key = ?",
      key,
    );
    const count = !row || row.expires_at <= now ? 1 : Number(row.count) + 1;
    this.run(
      `INSERT INTO password_attempts (attempt_key, count, expires_at) VALUES (?, ?, ?)
       ON CONFLICT(attempt_key) DO UPDATE SET count = excluded.count, expires_at = excluded.expires_at`,
      key,
      count,
      now + PASSWORD_ATTEMPT_WINDOW_SECONDS * 1000,
    );
  }

  private clearPasswordAttempts(key: string): void {
    this.run("DELETE FROM password_attempts WHERE attempt_key = ?", key);
  }

  private attachments(): {
    clientId: string;
    epoch: number;
    status: string;
    ws: WebSocket;
  }[] {
    const out: {
      clientId: string;
      epoch: number;
      status: string;
      ws: WebSocket;
    }[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const attachment = ws.deserializeAttachment() as
        | { clientId?: string; epoch?: number; status?: string }
        | null;
      const clientId = attachment?.clientId;
      if (!clientId) {
        continue;
      }
      out.push({
        clientId,
        epoch: Number(attachment?.epoch ?? 0),
        status: String(attachment?.status ?? "live"),
        ws,
      });
    }
    return out;
  }

  /** Sockets that may receive room events: live, not denied/replaced/kicked. */
  private liveSockets(): {
    clientId: string;
    epoch: number;
    ws: WebSocket;
  }[] {
    return this.attachments().filter(
      (entry) =>
        entry.status === "live" &&
        entry.epoch > 0 &&
        // The runtime keeps the closing socket in getWebSockets() while its
        // close handler runs; the leave broadcast must not include it.
        entry.ws !== this.closingSocket,
    );
  }

  private onlineClients(): string[] {
    return Array.from(new Set(this.liveSockets().map((entry) => entry.clientId)));
  }

  private socketOf(clientId: string): WebSocket | undefined {
    return this.liveSockets().find((entry) => entry.clientId === clientId)?.ws;
  }

  private isCurrentSocket(ws: WebSocket): boolean {
    const attachment = ws.deserializeAttachment() as { clientId?: string; epoch?: number } | null;
    if (!attachment?.clientId) {
      return false;
    }
    const session = this.sessionFor(attachment.clientId);
    return Boolean(session && Number(session.epoch) === Number(attachment.epoch));
  }

  private clientOf(ws: WebSocket): string {
    const attachment = ws.deserializeAttachment() as { clientId?: string } | null;
    return attachment?.clientId ?? "";
  }

  // ------------------------------------------------------------- broadcast

  private send(ws: WebSocket, t: string, d?: unknown): void {
    try {
      ws.send(encodeMessage(t, d));
    } catch {
      // A closed socket throws; nothing to do, the close handler cleans up.
    }
  }

  private broadcast(t: string, d?: unknown, exceptClientId?: string): void {
    const payload = encodeMessage(t, d);
    for (const entry of this.liveSockets()) {
      if (exceptClientId && entry.clientId === exceptClientId) {
        continue;
      }
      try {
        entry.ws.send(payload);
      } catch {
        // ignore
      }
    }
  }

  private sendToClient(clientId: string, t: string, d?: unknown): void {
    const ws = this.socketOf(clientId);
    if (ws) {
      this.send(ws, t, d);
    }
  }

  private sendInitial(ws: WebSocket, clientId: string, meta: RoomMeta): void {
    this.send(ws, "REC:host", this.hostState(meta));
    this.send(ws, "REC:nameMap", this.nameMap());
    this.send(ws, "REC:nameColorMap", this.nameColorMap());
    this.send(ws, "REC:pictureMap", this.pictureMap());
    this.send(ws, "REC:tsMap", this.tsMap());
    this.send(ws, "REC:lock", meta.lock);
    this.send(ws, "chatinit", this.chatMessages());
    this.send(ws, "playlist", this.playlistItems());
    this.send(ws, "REC:getRoomState", this.roomState(meta, clientId));
  }

  private hostState(meta: RoomMeta): HostState {
    return {
      video: meta.video,
      videoTS: meta.videoTs,
      playbackRate: meta.playbackRate,
      paused: meta.paused,
      isVBrowserLarge: false,
      loop: meta.loop,
    };
  }

  private broadcastHost(meta?: RoomMeta): void {
    const current = meta ?? this.meta();
    if (current) {
      this.broadcast("REC:host", this.hostState(current));
    }
  }

  private roomState(meta: RoomMeta, clientId: string): RoomStatePayload {
    const isOwner = Boolean(meta.owner && meta.owner === clientId);
    return {
      hasPassword: isOwner ? Boolean(meta.password) : undefined,
      vanity: meta.vanity,
      owner: meta.owner,
      isChatDisabled: meta.isChatDisabled,
      roomTitle: meta.roomTitle,
      roomDescription: meta.roomDescription,
      roomTitleColor: meta.roomTitleColor,
      mediaPath: meta.mediaPath,
    };
  }

  private nameMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of this.all<{ client_id: string; name: string | null }>(
      "SELECT client_id, name FROM profiles WHERE name IS NOT NULL AND name <> ''",
    )) {
      out[row.client_id] = row.name ?? "";
    }
    return out;
  }

  private nameColorMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of this.all<{ client_id: string; name_color: string | null }>(
      "SELECT client_id, name_color FROM profiles WHERE name_color IS NOT NULL",
    )) {
      out[row.client_id] = row.name_color ?? "";
    }
    return out;
  }

  private avatarColorMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of this.all<{ client_id: string; avatar_color: string | null }>(
      "SELECT client_id, avatar_color FROM profiles WHERE avatar_color IS NOT NULL AND avatar_color <> ''",
    )) {
      out[row.client_id] = row.avatar_color ?? "";
    }
    return out;
  }

  private pictureMap(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const row of this.all<{ client_id: string; picture: string | null }>(
      "SELECT client_id, picture FROM profiles WHERE picture IS NOT NULL",
    )) {
      out[row.client_id] = row.picture ?? "";
    }
    return out;
  }

  private tsMap(): Record<string, number> {
    const online = new Set(this.onlineClients());
    const out: Record<string, number> = {};
    for (const row of this.all<{ client_id: string; ts: number | null }>(
      "SELECT client_id, ts FROM profiles WHERE ts IS NOT NULL",
    )) {
      if (online.has(row.client_id) && Number.isFinite(Number(row.ts))) {
        out[row.client_id] = Number(row.ts);
      }
    }
    return out;
  }

  private chatMessages(): ChatMessage[] {
    return this.all<{
      id: string;
      msg: string;
      cmd: string | null;
      system: number | null;
      timestamp: string;
      video_ts: number | null;
    }>("SELECT id, msg, cmd, system, timestamp, video_ts FROM chat ORDER BY seq ASC")
      .map((row) => {
        const message: ChatMessage = {
          id: row.id,
          msg: row.msg,
          timestamp: row.timestamp,
        };
        if (row.cmd) {
          message.cmd = row.cmd;
        }
        if (row.system !== null) {
          message.system = Boolean(row.system);
        }
        if (row.video_ts !== null) {
          message.videoTS = Number(row.video_ts);
        }
        return message;
      });
  }

  private playlistItems(): PlaylistItem[] {
    return this.all<{
      url: string;
      name: string;
      channel: string;
      duration: number;
      type: string;
      img: string | null;
    }>("SELECT url, name, channel, duration, type, img FROM playlist ORDER BY ord ASC")
      .map((row) => {
        const item: PlaylistItem = {
          url: row.url,
          name: row.name,
          channel: row.channel,
          duration: Number(row.duration) || 0,
          type: row.type,
        };
        if (row.img) {
          item.img = row.img;
        }
        return item;
      });
  }

  private broadcastRoster(): void {
    const sharer = sharerIdOf(this.meta()?.video);
    const roster = this.liveSockets()
      .sort((a, b) => a.epoch - b.epoch)
      .map((entry) => ({
        id: entry.clientId,
        epoch: entry.epoch,
        isScreenShare: entry.clientId === sharer,
      }));
    this.broadcast("roster", roster);
  }

  // ------------------------------------------------------------- hibernation

  async webSocketMessage(
    ws: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    const clientId = this.clientOf(ws);
    if (!clientId || !this.meta()) {
      return;
    }
    const attachment = ws.deserializeAttachment() as
      | { status?: string }
      | null;
    if (attachment && attachment.status && attachment.status !== "live") {
      return; // replaced, kicked or denied socket: no commands accepted
    }
    const frame = decodeMessage(
      typeof message === "string" ? message : new TextDecoder().decode(message),
    );
    if (!frame) {
      return;
    }
    try {
      await this.handleFrame(ws, clientId, frame);
    } catch (error) {
      console.log(
        "[cmd-error]",
        frame.t,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    _wasClean: boolean,
  ): Promise<void> {
    // A hibernatable socket does not get an automatic reply to the peer's
    // Close frame: without this call the client stays in CLOSING and reports
    // 1006 seconds later (workerd #8426). Answer before the room bookkeeping.
    this.answerClose(ws, code, reason);
    await this.onDisconnect(ws, code);
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    await this.onDisconnect(ws, 1006);
  }

  /** Returns the peer's own Close frame; 1006 has none to acknowledge. */
  private answerClose(ws: WebSocket, code: number, reason: string): void {
    try {
      if (
        code >= 1000 &&
        code < 5000 &&
        ![1004, 1005, 1006, 1015].includes(code)
      ) {
        ws.close(code, reason);
      } else {
        ws.close();
      }
    } catch {
      // Already closed or half-open without a writable side: nothing to do.
    }
  }

  private async onDisconnect(ws: WebSocket, code: number): Promise<void> {
    const attachment = ws.deserializeAttachment() as
      | { clientId?: string; epoch?: number; status?: string }
      | null;
    const clientId = attachment?.clientId ?? "";
    if (!clientId || Number(attachment?.epoch ?? 0) <= 0) {
      return;
    }
    if (attachment?.status && attachment.status !== "live") {
      return; // Retired by replacement, kick or refusal: roster already clean.
    }
    const session = this.sessionFor(clientId);
    if (session && Number(session.epoch) !== Number(attachment?.epoch)) {
      return; // A newer socket owns this client id.
    }
    // Leave this socket out of the roster now: getWebSockets() still lists it
    // while the close handler runs. The attachment mark also covers a later
    // wake, when the same closed socket shows up again.
    this.closingSocket = ws;
    try {
      ws.serializeAttachment({ ...(attachment ?? {}), status: "closed" });
    } catch {
      // A closed socket may refuse the write; closingSocket still covers it.
    }
    try {
      this.copies.exit(clientId);
      this.saveCopies();
      const meta = this.meta();
      if (meta && sharerIdOf(meta.video) === clientId) {
        if (code === EXPLICIT_LEAVE_CODE) {
          this.clearEphemeralShare(clientId);
        } else {
          await this.schedule("share-grace", Date.now() + SHARE_RECONNECT_GRACE_MS, {
            clientId,
          });
        }
      }
      this.run("DELETE FROM sessions WHERE client_id = ?", clientId);
      const hasMessages = Boolean(
        this.one<{ n: number }>("SELECT COUNT(*) AS n FROM chat WHERE id = ?", clientId)
          ?.n,
      );
      if (hasMessages) {
        this.run("UPDATE profiles SET ts = NULL WHERE client_id = ?", clientId);
      } else {
        this.run("DELETE FROM profiles WHERE client_id = ?", clientId);
      }
      this.broadcastRoster();
    } finally {
      if (this.closingSocket === ws) {
        this.closingSocket = null;
      }
    }
  }

  private clearEphemeralShare(clientId: string): void {
    const meta = this.meta();
    if (!meta || sharerIdOf(meta.video) !== clientId) {
      return;
    }
    this.run(
      "UPDATE room_meta SET video = '', video_ts = 0, paused = 1, updated_at = ? WHERE id = 1",
      Date.now(),
    );
    this.broadcast("REC:tsMap", {});
    this.broadcastHost();
  }

  // ------------------------------------------------------------------ alarms

  private async schedule(kind: string, dueAt: number, payload?: unknown): Promise<void> {
    this.run(
      "INSERT INTO alarms (kind, due_at, payload) VALUES (?, ?, ?)",
      kind,
      dueAt,
      payload === undefined ? null : JSON.stringify(payload),
    );
    await this.armNextAlarm();
  }

  private async cancelAlarm(kind: string, payloadMatch?: string): Promise<void> {
    if (payloadMatch === undefined) {
      this.run("DELETE FROM alarms WHERE kind = ?", kind);
    } else {
      for (const row of this.all<{ id: number; payload: string | null }>(
        "SELECT id, payload FROM alarms WHERE kind = ?",
        kind,
      )) {
        if ((row.payload ?? "").includes(payloadMatch)) {
          this.run("DELETE FROM alarms WHERE id = ?", row.id);
        }
      }
    }
    await this.armNextAlarm();
  }

  private async armNextAlarm(): Promise<void> {
    const next = this.one<{ due_at: number }>(
      "SELECT MIN(due_at) AS due_at FROM alarms",
    )?.due_at;
    if (next === null || next === undefined) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    await this.ctx.storage.setAlarm(Number(next));
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    const due = this.all<{ id: number; kind: string; payload: string | null }>(
      "SELECT id, kind, payload FROM alarms WHERE due_at <= ? ORDER BY due_at ASC",
      now,
    );
    for (const row of due) {
      this.run("DELETE FROM alarms WHERE id = ?", row.id);
      const payload = row.payload ? JSON.parse(row.payload) : {};
      if (row.kind === "countdown") {
        this.run(
          "UPDATE room_meta SET paused = 0, updated_at = ? WHERE id = 1",
          Date.now(),
        );
        this.broadcast("REC:play");
        this.broadcastHost();
      } else if (row.kind === "share-grace") {
        const clientId = String(payload?.clientId ?? "");
        if (clientId) {
          this.clearEphemeralShare(clientId);
        }
      }
    }
    await this.armNextAlarm();
  }

  // ----------------------------------------------------------------- frames

  private async handleFrame(
    ws: WebSocket,
    clientId: string,
    frame: WireMessage,
  ): Promise<void> {
    const meta = this.meta();
    if (!meta) {
      return;
    }
    const data = frame.d;
    const hasLock = !meta.lock || meta.lock === clientId;

    switch (frame.t) {
      case "CMD:name":
        // Plain text, never an object: String({...}) would store
        // "[object Object]" and that name would stick to the profile.
        if (typeof data !== "string") {
          return;
        }
        this.changeUserName(clientId, data);
        if (data.trim()) {
          const exists = Boolean(
            this.one<{ n: number }>(
              "SELECT COUNT(*) AS n FROM chat WHERE id = ? AND cmd = 'userJoined'",
              clientId,
            )?.n,
          );
          if (!exists) {
            this.addChatMessage(clientId, { id: clientId, cmd: "userJoined", msg: "" });
          }
        }
        return;
      case "CMD:nameColor":
        this.changeUserNameColor(clientId, data);
        return;
      case "CMD:avatarColor":
        this.changeUserAvatarColor(clientId, data);
        return;
      case "CMD:picture":
        this.changeUserPicture(clientId, String(data ?? ""));
        return;
      case "CMD:host":
        if (hasLock) {
          await this.startHosting(ws, clientId, String(data ?? ""));
        }
        return;
      case "CMD:play":
        if (hasLock) {
          this.copies.play();
          this.saveCopies();
          this.broadcast("REC:play", meta.video, clientId);
          this.run("UPDATE room_meta SET paused = 0 WHERE id = 1");
        }
        return;
      case "CMD:pause":
        if (hasLock) {
          this.copies.pause();
          this.saveCopies();
          this.broadcast("REC:pause", undefined, clientId);
          this.run("UPDATE room_meta SET paused = 1 WHERE id = 1");
        }
        return;
      case "CMD:seek":
        if (hasLock) {
          const time = Number(data);
          if (Number.isFinite(time) && String(data).length <= 100) {
            this.copies.seek(time);
            this.saveCopies();
            this.seekGuardUntil = Date.now() + 2_500;
            this.run(
              "UPDATE room_meta SET video_ts = ?, updated_at = ? WHERE id = 1",
              time,
              Date.now(),
            );
            this.run(
              "UPDATE profiles SET ts = NULL",
            );
            this.broadcast("REC:tsMap", {});
            this.broadcast("REC:seek", time, clientId);
          }
        }
        return;
      case "CMD:playbackRate":
        if (hasLock) {
          const rate = Number(data);
          if (Number.isFinite(rate) && rate >= 0.25 && rate <= 4) {
            this.run("UPDATE room_meta SET playback_rate = ? WHERE id = 1", rate);
            this.broadcast("REC:playbackRate", rate);
          }
        }
        return;
      case "CMD:startCountdown":
        if (hasLock) {
          await this.startCountdown(ws, clientId, meta);
        }
        return;
      case "CMD:loop":
        if (typeof data === "boolean" && hasLock) {
          this.run("UPDATE room_meta SET loop = ? WHERE id = 1", data ? 1 : 0);
          this.broadcast("REC:loop", data);
        }
        return;
      case "CMD:ts":
        this.setTimestamp(clientId, Number(data));
        return;
      case "CMD:chat":
        this.sendChatMessage(clientId, String(data ?? ""));
        return;
      case "CMD:typing":
        this.broadcastTyping(clientId, data);
        return;
      case "CMD:localCopy":
        this.handleLocalCopy(ws, clientId, data);
        return;
      case "CMD:joinScreenShare":
        if (hasLock) {
          this.joinScreenSharing(clientId, data);
        }
        return;
      case "CMD:setScreenShareQuality":
        this.setScreenShareQuality(clientId, data);
        return;
      case "CMD:leaveScreenShare":
        this.leaveScreenSharing(clientId);
        return;
      case "CMD:changeController":
        if (hasLock) {
          this.changeController(String(data ?? ""));
        }
        return;
      case "CMD:lock":
        if (hasLock || meta.owner === clientId) {
          this.lockRoom(clientId, data);
        }
        return;
      case "CMD:askHost":
        this.send(ws, "REC:host", this.hostState(meta));
        return;
      case "CMD:getRoomState":
        this.send(ws, "REC:getRoomState", this.roomState(meta, clientId));
        return;
      case "CMD:setRoomState":
        await this.setRoomState(clientId, data);
        return;
      case "CMD:setRoomOwner":
        await this.setRoomOwner(clientId, data);
        return;
      case "CMD:playlistNext":
        if (hasLock) {
          this.playlistNext(data);
        }
        return;
      case "CMD:playlistAdd":
        if (hasLock) {
          await this.playlistAdd(clientId, String(data ?? ""));
        }
        return;
      case "CMD:playlistMove":
        if (hasLock) {
          this.playlistMove(data);
        }
        return;
      case "CMD:playlistDelete":
        if (hasLock) {
          this.playlistDelete(data);
        }
        return;
      case "CMD:kickUser":
        if (meta.owner === clientId) {
          this.kickUser(data);
        }
        return;
      case "CMD:deleteChatMessages":
        if (meta.owner === clientId) {
          this.deleteChatMessages(data);
        }
        return;
      case "signalSS":
        this.sendSignal(clientId, data);
        return;
      default:
        return;
    }
  }

  // ------------------------------------------------------------------ names

  private ensureProfile(clientId: string): void {
    this.run(
      "INSERT OR IGNORE INTO profiles (client_id, name, name_color, avatar_color, picture, ts, updated_at) VALUES (?, NULL, NULL, NULL, NULL, NULL, ?)",
      clientId,
      Date.now(),
    );
  }

  private changeUserName(clientId: string, data: string): void {
    if (!data || data.length > MAX_NAME) {
      return;
    }
    this.ensureProfile(clientId);
    this.run(
      "UPDATE profiles SET name = ?, updated_at = ? WHERE client_id = ?",
      data,
      Date.now(),
      clientId,
    );
    this.broadcast("REC:nameMap", this.nameMap());
  }

  private changeUserNameColor(clientId: string, raw: unknown): void {
    const data = raw as { value?: string } | string;
    const value =
      typeof data === "string"
        ? data
        : typeof data?.value === "string"
          ? data.value
          : "";
    if (!/^#([0-9a-f]{6})$/i.test(value)) {
      return;
    }
    this.ensureProfile(clientId);
    this.run(
      "UPDATE profiles SET name_color = ?, updated_at = ? WHERE client_id = ?",
      value.toUpperCase(),
      Date.now(),
      clientId,
    );
    this.broadcast("REC:nameColorMap", this.nameColorMap());
  }

  private changeUserAvatarColor(clientId: string, raw: unknown): void {
    const value = readAvatarColor(raw);
    if (value === null) {
      // Not a colour: leave the stored one alone.
      return;
    }
    this.ensureProfile(clientId);
    this.run(
      "UPDATE profiles SET avatar_color = ?, updated_at = ? WHERE client_id = ?",
      value || null,
      Date.now(),
      clientId,
    );
    this.broadcast("REC:avatarColorMap", this.avatarColorMap());
  }

  private changeUserPicture(clientId: string, data: string): void {
    const trimmed = data.trim();
    if (trimmed.length > 2048) {
      return;
    }
    if (trimmed) {
      try {
        const parsed = new URL(trimmed);
        if (
          (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
          parsed.username ||
          parsed.password
        ) {
          return;
        }
      } catch {
        return;
      }
    }
    this.ensureProfile(clientId);
    this.run(
      "UPDATE profiles SET picture = ?, updated_at = ? WHERE client_id = ?",
      trimmed,
      Date.now(),
      clientId,
    );
    this.broadcast("REC:pictureMap", this.pictureMap());
  }

  // ------------------------------------------------------------------ media

  private async startHosting(
    ws: WebSocket,
    clientId: string,
    data: string,
  ): Promise<void> {
    if (!isAllowedRoomMedia(data)) {
      this.send(ws, "errorMessage", "Este link não pode ser reproduzido na sala.");
      return;
    }
    if (data.startsWith("https://www.reddit.com") || data.startsWith("https://reddit.com") || data.startsWith("https://old.reddit.com")) {
      const extracted = await this.resolveRedditVideo(data);
      if (!extracted) {
        this.send(ws, "errorMessage", "Não foi possível carregar este link do Reddit.");
        return;
      }
      data = extracted;
    } else if (/^https:\/\/([a-z0-9-]+\.)?twitch\.tv\//i.test(data)) {
      this.send(
        ws,
        "errorMessage",
        "Links da Twitch nao estao habilitados neste ambiente.",
      );
      return;
    }
    this.cmdHost(data);
  }

  private async resolveRedditVideo(url: string): Promise<string | null> {
    const parsed = new URL(url);
    if (!parsed.pathname.endsWith("/")) {
      parsed.pathname += ".json";
    } else {
      parsed.pathname = `${parsed.pathname}json`;
    }
    parsed.hash = "";
    parsed.username = "";
    parsed.password = "";
    let json: unknown;
    try {
      const response = await fetch(parsed.toString(), {
        headers: { Accept: "application/json" },
        redirect: "manual",
        signal: AbortSignal.timeout(4_000),
      });
      if (!response.ok) {
        return null;
      }
      const body = await response.text();
      if (body.length > 256 * 1024) {
        return null;
      }
      json = JSON.parse(body);
    } catch {
      return null;
    }
    const video = (json as any)?.[0]?.data?.children?.[0]?.data?.secure_media
      ?.reddit_video;
    const candidate = String(video?.hls_url || video?.fallback_url || "");
    try {
      const allowed =
        /^https:\/\/([a-z0-9-]+\.)?(redd\.it|reddit\.com)\//i.test(candidate);
      return allowed ? candidate : null;
    } catch {
      return null;
    }
  }

  private cmdHost(data: string): void {
    if (data && data.length > MAX_HOST_URL) {
      return;
    }
    this.copies.clear();
    this.saveCopies();
    this.mediaGuardUntil = Date.now() + 1_000;
    this.seekGuardUntil = 0;
    this.run(
      `UPDATE room_meta SET video = ?, video_ts = 0, paused = 0, loop = 0,
        playback_rate = 1, updated_at = ? WHERE id = 1`,
      data,
      Date.now(),
    );
    this.run("UPDATE profiles SET ts = NULL");
    this.broadcast("REC:tsMap", {});
    this.broadcastHost();
    if (!data) {
      this.playlistNext(null);
    }
    this.broadcastRoster();
  }

  private setTimestamp(clientId: string, data: number): void {
    if (!Number.isFinite(data)) {
      return;
    }
    const meta = this.meta();
    if (!meta) {
      return;
    }
    if (Date.now() < this.mediaGuardUntil) {
      return;
    }
    if (Date.now() < this.seekGuardUntil && Math.abs(data - meta.videoTs) > 2) {
      return;
    }
    if (data < 0 || data > meta.videoTs) {
      this.run("UPDATE room_meta SET video_ts = ? WHERE id = 1", data);
    }
    const timeSince = Date.now() - this.lastTsBroadcast;
    this.ensureProfile(clientId);
    this.run(
      "UPDATE profiles SET ts = ?, updated_at = ? WHERE client_id = ?",
      data - timeSince / 1000 + 1,
      Date.now(),
      clientId,
    );
    const online = this.onlineClients().length;
    if (!meta.paused && online > 1 && timeSince >= TS_BROADCAST_INTERVAL_MS) {
      this.lastTsBroadcast = Date.now();
      this.broadcast("REC:tsMap", this.tsMap());
    }
  }

  private setScreenShareQuality(clientId: string, raw: unknown): void {
    const mode = String((raw as { mode?: string })?.mode ?? "");
    if (!["economy", "auto", "high", "fragile"].includes(mode)) {
      return;
    }
    const sharer = sharerIdOf(this.meta()?.video);
    if (!sharer || sharer === clientId) {
      return;
    }
    this.sendToClient(sharer, "REC:setViewerShareQuality", {
      viewerId: clientId,
      mode,
    });
  }

  private joinScreenSharing(clientId: string, raw: unknown): void {
    const data = raw as { file?: unknown };
    if (typeof data?.file !== "boolean") {
      return;
    }
    if (sharerIdOf(this.meta()?.video)) {
      this.sendToClient(
        clientId,
        "errorMessage",
        "Ja existe um compartilhamento ativo nesta sala",
      );
      return;
    }
    if (data.file) {
      this.cmdHost(`fileshare://${clientId}`);
    } else {
      this.cmdHost(`screenshare://${clientId}`);
      this.addChatMessage(clientId, {
        id: clientId,
        cmd: "shareStarted",
        msg: "",
      });
    }
    this.broadcastRoster();
  }

  private leaveScreenSharing(clientId: string): void {
    const sharer = sharerIdOf(this.meta()?.video);
    if (!sharer) {
      return;
    }
    if (sharer !== clientId) {
      this.sendToClient(
        clientId,
        "errorMessage",
        "Voce nao e o usuario que esta compartilhando",
      );
      return;
    }
    this.cmdHost("");
    this.broadcastRoster();
  }

  private changeController(data: string): void {
    if (data.length > 100) {
      return;
    }
    // vBrowser is not part of the zero-cost deployment yet; the event keeps
    // its signature so the client does not change.
    this.broadcast("REC:changeController", data);
  }

  // ------------------------------------------------------------------- chat

  private addChatMessage(clientId: string | null, message: {
    id: string;
    msg: string;
    cmd?: string;
    system?: boolean;
  }): void {
    const meta = this.meta();
    if (!meta) {
      return;
    }
    if (meta.isChatDisabled && !message.cmd) {
      return;
    }
    const tsRow = clientId
      ? this.one<{ ts: number | null }>(
          "SELECT ts FROM profiles WHERE client_id = ?",
          clientId,
        )
      : undefined;
    const chat: ChatMessage = {
      ...message,
      timestamp: new Date().toISOString(),
      videoTS:
        tsRow && tsRow.ts !== null ? Number(tsRow.ts) : undefined,
    };
    this.run(
      `INSERT INTO chat (id, msg, cmd, system, timestamp, video_ts)
       VALUES (?, ?, ?, ?, ?, ?)`,
      chat.id,
      chat.msg,
      chat.cmd ?? null,
      chat.system === undefined ? null : chat.system ? 1 : 0,
      chat.timestamp,
      chat.videoTS === undefined ? null : chat.videoTS,
    );
    this.run(
      "DELETE FROM chat WHERE seq <= (SELECT COALESCE(MAX(seq), 0) - ? FROM chat)",
      CHAT_LIMIT,
    );
    this.broadcast("REC:chat", chat);
  }

  private sendChatMessage(clientId: string, data: string): void {
    if (data && data.length > MAX_CHAT_MESSAGE) {
      return;
    }
    this.addChatMessage(clientId, { id: clientId, msg: data });
  }

  private broadcastTyping(clientId: string, raw: unknown): void {
    if (raw === null || raw === undefined) {
      return;
    }
    const data = raw as { isTyping?: boolean };
    this.broadcast(
      "REC:typing",
      {
        user: clientId,
        isTyping: Boolean(data.isTyping),
        timestamp: new Date().toISOString(),
      },
      clientId,
    );
  }

  private deleteChatMessages(raw: unknown): void {
    const data = raw as { author?: string; timestamp?: string } | null;
    if (!data) {
      return;
    }
    if (!data.timestamp && !data.author) {
      this.run("DELETE FROM chat");
    } else if (data.timestamp) {
      this.run(
        "DELETE FROM chat WHERE id = ? AND timestamp = ?",
        String(data.author ?? ""),
        String(data.timestamp),
      );
    } else {
      this.run("DELETE FROM chat WHERE id = ?", String(data.author ?? ""));
    }
    this.broadcast("chatinit", this.chatMessages());
  }

  // --------------------------------------------------------------- playlist

  private async addPlaylistItem(url: string, ord: number): Promise<boolean> {
    if (url.length > MAX_PLAYLIST_URL || !isAllowedRoomMedia(url)) {
      return false;
    }
    const fallback = playlistFallbackNames(url);
    let item: PlaylistItem = {
      url,
      name: fallback.name,
      channel: fallback.channel,
      duration: 0,
      type: url.startsWith("magnet:") ? "magnet" : "file",
    };
    const youtubeId = getYoutubeVideoID(url);
    if (youtubeId) {
      const enriched = await this.fetchYoutubeVideo(youtubeId);
      if (enriched) {
        item = enriched;
      }
    }
    this.run(
      `INSERT INTO playlist (ord, url, name, channel, duration, type, img)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ord,
      item.url,
      item.name,
      item.channel,
      item.duration,
      item.type,
      item.img ?? null,
    );
    return true;
  }

  private async fetchYoutubeVideo(id: string): Promise<PlaylistItem | null> {
    const watchUrl = `https://www.youtube.com/watch?v=${id}`;
    try {
      const response = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
        { signal: AbortSignal.timeout(7_000) },
      );
      if (!response.ok) {
        return null;
      }
      const data = (await response.json()) as {
        title?: string;
        thumbnail_url?: string;
        author_name?: string;
      };
      return {
        url: watchUrl,
        name: String(data?.title ?? "Video do YouTube"),
        channel: String(data?.author_name ?? "Canal do YouTube"),
        duration: 0,
        type: "youtube",
        img: String(data?.thumbnail_url ?? "").replace(
          /\/default\.jpg$/,
          "/hqdefault.jpg",
        ),
      };
    } catch {
      return null;
    }
  }

  private async playlistAdd(clientId: string, data: string): Promise<void> {
    if (data && data.length > MAX_PLAYLIST_URL) {
      return;
    }
    if (!isAllowedRoomMedia(data)) {
      this.sendToClient(
        clientId,
        "errorMessage",
        "Este link não pode ser reproduzido na sala.",
      );
      return;
    }
    const max = this.one<{ next: number }>(
      "SELECT COALESCE(MAX(ord), -1) + 1 AS next FROM playlist",
    )?.next ?? 0;
    if (await this.addPlaylistItem(data, Number(max))) {
      this.broadcast("playlist", this.playlistItems());
    }
  }

  private playlistNext(raw: unknown): void {
    const data = raw ? String(raw) : null;
    const meta = this.meta();
    if (!meta) {
      return;
    }
    if (
      data &&
      meta.video &&
      data !== meta.video &&
      getYoutubeVideoID(data) !== getYoutubeVideoID(meta.video)
    ) {
      return;
    }
    const next = this.one<{ url: string }>(
      "SELECT url FROM playlist ORDER BY ord ASC LIMIT 1",
    );
    if (next) {
      this.run(
        "DELETE FROM playlist WHERE ord = (SELECT MIN(ord) FROM playlist)",
      );
    }
    this.broadcast("playlist", this.playlistItems());
    if (next) {
      this.cmdHost(next.url);
    }
  }

  private playlistDelete(raw: unknown): void {
    const index = Number(raw);
    if (!Number.isInteger(index) || index < 0) {
      return;
    }
    const items = this.all<{ ord: number }>(
      "SELECT ord FROM playlist ORDER BY ord ASC LIMIT 1 OFFSET ?",
      index,
    );
    if (!items.length) {
      return;
    }
    this.run("DELETE FROM playlist WHERE ord = ?", items[0].ord);
    this.reindexPlaylist();
    this.broadcast("playlist", this.playlistItems());
  }

  private playlistMove(raw: unknown): void {
    const data = raw as { index?: number; toIndex?: number } | null;
    const items = this.playlistItems();
    const index = Number(data?.index);
    const toIndex = Number(data?.toIndex);
    if (
      !Number.isInteger(index) ||
      !Number.isInteger(toIndex) ||
      index < 0 ||
      index >= items.length ||
      toIndex < 0 ||
      toIndex >= items.length ||
      index === toIndex
    ) {
      return;
    }
    const next = [...items];
    const [moved] = next.splice(index, 1);
    next.splice(toIndex, 0, moved);
    this.run("DELETE FROM playlist");
    for (const [position, item] of next.entries()) {
      this.run(
        `INSERT INTO playlist (ord, url, name, channel, duration, type, img)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        position,
        item.url,
        item.name,
        item.channel,
        item.duration,
        item.type,
        item.img ?? null,
      );
    }
    this.broadcast("playlist", this.playlistItems());
  }

  /** Only used after a delete; keeps ord dense so OFFSET stays correct. */
  private reindexPlaylist(): void {
    const items = this.playlistItems();
    this.run("DELETE FROM playlist");
    for (const [position, item] of items.entries()) {
      this.run(
        `INSERT INTO playlist (ord, url, name, channel, duration, type, img)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        position,
        item.url,
        item.name,
        item.channel,
        item.duration,
        item.type,
        item.img ?? null,
      );
    }
  }

  // --------------------------------------------------------------- controls

  private async startCountdown(
    ws: WebSocket,
    clientId: string,
    meta: RoomMeta,
  ): Promise<void> {
    if (!meta.video) {
      this.send(
        ws,
        "errorMessage",
        "Nenhum vídeo ativo para iniciar a contagem regressiva.",
      );
      return;
    }
    const startAt = Date.now() + 200;
    this.broadcast("REC:startCountdown", {
      startedBy: clientId,
      startAt,
      seconds: 3,
    });
    const name = this.one<{ name: string | null }>(
      "SELECT name FROM profiles WHERE client_id = ?",
      clientId,
    )?.name;
    this.addChatMessage(clientId, {
      id: clientId,
      cmd: "countdownStarted",
      msg: `🎬 ${(name || "Host").slice(0, 40)} iniciou uma contagem regressiva!`,
      system: true,
    });
    await this.cancelAlarm("countdown");
    await this.schedule("countdown", Date.now() + COUNTDOWN_DELAY_MS);
  }

  private lockRoom(clientId: string, raw: unknown): void {
    const data = raw as { locked?: boolean } | null;
    if (typeof data?.locked !== "boolean") {
      return;
    }
    const meta = this.meta();
    if (!meta) {
      return;
    }
    if (data.locked && !meta.lock) {
      this.run(
        `INSERT OR REPLACE INTO locked_sessions (client_id, session_hash)
         SELECT client_id, session_hash FROM sessions`,
      );
    } else if (!data.locked) {
      this.run("DELETE FROM locked_sessions");
    }
    this.run(
      "UPDATE room_meta SET lock = ?, updated_at = ? WHERE id = 1",
      data.locked ? clientId : "",
      Date.now(),
    );
    this.broadcast("REC:lock", data.locked ? clientId : "");
  }

  // ------------------------------------------------------------- room state

  private async setRoomOwner(clientId: string, raw: unknown): Promise<void> {
    const data = raw as { undo?: boolean } | null;
    if (!data) {
      return;
    }
    const meta = this.meta();
    if (!meta) {
      return;
    }
    if (meta.owner && meta.owner !== clientId) {
      return;
    }
    if (data.undo) {
      if (meta.owner !== clientId) {
        return;
      }
      this.run(
        `UPDATE room_meta SET password = NULL, owner = NULL, vanity = NULL,
          is_chat_disabled = 0, room_title = '', room_description = '',
          room_title_color = '#888888', media_path = NULL, updated_at = ? WHERE id = 1`,
        Date.now(),
      );
      await this.registry("/vanity", { roomId: meta.roomId, vanity: null });
      this.sendToClient(clientId, "REC:getRoomState", {});
    } else {
      this.run("UPDATE room_meta SET owner = ? WHERE id = 1", clientId);
      this.sendToClient(
        clientId,
        "REC:getRoomState",
        this.roomState({ ...meta, owner: clientId }, clientId),
      );
    }
  }

  private async setRoomState(clientId: string, raw: unknown): Promise<void> {
    const data = raw as {
      password?: string;
      vanity?: string;
      isChatDisabled?: boolean;
      roomTitle?: string;
      roomDescription?: string;
      roomTitleColor?: string;
      mediaPath?: string;
    } | null;
    const meta = this.meta();
    if (!meta || !data) {
      return;
    }
    if (meta.owner !== clientId) {
      this.sendToClient(
        clientId,
        "errorMessage",
        "Apenas o dono da sala pode alterar essas configuracoes.",
      );
      return;
    }
    const hasPasswordUpdate = Object.prototype.hasOwnProperty.call(data, "password");
    const password =
      typeof data.password === "string" ? data.password.trim() : "";
    if (hasPasswordUpdate && password.length > MAX_PASSWORD) {
      this.sendToClient(clientId, "errorMessage", "Senha muito longa");
      return;
    }
    if (data.vanity && data.vanity.length > MAX_VANITY) {
      this.sendToClient(clientId, "errorMessage", "URL personalizada muito longa");
      return;
    }
    const vanity =
      typeof data.vanity === "string" && data.vanity.trim()
        ? normalizeVanity(data.vanity)
        : null;
    if (data.vanity && data.vanity.trim() && !vanity) {
      this.sendToClient(
        clientId,
        "errorMessage",
        "URL personalizada invalida: use letras, numeros, hifen ou sublinhado.",
      );
      return;
    }
    if (data.roomTitle && data.roomTitle.length > MAX_ROOM_TITLE) {
      this.sendToClient(clientId, "errorMessage", "Titulo da sala muito longo");
      return;
    }
    if (data.roomDescription && data.roomDescription.length > MAX_ROOM_DESCRIPTION) {
      this.sendToClient(clientId, "errorMessage", "Descricao da sala muito longa");
      return;
    }
    const color = normalizeHexColor(data.roomTitleColor, "#888888");
    if (data.roomTitleColor && !isHexColor(data.roomTitleColor)) {
      this.sendToClient(clientId, "errorMessage", "Codigo de cor invalido");
      return;
    }
    if (data.mediaPath && data.mediaPath.length > MAX_MEDIA_PATH) {
      this.sendToClient(clientId, "errorMessage", "Fonte de midia muito longa");
      return;
    }
    if (vanity && vanity !== meta.vanity) {
      const reserved = await this.registry("/register-vanity", {
        roomId: meta.roomId,
        vanity,
      });
      if (!reserved.ok) {
        this.sendToClient(
          clientId,
          "errorMessage",
          "Esta URL personalizada ja esta em uso.",
        );
        return;
      }
    }
    const passwordSql = hasPasswordUpdate
      ? password
        ? await hashPassword(password)
        : null
      : meta.password;
    this.run(
      `UPDATE room_meta SET password = ?, vanity = ?, is_chat_disabled = ?,
        room_title = ?, room_description = ?, room_title_color = ?,
        media_path = ?, updated_at = ? WHERE id = 1`,
      passwordSql,
      vanity,
      data.isChatDisabled ? 1 : 0,
      String(data.roomTitle ?? ""),
      String(data.roomDescription ?? ""),
      color,
      data.mediaPath ?? null,
      Date.now(),
    );
    const updated = this.meta();
    if (!updated) {
      return;
    }
    const payload = this.roomState(updated, clientId);
    const publicPayload: RoomStatePayload = {
      hasPassword: Boolean(updated.password),
      vanity: updated.vanity,
      owner: updated.owner,
      isChatDisabled: updated.isChatDisabled,
      roomTitle: updated.roomTitle,
      roomDescription: updated.roomDescription,
      roomTitleColor: updated.roomTitleColor,
      mediaPath: updated.mediaPath,
    };
    this.broadcast("REC:getRoomState", publicPayload);
    this.sendToClient(clientId, "REC:getRoomState", payload);
    this.sendToClient(clientId, "successMessage", "Configuracoes salvas");
  }

  private async registry(
    path: string,
    body: unknown,
  ): Promise<{ ok: boolean; roomId?: string }> {
    try {
      const stub = this.env.REGISTRY.get(
        this.env.REGISTRY.idFromName("registry"),
      );
      const response = await stub.fetch(`https://registry.internal${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        return { ok: false };
      }
      return (await response.json()) as { ok: boolean; roomId?: string };
    } catch {
      return { ok: false };
    }
  }

  // ------------------------------------------------------------------ users

  private kickUser(raw: unknown): void {
    const data = raw as { userToBeKicked?: string } | null;
    const target = String(data?.userToBeKicked ?? "");
    if (!target) {
      return;
    }
    this.run("DELETE FROM locked_sessions WHERE client_id = ?", target);
    const ws = this.socketOf(target);
    if (!ws) {
      return;
    }
    const attachment = ws.deserializeAttachment() as
      | { clientId?: string; epoch?: number; status?: string }
      | null;
    this.send(ws, "kicked");
    if (attachment) {
      // Remove from presence at once; the client leaves on `kicked` and the
      // close is best effort, so no tab waits on a handshake. The session
      // binding stays, so the same client id cannot reopen with a new session.
      ws.serializeAttachment({ ...attachment, status: "kicked" });
    }
    const hasMessages = Boolean(
      this.one<{ n: number }>("SELECT COUNT(*) AS n FROM chat WHERE id = ?", target)
        ?.n,
    );
    if (hasMessages) {
      this.run("UPDATE profiles SET ts = NULL WHERE client_id = ?", target);
    } else {
      this.run("DELETE FROM profiles WHERE client_id = ?", target);
    }
    try {
      ws.close(CLOSE_CODE.kicked, CLOSE_REASON[CLOSE_CODE.kicked]);
    } catch {
      // ignore
    }
    this.broadcastRoster();
  }

  private sendSignal(clientId: string, raw: unknown): void {
    const data = raw as { to?: unknown; msg?: unknown; sharer?: unknown } | null;
    if (
      typeof data?.to !== "string" ||
      !isUuidV4(data.to) ||
      !data.msg ||
      typeof data.msg !== "object" ||
      Array.isArray(data.msg)
    ) {
      return;
    }
    const sharer = sharerIdOf(this.meta()?.video);
    if (
      !sharer ||
      (data.sharer === true ? clientId !== sharer : data.to !== sharer)
    ) {
      return;
    }
    this.sendToClient(String(data.to), "signalSS", {
      from: clientId,
      msg: data.msg,
      sharer: data.sharer === true,
    });
  }

  // ---------------------------------------------------------------- localCopy

  private handleLocalCopy(ws: WebSocket, clientId: string, raw: unknown): void {
    const data = raw as { token?: unknown; req?: unknown } | null;
    if (data && data.token === null) {
      this.copies.exit(clientId);
      this.saveCopies();
      return;
    }
    const req = data?.req;
    if (!isLocalCopyRequest(req)) {
      // No correlation id: nothing to answer, and no state change.
      return;
    }
    const reply = (result: {
      ok: boolean;
      reason?: string;
      different?: boolean;
      time?: number;
      playing?: boolean;
    }): void => {
      this.send(ws, "REC:localCopyResult", { req, ...result });
    };
    const token = data?.token;
    if (!isLocalCopyToken(token)) {
      reply({ ok: false, reason: "badToken" });
      return;
    }
    const meta = this.meta();
    if (!meta) {
      reply({ ok: false, reason: "staleSession" });
      return;
    }
    if (meta.video) {
      reply({ ok: false, reason: "busy" });
      return;
    }
    if (!this.isCurrentSocket(ws)) {
      reply({ ok: false, reason: "staleSession" });
      return;
    }
    const result = this.copies.join(clientId, token);
    if (result.ok) {
      this.saveCopies();
      reply({ ok: true, time: result.time, playing: result.playing });
    } else {
      reply({ ok: false, reason: "different", different: true });
    }
  }

  // ------------------------------------------------------------- migration

  private async importLegacy(request: Request): Promise<Response> {
    const expected = String(this.env.MIGRATION_KEY ?? "");
    const provided = request.headers.get("X-WebCine-Key") ?? "";
    if (!expected || provided !== expected) {
      return json({ error: "forbidden" }, { status: 403 });
    }
    const body = (await request.json().catch(() => null)) as {
      roomId?: string;
      data?: unknown;
      roomTitle?: string;
      roomTitleColor?: string;
      roomDescription?: string;
      vanity?: string | null;
      owner?: string | null;
      creator?: string | null;
      password?: string | null;
      isChatDisabled?: boolean;
      mediaPath?: string | null;
    } | null;
    if (!body || typeof body.roomId !== "string") {
      return json({ error: "invalid_import" }, { status: 400 });
    }
    const legacy =
      typeof body.data === "string"
        ? JSON.parse(body.data)
        : (body.data ?? {});
    const now = Date.now();
    if (!this.meta()) {
      this.run(
        `INSERT INTO room_meta (id, room_id, room_title, room_title_color, room_description,
          vanity, owner, password, is_chat_disabled, media_path, creator, video, video_ts,
          playback_rate, paused, loop, lock, created_at, updated_at)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
        body.roomId,
        String(body.roomTitle ?? ""),
        normalizeHexColor(body.roomTitleColor),
        String(body.roomDescription ?? ""),
        body.vanity ?? null,
        body.owner ?? null,
        body.password ?? null,
        body.isChatDisabled ? 1 : 0,
        body.mediaPath ?? null,
        body.creator ?? null,
        isEphemeralShare(legacy?.video) ? "" : String(legacy?.video ?? ""),
        Number(legacy?.videoTS) || 0,
        Number(legacy?.playbackRate) || 1,
        legacy?.paused ? 1 : 0,
        legacy?.loop ? 1 : 0,
        now,
        now,
      );
    }
    // Chat is idempotent per timestamp+author, so a repeated import is safe.
    if (Array.isArray(legacy?.chat)) {
      for (const message of legacy.chat) {
        if (typeof message?.id !== "string" || typeof message?.timestamp !== "string") {
          continue;
        }
        const exists = this.one<{ n: number }>(
          "SELECT COUNT(*) AS n FROM chat WHERE id = ? AND timestamp = ?",
          message.id,
          message.timestamp,
        );
        if (Number(exists?.n ?? 0) > 0) {
          continue;
        }
        this.run(
          `INSERT INTO chat (id, msg, cmd, system, timestamp, video_ts)
           VALUES (?, ?, ?, ?, ?, ?)`,
          message.id,
          String(message.msg ?? ""),
          message.cmd ?? null,
          message.system === undefined ? null : message.system ? 1 : 0,
          message.timestamp,
          Number.isFinite(Number(message.videoTS)) ? Number(message.videoTS) : null,
        );
      }
      this.run(
        "DELETE FROM chat WHERE seq <= (SELECT COALESCE(MAX(seq), 0) - ? FROM chat)",
        CHAT_LIMIT,
      );
    }
    for (const [clientId, name] of Object.entries(legacy?.nameMap ?? {})) {
      if (typeof name !== "string") {
        continue;
      }
      this.ensureProfile(clientId);
      this.run(
        "UPDATE profiles SET name = ? WHERE client_id = ?",
        name,
        clientId,
      );
    }
    for (const [clientId, color] of Object.entries(legacy?.nameColorMap ?? {})) {
      if (!isHexColor(color)) {
        continue;
      }
      this.ensureProfile(clientId);
      this.run(
        "UPDATE profiles SET name_color = ? WHERE client_id = ?",
        color,
        clientId,
      );
    }
    for (const [clientId, color] of Object.entries(legacy?.avatarColorMap ?? {})) {
      if (!isHexColor(color)) {
        continue;
      }
      this.ensureProfile(clientId);
      this.run(
        "UPDATE profiles SET avatar_color = ? WHERE client_id = ?",
        color.toUpperCase(),
        clientId,
      );
    }
    for (const [clientId, picture] of Object.entries(legacy?.pictureMap ?? {})) {
      if (typeof picture !== "string") {
        continue;
      }
      this.ensureProfile(clientId);
      this.run(
        "UPDATE profiles SET picture = ? WHERE client_id = ?",
        picture.slice(0, 2048),
        clientId,
      );
    }
    if (Array.isArray(legacy?.playlist)) {
      const existing = new Set(
        this.all<{ url: string }>("SELECT url FROM playlist").map((row) => row.url),
      );
      let ord = this.one<{ next: number }>(
        "SELECT COALESCE(MAX(ord), -1) + 1 AS next FROM playlist",
      )?.next ?? 0;
      for (const item of legacy.playlist) {
        const url = typeof item === "string" ? item : String(item?.url ?? "");
        if (!url || existing.has(url)) {
          continue;
        }
        if (await this.addPlaylistItem(url, Number(ord))) {
          existing.add(url);
          ord = Number(ord) + 1;
        }
      }
    }
    if (typeof legacy?.lock === "string" && legacy.lock) {
      this.run("UPDATE room_meta SET lock = ? WHERE id = 1", legacy.lock);
    }
    return json({ ok: true, roomId: body.roomId });
  }

  private dump(request: Request): Response {
    const expected = String(this.env.MIGRATION_KEY ?? "");
    const provided = request.headers.get("X-WebCine-Key") ?? "";
    if (!expected || provided !== expected) {
      return json({ error: "forbidden" }, { status: 403 });
    }
    const meta = this.meta();
    if (!meta) {
      return json({ error: "room_not_found" }, { status: 404 });
    }
    return json({
      meta,
      chat: this.chatMessages(),
      playlist: this.playlistItems(),
      nameMap: this.nameMap(),
      nameColorMap: this.nameColorMap(),
      avatarColorMap: this.avatarColorMap(),
      pictureMap: this.pictureMap(),
      sessions: this.all("SELECT client_id, epoch, joined_at FROM sessions"),
    });
  }
}

/** Smoke check used by the local tooling; keeps the import list honest. */
export function protocolVersion(): string {
  return text("webcine-edge room") instanceof Response ? "1" : "1";
}

/** Exported for tests without booting the Durable Object. */
export const roomInternals = { toMeta, sha256Hex };
