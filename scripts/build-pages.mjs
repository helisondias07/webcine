// Builds the static package for GitHub Pages. Local only: it does not publish,
// commit, deploy, change DNS or touch the Render build.
//
// Output: ./build-pages (prerendered public pages, 404 fallback, .nojekyll,
// CNAME) plus ./build-pages.json with the file hashes.
import {
  existsSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { resolve, join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const root = resolve(process.argv[2] || ".");
const stamp = new Date()
  .toISOString()
  .replace(/[-:]/g, "")
  .replace("T", "-")
  .slice(0, 15);
const outName = String(
  process.env.WEBCINE_PAGES_OUT || `build-pages-${stamp}`,
).trim();
const outDir = resolve(root, outName);
const apiOrigin = String(
  process.env.WEBCINE_API_ORIGIN || process.env.VITE_SERVER_HOST || "",
).replace(/\/+$/, "");
const domain = String(
  process.env.WEBCINE_PAGES_DOMAIN || "webcinetv.com.br",
).trim();

function fail(message) {
  console.error("[pages] " + message);
  process.exit(1);
}

if (!apiOrigin) {
  fail(
    "WEBCINE_API_ORIGIN is required; there is no provider default after removing Render",
  );
}
if (/onrender\.com/i.test(apiOrigin)) {
  fail("WEBCINE_API_ORIGIN must not point to the retired Render service");
}
if (/api\.webcine\.invalid/i.test(apiOrigin)) {
  fail("WEBCINE_API_ORIGIN must be the real edge origin, not api.webcine.invalid");
}
if (!/^https:\/\/[^/\s]+$/i.test(apiOrigin)) {
  fail("WEBCINE_API_ORIGIN must be an absolute https origin with no path");
}
if (!domain || /[/\s]/.test(domain)) {
  fail("WEBCINE_PAGES_DOMAIN must be a bare host name");
}
if (!existsSync(join(root, "node_modules/vite/bin/vite.js"))) {
  fail("run npm install in the working copy first");
}
const looseEnv = readdirSync(root).filter(
  (name) => /^\.env($|\.)/.test(name) && name !== ".env.example",
);
if (looseEnv.length) {
  fail("remove local env files before building: " + looseEnv.join(", "));
}
if (
  !outName ||
  outName.includes("..") ||
  outName.includes("/") ||
  outName.includes("\\") ||
  !outDir.startsWith(root + sep)
) {
  fail("WEBCINE_PAGES_OUT must be a new folder name inside the working copy");
}
if (existsSync(outDir)) {
  fail(
    "output already exists, nothing was deleted: " +
      outDir +
      ". Choose a new WEBCINE_PAGES_OUT.",
  );
}
const manifestPath = join(root, outName + ".json");
if (existsSync(manifestPath)) {
  fail("manifest already exists, nothing was overwritten: " + manifestPath);
}

const env = { ...process.env, NODE_ENV: "production" };
for (const key of Object.keys(env)) {
  if (/^VITE_|^SSL_(CRT|KEY)_FILE$/.test(key)) {
    delete env[key];
  }
}
env.WEBCINE_PAGES_OUT = outName;
env.VITE_SERVER_HOST = apiOrigin;
env.VITE_ENABLE_WEBTORRENT = "false";
// No analytics on the static package: invite paths under /r/ must not be sent
// to a third party, and the page must not track private room content.
env.VITE_GA_MEASUREMENT_IDS = "";

function run(command, args, extraEnv) {
  const result = spawnSync(command, args, {
    cwd: root,
    env: { ...env, ...extraEnv },
    stdio: "inherit",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

console.log("[pages] vite build (base=/, outDir=" + outName + ")");
run(
  process.execPath,
  [
    join(root, "node_modules/vite/bin/vite.js"),
    "build",
    "--config",
    "vite.pages.config.ts",
  ],
  {},
);

console.log("[pages] prerendering the public routes");
run(process.execPath, [join(root, "scripts/prerender-public.mjs")], {
  WEBCINE_BUILD_DIR: outName,
  WEBCINE_PRERENDER_OFFLINE: "1",
});

const index = readFileSync(join(outDir, "index.html"), "utf8");
let notFound = index.replace(/<meta\s+name="robots"[^>]*>\s*/i, "");
notFound = notFound.replace(
  /<head(\s[^>]*)?>/i,
  (tag) => tag + '\n    <meta name="robots" content="noindex, nofollow">',
);
writeFileSync(join(outDir, "404.html"), notFound, "utf8");
writeFileSync(join(outDir, ".nojekyll"), "", "utf8");
writeFileSync(join(outDir, "CNAME"), domain + "\n", "utf8");

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      files.push(...walk(full));
    } else {
      files.push(full);
    }
  }
  return files;
}

const files = walk(outDir);
const textExtensions = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".webmanifest",
  ".xml",
  ".txt",
  ".svg",
]);
const forbiddenPattern = /onrender\.com|api\.webcine\.invalid/i;
const renderReferences = [];
for (const full of files) {
  const ext = full.slice(full.lastIndexOf(".")).toLowerCase();
  if (!textExtensions.has(ext)) {
    continue;
  }
  if (forbiddenPattern.test(readFileSync(full, "utf8"))) {
    renderReferences.push("/" + relative(outDir, full).split(sep).join("/"));
  }
}
if (renderReferences.length) {
  fail(
    "built package still references a forbidden origin (Render or api.webcine.invalid): " +
      renderReferences.join(", "),
  );
}
const sha = createHash("sha256");
let bytes = 0;
const hashes = {};
for (const full of files) {
  const buffer = readFileSync(full);
  const key = "/" + relative(outDir, full).split(sep).join("/");
  bytes += buffer.length;
  sha.update(key + "\0" + buffer.length + "\0").update(buffer);
  hashes[key] = createHash("sha256").update(buffer).digest("hex");
}

const entryRefs = Array.from(
  index.matchAll(/["'](\/assets\/[^"']+\.(?:js|css))["']/gi),
  (match) => match[1],
);
for (const ref of entryRefs) {
  const full = join(outDir, ref.replace(/^\//, ""));
  if (existsSync(full)) {
    hashes[ref] = createHash("sha256")
      .update(readFileSync(full))
      .digest("hex");
  }
}

const report = {
  at: new Date().toISOString(),
  root,
  outDir,
  apiOrigin,
  domain,
  analytics: "disabled",
  renderReferences: 0,
  routes: ["/", "/terms", "/privacy", "/faq"],
  files: files.length,
  bytes,
  sha256: sha.digest("hex"),
  hashes,
  notes: [
    "Prerendered public pages, 404.html copied from index.html.",
    "Absolute /assets paths; set-vite base is /.",
    "Service worker build id stamped by vite.config.ts.",
    "No local env file, no analytics and no TURN secret baked in.",
  ],
  scope:
    "Local static package for GitHub Pages. Not published, not deployed, DNS untouched.",
};
writeFileSync(
  manifestPath,
  JSON.stringify(report, null, 2) + "\n",
  { encoding: "utf8", flag: "wx" },
);

console.log(
  "[pages] " +
    files.length +
    " files, " +
    (bytes / 1024 / 1024).toFixed(2) +
    " MB, sha256 " +
    report.sha256,
);
console.log(
  "[pages] validate with: node <ferramentas>/webcine-pages-pacote.mjs " +
    outDir +
    " <novo.json>",
);
