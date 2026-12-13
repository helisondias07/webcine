/**
 * Local timing for the edge build. Measures what the server owns: the static
 * page (assets Worker), room creation, both sockets connecting and presence
 * showing both clients. UI paint and first interaction belong to the client
 * build and are not claimed here.
 *
 *   node worker/tools/measure-edge.mjs
 */
import fs from "node:fs";
import path from "node:path";

const API = process.env.WEBCINE_EDGE || "http://127.0.0.1:8787";
const SITE = process.env.WEBCINE_EDGE_SITE || "http://127.0.0.1:8788";

const out = path.resolve(import.meta.dirname, "../../.edge-timings.json");

async function time(fn) {
  const started = performance.now();
  const value = await fn();
  return { ms: Number((performance.now() - started).toFixed(1)), value };
}

async function connect(roomId, clientId, sessionId) {
  const url = new URL(`/room/${roomId.replace(/^\//, "")}`, API);
  url.protocol = "ws:";
  url.searchParams.set("clientId", clientId);
  url.searchParams.set("sessionId", sessionId);
  const ws = new WebSocket(url.toString());
  const frames = [];
  ws.addEventListener("message", (event) => {
    try {
      frames.push(JSON.parse(String(event.data)));
    } catch {
      // ignore
    }
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("connect timeout")), 10000);
    ws.addEventListener("open", () => {
      clearTimeout(timer);
      resolve();
    });
    ws.addEventListener("error", () => {
      clearTimeout(timer);
      reject(new Error("ws error"));
    });
  });
  return { ws, frames };
}

function waitFor(entry, predicate, timeout = 8000) {
  const existing = entry.frames.find(predicate);
  if (existing) {
    return Promise.resolve(existing);
  }
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const timer = setInterval(() => {
      const found = entry.frames.find(predicate);
      if (found) {
        clearInterval(timer);
        resolve({ ...found, waited: performance.now() - started });
      } else if (performance.now() - started > timeout) {
        clearInterval(timer);
        reject(new Error("presence timeout"));
      }
    }, 10);
  });
}

async function createRoom(tag) {
  const response = await fetch(`${API}/createRoom`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: tag, roomTitle: `Medicao ${tag}` }),
  });
  const data = await response.json();
  return data.name;
}

async function pair(roomId) {
  const a = await time(() =>
    connect(roomId, crypto.randomUUID(), crypto.randomUUID()),
  );
  const b = await time(() =>
    connect(roomId, crypto.randomUUID(), crypto.randomUUID()),
  );
  const presence = await time(() =>
    waitFor(
      a.value,
      (frame) =>
        frame.t === "roster" &&
        Array.isArray(frame.d) &&
        frame.d.length >= 2,
    ),
  );
  a.value.ws.close(4000);
  b.value.ws.close(4000);
  return {
    a: a.ms,
    b: b.ms,
    presence: presence.ms,
  };
}

const runs = { pageCold: [], pageWarm: [], roomCold: [], roomWarm: [] };

for (let index = 0; index < 5; index += 1) {
  const page = await time(() => fetch(`${SITE}/`).then((r) => r.status));
  runs.pageCold.push({ ms: page.ms, status: page.value });
  const pageAgain = await time(() => fetch(`${SITE}/`).then((r) => r.status));
  runs.pageWarm.push({ ms: pageAgain.ms, status: pageAgain.value });
}

for (let index = 0; index < 5; index += 1) {
  const tag = `med${index + 1}`;
  const created = await time(() => createRoom(tag));
  const mesure = await pair(created.value);
  runs.roomCold.push({
    create: created.ms,
    roomId: created.value,
    ...mesure,
  });
}

const warmRoom = runs.roomCold[0].roomId;
for (let index = 0; index < 5; index += 1) {
  runs.roomWarm.push({ roomId: warmRoom, ...(await pair(warmRoom)) });
}

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const pick = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  return {
    min: sorted[0],
    median: pick(0.5),
    max: sorted[sorted.length - 1],
  };
}

const report = {
  at: new Date().toISOString(),
  api: API,
  site: SITE,
  page: {
    cold: summary(runs.pageCold.map((run) => run.ms)),
    warm: summary(runs.pageWarm.map((run) => run.ms)),
  },
  create: summary(runs.roomCold.map((run) => run.create)),
  coldConnect: {
    first: summary(runs.roomCold.map((run) => run.a)),
    second: summary(runs.roomCold.map((run) => run.b)),
    presence: summary(runs.roomCold.map((run) => run.presence)),
  },
  warmConnect: {
    first: summary(runs.roomWarm.map((run) => run.a)),
    second: summary(runs.roomWarm.map((run) => run.b)),
    presence: summary(runs.roomWarm.map((run) => run.presence)),
  },
  runs,
};

fs.writeFileSync(out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ ...report, runs: undefined }, null, 2));
console.log(`runs saved to ${out}`);
