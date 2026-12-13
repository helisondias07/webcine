// Read-only audio diagnostics for a screen/file share.
//
// The recorder keeps states and measures only: phase names, timestamps,
// counters, booleans and DOM/media-element state. It must never receive media,
// a room link, a participant name or chat content. Nothing here touches the
// video element, the audio track or the volume; the player owns those.

export type ShareAudioRole = "host" | "viewer";
export type ShareAudioPath = "direct-peer" | "mediasoup-client" | "unknown";

export type ShareAudioEventName =
  | "share-start"
  | "share-end"
  | "capture-start"
  | "first-frame"
  | "audio-track-arrival"
  | "first-audio-signal"
  | "sound-intent"
  | "play-attempt"
  | "play-result"
  | "autoplay-blocked"
  | "mute-state"
  | "stats-unavailable"
  | "stats-stalled"
  | "recovery-track"
  | "recovery-reconnect"
  | "recovery-exhausted";

export interface ShareAudioEvent {
  /** Epoch milliseconds. */
  at: number;
  /** Milliseconds since this share started. */
  sinceStartMs: number;
  role: ShareAudioRole;
  path: ShareAudioPath;
  name: ShareAudioEventName;
  /** Short state string. Never media, names or links. */
  detail?: string;
}

export interface ShareAudioSummary {
  role: ShareAudioRole;
  path: ShareAudioPath;
  startedAt: number;
  endedAt?: number;
  firstFrameMs?: number;
  audioTrackMs?: number;
  firstSignalMs?: number;
  playAttempts: number;
  playFailures: number;
  autoplayBlocks: number;
  trackRecoveries: number;
  reconnects: number;
  exhausted: boolean;
  events: ShareAudioEvent[];
}

export class ShareAudioDiagnostics {
  private role: ShareAudioRole = "viewer";
  private path: ShareAudioPath = "unknown";
  private startedAt = 0;
  private endedAt?: number;
  private firstFrameMs?: number;
  private audioTrackMs?: number;
  private firstSignalMs?: number;
  private playAttempts = 0;
  private playFailures = 0;
  private autoplayBlocks = 0;
  private trackRecoveries = 0;
  private reconnects = 0;
  private exhausted = false;
  private log: ShareAudioEvent[] = [];

  start(role: ShareAudioRole, path: ShareAudioPath): void {
    this.role = role;
    this.path = path;
    this.startedAt = Date.now();
    this.endedAt = undefined;
    this.firstFrameMs = undefined;
    this.audioTrackMs = undefined;
    this.firstSignalMs = undefined;
    this.playAttempts = 0;
    this.playFailures = 0;
    this.autoplayBlocks = 0;
    this.trackRecoveries = 0;
    this.reconnects = 0;
    this.exhausted = false;
    this.log = [];
    this.note("share-start", role);
  }

  reset(): void {
    this.startedAt = 0;
    this.endedAt = undefined;
    this.log = [];
    this.firstFrameMs = undefined;
    this.audioTrackMs = undefined;
    this.firstSignalMs = undefined;
    this.playAttempts = 0;
    this.playFailures = 0;
    this.autoplayBlocks = 0;
    this.trackRecoveries = 0;
    this.reconnects = 0;
    this.exhausted = false;
  }

  note(name: ShareAudioEventName, detail?: string): void {
    const now = Date.now();
    const sinceStart = this.startedAt ? now - this.startedAt : 0;
    if (name === "first-frame" && this.firstFrameMs === undefined) {
      this.firstFrameMs = sinceStart;
    }
    if (name === "audio-track-arrival" && this.audioTrackMs === undefined) {
      this.audioTrackMs = sinceStart;
    }
    if (name === "first-audio-signal" && this.firstSignalMs === undefined) {
      this.firstSignalMs = sinceStart;
    }
    if (name === "play-attempt") {
      this.playAttempts += 1;
    }
    if (name === "play-result" && detail && detail !== "ok") {
      this.playFailures += 1;
    }
    if (name === "autoplay-blocked") {
      this.autoplayBlocks += 1;
    }
    if (name === "recovery-track") {
      this.trackRecoveries += 1;
    }
    if (name === "recovery-reconnect") {
      this.reconnects += 1;
    }
    if (name === "recovery-exhausted") {
      this.exhausted = true;
    }
    if (name === "share-end") {
      this.endedAt = now;
    }
    this.log.push({
      at: now,
      sinceStartMs: sinceStart,
      role: this.role,
      path: this.path,
      name,
      detail,
    });
  }

  /** Record a phase only the first time it happens in this share. */
  eventOnce(name: ShareAudioEventName, detail?: string): void {
    if (this.log.some((event) => event.name === name)) {
      return;
    }
    this.note(name, detail);
  }

  getEvents(): readonly ShareAudioEvent[] {
    return this.log;
  }

  summary(): ShareAudioSummary {
    return {
      role: this.role,
      path: this.path,
      startedAt: this.startedAt,
      endedAt: this.endedAt,
      firstFrameMs: this.firstFrameMs,
      audioTrackMs: this.audioTrackMs,
      firstSignalMs: this.firstSignalMs,
      playAttempts: this.playAttempts,
      playFailures: this.playFailures,
      autoplayBlocks: this.autoplayBlocks,
      trackRecoveries: this.trackRecoveries,
      reconnects: this.reconnects,
      exhausted: this.exhausted,
      events: [...this.log],
    };
  }

  /** JSON string for copying from a tablet console. States and measures only. */
  exportText(): string {
    return JSON.stringify(this.summary(), null, 2);
  }
}

export type LocalAudioChoice =
  | "audible"
  | "intentional-muted"
  | "intentional-zero";

/**
 * Classify what the viewer chose on this device. The user flags are set only
 * by a real mute button or volume slider action, so an inherited element mute
 * (autoplay fallback) can never be mistaken for an intentional one.
 */
export function classifyLocalAudioChoice(input: {
  muted: boolean;
  volume: number;
  userMuted: boolean;
  userVolumeZero: boolean;
}): LocalAudioChoice {
  if (input.userMuted) {
    return "intentional-muted";
  }
  if (input.userVolumeZero && input.volume === 0) {
    return "intentional-zero";
  }
  return "audible";
}

/**
 * A tap may ask for sound, never choose a volume level. When the element is
 * unmuted but the device volume is zero, the interface must offer an
 * actionable control instead of raising the volume on its own.
 */
export function volumeNeedsAttention(input: {
  muted: boolean;
  volume: number;
  userVolumeZero: boolean;
}): boolean {
  return !input.muted && input.volume === 0 && !input.userVolumeZero;
}

export type ShareAudioState =
  | "audible"
  | "inherited-mute"
  | "autoplay-blocked"
  | "intentional-muted"
  | "intentional-zero"
  | "missing-track";

/**
 * Describe what the viewer is experiencing. "inherited-mute" and
 * "autoplay-blocked" are failures; "intentional-muted"/"intentional-zero" are
 * the user's choice and must be kept.
 */
export function classifyShareAudioState(input: {
  hasLiveAudio: boolean;
  muted: boolean;
  volume: number;
  userMuted: boolean;
  userVolumeZero: boolean;
  lastPlayError?: string;
}): ShareAudioState {
  const choice = classifyLocalAudioChoice(input);
  if (choice !== "audible") {
    return choice;
  }
  if (!input.hasLiveAudio) {
    return "missing-track";
  }
  if (input.lastPlayError === "NotAllowedError") {
    return "autoplay-blocked";
  }
  if (input.muted) {
    return "inherited-mute";
  }
  return "audible";
}
