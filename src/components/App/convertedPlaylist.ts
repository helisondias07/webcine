export async function waitForConvertedPlaylist(url: string, signal: AbortSignal) {
  while (!signal.aborted) {
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    if (signal.aborted) {
      break;
    }
    try {
      const response = await fetch(url, { signal });
      if (response.ok && !signal.aborted) {
        return true;
      }
    } catch {
      // The converter may still be starting. The caller owns the deadline.
    }
  }
  return false;
}
