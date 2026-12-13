/**
 * Development-only preview for the room interface lot. It renders the new
 * pieces with synthetic test media, so the layout can be inspected and
 * screenshotted without a real room, a real person or real content.
 * Vite serves it at /preview.html; the production build ignores this file.
 */
import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { MantineProvider, createTheme } from "@mantine/core";
import {
  IconPlayerPause,
  IconRewindBackward10,
  IconRewindForward10,
  IconVolume,
} from "@tabler/icons-react";
import "@mantine/core/styles.css";

import "../index.css";
import { EntryActions } from "../components/Entry/EntryActions";
import { PlayerStage } from "../components/Room/PlayerStage";
import { RoomPanel } from "../components/Room/RoomPanel";
import { DetailsPanel } from "../components/Room/DetailsPanel";
import { panelLayout, togglePanel, PANELS_CLOSED } from "../components/Room/panels";
import type { AudioState } from "../components/Room/audioState";
import type { RoomDetails } from "../components/Room/details";
import styles from "./preview.module.css";

const theme = createTheme({
  primaryColor: "webgold",
  colors: {
    webgold: [
      "#fff8e8",
      "#f8e9bb",
      "#f0d581",
      "#e8c04f",
      "#e0a82e",
      "#c99014",
      "#b77a08",
      "#955f05",
      "#744a08",
      "#5f3d0a",
    ],
  },
});

const POSTER = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#11202c"/>
      <stop offset="1" stop-color="#2a1a12"/>
    </linearGradient>
  </defs>
  <rect width="1600" height="900" fill="url(#g)"/>
  <g fill="none" stroke="#e0a82e" stroke-opacity=".28" stroke-width="2">
    <path d="M0 700 Q 400 560 800 660 T 1600 600"/>
    <path d="M0 780 Q 420 660 820 740 T 1600 690"/>
  </g>
  <circle cx="800" cy="420" r="96" fill="#000" fill-opacity=".45" stroke="#f4f1ea" stroke-opacity=".5" stroke-width="4"/>
  <path d="M775 370 L 860 420 L 775 470 Z" fill="#f4f1ea"/>
  <text x="800" y="600" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="44" fill="#f4f1ea" opacity=".92">MÍDIA DE TESTE</text>
  <text x="800" y="648" text-anchor="middle" font-family="Segoe UI, sans-serif" font-size="24" fill="#f4f1ea" opacity=".6">quadro sintético, sem conteúdo pessoal</text>
</svg>
`)}`;

const sounds: Record<string, AudioState> = {
  inherited: { kind: "muted-inherited" },
  chosen: { kind: "muted-chosen" },
  blocked: { kind: "blocked" },
  silent: { kind: "silent" },
  "chosen-blocked": { kind: "muted-chosen", blockedAlso: true },
  unknown: { kind: "playing", level: "unknown" },
  ok: { kind: "playing", level: "known" },
};

const detailsFor = (sound: AudioState): RoomDetails => ({
  source: { kind: "screen", owner: "Ana (teste)", hasAudio: true },
  sending: { active: true, audioTrack: true, bitrateKbps: 2450 },
  receiving: { active: true, connected: true, bitrateKbps: 2380 },
  playback: { playing: true, audio: sound, volumePct: 80 },
  connection: { rttMs: 64, packetLossPct: 0.6 },
});

const CHAT = [
  { id: 1, who: "Ana", text: "Começa em cinco." },
  { id: 2, who: "Beto", text: "Pronto aqui no tablet." },
  { id: 3, who: "Ana", text: "O som está chegando aí?" },
];

const QUEUE = [
  { id: 1, title: "Curta de teste um", note: "4 min" },
  { id: 2, title: "Curta de teste dois", note: "12 min" },
];

