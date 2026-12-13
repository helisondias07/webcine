import { describe, expect, it } from "vitest";
import { evaluateFragileAuto } from "../App/screenshare/quality";
import {
  isShareAutoEligible,
  readShareWatchEnv,
  shouldConsiderFragileAuto,
  type ShareWatchEnv,
} from "./shareWatch";

function env(overrides: Partial<ShareWatchEnv> = {}): ShareWatchEnv {
  return {
    viewportWidth: 1180,
    viewportHeight: 820,
    screenWidth: 1180,
    screenHeight: 820,
    coarsePointer: false,
    ...overrides,
  };
}

describe("isShareAutoEligible", () => {
  it("includes a phone in portrait and landscape with touch", () => {
    expect(
      isShareAutoEligible(
        env({
          viewportWidth: 390,
          viewportHeight: 844,
          screenWidth: 390,
          screenHeight: 844,
          coarsePointer: true,
        }),
      ),
    ).toBe(true);
    expect(
      isShareAutoEligible(
        env({
          viewportWidth: 844,
          viewportHeight: 390,
          screenWidth: 390,
          screenHeight: 844,
          coarsePointer: true,
        }),
      ),
    ).toBe(true);
  });

  it("includes a large touch tablet at 1024x1366 both ways", () => {
    expect(
      isShareAutoEligible(
        env({
          viewportWidth: 1024,
          viewportHeight: 1366,
          screenWidth: 1024,
          screenHeight: 1366,
          coarsePointer: true,
        }),
      ),
    ).toBe(true);
    expect(
      isShareAutoEligible(
        env({
          viewportWidth: 1366,
          viewportHeight: 1024,
          screenWidth: 1024,
          screenHeight: 1366,
          coarsePointer: true,
        }),
      ),
    ).toBe(true);
  });

  it("keeps the tablet watch layout that already existed", () => {
    expect(isShareAutoEligible(env())).toBe(true);
    expect(
      isShareAutoEligible(env({ viewportWidth: 820, viewportHeight: 1180 })),
    ).toBe(true);
  });

  it("keeps a computer with a fine pointer out", () => {
    expect(
      isShareAutoEligible(
        env({
          viewportWidth: 1920,
          viewportHeight: 1080,
          screenWidth: 1920,
          screenHeight: 1080,
          coarsePointer: false,
        }),
      ),
    ).toBe(false);
    expect(
      isShareAutoEligible(
        env({
          viewportWidth: 1024,
          viewportHeight: 1366,
          screenWidth: 1920,
          screenHeight: 1080,
          coarsePointer: false,
        }),
      ),
    ).toBe(false);
  });
});

describe("shouldConsiderFragileAuto at the point of use", () => {
  it("runs for a guest on Auto watching a share on a phone", () => {
    expect(
      shouldConsiderFragileAuto({
        env: env({
          viewportWidth: 390,
          viewportHeight: 844,
          screenWidth: 390,
          screenHeight: 844,
          coarsePointer: true,
        }),
        hasLocalShare: false,
        playingShare: true,
        qualityMode: "auto",
      }),
    ).toBe(true);
  });

  it("never overrides an explicit quality choice", () => {
    expect(
      shouldConsiderFragileAuto({
        env: env(),
        hasLocalShare: false,
        playingShare: true,
        qualityMode: "fragile",
      }),
    ).toBe(false);
  });

  it("stays out for the sender and without a playing share", () => {
    expect(
      shouldConsiderFragileAuto({
        env: env(),
        hasLocalShare: true,
        playingShare: true,
        qualityMode: "auto",
      }),
    ).toBe(false);
    expect(
      shouldConsiderFragileAuto({
        env: env(),
        hasLocalShare: false,
        playingShare: false,
        qualityMode: "auto",
      }),
    ).toBe(false);
  });

  it("returns to Auto after the link recovers", () => {
    let state = { active: false, weakSamples: 0, cleanSamples: 0 };
    state = evaluateFragileAuto(state, true, true);
    state = evaluateFragileAuto(state, true, true);
    expect(state.active).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      state = evaluateFragileAuto(state, true, false);
    }
    expect(state.active).toBe(false);
  });
});

describe("readShareWatchEnv", () => {
  it("reads viewport, screen and the coarse pointer flag", () => {
    const result = readShareWatchEnv({
      innerWidth: 390,
      innerHeight: 844,
      screen: { width: 390, height: 844 },
      matchMedia: (query: string) => ({ matches: query === "(pointer: coarse)" }),
    });
    expect(result).toEqual({
      viewportWidth: 390,
      viewportHeight: 844,
      screenWidth: 390,
      screenHeight: 844,
      coarsePointer: true,
    });
  });

  it("falls back to the viewport when screen is unavailable", () => {
    const result = readShareWatchEnv({ innerWidth: 800, innerHeight: 600 });
    expect(result.screenWidth).toBe(800);
    expect(result.screenHeight).toBe(600);
    expect(result.coarsePointer).toBe(false);
  });
});
