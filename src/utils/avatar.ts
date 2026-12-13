/**
 * Initials avatar generated on the device.
 *
 * No external avatar service: the name never leaves the browser, and the same
 * function feeds the chat, the people list and the profile preview.
 */
export function normalizeAvatarColor(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const match = /^#?([0-9a-f]{6})$/i.exec(value.trim());
  return match ? `#${match[1].toUpperCase()}` : "";
}

function firstLetter(word: string): string {
  const match = word.match(/[\p{L}\p{N}]/u);
  return match ? match[0] : (Array.from(word)[0] ?? "");
}

export function initialsFromName(value: string): string {
  const parts = String(value ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) {
    return "?";
  }
  if (parts.length === 1) {
    return Array.from(parts[0]).slice(0, 2).join("").toUpperCase();
  }
  return `${firstLetter(parts[0])}${firstLetter(parts[parts.length - 1])}`.toUpperCase();
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function avatarDataUri(name: string, background = "#A0A0A0"): string {
  const color = normalizeAvatarColor(background) || "#A0A0A0";
  const initials = escapeXml(initialsFromName(name));
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">` +
    `<rect width="256" height="256" rx="128" fill="${color}"/>` +
    `<text x="50%" y="52%" text-anchor="middle" dominant-baseline="middle" ` +
    `font-family="system-ui,-apple-system,'Segoe UI',sans-serif" font-size="104" ` +
    `font-weight="700" fill="#FFFFFF">${initials}</text></svg>`;
  return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}
