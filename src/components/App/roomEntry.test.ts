import { afterEach, expect, it, vi } from "vitest";
import { resolveRoomEntry } from "./roomEntry";

const origin = "https://webcine.test";
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

it("resolves a direct room and uses the same cancellation signal for the request", async () => {
  const fetch = vi.fn().mockResolvedValue(new Response("4"));
  vi.stubGlobal("fetch", fetch);

  await expect(resolveRoomEntry(origin, { urlRoomId: "cinema" }, signal)).resolves.toEqual({
    roomId: "/cinema",
    shard: 4,
  });
  expect(fetch).toHaveBeenCalledWith(`${origin}/resolveShard/cinema`, { signal });
});

it("resolves a vanity route without changing the room share address", async () => {
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ roomId: "/cinema" }))
    .mockResolvedValueOnce(new Response(""));
  vi.stubGlobal("fetch", fetch);

  await expect(resolveRoomEntry(origin, { vanity: "sala vip" }, signal)).resolves.toEqual({
    roomId: "/cinema",
    shard: "",
  });
  expect(fetch).toHaveBeenNthCalledWith(1, `${origin}/resolveRoom/sala%20vip`, { signal });
  expect(fetch).toHaveBeenNthCalledWith(2, `${origin}/resolveShard/cinema`, { signal });
});

it("treats a missing vanity as an unknown room without making a shard request", async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json(null));
  vi.stubGlobal("fetch", fetch);

  await expect(resolveRoomEntry(origin, { vanity: "missing" }, signal)).resolves.toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it("never starts a socket using an unsuccessful shard response", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("4", { status: 503 })));

  await expect(resolveRoomEntry(origin, { urlRoomId: "cinema" }, signal)).rejects.toThrow("503");
});
