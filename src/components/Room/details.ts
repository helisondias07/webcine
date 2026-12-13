/**
 * Room details, written for a person, not for a dashboard. Each part of the
 * path has its own line: where the film comes from, what is being sent, what
 * arrives here and how it is playing. Connection quality appears only when a
 * measurement exists; a missing number is not a broken room.
 */
import type { AudioState } from "./audioState";

export type SourceKind = "screen" | "file" | "youtube" | "none";

export type RoomDetails = {
  source: {
    kind: SourceKind;
    owner?: string;
    /** true = measured/known present, false = measured absent, null = not measured. */
    hasAudio?: boolean | null;
  };
  sending?: { active: boolean; audioTrack?: boolean; bitrateKbps?: number | null };
  receiving?: {
    active: boolean;
    connected?: boolean;
    bitrateKbps?: number | null;
  };
  playback?: {
    playing: boolean;
    audio: AudioState;
    volumePct?: number;
    quality?: string | null;
  };
  connection?: {
    rttMs?: number | null;
    packetLossPct?: number | null;
    bitrateKbps?: number | null;
  };
};

export type DetailTone = "ok" | "warn" | "quiet" | "unknown";

export type DetailSection = {
  id: "source" | "sending" | "receiving" | "playback";
  title: string;
  tone: DetailTone;
  rows: { label: string; value: string }[];
  note?: string;
};

const SOURCE_LABEL: Record<SourceKind, string> = {
  screen: "Tela compartilhada",
  file: "Arquivo da sala",
  youtube: "Vídeo do YouTube",
  none: "Nenhuma transmissão",
};

/** Plain words for the connection; null when there is no measurement. */
export function connectionQuality(
  c: RoomDetails["connection"] | undefined,
): { label: string; tone: DetailTone; hint: string } | null {
  if (!c) {
    return null;
  }
  const rtt = typeof c.rttMs === "number" ? c.rttMs : null;
  const loss = typeof c.packetLossPct === "number" ? c.packetLossPct : null;
  if (rtt === null && loss === null) {
    return null;
  }
  if ((loss !== null && loss >= 6) || (rtt !== null && rtt >= 250)) {
    return {
      label: "Conexão fraca",
      tone: "warn",
      hint: "A imagem pode travar. Aproxime o aparelho do roteador ou use uma rede melhor.",
    };
  }
  if ((loss !== null && loss >= 2) || (rtt !== null && rtt >= 120)) {
    return {
      label: "Conexão instável",
      tone: "warn",
      hint: "Há pequenas falhas. Se a imagem travar, tente a rede de novo.",
    };
  }
  return {
    label: "Conexão boa",
    tone: "ok",
    hint: "A transmissão está chegando sem perdas relevantes.",
  };
}

