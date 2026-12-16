import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const faults = [
  ["d.test x ∨ ∃ m, allow m ∧ d.fire x m", "d.test x ∨ ∃ m, True ∧ d.fire x m"],
  ["¬d.test x ∧ d.fire x m", "d.test x ∧ d.fire x m"],
  [
    "| (.member,.second) => false",
    "| (.member,.second) | (.equal,.first) => false",
  ],
  [
    "| (.member,.second) => false",
    "| (.member,.second) | (.equal,.second) => false",
  ],
  [
    "| (.member,.second) => false",
    "| (.member,.second) | (.member,.first) => false",
  ],
  [
    "| (.member,.second) => false",
    "| (.member,.second) | (.fits,.first) => false",
  ],
  [
    "| (.member,.second) => false",
    "| (.member,.second) | (.fits,.second) => false",
  ],
  ["| (.member,.second) => false", "| (.member,.second) => true"],
  ["hasVars || !x.leftIsVariable", "hasVars && !x.leftIsVariable"],
  [".concrete unlisted => !unlisted", ".concrete unlisted => unlisted"],
  [
    "x.right && x.freeLeft && (if x.form = .fits then gate x else true)",
    "x.right && x.freeLeft",
  ],
  [
    "x.left && (if x.form = .fits then x.freeSchema else x.freeRight)",
    "x.left && x.freeRight",
  ],
  ["(x.left && x.right) ||", "(x.left || x.right) ||"],
  ["&& (x.left || x.right)", "&& (x.left && x.right)"],
  ["if swap then", "if !swap then"],
  [
    "probe .freeLeft (probe .freeRight (finish false) (finish false)) (finish false)",
    "finish false",
  ],
  [
    "probe .right (probe .freeLeft (finish true) (bit .left))",
    "probe .right (probe .left (finish true) (bit .freeLeft))",
  ],
  ["| .potential => a ++ b", "| .potential => a"],
  ["| .hide own g => without own (view r g)", "| .hide _ g => view r g"],
  ["| .negative _ => []", "| .negative g => view r g"],
  [
    "if question then mentioned name && scope name else tested name",
    "if question then mentioned name else tested name",
  ],
  ["| .fits => [.second,.first]", "| .fits => [.first,.second]"],
];

export function proof() {
  const env = { ...process.env, LEAN_PATH: "" };
  const file = ".lion/proofs/direction/Direction.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = Array.from(
    source.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Direction.${name}' does not depend on any axioms`
  );
  invariant.equal(expected.length, 26);
  invariant.deepEqual(results, expected);
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["-j1", "--stdin"], {
      env,
      encoding: "utf8",
      input: source.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant|termination proof/i,
      from
    );
  }
  invariant.deepEqual(check(), results);
  return {
    proof: results,
    rejected: faults.length,
    bytes: Buffer.byteLength(source),
    lines: source.trimEnd().split("\n").length,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(proof()));
}
