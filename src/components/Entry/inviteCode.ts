/**
 * Accepts what a guest actually has at hand: a full invite link, a link without
 * the protocol, a relative path, the room code alone or the old hash format.
 *
 * The format is preserved: `/r/<alias>` is a permanent room alias and stays on
 * that route (the app resolves the alias to the current room id); `/watch/<id>`
 * and a bare code are room ids. Converting one into the other would send the
 * guest to a different room or to nothing.
 */
export type InviteKind = "watch" | "r";

export type InviteTarget =
  | { ok: true; kind: InviteKind; code: string; path: string }
  | { ok: false; error: string };

/** Same rule as `roomSlugPattern` in server/server.ts: 3 to 80, a-z, 0-9, hífen. */
export const ROOM_CODE = /^[a-z0-9-]{3,80}$/;

const HOST_LINK =
  /^(?:https?:\/\/)?(?:(?:[a-z0-9-]+\.)+[a-z0-9-]+|localhost)(?::\d+)?\/(watch|r)\/([^/?#\s]+)/i;
const PATH_LINK = /^\/(watch|r)\/([^/?#\s]+)/i;

const clean = (value: string) =>
  value
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "")
    .toLowerCase();

const fail = (error: string): InviteTarget => ({ ok: false, error });

export function parseInvite(raw: string): InviteTarget {
  const value = raw.trim();
  if (!value) {
    return fail("Digite o código do convite ou cole o link.");
  }

  const link = value.match(HOST_LINK) ?? value.match(PATH_LINK);
  let kind: InviteKind = "watch";
  let candidate = "";

  if (link) {
    kind = link[1].toLowerCase() === "r" ? "r" : "watch";
    candidate = clean(link[2]);
  } else {
    // Old links carried the room after the hash, with or without a host.
    const hash = value.lastIndexOf("#");
    candidate = clean(hash >= 0 ? value.slice(hash + 1) : value);
  }

  if (!candidate) {
    return fail("O link não tem código de sala. Confira o convite.");
  }
  if (!ROOM_CODE.test(candidate)) {
    return fail(
      "Esse código não parece completo. Use de 3 a 80 letras minúsculas, números ou hífen.",
    );
  }

  return { ok: true, kind, code: candidate, path: `/${kind}/${candidate}` };
}
