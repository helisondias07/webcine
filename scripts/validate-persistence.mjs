import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";
import { io } from "socket.io-client";

const databaseUrl = new URL(process.env.WEBCINE_TEST_DATABASE_URL ?? "");
assert.equal(databaseUrl.hostname, "127.0.0.1");
assert.equal(databaseUrl.pathname, "/webcine_test");

const port = 18084;
const baseUrl = `http://127.0.0.1:${port}`;
const database = new pg.Client({ connectionString: databaseUrl.href });
let server;

async function stopServer() {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  server = undefined;
}

async function startServer() {
  server = spawn(process.execPath, ["server/server.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: databaseUrl.href,
      REDIS_URL: "",
      NODE_ENV: "production",
      HOST: "127.0.0.1",
      PORT: String(port),
      SSL_KEY_FILE: "",
      SSL_CRT_FILE: "",
    },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let attempt = 0; attempt < 100 && server.exitCode === null; attempt += 1) {
    const response = await fetch(`${baseUrl}/ping`).catch(() => undefined);
    if (response?.ok) {
      return;
    }
    await delay(100);
  }
  throw new Error("O servidor de teste não iniciou.");
}

async function createRoom(slug, video = "") {
  const response = await fetch(`${baseUrl}/createRoom`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ roomSlug: slug, video }),
  });
  return response;
}

async function readHost(name) {
  const socket = io(`${baseUrl}${name}`, {
    query: { roomId: name.slice(1), clientId: randomUUID() },
    auth: { sessionId: randomUUID() },
    transports: ["websocket"],
    forceNew: true,
    autoConnect: false,
    reconnection: false,
  });
  try {
    return await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`Sala sem resposta: ${name}`)), 5000);
      socket.once("REC:host", (state) => {
        clearTimeout(timeout);
        resolve(state);
      });
      socket.once("connect_error", (error) => {
        clearTimeout(timeout);
        reject(error);
      });
      socket.connect();
    });
  } finally {
    socket.disconnect();
  }
}

try {
  await database.connect();
  await database.query(await readFile("sql/schema.sql", "utf8"));
  await startServer();

  const slug = `persistencia-${randomUUID().slice(0, 8)}`;
  const video = "https://example.com/teste.mp4";
  let first = await createRoom(slug, video);
  for (let retry = 0; first.status === 503 && retry < 30; retry += 1) {
    await delay(100);
    first = await createRoom(slug, video);
  }
  assert.equal(first.status, 200);
  const { name: room } = await first.json();
  const { rows: [record] } = await database.query(
    'SELECT data FROM room WHERE "roomId" = $1', [room],
  );
  assert.equal(record.data.video, video);

  const collisions = await Promise.all(Array.from({ length: 4 }, () => createRoom(slug)));
  const names = await Promise.all(collisions.map(async (response) => {
    assert.equal(response.status, 200);
    return (await response.json()).name;
  }));
  assert.equal(new Set([room, ...names]).size, 5);

  const legacy = `/${slug}-antiga`;
  await database.query(
    'INSERT INTO room ("roomId", "creationTime", "lastUpdateTime") VALUES ($1, now(), now())', [legacy],
  );
  await stopServer();
  await startServer();

  // The listener starts before Postgres connects. Hold the first socket until
  // the application confirms the storage connection with a successful write.
  let ready = await createRoom(`${slug}-reinicio`);
  for (let retry = 0; ready.status === 503 && retry < 30; retry += 1) {
    await delay(100);
    ready = await createRoom(`${slug}-reinicio`);
  }
  assert.equal(ready.status, 200);

  const [host, empty, old] = await Promise.all([readHost(room), readHost(names[0]), readHost(legacy)]);
  assert.equal(host.video, video);
  assert.equal(host.paused, true);
  assert.equal(empty.video, "");
  assert.equal(old.video, "");
  console.log("Persistência inicial, colisões e restauração após reinício passaram.");
} finally {
  await stopServer();
  await database.end();
}