function kbps(value: number | null | undefined): string | null {
  if (typeof value !== "number" || value <= 0) {
    return null;
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1).replace(".", ",")} Mbps`;
  }
  return `${Math.round(value)} kbps`;
}

function audioLine(audio: AudioState): string {
  switch (audio.kind) {
    case "muted-chosen":
      return audio.blockedAlso
        ? "Desligado por você nesta sessão; o navegador também aguarda um toque"
        : "Desligado por você nesta sessão";
    case "muted-inherited":
      return "Chegou sem som; pode ativar";
    case "blocked":
      return "O navegador pediu um toque";
    case "silent":
      return "Sem som medido";
    case "playing":
      return audio.level === "known" ? "Som chegando" : "Sem medida de áudio ainda";
    default:
      return "Parado";
  }
}

export function buildDetails(d: RoomDetails): DetailSection[] {
  const sourceKind = d.source.kind;
  const isSender = Boolean(d.sending?.active);
  const isReceiver = Boolean(d.receiving?.active);
  const sourcePresent = sourceKind !== "none";
  const mediaPresent = sourcePresent || isSender || isReceiver;
  const receivingLive = isReceiver && d.receiving?.connected !== false;
  // A local file or a YouTube page is the source itself. A screen share only
  // proves playback when this device sends it or receives a live stream.
  const playbackEvidence =
    sourceKind === "file" ||
    sourceKind === "youtube" ||
    isSender ||
    receivingLive;
  const source: DetailSection = {
    id: "source",
    title: "Fonte",
    tone: d.source.kind === "none" ? "quiet" : "ok",
    rows: [{ label: "Origem", value: SOURCE_LABEL[d.source.kind] }],
  };
  if (d.source.owner) {
    source.rows.push({ label: "Quem transmite", value: d.source.owner });
  }
  if (d.source.kind !== "none" && d.source.hasAudio !== undefined) {
    const receiverOnly = isReceiver && !isSender;
    const known = d.source.hasAudio;
    source.rows.push({
      label: receiverOnly ? "Som recebido" : "Som na captura",
      value:
        known === true
          ? receiverOnly
            ? "Sim, medido"
            : "Sim"
          : known === false
            ? "Não"
            : "Ainda sem medida",
    });
    if (known === false) {
      source.tone = "warn";
      source.note = receiverOnly
        ? "O áudio não foi medido nesta transmissão. Confira o volume do player e a saída de áudio deste aparelho."
        : "A fonte escolhida não inclui som. Quem transmite precisa marcar a opção de áudio ao compartilhar.";
    } else if (known === null) {
      // Unknown is not "no sound": say that a measurement is still missing.
      source.tone = "quiet";
      source.note = receiverOnly
        ? "Ainda não há medida de som desta transmissão. O WebCine não afirma que há som sem medir."
        : "Ainda não há medida de som desta captura.";
    }
  }

  const sending: DetailSection = {
    id: "sending",
    title: "Envio",
    tone: d.sending?.active ? "ok" : "quiet",
    rows: [
      { label: "Transmitindo", value: d.sending?.active ? "Sim" : "Não" },
    ],
  };
  if (d.sending?.active) {
    sending.rows.push({
      label: "Som no envio",
      value: d.sending.audioTrack ? "Sim" : "Não",
    });
    const rate = kbps(d.sending.bitrateKbps);
    if (rate) {
      sending.rows.push({ label: "Taxa de envio", value: rate });
    }
  }

  const receiving: DetailSection = {
    id: "receiving",
    title: "Recepção",
    // Only an active stream that lost its connection is a warning. "Nada
    // chegando" is a quiet, valid state in an empty room.
    tone: isReceiver ? (d.receiving?.connected === false ? "warn" : "ok") : "quiet",
    rows: [
      {
        label: "Vídeo aqui",
        value: isReceiver
          ? d.receiving?.connected === false
            ? "Reconectando"
            : "Chegando"
          : "Nada chegando",
      },
    ],
  };
  // A measurement from an inactive stream is stale; do not present it.
  const q = isReceiver ? connectionQuality(d.connection) : null;
  if (q) {
    receiving.rows.push({ label: "Conexão", value: q.label });
    receiving.note = q.hint;
  }
  const inRate = isReceiver ? kbps(d.receiving?.bitrateKbps) : null;
  if (inRate) {
    receiving.rows.push({ label: "Taxa recebida", value: inRate });
  }

  const playback: DetailSection = {
    id: "playback",
    title: "Reprodução",
    tone: !mediaPresent ? "quiet" : d.playback?.playing && playbackEvidence ? "ok" : "quiet",
    rows: [],
  };
  if (!mediaPresent) {
    // No source, nothing paused and nothing to play: do not claim "Tocando",
    // and do not show a volume for a player that has no media.
    playback.rows.push({ label: "Situação", value: "Sem mídia na sala" });
    playback.note =
      "Quando alguém iniciar uma transmissão, fonte, envio, recepção e reprodução aparecem aqui.";
    return [source, sending, receiving, playback];
  }
  const role =
    isSender && isReceiver
      ? "Você transmite e recebe"
      : isSender
        ? "Você transmite"
        : isReceiver
          ? "Você recebe"
          : "Toca neste aparelho";
  playback.rows.push({ label: "Neste aparelho", value: role });
  if (d.playback) {
    playback.rows.push({
      label: "Situação",
      value: d.playback.playing
        ? playbackEvidence
          ? "Tocando"
          : "Aguardando a transmissão"
        : "Pausado",
    });
    if (d.playback.audio.kind !== "idle") {
      playback.rows.push({ label: "Som", value: audioLine(d.playback.audio) });
    }
    if (typeof d.playback.volumePct === "number") {
      playback.rows.push({
        // This is the player's own volume, not the device output volume.
        label: "Volume do player",
        value: `${Math.round(d.playback.volumePct)}%`,
      });
    }
    if (d.playback.quality) {
      playback.rows.push({ label: "Qualidade", value: d.playback.quality });
    }
    if (d.playback.audio.kind === "muted-chosen") {
      playback.note = "O WebCine não aumenta o volume sozinho.";
    }
  } else {
    playback.rows.push({ label: "Situação", value: "Sem informação do player" });
  }

  return [source, sending, receiving, playback];
}
