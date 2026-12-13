import { describe, expect, it } from "vitest";
import {
  consumeSoundIntent,
  freshAudioRecoveryBudget,
  nextAudioRecovery,
} from "./audioRecovery";

describe("nextAudioRecovery", () => {
  it("does nothing for a healthy, waiting or intentional-mute share", () => {
    const budget = freshAudioRecoveryBudget();
    expect(
      nextAudioRecovery({
        decision: "ok",
        shareActive: true,
        intentionalMute: false,
        budget: { ...budget, trackRecovered: true, reconnected: true },
      }),
    ).toEqual({ action: "none", budget: freshAudioRecoveryBudget() });
    expect(
      nextAudioRecovery({
        decision: "wait",
        shareActive: true,
        intentionalMute: false,
        budget,
      }),
    ).toEqual({ action: "none", budget });
    expect(
      nextAudioRecovery({
        decision: "resync",
        shareActive: true,
        intentionalMute: true,
        budget,
      }),
    ).toEqual({ action: "none", budget });
    expect(
      nextAudioRecovery({
        decision: "resync",
        shareActive: false,
        intentionalMute: false,
        budget,
      }),
    ).toEqual({ action: "none", budget });
  });

  it("asks for one track resend, then one reconnect, then stops", () => {
    let budget = freshAudioRecoveryBudget();
    const first = nextAudioRecovery({
      decision: "resync",
      shareActive: true,
      intentionalMute: false,
      budget,
    });
    expect(first.action).toBe("recover-track");
    budget = first.budget;

    const second = nextAudioRecovery({
      decision: "resync",
      shareActive: true,
      intentionalMute: false,
      budget,
    });
    expect(second.action).toBe("reconnect");
    budget = second.budget;

    const third = nextAudioRecovery({
      decision: "resync",
      shareActive: true,
      intentionalMute: false,
      budget,
    });
    expect(third.action).toBe("give-up");
    expect(third.budget.exhausted).toBe(true);

    const fourth = nextAudioRecovery({
      decision: "resync",
      shareActive: true,
      intentionalMute: false,
      budget: third.budget,
    });
    expect(fourth.action).toBe("give-up");
  });

  it("does not spend the budget on missing statistics", () => {
    const budget = freshAudioRecoveryBudget();
    const result = nextAudioRecovery({
      decision: "wait",
      shareActive: true,
      intentionalMute: false,
      budget,
    });
    expect(result.action).toBe("none");
    expect(result.budget).toEqual(budget);
  });
});

describe("consumeSoundIntent", () => {
  it("allows one late-audio attempt and clears the intent", () => {
    expect(consumeSoundIntent(true)).toEqual({
      shouldAttempt: true,
      next: false,
    });
  });

  it("refuses an attempt when nobody asked to hear", () => {
    expect(consumeSoundIntent(false)).toEqual({
      shouldAttempt: false,
      next: false,
    });
  });
});
