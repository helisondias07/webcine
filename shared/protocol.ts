/**
 * WebCine wire protocol | owner: server side (Programador Pessoal).
 * The client consumes this file, it does not edit it.
 *
 * Every frame on the WebSocket is `{ t: <event>, d: <body> }` as JSON.
 * `CMD:*` goes client to room, `REC:*` goes room to client, the stray events
 * keep the names the Socket.IO build already used. Same body shapes as
 * `server/room.ts` in the base tree.
 *
 * Confirmation (G1): commands that need an answer carry a per-attempt `req`
 * (16 random bytes, lowercase hex, 32 chars) inside `d`. The room answers the
 * asking socket only with `REC:<name>Result` carrying the same `req`. There is
 * no Socket.IO ack on the new path.
 */

export const ROOM_SOCKET_PATH = "/room/";

/** Client to room. Order and spelling are the contract; nothing may vanish. */
export const CMD_EVENTS = [
  "CMD:askHost",
  // G4: initials colour, independent from the name colour. `""` clears it.
  "CMD:avatarColor",
  "CMD:changeController",
  "CMD:chat",
  "CMD:deleteChatMessages",
  "CMD:getRoomState",
  "CMD:host",
  "CMD:joinScreenShare",
  "CMD:kickUser",
  "CMD:leaveScreenShare",
  "CMD:localCopy",
  "CMD:lock",
  "CMD:loop",
  "CMD:name",
  "CMD:nameColor",
  "CMD:pause",
  "CMD:picture",
  "CMD:play",
  "CMD:playbackRate",
  "CMD:playlistAdd",
  "CMD:playlistDelete",
  "CMD:playlistMove",
  "CMD:playlistNext",
  "CMD:seek",
  "CMD:setRoomOwner",
  "CMD:setRoomState",
  "CMD:setScreenShareQuality",
  "CMD:startCountdown",
  "CMD:ts",
  "CMD:typing",
] as const;

/** Room to client. */
export const REC_EVENTS = [
  // G4: clientId -> "#RRGGBB". Sent after `roster` on the first frame, so an
  // older client keeps seeing the G3 sequence unchanged.
  "REC:avatarColorMap",
  "REC:changeController",
  "REC:chat",
  "REC:getRoomState",
  "REC:host",
  "REC:lock",
  "REC:loop",
  "REC:localCopyResult",
  "REC:nameColorMap",
  "REC:nameMap",
  "REC:pause",
  "REC:pictureMap",
  "REC:play",
  "REC:playbackRate",
  "REC:seek",
  "REC:setViewerShareQuality",
  "REC:startCountdown",
  "REC:tsMap",
  "REC:typing",
] as const;

/** Events that are neither CMD nor REC, kept exactly as they are today. */
export const STRAY_EVENTS = [
  "chatinit",
  "roster",
  "playlist",
  "kicked",
  "SESSION:replaced",
  "signalSS",
  "errorMessage",
  "successMessage",
  // G2 addition: refusal announced before the socket closes, because a close
  // code is not reliably delivered by every runtime. Body: { code, reason }.
  "denied",
] as const;

export type CmdEvent = (typeof CMD_EVENTS)[number];
export type RecEvent = (typeof REC_EVENTS)[number];
export type StrayEvent = (typeof STRAY_EVENTS)[number];
export type ProtocolEvent = CmdEvent | RecEvent | StrayEvent;

export interface WireMessage<T = unknown> {
  t: ProtocolEvent | string;
  d?: T;
}

/** Body of `denied`: the room refused this socket before sending any state. */
export interface DeniedPayload {
  code: number;
  reason: string;
}

/** Body of `CMD:nameColor` and `CMD:avatarColor`: one hex colour. */
export interface ColorPayload {
  value: string;
}

/**
 * Map carried by `REC:nameColorMap` and `REC:avatarColorMap`. A clientId that
 * is not in the avatar map falls back to a colour derived from the id.
 */
export type ColorMap = Record<string, string>;

