import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyVideoCodecPreferences,
  emptyStreamActivity,
  evaluateCpuSample,
  evaluateNetworkSample,
  evaluateStreamActivity,
  getAdaptiveProfile,
  getSenderEncoding,
  getShareContentHint,
  getShareQualityProfile,
  evaluateFragileAuto,
  getViewerSenderProfile,
  isTabletWatchLayout,
  normalizeShareQualityMode,
  scaleResolutionToTarget,
  targetEncodeHeight,
  rankVideoCodec,
  sortVideoCodecs,
  type CpuAdaptState,
  type NetworkAdaptState,
  type StreamActivityState,
} from "./quality";

describe("getShareQualityProfile", () => {
  it("uses 1080p/30 at 5 Mbps for a single viewer", () => {
    expect(getShareQualityProfile(1)).toEqual({
      captureWidth: 1920,
      captureHeight: 1080,
      maxFramerate: 30,
      maxBitratePerPeer: 5_000_000,
    });
  });

  it("treats 0 or negative peers as 1", () => {
    expect(getShareQualityProfile(0)).toEqual(getShareQualityProfile(1));
    expect(getShareQualityProfile(-3)).toEqual(getShareQualityProfile(1));
  });

  it("keeps 1080p at 5 Mbps for 2 viewers", () => {
    const p = getShareQualityProfile(2);
    expect(p.maxBitratePerPeer).toBe(5_000_000);
    expect(p.captureHeight).toBe(1080);
  });

  it("keeps 1080p up to 6 viewers, then 720p and 540p/24 as the room grows", () => {
    const p4 = getShareQualityProfile(4);
    expect(p4.maxBitratePerPeer).toBe(3_500_000);
    expect(p4.captureHeight).toBe(1080);
    const p6 = getShareQualityProfile(6);
    expect(p6.maxBitratePerPeer).toBe(3_000_000);
    expect(p6.captureHeight).toBe(1080);
    const p7 = getShareQualityProfile(7);
    expect(p7.captureHeight).toBe(720);
    expect(p7.captureWidth).toBe(1280);
    expect(p7.maxFramerate).toBe(30);
    const p12 = getShareQualityProfile(12);
    expect(p12.maxBitratePerPeer).toBe(1_666_667);
    expect(p12.captureHeight).toBe(720);
    expect(p12.maxFramerate).toBe(30);
    const p14 = getShareQualityProfile(14);
    expect(p14.captureHeight).toBe(540);
    expect(p14.captureWidth).toBe(960);
    expect(p14.maxFramerate).toBe(24);
    const p30 = getShareQualityProfile(30);
    expect(p30.maxBitratePerPeer).toBe(1_200_000);
  });

  it("never goes below the 1.2 Mbps floor and never exceeds the 5 Mbps cap", () => {
    for (let peers = 1; peers <= 50; peers++) {
      const { maxBitratePerPeer } = getShareQualityProfile(peers);
      expect(maxBitratePerPeer).toBeGreaterThanOrEqual(1_200_000);
      expect(maxBitratePerPeer).toBeLessThanOrEqual(5_000_000);
    }
  });
});

describe("getViewerSenderProfile", () => {
  const base = getShareQualityProfile(1);

  it("auto keeps the base profile without downscale", () => {
    expect(getViewerSenderProfile(base, "auto")).toEqual({
      ...base,
      scaleResolutionDownBy: 1,
    });
  });

  it("economy targets 720p/24 with reduced bitrate", () => {
    const p = getViewerSenderProfile(base, "economy");
    expect(p.scaleResolutionDownBy).toBe(1.5);
    expect(p.maxFramerate).toBe(24);
    expect(p.maxBitratePerPeer).toBe(3_000_000);
  });

  it("high targets 1080p/30 with 5-8 Mbps", () => {
    const p = getViewerSenderProfile(base, "high");
    expect(p.scaleResolutionDownBy).toBe(1);
    expect(p.maxFramerate).toBe(30);
    expect(p.maxBitratePerPeer).toBe(6_750_000);
    const big = getViewerSenderProfile(getShareQualityProfile(12), "high");
    expect(big.maxBitratePerPeer).toBe(5_000_000);
  });

  it("does not upscale when the capture is already smaller than the target", () => {
    const small = getShareQualityProfile(14);
    expect(getViewerSenderProfile(small, "high").scaleResolutionDownBy).toBe(1);
  });
});

