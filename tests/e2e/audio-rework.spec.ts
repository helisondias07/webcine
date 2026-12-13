import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

type DiagEvent = { name: string; detail?: string; sinceStartMs: number };

async function prepareIdentity(page: Page, name: string) {
  await page.addInitScript((displayName) => {
    window.localStorage.setItem("watchparty-showchatcolumn", "0");
    window.localStorage.setItem("watchparty-username", displayName);
  }, name);
}

async function installSyntheticScreenShare(
  page: Page,
  delayedAudio = false,
) {
  await page.addInitScript((delayAudio) => {
    const makeShare = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext("2d");
      context?.fillRect(0, 0, canvas.width, canvas.height);
      let frame = 0;
      window.setInterval(() => {
        if (context) {
          context.fillStyle = `hsl(${++frame % 360} 50% 50%)`;
          context.fillRect(0, 0, canvas.width, canvas.height);
        }
      }, 100);
      const videoStream = canvas.captureStream(10);
      const audioContext = new AudioContext();
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      gain.gain.value = 1;
      const destination = audioContext.createMediaStreamDestination();
      oscillator.connect(gain);
      gain.connect(destination);
      oscillator.start();
      const stream = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...(delayAudio ? [] : destination.stream.getAudioTracks()),
      ]);
      const share = {
        addAudio() {
          const track = destination.stream.getAudioTracks()[0];
          stream.addTrack(track);
          stream.dispatchEvent(new MediaStreamTrackEvent("addtrack", { track }));
        },
        setGain(value: number) {
          void audioContext.resume();
          gain.gain.value = value;
        },
        resume() {
          void audioContext.resume();
        },
        stream,
      };
      return share;
    };

    const install = () => {
      Object.defineProperty(navigator.mediaDevices, "getDisplayMedia", {
        configurable: true,
        value: async () => {
          // A stopped share ends its tracks, so each call needs a fresh stream.
          const share = makeShare();
          share.resume();
          (window as any).__syntheticShare = share;
          return share.stream;
        },
      });
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", install, { once: true });
    } else {
      install();
    }
  }, delayedAudio);
}

async function installViewerHooks(
  page: Page,
  options: {
    blockAutoplay?: boolean;
    hideAudioStats?: boolean;
    freezeAudioStats?: boolean;
  } = {},
) {
  await page.addInitScript((config) => {
    const connections: RTCPeerConnection[] = [];
    const Original = window.RTCPeerConnection;
    window.RTCPeerConnection = new Proxy(Original, {
      construct(target, args: ConstructorParameters<typeof RTCPeerConnection>) {
        const connection = new target(...args);
        const originalClose = connection.close.bind(connection);
        (connection as any).__closedByCode = false;
        connection.close = () => {
          (connection as any).__closedByCode = true;
          originalClose();
        };
        connections.push(connection);
        return connection;
      },
    });

    (window as any).__closedPcCount = () =>
      connections.filter((connection) => (connection as any).__closedByCode)
        .length;

    const originalGetStats = RTCPeerConnection.prototype.getStats;
    RTCPeerConnection.prototype.getStats = async function (
      ...args: Parameters<RTCPeerConnection["getStats"]>
    ) {
      const report = await originalGetStats.apply(this, args as any);
      if (!config.hideAudioStats && !config.freezeAudioStats) {
        return report;
      }
      const filtered = new Map<string, any>();
      report.forEach((value: any, key: string) => {
        if (value.type === "inbound-rtp" && value.kind === "audio") {
          if (config.freezeAudioStats) {
            filtered.set(key, {
              type: "inbound-rtp",
              kind: "audio",
              totalSamplesReceived: 48_000,
              packetsReceived: 100,
            });
          }
          return;
        }
        filtered.set(key, value);
      });
      return filtered as unknown as RTCStatsReport;
    };

    (window as any).__readAudioSamples = async () => {
      const connection = connections.find(
        (pc) => pc.connectionState === "connected",
      );
      const stats = await connection?.getStats();
      let total = 0;
      let seen = false;
      stats?.forEach((report: any) => {
        if (report.type === "inbound-rtp" && report.kind === "audio") {
          seen = true;
          total += Number(
            report.totalSamplesReceived ?? report.packetsReceived ?? 0,
          );
        }
      });
      return seen ? total : null;
    };

    if (config.blockAutoplay) {
      // Playwright evaluations can count as activation in Chromium. Model the
      // browser policy so only a real "Ativar som" tap unlocks this element.
      let tappedSoundButton = false;
      document.addEventListener(
        "click",
        (event) => {
          if (
            event.isTrusted &&
            event.target instanceof Element &&
            event.target.closest("button")?.textContent?.trim() ===
              "Ativar som"
          ) {
            tappedSoundButton = true;
          }
        },
        { capture: true },
      );
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        if (
          this.id === "leftVideo" &&
          this.srcObject instanceof MediaStream &&
          this.srcObject.getAudioTracks().length &&
          !this.muted &&
          !tappedSoundButton
        ) {
          return Promise.reject(
            new DOMException("Gesture required", "NotAllowedError"),
          );
        }
        return play.call(this);
      };
    }
  }, options);
}

