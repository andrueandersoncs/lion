import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import {
  defaultInput,
  old,
  prepare,
  run as previous,
  scenarios,
  src,
} from "../../observations/cases.mjs";
import { verifyLog } from "./certificates.mjs";
import { evaluate, program, run } from "./language.mjs";

const compare = (a, b) =>
  same(a, b)
    ? { verdict: "same", value: a }
    : { verdict: "different", left: a, right: b };
const screen = ({ budget, units, rows }) => ({ budget, units, rows });

export async function sideBySide(k, x) {
  const input = prepare(k, x);
  return {
    lion: await old(k, x),
    observation: previous(k, input),
    candidate: run(k, input),
  };
}

async function check(k, x) {
  const { lion, observation, candidate } = await sideBySide(k, x);
  const { witness, ...answers } = candidate;
  // Compare all prototype fields including witnesses, even outside the common scope.
  invariant.deepEqual(answers, observation);
  if (k === "engineering") {
    invariant.deepEqual(
      answers.impact,
      compare(lion.before.blast, lion.after.blast)
    );
    invariant.deepEqual(
      answers.dependency,
      compare(lion.before.direct, lion.after.direct)
    );
    const sufficient =
      !same(lion.before.blast, lion.after.blast) ||
      same(lion.before.direct, lion.after.direct);
    invariant.equal(answers.sufficient.verdict, sufficient ? "yes" : "no");
  } else if (k === "ontology") {
    invariant.deepEqual(
      answers.summary,
      compare(screen(lion.before), screen(lion.after))
    );
    invariant.deepEqual(
      answers.detail,
      compare(lion.before.detail, lion.after.detail)
    );
  } else if (k === "bisim") {
    const pairs = answers.groups.flatMap((g) =>
      g.flatMap((a) => g.map((b) => [a, b]))
    );
    invariant.deepEqual(pairs.sort(), [...lion.pairs].sort());
    invariant.equal(
      answers.anyDepth.verdict,
      lion.pairs.some(([a, b]) => a === "n0" && b === "n1")
        ? "same"
        : "different"
    );
  } else if (k === "consensus") {
    for (const [claim, key] of [
      ["perEntry", "c"],
      ["perPair", "pairs"],
    ]) {
      const result = answers[claim],
        native = lion[key];
      invariant.equal(native.valid, native.refines);
      invariant.equal(result.verdict, native.refines ? "yes" : "no");
      const cert = { claim, basis: x, result, states: witness };
      invariant.equal(verifyLog(x, claim, cert), native.valid);
      if (native.refines) {
        invariant.deepEqual(
          [result.states, result.transitions, result.stutters],
          [native.checkedStates, native.checkedTransitions, native.stutters]
        );
        for (const change of [
          { states: witness.slice(1) },
          { claim: "wrong" },
          { basis: { ...x, depth: x.depth + 1 } },
          { result: { ...result, stutters: result.stutters + 1 } },
          { states: [...witness, witness[0]] },
        ]) {
          invariant(!verifyLog(x, claim, { ...cert, ...change }));
        }
      } else {
        const c = native.counterexample;
        invariant.deepEqual(
          [result.path.at(-1), result.from, result.to],
          [c.action, c.abstractFrom, c.abstractTo]
        );
      }
    }
  } else {
    throw new Error("Unknown comparison");
  }
  return candidate;
}

export async function ports() {
  let presets = 0,
    graphs = 0,
    splits = 0,
    pairs = 0,
    projections = 0;
  for (const [k, examples] of Object.entries(scenarios)) {
    for (const [, x] of examples) {
      await check(k, x);
      presets++;
    }
    const input = defaultInput(k),
      p = program(k),
      { work } = evaluate(p, input);
    invariant.deepEqual(evaluate(p, input, { budget: work - 1 }), {
      status: "open",
      work: work - 1,
    });
    invariant.equal(evaluate(p, input, { budget: work }).status, "complete");
  }
  const edges = src.engineering.fixture;
  const vertices = [...new Set(edges.flatMap((e) => [e.from, e.to]))];
  await check("engineering", edges);
  graphs++;
  for (const from of vertices) {
    for (const to of vertices) {
      if (from !== to && !edges.some((e) => e.from === from && e.to === to)) {
        await check("engineering", [
          ...edges,
          { from, to, rel: "test", tone: "warn" },
        ]);
        graphs++;
      }
    }
  }
  for (const region of ["all", "eu", "na"]) {
    for (let units = 1; units < 25; units++) {
      const a = { ...src.ontology.fixture, region },
        b = { ...src.ontology.split(), region };
      b.shipments.find((h) => h.id === "sh3").units = units;
      b.shipments.at(-1).units = 25 - units;
      const result = await check("ontology", [a, b]);
      invariant.equal(result.summary.verdict, "same");
      invariant.equal(
        result.detail.verdict,
        region === "eu" ? "same" : "different"
      );
      splits++;
    }
  }
  const g = src.bisim.fixture;
  for (const [i, e] of g.edges.entries()) {
    for (const [v] of g.states) {
      if (e[2] !== v) {
        const x = structuredClone(g);
        x.edges[i][2] = v;
        await check("bisim", x);
        pairs += x.states.length ** 2;
      }
    }
  }
  const changed = await check("bisim", scenarios.bisim[1][1]);
  invariant.deepEqual(changed.anyDepth.path, ["right", "left"]);
  for (let depth = 1; depth <= 6; depth++) {
    for (const fault of [true, false]) {
      const r = await check("consensus", { depth, fault });
      invariant.equal(r.perEntry.verdict, fault ? "no" : "yes");
      invariant.equal(r.perPair.verdict, "yes");
      projections += 2;
    }
  }
  const weaker = structuredClone(program("consensus"));
  const legal = weaker.find((x) => x[0] === "legal")[1];
  legal[2] = legal[2][2];
  invariant.equal(
    evaluate(weaker, { ...defaultInput("consensus"), fault: false }).value
      .perEntry.verdict,
    "no"
  );
  const partial = [
    "$behavior",
    ["fn", ["s"], 0],
    ["fn", ["s"], ["list", { label: "a", target: 1 }]],
    ["list", 1],
    0,
    0,
  ];
  invariant.equal(evaluate(partial).value.verdict, "open");
  invariant.deepEqual(
    [presets, graphs, splits, pairs, projections],
    [10, 26, 72, 2352, 24]
  );
  return { presets, graphs, splits, pairs, projections, mismatches: 0 };
}
if (import.meta.main) {
  console.log(JSON.stringify(await ports()));
}
