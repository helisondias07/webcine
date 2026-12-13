// Preflight da suite isolada do Worker real (playwright.worker.config.ts).
// Roda uma vez antes de qualquer projeto: confirma que o endereco responde e
// que /version entrega exatamente a revisao congelada no wrangler.toml. Sem
// isso a janela pesada poderia provar o artefato antigo por engano.
export default async function globalSetup(): Promise<void> {
  const baseURL = String(process.env.WEBCINE_E2E_BASE_URL ?? "").replace(/\/+$/, "");
  const expected = String(process.env.WEBCINE_EXPECTED_REVISION ?? "");
  if (!baseURL || !/^https:\/\//i.test(baseURL)) {
    throw new Error("WEBCINE_E2E_BASE_URL ausente ou sem https");
  }
  if (!/^[0-9a-f]{40}$/i.test(expected)) {
    throw new Error("WEBCINE_EXPECTED_REVISION ausente: leia BUILD_REVISION do wrangler.toml");
  }

  const ping = await fetch(baseURL + "/ping", {
    signal: AbortSignal.timeout(10_000),
    headers: { "Cache-Control": "no-cache" },
  });
  if (!ping.ok) {
    throw new Error(`Worker indisponivel: /ping respondeu ${ping.status} em ${baseURL}`);
  }

  const response = await fetch(baseURL + "/version", {
    signal: AbortSignal.timeout(10_000),
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) {
    throw new Error(`Worker sem /version: HTTP ${response.status} em ${baseURL}`);
  }
  const body = (await response.json()) as { revision?: string | null };
  if (body.revision !== expected) {
    throw new Error(
      `Worker em ${baseURL} serve a revisao ${body.revision ?? "nula"}, ` +
        `mas o pacote congelado e ${expected}. Publique a revisao antes de rodar.`,
    );
  }
  console.log(`[e2e-worker] ${baseURL} na revisao ${expected}`);
}
