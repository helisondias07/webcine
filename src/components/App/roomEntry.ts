export async function resolveRoomEntry(
  serverPath: string,
  { vanity, urlRoomId }: { vanity?: string; urlRoomId?: string },
  signal: AbortSignal,
) {
  let roomId = urlRoomId ? `/${urlRoomId}` : "";
  if (vanity) {
    const response = await fetch(
      `${serverPath}/resolveRoom/${encodeURIComponent(vanity)}`,
      { signal },
    );
    if (!response.ok) {
      throw new Error(`Room lookup failed (${response.status})`);
    }
    const data = await response.json();
    roomId = typeof data?.roomId === "string" ? data.roomId : "";
  }
  if (!/^\/[\w-]+$/.test(roomId)) {
    return null;
  }

  const response = await fetch(`${serverPath}/resolveShard${roomId}`, {
    signal,
  });
  if (!response.ok) {
    throw new Error(`Shard lookup failed (${response.status})`);
  }
  const shard: number | "" = Number(await response.text()) || "";
  return { roomId, shard };
}
