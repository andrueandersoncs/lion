// Run each history in a separate process. Preserve the rule and the saved
// database across histories. Give both edge bindings the same missing goal.
import { readFileSync } from "node:fs";
import { createSession } from "../../../packages/core/src/index.ts";

const example = JSON.parse(
  readFileSync(".lion/proofs/influence/example.json", "utf8")
);
const n = Number(process.argv[2]);
const columns = Array.from({ length: n }, (_, i) => String(i));
createSession().evalSync([
  "begin",
  ["relation", "noise", columns],
  ["relation", "unused", ["id"]],
  ["rule", ["unused", "x"], ["noise", ...columns.map(() => "?_")]],
]);
example[5][3][1] = "?x";
example.splice(
  4,
  0,
  ["relation", "gate", ["id"]],
  ["rule", ["allowed", "?x"], ["gate", "?x"]]
);
const db = createSession();
db.evalSync(example);
const names = db.database.rules
  .at(-1)
  .body[0].args.slice(2)
  .map((v) => v.name);
const claim = ["not", ["access", "u"]];
const proof = db.evalSync(["proof/prove", claim]);
const valid = (p) =>
  db.evalSync(["proof/valid?", ["quote", p], ["quote", claim]]);
const prior = process.env.LION_TEST_PRIOR;
console.log(
  JSON.stringify({
    n,
    names,
    snapshot: db.snapshot(),
    proof,
    fresh: valid(proof),
    cross: prior ? valid(JSON.parse(prior)) : null,
  })
);
