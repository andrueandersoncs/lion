import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

// Change a single definition. Each replacement must elaborate in isolation
// with the original type before a proof failure earns credit.
const faults = [
  ["anchored", "= r i", "= r i ∨ known (name i) ≠ none"],
  ["matchesRow", "name i = name j", "i = j"],
  ["residual", "= none", "≠ none"],
  ["residual", "name i = name j", "i = j"],
  ["linear", "known (name i) = none", "known (name i) ≠ none"],
  ["linear", "→ i = j", "→ name i = name j"],
  ["keep", "then r :: keep p rs", "then [r]"],
  ["keep", "then r :: keep p rs", "then r :: r :: keep p rs"],
  ["keep", "else keep p rs", "else []"],
  [
    "bucket",
    "keep (anchored name known) db",
    "keep (anchored name known) db.reverse",
  ],
  ["indexed", "(residual name known)", "(fun r => ¬ residual name known r)"],
  ["indexed", "(bucket name known db)", "db"],
  ["direct", "matchesRow", "residual"],
  ["absent", "matchesRow", "anchored"],
  ["exactAt", ".length = 0", ".length = 1"],
  ["probe", "then a else b", "then a else if k = i then b else a"],
];

function compile(input, status = 0) {
  const result = spawnSync("lean", ["-j1", "--stdin"], {
    input,
    encoding: "utf8",
  });
  invariant.equal(
    result.status,
    status,
    result.stderr || result.stdout.slice(0, 400)
  );
  return result.stdout.trim();
}

export function count() {
  invariant.match(
    execFileSync("lean", ["--version"], { encoding: "utf8" }),
    /version 4\.21\.0,/
  );
  const file = ".lion/proofs/wiring/Count.lean";
  const code = readFileSync(file, "utf8");
  const proof = Array.from(
    code.matchAll(/^theorem (\w+)/gm),
    ([, id]) => `'Lion.Wiring.${id}' does not depend on any axioms`
  );
  invariant.equal(new Set(proof).size, 10);
  invariant.deepEqual(compile(code).split("\n"), proof);
  let rejected = 0;
  const signatures = new Map();
  for (const [id, from, to] of faults) {
    const start = code.indexOf(`\ndef ${id} `);
    const end = code.indexOf("\n\n", start);
    invariant.ok(start > 0 && end > start, id);
    const def = code.slice(start, end);
    invariant.equal(def.split(from).length, 2, id);
    const before = code.slice(0, start);
    const after = code.slice(end);
    const edited = before + def.replace(from, to);
    const check = `\n#check @${id}\n`;
    if (!signatures.has(id)) {
      signatures.set(id, compile(before + def + check));
    }
    invariant.equal(compile(edited + check), signatures.get(id), id);
    const failure = compile(edited + after, 1);
    invariant.match(
      failure,
      /error: .*type mismatch|error: .*failed|error: .*unsolved goals|error: .*could not unify/i,
      id
    );
    invariant.doesNotMatch(
      failure,
      /unknown identifier|unexpected token|unknown constant|termination proof|maximum recursion depth|timeout/i,
      id
    );
    rejected++;
  }
  invariant.equal(rejected, 16);
  invariant.deepEqual(compile(code).split("\n"), proof);
  return { proof, rejected };
}

if (import.meta.main) {
  console.log(JSON.stringify(count()));
}
