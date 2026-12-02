import { afterEach, expect, it, vi } from "vitest";
import { waitForConvertedPlaylist } from "./convertedPlaylist";

const url = "https://converter.test/track.m3u8";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("waits for a successful playlist response after a temporary converter failure", async () => {
  vi.useFakeTimers();
  const fetch = vi.fn()
    .mockRejectedValueOnce(new Error("Temporarily unavailable"))
    .mockResolvedValueOnce(new Response("", { status: 404 }))
    .mockResolvedValueOnce(new Response("#EXTM3U"));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController();
  const result = waitForConvertedPlaylist(url, controller.signal);

  await vi.advanceTimersByTimeAsync(6_000);
  await expect(result).resolves.toBe(true);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(fetch).toHaveBeenCalledWith(url, { signal: controller.signal });
});

it("does not accept a playlist arriving after the upload was cancelled", async () => {
  vi.useFakeTimers();
  let releaseResponse: (value: Response) => void = () => {};
  const fetch = vi.fn(() => new Promise<Response>((resolve) => { releaseResponse = resolve; }));
  vi.stubGlobal("fetch", fetch);
  const controller = new AbortController();
  const result = waitForConvertedPlaylist(url, controller.signal);

  await vi.advanceTimersByTimeAsync(2_000);
  expect(fetch).toHaveBeenCalledTimes(1);
  controller.abort();
  releaseResponse(new Response("#EXTM3U"));
  await expect(result).resolves.toBe(false);
});
