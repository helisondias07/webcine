/**
 * Real measurement of the audio that arrives from the room.
 *
 * The UI must not turn "an audio track exists" into "sound is arriving": a
 * track can carry silence, and a phone can be muted. `unknown` is a valid
 * state until the meter actually rises.
 */
export type ReceivedAudioSignal = "unknown" | "audible" | "silent";

/** Same audible floor the playback state uses. */
export const RECEIVED_AUDIBLE_LEVEL = 0.0005;

/** A gap shorter than this is a pause in speech, not a silent stream. */
export const RECEIVED_QUIET_GRACE_MS = 2500;

/**
 * @param current previous signal for this stream
 * @param level latest smoothed meter level, or null when no meter exists
 * @param quietForMs how long the meter has stayed at or below the floor
 */
export function nextReceivedAudioSignal(
  current: ReceivedAudioSignal,
  level: number | null,
  quietForMs: number,
): ReceivedAudioSignal {
  if (level === null || !Number.isFinite(level)) {
    return "unknown";
  }
  if (level > RECEIVED_AUDIBLE_LEVEL) {
    return "audible";
  }
  if (quietForMs >= RECEIVED_QUIET_GRACE_MS) {
    return "silent";
  }
  // A short dip in a stream that was already audible is not silence yet.
  return current === "audible" ? "audible" : "unknown";
}
