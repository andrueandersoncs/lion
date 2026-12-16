// Run from the authoring directory. Only these inputs, TypeScript, Bun and
// Lean are needed to emit a complete source package in a fresh location.
import invariant from "node:assert/strict";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compile } from "./compiler/clause/language.mjs";
import { generate as invariantModes } from "./compiler/modes.mjs";
import { profile } from "./compiler/profile.mjs";

const dest = resolve(process.argv[2]);
const read = (path) => readFileSync(path, "utf8");
function write(base, path, data) {
  const file = join(base, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, data, { flag: "wx" });
}
const questions = (path) => compile(read(`${path}.ask`));
const work = mkdtempSync(join(tmpdir(), "lion-unit-"));
try {
  cpSync("support", dest, {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  for (const path of readdirSync("programs", { recursive: true })) {
    if (path.endsWith(".ts.ask")) {
      const target = path.slice(0, -4);
      write(dest, target, questions(join("programs", target)));
    }
  }
  for (const folder of ["forms", "stage"]) {
    const script = `${folder}/generate.mjs`;
    write(work, script, read(`compiler/${script}`));
  }
  for (const file of [
    "forms/array.txt",
    "forms/evaluation.txt",
    "stage/logic.ts.txt",
  ]) {
    const text = questions(`frames/${file}`);
    write(work, file, text.replace(/\/\*(\{\{\w+\}\})\*\//g, "$1"));
  }
  const { generate } = await import(
    pathToFileURL(join(work, "stage/generate.mjs")).href
  );
  const special = generate(profile().rows);
  invariant.equal(Object.keys(special).length, 3);
  for (const [name, text] of Object.entries(special)) {
    write(dest, name, text);
  }
  write(dest, "src/logic/bmc.ts", invariantModes(questions("frames/bmc.ts")));
} finally {
  rmSync(work, { recursive: true, force: true });
}
