// Bounded recovery for remote share audio.
//
// One incident may ask the sharer to resend the audio track once, then rebuild
// the viewer connection once. After that the code stops and offers a manual
// "Tentar de novo"; it must never loop. Silence or unavailable statistics do
// not consume the budget: only an explicit "resync" decision does.

export type AudioRecoveryAction =
  | "none"
  | "recover-track"
  | "reconnect"
  | "give-up";

export interface AudioRecoveryBudget {
  trackRecovered: boolean;
  reconnected: boolean;
  exhausted: boolean;
}

export function freshAudioRecoveryBudget(): AudioRecoveryBudget {
  return { trackRecovered: false, reconnected: false, exhausted: false };
}

export function nextAudioRecovery(input: {
  decision: "ok" | "wait" | "resync";
  shareActive: boolean;
  intentionalMute: boolean;
  budget: AudioRecoveryBudget;
}): { action: AudioRecoveryAction; budget: AudioRecoveryBudget } {
  if (
    !input.shareActive ||
    input.intentionalMute ||
    input.decision !== "resync"
  ) {
    // A healthy share starts a new incident; wait/unknown keeps the budget.
    return {
      action: "none",
      budget: input.decision === "ok" ? freshAudioRecoveryBudget() : input.budget,
    };
  }
  if (!input.budget.trackRecovered) {
    return {
      action: "recover-track",
      budget: { ...input.budget, trackRecovered: true },
    };
  }
  if (!input.budget.reconnected) {
    return {
      action: "reconnect",
      budget: { ...input.budget, reconnected: true },
    };
  }
  return {
    action: "give-up",
    budget: { ...input.budget, exhausted: true },
  };
}

/**
 * A "sound intent" is the viewer asking to hear before the audio track exists.
 * It is consumed once, on the first late-audio attempt, and must never leak to
 * another transmission or survive a reconnection.
 */
export function consumeSoundIntent(pending: boolean): {
  shouldAttempt: boolean;
  next: boolean;
} {
  return { shouldAttempt: pending, next: false };
}
