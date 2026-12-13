import { describe, expect, it } from "vitest";
import {
  emptyStreamActivity,
  evaluateStreamActivity,
} from "../App/screenshare/quality";
import { buildShareActivitySample } from "./shareActivity";

const streamA = {} as MediaStream;
const streamB = {} as MediaStream;

describe("buildShareActivitySample", () => {
  it("uses the remote stream and inbound freezes for a receiver", () => {
    const sample = buildShareActivitySample({
      isSender: false,
      localStream: null,
      remoteStream: streamA,
      outboundFramesEncoded: 0,
      inboundFreezeCount: 3,
      roomPaused: false,
    });
    expect(sample.source).toBe(streamA);
    expect(sample.freezeCount).toBe(3);
    expect(sample.noMedia).toBe(false);
  });

  it("never asks a sender for the receiver freeze counter", () => {
    const sample = buildShareActivitySample({
      isSender: true,
      localStream: streamA,
      remoteStream: null,
      outboundFramesEncoded: 120,
      inboundFreezeCount: 4,
      roomPaused: false,
    });
    expect(sample.source).toBe(streamA);
    expect(sample.freezeCount).toBeNull();
    expect(sample.encodedFrames).toBe(120);
    expect(sample.noMedia).toBe(false);
  });

  it("reads a frozen receiver from the freeze counter 0,1,1 (the reproduced defect)", () => {
    let state = emptyStreamActivity();
    const run = (freezeCount: number) => {
      const result = evaluateStreamActivity(
        state,
        buildShareActivitySample({
          isSender: false,
          localStream: null,
          remoteStream: streamA,
          outboundFramesEncoded: 0,
          inboundFreezeCount: freezeCount,
          roomPaused: false,
        }),
      );
      state = result.state;
      return result;
    };

    const first = run(0);
    expect(first.activity).not.toBe("static");
    expect(first.frozen).toBe(false);

    const frozen = run(1);
    expect(frozen.activity).toBe("frozen");
    expect(frozen.frozen).toBe(true);
    expect(frozen.reason).toBe("freeze-count");

    const held = run(1);
    expect(held.frozen).toBe(true);
    expect(held.reason).toBe("freeze-hold");
  });

  it("treats a receiver without a remote stream as real absence of media", () => {
    const result = evaluateStreamActivity(
      emptyStreamActivity(),
      buildShareActivitySample({
        isSender: false,
        localStream: null,
        remoteStream: null,
        outboundFramesEncoded: 0,
        inboundFreezeCount: 0,
        roomPaused: false,
      }),
    );
    expect(result.activity).toBe("static");
    expect(result.reason).toBe("no-media");
    expect(result.frozen).toBe(false);
  });

  it("keeps a real pause distinct from absence", () => {
    const result = evaluateStreamActivity(
      emptyStreamActivity(),
      buildShareActivitySample({
        isSender: false,
        localStream: null,
        remoteStream: streamA,
        outboundFramesEncoded: 0,
        inboundFreezeCount: 0,
        roomPaused: true,
      }),
    );
    expect(result.activity).toBe("static");
    expect(result.reason).toBe("paused");
    expect(result.frozen).toBe(false);
  });

  it("spots a track switch on the receiver instead of carrying a freeze", () => {
    const warm = evaluateStreamActivity(
      emptyStreamActivity(),
      buildShareActivitySample({
        isSender: false,
        localStream: null,
        remoteStream: streamA,
        outboundFramesEncoded: 0,
        inboundFreezeCount: 0,
        roomPaused: false,
      }),
    );
    const frozen = evaluateStreamActivity(
      warm.state,
      buildShareActivitySample({
        isSender: false,
        localStream: null,
        remoteStream: streamA,
        outboundFramesEncoded: 0,
        inboundFreezeCount: 2,
        roomPaused: false,
      }),
    );
    expect(frozen.frozen).toBe(true);
    const switched = evaluateStreamActivity(
      frozen.state,
      buildShareActivitySample({
        isSender: false,
        localStream: null,
        remoteStream: streamB,
        outboundFramesEncoded: 0,
        inboundFreezeCount: 2,
        roomPaused: false,
      }),
    );
    expect(switched.activity).toBe("unknown");
    expect(switched.reason).toBe("switched");
    expect(switched.frozen).toBe(false);
    expect(switched.state.freezeHold).toBe(0);
  });
});
