import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createDatabase, evalLionSync } from "@lionlang/core";

const installed = { createDatabase, evalLionSync };

// Two labels, many distinct existential witnesses. Each witness has one
// label, every label has a witness. The visible rows never mention h.
export function sample(
  extra = [1, 1],
  reverse = false,
  linksFirst = false,
  fail = false
) {
  const links = [1, 2, ...extra].map((x, i) => ["links", x, i]);
  const labels = (reverse ? [1, 2] : [2, 1]).map((x) => ["labels", x, x * 10]);
  const facts = [
    "begin",
    ["relation", "links", ["id", "hidden"]],
    ["relation", "labels", ["id", "label"]],
    ["fact", ...links, ...labels],
  ];
  const atoms = [
    ["labels", "?x", "?y"],
    ["links", "?x", "?h"],
  ];
  if (linksFirst) {
    atoms.reverse();
  }
  // Depend on both atoms so the filter cannot move before the join.
  if (fail) {
    atoms.push(["number/greaterThan", "?y", ["array/make", "?h"]]);
  }
  return { facts, goal: ["exists", ["?h"], ["and", ...atoms]] };
}

// x<y and x>y-2 have exactly one integer y per x except the last.
// Both sides exceed IEJOIN_THRESHOLD, including the low-budget case.
function range() {
  const rows = Array.from({ length: 20 }, (_, i) => i);
  return {
    facts: [
      "begin",
      ["relation", "lhs", ["p", "t", "v"]],
      ["relation", "rhs", ["p", "t", "v"]],
      [
        "fact",
        ...rows.map((x) => ["lhs", 0, x, x]),
        ...rows.map((x) => ["rhs", 0, x, x - 2]),
      ],
    ],
    goal: [
      "and",
      ["lhs", "?p", "?t1", "?v1"],
      ["rhs", "?p", "?t2", "?v2"],
      ["number/lessThan", "?t1", "?t2"],
      ["number/greaterThan", "?v1", "?v2"],
    ],
  };
}

