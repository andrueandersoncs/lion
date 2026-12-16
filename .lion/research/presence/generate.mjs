// Standalone file adapter. Source and output must be distinct.
// The destination is always a fresh directory.
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { recover } from "./phase.mjs";

const input = join(import.meta.dirname, "core");
const target = resolve(process.argv[2]);
if (existsSync(target)) {
  throw new Error("Destination already exists");
}
const decisions = JSON.parse(
  readFileSync(join(import.meta.dirname, "correction.json"), "utf8")
);
const modules = recover(input, decisions);
cpSync(input, target, { recursive: true, errorOnExist: true, force: false });
for (const [file, text] of Object.entries(modules)) {
  writeFileSync(join(target, file), text);
}