async function createRoom(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Nova sala" }).first().click();
  await expect(page).toHaveURL(/\/watch\/[a-z0-9-]+/);
  await expect(page.locator("#watchPlayerShell")).toBeVisible();
  return page.url();
}

async function startSyntheticShare(page: Page) {
  await page.getByTestId("empty-screenshare-button").click();
  await page
    .getByRole("dialog", { name: "Compartilhar tela" })
    .getByRole("button", { name: "Escolher o que compartilhar" })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.watchparty?.socket?.connected ?? false))
    .toBe(true);
}

async function stopSyntheticShare(page: Page) {
  await page.getByRole("button", { name: "Parar compartilhamento" }).click();
}

async function connectViewer(
  host: Page,
  viewer: Page,
  options?: { debugDetails?: boolean },
) {
  const roomUrl = await createRoom(host);
  await viewer.goto(
    options?.debugDetails ? `${roomUrl}?debug=details` : roomUrl,
  );
  await expect(viewer.locator("#watchPlayerShell")).toBeVisible();
  await expect
    .poll(() => viewer.evaluate(() => window.watchparty?.socket?.connected))
    .toBe(true);
}

async function diagnostics(page: Page): Promise<DiagEvent[]> {
  return page.evaluate(
    () =>
      ((window.watchparty as any)?.diagnostics?.getEvents?.() ?? []) as DiagEvent[],
  );
}

async function capture(page: Page, name: string) {
  const directory = process.env.AUDIO_PRINTS_DIR;
  if (!directory) {
    return;
  }
  await page.screenshot({ path: `${directory}/${name}.png` });
}

async function eventsNamed(page: Page, name: string) {
  return (await diagnostics(page)).filter((event) => event.name === name);
}

function eventsSinceLastStart(events: DiagEvent[]): DiagEvent[] {
  let start = -1;
  events.forEach((event, index) => {
    if (event.name === "share-start") {
      start = index;
    }
  });
  return start >= 0 ? events.slice(start) : events;
}

function soundAttempts(events: DiagEvent[]): DiagEvent[] {
  return eventsSinceLastStart(events).filter(
    (event) =>
      event.name === "play-attempt" &&
      Boolean(event.detail?.includes('"activateSound":true')),
  );
}

async function activateSoundIfPrompted(page: Page) {
  const prompt = page.getByRole("button", { name: "Ativar som" });
  if (await prompt.isVisible()) {
    // The prompt pulses (opacity), so actionability never settles.
    await prompt.click({ force: true });
  }
}

async function selectLocalFile(page: Page) {
  const file = path.join(
    process.cwd(),
    "video/public/clips/clip_room_active.webm",
  );
  const [chooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByTestId("empty-local-file-button").click(),
  ]);
  await chooser.setFiles(file);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (document.querySelector("#leftVideo") as HTMLVideoElement | null)
            ?.duration ?? 0,
      ),
    )
    .toBeGreaterThan(20);
}

