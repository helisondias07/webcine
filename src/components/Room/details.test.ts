import { describe, expect, it } from "vitest";

import { buildDetails, connectionQuality, type RoomDetails } from "./details";

const room: RoomDetails = {
  source: { kind: "screen", owner: "Ana", hasAudio: true },
  sending: { active: true, audioTrack: true, bitrateKbps: 2500 },
  receiving: { active: true, connected: true, bitrateKbps: 2400 },
  playback: { playing: true, audio: { kind: "playing", level: "known" }, volumePct: 80 },
  connection: { rttMs: 40, packetLossPct: 0.4 },
};

describe("buildDetails", () => {
  it("separates source, sending, receiving and playback", () => {
    const sections = buildDetails(room);
    expect(sections.map((s) => s.id)).toEqual([
      "source",
      "sending",
      "receiving",
      "playback",
    ]);
    expect(sections[0].rows).toContainEqual({ label: "Quem transmite", value: "Ana" });
    expect(sections[2].rows).toContainEqual({ label: "Conexão", value: "Conexão boa" });
  });

  it("speaks plain words about a source without sound", () => {
    const sections = buildDetails({
      ...room,
      source: { kind: "screen", owner: "Ana", hasAudio: false },
    });
    expect(sections[0].tone).toBe("warn");
    expect(sections[0].note?.toLowerCase()).toContain("som");
    expect(sections[0].rows).toContainEqual({ label: "Som na captura", value: "Não" });
  });

  it("confirms received sound only after a real measurement", () => {
    const receiver = {
      ...room,
      sending: { active: false },
      receiving: { active: true, connected: true },
    };
    const heard = buildDetails({
      ...receiver,
      source: { kind: "file", owner: "Ana", hasAudio: true },
    });
    expect(heard[0].rows).toContainEqual({
      label: "Som recebido",
      value: "Sim, medido",
    });
    expect(heard[0].tone).toBe("ok");
    expect(heard[0].note).toBeUndefined();
  });

  it("does not blame the sender when the received audio measures silent", () => {
    const sections = buildDetails({
      ...room,
      source: { kind: "file", owner: "Ana", hasAudio: false },
      sending: { active: false },
      receiving: { active: true, connected: true },
    });
    expect(sections[0].rows).toContainEqual({
      label: "Som recebido",
      value: "Não",
    });
    expect(sections[0].tone).toBe("warn");
    expect(sections[0].note).not.toContain("Quem transmite");
    expect(sections[0].note?.toLowerCase()).toContain("volume do player");
  });

  it("keeps an unmeasured receiver unknown, neither yes nor no", () => {
    const sections = buildDetails({
      ...room,
      source: { kind: "file", owner: "Ana", hasAudio: null },
      sending: { active: false },
      receiving: { active: true, connected: true },
    });
    expect(sections[0].rows).toContainEqual({
      label: "Som recebido",
      value: "Ainda sem medida",
    });
    expect(sections[0].tone).toBe("quiet");
    expect(sections[0].note?.toLowerCase()).toContain("não afirma");
  });

  it("never shows a quality label without a measurement", () => {
    const sections = buildDetails({ ...room, connection: undefined });
    expect(sections[2].rows.some((r) => r.label === "Conexão")).toBe(false);
  });

  it("says a chosen mute is the person's own", () => {
    const sections = buildDetails({
      ...room,
      playback: { playing: true, audio: { kind: "muted-chosen" }, volumePct: 0 },
    });
    const row = sections[3].rows.find((r) => r.label === "Som");
    expect(row?.value).toContain("por você");
    expect(sections[3].note?.toLowerCase()).toContain("não aumenta o volume");
  });

  it("says an inherited mute can be activated", () => {
    const sections = buildDetails({
      ...room,
      playback: { playing: true, audio: { kind: "muted-inherited" } },
    });
    expect(sections[3].rows.find((r) => r.label === "Som")?.value).toContain("ativar");
  });

  it("registers a browser block under a chosen mute as secondary", () => {
    const sections = buildDetails({
      ...room,
      playback: {
        playing: true,
        audio: { kind: "muted-chosen", blockedAlso: true },
      },
    });
    const value = sections[3].rows.find((r) => r.label === "Som")?.value ?? "";
    expect(value).toContain("por você");
    expect(value).toContain("navegador também aguarda");
  });

  it("keeps the room empty state free of zeros and dashes", () => {
    const sections = buildDetails({
      source: { kind: "none" },
      receiving: { active: false },
    });
    const text = sections.flatMap((s) => s.rows.map((r) => r.value)).join(" ");
    expect(text).not.toMatch(/NaN|undefined|--|0 kbps/);
    expect(text).toContain("Nenhuma transmissão");
  });

  it("does not call an empty room connected, playing or audible", () => {
    // The room is paused and the player still reports playing=true, connected
    // false and volume 100 while there is no src, no srcObject and no share.
    const sections = buildDetails({
      source: { kind: "none" },
      sending: { active: false, bitrateKbps: null },
      receiving: { active: false, connected: false, bitrateKbps: null },
      playback: { playing: true, audio: { kind: "idle" }, volumePct: 100 },
      connection: { rttMs: null, packetLossPct: null },
    });
    expect(sections[2].tone).toBe("quiet");
    expect(sections[2].rows).toContainEqual({
      label: "Vídeo aqui",
      value: "Nada chegando",
    });
    expect(sections[3].tone).toBe("quiet");
    expect(sections[3].rows).toContainEqual({
      label: "Situação",
      value: "Sem mídia na sala",
    });
    const text = sections[3].rows.map((r) => r.value).join(" ");
    expect(text).not.toContain("Tocando");
    expect(text).not.toContain("100%");
    expect(sections[3].rows.some((r) => r.label === "Som")).toBe(false);
  });

  it("distinguishes a live receiver from a lost connection and from a sender", () => {
    const receiver = buildDetails({
      ...room,
      sending: { active: false },
      receiving: { active: true, connected: true },
    });
    expect(receiver[2].tone).toBe("ok");
    expect(receiver[2].rows).toContainEqual({
      label: "Vídeo aqui",
      value: "Chegando",
    });
    expect(receiver[3].rows).toContainEqual({
      label: "Neste aparelho",
      value: "Você recebe",
    });
    expect(receiver[3].tone).toBe("ok");

    const lost = buildDetails({
      ...room,
      sending: { active: false },
      receiving: { active: true, connected: false },
    });
    expect(lost[2].tone).toBe("warn");
    expect(lost[2].rows).toContainEqual({
      label: "Vídeo aqui",
      value: "Reconectando",
    });
    expect(lost[3].rows).toContainEqual({
      label: "Situação",
      value: "Aguardando a transmissão",
    });
    expect(lost[3].tone).toBe("quiet");

    const sender = buildDetails({
      ...room,
      receiving: { active: false },
    });
    expect(sender[3].rows).toContainEqual({
      label: "Neste aparelho",
      value: "Você transmite",
    });
  });

  it("marks a paused source as paused, not playing", () => {
    const sections = buildDetails({
      source: { kind: "file" },
      playback: { playing: false, audio: { kind: "idle" }, volumePct: 40 },
    });
    expect(sections[3].tone).toBe("quiet");
    expect(sections[3].rows).toContainEqual({
      label: "Situação",
      value: "Pausado",
    });
    expect(sections[3].rows).toContainEqual({
      label: "Volume do player",
      value: "40%",
    });
  });

  it("does not show a stale connection reading for an inactive stream", () => {
    const sections = buildDetails({
      source: { kind: "none" },
      receiving: { active: false, connected: false },
      connection: { rttMs: 30, packetLossPct: 0.1 },
    });
    expect(sections[2].rows.some((r) => r.label === "Conexão")).toBe(false);
    expect(sections[2].tone).toBe("quiet");
  });
});

describe("connectionQuality", () => {
  it("grades with thresholds and stays silent without data", () => {
    expect(connectionQuality({ rttMs: 30, packetLossPct: 0.2 })?.label).toBe("Conexão boa");
    expect(connectionQuality({ rttMs: 150, packetLossPct: 1 })?.label).toBe(
      "Conexão instável",
    );
    expect(connectionQuality({ rttMs: 400, packetLossPct: 9 })?.label).toBe(
      "Conexão fraca",
    );
    expect(connectionQuality({} )).toBeNull();
    expect(connectionQuality(undefined)).toBeNull();
  });

  it("uses loss alone when latency is missing, and the other way round", () => {
    expect(connectionQuality({ packetLossPct: 8 })?.label).toBe("Conexão fraca");
    expect(connectionQuality({ rttMs: 40 })?.label).toBe("Conexão boa");
  });
});
