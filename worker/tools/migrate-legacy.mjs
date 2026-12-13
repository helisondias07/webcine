/**
 * Migration: legacy Postgres `room` rows -> Durable Object SQLite, without loss.
 *
 * Export from the old database (read only, never from this script):
 *   psql "$DATABASE_URL" -At -c "
 *     select json_agg(json_build_object(
 *       'roomId', \"roomId\",
 *       'data', data,
 *       'roomTitle', \"roomTitle\",
 *       'roomTitleColor', \"roomTitleColor\",
 *       'roomDescription', \"roomDescription\",
 *       'vanity', vanity,
 *       'owner', owner,
 *       'creator', creator,
 *       'password', password,
 *       'isChatDisabled', \"isChatDisabled\",
 *       'mediaPath', \"mediaPath\"
 *     )) from room;" > rooms.json
 *
 * Then, against the local Worker:
 *   node worker/tools/migrate-legacy.mjs rooms.json --base=http://127.0.0.1:8787 --key=local-migration-key
 *
 * Each room is one POST; a rerun is idempotent (chat keyed by author+timestamp,
 * playlist by URL, names by client id). The script writes a report with the
 * room count, the failures and the dump hash of every room it can read back.
 */
import fs from "node:fs";
import { createHash } from "node:crypto";

const args = process.argv.slice(2);
const input = args.find((arg) => !arg.startsWith("--"));
const option = (name, fallback) => {
  const found = args.find((arg) => arg.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};

const base = option("base", "http://127.0.0.1:8787");
const key = option("key", process.env.MIGRATION_KEY || "");
const reportPath = option("report", "migracao-edge.json");
const dryRun = args.includes("--dry-run");

if (!input) {
  console.error("usage: node worker/tools/migrate-legacy.mjs <rooms.json> [--base=] [--key=] [--dry-run]");
  process.exit(2);
}
if (!key) {
  console.error("missing --key (or MIGRATION_KEY); the import route is inert without it");
  process.exit(2);
}

const rows = JSON.parse(fs.readFileSync(input, "utf8"));
const list = Array.isArray(rows) ? rows : rows.rows ?? [];
if (!Array.isArray(list)) {
  console.error("rooms.json must be an array of room rows");
  process.exit(2);
}

const report = {
  at: new Date().toISOString(),
  base,
  dryRun,
  rooms: list.length,
  imported: 0,
  failed: [],
  missingRoomId: 0,
  dumps: {},
};

function roomIdOf(row) {
  const value = String(row.roomId ?? "");
  return value.startsWith("/") ? value : `/${value.replace(/^\/+/, "")}`;
}

for (const row of list) {
  const roomId = roomIdOf(row);
  if (!row.roomId) {
    report.missingRoomId += 1;
    continue;
  }
  const payload = {
    roomId,
    data: row.data ?? {},
    roomTitle: row.roomTitle ?? "",
    roomTitleColor: row.roomTitleColor ?? "#888888",
    roomDescription: row.roomDescription ?? "",
    vanity: row.vanity ?? null,
    owner: row.owner ?? null,
    creator: row.creator ?? null,
    password: row.password ?? null,
    isChatDisabled: Boolean(row.isChatDisabled),
    mediaPath: row.mediaPath ?? null,
  };
  if (dryRun) {
    const size = JSON.stringify(payload).length;
    console.log(`dry ${roomId} ${size} bytes`);
    continue;
  }
  try {
    const response = await fetch(`${base}/admin/import-room`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-WebCine-Key": key,
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      report.failed.push({ roomId, status: response.status, body: (await response.text()).slice(0, 200) });
      continue;
    }
    const dump = await fetch(
      `${base}/admin/dump-room?roomId=${encodeURIComponent(roomId)}`,
      { headers: { "X-WebCine-Key": key } },
    );
    if (dump.ok) {
      const text = await dump.text();
      report.dumps[roomId] = {
        sha256: createHash("sha256").update(text).digest("hex"),
        bytes: text.length,
      };
    }
    report.imported += 1;
  } catch (error) {
    report.failed.push({ roomId, error: String(error).slice(0, 200) });
  }
}

fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
console.log(
  `imported ${report.imported}/${report.rooms}, ${report.failed.length} failed, report ${reportPath}`,
);
process.exitCode = report.failed.length ? 1 : 0;
