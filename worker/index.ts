import { RoomDO } from "./room-do.ts";
import { RegistryDO } from "./registry-do.ts";
import type { Env } from "./types.ts";
import {
  allowedOrigins,
  bearerKeyMatches,
  clientIp,
  json,
  methodNotAllowed,
  noContent,
  notFound,
  text,
  withCors,
} from "./lib/http.ts";
import {
  canonicalRoomId,
  isUuidV4,
} from "../shared/protocol.ts";
import {
  normalizeDisplayName,
  normalizeRoomTitle,
  normalizeSlug,
  normalizeVanity,
} from "./lib/validation.ts";

export { RoomDO, RegistryDO };

const DEFAULT_TURN_TTL_SECONDS = 21_600;

interface SurpriseVideoItem {
  id: string;
  url: string;
  title: string;
  channel: string;
  thumbnail: string;
  views: number;
}

const SURPRISE_CATEGORIES: Record<string, { queries: string[]; label: string }> = {
  "tente-nao-rir": {
    queries: [
      "tente não rir brasil",
      "try not to laugh challenge brasil",
      "não rir challenge brasileiro",
    ],
    label: "Tente não rir",
  },
  gaming: {
    queries: [
      "alanzoka gameplay",
      "gaules melhores momentos",
      "cellbit gameplay",
      "jazzghost gameplay",
      "loud gameplay",
    ],
    label: "Gaming",
  },
  "clipe-de-musica": {
    queries: [
      "clipe oficial brasil",
      "música brasileira oficial",
      "top hits brasil clipe",
    ],
    label: "Clipe de música",
  },
  "stand-up": {
    queries: [
      "whindersson nunes stand up completo",
      "thiago ventura stand up",
      "afonso padilha stand up",
      "bruna louise stand up",
      "rafinha bastos stand up",
    ],
    label: "Stand-up",
  },
  documentario: {
    queries: [
      "documentário completo brasil",
      "documentário nacional completo",
      "documentário história do brasil",
      "documentário investigação brasil",
      "documentário natureza brasil",
    ],
    label: "Documentário",
  },
  culinaria: {
    queries: [
      "rita lobo receita",
      "panelinha receita",
      "ana maria braga receitas",
      "tastemade brasil receitas",
      "receita brasileira passo a passo",
    ],
    label: "Culinária",
  },
  "viral-trending": {
    queries: [
      "viral brasil trending",
      "vídeos virais brasileiros",
      "most viral videos 2024 compilation brasil",
    ],
    label: "Viral / Trending",
  },
};

function registryStub(env: Env): DurableObjectStub {
  return env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
}

function roomStub(env: Env, roomId: string): DurableObjectStub {
  return env.ROOMS.get(env.ROOMS.idFromName(roomId));
}

