import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import ts from "typescript";
import { declarations } from "../consumer/sites.mjs";
import { assemble, isolated } from "../parity/build.mjs";

const path = "src/logic/terms.ts";
const guards = ["value === null", "!(value === null)", "!(value)"];
function target() {
  const text = readFileSync(join("packages/core", path), "utf8");
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  invariant.deepEqual(file.parseDiagnostics, []);
  const [probe, ...others] = declarations([file]).filter(
    ({ variants: [body], offset }) =>
      body.startsWith("const typeRank =") && text.startsWith(guards[0], offset)
  );
  invariant.ok(probe && others.length === 0);
  const { kind, offset, start, end, variants } = probe;
  invariant.equal(kind, "statement");
  // The scanner supplies the exact original and negation. Only add the
  // falsity test. Check each replacement in the complete original text.
  variants.push(variants[0].replace(guards[0], guards[2]));
  const sources = guards.map((g, i) => {
    const src =
      text.slice(0, offset) + g + text.slice(offset + guards[0].length);
    invariant.equal(src, text.slice(0, start) + variants[i] + text.slice(end));
    return src;
  });
  const line = file.getLineAndCharacterOfPosition(offset).line + 1;
  return { probe, sources, site: { kind, path, offset, line } };
}

// Only run the two accepted bodies. Each process gets its own entire core
// with one replacement module and the same public Lion client.
export function sample(programs, sources = target().sources) {
  const script = `import {evalLionSync} from "./src/index.ts";
    console.log(JSON.stringify(${JSON.stringify(programs)}.map(p => evalLionSync(p))))`;
  const [native, rival] = [0, 2].map((i) =>
    isolated((cwd) => {
      assemble(cwd, { [path]: sources[i] });
      invariant.equal(readFileSync(join(cwd, path), "utf8"), sources[i]);
      return JSON.parse(
        execFileSync("bun", ["-e", script], { cwd, encoding: "utf8" })
      );
    })
  );
  invariant.equal(native.length, programs.length);
  invariant.equal(rival.length, programs.length);
  return programs.map((program, i) => ({
    program,
    native: native[i],
    rival: rival[i],
  }));
}

export function live() {
  const { retry, typeCheck } = createRequire(import.meta.url)(
    "../parity/contract.mjs"
  );
  const { probe, sources, site } = target();
  const { parsed, serial } = typeCheck([probe]);
  invariant.equal(serial, guards.length);
  const codes = () => probe.tests.map(({ errors }) => [...errors]);
  const local = codes();
  // The reversed guard leaves null before the three instanceof checks.
  invariant.deepEqual(local, [[], [2358, 2358, 2358], []]);
  // Also check all three variants in place, without the namespace clones.
  invariant.equal(retry(parsed, [probe]), guards.length);
  const actual = codes();
  invariant.deepEqual(actual, local);
  const observations = sample(
    [
      ["value/compare", 0, true],
      ["value/compare", 0, -1],
      ["value/compare", ["quote", ""], true],
      ["array/sort", ["quote", [0, -1]]],
      ["value/compare", 1, true],
      ["value/compare", false, true],
      ["value/compare", null, true],
    ],
    sources
  );
  invariant.deepEqual(
    observations.map((x) => x.native),
    [1, 1, 1, [-1, 0], 1, -1, -1]
  );
  invariant.deepEqual(
    observations.map((x) => x.rival),
    [-1, -1, -1, [0, -1], 1, -1, -1]
  );
  return {
    site,
    guards,
    ts: ts.version,
    diagnostics: { local, actual },
    observations,
    public: observations[0].native !== observations[0].rival,
    same: observations[4].native === observations[4].rival,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(live()));
}
