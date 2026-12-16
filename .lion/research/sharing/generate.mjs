// Independent file adapter. The input contains only the new program,
// copied configuration files, tests and shared generated inputs.
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { compiler } from "./language.mjs";

const compile = compiler(
  JSON.parse(readFileSync(join(import.meta.dirname, "library.json"), "utf8"))
);
const src = join(import.meta.dirname, "input");
const target = process.argv[2];
mkdirSync(target);
cpSync(src, target, { recursive: true });
for (const name of readdirSync(src, { recursive: true })) {
  if (!name.endsWith(".ts")) {
    continue;
  }
  const text = readFileSync(join(src, name), "utf8");
  if (
    name.includes("/tests/") ||
    name.endsWith(".test.ts") ||
    text.startsWith("// Generated from")
  ) {
    continue;
  }
  writeFileSync(join(target, name), compile(text));
}