async function registryCall<T>(
  env: Env,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<T | null> {
  try {
    const response = await registryStub(env).fetch(
      `https://registry.internal${path}`,
      init
        ? {
            method: init.method ?? "POST",
            headers: { "Content-Type": "application/json" },
            body: init.body === undefined ? undefined : JSON.stringify(init.body),
          }
        : undefined,
    );
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

async function roomJson<T>(
  env: Env,
  roomId: string,
  path: string,
  init?: RequestInit,
): Promise<T | null> {
  try {
    const response = await roomStub(env, roomId).fetch(
      `https://room.internal${path}`,
      init,
    );
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function normalizeOrigin(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    return "";
  }
  try {
    return new URL(value).origin;
  } catch {
    return "";
  }
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function replaceMeta(
  html: string,
  key: "name" | "property",
  name: string,
  content: string,
): string {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(
    `<meta\\s+${key}="${escapedName}"\\s+content="[^"]*"\\s*/?>`,
    "s",
  );
  return html.replace(
    pattern,
    `<meta ${key}="${name}" content="${escapeHtml(content)}" />`,
  );
}

function upsertMeta(
  html: string,
  key: "name" | "property",
  name: string,
  content: string,
): string {
  const updated = replaceMeta(html, key, name, content);
  if (updated !== html) {
    return updated;
  }
  return html.replace(
    /<\/head>/i,
    `  <meta ${key}="${name}" content="${escapeHtml(content)}" />\n</head>`,
  );
}

async function serveIndexWithPreview(
  request: Request,
  env: Env,
  preview: { title: string; description: string },
): Promise<Response> {
  if (!env.ASSETS) {
    return text("Not found", 404);
  }
  const indexUrl = new URL("/", request.url);
  const indexResponse = await env.ASSETS.fetch(new Request(indexUrl.toString()));
  if (!indexResponse.ok) {
    return text("Not found", 404);
  }
  const origin = new URL(request.url).origin;
  const path = new URL(request.url).pathname;
  const url = `${origin}${path}`;
  const image = `${origin}/og-image.jpg`;
  let html = await indexResponse.text();
  html = html.replace(
    /<title>.*?<\/title>/s,
    `<title>${escapeHtml(preview.title)}</title>`,
  );
  html = replaceMeta(html, "name", "description", preview.description);
  html = replaceMeta(html, "property", "og:title", preview.title);
  html = replaceMeta(html, "property", "og:description", preview.description);
  html = replaceMeta(html, "property", "og:image", image);
  html = replaceMeta(html, "property", "og:url", url);
  html = replaceMeta(html, "name", "twitter:title", preview.title);
  html = replaceMeta(html, "name", "twitter:description", preview.description);
  html = replaceMeta(html, "name", "twitter:image", image);
  html = upsertMeta(html, "name", "robots", "noindex,nofollow");
  html = html.replace(
    /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/,
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
  );
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
    },
  });
}

function cacheHeadersFor(pathname: string): Record<string, string> {
  if (pathname.startsWith("/assets/")) {
    return { "Cache-Control": "public, max-age=31536000, immutable" };
  }
  if (pathname === "/sw.min.js") {
    return {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Service-Worker-Allowed": "/",
    };
  }
  if (
    pathname === "/manifest.webmanifest" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname === "/theme-init.js"
  ) {
    return { "Cache-Control": "public, max-age=0, must-revalidate" };
  }
  if (/\.html$/.test(pathname) || pathname === "/") {
    return { "Cache-Control": "no-cache" };
  }
  if (/\.(png|jpe?g|webp|svg|ico|mp3|webmanifest)$/i.test(pathname)) {
    return { "Cache-Control": "public, max-age=604800" };
  }
  return {};
}

async function serveAsset(request: Request, env: Env): Promise<Response> {
  if (!env.ASSETS) {
    return notFound();
  }
  const url = new URL(request.url);
  const assetResponse = await env.ASSETS.fetch(
    new Request(url.toString(), { method: "GET", headers: request.headers }),
  );
  if (assetResponse.status === 404) {
    if (/\.[a-z0-9]+$/i.test(url.pathname)) {
      return text("Not found", 404);
    }
    return serveIndexWithPreview(request, env, {
      title: "WebCineTV - Sala compartilhada",
      description: "Entre na sala e assista junto com seus amigos em tempo real.",
    });
  }
  const headers = new Headers(assetResponse.headers);
  for (const [key, value] of Object.entries(cacheHeadersFor(url.pathname))) {
    headers.set(key, value);
  }
  return new Response(assetResponse.body, {
    status: assetResponse.status,
    headers,
  });
}

async function createRoom(request: Request, env: Env): Promise<Response> {
  const body = (await request.json().catch(() => null)) as {
    video?: string;
    username?: string;
    roomSlug?: string;
    roomTitle?: string;
  } | null;
  if (!body) {
    return json({ error: "invalid_body" }, { status: 400 });
  }
  const requestedSlug = normalizeSlug(body.roomSlug);
  const displayName = normalizeDisplayName(body.username);
  const roomTitle = normalizeRoomTitle(body.roomTitle);
  const effectiveRoomTitle =
    roomTitle ||
    (displayName ? `Sala de ${displayName}`.slice(0, 40) : "Sala compartilhada");
  const displaySlug = normalizeSlug(displayName);
  const baseRoomSlug =
    requestedSlug || (displaySlug ? `cinema-${displaySlug}` : "cinema-sala");
  const reservation = await registryCall<{ ok: boolean; roomId: string }>(
    env,
    "/reserve",
    { body: { baseSlug: baseRoomSlug } },
  );
  if (!reservation?.roomId) {
    return json({ error: "create_room_failed" }, { status: 500 });
  }
  const roomId = reservation.roomId;
  const created = await roomJson(env, roomId, "/internal/create", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      roomId,
      roomTitle: effectiveRoomTitle,
      roomTitleColor: "#888888",
      video: typeof body.video === "string" ? body.video.trim() : "",
      playlist: [],
    }),
  });
  if (!created) {
    await registryCall(env, "/release", { body: { roomId } });
    return json({ error: "create_room_failed" }, { status: 500 });
  }
  await registryCall(env, "/commit", { body: { roomId } });
  return json({ name: roomId });
}

