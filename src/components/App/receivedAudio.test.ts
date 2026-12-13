import { describe, expect, it } from "vitest";
import {
  RECEIVED_QUIET_GRACE_MS,
  nextReceivedAudioSignal,
} from "./receivedAudio";

describe("nextReceivedAudioSignal", () => {
  it("stays unknown until a real measurement exists", () => {
    expect(nextReceivedAudioSignal("unknown", null, 0)).toBe("unknown");
    expect(nextReceivedAudioSignal("unknown", 0, 0)).toBe("unknown");
    expect(nextReceivedAudioSignal("unknown", 0, 900)).toBe("unknown");
  });

  it("confirms reception only when the meter rises", () => {
    expect(nextReceivedAudioSignal("unknown", 0.02, 0)).toBe("audible");
    expect(nextReceivedAudioSignal("audible", 0.35, 0)).toBe("audible");
  });

  it("calls a real silence silent after the grace window", () => {
    expect(
      nextReceivedAudioSignal("audible", 0, RECEIVED_QUIET_GRACE_MS),
    ).toBe("silent");
    expect(nextReceivedAudioSignal("unknown", 0, RECEIVED_QUIET_GRACE_MS)).toBe(
      "silent",
    );
  });

  it("keeps audible through a short gap and can return to audible", () => {
    expect(nextReceivedAudioSignal("audible", 0, 500)).toBe("audible");
    expect(nextReceivedAudioSignal("silent", 0.02, 0)).toBe("audible");
  });
});
