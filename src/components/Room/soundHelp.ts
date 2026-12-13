/**
 * Who is allowed to see sound help while a screen or file share is live.
 *
 * The effective role wins: whoever transmits is the sender, whoever watches
 * the live capture is the receiver, even when that person owns the room or
 * locked it. The room owner without playback stays apart (no player notice
 * for a capture they are not watching). The sender still gets the capture
 * guidance (tab audio), never the player notices.
 */
export type ShareRole = "idle" | "sender" | "receiver" | "owner";

export function shareRoleFor(input: {
  active: boolean;
  isSender: boolean;
  /** This client is playing the live share (remote stream attached). */
  isViewer: boolean;
  isOwner: boolean;
}): ShareRole {
  if (input.isSender) {
    return "sender";
  }
  if (!input.active) {
    return "idle";
  }
  if (input.isViewer) {
    return "receiver";
  }
  if (input.isOwner) {
    return "owner";
  }
  return "idle";
}

/** "Estou sem som?" and the chosen-mute notice belong to the receiver. */
export function canShowSoundHelp(role: ShareRole): boolean {
  return role === "receiver";
}

/** The player sound chip/action is hidden for the sender and the owner. */
export function stageShowsSoundState(role: ShareRole): boolean {
  return role !== "sender" && role !== "owner";
}

/** The capture guidance is for the sender when the capture has no audio. */
export function showsCaptureAudioGuidance(role: ShareRole): boolean {
  return role === "sender";
}
