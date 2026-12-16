import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const claims = [
  "append",
  "unique",
  "decompose",
  "assoc",
  "specialize",
  "answers",
  "fusion",
  "criterion",
  "keepHead",
  "firstWithDrain",
  "Example.suppliedChildren",
  "Example.orderAndWork",
  "Example.laterFailure",
  "Example.lostDomain",
  "Example.lostBoundary",
  "Example.noProjection",
];

const faults = [
  ["| .done => id", "| .done => fun _ s => (.blocked,s)"],
  [".seq x (series xs)", ".seq (series xs) x"],
  [".seq (.emit (.listed xs.length)) (series xs)", "series xs"],
  ["(.listed xs.length)", "(.listed (xs.length + 1))"],
  ["run onVisit x (run onVisit y k)", "run onVisit y (run onVisit x k)"],
  ["run onVisit (next r) k t", "run onVisit (next r) k s"],
  ["| .emit v => onVisit v", "| .emit _ => id"],
  [
    "| (.fail e,t) => (.fail e,t)\n    | (.blocked,t) => (.blocked,t)\n\ntheorem append",
    "| (.fail e,t) => (.blocked,t)\n    | (.blocked,t) => (.blocked,t)\n\ntheorem append",
  ],
  [
    "| (.blocked,t) => (.blocked,t)\n\ntheorem append",
    "| (.blocked,t) => k t\n\ntheorem append",
  ],
  ["one : ∀ x k, f [x] k = g [x] k", "one : ∀ x k, f [x] k = f [x] k"],
  [
    "fc : ∀ xs ys k, f (xs ++ ys) k = f xs (f ys k)",
    "fc : ∀ xs ys k, f (xs ++ ys) k = f ys (f xs k)",
  ],
  ["| true => x\n    | false => push", "| true => k s\n    | false => push"],
  ["| (.ok [],s) => k s", "| (.ok [],s) => (.ok [],s)"],
  ["(a :: (xs ++ ys))", "(a :: (ys ++ xs))"],
  [
    "fun v k s => join stop (.ok (batch v),s) k",
    "fun v k s => join false (.ok (batch v),s) k",
  ],
  ["| (.ok _,t) => (.ok (some x),t)", "| (.ok _,t) => (.ok (some x),s)"],
  [
    "| (.blocked,t) => (.blocked,t)\n\ntheorem keepHead",
    "| (.blocked,t) => (.ok (some x),t)\n\ntheorem keepHead",
  ],
  ["| .listed 0,_,s => (.ok false,s)", "| .listed 0,k,s => k s"],
  ["| .leaf [],_,true => (.ok false,true)", "| .leaf [],k,true => k true"],
  [
    "| true => x\n    | false => push",
    "| true => (.ok [a],s)\n    | false => push",
  ],
];

export function proof() {
  const env = { ...process.env, LEAN_PATH: "" };
  const file = ".lion/proofs/drain/Drain.lean";
  const source = readFileSync(file, "utf8");
  const check = () =>
    execFileSync("lean", ["-j1", file], { env, encoding: "utf8" })
      .trim()
      .split("\n");
  const results = check();
  const expected = claims.map(
    (name) => `'Lion.Drain.${name}' does not depend on any axioms`
  );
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
