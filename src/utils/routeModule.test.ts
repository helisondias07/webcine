import { describe, expect, it, vi } from "vitest";
import { loadRouteModule } from "./routeModule";

function page(online = true) {
  const values = new Map<string, string>();
  return {
    navigator: { onLine: online },
    location: { pathname: "/watch/room", reload: vi.fn() },
    sessionStorage: {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key, value) => values.set(key, value)),
      removeItem: vi.fn((key) => values.delete(key)),
    },
  };
}

function unavailable(): Promise<string> {
  return Promise.reject(new Error("Unable to load the current route module"));
}

describe("lazy route loading", () => {
  it("retries a failed import once for the same URL and returns the fallback", async () => {
    const tab = page();
    expect(await loadRouteModule(unavailable, "fallback", tab)).toBe("fallback");
    expect(await loadRouteModule(unavailable, "fallback", tab)).toBe("fallback");
    expect(tab.location.reload).toHaveBeenCalledTimes(1);
    expect(tab.sessionStorage.setItem).toHaveBeenCalledWith("webcine:route-retry:/watch/room", "1");
  });

  it("shows the manual retry directly when offline or session storage is blocked", async () => {
    const offline = page(false);
    expect(await loadRouteModule(unavailable, "fallback", offline)).toBe("fallback");
    expect(offline.location.reload).not.toHaveBeenCalled();

    const restricted = page();
    restricted.sessionStorage.setItem.mockImplementationOnce(() => {
      throw new Error("Session storage disabled");
    });
    expect(await loadRouteModule(unavailable, "fallback", restricted)).toBe("fallback");
    expect(restricted.location.reload).not.toHaveBeenCalled();
  });

  it("refreshes the retry allowance after a successful route load", async () => {
    const tab = page();
    await loadRouteModule(unavailable, "fallback", tab);
    expect(await loadRouteModule(async () => "loaded", "fallback", tab)).toBe("loaded");
    await loadRouteModule(unavailable, "fallback", tab);
    expect(tab.location.reload).toHaveBeenCalledTimes(2);
  });
});
