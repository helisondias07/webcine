/**
 * Navigation and tablet regression for the interface lot, run against the
 * preview page and the entry page. Exits non-zero on the first failed check.
 * Usage: node scripts/ui-lote-check.mjs
 */
import { chromium } from "@playwright/test";

const AFTER = "http://127.0.0.1:5783";
const chrome =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
  "C:/Program Files/Google/Chrome/Application/chrome.exe";

const results = [];
let failures = 0;

function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (!ok) {
    failures += 1;
  }
}

const browser = await chromium.launch({ executablePath: chrome });

async function pageAt(url, width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(url, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(300);
  return page;
}

const overflow = (page) =>
  page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
  }));

for (const [w, h, label] of [
  [375, 812, "telefone retrato"],
  [768, 1024, "tablet retrato"],
  [1024, 768, "tablet paisagem"],
  [1280, 800, "desktop"],
]) {
  const page = await pageAt(`${AFTER}/preview.html?sound=inherited`, w, h);
  const o = await overflow(page);
  check(`${label} sem rolagem horizontal`, o.doc <= 0 && o.body <= 0, `doc=${o.doc} body=${o.body}`);
  const stage = await page.locator('[role="group"]').first().boundingBox();
  check(`${label} palco visível`, Boolean(stage && stage.height >= 190 && stage.width > 200));
  const actions = await page.getByRole("heading", { name: "Criar sala" }).count();
  const join = await page.getByRole("heading", { name: "Entrar com código" }).count();
  check(`${label} duas ações de entrada`, actions === 1 && join === 1);
  await page.close();
}

// inherited mute: Ativar som must be visible and act only on request.
{
  const page = await pageAt(`${AFTER}/preview.html?sound=inherited`, 768, 1024);
  const notice = page.getByRole("status").filter({ hasText: "Ativar som" });
  check("mudo herdado mostra Ativar som", (await notice.count()) > 0);
  const chipBefore = await page.getByText("chega sem som no seu aparelho").count();
  check("mudo herdado explica o estado em texto", chipBefore > 0);
  await notice.getByRole("button", { name: "Ativar som" }).click();
  await page.waitForTimeout(200);
  check(
    "Ativar som só tira o mudo depois do toque",
    (await page.getByRole("status").filter({ hasText: "Ativar som" }).count()) === 0,
  );
  await page.close();
}

// chosen mute: state text, no activate button, help keeps the choice.
{
  const page = await pageAt(`${AFTER}/preview.html?sound=chosen&panel=details`, 1280, 800);
  const stage = page.locator('[role="group"]').first();
  await stage.hover();
  await page.waitForTimeout(200);
  check(
    "mudo escolhido aparece como escolha da pessoa",
    (await page.getByText("Som desligado por você").count()) > 0,
  );
  check(
    "mudo escolhido não oferece Ativar som automático",
    (await page.getByRole("status").filter({ hasText: "Ativar som" }).count()) === 0,
  );
  check(
    "detalhes explicam que o volume não sobe sozinho",
    (await page.getByText("O WebCine não aumenta o volume sozinho").count()) > 0,
  );
  await page.close();
}

// chosen mute plus a browser block: one notice, the choice wins.
{
  const page = await pageAt(`${AFTER}/preview.html?sound=chosen-blocked&panel=details`, 768, 1024);
  const stage = page.locator('[role="group"]').first();
  await stage.hover();
  await page.waitForTimeout(200);
  const statuses = await page.locator('[role="status"]').allTextContents();
  check("caso combinado mostra um aviso só", statuses.length <= 1, `status=${statuses.length}`);
  check(
    "caso combinado não oferece Ativar som",
    (await page.getByRole("button", { name: "Ativar som" }).count()) === 0,
  );
  check(
    "caso combinado mantém a escolha em texto",
    (await page.getByText("Som desligado por você").count()) > 0,
  );
  check(
    "caso combinado registra o bloqueio como informação",
    (await page.getByText("o navegador também aguarda um toque", { exact: false }).count()) > 0,
  );
  await page.close();
}

