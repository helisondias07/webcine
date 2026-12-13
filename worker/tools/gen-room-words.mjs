// Generates worker/lib/room-words.ts from words/*.txt so the Worker bundle
// keeps the same room-name vocabulary as server/utils/moniker.ts without a
// runtime file read (Workers have no filesystem).
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../..");
const read = (name) =>
  fs.readFileSync(path.join(root, "words", name), "utf8").replace(/\r/g, "").trimEnd();

const lines = [
  "// Generated from words/*.txt by worker/tools/gen-room-words.mjs. Do not edit by hand.",
  "const RAW = {",
  `  adjectives: ${JSON.stringify(read("adjectives.txt"))},`,
  `  nouns: ${JSON.stringify(read("nouns.txt"))},`,
  `  verbs: ${JSON.stringify(read("verbs.txt"))},`,
  "};",
  "",
  "function split(value: string): string[] {",
  "  return value.split(\"\\n\").map((line) => line.trim()).filter(Boolean);",
  "}",
  "",
  "export const adjectives = split(RAW.adjectives);",
  "export const nouns = split(RAW.nouns);",
  "export const verbs = split(RAW.verbs);",
  "",
];

const out = path.join(root, "worker", "lib", "room-words.ts");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, lines.join("\n"));
console.log("written", out, lines.join("\n").length, "chars");
