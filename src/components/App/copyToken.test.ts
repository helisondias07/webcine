import { describe, expect, it } from "vitest";
import { copyRequestId, localCopyOutcome } from "./copyToken";

describe("copyRequestId", () => {
  it("creates 16 random bytes as 32 lowercase hex characters", () => {
    const first = copyRequestId();
    const second = copyRequestId();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).toMatch(/^[0-9a-f]{32}$/);
    expect(first).not.toBe(second);
  });
});

describe("localCopyOutcome", () => {
  const last = "a".repeat(32);

  it("accepts only the last request", () => {
    expect(localCopyOutcome(last, { req: last, ok: true })).toBe("accepted");
    expect(localCopyOutcome(last, { req: "b".repeat(32), ok: true })).toBe(
      "stale",
    );
    expect(localCopyOutcome(null, { req: last, ok: true })).toBe("stale");
  });

  it("separates a different file from other refusals", () => {
    expect(localCopyOutcome(last, { req: last, ok: false, different: true })).toBe(
      "different",
    );
    expect(localCopyOutcome(last, { req: last, ok: false, reason: "busy" })).toBe(
      "busy",
    );
    expect(
      localCopyOutcome(last, { req: last, ok: false, reason: "staleSession" }),
    ).toBe("staleSession");
    expect(
      localCopyOutcome(last, { req: last, ok: false, reason: "badToken" }),
    ).toBe("badToken");
    expect(localCopyOutcome(last, { req: last, ok: false })).toBe("refused");
  });
});
