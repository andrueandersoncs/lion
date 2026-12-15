// Launch in a fresh Bun process so the prior history is controlled.
import { deepStrictEqual as equal } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSession } from "../../../packages/core/src/index.ts";

const example = JSON.parse(
  readFileSync(new URL("example.json", import.meta.url), "utf8")
);
const [padding, mode, order] = process.argv.slice(2);
const n = Number(padding);
if (n > 0) {
  const columns = Array.from({ length: n }, (_, i) => String(i));
  const other = createSession();
  other.evalSync([
    "begin",
    ["relation", "noise", columns],
    ["relation", "unused", ["id"]],
    ["rule", ["unused", "x"], ["noise", ...columns.map(() => "?_")]],
  ]);
}
if (mode === "named") {
  example[5][2].splice(3, 2, "?left", "?right");
}
if (order === "reverse") {
  example[4].push(example[4].splice(1, 1)[0]);
}
const db = createSession();
const why = db.evalSync(example);
const names = db.database.rules[0].body[0].args.slice(2).map((v) => v.name);
const claim = ["not", ["access", "u"]];
const proof = db.evalSync(["proof/prove", claim]);
equal(proof.proof, why);
const valid = (p) =>
  db.evalSync(["proof/valid?", ["quote", p], ["quote", claim]]);
const old = process.env.LION_TEST_PRIOR;
console.log(
  JSON.stringify({
    n,
    mode,
    names,
    order: why.because.map((item) => item.because[0].fact[2]).join(""),
    snapshot: db.snapshot(),
    proof,
    fresh: valid(proof),
    accepted: old ? valid(JSON.parse(old)) : null,
  })
);
