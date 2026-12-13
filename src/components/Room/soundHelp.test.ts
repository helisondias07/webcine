import { describe, expect, it } from "vitest";
import {
  canShowSoundHelp,
  shareRoleFor,
  showsCaptureAudioGuidance,
  stageShowsSoundState,
} from "./soundHelp";

const ownerWatching = {
  active: true,
  isSender: false,
  isViewer: true,
  isOwner: true,
};

describe("shareRoleFor", () => {
  it("is idle without a live share", () => {
    expect(
      shareRoleFor({
        active: false,
        isSender: false,
        isViewer: false,
        isOwner: true,
      }),
    ).toBe("idle");
  });

  it("keeps the sender apart from everyone", () => {
    expect(
      shareRoleFor({ active: true, isSender: true, isViewer: false, isOwner: true }),
    ).toBe("sender");
  });

  it("treats the owner watching another person's share as receiver", () => {
    expect(shareRoleFor(ownerWatching)).toBe("receiver");
    expect(canShowSoundHelp(shareRoleFor(ownerWatching))).toBe(true);
    expect(stageShowsSoundState(shareRoleFor(ownerWatching))).toBe(true);
  });

  it("treats whoever locked the room as receiver while they watch", () => {
    const lockedRoom = { ...ownerWatching, active: true };
    expect(shareRoleFor(lockedRoom)).toBe("receiver");
    expect(canShowSoundHelp(shareRoleFor(lockedRoom))).toBe(true);
  });

  it("keeps the owner without playback out of the player notices", () => {
    const ownerNotWatching = { ...ownerWatching, isViewer: false };
    expect(shareRoleFor(ownerNotWatching)).toBe("owner");
    expect(canShowSoundHelp(shareRoleFor(ownerNotWatching))).toBe(false);
    expect(stageShowsSoundState(shareRoleFor(ownerNotWatching))).toBe(false);
  });

  it("gives a regular guest watching the share the receiver role", () => {
    expect(
      shareRoleFor({ active: true, isSender: false, isViewer: true, isOwner: false }),
    ).toBe("receiver");
  });

  it("inverts the roles when the share changes hands", () => {
    const hostWatching = shareRoleFor(ownerWatching);
    const hostSending = shareRoleFor({
      active: true,
      isSender: true,
      isViewer: false,
      isOwner: true,
    });
    expect(hostWatching).toBe("receiver");
    expect(hostSending).toBe("sender");
    expect(canShowSoundHelp(hostWatching)).toBe(true);
    expect(canShowSoundHelp(hostSending)).toBe(false);
  });
});

describe("sound help visibility", () => {
  it("offers help only to the active receiver", () => {
    expect(canShowSoundHelp("receiver")).toBe(true);
    expect(canShowSoundHelp("sender")).toBe(false);
    expect(canShowSoundHelp("owner")).toBe(false);
    expect(canShowSoundHelp("idle")).toBe(false);
  });

  it("hides the playback sound chip for sender and owner", () => {
    expect(stageShowsSoundState("receiver")).toBe(true);
    expect(stageShowsSoundState("idle")).toBe(true);
    expect(stageShowsSoundState("sender")).toBe(false);
    expect(stageShowsSoundState("owner")).toBe(false);
  });

  it("keeps capture guidance for the sender", () => {
    expect(showsCaptureAudioGuidance("sender")).toBe(true);
    expect(showsCaptureAudioGuidance("receiver")).toBe(false);
    expect(showsCaptureAudioGuidance("owner")).toBe(false);
  });
});
