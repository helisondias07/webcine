import { describe, expect, it } from "vitest";

import { AUDIBLE_LEVEL, resolveAudioState, soundHint } from "./audioState";

const base = {
  playing: true,
  blocked: false,
  muted: false,
  volume: 1,
  touchByPerson: false,
  level: 0.02,
};

describe("resolveAudioState", () => {
  it("keeps an intentional mute apart from an inherited one", () => {
    expect(resolveAudioState({ ...base, muted: true, touchByPerson: true }).kind).toBe(
      "muted-chosen",
    );
    expect(resolveAudioState({ ...base, muted: true }).kind).toBe("muted-inherited");
    expect(resolveAudioState({ ...base, volume: 0, touchByPerson: true }).kind).toBe(
      "muted-chosen",
    );
  });

  it("reports a browser block before anything else", () => {
    expect(resolveAudioState({ ...base, blocked: true }).kind).toBe("blocked");
  });

  it("keeps the person's chosen silence above a browser block, as one state", () => {
    const state = resolveAudioState({
      ...base,
      blocked: true,
      muted: true,
      touchByPerson: true,
    });
    expect(state).toEqual({ kind: "muted-chosen", blockedAlso: true });
    const hint = soundHint(state);
    expect(hint?.action).toBe("help");
    expect(hint?.label).toBe("Som desligado por você");
    expect(hint?.detail?.toLowerCase()).toContain("mantém a sua escolha");
  });

  it("treats a measured silence as silence, not as a connection problem", () => {
    expect(resolveAudioState({ ...base, level: 0 }).kind).toBe("silent");
    expect(resolveAudioState({ ...base, level: AUDIBLE_LEVEL / 2 }).kind).toBe("silent");
    expect(resolveAudioState({ ...base, level: null })).toEqual({
      kind: "playing",
      level: "unknown",
    });
  });

  it("does not call a paused film silent", () => {
    expect(resolveAudioState({ ...base, playing: false }).kind).toBe("idle");
    expect(resolveAudioState({ ...base, idle: true }).kind).toBe("idle");
  });
});

describe("soundHint", () => {
  it("offers Ativar som for an inherited mute without promising a fix", () => {
    const hint = soundHint({ kind: "muted-inherited" });
    expect(hint?.label).toBe("Ativar som");
    expect(hint?.action).toBe("activate");
    expect(hint?.respectsChoice).toBe(false);
  });

  it("respects the person's own mute and says so in words", () => {
    const hint = soundHint({ kind: "muted-chosen" });
    expect(hint?.respectsChoice).toBe(true);
    expect(hint?.detail?.toLowerCase()).toContain("não liga o som sozinho");
  });

  it("keeps a help entry for silence and for missing measurements", () => {
    expect(soundHint({ kind: "silent" })?.label).toBe("Estou sem som");
    expect(soundHint({ kind: "playing", level: "unknown" })?.label).toBe(
      "Áudio não verificado",
    );
    expect(soundHint({ kind: "playing", level: "known" })).toBeNull();
    expect(soundHint({ kind: "idle" })).toBeNull();
  });
});
