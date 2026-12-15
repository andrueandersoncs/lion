// A bounded comparison of proof observations, not a replacement verifier.
// All candidates differ only at the root of a proof from the same live program.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";

const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const history = ".lion/proofs/influence/order.jsonl";
const stored = JSON.parse(
  readFileSync(history, "utf8").trim().split("\n").at(-1)
);
const rule = [
  "rule",
  ["access", "?x"],
  ["edge", "?x", "?y"],
  ["allowed", "?y"],
];
const routes = ["a", "b", "c"];
const program = [
  "begin",
  ["relation", "edge", ["who", "via"]],
  ["relation", "allowed", ["id"]],
  ["relation", "access", ["id"]],
  rule,
  ["fact", ...routes.map((n) => ["edge", "u", n])],
];
const goal = ["access", "u"];
const orders = (items) =>
  items.length === 0
    ? [[]]
    : items.flatMap((x, i) =>
        orders(items.toSpliced(i, 1)).map((rest) => [x, ...rest])
      );
const withChildren = (node, because) => ({ ...node, because });
// Test multiset equality by matching whole branches once. In this fixture each
// failed branch reads a distinct route and its corresponding missing permission.
// No reordering inside a branch or below this root is allowed.
function compare(left, right) {
  const { because, ...context } = left;
  const { because: other, ...rightContext } = right;
  const rest = other.slice();
  const matches =
    same(context, rightContext) &&
    because.every((branch) => {
      const i = rest.findIndex((x) => same(x, branch));
      return i >= 0 && rest.splice(i, 1).length === 1;
    }) &&
    rest.length === 0;
  const exact = same(left, right);
  return {
    exact,
    failed_siblings: left.absent ? matches : exact,
    all_premises: matches,
  };
}
const trials = [];
for (const positive of [false, true]) {
  const db = createSession();
  const claim = positive ? goal : ["not", goal];
  const cert = db.evalSync([
    ...program,
    ...(positive ? [["fact", ["allowed", "a"]]] : []),
    ["proof/prove", claim],
  ]);
  ok(cert.proved && !cert.vacuous);
  const root = cert.proof;
  const children = root.because;
  if (positive) {
    equal(
      children.map((c) => c.fact),
      [
        ["edge", "u", "a"],
        ["allowed", "a"],
      ]
    );
  } else {
    equal(children.map((c) => c.because[0].fact[2]).sort(), routes);
    for (const branch of children) {
      equal(branch.rule, rule);
      equal(branch.but.absent, ["allowed", branch.because[0].fact[2]]);
    }
  }
  const test = (kind, parts) => {
    const candidate = withChildren(root, parts);
    const result = db.evalSync([
      "proof/valid?",
      ["quote", { ...cert, proof: candidate }],
      ["quote", claim],
    ]);
    trials.push({
      positive,
      kind,
      parts,
      native: result,
      ...compare(root, candidate),
    });
  };
  for (const parts of orders(children)) {
    test("order", parts);
  }
  for (const [i, child] of children.entries()) {
    test("omitted", children.toSpliced(i, 1));
    test("duplicate", children.with(i, children[(i + 1) % children.length]));
    const changed = structuredClone(child);
    if (positive) {
      changed.fact[changed.fact.length - 1] = "other";
    } else {
      changed.but.absent[1] = "other";
    }
    test("binding", children.with(i, changed));
  }
}
const permutations = trials.filter((t) => t.kind === "order");
const table = Object.fromEntries(
  ["native", "exact", "failed_siblings", "all_premises"].map((p) => [
    p,
    [false, true].map(
      (x) => permutations.filter((t) => t.positive === x && t[p]).length
    ),
  ])
);
const historical = compare(stored.before.proof, stored.after.proof);
const results = {
  failureOrders: permutations.filter((t) => !t.positive).length,
  successOrders: permutations.filter((t) => t.positive).length,
  nativeFailurePass: table.native[0],
  nativeSuccessPass: table.native[1],
  unchangedPass: permutations.filter((t) => t.exact && t.native).length,
  policySignatures: new Set(
    [table.exact, table.failed_siblings, table.all_premises].map((p) =>
      JSON.stringify(p)
    )
  ).size,
  nativeDifferences: trials.filter((t) => t.native !== t.exact).length,
  malformedPass: trials.filter(
    (t) =>
      t.kind !== "order" && (t.native || t.failed_siblings || t.all_premises)
  ).length,
  historicalAgreement: !historical.exact && historical.failed_siblings,
};
console.log(
  JSON.stringify({
    study: "AGENDA.1",
    revision: "081721ec48e9253b2f1f0053904eb6c1df39e9e1",
    inputs: Object.fromEntries(
      [history, ".lion/proofs/agenda/compare.mjs", "bun.lock"].map((f) => [
        f,
        hash(f),
      ])
    ),
    results,
    table,
    historical,
    program,
  })
);
for (const t of trials) {
  console.log(JSON.stringify(t));
}
