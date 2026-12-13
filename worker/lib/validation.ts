import { adjectives, nouns, verbs } from "./room-words.ts";

export const ROOM_SLUG_PATTERN = /^[a-z0-9-]{3,80}$/;
export const MAX_HOST_URL = 50_000;
export const MAX_PLAYLIST_URL = 20_000;
export const MAX_NAME = 50;
export const MAX_CHAT_MESSAGE = 10_000;
export const MAX_ROOM_TITLE = 50;
export const MAX_ROOM_DESCRIPTION = 120;
export const MAX_VANITY = 100;
export const MAX_PASSWORD = 100;
export const MAX_MEDIA_PATH = 1_000;
const HEX_COLOR = /^#([0-9a-f]{3}){1,2}$/i;

/** Same NFD/Latin fold the old slugify used in server.ts. */
export function slugify(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-")
    .slice(0, 70);
}

export function normalizeSlug(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const normalized = slugify(value);
  return ROOM_SLUG_PATTERN.test(normalized) ? normalized : "";
}

export function normalizeDisplayName(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().replace(/\s+/g, " ").slice(0, 40);
}

export function normalizeRoomTitle(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.trim().replace(/\s+/g, " ").slice(0, 40);
}

/** Permanent URL handle. Lowercase, no separators, keeps legacy accents. */
export function normalizeVanity(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim().toLowerCase();
  if (!trimmed || trimmed.length > MAX_VANITY) {
    return "";
  }
  if (/[/?#\\\s]/.test(trimmed)) {
    return "";
  }
  return trimmed;
}

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && HEX_COLOR.test(value);
}

export function normalizeHexColor(value: unknown, fallback = "#888888"): string {
  return isHexColor(value) ? value.toUpperCase() : fallback;
}

function pick(list: string[], random: () => number): string {
  return list[Math.floor(random() * list.length)] ?? list[0] ?? "";
}

/** Mirrors server/utils/moniker.ts; single shard, so no shard filter. */
export function makeRoomName(random: () => number = Math.random): string {
  return `${pick(adjectives, random)}-${pick(nouns, random)}-${pick(verbs, random)}`;
}

/**
 * Media the room player may load. Copies server/utils/roomMedia.ts:
 * rejects javascript:, data:, file: and anything that is not http(s),
 * while keeping the internal screenshare:/fileshare:/magnet: schemes.
 */
export function isAllowedRoomMedia(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) {
    return true;
  }
  if (
    trimmed.startsWith("screenshare://") ||
    trimmed.startsWith("fileshare://") ||
    trimmed.startsWith("magnet:")
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function parseHttpUrl(value: string): URL | null {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password || !parsed.hostname) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const YOUTUBE_VIDEO_ID_REGEX =
  /(?:youtube\.com\/(?:[^/]+\/.+\/|(?:v|e(?:mbed)?)\/|.*[?&]v=)|youtu\.be\/)([^"&?/\s]{11})/;

export function getYoutubeVideoID(url: string): string | undefined {
  const match = YOUTUBE_VIDEO_ID_REGEX.exec(url);
  return match?.[1] || undefined;
}

export function isYouTubeUrl(input: string): boolean {
  try {
    const hostname = new URL(input).hostname.toLowerCase();
    return (
      hostname === "youtu.be" ||
      hostname === "youtube.com" ||
      hostname === "www.youtube.com" ||
      hostname === "m.youtube.com" ||
      hostname === "music.youtube.com"
    );
  } catch {
    return false;
  }
}

export function playlistFallbackNames(url: string): {
  name: string;
  channel: string;
} {
  const youtubeVideoId = getYoutubeVideoID(url);
  if (youtubeVideoId) {
    return { name: "Video do YouTube", channel: "YouTube" };
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const pathLeaf = decodeURIComponent(
      parsed.pathname.split("/").filter(Boolean).slice(-1)[0] || "",
    );
    if (host.includes("twitch.tv")) {
      return {
        name: pathLeaf ? `Live da Twitch: ${pathLeaf}` : "Live da Twitch",
        channel: "Twitch",
      };
    }
    return {
      name: pathLeaf || host || "Midia externa",
      channel: host || "Link direto",
    };
  } catch {
    return { name: url, channel: "Link direto" };
  }
}

/** Client ids and session ids are v4 UUIDs on both builds. */
export function isValidUUID(value: string): boolean {
  return /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i.test(
    value,
  );
}

/** Screenshare and fileshare owners are encoded in the video URL. */
export function sharerIdOf(video: string | null | undefined): string {
  const value = String(video ?? "");
  if (value.startsWith("screenshare://")) {
    return value.slice("screenshare://".length).split("@")[0] ?? "";
  }
  if (value.startsWith("fileshare://")) {
    return value.slice("fileshare://".length).split("@")[0] ?? "";
  }
  return "";
}

export function isEphemeralShare(video: string | null | undefined): boolean {
  const value = String(video ?? "");
  return (
    value.startsWith("screenshare://") || value.startsWith("fileshare://")
  );
}
