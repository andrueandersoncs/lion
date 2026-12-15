// From the repository root: bun .lion/proofs/basis/run.mjs
// Rerun against the registered forecasts without replacing the evidence.
// Pass --record to save this run's measurements and transcript.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "../../../packages/core/src/index.ts";
import { key, program } from "../derivations/capture.mjs";
import { classify, range, refine } from "../influence/mixed.mjs";
import { table } from "../influence/programs.mjs";

const dir = ".lion/proofs/basis";
const study = "BASIS.1";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const read = (p) => readFileSync(p, "utf8");
const plan = JSON.parse(read("factory/project.json"))
  .filter((row) => row[0] === "fact")
  .flatMap((row) => row.slice(1))
  .filter(
    ([op, id]) =>
      ["research_basis", "belief", "predicts"].includes(op) && id[1] === study
  );
const predictions = Object.fromEntries(
  plan
    .filter(([op]) => op === "predicts")
    .map(([, , q, v]) => [q[1].metric, v[1]])
);
equal(plan.filter(([op]) => op === "research_basis").length, 6);
equal(plan.filter(([op]) => op === "belief").length, 1);
equal(Object.keys(predictions).length, 11);

const p = table().find((item) => item.name === "absorbed");
const names = ["a", "b", "c"],
  terms = ["ab", "a", "bc"],
  goal = ["q", "u"];
equal(
  p.optional,
  names.map((n) => [n, "u"])
);
equal(
  p.rules,
  terms.map((t) => ["rule", ["q", "?x"], ...[...t].map((n) => [n, "?x"])])
);
const permute = (xs) =>
  xs.length
    ? xs.flatMap((x) =>
        permute(xs.filter((y) => x !== y)).map((ys) => [x, ...ys])
      )
    : [[]];
const orders = permute(terms);
const nativeFailures = [];
const proofCount = { positive: 0, negative: 0 };
const rows = orders.flatMap((order, k) =>
  range(8).map((w) => {
    const id = k * 8 + w;
    const facts = names.filter((_, i) => w & (1 << i));
    const [a, b, c] = names.map((n) => facts.includes(n));
    const expectedTruth = a || (b && c);
    const succeeds = (t) => [...t].every((n) => facts.includes(n));
    const polynomial = terms.filter(succeeds).sort();
    const minimal = polynomial.filter((t) => t !== "ab");
    const first = order.find(succeeds);
    const rule = (t) => p.rules[terms.indexOf(t)];
    const expected = first
      ? {
          fact: goal,
          rule: rule(first),
          because: [...first].map((n) => ({ fact: [n, "u"], given: true })),
        }
      : null;
    const db = createSession();
    const matches = db.evalSync([
      ...program({ ...p, rules: order.map(rule) }, w),
      ["query", ["q", "?x"]],
    ]);
    const truth = matches.length > 0;
    const explanation = db.evalSync(["why", goal]);
    const proof = truth ? explanation : null;
    const claim = truth ? goal : ["not", goal];
    const cert = db.evalSync(["proof/prove", claim]);
    const valid = db.evalSync([
      "proof/valid?",
      ["quote", cert],
      ["quote", claim],
    ]);
    proofCount[truth ? "positive" : "negative"]++;
    if (
      !(
        same(matches, expectedTruth ? [{ x: "u" }] : []) &&
        same(proof, expected) &&
        cert.proved
      ) ||
      cert.vacuous ||
      !same(cert.proof, explanation) ||
      !valid
    ) {
      nativeFailures.push({ id, matches, expected, explanation, cert, valid });
    }
    // In this fixture each rule identifies one complete positive tree.
    const selection = truth
      ? terms.find((t) => same(rule(t), proof.rule))
      : null;
    return { id, order, facts, truth, polynomial, minimal, selection };
  })
);
const ids = range(rows.length);
const pairs = ids.flatMap((j) => range(j).map((i) => [i, j]));
const modes = ["now", "removal", "receipts"];
const fields = ["truth", "polynomial", "minimal", "selection"];
const views = range(1 << fields.length)
  .slice(1)
  .map((bits) => fields.filter((_, i) => bits & (1 << i)));
const classes = {},
  partitions = {};
let transitionErrors = 0,
  compositionErrors = 0;
