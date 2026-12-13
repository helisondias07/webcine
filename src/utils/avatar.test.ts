import { describe, expect, it } from "vitest";
import {
  avatarDataUri,
  initialsFromName,
  normalizeAvatarColor,
} from "./avatar";

describe("initialsFromName", () => {
  it("uses the first and last word", () => {
    expect(initialsFromName("Ana Lima")).toBe("AL");
    expect(initialsFromName("  Ana   Maria  Lima ")).toBe("AL");
  });

  it("uses two letters from a single word and a fallback", () => {
    expect(initialsFromName("ana")).toBe("AN");
    expect(initialsFromName("")).toBe("?");
  });

  it("keeps non-Latin names readable", () => {
    expect(initialsFromName("Óscar Ávila")).toBe("ÓÁ");
  });
});

describe("avatarDataUri", () => {
  it("normalizes and defaults the background", () => {
    expect(normalizeAvatarColor("#a1b2c3")).toBe("#A1B2C3");
    expect(normalizeAvatarColor("A1B2C3")).toBe("#A1B2C3");
    expect(normalizeAvatarColor("red")).toBe("");
    expect(avatarDataUri("Ana Lima", "").startsWith("data:image/svg+xml")).toBe(
      true,
    );
  });

  it("never includes the original name or an external URL", () => {
    const uri = avatarDataUri("Ana <Lima>", "#2D6CDF");
    const decoded = decodeURIComponent(uri);
    expect(decoded).toContain(">AL</text>");
    expect(decoded).not.toContain("Ana");
    expect(decoded).not.toContain("<Lima>");
    expect(decoded).not.toContain("ui-avatars");
    expect(decoded).toContain("#2D6CDF");
  });
});
