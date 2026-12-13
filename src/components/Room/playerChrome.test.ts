import { describe, expect, it } from "vitest";

import { chromeHidden, pinnedByPlayback } from "./playerChrome";

describe("chromeHidden", () => {
  it("shows the controls right after a touch", () => {
    expect(chromeHidden(1000, 1000, { pinned: false })).toBe(false);
  });

  it("hides them after the idle window", () => {
    expect(chromeHidden(1000 + 3200, 1000, { pinned: false })).toBe(true);
  });

  it("keeps them while an action is pending, even past the window", () => {
    expect(chromeHidden(60000, 1000, { pinned: true })).toBe(false);
  });

  it("honours a shorter window where the layout is tight", () => {
    expect(chromeHidden(2000, 1000, { pinned: false, idleMs: 900 })).toBe(true);
    expect(chromeHidden(1500, 1000, { pinned: false, idleMs: 900 })).toBe(false);
  });
});

describe("pinnedByPlayback", () => {
  it("pins while paused or while a notice needs the person", () => {
    expect(pinnedByPlayback(false, false)).toBe(true);
    expect(pinnedByPlayback(true, true)).toBe(true);
    expect(pinnedByPlayback(true, false)).toBe(false);
  });
});
