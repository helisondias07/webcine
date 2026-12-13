/**
 * scrypt (RFC 7914) implemented on top of WebCrypto PBKDF2-SHA256 plus a
 * pure-JS ROMix. Only needed to verify password hashes the Node server wrote
 * (`scrypt$salt$digest`, N=16384, r=8, p=1, dkLen=64) after a room is moved to
 * the Durable Object store. Workers cannot run Node's scrypt, and a migration
 * that dropped those hashes would lock owners out of password rooms.
 *
 * Cost: about 0.4-0.9 s of CPU in a Worker for the parameters Node used, on a
 * path that only runs when a room has a legacy password. New passwords use
 * PBKDF2 (worker/lib/password.ts) and never touch this file.
 */

const encoder = new TextEncoder();

function rotl(value: number, shift: number): number {
  return (value << shift) | (value >>> (32 - shift));
}

/** Salsa20/8 core over 16 words, in place on x. */
function salsa208(x: Uint32Array): void {
  let x0 = x[0];
  let x1 = x[1];
  let x2 = x[2];
  let x3 = x[3];
  let x4 = x[4];
  let x5 = x[5];
  let x6 = x[6];
  let x7 = x[7];
  let x8 = x[8];
  let x9 = x[9];
  let x10 = x[10];
  let x11 = x[11];
  let x12 = x[12];
  let x13 = x[13];
  let x14 = x[14];
  let x15 = x[15];

  for (let round = 0; round < 8; round += 2) {
    // Column round.
    x4 ^= rotl(x0 + x12, 7);
    x8 ^= rotl(x4 + x0, 9);
    x12 ^= rotl(x8 + x4, 13);
    x0 ^= rotl(x12 + x8, 18);
    x9 ^= rotl(x5 + x1, 7);
    x13 ^= rotl(x9 + x5, 9);
    x1 ^= rotl(x13 + x9, 13);
    x5 ^= rotl(x1 + x13, 18);
    x14 ^= rotl(x10 + x6, 7);
    x2 ^= rotl(x14 + x10, 9);
    x6 ^= rotl(x2 + x14, 13);
    x10 ^= rotl(x6 + x2, 18);
    x3 ^= rotl(x15 + x11, 7);
    x7 ^= rotl(x3 + x15, 9);
    x11 ^= rotl(x7 + x3, 13);
    x15 ^= rotl(x11 + x7, 18);
    // Row round.
    x1 ^= rotl(x0 + x3, 7);
    x2 ^= rotl(x1 + x0, 9);
    x3 ^= rotl(x2 + x1, 13);
    x0 ^= rotl(x3 + x2, 18);
    x6 ^= rotl(x5 + x4, 7);
    x7 ^= rotl(x6 + x5, 9);
    x4 ^= rotl(x7 + x6, 13);
    x5 ^= rotl(x4 + x7, 18);
    x11 ^= rotl(x10 + x9, 7);
    x8 ^= rotl(x11 + x10, 9);
    x9 ^= rotl(x8 + x11, 13);
    x10 ^= rotl(x9 + x8, 18);
    x12 ^= rotl(x15 + x14, 7);
    x13 ^= rotl(x12 + x15, 9);
    x14 ^= rotl(x13 + x12, 13);
    x15 ^= rotl(x14 + x13, 18);
  }

  x[0] += x0;
  x[1] += x1;
  x[2] += x2;
  x[3] += x3;
  x[4] += x4;
  x[5] += x5;
  x[6] += x6;
  x[7] += x7;
  x[8] += x8;
  x[9] += x9;
  x[10] += x10;
  x[11] += x11;
  x[12] += x12;
  x[13] += x13;
  x[14] += x14;
  x[15] += x15;
}

function blockMix(b: Uint32Array, y: Uint32Array, r: number): void {
  const x = new Uint32Array(16);
  x.set(b.subarray((2 * r - 1) * 16, 2 * r * 16));
  for (let i = 0; i < 2 * r; i += 1) {
    for (let word = 0; word < 16; word += 1) {
      x[word] ^= b[i * 16 + word];
    }
    salsa208(x);
    y.set(x, (i % 2 === 0 ? i / 2 : r + (i - 1) / 2) * 16);
  }
}

async function pbkdf2(
  password: Uint8Array,
  salt: Uint8Array,
  iterations: number,
  length: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    password as unknown as BufferSource,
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

export async function scrypt(
  password: Uint8Array,
  salt: Uint8Array,
  options: { N: number; r: number; p: number; dkLen: number },
): Promise<Uint8Array> {
  const { N, r, p, dkLen } = options;
  if (N < 2 || (N & (N - 1)) !== 0) {
    throw new Error("scrypt: N must be a power of two greater than 1");
  }
  const blockBytes = 128 * r;
  const b = await pbkdf2(password, salt, 1, p * blockBytes);
  const v = new Uint32Array((N * blockBytes) / 4);
  const x = new Uint32Array(blockBytes / 4);
  const y = new Uint32Array(blockBytes / 4);

  for (let index = 0; index < p; index += 1) {
    const offset = index * blockBytes;
    for (let word = 0; word < blockBytes / 4; word += 1) {
      const position = offset + word * 4;
      x[word] =
        ((b[position] |
          (b[position + 1] << 8) |
          (b[position + 2] << 16) |
          (b[position + 3] << 24)) >>>
          0);
    }
    for (let i = 0; i < N; i += 1) {
      v.set(x, i * (blockBytes / 4));
      blockMix(x, y, r);
      x.set(y);
    }
    for (let i = 0; i < N; i += 1) {
      const j =
        x[(2 * r - 1) * 16] & (N - 1);
      const base = j * (blockBytes / 4);
      for (let word = 0; word < x.length; word += 1) {
        x[word] ^= v[base + word];
      }
      blockMix(x, y, r);
      x.set(y);
    }
    for (let word = 0; word < x.length; word += 1) {
      const value = x[word];
      const position = offset + word * 4;
      b[position] = value & 0xff;
      b[position + 1] = (value >>> 8) & 0xff;
      b[position + 2] = (value >>> 16) & 0xff;
      b[position + 3] = (value >>> 24) & 0xff;
    }
  }

  return pbkdf2(password, b, 1, dkLen);
}

export async function scryptHex(
  password: string,
  saltHex: string,
  dkLen = 64,
): Promise<string> {
  // The Node server passed the salt as the ASCII text of the hex string
  // (`scryptSync(password, salt, 64)` with salt = randomBytes(16).toString("hex")),
  // so verify with those bytes, not with the decoded hex.
  const salt = encoder.encode(saltHex);
  const digest = await scrypt(encoder.encode(password), salt, {
    N: 16384,
    r: 8,
    p: 1,
    dkLen,
  });
  return bytesToHex(digest);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, "0");
  }
  return out;
}

/** Length-independent, value-constant comparison. */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
