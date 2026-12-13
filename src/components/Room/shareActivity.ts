import type { StreamSampleSignals } from "../App/screenshare/quality";

/**
 * Which stream and which counters feed one `evaluateStreamActivity` sample.
 *
 * The sender is judged by its own encoder (`framesEncoded`) and its local
 * stream. A receiver encodes nothing for the share, so the only authority on a
 * real freeze is the `freezeCount` of the inbound video it is decoding, and
 * the stream that can be replaced mid-share is the remote one. Passing the
 * local stream there made a receiver report "no media" forever.
 */
export type ShareActivityInput = {
  /** This client publishes the share. */
  isSender: boolean;
  localStream?: MediaStream | null;
  remoteStream?: MediaStream | null;
  /** Cumulative outbound `framesEncoded` for video. */
  outboundFramesEncoded: number | null;
  /** Cumulative inbound `freezeCount` for video, as the receiver sees it. */
  inboundFreezeCount: number | null;
  /** Shared playback is paused (file share), for both ends. */
  roomPaused: boolean;
};

export function buildShareActivitySample(
  input: ShareActivityInput,
): StreamSampleSignals {
  const effectiveStream = input.isSender
    ? (input.localStream ?? null)
    : (input.remoteStream ?? null);
  return {
    encodedFrames: input.outboundFramesEncoded,
    freezeCount: input.isSender ? null : input.inboundFreezeCount,
    // The object identity is what spots a track switch. A remote reattach
    // creates a new MediaStream, so a stale freeze is not carried over.
    source: effectiveStream ?? undefined,
    paused: input.roomPaused,
    noMedia: !effectiveStream,
  };
}
