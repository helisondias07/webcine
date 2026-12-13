import React, { useCallback, useEffect, useRef, useState } from "react";
import { IconMaximize, IconVolume2, IconVolumeOff } from "@tabler/icons-react";

import { resolveAudioState, soundHint, type AudioState } from "./audioState";
import { chromeHidden, pinnedByPlayback } from "./playerChrome";
import styles from "./PlayerStage.module.css";

type PlayerStageProps = {
  /** Video element, iframe or poster: the film itself. */
  media: React.ReactNode;
  /** Transport, volume, captions and quality buttons from the room. */
  controls?: React.ReactNode;
  /** Banners that must stay visible (source without sound, reconnecting). */
  notices?: React.ReactNode;
  playing: boolean;
  /** Sound state for the corner chip and the action notice. */
  sound: AudioState;
  onActivateSound?: () => void;
  onSoundHelp?: () => void;
  /** Called when fullscreen starts or ends, for the room to keep its state. */
  onFullscreenChange?: (full: boolean) => void;
  /** Hide the built-in button when the room's Controls already owns fullscreen. */
  showFullscreen?: boolean;
  label?: string;
  className?: string;
};

const soundChipText = (sound: AudioState): string | null => {
  switch (sound.kind) {
    case "playing":
      return sound.level === "known" ? "Som chegando" : "Áudio ainda sem medida";
    case "muted-chosen":
      return "Som desligado por você";
    case "muted-inherited":
      return "Sem som neste aparelho";
    case "blocked":
      return "Toque para liberar o som";
    case "silent":
      return "Sem som medido";
    default:
      return null;
  }
};

export const PlayerStage = ({
  media,
  controls,
  notices,
  playing,
  sound,
  onActivateSound,
  onSoundHelp,
  onFullscreenChange,
  showFullscreen = true,
  label = "Filme",
  className,
}: PlayerStageProps) => {
  const shellRef = useRef<HTMLDivElement>(null);
  const [lastActivity, setLastActivity] = useState(() => Date.now());
  const [clock, setClock] = useState(() => Date.now());
  const [fullscreen, setFullscreen] = useState(false);

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 400);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onChange = () => {
      const full = document.fullscreenElement === shellRef.current;
      setFullscreen(full);
      onFullscreenChange?.(full);
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, [onFullscreenChange]);

  const reveal = useCallback(() => setLastActivity(Date.now()), []);

  const hint = soundHint(sound);
  const needsActivation = hint?.action === "activate";
  // A help notice is also a reason to keep the chrome on screen: on a phone
  // the button must be reachable without a blind tap. Screen size does not
  // decide this; the presence of a notice does.
  const needsAttention = hint?.action === "activate" || hint?.action === "help";
  const hidden = chromeHidden(clock, lastActivity, {
    pinned: pinnedByPlayback(playing, needsAttention),
  });
  const quiet =
    sound.kind === "muted-chosen" ||
    sound.kind === "muted-inherited" ||
    sound.kind === "blocked";
  const chip = soundChipText(sound);

  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement === shellRef.current) {
        await document.exitFullscreen();
      } else {
        await shellRef.current?.requestFullscreen();
      }
    } catch {
      // Fullscreen is an enhancement: the film keeps playing inline.
    }
  };

  return (
    <div
      ref={shellRef}
      data-empty={sound.kind === "idle" && !controls ? "true" : undefined}
      className={`${styles.shell} ${fullscreen ? styles.shellFullscreen : ""} ${
        className ?? ""
      }`}
      tabIndex={0}
      role="group"
      aria-label={`${label}. Toque ou pressione uma tecla para mostrar os controles.`}
      onPointerDown={reveal}
      onPointerMove={reveal}
      onKeyDown={reveal}
      onFocus={reveal}
      data-chrome={hidden ? "hidden" : "visible"}
    >
      <div className={styles.media}>{media}</div>

      {notices ? (
        <div className={styles.notices} role="status" aria-live="polite">
          {notices}
        </div>
      ) : null}

      <div className={styles.footer} data-hidden={hidden ? "true" : "false"}>
        {hint && needsActivation ? (
          <div className={styles.actionNotice} role="status">
            <span className={styles.actionText}>
              <strong>{hint.label}</strong>
              {hint.detail ? <span> {hint.detail}</span> : null}
            </span>
            {onActivateSound ? (
              <button
                type="button"
                className={styles.actionButton}
                onClick={onActivateSound}
              >
                <IconVolume2 size={20} aria-hidden="true" />
                Ativar som
              </button>
            ) : null}
          </div>
        ) : null}

        <div className={styles.chrome}>
          {chip && !needsActivation ? (
            <div className={styles.soundChip} data-kind={sound.kind}>
              {chip}
            </div>
          ) : null}
          <div className={styles.controls}>
            {controls}
            {onSoundHelp && sound.kind !== "idle" ? (
              <button
                type="button"
                className={styles.helpButton}
                onClick={onSoundHelp}
                aria-label="Estou sem som"
                title="Confira a saída de áudio, o Bluetooth e o volume do aparelho"
              >
                {quiet ? (
                  <IconVolumeOff size={18} aria-hidden="true" />
                ) : (
                  <IconVolume2 size={18} aria-hidden="true" />
                )}
                <span className={styles.helpLabel}>Estou sem som</span>
              </button>
            ) : null}
            {showFullscreen ? (
              <button
                type="button"
                className={styles.iconButton}
                onClick={toggleFullscreen}
                aria-label={fullscreen ? "Sair da tela cheia" : "Tela cheia"}
                title={fullscreen ? "Sair da tela cheia" : "Tela cheia"}
              >
                <IconMaximize aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
};

/** Reads mute and volume from the media element and sorts out the two silences. */
export const useLocalSound = (options: {
  elementRef: React.RefObject<HTMLMediaElement>;
  chosenByPerson: boolean;
  level: number | null;
  playing: boolean;
  blocked?: boolean;
}): AudioState => {
  const { elementRef, chosenByPerson, level, playing, blocked } = options;
  const [state, setState] = useState<AudioState>(() =>
    resolveAudioState({
      playing,
      blocked: blocked ?? false,
      muted: false,
      volume: 1,
      touchByPerson: chosenByPerson,
      level,
    }),
  );

  useEffect(() => {
    const element = elementRef.current;
    setState(
      resolveAudioState({
        playing,
        blocked: blocked ?? false,
        muted: element ? element.muted : false,
        volume: element ? element.volume : 1,
        touchByPerson: chosenByPerson,
        level,
      }),
    );
  }, [elementRef, chosenByPerson, level, playing, blocked]);

  return state;
};
