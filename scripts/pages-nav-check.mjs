// Real navigation check for the static GitHub Pages package.
// Serves the built folder the way Pages does (404.html for unknown paths,
// directory redirects) and drives it in Chromium. Local only, no publish.
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { resolve, join, extname, sep } from "node:path";
import { chromium } from "@playwright/test";

const site = resolve(process.argv[2] || "build-pages");
const out = resolve(process.argv[3] || "pages-nav-check.json");
if (!existsSync(join(site, "index.html")) || !existsSync(join(site, "404.html"))) {
  console.error("missing index.html or 404.html in " + site);
  process.exit(1);
}
const apiOrigin = String(
  process.env.WEBCINE_API_ORIGIN || "",
).replace(/\/+$/, "");
if (!apiOrigin) {
  console.error(
    "WEBCINE_API_ORIGIN is required; there is no provider default after removing Render",
  );
  process.exit(1);
}
if (/onrender\.com/i.test(apiOrigin)) {
  console.error("WEBCINE_API_ORIGIN must not point to the retired Render service");
  process.exit(1);
}
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".xml": "application/xml",
  ".txt": "text/plain; charset=utf-8",
};

function sendFile(res, file, status) {
  res.writeHead(status, {
    "Content-Type": types[extname(file)] || "application/octet-stream",
    "Cache-Control": file.endsWith(".html") ? "max-age=600" : "max-age=0",
  });
  res.end(readFileSync(file));
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const pathname = decodeURIComponent(url.pathname);
  const candidate = resolve(site, "." + pathname);
  if (!candidate.startsWith(site + sep) && candidate !== site) {
    res.writeHead(403).end();
    return;
  }
  if (existsSync(candidate)) {
    const stat = statSync(candidate);
    if (stat.isDirectory()) {
      if (!pathname.endsWith("/")) {
        res.writeHead(301, { Location: pathname + "/" + url.search });
        res.end();
        return;
      }
      const index = join(candidate, "index.html");
      if (existsSync(index)) {
        sendFile(res, index, 200);
        return;
      }
    } else if (stat.isFile()) {
      sendFile(res, candidate, 200);
      return;
    }
  }
  sendFile(res, join(site, "404.html"), 404);
});

await new Promise((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

const executablePath = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((candidate) => candidate && existsSync(candidate));
const browser = await chromium.launch({ executablePath });

const results = [];
async function check(
  name,
  path,
  expectedPath,
  expectedStatus,
  expectedCall,
  width,
  expectedText,
  expectedSearch = "",
  expectedHash = "",
) {
  const context = await browser.newContext({
    viewport: { width, height: width < 600 ? 812 : 800 },
  });
  const calls = [];
  const pageErrors = [];
  const consoleErrors = [];
  await context.route(apiOrigin + "/**", (route) => {
    const url = new URL(route.request().url());
    calls.push(url.pathname);
    if (url.pathname === "/metadata") {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: "{}",
      });
      return;
    }
    if (url.pathname.startsWith("/resolveRoom/")) {
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          roomId: "sala-resolvida",
          vanity: decodeURIComponent(url.pathname.split("/").pop() || ""),
        }),
      });
      return;
    }
    if (url.pathname.startsWith("/resolveShard/")) {
      route.fulfill({ status: 200, contentType: "text/plain", body: "" });
      return;
    }
    route.abort();
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  const response = await page.goto(base + path, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  const status = response ? response.status() : 0;
  await page.waitForSelector("#root", { timeout: 15000 });
  await page.waitForTimeout(1200);
  const url = new URL(page.url());
  const horizontal = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 1,
  );
  const rootText = (await page.locator("#root").innerText().catch(() => "")) || "";
  const callSeen = expectedCall ? calls.includes(expectedCall) : true;
  const pathOk = url.pathname === expectedPath;
  const statusOk = status === expectedStatus;
  const contentOk = expectedText ? rootText.includes(expectedText) : true;
  const searchOk = url.search === expectedSearch;
  const hashOk = url.hash === expectedHash;
  const noise = consoleErrors.filter(
    (text) =>
      !/socket|websocket|Failed to load resource|ERR_|resolveShard|resolveRoom/i.test(
        text,
      ),
  );
  const pass =
    pathOk &&
    statusOk &&
    contentOk &&
    searchOk &&
    hashOk &&
    !horizontal &&
    callSeen &&
    pageErrors.length === 0;
  results.push({
    name,
    path,
    status,
    expectedStatus,
    finalPath: url.pathname,
    expectedPath,
    search: url.search,
    hash: url.hash,
    calls,
    expectedCall,
    callSeen,
    contentOk,
    expectedText,
    searchOk,
    hashOk,
    horizontal,
    pageErrors,
    consoleErrors: noise,
    rootText: rootText.slice(0, 120),
    pass,
  });
  await context.close();
}

try {
  await check("home-375", "/", "/", 200, null, 375, "Criar sala");
  await check("home-1280", "/", "/", 200, null, 1280, "Criar sala");
  await check("faq-1280", "/faq", "/faq/", 200, null, 1280, "Perguntas frequentes");
  await check("terms-1280", "/terms", "/terms/", 200, null, 1280, "Termos de uso");
  await check(
    "privacy-1280",
    "/privacy",
    "/privacy/",
    200,
    null,
    1280,
    "Política de privacidade",
  );
  await check(
    "alias-375",
    "/r/cinema-convidado",
    "/r/cinema-convidado",
    404,
    "/resolveRoom/cinema-convidado",
    375,
  );
  await check(
    "alias-query-fragment",
    "/r/minha-sala?utm=origem#topo",
    "/r/minha-sala",
    404,
    "/resolveRoom/minha-sala",
    1280,
    undefined,
    "?utm=origem",
    "#topo",
  );
  await check(
    "watch-375",
    "/watch/abc",
    "/watch/abc",
    404,
    "/resolveShard/abc",
    375,
  );
  await check(
    "watch-1280",
    "/watch/sala-teste",
    "/watch/sala-teste",
    404,
    "/resolveShard/sala-teste",
    1280,
  );
} finally {
  await browser.close();
  server.close();
}

const report = {
  at: new Date().toISOString(),
  site,
  base,
  apiOrigin,
  results,
  pass: results.every((item) => item.pass),
  scope:
    "Real Chromium navigation over the built static package served with the Pages 404 fallback. API and socket stubbed; no production room, no publish.",
};
writeFileSync(out, JSON.stringify(report, null, 2) + "\n", { flag: "w" });
console.table(
  results.map(({ name, status, expectedStatus, finalPath, callSeen, horizontal, pass }) => ({
    name,
    status,
    expectedStatus,
    finalPath,
    callSeen,
    horizontal,
    pass,
  })),
);
if (!report.pass) process.exitCode = 1;
