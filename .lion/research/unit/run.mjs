// A fresh isolated build of the research implementation. Evaluate an inline
// JSON program or pass a path to a JSON file.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { emit } from "./system.mjs";

if (process.argv.length !== 3) {
  throw new Error("Expected a Lion JSON program or file");
}
const input = process.argv[2];
const program = JSON.parse(
  existsSync(input) ? readFileSync(input, "utf8") : input
);
const work = mkdtempSync(join(tmpdir(), "lion-run-"));
try {
  const { path } = emit(work);
  // Only after source generation are build and runtime dependencies needed.
  symlinkSync(resolve("node_modules"), join(path, "node_modules"), "dir");
  execFileSync("node", [resolve(".lion/research/parity/compiler.mjs")], {
    cwd: path,
    stdio: "pipe",
  });
  const { evalLion } = await import(
    pathToFileURL(join(path, "dist/index.mjs")).href
  );
  console.log(JSON.stringify(await evalLion(program)));
} finally {
  rmSync(work, { recursive: true, force: true });
}