// Only the selected fields below are compared. Fresh existential suffixes
// and elapsed times vary across runs. Test presence and validity separately.
export function query({ facts, goal }, stats, maxSlots, core = installed) {
  const database = core.createDatabase();
  core.evalLionSync(facts, { database });
  let result;
  try {
    result = core.evalLionSync(
      ["query", goal, ...(stats ? [{ stats: true }] : [])],
      { database, limits: { maxSlots } }
    );
  } catch (e) {
    return { error: e._tag ?? e.name, message: e.message };
  }
  if (!stats) {
    return { rows: result };
  }
  const clauses = result.stats.clauses.map(
    ({ bindsOut, rowsIn, rowsOut, ms }) => {
      invariant.ok(Number.isFinite(ms) && ms >= 0);
      return {
        rowsIn,
        rowsOut,
        hidden: bindsOut.some((name) => /^h#\d+$/.test(name)),
      };
    }
  );
  return { rows: result.rows, clauses };
}

function cases() {
  const pair = sample(),
    reverse = sample(undefined, false, true),
    ie = range();
  return {
    projected: [pair, false, 6],
    short: [pair, false, 5],
    observed: [pair, true, 12],
    limited: [pair, true, 6],
    oneShort: [pair, true, 11],
    reversed: [reverse, false, 12],
    reversedShort: [reverse, false, 11],
    downstream: [sample(undefined, false, false, true), true, 100],
    before: [ie, true, 10],
    collected: [ie, true, 1000],
  };
}

function instrument(original, mode) {
  let text = original;
  function replace(needle, replacement, count = 1) {
    invariant.equal(text.split(needle).length, count + 1, needle);
    text = text.replaceAll(needle, () => replacement);
  }
  for (const key of ["res", "matchedRes"]) {
    const needle = `if (${key}.error !== undefined) {`;
    replace(needle, `globalThis.joined("${key}",${key});${needle}`);
  }
  const ie = "const outcome = collectIeJoinBatches(ie, answers, model.budget);";
  replace(
    ie,
    `${ie} globalThis.flowEvent("collect",outcome.error===undefined);`,
    2
  );
  replace(
    "const t0 = performance.now();",
    'globalThis.flowEvent("start",at,end); const t0 = performance.now();'
  );
  replace(
    "rowsOut += out.length;",
    'globalThis.flowEvent("push",at,end,out.length); rowsOut += out.length;'
  );
  replace(
    "return observer.onStep(",
    "globalThis.reportStep(at,end,rowsOut,selfMs); return observer.onStep("
  );
  // A second run uses a controlled clock only inside runObservedStep.
  if (mode === "ticks") {
    replace("performance.now()", "globalThis.flowTick()", 4);
  }
  // This replacement is specific to the complete two-atom query for x,y.
  // It tests the attractive but wrong claim that simply using the projected
  // engine under the observer preserves the report on the same public rows.
  if (mode === "project") {
    replace(
      "orderedJoinMatches(atoms, vars, budget)",
      'executeJoinBlockSync(atoms, [], 0, vars, new AdaptivePlanCache(),new Set(["x","y"]),budget)'
    );
  }
  return text;
}

async function source(mode) {
  let loaded = 0,
    tick = 0;
  const events = [],
    times = [];
  globalThis.flowEvent = (...xs) => events.push(xs);
  globalThis.flowTick = () => tick++;
  globalThis.joined = (name, { rows, error }) => {
    const values = rows.map((vars) => [
      vars.get("x"),
      vars.get("y"),
      [...vars].find(([k]) => k.startsWith("h#"))?.[1] ?? null,
    ]);
    events.push([
      name === "res" ? "ordinary" : "observed",
      error ? error._tag : values,
    ]);
  };
  globalThis.reportStep = (at, end, rows, ms) => {
    invariant.ok(Number.isFinite(ms) && ms >= 0);
    if (mode === "ticks") {
      times.push(ms);
    }
    events.push(["report", at, end, rows]);
  };
  Bun.plugin({
    name: "observe-flow",
    setup(build) {
      build.onLoad({ filter: /\/core\/src\/logic\/model\.ts$/ }, ({ path }) => {
        loaded++;
        return {
          loader: "ts",
          contents: instrument(readFileSync(path, "utf8"), mode),
        };
      });
    },
  });
  const core = await import("../../../packages/core/src/index.ts");
  invariant.equal(loaded, 1);
  const all = cases();
  const keys = mode === "project" ? ["observed", "limited"] : Object.keys(all);
  return Object.fromEntries(
    keys.map((id) => {
      events.length = times.length = tick = 0;
      const result = query(...all[id], core);
      return [id, { result, events: [...events], times: [...times] }];
    })
  );
}
async function child(mode) {
  const { stdout } = await promisify(execFile)("bun", [
    fileURLToPath(import.meta.url),
    mode,
  ]);
  return JSON.parse(stdout);
}

export async function live() {
  const [normal, timed, mutant] = await Promise.all(
    ["normal", "ticks", "project"].map(child)
  );
  const inputs = cases();
  for (const [id, args] of Object.entries(inputs)) {
    invariant.deepEqual(normal[id].result, query(...args), id);
    invariant.deepEqual(timed[id].result, normal[id].result, id);
    invariant.deepEqual(timed[id].events, normal[id].events, id);
  }
  const visible = [
    { x: 2, y: 20 },
    { x: 1, y: 10 },
  ];
  const projected = [
      [2, 20, null],
      [1, 10, null],
    ],
    all = [
      [2, 20, 1],
      [1, 10, 0],
      [1, 10, 2],
      [1, 10, 3],
    ];
  const limited = "ResourceLimitError";
  for (const id of [
    "short",
    "limited",
    "oneShort",
    "reversedShort",
    "before",
  ]) {
    invariant.equal(timed[id].result.error, limited, id);
    invariant.match(timed[id].result.message, /slots/);
  }
  invariant.deepEqual(timed.projected.result, { rows: visible });
  invariant.deepEqual(timed.projected.events, [["ordinary", projected]]);
  invariant.deepEqual(timed.reversed.result, { rows: visible.toReversed() });
  invariant.deepEqual(timed.reversed.events, [
    ["ordinary", [all[1], all[0], all[2], all[3]]],
  ]);
  invariant.deepEqual(timed.observed.result, {
    rows: visible,
    clauses: [{ rowsIn: 1, rowsOut: 4, hidden: true }],
  });
  const delivered = [
    ["start", 0, 2],
    ["observed", all],
    ["push", 0, 2, 4],
  ];
  invariant.deepEqual(timed.observed.events, [
    ...delivered,
    ["report", 0, 2, 4],
  ]);
  for (const id of ["limited", "observed"]) {
    invariant.deepEqual(mutant[id].result, {
      rows: visible,
      clauses: [{ rowsIn: 1, rowsOut: 2, hidden: false }],
    });
    invariant.deepEqual(mutant[id].events[1], ["observed", projected]);
  }
  // Early failure in IEJoin collection starts no observer. Once started,
  // even a failing join reports zero before propagating the error.
  invariant.deepEqual(timed.before.events, [["collect", false]]);
  invariant.deepEqual(timed.collected.events, [
    ["collect", true],
    ["start", 0, 4],
    ["push", 0, 4, 19],
    ["report", 0, 4, 19],
  ]);
  invariant.equal(timed.collected.result.rows.length, 19);
  invariant.deepEqual(timed.limited.events, [
    ["start", 0, 2],
    ["observed", limited],
    ["report", 0, 2, 0],
  ]);
  invariant.deepEqual(timed.limited.times, [1]);
  invariant.equal(timed.downstream.result.error, "LogicError");
  invariant.deepEqual(timed.downstream.events, [
    ...delivered,
    ["start", 2, 3],
    ["report", 2, 3, 0],
    ["report", 0, 2, 4],
  ]);
  // On the controlled clock the outer step spans five ticks. Three
  // downstream ticks (including the failed filter's report) are excluded.
  invariant.deepEqual(timed.downstream.times, [1, 2]);
  return {
    projection: true,
    timing: true,
    comparisons: Object.keys(inputs).length,
    inputs,
    timed,
    mutant,
  };
}
if (import.meta.main) {
  const mode = process.argv[2];
  console.log(JSON.stringify(mode ? await source(mode) : await live()));
}
