import { isTabletWatchLayout } from "../App/screenshare/quality";
import { shouldUseTouchLayout } from "../../utils/touchLayout";

/**
 * Who may let Auto adapt the share for a weak link.
 *
 * `isTabletWatchLayout` alone left out a phone (390x844, short side under 700)
 * and a large tablet (1024x1366, long side over 1280). Phones and touch-first
 * tablets already have their own layout rule, so the eligibility combines the
 * two instead of inventing a third one. A desktop window with a fine pointer
 * stays out; an explicit quality choice is never touched here.
 */
export type ShareWatchEnv = {
  viewportWidth: number;
  viewportHeight: number;
  screenWidth: number;
  screenHeight: number;
  coarsePointer: boolean;
};

type WatchWindow = {
  innerWidth: number;
  innerHeight: number;
  screen?: { width?: number; height?: number };
  matchMedia?: (query: string) => { matches: boolean } | undefined;
};

export function readShareWatchEnv(win: WatchWindow): ShareWatchEnv {
  return {
    viewportWidth: win.innerWidth,
    viewportHeight: win.innerHeight,
    screenWidth: win.screen?.width ?? win.innerWidth,
    screenHeight: win.screen?.height ?? win.innerHeight,
    coarsePointer: Boolean(win.matchMedia?.("(pointer: coarse)")?.matches),
  };
}

export function isShareAutoEligible(env: ShareWatchEnv): boolean {
  if (isTabletWatchLayout(env.viewportWidth, env.viewportHeight)) {
    return true;
  }
  return shouldUseTouchLayout({
    screenWidth: env.screenWidth,
    screenHeight: env.screenHeight,
    coarsePointer: env.coarsePointer,
  });
}

/** The point of use: a guest watching Auto on an eligible device. */
export function shouldConsiderFragileAuto(input: {
  env: ShareWatchEnv;
  hasLocalShare: boolean;
  playingShare: boolean;
  qualityMode: string;
}): boolean {
  if (input.hasLocalShare || !input.playingShare) {
    return false;
  }
  if (input.qualityMode !== "auto") {
    return false;
  }
  return isShareAutoEligible(input.env);
}
