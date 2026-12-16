// Reuse the real outer meter. An instrumented successful run locates the
// boundary. Only uninstrumented replays decide whether a caller can tell.
import invariant from "node:assert/strict";
import { ResourceLimitError } from "../../../packages/core/src/errors/evaluation.ts";
import { ExecutionMeter } from "../../../packages/core/src/evaluation/sandbox.ts";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { createPlanner } from "../../../packages/core/src/modules/planning/make-true.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import { controls } from "./cases.mjs";
import { link } from "./link.mjs";

function run(factory, p, cap) {
  const meter = new ExecutionMeter(cap === undefined ? {} : { maxSteps: cap });
  let n = 0;
  if (cap === undefined) {
    const tick = meter.tick.bind(meter);
    meter.tick = (steps, clock) => {
      n += steps;
      return tick(steps, clock);
    };
  }
  try {
    const q = factory(runtimeFor(() => safeStdlib, meter)).makeTrue(p);
    return {
      status: q.status,
      cost: q.cost,
      digest: q.digest,
      ...(cap === undefined ? { n } : {}),
    };
  } catch (e) {
    if (!(e instanceof ResourceLimitError)) {
      throw e;
    }
    return {
      status: "limit",
      limit: e.limit,
      actual: e.actual,
      budget: e.limitValue,
    };
  }
}
export async function limit() {
  const candidate = await link();
  const p = controls().recursion;
  const both = (n) => [createPlanner, candidate].map((f) => run(f, p, n));
  const full = both(undefined);
  const steps = full.map((x) => x.n);
  invariant.equal(full[0].digest, full[1].digest);
  invariant.equal(full[0].status, "optimal");
  const less = Math.min(...steps),
    more = Math.max(...steps);
  const boundary = [...new Set([less - 1, less, more - 1, more])].map(
    (cap) => ({ cap, runs: both(cap) })
  );
  for (const { cap, runs } of boundary) {
    for (const [i, q] of runs.entries()) {
      invariant.equal(q.status, cap >= steps[i] ? "optimal" : "limit");
    }
  }
  return {
    full,
    boundary,
    separated: boundary.some(({ runs: [a, b] }) => a.status !== b.status),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(await limit()));
}
