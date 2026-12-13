import { bytesToHex, hexToBytes, scryptHex, timingSafeEqualHex } from "./scrypt.ts";

/**
 * Password storage for permanent rooms.
 *
 * - New hashes: `pbkdf2$<iterations>$<saltHex>$<digestHex>` (PBKDF2-SHA256).
 * - Legacy hashes from the Node server: `scrypt$<saltHex>$<digestHex>`,
 *   verified here so a migrated room keeps its password working.
 * - Plaintext (very old rows): compared once and upgraded on success.
 */

const PREFIX = "pbkdf2$";
export const PBKDF2_ITERATIONS = 150_000;
const encoder = new TextEncoder();

export function isPasswordHash(value: string): boolean {
  return value.startsWith(PREFIX) || value.startsWith("scrypt$");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const digest = await pbkdf2Digest(password, salt, PBKDF2_ITERATIONS, 32);
  return `${PREFIX}${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(digest)}`;
}

async function pbkdf2Digest(
  password: string,
  salt: Uint8Array,
  iterations: number,
  length: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as unknown as BufferSource,
      iterations,
    },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

export async function verifyPassword(
  password: string,
  stored: string,
): Promise<{ ok: boolean; needsUpgrade: boolean }> {
  if (!stored) {
    return { ok: false, needsUpgrade: false };
  }
  if (stored.startsWith(PREFIX)) {
    const [, iterations, saltHex, digestHex] = stored.split("$");
    const rounds = Number(iterations);
    if (!Number.isFinite(rounds) || rounds < 1_000 || !saltHex || !digestHex) {
      return { ok: false, needsUpgrade: false };
    }
    const digest = await pbkdf2Digest(
      password,
      hexToBytes(saltHex),
      rounds,
      digestHex.length / 2,
    );
    return {
      ok: timingSafeEqualHex(bytesToHex(digest), digestHex),
      needsUpgrade: rounds < PBKDF2_ITERATIONS,
    };
  }
  if (stored.startsWith("scrypt$")) {
    const [, saltHex, digestHex] = stored.split("$");
    if (!saltHex || !digestHex) {
      return { ok: false, needsUpgrade: false };
    }
    const digest = await scryptHex(password, saltHex, digestHex.length / 2);
    const ok = timingSafeEqualHex(digest, digestHex);
    return { ok, needsUpgrade: ok };
  }
  const ok = password === stored;
  return { ok, needsUpgrade: ok };
}