async function resolveVanity(vanity: string, env: Env): Promise<Response> {
  const normalized = normalizeVanity(vanity);
  if (!normalized) {
    return json(null);
  }
  const found = await registryCall<{ roomId: string | null }>(
    env,
    `/resolve?vanity=${encodeURIComponent(normalized)}`,
    { method: "GET" },
  );
  if (!found?.roomId) {
    return json(null);
  }
  const state = await roomJson<{ roomId: string; vanity: string | null }>(
    env,
    found.roomId,
    "/internal/state",
  );
  if (!state) {
    return json(null);
  }
  return json({ roomId: state.roomId, vanity: state.vanity ?? normalized });
}

async function iceServers(env: Env): Promise<Response> {
  const urls = String(env.TURN_URLS ?? "")
    .split(",")
    .map((url) => url.trim())
    .filter(Boolean);
  const secret = String(env.TURN_SHARED_SECRET ?? "").trim();
  if (!urls.length || !secret) {
    return noContent();
  }
  const ttlSeconds = Math.max(
    60,
    Number(env.TURN_TTL_SECONDS) || DEFAULT_TURN_TTL_SECONDS,
  );
  const username = `${Math.floor(Date.now() / 1000) + ttlSeconds}:webcine`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(username),
  );
  const credential = btoa(
    String.fromCharCode(...new Uint8Array(signature)),
  );
  return new Response(
    JSON.stringify({ iceServers: [{ urls, username, credential }], ttlSeconds }),
    {
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, max-age=300",
      },
    },
  );
}

function mapSearchItem(item: any): {
  channel: string;
  url: string;
  name: string;
  img: string;
  duration: number;
  type: string;
} | null {
  const videoId = String(item?.id?.videoId ?? "");
  if (!videoId) {
    return null;
  }
  const thumbnails = item?.snippet?.thumbnails ?? {};
  const thumb = String(
    thumbnails.high?.url ||
      thumbnails.medium?.url ||
      thumbnails.default?.url ||
      "",
  );
  return {
    channel: String(item?.snippet?.channelTitle ?? ""),
    url: `https://www.youtube.com/watch?v=${videoId}`,
    name: String(item?.snippet?.title ?? ""),
    img: thumb.replace("/default.jpg", "/hqdefault.jpg"),
    duration: 0,
    type: "youtube",
  };
}

function extractJsonObjectAfter(source: string, token: string): string {
  const tokenIndex = source.indexOf(token);
  if (tokenIndex === -1) {
    return "";
  }
  const start = source.indexOf("{", tokenIndex);
  if (start === -1) {
    return "";
  }
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < source.length; i += 1) {
    const char = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  return "";
}

function textFromRuns(input: any): string {
  if (!input) {
    return "";
  }
  if (typeof input.simpleText === "string") {
    return input.simpleText;
  }
  if (Array.isArray(input.runs)) {
    return input.runs.map((run: any) => String(run?.text ?? "")).join("");
  }
  return "";
}

async function searchYoutubeFallback(query: string) {
  const response = await fetch(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
    {
      signal: AbortSignal.timeout(10_000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
      },
    },
  );
  if (!response.ok) {
    return [];
  }
  const html = await response.text();
  const jsonString =
    extractJsonObjectAfter(html, "var ytInitialData =") ||
    extractJsonObjectAfter(html, 'window["ytInitialData"] =');
  if (!jsonString) {
    return [];
  }
  const data = JSON.parse(jsonString);
  const sections =
    data?.contents?.twoColumnSearchResultsRenderer?.primaryContents
      ?.sectionListRenderer?.contents ?? [];
  const results: ReturnType<typeof mapSearchItem>[] = [];
  for (const section of sections) {
    for (const item of section?.itemSectionRenderer?.contents ?? []) {
      const renderer = item?.videoRenderer;
      if (!renderer?.videoId) {
        continue;
      }
      const thumbs = renderer?.thumbnail?.thumbnails ?? [];
      const thumb = String(
        [...thumbs].sort(
          (a: any, b: any) =>
            Number(b?.width ?? 0) * Number(b?.height ?? 0) -
            Number(a?.width ?? 0) * Number(a?.height ?? 0),
        )[0]?.url ?? "",
      );
      results.push({
        channel: textFromRuns(renderer?.ownerText),
        url: `https://www.youtube.com/watch?v=${renderer.videoId}`,
        name: textFromRuns(renderer?.title) || "Video do YouTube",
        img: thumb.replace("/default.jpg", "/hqdefault.jpg"),
        duration: 0,
        type: "youtube",
      });
    }
  }
  return results.filter(Boolean).slice(0, 25);
}

