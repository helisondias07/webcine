import { describe, expect, it, vi, afterEach } from "vitest";
import {
  ShareAudioDiagnostics,
  classifyLocalAudioChoice,
  classifyShareAudioState,
  volumeNeedsAttention,
} from "./audioDiagnostics";

afterEach(() => {
  vi.useRealTimers();
});

describe("ShareAudioDiagnostics", () => {
  it("records phases since the share start without media or identifiers", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-13T12:00:00Z"));
    const diagnostics = new ShareAudioDiagnostics();
    diagnostics.start("viewer", "direct-peer");
    vi.advanceTimersByTime(500);
    diagnostics.eventOnce("audio-track-arrival", "ontrack");
    vi.advanceTimersByTime(250);
    diagnostics.eventOnce("first-audio-signal", "received-stream");
    vi.advanceTimersByTime(250);
    diagnostics.eventOnce("first-audio-signal", "duplicate");

    const summary = diagnostics.summary();
    expect(summary.role).toBe("viewer");
    expect(summary.path).toBe("direct-peer");
    expect(summary.audioTrackMs).toBe(500);
    expect(summary.firstSignalMs).toBe(750);
    expect(summary.events.map((event) => event.name)).toEqual([
      "share-start",
      "audio-track-arrival",
      "first-audio-signal",
    ]);
    expect(JSON.stringify(summary)).not.toMatch(/https?:|roomMedia|chat/i);
  });

  it("counts play failures and autoplay blocks separately", () => {
    const diagnostics = new ShareAudioDiagnostics();
    diagnostics.start("viewer", "direct-peer");
    diagnostics.note("play-attempt", '{"activateSound":false}');
    diagnostics.note("play-result", "NotAllowedError");
    diagnostics.note("autoplay-blocked", "NotAllowedError");
    diagnostics.note("play-attempt", '{"activateSound":true}');
    diagnostics.note("play-result", "ok");
    const summary = diagnostics.summary();
    expect(summary.playAttempts).toBe(2);
    expect(summary.playFailures).toBe(1);
    expect(summary.autoplayBlocks).toBe(1);
  });

  it("starts a new share with an empty log", () => {
    const diagnostics = new ShareAudioDiagnostics();
    diagnostics.start("host", "direct-peer");
    diagnostics.note("first-frame", "track-unmute");
    diagnostics.start("viewer", "mediasoup-client");
    expect(diagnostics.summary().events).toHaveLength(1);
    expect(diagnostics.summary().events[0].name).toBe("share-start");
    expect(diagnostics.summary().path).toBe("mediasoup-client");
  });
});

describe("classifyLocalAudioChoice", () => {
  it("keeps an explicit mute even if the element was changed elsewhere", () => {
    expect(
      classifyLocalAudioChoice({
        muted: false,
        volume: 1,
        userMuted: true,
        userVolumeZero: false,
      }),
    ).toBe("intentional-muted");
  });

  it("recognises an explicit zero volume", () => {
    expect(
      classifyLocalAudioChoice({
        muted: false,
        volume: 0,
        userMuted: false,
        userVolumeZero: true,
      }),
    ).toBe("intentional-zero");
  });

  it("does not treat an inherited mute as intentional", () => {
    expect(
      classifyLocalAudioChoice({
        muted: true,
        volume: 1,
        userMuted: false,
        userVolumeZero: false,
      }),
    ).toBe("audible");
  });
});

describe("volumeNeedsAttention", () => {
  it("asks for an actionable control when an inherited volume is zero", () => {
    expect(
      volumeNeedsAttention({ muted: false, volume: 0, userVolumeZero: false }),
    ).toBe(true);
  });

  it("keeps a zero the viewer chose without offering to change it", () => {
    expect(
      volumeNeedsAttention({ muted: false, volume: 0, userVolumeZero: true }),
    ).toBe(false);
  });

  it("leaves a chosen partial volume exactly as it is", () => {
    expect(
      volumeNeedsAttention({ muted: false, volume: 0.36, userVolumeZero: false }),
    ).toBe(false);
  });

  it("does not warn while the element is muted", () => {
    expect(
      volumeNeedsAttention({ muted: true, volume: 0, userVolumeZero: false }),
    ).toBe(false);
  });
});

describe("classifyShareAudioState", () => {
  const base = {
    hasLiveAudio: true,
    muted: false,
    volume: 1,
    userMuted: false,
    userVolumeZero: false,
  };

  it("separates an inherited mute from the user's choice", () => {
    expect(classifyShareAudioState({ ...base, muted: true })).toBe(
      "inherited-mute",
    );
    expect(
      classifyShareAudioState({ ...base, muted: true, userMuted: true }),
    ).toBe("intentional-muted");
    expect(
      classifyShareAudioState({ ...base, volume: 0, userVolumeZero: true }),
    ).toBe("intentional-zero");
  });

  it("reports a browser block and a missing track", () => {
    expect(
      classifyShareAudioState({ ...base, lastPlayError: "NotAllowedError" }),
    ).toBe("autoplay-blocked");
    expect(classifyShareAudioState({ ...base, hasLiveAudio: false })).toBe(
      "missing-track",
    );
  });
});
