import { defineConfig, devices } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";

// G4 | suite isolada contra o Worker real. Nao sobe servidor, Vite nem build:
// a baseURL vem de WEBCINE_E2E_BASE_URL (ou do Worker de producao) e a suite
// recusa endereco local, Render ou api.webcine.invalid. Nada aqui reaproveita a
// configuracao antiga, que apontava para o servidor legado em 127.0.0.1.
const fallback = "https://webcine-edge.closedfps.workers.dev";
const baseURL = String(process.env.WEBCINE_E2E_BASE_URL || fallback)
  .trim()
  .replace(/\/+$/, "");
if (!/^https:\/\/[^/\s]+$/i.test(baseURL)) {
  throw new Error(
    "WEBCINE_E2E_BASE_URL deve ser uma origem https sem caminho: " + baseURL,
  );
}
if (/onrender\.com|api\.webcine\.invalid|localhost|127\.0\.0\.1|\[::1\]/i.test(baseURL)) {
  throw new Error(
    "WEBCINE_E2E_BASE_URL aponta para o servidor antigo ou local: " + baseURL,
  );
}

const manifest = readFileSync(new URL("./wrangler.toml", import.meta.url), "utf8");
const expectedRevision = manifest.match(
  /BUILD_REVISION\s*=\s*"([0-9a-f]{40})"/i,
)?.[1];
if (!expectedRevision) {
  throw new Error("BUILD_REVISION ausente em wrangler.toml");
}
// O preflight compara /version com esta revisao antes de abrir qualquer aba.
process.env.WEBCINE_E2E_BASE_URL = baseURL;
process.env.WEBCINE_EXPECTED_REVISION = expectedRevision;

const localChromiumExecutable = [
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find((candidate) => candidate && existsSync(candidate));

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [
    ["list"],
    ["json", { outputFile: "test-results/e2e-worker/report.json" }],
  ],
  outputDir: "./test-results/e2e-worker/artifacts",
  globalSetup: "./tests/e2e/worker-revision.setup.ts",
  use: {
    baseURL,
    trace: "off",
    video: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1366, height: 768 },
        launchOptions: { executablePath: localChromiumExecutable },
      },
    },
    {
      name: "mobile-320",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 320, height: 720 },
        launchOptions: { executablePath: localChromiumExecutable },
      },
    },
    {
      name: "mobile-390",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        launchOptions: { executablePath: localChromiumExecutable },
      },
    },
    {
      // Exige o WebKit do Playwright instalado (npx playwright install webkit).
      // O projeto antigo documentava crash no Linux; aqui e Windows e a prova
      // de tablet e obrigatoria na janela pesada.
      name: "tablet-webkit",
      use: {
        browserName: "webkit",
        viewport: { width: 810, height: 1080 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
});
