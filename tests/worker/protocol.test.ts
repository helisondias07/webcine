import { describe, expect, it } from "vitest";
import {
  CLOSE_CODE,
  CLOSE_REASON,
  CMD_EVENTS,
  MAX_FRAME_CHARS,
  REC_EVENTS,
  STRAY_EVENTS,
  canonicalRoomId,
  decodeMessage,
  encodeMessage,
  isLocalCopyRequest,
  isLocalCopyToken,
  isUuidV4,
  readAvatarColor,
  roomSocketUrl,
} from "../../shared/protocol.ts";
import { LocalCopies } from "../../server/localCopies.ts";
import {
  getYoutubeVideoID,
  isAllowedRoomMedia,
  normalizeDisplayName,
  normalizeSlug,
  normalizeVanity,
  sharerIdOf,
} from "../../worker/lib/validation.ts";

const G1_LATE_FINDINGS = [
  "CMD:askHost",
  "CMD:changeController",
  "CMD:chat",
  "CMD:getRoomState",
  "CMD:joinScreenShare",
  "CMD:leaveScreenShare",
  "CMD:lock",
  "CMD:loop",
  "CMD:setScreenShareQuality",
  "CMD:ts",
  "CMD:typing",
];

const G4_EVENTS = ["CMD:avatarColor", "REC:avatarColorMap"];

describe("protocol event lists", () => {
  it("keeps the frozen counts", () => {
    expect(CMD_EVENTS).toHaveLength(30);
    expect(REC_EVENTS).toHaveLength(19);
    expect(STRAY_EVENTS).toHaveLength(9);
  });

  it("carries the two G4 profile events", () => {
    expect(CMD_EVENTS as readonly string[]).toContain("CMD:avatarColor");
    expect(REC_EVENTS as readonly string[]).toContain("REC:avatarColorMap");
    expect(G4_EVENTS).toHaveLength(2);
  });

  it("has no duplicate name in any list", () => {
    const all = [...CMD_EVENTS, ...REC_EVENTS, ...STRAY_EVENTS];
    expect(new Set(all).size).toBe(all.length);
  });

  it("prefixes commands and records, and keeps stray names unprefixed", () => {
    for (const name of CMD_EVENTS) expect(name.startsWith("CMD:")).toBe(true);
    for (const name of REC_EVENTS) expect(name.startsWith("REC:")).toBe(true);
    for (const name of STRAY_EVENTS) {
      expect(name.startsWith("CMD:")).toBe(false);
      expect(name.startsWith("REC:")).toBe(false);
    }
  });

  it("carries the eleven events the first contract missed", () => {
    for (const name of G1_LATE_FINDINGS) {
      expect(CMD_EVENTS as readonly string[]).toContain(name);
    }
  });

  it("carries the local copy answer the client waits for", () => {
    expect(REC_EVENTS as readonly string[]).toContain("REC:localCopyResult");
    expect(CMD_EVENTS as readonly string[]).toContain("CMD:localCopy");
  });
});

describe("avatar colour body (G4)", () => {
  it("accepts a hex object or a bare string and uppercases it", () => {
    expect(readAvatarColor({ value: "#ffaa00" })).toBe("#FFAA00");
    expect(readAvatarColor("#00ff00")).toBe("#00FF00");
  });

  it("accepts an empty value as clear and refuses anything else", () => {
    expect(readAvatarColor({ value: "" })).toBe("");
    expect(readAvatarColor("")).toBe("");
    const bad: unknown[] = [
      "#12345",
      "red",
      "#GGGGGG",
      5,
      {},
      { value: 3 },
      null,
      undefined,
      ["#ffffff"],
    ];
    for (const value of bad) {
      expect(readAvatarColor(value)).toBeNull();
    }
  });
});

