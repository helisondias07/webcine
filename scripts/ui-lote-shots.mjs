/**
 * Screenshots and overflow checks for the interface lot.
 * Usage: node scripts/ui-lote-shots.mjs [outDir]
 * Needs two dev servers: 5783 (this copy) and 5784 (pristine copy, "before").
 */
import { chromium } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "C:/Games/webcine-shots";
const chrome =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
  "C:/Program Files/Google/Chrome/Application/chrome.exe";

const AFTER = "http://127.0.0.1:5783";
const BEFORE = "http://127.0.0.1:5784";

const shots = [
  { name: "antes-inicio-375", url: `${BEFORE}/`, width: 375, height: 812 },
  { name: "antes-inicio-1280", url: `${BEFORE}/`, width: 1280, height: 800 },
  { name: "depois-inicio-375", url: `${AFTER}/`, width: 375, height: 812 },
  { name: "depois-inicio-768", url: `${AFTER}/`, width: 768, height: 1024 },
  { name: "depois-inicio-1280", url: `${AFTER}/`, width: 1280, height: 800 },
  {
    name: "depois-sala-375-retrato",
    url: `${AFTER}/preview.html?sound=inherited`,
    width: 375,
    height: 812,
  },
  {
    name: "depois-sala-768-retrato-chat",
    url: `${AFTER}/preview.html?sound=inherited&panel=chat`,
    width: 768,
    height: 1024,
  },
  {
    name: "depois-sala-1024-paisagem",
    url: `${AFTER}/preview.html?sound=inherited`,
    width: 1024,
    height: 768,
  },
  {
    name: "depois-sala-1280",
    url: `${AFTER}/preview.html?sound=ok&panel=chat`,
    width: 1280,
    height: 800,
  },
  {
    name: "depois-sala-1280-mudo-escolhido",
    url: `${AFTER}/preview.html?sound=chosen&panel=details`,
    width: 1280,
    height: 800,
  },
  {
    name: "depois-sala-768-sem-som",
    url: `${AFTER}/preview.html?sound=silent`,
    width: 768,
    height: 1024,
  },
];

mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: chrome });
const problems = [];

for (const shot of shots) {
  const page = await browser.newPage({
    viewport: { width: shot.width, height: shot.height },
    deviceScaleFactor: 1,
  });
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(`${shot.name} console: ${message.text()}`);
    }
  });
  await page.goto(shot.url, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForTimeout(600);
  const overflow = await page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
  }));
  if (overflow.doc > 0 || overflow.body > 0) {
    problems.push(
      `${shot.name}: rolagem horizontal doc=${overflow.doc}px body=${overflow.body}px`,
    );
  }
  await page.screenshot({ path: join(out, `${shot.name}.png`), fullPage: false });
  await page.close();
}

await browser.close();
console.log(`shots em ${out}`);
console.log(problems.length ? `problemas:\n${problems.join("\n")}` : "sem problemas de console ou rolagem");