const Preview = () => {
  const params = new URLSearchParams(window.location.search);
  const initial = params.get("sound") ?? "inherited";
  const [sound, setSound] = useState<AudioState>(
    sounds[initial] ?? sounds.inherited,
  );
  const [helpOpen, setHelpOpen] = useState(false);
  const [layout, setLayout] = useState(() => panelLayout(window.innerWidth));
  const [panels, setPanels] = useState(() =>
    params.get("panel") === "chat"
      ? { ...PANELS_CLOSED, chat: true }
      : PANELS_CLOSED,
  );

  useEffect(() => {
    const onResize = () => setLayout(panelLayout(window.innerWidth));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const details = useMemo(() => detailsFor(sound), [sound]);

  const chatPanel = (
    <RoomPanel
      id="chat"
      title="Chat"
      hint="por texto"
      count={CHAT.length}
      open={panels.chat}
      onToggle={() => setPanels((s) => togglePanel(s, "chat", layout))}
      testId="panel-chat"
    >
      <ul className={styles.messages} data-testid="chat-body">
        {CHAT.map((m) => (
          <li key={m.id}>
            <strong>{m.who}</strong> {m.text}
          </li>
        ))}
      </ul>
      <div className={styles.composer}>
        <input
          aria-label="Mensagem (prévia sem envio)"
          placeholder="Escreva uma mensagem"
          className={styles.composerInput}
        />
        <button type="button" className={styles.composerSend}>
          Enviar
        </button>
      </div>
    </RoomPanel>
  );

  const queuePanel = (
    <RoomPanel
      id="queue"
      title="Fila"
      hint="o que vem depois"
      count={QUEUE.length}
      open={panels.queue}
      onToggle={() => setPanels((s) => togglePanel(s, "queue", layout))}
    >
      <ol className={styles.queue}>
        {QUEUE.map((item) => (
          <li key={item.id}>
            <span>{item.title}</span>
            <span className={styles.queueNote}>{item.note}</span>
          </li>
        ))}
      </ol>
    </RoomPanel>
  );

  const detailsPanel = (
    <RoomPanel
      id="details"
      title="Detalhes da sala"
      hint="fonte, envio, recepção e reprodução"
      open={panels.details}
      onToggle={() => setPanels((s) => togglePanel(s, "details", layout))}
    >
      <DetailsPanel details={details} />
    </RoomPanel>
  );

  return (
    <div className={styles.page}>
      <header className={styles.roomHeader}>
        <span className={styles.brand}>
          WEBCINE<i>tv</i>
        </span>
        <h1 className={styles.roomTitle}>Sala de teste</h1>
        <div className={styles.headerActions}>
          <button type="button" className={styles.headerButton}>
            Copiar convite
          </button>
          <span className={styles.people}>2 pessoas</span>
        </div>
      </header>

      <main className={styles.room} data-layout={layout} data-testid="room">
        <section className={styles.stageCol} aria-label="Palco">
          <PlayerStage
            label="Filme da sala de teste"
            media={<img src={POSTER} alt="Quadro sintetico de teste" />}
            playing
            sound={sound}
            onActivateSound={() => setSound({ kind: "playing", level: "known" })}
            onSoundHelp={() => setHelpOpen((v) => !v)}
            className={styles.stage}
            notices={null}
            controls={
              <>
                <button
                  type="button"
                  className={styles.iconControl}
                  aria-label="Pausar"
                  title="Pausar"
                >
                  <IconPlayerPause size={18} />
                </button>
                <button
                  type="button"
                  className={styles.iconControl}
                  aria-label="Voltar 10 segundos"
                  title="Voltar 10 segundos"
                >
                  <IconRewindBackward10 size={18} />
                </button>
                <button
                  type="button"
                  className={styles.iconControl}
                  aria-label="Avançar 10 segundos"
                  title="Avançar 10 segundos"
                >
                  <IconRewindForward10 size={18} />
                </button>
                <label className={styles.volumeControl}>
                  <IconVolume size={18} aria-hidden="true" />
                  <span className={styles.volumeLabel}>80%</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    defaultValue={80}
                    aria-label="Volume local"
                  />
                </label>
              </>
            }
          />
          {helpOpen ? (
            <div className={styles.help} role="status" data-testid="sound-help">
              <strong>Estou sem som</strong>
              <ol>
                <li>Confira se a saída é o alto-falante, não o Bluetooth.</li>
                <li>Suba o volume do aparelho e o volume da sala.</li>
                <li>Se aparecer “Ativar som”, toque no botão do player.</li>
              </ol>
            </div>
          ) : null}
        </section>

        <aside className={styles.side} aria-label="Painéis da sala">
          <div className={styles.quickControls} data-testid="quick-controls">
            <button
              type="button"
              className={styles.pill}
              aria-pressed={panels.chat}
              onClick={() => setPanels((s) => togglePanel(s, "chat", layout))}
            >
              Chat
            </button>
            <button
              type="button"
              className={styles.pill}
              aria-pressed={panels.queue}
              onClick={() => setPanels((s) => togglePanel(s, "queue", layout))}
            >
              Fila
            </button>
            <button
              type="button"
              className={styles.pill}
              aria-pressed={panels.details}
              onClick={() => setPanels((s) => togglePanel(s, "details", layout))}
            >
              Detalhes
            </button>
          </div>
          {layout === "side" ? (
            <div className={styles.rail}>
              {chatPanel}
              {queuePanel}
              {detailsPanel}
            </div>
          ) : (
            <div className={styles.sheetStack}>
              {chatPanel}
              {queuePanel}
              {detailsPanel}
            </div>
          )}
        </aside>
      </main>

      <section className={styles.entryDemo} aria-labelledby="entry-demo-title">
        <h2 id="entry-demo-title" className={styles.entryTitle}>
          Entrada (mesma peça usada na página inicial)
        </h2>
        <EntryActions />
      </section>
    </div>
  );
};

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <MantineProvider theme={theme} forceColorScheme="dark">
      <Preview />
    </MantineProvider>
  </BrowserRouter>,
);
