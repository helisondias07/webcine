/**
 * Cold-load measurement for the entry page: five fresh browser contexts per
 * run, no shared cache. Usage: node scripts/measure-open.mjs <url> [runs]
 */
import { chromium } from "@playwright/test";

const url = process.argv[2];
const runs = Number(process.argv[3] ?? 5);
const chrome =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
  "C:/Program Files/Google/Chrome/Application/chrome.exe";

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};

const browser = await chromium.launch({ executablePath: chrome });
const samples = [];

for (let i = 0; i < runs; i += 1) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const started = Date.now();
  await page.goto(url, { waitUntil: "load" });
  const wall = Date.now() - started;
  const perf = await page.evaluate(() => {
    const nav = performance.getEntriesByType("navigation")[0];
    const paint = performance.getEntriesByName("first-contentful-paint")[0];
    const resources = performance.getEntriesByType("resource");
    const transfer = resources.reduce((sum, r) => sum + (r.transferSize || 0), 0);
    return {
      dcl: nav ? nav.domContentLoadedEventEnd : 0,
      load: nav ? nav.loadEventEnd : 0,
      fcp: paint ? paint.startTime : 0,
      transfer: transfer + (nav ? nav.transferSize || 0 : 0),
      requests: resources.length + 1,
    };
  });
  samples.push({ wall, ...perf });
  await context.close();
}

await browser.close();

const pick = (key) => samples.map((s) => Math.round(s[key]));
console.log(JSON.stringify({ url, runs, samples }));
console.log(
  `mediana: FCP ${Math.round(median(pick("fcp")))} ms, DCL ${Math.round(
    median(pick("dcl")),
  )} ms, load ${Math.round(median(pick("load")))} ms, parede ${Math.round(
    median(pick("wall")),
  )} ms, transferencia ${Math.round(median(pick("transfer")) / 1024)} kB, ${Math.round(
    median(pick("requests")),
  )} requisicoes`,
);
