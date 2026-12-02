import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ context }) => {
  await context.route(
    (url) => !["localhost", "127.0.0.1"].includes(url.hostname),
    (route) => route.abort(),
  );
});

async function createRoom(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Nova sala" }).first().click();
  await expect(page).toHaveURL(/\/watch\/[a-z0-9-]+/);
  await expect.poll(() => isConnected(page)).toBe(true);
  return page.url();
}

const isConnected = (page: Page) =>
  page.evaluate(() => Boolean(window.watchparty?.socket?.connected));

test("a busca pela sala aceita nova tentativa no mesmo endereço", async ({ page }) => {
  const roomUrl = await createRoom(page);
  let unavailable = true;
  await page.route("**/resolveShard/*", (route) => {
    return unavailable ? route.abort("connectionfailed") : route.continue();
  });
  await page.reload();
  const failure = page.getByRole("dialog", {
    name: "Não foi possível carregar a sala. Verifique sua conexão.",
  });
  await expect(failure).toBeVisible();

  unavailable = false;
  await failure.getByRole("button", { name: "Tentar novamente" }).click();
  await expect.poll(() => isConnected(page)).toBe(true);
  await expect(page).toHaveURL(roomUrl);
  await expect(failure).toBeHidden();
});

test("convite mostra o resultado real da cópia e permite copiar manualmente", async ({ page }) => {
  await page.addInitScript(() => {
    let failNextWrite = true;
    Object.defineProperty(navigator, "clipboard", {
      value: {
        async writeText(text: string) {
          if (failNextWrite) {
            failNextWrite = false;
            throw new DOMException("Clipboard blocked", "NotAllowedError");
          }
          (window as typeof window & { testCopiedLink: string }).testCopiedLink = text;
        },
      },
    });
  });
  const roomUrl = await createRoom(page);
  await page.getByRole("button", { name: "Convidar pessoas" }).click();
  const dialog = page.getByRole("dialog", { name: "Convide pessoas para assistir junto" });
  const copy = dialog.getByRole("button", { name: "Copiar link" });
  const feedback = dialog.getByRole("status");
  const link = dialog.getByRole("textbox", { name: "Link da sala" });
  await copy.click();
  await expect(feedback).toContainText("Não foi possível copiar.");
  await expect(link).toBeFocused();
  expect(await link.evaluate((input: HTMLInputElement) =>
    input.value.slice(input.selectionStart ?? 0, input.selectionEnd ?? 0),
  )).toBe(roomUrl);

  await copy.click();
  await expect(feedback).toHaveText("Link copiado.");
  expect(await page.evaluate(() =>
    (window as typeof window & { testCopiedLink: string }).testCopiedLink,
  )).toBe(roomUrl);
});

test("duas abas só trocam a sessão mediante ação explícita", async ({ page, context }) => {
  const roomUrl = await createRoom(page);
  const secondTab = await context.newPage();
  await secondTab.goto(roomUrl);
  const replaced = (tab: Page) => tab.getByRole("dialog", { name: "A sala foi aberta em outra aba." });
  await expect(replaced(page)).toBeVisible();
  await expect.poll(() => isConnected(secondTab)).toBe(true);
  expect(await isConnected(page)).toBe(false);

  await replaced(page).getByRole("button", { name: "Usar esta aba" }).click();
  await expect(replaced(secondTab)).toBeVisible();
  await expect.poll(() => isConnected(page)).toBe(true);
  expect(await isConnected(secondTab)).toBe(false);
});

test("HLS indisponível libera o carregamento e informa como continuar", async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit local não expõe o suporte de mídia necessário.");
  const roomUrl = await createRoom(page);
  await page.route("**/playlist-indisponivel.m3u8", (route) =>
    route.fulfill({ status: 404, body: "Not found" }),
  );
  await page.evaluate((origin) => {
    window.watchparty.socket?.emit("CMD:host", `${origin}/playlist-indisponivel.m3u8`);
  }, new URL(roomUrl).origin);

  await expect(page.getByText("Não foi possível reproduzir este vídeo")).toBeVisible({ timeout: 15_000 });
});

test("tela cheia é operável por teclado e usa o vídeo quando a API padrão não existe", async ({ page }) => {
  const roomUrl = await createRoom(page);
  await page.route("**/video-demo.mp4", (route) =>
    route.fulfill({ status: 404, body: "Not found" }),
  );
  await page.evaluate((origin) => {
    window.watchparty.socket?.emit("CMD:host", `${origin}/video-demo.mp4`);
    const container = document.getElementById("watchPlayerShell")!;
    const video = document.getElementById("leftVideo")!;
    Object.defineProperty(container, "requestFullscreen", { value: undefined });
    Object.defineProperty(video, "webkitEnterFullscreen", {
      value: () => { video.dataset.nativeFullscreen = "true"; },
    });
  }, new URL(roomUrl).origin);

  const fullscreen = page.getByRole("button", { name: "Tela cheia" });
  await fullscreen.focus();
  await fullscreen.press("Enter");
  await expect(page.locator("#leftVideo")).toHaveAttribute("data-native-fullscreen", "true");
});