describe("normalizeShareQualityMode", () => {
  it("accepts known values and falls back to auto", () => {
    expect(normalizeShareQualityMode("economy")).toBe("economy");
    expect(normalizeShareQualityMode("high")).toBe("high");
    expect(normalizeShareQualityMode("auto")).toBe("auto");
    expect(normalizeShareQualityMode("???")).toBe("auto");
    expect(normalizeShareQualityMode(undefined)).toBe("auto");
  });
});

describe("getShareContentHint", () => {
  const track = (displaySurface?: string) => ({
    getSettings: () => ({ displaySurface }),
  });

  it("defaults to motion for every display surface", () => {
    for (const surface of ["browser", "window", "monitor", undefined, "x"]) {
      expect(getShareContentHint(track(surface))).toBe("motion");
    }
  });

  it("is motion when there is no track or getSettings", () => {
    expect(getShareContentHint(undefined)).toBe("motion");
    expect(getShareContentHint({} as any)).toBe("motion");
  });

  it("honors an explicit override", () => {
    expect(getShareContentHint(track("browser"), "detail")).toBe("detail");
  });
});

describe("getAdaptiveProfile / getSenderEncoding", () => {
  const base = getShareQualityProfile(1);

  it("scales bitrate by the network scale and keeps a floor", () => {
    expect(getAdaptiveProfile(base, 1, "motion").maxBitratePerPeer).toBe(5_000_000);
    expect(getAdaptiveProfile(base, 0.5, "motion").maxBitratePerPeer).toBe(2_500_000);
    const tiny = { ...base, maxBitratePerPeer: 1_000_000 };
    expect(getAdaptiveProfile(tiny, 0.4, "motion").maxBitratePerPeer).toBe(700_000);
  });

  it("keeps 30 fps for motion, caps detail at 24 fps on a weak network", () => {
    expect(getAdaptiveProfile(base, 0.5, "motion").maxFramerate).toBe(30);
    expect(getAdaptiveProfile(base, 0.5, "detail").maxFramerate).toBe(24);
    expect(getAdaptiveProfile(base, 0.9, "detail").maxFramerate).toBe(30);
  });

  it("holds resolution on a healthy link for motion and detail", () => {
    const p = getAdaptiveProfile(base, 1, "motion");
    expect(getSenderEncoding(p, 1, "motion").degradationPreference).toBe(
      "maintain-resolution",
    );
    expect(getSenderEncoding(p, 0.9, "motion").degradationPreference).toBe(
      "maintain-resolution",
    );
    expect(getSenderEncoding(p, 1, "detail").degradationPreference).toBe(
      "maintain-resolution",
    );
  });

  it("holds resolution under network or CPU pressure", () => {
    const p = getAdaptiveProfile(base, 1, "motion");
    expect(getSenderEncoding(p, 0.8, "motion").degradationPreference).toBe(
      "maintain-resolution",
    );
    expect(getSenderEncoding(p, 1, "motion", true).degradationPreference).toBe(
      "maintain-resolution",
    );
    expect(getSenderEncoding(p, 0.4, "motion", true).degradationPreference).toBe(
      "maintain-resolution",
    );
  });

  it("never uses maintain-framerate (it made the share blurry)", () => {
    for (const scale of [1, 0.8, 0.6, 0.4]) {
      for (const hint of ["motion", "detail"] as const) {
        for (const cpu of [false, true]) {
          expect(
            getSenderEncoding(base, scale, hint, cpu).degradationPreference,
          ).not.toBe("maintain-framerate");
        }
      }
    }
  });

  it("does not shrink the picture when the network is weak", () => {
    const p = { ...base, scaleResolutionDownBy: 1 };
    expect(getSenderEncoding(p, 1, "motion").scaleResolutionDownBy).toBe(1);
    expect(getSenderEncoding(p, 0.69, "motion").scaleResolutionDownBy).toBe(1);
    expect(getSenderEncoding(p, 0.49, "motion").scaleResolutionDownBy).toBe(1);
    // Bitrate still drops with the network scale, via getAdaptiveProfile.
    expect(getAdaptiveProfile(base, 0.5, "motion").maxBitratePerPeer).toBe(
      2_500_000,
    );
  });

  it("keeps a downscale the caller already set on the profile", () => {
    const p = { ...base, scaleResolutionDownBy: 3 };
    expect(getSenderEncoding(p, 0.4, "motion").scaleResolutionDownBy).toBe(3);
  });
});

