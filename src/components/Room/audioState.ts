/**
 * What the listener is told about sound. Two silences are different things:
 * a mute the person chose in this session (never undone for them) and a mute
 * inherited from the media element or the browser (the person may activate it
 * with a clear button). Neither ever raises the volume on its own.
 */
export type AudioState =
  | { kind: "playing"; level: "known" | "unknown" }
  | { kind: "blocked" }
  | { kind: "muted-chosen"; blockedAlso?: boolean }
  | { kind: "muted-inherited" }
  | { kind: "silent" }
  | { kind: "idle" };

export type AudioSignals = {
  /** Media is playing right now. */
  playing: boolean;
  /** The browser refused to start playback without a gesture. */
  blocked: boolean;
  /** No transmission or media selected yet. */
  idle?: boolean;
  /** The element is muted. */
  muted: boolean;
  /** Local volume, 0 to 1. */
  volume: number;
  /** The person muted or lowered the volume in this session. */
  touchByPerson: boolean;
  /** Measured level, or null when there is no measurement yet. */
  level: number | null;
  /** Level considered audible for this player. */
  threshold?: number;
};

export const AUDIBLE_LEVEL = 0.0005;

export function resolveAudioState(s: AudioSignals): AudioState {
  if (s.idle) {
    return { kind: "idle" };
  }
  const quiet = s.muted || s.volume <= 0;
  // The person's own silence is the truth. A browser block on top of it is
  // recorded as secondary information, never as a second notice and never as
  // an action that changes the volume.
  if (quiet && s.touchByPerson) {
    return s.blocked
      ? { kind: "muted-chosen", blockedAlso: true }
      : { kind: "muted-chosen" };
  }
  if (s.blocked) {
    return { kind: "blocked" };
  }
  if (quiet) {
    return { kind: "muted-inherited" };
  }
  if (!s.playing) {
    return { kind: "idle" };
  }
  if (s.level === null) {
    return { kind: "playing", level: "unknown" };
  }
  if (s.level < (s.threshold ?? AUDIBLE_LEVEL)) {
    return { kind: "silent" };
  }
  return { kind: "playing", level: "known" };
}

export type SoundHint = {
  /** Short line for the player, always visible while it applies. */
  label: string;
  detail?: string;
  /** `activate` may change sound; `help` only opens the checklist. */
  action: "activate" | "help" | null;
  /** `true` when the person's own choice is being respected. */
  respectsChoice: boolean;
};

export function soundHint(state: AudioState): SoundHint | null {
  switch (state.kind) {
    case "blocked":
      return {
        label: "O navegador pediu um toque para tocar o som",
        detail: "O vídeo continua; o som começa quando você permitir.",
        action: "activate",
        respectsChoice: false,
      };
    case "muted-inherited":
      return {
        label: "Ativar som",
        detail: "Esta transmissão chega sem som no seu aparelho até você ativar.",
        action: "activate",
        respectsChoice: false,
      };
    case "muted-chosen":
      return {
        label: "Som desligado por você",
        detail: state.blockedAlso
          ? "O navegador também está aguardando um toque, mas o WebCine mantém a sua escolha e não liga o som sozinho."
          : "O WebCine não liga o som sozinho. Use o volume do player quando quiser ouvir.",
        action: "help",
        respectsChoice: true,
      };
    case "silent":
      return {
        label: "Estou sem som",
        detail: "O vídeo está tocando. Confira a saída de áudio, o Bluetooth e o volume do aparelho.",
        action: "help",
        respectsChoice: false,
      };
    case "playing":
      return state.level === "unknown"
        ? {
            label: "Áudio não verificado",
            detail: "Ainda não há medida de som nesta transmissão.",
            action: "help",
            respectsChoice: false,
          }
        : null;
    default:
      return null;
  }
}