// idle chrome hides, a tap or a key brings it back.
{
  const page = await pageAt(`${AFTER}/preview.html?sound=ok`, 1280, 800);
  const shell = page.locator('[role="group"]').first();
  check("controles visíveis ao chegar", (await shell.getAttribute("data-chrome")) === "visible");
  await page.waitForTimeout(3800);
  check("controles saem após o tempo ocioso", (await shell.getAttribute("data-chrome")) === "hidden");
  await page.mouse.move(640, 300);
  await page.waitForTimeout(150);
  check("um movimento revela os controles", (await shell.getAttribute("data-chrome")) === "visible");
  await page.waitForTimeout(3800);
  await shell.focus();
  await page.waitForTimeout(150);
  check("foco por teclado revela os controles", (await shell.getAttribute("data-chrome")) === "visible");
  await page.close();
}

// panels keep the film mounted and the page free of horizontal scroll.
{
  const page = await pageAt(`${AFTER}/preview.html?sound=ok&panel=chat`, 768, 1024);
  const media = page.locator('main img[alt="Quadro sintetico de teste"]');
  const before = await media.boundingBox();
  check("chat aberto no tablet retrato", await page.locator('[data-testid="chat-body"]').isVisible());
  await page.locator('[data-testid="panel-chat"] button[aria-expanded]').click();
  await page.waitForTimeout(250);
  const after = await media.boundingBox();
  check("fechar o painel não desmonta o filme", Boolean(after));
  check(
    "fechar o painel não muda o tamanho do filme",
    Boolean(before && after && before.width === after.width && before.height === after.height),
  );
  const o = await overflow(page);
  check("painel aberto e fechado sem rolagem horizontal", o.doc <= 0 && o.body <= 0, `doc=${o.doc}`);
  await page.close();
}

// fullscreen keeps the notice layer inside the same element.
{
  const page = await pageAt(`${AFTER}/preview.html?sound=blocked`, 1024, 768);
  const shell = page.locator('[role="group"]').first();
  await shell.hover();
  await page.waitForTimeout(150);
  await page.getByRole("button", { name: "Tela cheia" }).click();
  await page.waitForTimeout(400);
  const full = await page.evaluate(() => Boolean(document.fullscreenElement));
  if (full) {
    check("tela cheia abre com o aviso dentro do player", (await page.getByRole("status").filter({ hasText: "Ativar som" }).count()) > 0);
    await page.getByRole("button", { name: "Sair da tela cheia" }).click();
    await page.waitForTimeout(400);
    check("tela cheia encerra pelo próprio botão", (await page.evaluate(() => Boolean(document.fullscreenElement))) === false);
  } else {
    results.push("SKIP tela cheia (o navegador headless recusou requestFullscreen)");
  }
  await page.close();
}

// entry page: two visible actions, code validation, no navigation on error.
{
  const page = await pageAt(`${AFTER}/`, 375, 812);
  check("início mostra Criar sala", (await page.getByRole("heading", { name: "Criar sala" }).count()) === 1);
  check("início mostra Entrar com código", (await page.getByRole("heading", { name: "Entrar com código" }).count()) === 1);
  await page.getByLabel("Código ou link do convite").fill("ab");
  await page.getByRole("button", { name: "Entrar na sala" }).click();
  await page.waitForTimeout(200);
  const alert = page.getByRole("alert");
  check("código inválido explica o que corrigir", (await alert.count()) === 1);
  check("código inválido não navega", new URL(page.url()).pathname === "/");
  const o = await overflow(page);
  check("início em 375 sem rolagem horizontal", o.doc <= 0 && o.body <= 0, `doc=${o.doc}`);
  await page.close();
}

await browser.close();
console.log(results.join("\n"));
console.log(`\n${results.filter((r) => r.startsWith("PASS")).length} PASS, ${failures} FAIL, ${results.filter((r) => r.startsWith("SKIP")).length} SKIP`);
process.exit(failures ? 1 : 0);