describe("scaleResolutionToTarget", () => {
  const base = getShareQualityProfile(1);

  it("encodes 1080p in auto and 720p in economy", () => {
    expect(targetEncodeHeight(base, "auto")).toBe(1080);
    expect(targetEncodeHeight(base, "high")).toBe(1080);
    expect(targetEncodeHeight(base, "economy")).toBe(720);
    expect(targetEncodeHeight(getShareQualityProfile(14), "auto")).toBe(540);
  });

  it("downscales an oversized capture and never upscales", () => {
    expect(scaleResolutionToTarget(1080, 1080)).toBe(1);
    expect(scaleResolutionToTarget(720, 1080)).toBe(1);
    expect(scaleResolutionToTarget(0, 1080)).toBe(1);
    expect(scaleResolutionToTarget(1440, 1080)).toBe(1.33);
    expect(scaleResolutionToTarget(2160, 1080)).toBe(2);
    expect(scaleResolutionToTarget(2160, 720)).toBe(3);
  });
});

describe("evaluateNetworkSample", () => {
  const fresh: NetworkAdaptState = {
    scale: 1,
    constrainedSamples: 0,
    stableSamples: 0,
  };

  it("does not degrade on a single bad sample", () => {
    const r = evaluateNetworkSample(fresh, 0.06, 0.1);
    expect(r.changed).toBe(false);
    expect(r.constrained).toBe(true);
    expect(r.scale).toBe(1);
    expect(r.constrainedSamples).toBe(1);
  });

  it("degrades by 0.1 after two consecutive samples above 5% loss", () => {
    const first = evaluateNetworkSample(fresh, 0.06, 0.1);
    const second = evaluateNetworkSample(first, 0.06, 0.1);
    expect(second.changed).toBe(true);
    expect(second.severe).toBe(false);
    expect(second.scale).toBeCloseTo(0.9);
    expect(second.constrainedSamples).toBe(0);
  });

  it("degrades by 0.2 when loss > 10% or RTT > 700 ms", () => {
    let r = evaluateNetworkSample(fresh, 0.11, 0);
    r = evaluateNetworkSample(r, 0.11, 0);
    expect(r.severe).toBe(true);
    expect(r.scale).toBeCloseTo(0.8);
    let h = evaluateNetworkSample(fresh, 0, 0.8);
    h = evaluateNetworkSample(h, 0, 0.8);
    expect(h.scale).toBeCloseTo(0.8);
  });

  it("treats RTT above 450 ms as constrained (not severe)", () => {
    const r = evaluateNetworkSample(fresh, 0, 0.5);
    expect(r.constrained).toBe(true);
    expect(r.severe).toBe(false);
  });

  it("never goes below the minimum scale", () => {
    let state: NetworkAdaptState = { ...fresh, scale: 0.45 };
    for (let i = 0; i < 10; i++) {
      const r = evaluateNetworkSample(state, 0.5, 0);
      state = r;
    }
    expect(state.scale).toBeCloseTo(0.3);
  });

  it("a good sample resets the constrained streak", () => {
    const bad = evaluateNetworkSample(fresh, 0.06, 0);
    const good = evaluateNetworkSample(bad, 0.01, 0.05);
    expect(good.constrainedSamples).toBe(0);
    const bad2 = evaluateNetworkSample(good, 0.06, 0);
    expect(bad2.changed).toBe(false);
  });

  it("recovers +0.1 only after 5 clean samples", () => {
    let state: NetworkAdaptState = { ...fresh, scale: 0.7 };
    for (let i = 0; i < 4; i++) {
      const r = evaluateNetworkSample(state, 0.01, 0.05);
      expect(r.changed).toBe(false);
      state = r;
    }
    const r = evaluateNetworkSample(state, 0.01, 0.05);
    expect(r.changed).toBe(true);
    expect(r.scale).toBeCloseTo(0.8);
    expect(r.stableSamples).toBe(0);
  });

  it("a sustained freeze or loss settles a 5 Mbps share between 1.2 and 1.5 Mbps without shrinking the picture", () => {
    let state: NetworkAdaptState = { ...fresh };
    for (let i = 0; i < 12; i += 1) {
      state = evaluateNetworkSample(state, 0.25, 0.9, true);
    }
    const adapted = getAdaptiveProfile(getShareQualityProfile(2), state.scale, "motion");
    const encoding = getSenderEncoding(adapted, state.scale, "motion");
    expect(adapted.maxBitratePerPeer).toBeGreaterThanOrEqual(1_200_000);
    expect(adapted.maxBitratePerPeer).toBeLessThanOrEqual(1_500_000);
    expect(adapted.captureHeight).toBe(1080);
    expect(adapted.captureWidth).toBe(1920);
    expect(encoding.scaleResolutionDownBy).toBe(1);
    expect(encoding.degradationPreference).toBe("maintain-resolution");
    expect(encoding.maxBitrate).toBe(adapted.maxBitratePerPeer);
  });

  it("treats a frozen picture as severe even when loss and RTT are clean", () => {
    const first = evaluateNetworkSample(fresh, 0, 0.05, true);
    const second = evaluateNetworkSample(first, 0, 0.05, true);
    expect(second.severe).toBe(true);
    expect(second.scale).toBeLessThan(1);
  });

  it("does not exceed scale 1 when recovering", () => {
    let state: NetworkAdaptState = { ...fresh, scale: 0.98 };
    for (let i = 0; i < 5; i++) {
      state = evaluateNetworkSample(state, 0, 0);
    }
    expect(state.scale).toBe(1);
    const again = evaluateNetworkSample({ ...state, stableSamples: 4 }, 0, 0);
    expect(again.changed).toBe(false);
  });
});