/**
 * `CMD:name` is plain text, not an object: the client sends the name string
 * itself. The room refuses anything else, so a body like `{ value: "Ana" }`
 * never becomes the literal "[object Object]".
 */
export type NamePayload = string;

export const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
/** The old client caps the name at 40; the wire keeps accepting 50. */
export const MAX_WIRE_NAME = 50;

/**
 * Reads a colour body the same way `CMD:nameColor` is read (a `{ value }`
 * object or a bare string). Returns "#RRGGBB" in uppercase, "" to clear, or
 * null when the body is not a colour at all.
 */
export function readAvatarColor(raw: unknown): string | null {
  const value =
    typeof raw === "string"
      ? raw
      : raw && typeof raw === "object"
        ? (raw as { value?: unknown }).value
        : undefined;
  if (value === "") {
    return "";
  }
  if (typeof value !== "string" || !HEX_COLOR_PATTERN.test(value)) {
    return null;
  }
  return value.toUpperCase();
}

/** 64 KiB is far above any legal body (host URL is capped at 50 000). */
export const MAX_FRAME_CHARS = 64 * 1024;

export const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
export const REQ_PATTERN = /^[0-9a-f]{32}$/;
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV4(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

export function isLocalCopyToken(value: unknown): value is string {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

export function isLocalCopyRequest(value: unknown): value is string {
  return typeof value === "string" && REQ_PATTERN.test(value);
}

/**
 * Server close codes. A browser WebSocket only exposes the code and the
 * reason on `close`; the client maps these codes back to the messages the
 * Socket.IO build produced, so the first attempt costs no extra request.
 */
export const CLOSE_CODE = {
  normal: 1000,
  serverUnavailable: 1013,
  replaced: 4001,
  kicked: 4002,
  sessionInvalid: 4401,
  passwordRequired: 4403,
  roomNotFound: 4404,
  roomFull: 4409,
  roomLocked: 4429,
} as const;

export const CLOSE_REASON: Record<number, string> = {
  [CLOSE_CODE.sessionInvalid]:
    "Sessão inválida. Atualize a página e tente novamente.",
  [CLOSE_CODE.passwordRequired]: "password",
  [CLOSE_CODE.roomNotFound]: "Esta sala não foi encontrada.",
  [CLOSE_CODE.roomLocked]: "Sala trancada. Novas entradas estão bloqueadas.",
  [CLOSE_CODE.roomFull]: "Esta sala atingiu o limite de participantes.",
  [CLOSE_CODE.replaced]: "A sala foi aberta em outra aba.",
  [CLOSE_CODE.kicked]: "Você foi removido da sala.",
  [CLOSE_CODE.serverUnavailable]:
    "Não foi possível conectar à sala. Tente novamente.",
};

export function encodeMessage(
  t: ProtocolEvent | string,
  d?: unknown,
): string {
  return JSON.stringify(d === undefined ? { t } : { t, d });
}

export function decodeMessage(raw: unknown): WireMessage | null {
  if (typeof raw !== "string" || raw.length > MAX_FRAME_CHARS) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  const t = (parsed as WireMessage).t;
  if (typeof t !== "string" || !t) {
    return null;
  }
  return parsed as WireMessage;
}

/** Room ids keep the leading slash the old server used (`/cinema-ana`). */
export function canonicalRoomId(value: unknown): string {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) {
    return "";
  }
  const withoutSlash = raw.replace(/^\/+/, "");
  if (!withoutSlash || withoutSlash.length > 120) {
    return "";
  }
  if (!/^[A-Za-z0-9._-]+$/.test(withoutSlash)) {
    return "";
  }
  return `/${withoutSlash.toLowerCase()}`;
}

export function roomSocketUrl(
  base: string,
  roomId: string,
  clientId: string,
  sessionId: string,
  password?: string,
): string {
  const url = new URL(
    ROOM_SOCKET_PATH + encodeURIComponent(canonicalRoomId(roomId).slice(1)),
    base,
  );
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("clientId", clientId);
  url.searchParams.set("sessionId", sessionId);
  if (password) {
    url.searchParams.set("password", password);
  }
  return url.toString();
}
