/**
 * Player chrome (the buttons over the film) leaves the screen when nobody is
 * touching the page. A notice that asks for an action pins the chrome, so it
 * never hides behind the film or behind a fullscreen layer.
 */
export const IDLE_MS = 3200;

export type ChromeOptions = {
  /** A notice, a paused film, or the keyboard focus keeps the chrome on screen. */
  pinned: boolean;
  idleMs?: number;
};

/** True when the chrome must be off screen right now. */
export function chromeHidden(
  now: number,
  lastActivity: number,
  { pinned, idleMs = IDLE_MS }: ChromeOptions,
): boolean {
  if (pinned) {
    return false;
  }
  return now - lastActivity >= idleMs;
}

/** Any pointer, tap, key or focus on the controls counts as activity. */
export function nextActivity(now: number): number {
  return now;
}

/** The film itself is a pin while paused: silence must stay visible. */
export function pinnedByPlayback(playing: boolean, needsAction: boolean): boolean {
  return !playing || needsAction;
}
