/**
 * Real entry test on the running app (not the preview): one context creates a
 * room, a second context enters with the code typed on the home page.
 * Usage: node scripts/real-entry.mjs [baseUrl]
 */
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://127.0.0.1:5783";
const chrome =
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ??
  "C:/Program Files/Google/Chrome/Application/chrome.exe";

const browser = await chromium.launch({ executablePath: chrome });
const result = { base, steps: [], pass: false };

const host = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const hostPage = await host.newPage();
await hostPage.goto(base, { waitUntil: "networkidle" });
await hostPage.getByRole("button", { name: "Nova sala" }).click();
await hostPage.waitForURL(/\/watch\//, { timeout: 30000 });
const slug = new URL(hostPage.url()).pathname.split("/").pop() ?? "";
result.steps.push({ step: "criar sala", slug, url: hostPage.url() });
result.pass = Boolean(slug);

const guest = await browser.newContext({ viewport: { width: 390, height: 844 } });
const guestPage = await guest.newPage();
await guestPage.goto(base, { waitUntil: "networkidle" });
await guestPage.getByLabel("Código ou link do convite").fill(slug);
await guestPage.getByRole("button", { name: "Entrar na sala" }).click();
await guestPage.waitForURL(new RegExp(`/watch/${slug}$`), { timeout: 30000 });
await guestPage.waitForTimeout(1500);
const text = await guestPage.locator("body").innerText();
const roomLoaded = text.includes("WEBCINE");
const error = /não foi possível|sala não encontrada|erro/i.test(text);
result.steps.push({
  step: "entrar com código",
  url: guestPage.url(),
  roomLoaded,
  errorText: error,
});
result.pass = result.pass && roomLoaded && !error;

await browser.close();
console.log(JSON.stringify(result, null, 2));
process.exit(result.pass ? 0 : 1);
