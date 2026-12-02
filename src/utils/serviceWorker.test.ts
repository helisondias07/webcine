import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const origin = "https://webcine.test";
const source = readFileSync(new URL("../../public/sw.min.js", import.meta.url), "utf8");

function worker() {
  const assets = new Map<string, Response>();
  const cache = {
    match: vi.fn(async (request: Request | string) =>
      typeof request === "string" ? undefined : assets.get(request.url),
    ),
    put: vi.fn(async (request: Request, response: Response) => {
      assets.set(request.url, response);
    }),
    keys: vi.fn(async () => [...assets.keys()].map((url) => new Request(url))),
    delete: vi.fn(async (request: Request) => assets.delete(request.url)),
  };
  const offline = { match: vi.fn(async () => new Response("offline")) };
  const caches = {
    open: vi.fn(async (key: string) => key.startsWith("webcine-shell-") ? offline : cache),
  };
  const network = vi.fn(async (_request: Request) => {
    const response = new Response("from network");
    Object.defineProperty(response, "type", { value: "basic" });
    return response;
  });
  const listeners = new Map<string, (event: object) => void>();
  runInNewContext(source, {
    self: {
      location: { origin },
      registration: { scope: `${origin}/` },
      addEventListener: (type: string, listener: (event: object) => void) =>
        listeners.set(type, listener),
    },
    caches,
    fetch: network,
    Response,
    Request,
    URL,
  });

  const simulateFetch = (request: Request | Partial<Request>, preloadResponse = Promise.resolve<Response | undefined>(undefined)) => {
    let response: Promise<Response> | undefined;
    const work: Promise<unknown>[] = [];
    listeners.get("fetch")?.({
      request,
      preloadResponse,
      respondWith: (value: Promise<Response>) => {
        response = value;
      },
      waitUntil: (promise: Promise<unknown>) => work.push(promise),
    });
    return { response, work };
  };

  return { assets, caches, cache, offline, network, simulateFetch };
}

describe("service worker", () => {
  it("stores current hashed assets and trims the oldest cached entries on fetch", async () => {
    const { assets, network, simulateFetch } = worker();
    for (let i = 0; i < 120; i++) {
      assets.set(`${origin}/assets/old-${i}.js`, new Response("old code"));
    }
    const request = new Request(`${origin}/assets/new-123.js`);
    const { response, work } = simulateFetch(request);
    expect(await response?.then((result) => result.text())).toBe("from network");
    expect(work.length).toBeGreaterThan(0);
    await Promise.all(work);
    expect(assets.size).toBe(120);
    expect(assets.has(`${origin}/assets/old-0.js`)).toBe(false);
    expect(assets.has(request.url)).toBe(true);

    const next = simulateFetch(request);
    expect(await next.response?.then((result) => result.text())).toBe("from network");
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("uses the network when storage for assets is unavailable", async () => {
    const { caches, simulateFetch } = worker();
    caches.open.mockRejectedValueOnce(new Error("cache disabled"));
    const { response, work } = simulateFetch(new Request(`${origin}/assets/new-123.js`));
    expect(await response?.then((result) => result.text())).toBe("from network");
    await Promise.all(work);
  });

  it("tries regular navigation if preload rejects and falls back only on network failure", async () => {
    const { network, offline, simulateFetch } = worker();
    const navigation = { url: `${origin}/watch/room`, method: "GET", mode: "navigate" } as const;
    const first = simulateFetch(navigation, Promise.reject(new Error("preload cancelled")));
    expect(await first.response?.then((result) => result.text())).toBe("from network");
    expect(offline.match).not.toHaveBeenCalled();

    network.mockRejectedValueOnce(new Error("offline"));
    const second = simulateFetch(navigation);
    expect(await second.response?.then((result) => result.text())).toBe("offline");
  });

  it("leaves media, APIs, and partial asset responses outside the cache", () => {
    const { simulateFetch, caches } = worker();
    const requests = [
      new Request(`${origin}/webrtc/ice`),
      new Request(`${origin}/socket.io`),
      new Request(`${origin}/stream/movie.mp4`),
      new Request(`${origin}/assets/sample.mp4`, { headers: { Range: "bytes=0-100" } }),
      new Request("https://cdn.example/assets/foreign.js"),
    ];
    for (const request of requests) {
      expect(simulateFetch(request).response).toBeUndefined();
    }
    expect(caches.open).not.toHaveBeenCalled();
  });
});
