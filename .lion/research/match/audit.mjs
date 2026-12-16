import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
export function audit() {
  const file = ".lion/proofs/match/Match.lean";
  const src = readFileSync(file, "utf8");
  const lean = () =>
    execFileSync("lean", [file], { encoding: "utf8" }).trim().split("\n");
  const proof = lean();
  const list = Array.from(
    src.matchAll(/^#print axioms (.+)$/gm),
    ([, name]) => `'Lion.Match.${name}' does not depend on any axioms`
  );
  invariant.equal(list.length, 14);
  invariant.deepEqual(proof, list);
  const faults = [
    ["| .present => .coalesce", "| .present => .orElse"],
    ["| .andThen => w.truth", "| .andThen => fun v => !(w.truth v)"],
    [
      ".compare op (compile a) (compile b)",
      ".compare op (compile b) (compile a)",
    ],
    [
      "execute w a fun x => execute w b fun y",
      "execute w a fun x => execute w a fun y",
    ],
    [
      "execute w b fun y => .ask (.apply op x y) k",
      "execute w b fun y => .ask (.apply op y x) k",
    ],
    ["execute w b fun y => .ask (.apply op x y) k", "execute w b fun _ => k x"],
    [
      "if needRight w op v then execute w b k else k v",
      "if needRight w op v then execute w b k else execute w b k",
    ],
    [
      "chain op (.binary op acc (compile x)) xs",
      "chain op (.binary op (compile x) acc) xs",
    ],
    [
      "| .last x, k => direct w x k",
      "| .last x, k => direct w x fun _ => direct w x k",
    ],
    ["run host (next v) t", "run host (next v) s"],
    ["| .raised e => ([],t,.raised e)", "| .raised _ => ([],t,.pending)"],
    [
      "| s, .read 3 => (s+1,.value (.object s))",
      "| s, .read 3 => (s+1,.value (.object 3))",
    ],
    ["| .bit b => b", "| .bit _ => true"],
  ];
  for (const [a, b] of faults) {
    invariant.equal(src.split(a).length, 2);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: src.replace(a, b),
    });
    invariant.equal(bad.status, 1);
    invariant.match(bad.stdout, /error:/);
    invariant.doesNotMatch(
      bad.stdout,
      /unknown identifier|unexpected token|unknown constant/i
    );
  }
  invariant.deepEqual(lean(), proof);
  return {
    proof,
    rejected: faults.length,
    bytes: Buffer.byteLength(src),
    lines: src.trimEnd().split("\n").length,
  };
}