describe("evaluateCpuSample", () => {
  const fresh: CpuAdaptState = {
    constrained: false,
    limitedSamples: 0,
    cleanSamples: 0,
  };

  it("flags CPU pressure only after 3 consecutive cpu-limited samples", () => {
    let s = evaluateCpuSample(fresh, true);
    s = evaluateCpuSample(s, true);
    expect(s.constrained).toBe(false);
    s = evaluateCpuSample(s, true);
    expect(s.constrained).toBe(true);
    expect(s.changed).toBe(true);
  });

  it("a clean sample resets the limited streak", () => {
    let s = evaluateCpuSample(fresh, true);
    s = evaluateCpuSample(s, true);
    s = evaluateCpuSample(s, false);
    s = evaluateCpuSample(s, true);
    expect(s.constrained).toBe(false);
  });

  it("recovers after 15 clean samples", () => {
    let s: CpuAdaptState & { changed?: boolean } = {
      ...fresh,
      constrained: true,
    };
    for (let i = 0; i < 14; i++) {
      s = evaluateCpuSample(s, false);
      expect(s.constrained).toBe(true);
    }
    s = evaluateCpuSample(s, false);
    expect(s.constrained).toBe(false);
    expect(s.changed).toBe(true);
  });
});

describe("rede frágil", () => {
  const base = getShareQualityProfile(2);

  it("keeps 1080p, caps bitrate around 1.5 Mbps and drops to 24 fps", () => {
    const profile = getViewerSenderProfile(base, "fragile");
    expect(normalizeShareQualityMode("fragile")).toBe("fragile");
    expect(profile.captureWidth).toBe(1920);
    expect(profile.captureHeight).toBe(1080);
    expect(profile.scaleResolutionDownBy).toBe(1);
    expect(profile.maxBitratePerPeer).toBeGreaterThanOrEqual(1_200_000);
    expect(profile.maxBitratePerPeer).toBeLessThanOrEqual(1_500_000);
    expect(profile.maxFramerate).toBe(24);
    expect(targetEncodeHeight(base, "fragile")).toBe(1080);
    const encoding = getSenderEncoding(profile, 1, "motion");
    expect(encoding.degradationPreference).toBe("maintain-resolution");
    expect(encoding.scaleResolutionDownBy).toBe(1);
    expect(encoding.maxFramerate).toBe(24);
  });

  it("recognizes tablet watch sizes and ignores phones and desktops", () => {
    expect(isTabletWatchLayout(1180, 820)).toBe(true);
    expect(isTabletWatchLayout(820, 1180)).toBe(true);
    expect(isTabletWatchLayout(1024, 768)).toBe(true);
    expect(isTabletWatchLayout(1920, 1080)).toBe(false);
    expect(isTabletWatchLayout(1366, 768)).toBe(false);
    expect(isTabletWatchLayout(390, 844)).toBe(false);
  });

  it("turns the preset on for a tablet with two weak samples and releases it after a clean stretch", () => {
    const idle = { active: false, weakSamples: 0, cleanSamples: 0 };
    const once = evaluateFragileAuto(idle, true, true);
    expect(once.active).toBe(false);
    const twice = evaluateFragileAuto(once, true, true);
    expect(twice.active).toBe(true);
    expect(twice.changed).toBe(true);
    expect(evaluateFragileAuto(idle, true, false).active).toBe(false);
    expect(evaluateFragileAuto(twice, false, true).active).toBe(false);
    let state = twice;
    for (let i = 0; i < 4; i += 1) {
      state = evaluateFragileAuto(state, true, false);
      expect(state.active).toBe(true);
    }
    state = evaluateFragileAuto(state, true, false);
    expect(state.active).toBe(false);
    expect(state.changed).toBe(true);
  });
});

