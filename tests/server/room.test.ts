import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import test, { type TestContext } from "node:test";
import { Server } from "socket.io";
import { io, type Socket } from "socket.io-client";

// Exercise the room's real Socket.IO transport with no external services.
process.env.DATABASE_URL = "";
process.env.REDIS_URL = "";
process.env.MEDIASOUP_SERVER = "";
process.env.ROOM_CAPACITY = "2";
const { Room } = await import("../../server/room.ts");

const roomId = "/local-room-test";
const identity = () => ({ clientId: randomUUID(), sessionId: randomUUID() });

function waitFor<T>(socket: Socket, event: string, matches: (value: T) => boolean = () => true) {
  return new Promise<T>((resolve, reject) => {
    const listener = (value: T) => {
      if (matches(value)) {
        clearTimeout(timeout);
        socket.off(event, listener);
        resolve(value);
      }
    };
    const timeout = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Timeout waiting for ${event}`));
    }, 15_000);
    socket.on(event, listener);
  });
}

async function roomFixture(context: TestContext, roomData?: string) {
  const http = createServer();
  const server = new Server(http, { transports: ["websocket"] });
  const room = new Room(server, roomId, roomData);
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const address = http.address();
  assert.ok(address && typeof address === "object");
  const clients: Socket[] = [];
  context.after(async () => {
    clients.forEach((socket) => socket.disconnect());
    await server.close();
    room.destroy();
  });
  const newClient = (user = identity()) => {
    const socket = io(`http://127.0.0.1:${address.port}${roomId}`, {
      transports: ["websocket"],
      query: { clientId: user.clientId },
      auth: { sessionId: user.sessionId },
      reconnection: false,
      autoConnect: false,
    });
    clients.push(socket);
    return socket;
  };
  const join = async (user?: ReturnType<typeof identity>) => {
    const socket = newClient(user);
    const connected = waitFor(socket, "connect");
    socket.connect();
    await connected;
    return socket;
  };
  const assertJoinBlocked = async (message: RegExp, user?: ReturnType<typeof identity>) => {
    const socket = newClient(user);
    const refused = waitFor<Error>(socket, "connect_error");
    socket.connect();
    assert.match((await refused).message, message);
  };
  return { room, join, assertJoinBlocked };
}

test("members return to a locked room and new visitors are blocked", async (context) => {
  const { room, join, assertJoinBlocked } = await roomFixture(context);
  const host = identity();
  const guest = identity();
  const hostSocket = await join(host);
  const guestSocket = await join(guest);
  const locked = waitFor(guestSocket, "REC:lock");
  hostSocket.emit("CMD:lock", { locked: true });
  assert.equal(await locked, host.clientId);

  guestSocket.disconnect();
  hostSocket.disconnect();
  await assertJoinBlocked(/Sala trancada/);
  await assertJoinBlocked(/Sessão inválida/, { ...guest, sessionId: randomUUID() });
  const guestReturn = await join(guest);
  assert.equal(guestReturn.connected, true);
  assert.equal((await join(host)).connected, true);

  const snapshot = room.serialize();
  assert.ok(!snapshot.includes(guest.sessionId));
  const revived = await roomFixture(context, snapshot);
  assert.equal((await revived.join(host)).connected, true);
  assert.equal((await revived.join(guest)).connected, true);
});

test("the old tab gets a replacement event while the new one retains the roster slot", async (context) => {
  const { room, join } = await roomFixture(context);
  const host = identity();
  const firstTab = await join(host);
  await join();
  const initialEpoch = room.roster.find((member) => member.id === host.clientId)?.epoch ?? 0;
  const events: string[] = [];
  firstTab.on("SESSION:replaced", () => events.push("replaced"));
  firstTab.on("disconnect", () => events.push("disconnect"));
  const departed = waitFor(firstTab, "disconnect");
  const secondTab = await join(host);
  await departed;

  assert.deepEqual(events, ["replaced", "disconnect"]);
  assert.equal(firstTab.connected, false);
  assert.equal(secondTab.connected, true);
  assert.equal(room.roster.length, 2);
  assert.ok((room.roster.find((member) => member.id === host.clientId)?.epoch ?? 0) > initialEpoch);
});

test("a brief host connection loss preserves the share and explicit stop still works", async (context) => {
  const { room, join } = await roomFixture(context);
  const host = identity();
  const hostSocket = await join(host);
  const guestSocket = await join();
  const shareUrl = `screenshare://${host.clientId}`;
  const started = waitFor<{ video: string }>(guestSocket, "REC:host", ({ video }) => video === shareUrl);
  hostSocket.emit("CMD:joinScreenShare", { file: false });
  await started;

  const dropped = waitFor<{ id: string }[]>(guestSocket, "roster", (roster) =>
    !roster.some((member) => member.id === host.clientId),
  );
  hostSocket.io.engine.close();
  await dropped;
  assert.equal(room.video, shareUrl);

  const resumed = waitFor<{ id: string; isScreenShare: boolean }[]>(guestSocket, "roster", (roster) =>
    roster.some((member) => member.id === host.clientId && member.isScreenShare),
  );
  const hostReturn = await join(host);
  await resumed;
  assert.equal(room.video, shareUrl);

  const ended = waitFor<{ video: string }>(guestSocket, "REC:host", ({ video }) => video === "");
  hostReturn.emit("CMD:leaveScreenShare");
  await ended;
  assert.equal(room.video, "");
});

test("an abandoned host share closes when the grace period expires", async (context) => {
  const { room, join } = await roomFixture(context);
  const host = identity();
  const hostSocket = await join(host);
  const guestSocket = await join();
  const shareUrl = `screenshare://${host.clientId}`;
  const started = waitFor<{ video: string }>(guestSocket, "REC:host", ({ video }) => video === shareUrl);
  hostSocket.emit("CMD:joinScreenShare", { file: false });
  await started;

  const ended = waitFor<{ video: string }>(guestSocket, "REC:host", ({ video }) => video === "");
  hostSocket.io.engine.close();
  await ended;
  assert.equal(room.video, "");
});

test("missing and null legacy room snapshots restore the initial playback clock", async (context) => {
  const nullRoom = await roomFixture(context, "null");
  const oldRoom = await roomFixture(context, '{"video":"https://example.com/demo.mp4"}');
  assert.equal(nullRoom.room.video, "");
  assert.equal(oldRoom.room.video, "https://example.com/demo.mp4");
  assert.equal(nullRoom.room.videoTS, 0);
  assert.equal(oldRoom.room.videoTS, 0);
});

test("playlist and playback keep their valid state when invalid input is sent", async (context) => {
  const { room, join } = await roomFixture(context);
  const host = await join();
  await room.playlistAdd(null, "https://example.com/first.mp4");
  await room.playlistAdd(null, "https://example.com/second.mp4");
  host.emit("CMD:playlistDelete", null);
  host.emit("CMD:playlistMove", { index: 10, toIndex: 0 });
  host.emit("CMD:playbackRate", 30);
  const state = waitFor<{ playbackRate: number }>(host, "REC:host");
  host.emit("CMD:askHost");
  assert.equal((await state).playbackRate, 1);
  assert.deepEqual(room.playlist.map(({ url }) => url), [
    "https://example.com/first.mp4",
    "https://example.com/second.mp4",
  ]);

  const reordered = waitFor<PlaylistVideo[]>(host, "playlist", (value) =>
    value[0]?.url.endsWith("second.mp4"),
  );
  host.emit("CMD:playlistMove", { index: 0, toIndex: 1 });
  assert.equal((await reordered).length, 2);
});