describe("wire patterns", () => {
  it("accepts 32 lowercase hex for req and rejects anything else", () => {
    expect(isLocalCopyRequest("0".repeat(32))).toBe(true);
    expect(isLocalCopyRequest("a".repeat(32))).toBe(true);
    expect(isLocalCopyRequest("A".repeat(32))).toBe(false);
    expect(isLocalCopyRequest("a".repeat(31))).toBe(false);
    expect(isLocalCopyRequest("a".repeat(33))).toBe(false);
    expect(isLocalCopyRequest(32)).toBe(false);
  });

  it("accepts 64 lowercase hex for the comparison token", () => {
    expect(isLocalCopyToken("f".repeat(64))).toBe(true);
    expect(isLocalCopyToken("F".repeat(64))).toBe(false);
    expect(isLocalCopyToken("f".repeat(63))).toBe(false);
  });

  it("accepts only v4 character layout for uuids", () => {
    expect(isUuidV4("3f2b8c1e-1111-4222-8333-944455556666")).toBe(true);
    expect(isUuidV4("3f2b8c1e-1111-1222-8333-944455556666")).toBe(false);
    expect(isUuidV4("not-a-uuid")).toBe(false);
  });
});

describe("frame encoding", () => {
  it("omits d when there is no body", () => {
    expect(encodeMessage("REC:pause")).toBe('{"t":"REC:pause"}');
  });

  it("keeps the body under d", () => {
    expect(JSON.parse(encodeMessage("REC:localCopyResult", { req: "x" }))).toEqual(
      { t: "REC:localCopyResult", d: { req: "x" } },
    );
  });

  it("decodes a valid frame and rejects junk", () => {
    expect(decodeMessage('{"t":"roster","d":[]}')).toEqual({ t: "roster", d: [] });
    expect(decodeMessage("nope")).toBeNull();
    expect(decodeMessage("[]")).toBeNull();
    expect(decodeMessage('{"d":1}')).toBeNull();
    expect(decodeMessage(42)).toBeNull();
  });

  it("refuses a frame above the size cap", () => {
    const huge = `{"t":"roster","d":"${"a".repeat(MAX_FRAME_CHARS)}"}`;
    expect(decodeMessage(huge)).toBeNull();
  });
});

describe("room id and socket url", () => {
  it("canonicalises the room id the way the old server did", () => {
    expect(canonicalRoomId("Cinema-Ana")).toBe("/cinema-ana");
    expect(canonicalRoomId("/cinema-ana")).toBe("/cinema-ana");
    expect(canonicalRoomId("//sala_1.x")).toBe("/sala_1.x");
    expect(canonicalRoomId("  ")).toBe("");
    expect(canonicalRoomId("sala com espaco")).toBe("");
    expect(canonicalRoomId("a".repeat(121))).toBe("");
    expect(canonicalRoomId(null)).toBe("");
  });

  it("builds a ws url on the room path with identity params", () => {
    const url = roomSocketUrl("http://127.0.0.1:8787", "Sala-X", "c1", "s1");
    expect(url.startsWith("ws://127.0.0.1:8787/room/sala-x?")).toBe(true);
    expect(url).toContain("clientId=c1");
    expect(url).toContain("sessionId=s1");
    expect(url).not.toContain("password=");
  });

  it("switches to wss on https and adds the password only when given", () => {
    const url = roomSocketUrl("https://cine.example", "/sala", "c", "s", "abc");
    expect(url.startsWith("wss://cine.example/room/sala?")).toBe(true);
    expect(url).toContain("password=abc");
  });
});

describe("close codes", () => {
  it("keeps every code unique and each one explained", () => {
    const codes = Object.values(CLOSE_CODE);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) {
      if (code === CLOSE_CODE.normal) continue;
      expect(typeof CLOSE_REASON[code]).toBe("string");
      expect(CLOSE_REASON[code].length).toBeGreaterThan(0);
    }
  });

  it("keeps the documented reconnection codes stable", () => {
    expect(CLOSE_CODE.sessionInvalid).toBe(4401);
    expect(CLOSE_CODE.passwordRequired).toBe(4403);
    expect(CLOSE_CODE.roomNotFound).toBe(4404);
    expect(CLOSE_CODE.roomFull).toBe(4409);
    expect(CLOSE_CODE.roomLocked).toBe(4429);
    expect(CLOSE_CODE.replaced).toBe(4001);
    expect(CLOSE_CODE.kicked).toBe(4002);
  });
});