describe("video codec ordering", () => {
  const codecs = [
    { mimeType: "video/VP8" },
    { mimeType: "video/rtx" },
    { mimeType: "video/VP9", sdpFmtpLine: "profile-id=0" },
    {
      mimeType: "video/H264",
      sdpFmtpLine:
        "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c1f",
    },
    { mimeType: "video/AV1" },
    {
      mimeType: "video/H264",
      sdpFmtpLine:
        "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
    },
    { mimeType: "video/red" },
    { mimeType: "video/foo" },
  ];

  it("ranks constrained-baseline H.264 first, then H.264, VP9, VP8, AV1", () => {
    const ordered = sortVideoCodecs(codecs).map((c) => c.sdpFmtpLine ?? c.mimeType);
    expect(ordered.slice(0, 6)).toEqual([
      "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f",
      "level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640c1f",
      "profile-id=0",
      "video/VP8",
      "video/AV1",
      "video/foo",
    ]);
    expect(ordered.slice(6)).toEqual(["video/rtx", "video/red"]);
  });

  it("is stable and does not mutate its input", () => {
    const copy = JSON.stringify(codecs);
    const a = sortVideoCodecs(codecs);
    expect(JSON.stringify(codecs)).toBe(copy);
    expect(a).toHaveLength(codecs.length);
    const twoH264 = [
      { mimeType: "video/H264", sdpFmtpLine: "a=1" },
      { mimeType: "video/H264", sdpFmtpLine: "a=2" },
    ];
    expect(sortVideoCodecs(twoH264).map((c) => c.sdpFmtpLine)).toEqual([
      "a=1",
      "a=2",
    ]);
  });

  it("ranks unknown mime types between AV1 and the helper codecs", () => {
    expect(rankVideoCodec({ mimeType: "video/foo" })).toBe(5);
    expect(rankVideoCodec({ mimeType: "VIDEO/ULPFEC" })).toBe(6);
  });
});

