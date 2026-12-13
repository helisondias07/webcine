import type { Env } from "../types.ts";

export function json(
  body: unknown,
  init: ResponseInit = {},
): Response {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { ...init, headers });
}

export function text(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function noContent(): Response {
  return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

export function methodNotAllowed(allow: string): Response {
  return json({ error: "method_not_allowed" }, { status: 405, headers: { Allow: allow } });
}

export function notFound(): Response {
  return json({ error: "not_found" }, { status: 404 });
}

function normalizeOrigin(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    return "";
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "";
    }
    return parsed.origin;
  } catch {
    return "";
  }
}

function isLoopbackOrigin(value: string): boolean {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
  } catch {
    return false;
  }
}

export function allowedOrigins(env: Env): Set<string> {
  const list = String(env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);
  const frontend = normalizeOrigin(env.FRONTEND_URL);
  if (frontend) {
    list.push(frontend);
  }
  return new Set(list);
}

/**
 * Same contract as the Express CORS layer: no Origin means same-origin or a
 * non-browser client; with ALLOWED_ORIGINS set only those origins pass; with
 * it unset a dev loopback origin still passes so the vite port keeps working.
 */
export function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  if (!origin) {
    return {};
  }
  const normalized = normalizeOrigin(origin);
  if (!normalized) {
    return {};
  }
  const allowed = allowedOrigins(env);
  const isAllowed =
    allowed.size > 0
      ? allowed.has(normalized)
      : isLoopbackOrigin(normalized) && env.ENVIRONMENT === "development";
  if (!isAllowed) {
    return {};
  }
  return {
    "Access-Control-Allow-Origin": normalized,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,Authorization,X-WebCine-Key",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function withCors(response: Response, request: Request, env: Env): Response {
  const headers = new Headers(response.headers);
  if (headers.get("Content-Type")?.startsWith("text/html")) {
    headers.set("X-Content-Type-Options", "nosniff");
    headers.set("X-Frame-Options", "SAMEORIGIN");
    headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Resource-Policy", "same-origin");
    headers.set("Permissions-Policy", "geolocation=(), payment=(), usb=(), microphone=(self), camera=(self), display-capture=(self), fullscreen=(self), autoplay=(self)");
    headers.set("Content-Security-Policy", "default-src 'self'; base-uri 'self'; frame-ancestors 'self'; object-src 'none'; script-src 'self' 'unsafe-inline' https://www.googletagmanager.com https://www.youtube.com https://apis.google.com; connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://cdn.jsdelivr.net https://*.googleapis.com https://*.redd.it ws: wss:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; font-src 'self' data: https:; media-src 'self' blob: https:; worker-src 'self' blob:");
  }
  for (const [key, value] of Object.entries(corsHeaders(request, env))) {
    headers.set(key, value);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function clientIp(request: Request): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Real-IP") ||
    (request.headers.get("X-Forwarded-For") || "").split(",")[0]?.trim() ||
    "unknown"
  );
}

export function bearerKeyMatches(request: Request, expected: string): boolean {
  const provided =
    request.headers.get("X-WebCine-Key") ||
    (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!expected || !provided) {
    return false;
  }
  let diff = expected.length ^ provided.length;
  const length = Math.max(expected.length, provided.length);
  for (let i = 0; i < length; i += 1) {
    diff |= (expected.charCodeAt(i) || 0) ^ (provided.charCodeAt(i) || 0);
  }
  return diff === 0;
}