describe("room body validation", () => {
  it("slugifies and refuses unsafe slugs", () => {
    expect(normalizeSlug("Sala de Cinema")).toBe("sala-de-cinema");
    expect(normalizeSlug("Ação e Aventura")).toBe("acao-e-aventura");
    expect(normalizeSlug("ab")).toBe("");
    expect(normalizeSlug("com/barra")).toBe("com-barra");
  });

  it("refuses vanities with separators and caps the length", () => {
    expect(normalizeVanity("MinhaSala")).toBe("minhasala");
    expect(normalizeVanity("com espaco")).toBe("");
    expect(normalizeVanity("com/barra")).toBe("");
    expect(normalizeVanity("a".repeat(101))).toBe("");
  });

  it("collapses display names", () => {
    expect(normalizeDisplayName("  Ana   Maria ")).toBe("Ana Maria");
    expect(normalizeDisplayName(3)).toBe("");
  });

  it("allows only http(s) media plus the internal share schemes", () => {
    expect(isAllowedRoomMedia("https://exemplo.com/a.mp4")).toBe(true);
    expect(isAllowedRoomMedia("screenshare://user@1")).toBe(true);
    expect(isAllowedRoomMedia("fileshare://user@2")).toBe(true);
    expect(isAllowedRoomMedia("magnet:?xt=urn:btih:x")).toBe(true);
    expect(isAllowedRoomMedia("javascript:alert(1)")).toBe(false);
    expect(isAllowedRoomMedia("data:text/html,x")).toBe(false);
    expect(isAllowedRoomMedia("file:///c:/x")).toBe(false);
    expect(isAllowedRoomMedia("")).toBe(true);
  });

  it("reads the youtube id and the share owner", () => {
    expect(getYoutubeVideoID("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(getYoutubeVideoID("https://exemplo.com/x")).toBeUndefined();
    expect(sharerIdOf("screenshare://ana@1")).toBe("ana");
    expect(sharerIdOf("fileshare://bia@2")).toBe("bia");
    expect(sharerIdOf("https://exemplo.com/a.mp4")).toBe("");
  });
});

describe("local copy comparison (transport behaviour)", () => {
  it("accepts the first copy and keeps the clock at zero until play", () => {
    let now = 1_000;
    const copies = new LocalCopies(() => now);
    expect(copies.join("a", "a".repeat(64))).toEqual({ ok: true, time: 0, playing: false });
    now = 2_500;
    const second = copies.join("b", "a".repeat(64));
    expect(second.ok).toBe(true);
    expect(second.time).toBe(0);
    expect(second.playing).toBe(false);
  });

  it("refuses a second copy that differs", () => {
    const copies = new LocalCopies(() => 0);
    copies.join("a", "a".repeat(64));
    expect(copies.join("b", "b".repeat(64))).toEqual({ ok: false, different: true });
  });

  it("refuses a malformed token instead of opening the room", () => {
    const copies = new LocalCopies(() => 0);
    expect(copies.join("a", "curto")).toEqual({ ok: false });
  });

  it("keeps one clock, advances on play and freezes on pause", () => {
    let now = 0;
    const copies = new LocalCopies(() => now);
    copies.join("a", "a".repeat(64));
    copies.play();
    now = 4_000;
    expect(copies.join("b", "a".repeat(64))).toEqual({ ok: true, time: 4, playing: true });
    copies.pause();
    now = 9_000;
    expect(copies.join("c", "a".repeat(64))).toEqual({ ok: true, time: 4, playing: false });
    copies.seek(30);
    now = 10_000;
    expect(copies.join("d", "a".repeat(64))).toEqual({ ok: true, time: 30, playing: false });
  });

  it("clears everything when the last peer leaves", () => {
    const copies = new LocalCopies(() => 0);
    copies.join("a", "a".repeat(64));
    copies.play();
    copies.exit("a");
    expect(copies.active).toBe(false);
    expect(copies.join("z", "a".repeat(64))).toEqual({ ok: true, time: 0, playing: false });
  });
});
