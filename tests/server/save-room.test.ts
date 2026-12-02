import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "pg";
import { Server } from "socket.io";

process.env.DATABASE_URL = "postgres://127.0.0.1:1/webcine_test";
process.env.REDIS_URL = "";

test("room changes during one write are saved in the next snapshot", async (context) => {
  context.mock.method(Client.prototype, "connect", async () => undefined);
  const database = await import("../../server/utils/postgres.ts");
  const { Room } = await import("../../server/room.ts");
  const { postgres } = database;
  assert.ok(postgres);
  const room = new Room(new Server(), "/persistence-test");
  context.after(() => room.destroy());
  let releaseFirstWrite: () => void = () => undefined;
  const firstWrite = new Promise<void>((resolve) => {
    releaseFirstWrite = resolve;
  });
  const snapshots: string[] = [];
  // Both connection and queries are stubbed, so the test uses no external DB.
  context.mock.method(postgres, "query", async (_sql: string, values: [Date, string, string]) => {
    snapshots.push(values[1]);
    if (snapshots.length === 1) {
      await firstWrite;
    }
  });

  const saving = room.saveRoom();
  room.loop = true;
  room.dirty = true;
  await room.saveRoom();
  assert.equal(snapshots.length, 1);

  releaseFirstWrite();
  await saving;
  assert.equal(room.dirty, true);
  await room.saveRoom();
  assert.deepEqual(snapshots.map((value) => JSON.parse(value).loop), [false, true]);
  assert.equal(room.dirty, false);
});