async function readVideo(page: Page) {
  return page.locator("#leftVideo").evaluate((video: HTMLVideoElement) => ({
    playing: !video.paused,
    muted: video.muted,
    volume: video.volume,
    audio:
      (video.srcObject as MediaStream | null)?.getAudioTracks().filter(
        (track) => track.readyState === "live",
      ).length ?? 0,
  }));
}

test.describe("rework de áudio da transmissão", () => {
  test("convidada antes da transmissão: faixa tardia chega, bloqueio é avisado e um toque resolve", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext({
      viewport: { width: 810, height: 1080 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Áudio");
      await installSyntheticScreenShare(host, true);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { blockAutoplay: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);

      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        audio: 0,
      });

      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      const prompt = viewer.getByRole("button", { name: "Ativar som" });
      await expect(prompt).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => readVideo(viewer)).toEqual({
        playing: true,
        muted: true,
        volume: 1,
        audio: 1,
      });
      await capture(viewer, "01-faixa-tardia-bloqueio-810");

      // Energy arrives even while the element is muted: received audio and
      // playback are measured as two different things.
      await expect
        .poll(
          () =>
            viewer.evaluate(() => (window as any).__readAudioSamples()),
          { timeout: 15_000 },
        )
        .toBeGreaterThan(0);
      const beforeTap = await viewer.evaluate(() =>
        (window as any).__readAudioSamples(),
      );
      expect(beforeTap).toBeGreaterThan(0);

      const events = await diagnostics(viewer);
      expect(events.some((event) => event.name === "audio-track-arrival")).toBe(
        true,
      );
      expect(events.some((event) => event.name === "autoplay-blocked")).toBe(
        true,
      );
      expect(events.some((event) => event.name === "play-attempt")).toBe(true);

      await prompt.click({ force: true });
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        muted: false,
        audio: 1,
      });
      await expect
        .poll(() =>
          viewer.evaluate(() => (window as any).__readAudioSamples()),
        )
        .toBeGreaterThan(beforeTap);

      await expect(prompt).toBeHidden();
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("toque antes da faixa guarda a intenção e o áudio tardio tenta tocar", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext({
      viewport: { width: 810, height: 1080 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Intenção");
      await installSyntheticScreenShare(host, true);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { blockAutoplay: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);

      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        audio: 0,
      });
      await viewer.locator("#leftVideo").evaluate((video: HTMLVideoElement) => {
        video.volume = 0.3;
      });
      await viewer
        .locator("#leftVideo")
        .click({ force: true, position: { x: 20, y: 20 } });
      const intent = await eventsNamed(viewer, "sound-intent");
      expect(intent.length).toBeGreaterThan(0);
      expect(intent[0].detail).toBe("before-track");

      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      const prompt = viewer.getByRole("button", { name: "Ativar som" });
      await expect(prompt).toBeVisible({ timeout: 15_000 });
      await prompt.click({ force: true });
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        muted: false,
        volume: 0.3,
        audio: 1,
      });
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("Ativar som com volume herdado zero não escolhe volume e mostra ajuste", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext({
      viewport: { width: 810, height: 1080 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Volume Zero");
      await installSyntheticScreenShare(host, true);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { blockAutoplay: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        audio: 0,
      });

      await viewer.locator("#leftVideo").evaluate((video: HTMLVideoElement) => {
        video.muted = true;
        video.volume = 0;
      });
      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      const prompt = viewer.getByRole("button", { name: "Ativar som" });
      await expect(prompt).toBeVisible({ timeout: 15_000 });

      // Button activation: the tap asks for sound, never for a level.
      await prompt.click();
      await expect.poll(() => readVideo(viewer)).toEqual({
        playing: true,
        muted: false,
        volume: 0,
        audio: 1,
      });
      const notice = viewer.getByTestId("volume-needs-attention");
      await expect(notice).toBeVisible();
      await expect(notice).toContainText("volume do player está em zero");

      const volumeSlider = viewer.getByRole("slider", { name: "Volume" });
      await expect(volumeSlider).toHaveAccessibleName("Volume");
      await viewer.getByRole("button", { name: "Ajustar volume" }).click();
      const focusedRole = await viewer.evaluate(() =>
        document.activeElement?.getAttribute("role"),
      );
      expect(focusedRole).toBe("slider");
      await volumeSlider.focus();
      // Keyboard adjustment on the volume control (not a progress slider).
      await viewer.keyboard.press("ArrowRight");
      await expect
        .poll(async () => (await readVideo(viewer)).volume)
        .toBeGreaterThan(0);
      await expect(notice).toBeHidden();

      // Inherited zero again (not a slider choice), then a real touch on the
      // same control must bring sound back and remove the notice.
      await viewer.locator("#leftVideo").evaluate((video: HTMLVideoElement) => {
        video.volume = 0;
      });
      await expect(notice).toBeVisible();
      const sliderRoot = volumeSlider.locator(
        "xpath=ancestor::div[contains(@class,'mantine-Slider-root')]",
      );
      const box = await sliderRoot.boundingBox();
      expect(box).not.toBeNull();
      await viewer.touchscreen.tap(
        box!.x + box!.width * 0.36,
        box!.y + box!.height / 2,
      );
      await expect
        .poll(async () => (await readVideo(viewer)).volume)
        .toBeGreaterThan(0.2);
      expect((await readVideo(viewer)).volume).toBeLessThan(0.5);
      await expect(notice).toBeHidden();
      await capture(viewer, "07-volume-herdado-zero-810");
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("mudo herdado sem gesto não desmuta e não mexe no volume", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext({
      viewport: { width: 810, height: 1080 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Herdado");
      await installSyntheticScreenShare(host, true);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { blockAutoplay: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        audio: 0,
      });

      // Simulate the inherited element mute: no user action, chosen volume 0.3.
      await viewer.locator("#leftVideo").evaluate((video: HTMLVideoElement) => {
        video.muted = true;
        video.volume = 0.3;
      });
      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      const prompt = viewer.getByRole("button", { name: "Ativar som" });
      await expect(prompt).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => readVideo(viewer)).toEqual({
        playing: true,
        muted: true,
        volume: 0.3,
        audio: 1,
      });
      const events = await diagnostics(viewer);
      expect(
        events.some(
          (event) =>
            event.name === "mute-state" &&
            event.detail === "inherited-mute",
        ),
      ).toBe(true);
      expect(soundAttempts(events)).toHaveLength(0);
      expect(events.some((event) => event.name === "autoplay-blocked")).toBe(
        false,
      );
      await capture(viewer, "05-mudo-herdado-sem-gesto-810");

      await prompt.click({ force: true });
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        muted: false,
        volume: 0.3,
      });
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("reconexão zera a intenção antes da faixa chegar", async ({ browser }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Reconexão");
      await installSyntheticScreenShare(host, true);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { blockAutoplay: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        audio: 0,
      });

      await viewer
        .locator("#leftVideo")
        .click({ force: true, position: { x: 20, y: 20 } });
      expect((await eventsNamed(viewer, "sound-intent")).length).toBeGreaterThan(
        0,
      );
      await viewer.evaluate(() => {
        const socket = window.watchparty.socket as any;
        socket.disconnect();
        socket.connect();
      });
      await expect
        .poll(() => viewer.evaluate(() => window.watchparty?.socket?.connected))
        .toBe(true);

      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      await expect(
        viewer.getByRole("button", { name: "Ativar som" }),
      ).toBeVisible({ timeout: 15_000 });
      const events = await diagnostics(viewer);
      expect(soundAttempts(events)).toHaveLength(0);
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("intenção consumida na primeira não vaza para a segunda transmissão", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Duas");
      await installSyntheticScreenShare(host, true);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { blockAutoplay: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        playing: true,
        audio: 0,
      });

      await viewer
        .locator("#leftVideo")
        .click({ force: true, position: { x: 20, y: 20 } });
      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      const firstPrompt = viewer.getByRole("button", { name: "Ativar som" });
      await expect(firstPrompt).toBeVisible({ timeout: 15_000 });
      await firstPrompt.click({ force: true });
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        muted: false,
        audio: 1,
      });

      await stopSyntheticShare(host);
      await expect
        .poll(() => viewer.evaluate(() => window.watchparty?.socket?.connected))
        .toBe(true);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 0,
      });
      await viewer.locator("#leftVideo").evaluate((video: HTMLVideoElement) => {
        video.muted = true;
        video.volume = 0.3;
      });
      await host.evaluate(() => (window as any).__syntheticShare.addAudio());
      await expect(
        viewer.getByRole("button", { name: "Ativar som" }),
      ).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => readVideo(viewer)).toEqual({
        playing: true,
        muted: true,
        volume: 0.3,
        audio: 1,
      });
      const events = await diagnostics(viewer);
      // A new transmission starts with an empty intent: no activateSound=true
      // attempt may appear after its latest share-start.
      expect(soundAttempts(events)).toHaveLength(0);
      await capture(viewer, "06-intencao-nao-vaza-segunda-810");
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("mudo escolhido é mostrado, respeitado e sobrevive a uma nova transmissão", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext({
      viewport: { width: 810, height: 1080 },
      isMobile: true,
      hasTouch: true,
    });
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Mudo");
      await installSyntheticScreenShare(host);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer);
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });
      await activateSoundIfPrompted(viewer);
      await expect.poll(() => readVideo(viewer)).toMatchObject({ muted: false });

      await viewer.getByRole("button", { name: "Mutar" }).click();
      await expect.poll(() => readVideo(viewer)).toMatchObject({
        muted: true,
        audio: 1,
      });
      await expect(viewer.getByTestId("local-audio-choice")).toContainText(
        "Você silenciou este player",
      );
      await capture(viewer, "02-mudo-intencional-810");
      const muteEvents = await eventsNamed(viewer, "mute-state");
      expect(
        muteEvents.some((event) => event.detail === "intentional-muted"),
      ).toBe(true);

      await stopSyntheticShare(host);
      await expect
        .poll(() => viewer.evaluate(() => window.watchparty?.socket?.connected))
        .toBe(true);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
        muted: true,
      });
      // The user's mute must survive a new share: no automatic unmute and no
      // "Ativar som" that pretends the element was blocked.
      await expect(viewer.getByTestId("local-audio-choice")).toBeVisible();
      await expect(
        viewer.getByRole("button", { name: "Ativar som" }),
      ).toBeHidden();
      await capture(viewer, "03-mudo-persistiu-nova-transmissao-810");

      await viewer.getByRole("button", { name: "Desmutar" }).click();
      await expect.poll(() => readVideo(viewer)).toMatchObject({ muted: false });
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("silêncio natural não pede reenvio nem reconexão", async ({ browser }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Silêncio");
      await installSyntheticScreenShare(host);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer);
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });
      await activateSoundIfPrompted(viewer);

      await host.evaluate(() => (window as any).__syntheticShare.setGain(0));
      await viewer.waitForTimeout(9_500);
      const duringSilence = await diagnostics(viewer);
      expect(
        duringSilence.some(
          (event) =>
            event.name === "recovery-track" ||
            event.name === "recovery-reconnect",
        ),
      ).toBe(false);
      await expect.poll(() => readVideo(viewer)).toMatchObject({ playing: true });

      await host.evaluate(() => (window as any).__syntheticShare.setGain(1));
      await expect.poll(() => readVideo(viewer)).toMatchObject({ playing: true });
      const afterSpeech = await diagnostics(viewer);
      expect(
        afterSpeech.some((event) => event.name === "recovery-track"),
      ).toBe(false);
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("estatística ausente é estado desconhecido, não falha nem reconexão", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Sem Stats");
      await installSyntheticScreenShare(host);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { hideAudioStats: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });
      await activateSoundIfPrompted(viewer);

      await expect
        .poll(() => eventsNamed(viewer, "stats-unavailable"), {
          timeout: 15_000,
        })
        .not.toHaveLength(0);
      const events = await diagnostics(viewer);
      expect(
        events.some(
          (event) =>
            event.name === "recovery-track" ||
            event.name === "recovery-reconnect",
        ),
      ).toBe(false);
      await expect.poll(() => readVideo(viewer)).toMatchObject({ playing: true });
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("sala real usa o player novo, mostra detalhes e volta ao player anterior", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext({
      viewport: { width: 810, height: 1080 },
      isMobile: true,
      hasTouch: true,
    });
    const legacyContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      const legacy = await legacyContext.newPage();
      await prepareIdentity(host, "Host Integrado");
      await installSyntheticScreenShare(host);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer);
      await connectViewer(host, viewer, { debugDetails: true });
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });

      // The real room components are in the watch flow, not in the preview.
      await expect(
        viewer.getByRole("group", { name: /Filme da sala/ }),
      ).toBeVisible();
      const details = viewer.getByTestId("details-panel");
      await expect(details).toBeVisible();
      await details.getByRole("button").click();
      await expect(details.getByText("Fonte", { exact: true })).toBeVisible();
      await expect(
        details.getByText("Reprodução", { exact: true }),
      ).toBeVisible();

      // `?player=legacy` restores the previous player and keeps the room usable.
      await prepareIdentity(legacy, "Volta Player");
      await installViewerHooks(legacy);
      await legacy.goto(`${viewer.url()}?player=legacy`);
      await expect(legacy.locator("#watchPlayerShell")).toBeVisible();
      await expect
        .poll(() => legacy.evaluate(() => window.watchparty?.socket?.connected))
        .toBe(true);
      await expect.poll(() => readVideo(legacy), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });
      await expect(
        legacy.getByRole("group", { name: /Filme da sala/ }),
      ).toHaveCount(0);
      await expect(
        legacy.getByRole("button", { name: "Mutar" }),
      ).toBeVisible();
      await expect(
        legacy.getByRole("button", { name: "Estou sem som" }),
      ).toHaveCount(0);
      await expect(
        legacy.getByRole("button", { name: "Recuperar som" }),
      ).toBeVisible();
    } finally {
      await hostContext.close();
      await viewerContext.close();
      await legacyContext.close();
    }
  });

  test("Estou sem som abre o diagnóstico de áudio, não as configurações", async ({
    browser,
  }) => {
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    const idleContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      const idle = await idleContext.newPage();
      await prepareIdentity(host, "Host Ajuda");
      await installSyntheticScreenShare(host);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer);
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });

      const help = viewer.getByRole("button", { name: "Estou sem som" });
      await expect(help).toBeVisible();
      await expect(help).toHaveCount(1);
      // The sender/owner never gets the viewer help or the technical meter.
      await expect(
        host.getByRole("button", { name: "Estou sem som" }),
      ).toHaveCount(0);
      await expect(
        host.locator('[title="Nível do áudio transmitido"]'),
      ).toHaveCount(0);
      await expect(
        host.locator('[title="A captura não inclui áudio"]'),
      ).toHaveCount(0);
      await help.click();
      const dialog = viewer.getByRole("dialog", { name: "Estou sem som" });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText("Volume deste player");
      await expect(dialog).toContainText("não mede o som físico");
      await expect(
        viewer.getByRole("dialog", { name: /Configurações/ }),
      ).toHaveCount(0);
      await dialog.getByRole("button", { name: "Fechar" }).click();
      await expect(dialog).toBeHidden();

      // An idle room has no transmission: no sound-help button at all.
      await prepareIdentity(idle, "Sala Vazia");
      await createRoom(idle);
      await expect(
        idle.getByRole("button", { name: "Estou sem som" }),
      ).toHaveCount(0);
    } finally {
      await hostContext.close();
      await viewerContext.close();
      await idleContext.close();
    }
  });

  test("envio interrompido: uma recuperação de faixa, uma reconexão e saída manual", async ({
    browser,
  }) => {
    test.setTimeout(75_000);
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Travado");
      await installSyntheticScreenShare(host);
      await prepareIdentity(viewer, "Convidada");
      await installViewerHooks(viewer, { freezeAudioStats: true });
      await connectViewer(host, viewer);
      await startSyntheticShare(host);
      await expect.poll(() => readVideo(viewer), { timeout: 15_000 }).toMatchObject({
        playing: true,
        audio: 1,
      });
      await activateSoundIfPrompted(viewer);

      await expect
        .poll(() => eventsNamed(viewer, "recovery-track"), {
          timeout: 20_000,
        })
        .toHaveLength(1);
      // The first step recovers only the audio track: no connection was closed.
      await expect
        .poll(() => viewer.evaluate(() => (window as any).__closedPcCount()))
        .toBe(0);
      await expect
        .poll(() => eventsNamed(viewer, "recovery-reconnect"), {
          timeout: 25_000,
        })
        .toHaveLength(1);
      await expect
        .poll(() => viewer.evaluate(() => (window as any).__closedPcCount()))
        .toBe(1);
      await expect(viewer.getByTestId("audio-recovery-exhausted")).toBeVisible({
        timeout: 25_000,
      });
      await capture(viewer, "04-recuperacao-esgotada-1366");
      expect(await eventsNamed(viewer, "recovery-track")).toHaveLength(1);
      expect(await eventsNamed(viewer, "recovery-reconnect")).toHaveLength(1);
      expect(await eventsNamed(viewer, "recovery-exhausted")).toHaveLength(1);
      // Exactly one full reconnect: no extra teardown after the incident.
      expect(
        await viewer.evaluate(() => (window as any).__closedPcCount()),
      ).toBe(1);

      await viewer.getByRole("button", { name: "Tentar de novo" }).click();
      await expect(viewer.getByTestId("audio-recovery-exhausted")).toBeHidden({
        timeout: 2_000,
      });
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });

  test("arquivo local sincroniza sem upload entre dois clientes", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const hostContext = await browser.newContext();
    const viewerContext = await browser.newContext();
    try {
      const host = await hostContext.newPage();
      const viewer = await viewerContext.newPage();
      await prepareIdentity(host, "Host Arquivo Local");
      await createRoom(host);
      await prepareIdentity(viewer, "Convidada Arquivo Local");
      await viewer.goto(`${host.url()}?debug=details`);
      await expect(viewer.locator("#watchPlayerShell")).toBeVisible();
      await expect
        .poll(() => viewer.evaluate(() => window.watchparty?.socket?.connected))
        .toBe(true);

      await selectLocalFile(host);
      await selectLocalFile(viewer);
      await expect
        .poll(() =>
          viewer.evaluate(
            () =>
              (document.querySelector("#leftVideo") as HTMLVideoElement | null)
                ?.duration ?? 0,
          ),
        )
        .toBeGreaterThan(20);

      const hostPlay = host.getByRole("button", { name: "Reproduzir" });
      await expect(hostPlay).toBeEnabled();
      await hostPlay.click();
      await expect
        .poll(() =>
          host.evaluate(
            () =>
              !(document.querySelector("#leftVideo") as HTMLVideoElement)
                .paused,
          ),
        )
        .toBe(true);
      await expect
        .poll(() =>
          viewer.evaluate(
            () =>
              !(document.querySelector("#leftVideo") as HTMLVideoElement)
                .paused,
          ),
        )
        .toBe(true);

      await host.waitForTimeout(10_000);
      const readTimes = async (page: Page) =>
        page.evaluate(
          () =>
            (document.querySelector("#leftVideo") as HTMLVideoElement)
              .currentTime,
        );
      const hostTime = await readTimes(host);
      const viewerTime = await readTimes(viewer);
      console.log("local-sync", {
        hostTime,
        viewerTime,
        drift: Math.abs(hostTime - viewerTime),
      });
      expect(Math.abs(hostTime - viewerTime)).toBeLessThanOrEqual(0.5);

      await host.keyboard.press("Space");
      await expect
        .poll(() =>
          viewer.evaluate(
            () => (document.querySelector("#leftVideo") as HTMLVideoElement).paused,
          ),
        )
        .toBe(true);

      // No upload: each side plays its own object URL, not a room media link.
      expect(
        await viewer.evaluate(() =>
          (document.querySelector("#leftVideo") as HTMLVideoElement).src.startsWith(
            "blob:",
          ),
        ),
      ).toBe(true);
      const details = viewer.getByTestId("details-panel");
      await details.getByRole("button").click();
      await expect(
        details.getByText("Arquivo da sala", { exact: true }),
      ).toBeVisible();
    } finally {
      await hostContext.close();
      await viewerContext.close();
    }
  });
});
