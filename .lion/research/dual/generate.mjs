import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { derive } from "./derive.mjs";

const src = join(import.meta.dirname, "input");
const target = process.argv[2];
mkdirSync(target);
cpSync(src, target, { recursive: true });
for (const name of readdirSync(src, { recursive: true })) {
  if (!name.endsWith(".ts")) {
    continue;
  }
  const body = readFileSync(join(src, name), "utf8");
  if (body.includes("$law")) {
    writeFileSync(join(target, name), derive(body).code);
  }
}
