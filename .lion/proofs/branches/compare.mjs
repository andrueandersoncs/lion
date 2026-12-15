import { deepStrictEqual as equal, ok, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { lowerWhyTree } from "../../../packages/ui/src/lower-proof.ts";
import { declare, family, goal, read, reverseRoot, rule } from "./family.mjs";
import { encode, render, summaries, unordered } from "./graph.mjs";

const root = ".lion/proofs/branches";
const claim = ["not", goal];
const alternatives = [
  rule("out", "left", "need"),
  rule("out", "right", "need"),
];
const project = (tree) => unordered(encode(tree));
const take = (tree) => read(createSession(), tree);
function run(rules) {
  const db = createSession();
  const tree = db.evalSync([
    "begin",
    ...declare(["out", "left", "right", "need", "gate", "p", "q", "extra"]),
    ["fact", ["left", "u"], ["right", "u"], ["extra", "u"]],
    ...rules,
    ["why", goal],
  ]);
  const proof = db.evalSync(["proof/prove", claim]);
  equal(proof.proof, tree);
  equal(proof.proved, true);
  equal(render(encode(tree)), tree);
  equal(summaries(encode(tree)), read(db, tree));
  const valid = (p) =>
    db.evalSync(["proof/valid?", ["quote", p], ["quote", claim]]);
  function edit() {
    const why = db.evalSync(["begin", ["fact", ["gate", "u"]], ["why", goal]]);
    const rows = db.evalSync(["query", goal]);
    equal(rows, [{}]);
    const truth = rows.length > 0;
    equal(truth, true);
    equal(why.fact, goal);
    return { truth, why };
  }
  return { tree, proof, valid, edit };
}
const left = run([...alternatives, rule("need", "gate")]);
const right = run([...alternatives.toReversed(), rule("need", "gate")]);
const finished = run([rule("out", "p"), rule("out", "q")]).tree;
const renamed = run([
  ["rule", ["out", "?v"], ["left", "?v"], ["need", "?v"]],
  alternatives[1],
  rule("need", "gate"),
]).tree;

const table = { literal: [], bag: [], graph: [], leaves: [] };
for (const [a, b] of [
  [finished, reverseRoot(finished)],
  [left.tree, right.tree],
  [left.tree, renamed],
]) {
  equal(a.because.length, 2);
  const literal = same(a, b);
  table.literal.push(literal);
  table.bag.push(literal || same(a, reverseRoot(b)));
  table.graph.push(same(project(a), project(b)));
  table.leaves.push(same(take(a), take(b)));
}

const prefix = run([
  rule("out", "left", "extra", "need"),
  alternatives[1],
  rule("need", "gate"),
]).tree;
equal(prefix.because[0].because.length, 2);
const controls = {};
for (const [name, mutate] of [
  ["omit", (t) => t.because.pop()],
  ["duplicate", (t) => t.because.push(structuredClone(t.because[1]))],
  [
    "binding",
    (t) => {
      t.because[0].because[0].fact[1] = "v";
    },
  ],
  ["prefix", (t) => t.because[0].because.reverse()],
  [
    "reference",
    (t) => {
      t.because[1].but.absent[0] = "gate";
    },
  ],
]) {
  const altered = structuredClone(prefix);
  mutate(altered);
  controls[name] = !same(project(prefix), project(altered));
  ok(controls[name]);
}
for (const [name, mutate] of [
  ["earlyReference", (t) => t.because.reverse()],
  [
    "twoDefinitions",
    (t) => {
      t.because[1].but = structuredClone(t.because[0].but);
    },
  ],
  [
    "noDefinition",
    (t) => {
      t.because[0].but = { absent: t.because[0].but.absent };
    },
  ],
  [
    "unknownEvidence",
    (t) => {
      t.because[0].but.exhaustion = [];
    },
  ],
]) {
  const altered = structuredClone(prefix);
  mutate(altered);
  throws(() => encode(altered), { name: "AssertionError" });
  controls[name] = true;
}
const sharedFreshPass =
  Number(left.valid(left.proof)) + Number(right.valid(right.proof));
const sharedCrossPass =
  Number(left.valid(right.proof)) + Number(right.valid(left.proof));
const alignedViewChanged = !same(
  lowerWhyTree(left.tree),
  lowerWhyTree(reverseRoot(right.tree))
);
const edited = [left.edit(), right.edit()];
const history = (n, prior) =>
  JSON.parse(
    execFileSync("bun", [`${root}/history.mjs`, String(n)], {
      encoding: "utf8",
      env: {
        ...process.env,
        LION_TEST_PRIOR: prior ? JSON.stringify(prior) : "",
      },
    })
  );
const a = history(7);
const b = history(8, a.proof);
const again = history(7, b.proof);
equal(again.proof, a.proof);
for (const row of [a, b, again]) {
  equal(row.fresh, true);
  equal(render(encode(row.proof.proof)), row.proof.proof);
  equal(summaries(encode(row.proof.proof)), take(row.proof.proof));
}
equal(a.proof.facts, b.proof.facts);
equal(a.proof.assumptions, b.proof.assumptions);
const { results, ...details } = family();
Object.assign(results, {
  signatures: new Set(Object.values(table).map((x) => JSON.stringify(x))).size,
  sharedFreshPass,
  sharedCrossPass,
  alignedViewChanged,
  sameSnapshot: same(a.snapshot, b.snapshot),
  historyBagChanged: !(
    same(a.proof.proof, b.proof.proof) ||
    same(a.proof.proof, reverseRoot(b.proof.proof))
  ),
  historyGraphChanged: !same(project(a.proof.proof), project(b.proof.proof)),
  editTruthSame: edited[0].truth === edited[1].truth,
  editWinnerChanged: !same(edited[0].why.rule, edited[1].why.rule),
});
const files = [
  "family.mjs",
  "compare.mjs",
  "graph.mjs",
  "history.mjs",
  "Branches.lean",
].map((name) => `${root}/${name}`);
const inputs = Object.fromEntries(
  [...files, ".lion/proofs/influence/example.json", "bun.lock"].map((path) => [
    path,
    createHash("sha256").update(readFileSync(path)).digest("hex"),
  ])
);
const header = {
  study: "BRANCH.1",
  revision: "081721ec48e9253b2f1f0053904eb6c1df39e9e1",
  inputs,
  results,
  table,
  details,
  controls,
};
for (const row of [
  header,
  { finished, renamed },
  { left: left.proof, right: right.proof, edited },
  { a, b, reverseCross: again.cross },
]) {
  console.log(JSON.stringify(row));
}