async function searchYoutube(query: string, env: Env) {
  if (!query.trim()) {
    return [];
  }
  const key = String(env.YOUTUBE_API_KEY ?? "").trim();
  if (key) {
    try {
      const response = await fetch(
        `https://www.googleapis.com/youtube/v3/search?key=${encodeURIComponent(
          key,
        )}&part=snippet&type=video&maxResults=25&q=${encodeURIComponent(query)}`,
        { signal: AbortSignal.timeout(12_000) },
      );
      if (response.ok) {
        const data = (await response.json()) as { items?: any[] };
        const items = (data.items ?? []).map(mapSearchItem).filter(Boolean);
        if (items.length) {
          return items;
        }
      }
    } catch {
      // fall through to the public page, same as the Node server did
    }
  }
  try {
    return await searchYoutubeFallback(query);
  } catch {
    return [];
  }
}

async function youtubePlaylist(playlistId: string, env: Env) {
  const key = String(env.YOUTUBE_API_KEY ?? "").trim();
  if (!key) {
    return null;
  }
  try {
    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?key=${encodeURIComponent(
        key,
      )}&part=snippet&maxResults=100&playlistId=${encodeURIComponent(playlistId)}`,
      { signal: AbortSignal.timeout(12_000) },
    );
    if (!response.ok) {
      return null;
    }
    const data = (await response.json()) as { items?: any[] };
    return (data.items ?? []).map((item) => {
      const thumbs = item?.snippet?.thumbnails ?? {};
      const thumb = String(
        thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || "",
      );
      return {
        url: `https://www.youtube.com/watch?v=${item?.snippet?.resourceId?.videoId}`,
        name: String(item?.snippet?.title ?? ""),
        img: thumb.replace("/default.jpg", "/hqdefault.jpg"),
        channel: String(item?.snippet?.channelTitle ?? ""),
        duration: 0,
        type: "youtube",
      };
    });
  } catch {
    return null;
  }
}

function normalizeSurpriseCategory(input: unknown): string {
  const value = String(input ?? "").trim().toLowerCase();
  if (value === "gameplay") {
    return "gaming";
  }
  if (value === "musicas" || value === "música" || value === "musica") {
    return "clipe-de-musica";
  }
  if (value === "aleatorio" || value === "aleatório" || value === "random") {
    const keys = Object.keys(SURPRISE_CATEGORIES);
    return keys[Math.floor(Math.random() * keys.length)];
  }
  if (value in SURPRISE_CATEGORIES) {
    return value;
  }
  return "tente-nao-rir";
}

async function surpriseVideos(rawCategory: unknown, env: Env): Promise<Response> {
  const category = normalizeSurpriseCategory(rawCategory);
  const key = String(env.YOUTUBE_API_KEY ?? "").trim();
  if (!key) {
    return json(
      {
        error: "youtube_not_configured",
        message: "A busca de vídeos está temporariamente indisponível.",
      },
      { status: 503 },
    );
  }
  const config = SURPRISE_CATEGORIES[category];
  const searchResponses = await Promise.all(
    config.queries.map(async (query) => {
      try {
        const response = await fetch(
          `https://www.googleapis.com/youtube/v3/search?key=${encodeURIComponent(
            key,
          )}&part=snippet&type=video&maxResults=12&order=relevance&videoDuration=any&regionCode=BR&relevanceLanguage=pt-BR&safeSearch=moderate&q=${encodeURIComponent(
            query,
          )}`,
          { signal: AbortSignal.timeout(12_000) },
        );
        return response.ok
          ? ((await response.json()) as { items?: any[] }).items ?? []
          : [];
      } catch {
        return [];
      }
    }),
  );
  const ids = Array.from(
    new Set(
      searchResponses
        .flat()
        .map((item: any) => String(item?.id?.videoId ?? ""))
        .filter(Boolean),
    ),
  ).slice(0, 50);
  if (!ids.length) {
    return json({ category, items: [] });
  }
  const videosResponse = await fetch(
    `https://www.googleapis.com/youtube/v3/videos?key=${encodeURIComponent(
      key,
    )}&part=snippet,statistics&maxResults=50&id=${encodeURIComponent(ids.join(","))}`,
    { signal: AbortSignal.timeout(12_000) },
  );
  const videos = videosResponse.ok
    ? (((await videosResponse.json()) as { items?: any[] }).items ?? [])
    : [];
  const items: SurpriseVideoItem[] = videos
    .map((item: any) => {
      const id = String(item?.id ?? "");
      const thumbs = item?.snippet?.thumbnails ?? {};
      return {
        id,
        url: id ? `https://www.youtube.com/watch?v=${id}` : "",
        title: String(item?.snippet?.title ?? ""),
        channel: String(item?.snippet?.channelTitle ?? ""),
        thumbnail: String(
          thumbs.high?.url || thumbs.medium?.url || thumbs.default?.url || "",
        ),
        views: Number(item?.statistics?.viewCount ?? 0),
      };
    })
    .filter((item) => item.id && item.url && item.title);
  return json({ category, items });
}