describe("applyVideoCodecPreferences", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const makeTransceiver = (kind: string) => ({
    sender: { track: { kind } },
    setCodecPreferences: vi.fn(),
  });

  it("applies the sorted list to video transceivers only", () => {
    const caps = {
      codecs: [
        { mimeType: "video/VP8" },
        { mimeType: "video/H264", sdpFmtpLine: "profile-level-id=42e01f" },
      ],
    };
    vi.stubGlobal("RTCRtpSender", { getCapabilities: () => caps });
    const video = makeTransceiver("video");
    const audio = makeTransceiver("audio");
    applyVideoCodecPreferences({
      getTransceivers: () => [video, audio],
    } as unknown as RTCPeerConnection);
    expect(video.setCodecPreferences).toHaveBeenCalledTimes(1);
    expect(video.setCodecPreferences.mock.calls[0][0][0].mimeType).toBe(
      "video/H264",
    );
    expect(audio.setCodecPreferences).not.toHaveBeenCalled();
  });

  it("does nothing (and does not throw) when capabilities are unavailable", () => {
    vi.stubGlobal("RTCRtpSender", {});
    const video = makeTransceiver("video");
    expect(() =>
      applyVideoCodecPreferences({
        getTransceivers: () => [video],
      } as unknown as RTCPeerConnection),
    ).not.toThrow();
    expect(video.setCodecPreferences).not.toHaveBeenCalled();
    vi.stubGlobal("RTCRtpSender", { getCapabilities: () => null });
    applyVideoCodecPreferences({
      getTransceivers: () => [video],
    } as unknown as RTCPeerConnection);
    expect(video.setCodecPreferences).not.toHaveBeenCalled();
  });

  it("swallows errors thrown by setCodecPreferences", () => {
    vi.stubGlobal("RTCRtpSender", {
      getCapabilities: () => ({ codecs: [{ mimeType: "video/VP8" }] }),
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const video = makeTransceiver("video");
    video.setCodecPreferences.mockImplementation(() => {
      throw new Error("unsupported");
    });
    expect(() =>
      applyVideoCodecPreferences({
        getTransceivers: () => [video],
      } as unknown as RTCPeerConnection),
    ).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("does nothing when RTCRtpSender does not exist", () => {
    vi.stubGlobal("RTCRtpSender", undefined);
    expect(() =>
      applyVideoCodecPreferences({
        getTransceivers: () => [],
      } as unknown as RTCPeerConnection),
    ).not.toThrow();
  });
});

// G4: the Direction measured a slide turning into 0.6 in four samples with
// clean loss and 25 ms RTT. These cases pin the new classification.
describe("stream activity (G4)", () => {
  const fresh = (): NetworkAdaptState => ({
    scale: 1,
    constrainedSamples: 0,
    stableSamples: 0,
  });

  // One 2s sample: run the activity classifier and the network rule together.
  const step = (
    activity: StreamActivityState,
    adapt: NetworkAdaptState,
    sample: {
      encodedFrames?: number | null;
      decodedFrames?: number | null;
      freezeCount?: number | null;
      source?: unknown;
      paused?: boolean;
      noMedia?: boolean;
    },
    loss = 0,
    rtt = 0.025,
  ) => {
    const health = evaluateStreamActivity(activity, sample);
    const result = evaluateNetworkSample(adapt, loss, rtt, {
      frozen: health.frozen,
      statsMissing: health.activity === "unknown",
    });
    return {
      activity: health.state,
      activityKind: health.activity,
      reason: health.reason,
      frozen: health.frozen,
      result,
    };
  };

  it("keeps the factor on a static slide (the Direction series)", () => {
    // 01111100000000: one moving sample, five still, the rest moving again.
    const series = "01111100000000";
    let activity = emptyStreamActivity();
    let adapt = fresh();
    let frames = 900;
    let freeze = 0;
    for (let i = 0; i < series.length; i += 1) {
      if (series[i] === "0") {
        frames += 30;
      }
      const out = step(activity, adapt, { encodedFrames: frames, freezeCount: freeze });
      activity = out.activity;
      adapt = out.result;
      expect(out.frozen).toBe(false);
    }
    expect(adapt.scale).toBe(1);
    expect(activity.last).toBe("playing");
  });

  it("does not treat a still counter as a freeze with clean loss and 25 ms RTT", () => {
    let activity = emptyStreamActivity();
    let adapt = fresh();
    let frames = 5_000;
    activity = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }).activity;
    for (let i = 0; i < 8; i += 1) {
      const out = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 });
      activity = out.activity;
      adapt = out.result;
      expect(out.activityKind).toBe("static");
      expect(out.frozen).toBe(false);
    }
    expect(adapt.scale).toBe(1);
  });

  it("ignores a paused file", () => {
    let activity = emptyStreamActivity();
    let adapt = fresh();
    activity = step(activity, adapt, { encodedFrames: 120, freezeCount: 0 }).activity;
    for (let i = 0; i < 6; i += 1) {
      const out = step(activity, adapt, {
        encodedFrames: 120,
        freezeCount: 0,
        paused: true,
      });
      activity = out.activity;
      adapt = out.result;
      expect(out.activityKind).toBe("static");
      expect(out.frozen).toBe(false);
    }
    expect(adapt.scale).toBe(1);
  });

  it("does not read a stream switch as a freeze", () => {
    const first = { id: 1 };
    const second = { id: 2 };
    let activity = emptyStreamActivity();
    activity = step(activity, fresh(), { encodedFrames: 600, freezeCount: 0, source: first }).activity;
    const switched = step(activity, fresh(), {
      encodedFrames: 0,
      freezeCount: 3,
      source: second,
    });
    expect(switched.activityKind).toBe("unknown");
    expect(switched.frozen).toBe(false);
    // The next sample starts clean even though the freeze counter moved.
    const next = step(switched.activity, fresh(), {
      encodedFrames: 0,
      freezeCount: 3,
      source: second,
    });
    expect(next.activityKind).toBe("static");
  });

  it("marks a receiver-confirmed freeze, steps down once and recovers", () => {
    let activity = emptyStreamActivity();
    let adapt = fresh();
    let frames = 400;
    let freeze = 0;
    activity = step(activity, adapt, { encodedFrames: frames, freezeCount: freeze }).activity;
    // Freeze reported and frames stop.
    freeze = 1;
    let out = step(activity, adapt, { encodedFrames: frames, freezeCount: freeze });
    expect(out.frozen).toBe(true);
    expect(out.activityKind).toBe("frozen");
    activity = out.activity;
    adapt = out.result;
    expect(adapt.scale).toBe(1);
    out = step(activity, adapt, { encodedFrames: frames, freezeCount: freeze });
    expect(out.frozen).toBe(true);
    activity = out.activity;
    adapt = out.result;
    expect(adapt.scale).toBeCloseTo(0.8);
    // Sustained stop stays severe but does not keep stepping every sample.
    out = step(activity, adapt, { encodedFrames: frames, freezeCount: freeze });
    activity = out.activity;
    adapt = out.result;
    expect(adapt.scale).toBeCloseTo(0.8);
    // Frames return: five clean samples give the step back.
    for (let i = 0; i < 5; i += 1) {
      frames += 30;
      out = step(activity, adapt, { encodedFrames: frames, freezeCount: freeze });
      activity = out.activity;
      adapt = out.result;
    }
    expect(out.frozen).toBe(false);
    expect(adapt.scale).toBeCloseTo(0.9);
  });

  it("does not step down for a single freeze sample that immediately recovers", () => {
    let activity = emptyStreamActivity();
    let adapt = fresh();
    let frames = 300;
    activity = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }).activity;
    let out = step(activity, adapt, { encodedFrames: frames, freezeCount: 1 });
    expect(out.frozen).toBe(true);
    activity = out.activity;
    adapt = out.result;
    frames += 30;
    out = step(activity, adapt, { encodedFrames: frames, freezeCount: 1 });
    expect(out.frozen).toBe(false);
    expect(out.activityKind).toBe("playing");
    adapt = out.result;
    expect(adapt.scale).toBe(1);
    expect(adapt.constrainedSamples).toBe(0);
  });

  it("still degrades on sustained loss while the picture is still", () => {
    let activity = emptyStreamActivity();
    let adapt = fresh();
    let frames = 700;
    activity = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }).activity;
    let out = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }, 0.15, 0.025);
    activity = out.activity;
    adapt = out.result;
    expect(adapt.scale).toBe(1);
    out = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }, 0.15, 0.025);
    adapt = out.result;
    expect(adapt.scale).toBeCloseTo(0.8);
  });

  it("still degrades on a high RTT while the picture is still", () => {
    let activity = emptyStreamActivity();
    let adapt = fresh();
    let frames = 800;
    activity = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }).activity;
    let out = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }, 0, 0.8);
    activity = out.activity;
    adapt = out.result;
    out = step(activity, adapt, { encodedFrames: frames, freezeCount: 0 }, 0, 0.8);
    adapt = out.result;
    expect(adapt.scale).toBeCloseTo(0.8);
  });

  it("holds the factor when the statistics are missing", () => {
    let activity = emptyStreamActivity();
    let adapt: NetworkAdaptState & { changed?: boolean } = {
      scale: 0.6,
      constrainedSamples: 1,
      stableSamples: 4,
    };
    for (let i = 0; i < 4; i += 1) {
      const out = step(activity, adapt, { encodedFrames: null, freezeCount: null });
      expect(out.activityKind).toBe("unknown");
      expect(out.frozen).toBe(false);
      activity = out.activity;
      adapt = out.result;
      expect(adapt.scale).toBe(0.6);
      expect(adapt.constrainedSamples).toBe(1);
      expect(adapt.stableSamples).toBe(4);
      expect(adapt.changed).toBe(false);
    }
  });

  // Receiver side: the watched stream is remote, so the counters come from
  // inbound-rtp (`framesDecoded` + `freezeCount`), never from the local
  // encoder. A confirmed freeze must read as frozen even if the caller still
  // marks the local side as "no media".
  it("receiver: a remote freeze 0,1,1 is frozen and never no-media", () => {
    const remote = { id: "remote-screen" };
    let activity = emptyStreamActivity();
    let adapt = fresh();
    // The remote picture is arriving; this sample only sets the baseline.
    let out = step(activity, adapt, {
      decodedFrames: 900,
      freezeCount: 0,
      source: remote,
    });
    expect(out.activityKind).toBe("unknown");
    activity = out.activity;

    // freezeCount 0 -> 1 while no new frame is decoded.
    out = step(activity, adapt, {
      decodedFrames: 900,
      freezeCount: 1,
      source: remote,
    });
    expect(out.activityKind).toBe("frozen");
    expect(out.reason).toBe("freeze-count");
    expect(out.frozen).toBe(true);
    expect(out.reason).not.toBe("no-media");
    expect(out.result.scale).toBe(1);
    activity = out.activity;
    adapt = out.result;

    // freezeCount 1 -> 1: the hold keeps the evidence.
    out = step(activity, adapt, {
      decodedFrames: 900,
      freezeCount: 1,
      source: remote,
    });
    expect(out.activityKind).toBe("frozen");
    expect(out.reason).toBe("freeze-hold");
    expect(out.frozen).toBe(true);
    expect(out.reason).not.toBe("no-media");
    expect(out.result.scale).toBeCloseTo(0.8);
    activity = out.activity;
    adapt = out.result;

    // Frames come back: the receiver recovers one step after 5 clean samples.
    for (let i = 0; i < 5; i += 1) {
      out = step(activity, adapt, {
        decodedFrames: 900 + (i + 1) * 30,
        freezeCount: 1,
        source: remote,
      });
      activity = out.activity;
      adapt = out.result;
    }
    expect(out.frozen).toBe(false);
    expect(adapt.scale).toBeCloseTo(0.9);
  });

  it("receiver: a confirmed freeze wins over a no-media flag", () => {
    const remote = { id: "remote-screen" };
    const primed = step(emptyStreamActivity(), fresh(), {
      decodedFrames: 300,
      freezeCount: 0,
      source: remote,
    }).activity;
    const health = evaluateStreamActivity(primed, {
      decodedFrames: 300,
      freezeCount: 1,
      source: remote,
      noMedia: true,
    });
    expect(health.activity).toBe("frozen");
    expect(health.frozen).toBe(true);
    expect(health.reason).toBe("freeze-count");
  });

  it("receiver: a still remote slide stays static and keeps the factor", () => {
    const remote = { id: "remote-slide" };
    let activity = step(emptyStreamActivity(), fresh(), {
      decodedFrames: 1_200,
      freezeCount: 0,
      source: remote,
    }).activity;
    let adapt = fresh();
    for (let i = 0; i < 6; i += 1) {
      const out = step(activity, adapt, {
        decodedFrames: 1_200,
        freezeCount: 0,
        source: remote,
      });
      expect(out.activityKind).toBe("static");
      expect(out.reason).toBe("still");
      expect(out.frozen).toBe(false);
      activity = out.activity;
      adapt = out.result;
    }
    expect(adapt.scale).toBe(1);
  });

  it("receiver: real absence is no-media and genuine frames are playing", () => {
    const remote = { id: "remote-screen" };
    const primed = step(emptyStreamActivity(), fresh(), {
      decodedFrames: 60,
      freezeCount: 0,
      source: remote,
    }).activity;
    const absent = evaluateStreamActivity(primed, {
      source: remote,
      noMedia: true,
    });
    expect(absent.activity).toBe("static");
    expect(absent.reason).toBe("no-media");
    expect(absent.frozen).toBe(false);
    const playing = evaluateStreamActivity(primed, {
      decodedFrames: 120,
      freezeCount: 0,
      source: remote,
    });
    expect(playing.activity).toBe("playing");
    expect(playing.frozen).toBe(false);
  });

  it("receiver: a track switch is not read as a freeze", () => {
    const firstTrack = { id: "track-a" };
    const secondTrack = { id: "track-b" };
    let activity = step(emptyStreamActivity(), fresh(), {
      decodedFrames: 500,
      freezeCount: 0,
      source: firstTrack,
    }).activity;
    const switched = step(activity, fresh(), {
      decodedFrames: 0,
      freezeCount: 2,
      source: secondTrack,
    });
    expect(switched.activityKind).toBe("unknown");
    expect(switched.reason).toBe("switched");
    expect(switched.frozen).toBe(false);
    activity = switched.activity;
    const after = step(activity, fresh(), {
      decodedFrames: 0,
      freezeCount: 2,
      source: secondTrack,
    });
    expect(after.activityKind).toBe("static");
    expect(after.frozen).toBe(false);
  });
});