const failures = {};
for (const fieldsInView of views) {
  const name = fieldsInView.join("+");
  const values = rows.map((row) => fieldsInView.map((f) => row[f]));
  // Receipts are outputs of the edit model. The complete vector of first
  // replies can be observed by testing each of the three possible actions.
  const replies = rows.map((row) => names.map((n) => row.facts.includes(n)));
  const observed = values.map((v, i) => [v, replies[i]]);
  const stable = {
    now: classify(values),
    removal: refine(values, ["-", "-", "-"]).ids,
    receipts: refine(observed, ["-", "-", "-"]).ids,
  };
  // The low three bits are facts, the rest identify the unchanging order.
  // All words reduce to masks. After its first removal a bit always replies false.
  const masks = ids.map((i) => range(8).map((m) => i & ~m));
  const direct = {
    now: classify(values),
    removal: classify(masks.map((ms) => ms.map((j) => values[j]))),
    receipts: classify(
      masks.map((ms) =>
        ms.map((j) => [
          values[j],
          ...range(3).map((b) => Boolean(j & (1 << b))),
        ])
      )
    ),
  };
  classes[name] = {};
  partitions[name] = stable;
  for (const mode of modes) {
    const count = new Set(stable[mode]).size;
    classes[name][mode] = count;
    for (const [i, j] of pairs) {
      const joint = stable[mode][i] === stable[mode][j];
      if (joint !== (direct[mode][i] === direct[mode][j])) {
        transitionErrors++;
        failures.transition ??= { name, mode, i, j };
      }
      if (
        fieldsInView.length > 1 &&
        joint !==
          fieldsInView.every(
            (f) => partitions[f][mode][i] === partitions[f][mode][j]
          )
      ) {
        compositionErrors++;
        failures.composition ??= { name, mode, i, j };
      }
    }
  }
}
const products = {},
  losses = {};
for (const [i, j] of fields.flatMap((f, index) =>
  fields.slice(index + 1).map((g) => [f, g])
)) {
  const name = [i, j].join("+");
  products[name] = {};
  for (const mode of modes) {
    const marginal = classes[i][mode] * classes[j][mode];
    const joint = classes[name][mode];
    products[name][mode] = { joint, marginal, spurious: marginal - joint };
  }
}
for (const f of fields.slice(0, -1)) {
  losses[f] = {};
  for (const mode of modes) {
    const collisions = pairs.filter(
      ([i, j]) =>
        partitions[f][mode][i] === partitions[f][mode][j] &&
        partitions.selection[mode][i] !== partitions.selection[mode][j]
    );
    losses[f][mode] = {
      pairs: collisions.length,
      orderOnly: collisions.filter(([i, j]) =>
        same(rows[i].facts, rows[j].facts)
      ).length,
      sameOrder: collisions.filter(([i, j]) =>
        same(rows[i].order, rows[j].order)
      ).length,
    };
  }
}
const outcomes = {
  states: rows.length,
  pairs: pairs.length,
  nativeErrors: nativeFailures.length,
  truthClasses: classes.truth.removal,
  polynomialClasses: classes.polynomial.removal,
  receiptTruthClasses: classes.truth.receipts,
  selectionLost: losses.polynomial.removal.pairs > 0,
  selectionLostWithReceipts: losses.polynomial.receipts.pairs > 0,
  unreachableCombinations: products["truth+selection"].now.spurious > 0,
  compositionErrors,
  transitionErrors,
};
const misses = Object.entries(predictions)
  .filter(([k, v]) => v !== outcomes[k])
  .map(([metric, expected]) => ({
    metric,
    expected,
    observed: outcomes[metric],
  }));
const witnesses = {
  fixedOrder: [rows[1], rows[3]],
  swapped: [
    rows[3],
    rows[8 * orders.findIndex((o) => same(o, ["a", "ab", "bc"])) + 3],
  ],
  receipt: [rows[0], rows[2]],
  before: [rows[39], rows[47]],
  afterRemovingC: [rows[35], rows[43]],
  spurious: [false, "ab"],
};
ok(!rows.some((r) => same([r.truth, r.selection], witnesses.spurious)));
const result = {
  study,
  predictions,
  outcomes,
  misses,
  classes,
  losses,
  products,
  witnesses,
  proofCount,
  nativeFailures,
  failures,
  rows,
};
const data = `${key(result)}\n`;
const inputs = [
  `${dir}/run.mjs`,
  `${dir}/law.txt`,
  `${dir}/Observation.lean`,
  ".lion/proofs/influence/mixed.mjs",
  ".lion/proofs/influence/programs.mjs",
  ".lion/proofs/derivations/capture.mjs",
  "bun.lock",
];
const receipt = `${key({ command: `bun ${dir}/run.mjs --record`, revision: "081721ec48e9253b2f1f0053904eb6c1df39e9e1", core: "8ab60b59eb5a07004e31010e3f433c34aac569be", bun: Bun.version, planSha256: hash(key(plan)), inputs: Object.fromEntries(inputs.map((path) => [path, hash(read(path))])), result: `${dir}/result.json`, sha256: hash(data), outcomes, misses })}\n`;
for (const [path, value] of [
  ["result.json", data],
  ["transcript.jsonl", receipt],
]) {
  const target = `${dir}/${path}`;
  if (process.argv.includes("--record")) {
    writeFileSync(target, value);
  } else {
    equal(hash(read(target)), hash(value), target);
  }
}
console.log(key(outcomes));
console.log(
  key({
    misses,
    proofCount,
    classes,
    losses,
    products,
    witnesses,
    failures,
    nativeFailures: nativeFailures.slice(0, 1),
  })
);
if (nativeFailures.length || transitionErrors || compositionErrors) {
  process.exitCode = 1;
}