/**
 * Migration surface. Never linked from the site and inert unless the deploy
 * sets MIGRATION_KEY; the key travels in X-WebCine-Key. One room per call so a
 * failure is isolated and a rerun is idempotent.
 */
async function adminRoom(
  request: Request,
  env: Env,
  path: string,
): Promise<Response> {
  const expected = String(env.MIGRATION_KEY ?? "");
  if (!expected) {
    return notFound();
  }
  if (!bearerKeyMatches(request, expected)) {
    return json({ error: "forbidden" }, { status: 403 });
  }
  if (path === "/admin/dump-room") {
    const roomId = canonicalRoomId(
      new URL(request.url).searchParams.get("roomId") ?? "",
    );
    if (!roomId) {
      return json({ error: "invalid_room" }, { status: 400 });
    }
    const response = await roomStub(env, roomId).fetch(
      "https://room.internal/internal/dump",
      { headers: { "X-WebCine-Key": expected } },
    );
    return new Response(response.body, {
      status: response.status,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }
  const body = (await request.json().catch(() => null)) as {
    roomId?: string;
    vanity?: string | null;
  } | null;
  const roomId = canonicalRoomId(body?.roomId ?? "");
  if (!body || !roomId) {
    return json({ error: "invalid_room" }, { status: 400 });
  }
  const importResponse = await roomStub(env, roomId).fetch(
    "https://room.internal/internal/import",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-WebCine-Key": expected,
      },
      body: JSON.stringify({ ...body, roomId }),
    },
  );
  if (!importResponse.ok) {
    const detail = await importResponse.text();
    return json(
      { error: "import_failed", detail: detail.slice(0, 300) },
      { status: 502 },
    );
  }
  await registryCall(env, "/register-room", { body: { roomId } });
  if (typeof body.vanity === "string" && body.vanity.trim()) {
    await registryCall(env, "/register-vanity", {
      body: { roomId, vanity: body.vanity },
    });
  }
  return json({ ok: true, roomId });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  const origin = request.headers.get("Origin");
  if (origin && (request.method === "POST" || path.startsWith("/room/")) &&
      origin !== url.origin && !allowedOrigins(env).has(normalizeOrigin(origin))) {
    return json({ error: "origin_not_allowed" }, { status: 403 });
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (path === "/ping") {
    if (request.method !== "GET") {
      return methodNotAllowed("GET");
    }
    return json("pong");
  }

  if (path === "/version") {
    if (request.method !== "GET") {
      return methodNotAllowed("GET");
    }
    const revision = String(env.BUILD_REVISION ?? "");
    return new Response(
      JSON.stringify({ revision: /^[\da-f]{40}$/i.test(revision) ? revision : null }),
      {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      },
    );
  }

  if (path === "/webrtc/ice") {
    if (request.method !== "GET") {
      return methodNotAllowed("GET");
    }
    return iceServers(env);
  }

  if (path === "/metadata") {
    const response = json({
      isFreePoolFull: false,
      beta: false,
      streamPath: undefined,
      convertPath: undefined,
    });
    response.headers.set("Cache-Control", "no-store");
    return response;
  }

  if (path === "/createRoom") {
    if (request.method !== "POST") {
      return methodNotAllowed("POST");
    }
    return createRoom(request, env);
  }

  if (path.startsWith("/resolveRoom/")) {
    return resolveVanity(decodeURIComponent(path.slice("/resolveRoom/".length)), env);
  }

  if (path.startsWith("/resolveShard/")) {
    // One shard: the DO routes by name, so the client keeps receiving "".
    return text("");
  }

  if (path === "/youtube") {
    const query = url.searchParams.get("q");
    if (query === null) {
      return json({ error: "query must be a string" }, { status: 500 });
    }
    const items = await searchYoutube(query, env);
    return json(items);
  }

  if (path.startsWith("/youtubePlaylist/")) {
    const id = decodeURIComponent(path.slice("/youtubePlaylist/".length));
    const items = await youtubePlaylist(id, env);
    if (!items) {
      return json({ error: "youtube error" }, { status: 500 });
    }
    return json(items);
  }

  if (path === "/surprise/video") {
    return surpriseVideos(url.searchParams.get("category"), env);
  }

  if (path.startsWith("/surprise/")) {
    return json(
      {
        error: "tmdb_not_configured",
        message:
          "As recomendações de filmes dependem de chaves TMDB/Watchmode e ficam pendentes nesta etapa.",
      },
      { status: 503 },
    );
  }

  if (path === "/stats" || path === "/timeSeries") {
    const key = String(env.STATS_KEY ?? "");
    if (!key || url.searchParams.get("key") !== key) {
      return json({ error: "Access Denied" }, { status: 403 });
    }
    if (path === "/timeSeries") {
      return json([]);
    }
    const stats = await registryCall<{ rooms: number; vanities: number }>(
      env,
      "/stats",
      { method: "GET" },
    );
    return json(stats ?? { rooms: 0, vanities: 0 });
  }

  if (path.startsWith("/health/")) {
    return json({ error: "health_unavailable" }, { status: 503 });
  }

  if (path.startsWith("/proxy/")) {
    return json({ error: "proxy_not_available" }, { status: 404 });
  }

  if (path === "/admin/import-room" || path === "/admin/dump-room") {
    return adminRoom(request, env, path);
  }

  if (
    [
      "/deleteAccount",
      "/listRooms",
      "/deleteRoom",
      "/generateName",
    ].includes(path) ||
    path.startsWith("/roomData/")
  ) {
    return json({ error: "not_found" }, { status: 404 });
  }

  if (path.startsWith("/room/")) {
    const roomId = canonicalRoomId(path.slice("/room/".length));
    if (!roomId) {
      return json({ error: "invalid_room" }, { status: 400 });
    }
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({ error: "upgrade_required" }, { status: 426 });
    }
    const clientId = url.searchParams.get("clientId") ?? "";
    const sessionId = url.searchParams.get("sessionId") ?? "";
    if (!isUuidV4(clientId) || !isUuidV4(sessionId)) {
      return json({ error: "session_invalid" }, { status: 400 });
    }
    // The room object answers 4404 with a real close code when the room was
    // never created; that keeps the first attempt to one round trip.
    return roomStub(env, roomId).fetch(request);
  }

  if (path.startsWith("/watch/")) {
    const roomId = canonicalRoomId(path.slice("/watch/".length));
    const preview = roomId
      ? await roomJson<{ roomTitle: string; roomDescription: string }>(
          env,
          roomId,
          "/internal/preview",
        )
      : null;
    return serveIndexWithPreview(request, env, {
      title: preview?.roomTitle || "WebCineTV - Sala compartilhada",
      description:
        (preview?.roomDescription || "").slice(0, 120) ||
        "Entre na sala e assista junto com seus amigos em tempo real.",
    });
  }

  if (path.startsWith("/r/")) {
    const vanity = normalizeVanity(
      decodeURIComponent(path.slice("/r/".length)),
    );
    const found = vanity
      ? await registryCall<{ roomId: string | null }>(
          env,
          `/resolve?vanity=${encodeURIComponent(vanity)}`,
          { method: "GET" },
        )
      : null;
    const preview = found?.roomId
      ? await roomJson<{ roomTitle: string; roomDescription: string }>(
          env,
          found.roomId,
          "/internal/preview",
        )
      : null;
    return serveIndexWithPreview(request, env, {
      title: preview?.roomTitle || "WebCineTV - Sala compartilhada",
      description:
        (preview?.roomDescription || "").slice(0, 120) ||
        "Entre na sala e assista junto com seus amigos em tempo real.",
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return methodNotAllowed("GET,POST,OPTIONS");
  }
  return serveAsset(request, env);
}

export default {
  async fetch(
    request: Request,
    env: Env,
    _ctx: ExecutionContext,
  ): Promise<Response> {
    try {
      const response = await route(request, env);
      // A 101 carries the upgraded socket; rebuilding it would drop webSocket.
      if (response.status === 101) {
        return response;
      }
      return withCors(response, request, env);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error("[webcine-edge]", message);
      return withCors(
        json({ error: "internal_error" }, { status: 500 }),
        request,
        env,
      );
    }
  },
};
