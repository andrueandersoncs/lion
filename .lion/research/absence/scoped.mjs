import { execFileSync } from "node:child_process";
import { isDeepStrictEqual as same } from "node:util";
import coverageRules from "../../../packages/core/src/modules/planning/plan-coverage.json";
import { assemble, isolated } from "../parity/build.mjs";
import { judge, sample, scenario } from "./clients.mjs";
import { premise } from "./premise.mjs";

// Run the real plan coverage rules on two equal sets and in the temporary
// world where only the root visit is missing. Keep the actual proof as well
// as both sets so a successful call alone cannot hide the reversed meaning.
export function coverageProgram(names = ["root", "second"]) {
  const list = ["find", "?a", ["missing", "?a"]];
  return [
    ...coverageRules,
    [
      "fact",
      ...["required", "visited"].flatMap((name) =>
        names.map((x) => [name, ["quote", x]])
      ),
    ],
    ["define", "p", ["proof/prove", ["not", ["missing", "?p"]]]],
    {
      equal: list,
      proof: "p",
      valid: [
        "and",
        ["not", ["object/get", "p", "vacuous", false]],
        ["object/has?", "p", "proof"],
        ["proof/valid?", ["object/get", "p", "proof"]],
      ],
      withdrawn: ["assuming", ["retract", ["visited", "root"]], list],
    },
  ];
}
function coverage(files) {
  return isolated((path) => {
    assemble(path, files);
    const expr = `import {evalLionSync} from "./src/index.ts";
    try {console.log(JSON.stringify(evalLionSync(${JSON.stringify(coverageProgram())})))}
    catch(e) {console.log(JSON.stringify({error:e._tag,message:e.message}))}`;
    return JSON.parse(
      execFileSync("bun", ["-e", expr], { cwd: path, encoding: "utf8" })
    );
  });
}

// The native edit removes just the outer not. The generated edit independently
// computes the selected syntax from the request on an already scoped question.
export function programs(request, helper, ids) {
  const { program: native } = scenario(helper, ids);
  const projected = structuredClone(native);
  const output = projected.at(-1);
  output[3] = premise(request, output[3][1]);
  if (request === "matched") {
    const rule = native.at(-1);
    rule[3] = rule[3][1];
  }
  return { native, projected };
}

const methods = ["ordered", "family"];
const yes = [{}];
// Opening a positive existential in a rule can expose an actual witness.
// This is a different explanation from keeping a negative head and changing
// what the language thinks that head means.
export function positive(row) {
  const { why, helper, ids, proof, valid } = row;
  const holds = ids.length > 0;
  const inner = holds ? why.because?.[1] : why.because?.[0]?.but;
  const evidence = helper
    ? holds
      ? inner?.because?.[0]
      : inner?.because?.[0]?.but
    : inner;
  const witness = holds
    ? same(evidence?.fact, ["hold", 1, Math.min(...ids)]) &&
      evidence?.given === true
    : same(evidence?.absent, ["hold", 1, "?id"]);
  return (
    same(holds ? why.fact : why.absent, ["clear", 1]) &&
    witness &&
    (!helper || same(holds ? inner?.fact : inner?.absent, ["stopped", 1])) &&
    proof.proved === holds &&
    same(holds ? proof.proof : proof.reason, why) &&
    valid === holds
  );
}

function evaluate(row, native, matched) {
  const verdict = judge(row, matched);
  const makesSense = matched
    ? positive(row)
    : verdict.evidence && verdict.proof && verdict.valid;
  const signed =
    verdict.query && verdict.preview && verdict.restored && makesSense;
  const plans = methods.map((method) => {
    const p = row[method];
    const { proposed, verified } = verdict[method];
    // The cheapest move here either leaves the rows alone, removes all of
    // them or inserts the cheapest hold. A no-op preserves insertion order.
    const remaining = matched ? (row.ids.length ? row.ids : [0]) : [];
    const replayed =
      verified &&
      same(p.replay?.answer, yes) &&
      same(
        p.replay?.rows,
        remaining.map((id) => ({ id }))
      );
    const cost =
      same(p.steps, native[method].steps) &&
      ["make", "verify", "replay"].every(
        (k) => Number.isSafeInteger(p.steps[k]) && p.steps[k] > 0
      );
    return {
      price: p.price ?? null,
      proposed,
      verified,
      replayed,
      cost,
      unrelated: same(p.replay?.other, yes),
      steps: p.steps,
    };
  });
  return {
    equal: same(row, native),
    signed,
    unrelated: same(row.after?.other, yes),
    plans,
  };
}

function compare(files, request) {
  const cases = [false, true].flatMap((helper) =>
    [[], [0], [0, 1], [1, 0]].map((ids) => programs(request, helper, ids))
  );
  const native = sample(
    {},
    cases.map((c) => c.native)
  );
  const observations = sample(
    files,
    cases.map((c) => c.projected)
  );
  const checks = observations.map((r, i) =>
    evaluate(r, native[i], request === "matched")
  );
  const differences = checks.flatMap((x, i) =>
    x.equal ? [] : [{ index: i, native: native[i] }]
  );
  return {
    source: cases.every(
      (c) => JSON.stringify(c.native) === JSON.stringify(c.projected)
    ),
    signed: checks.filter((x) => x.signed).length,
    checks,
    differences,
    observations,
  };
}

export function scoped({ baseline, flipped }) {
  const standard = coverage(baseline),
    changed = coverage(flipped);
  const before = compare(baseline, "exhausted"),
    after = compare(baseline, "matched");
  const combined = [...before.checks, ...after.checks];
  const plans = combined.flatMap((c) => c.plans);
  const metrics = {
    coverage:
      same(standard.equal, []) &&
      same(standard.withdrawn, ["root"]) &&
      standard.proof.proved === true &&
      standard.valid === true &&
      same(changed.equal, ["root", "second"]) &&
      same(changed.withdrawn, ["second"]),
    source: before.source && after.source,
    answers:
      before.signed === 8 &&
      after.signed === 8 &&
      combined.every((c) => c.equal),
    prices:
      plans.length === 32 &&
      plans.every((p) => p.proposed) &&
      after.checks.every((c, i) =>
        c.plans.every((p, j) => p.price !== before.checks[i].plans[j].price)
      ),
    replay: plans.length === 32 && plans.every((p) => p.verified && p.replayed),
    costs: plans.length === 32 && plans.every((p) => p.cost),
    unrelated:
      combined.every((c) => c.unrelated) && plans.every((p) => p.unrelated),
  };
  return { metrics, standard, changed, before, after };
}
