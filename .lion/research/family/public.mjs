// Only the internal lineage binding changes. Switching it in a fresh process
// keeps the public planner functions, their arity and the live database's
// instance token identical across tests. Never serialise this random token.
import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Cause, Effect, Exit } from "effect";

async function mount() {
  let loaded = 0;
  Bun.plugin({
    name: "choose-lineage",
    setup(build) {
      build.onLoad(
        { filter: /\/core\/src\/modules\/planning\/make-true\.ts$/ },
        ({ path }) => {
          const text = readFileSync(path, "utf8");
          const target = 'import { lineage } from "./lineage.ts";';
          invariant.equal(text.split(target).length, 2);
          loaded++;
          return {
            loader: "ts",
            contents: text.replace(
              target,
              `
          import { lineage as original } from "./lineage.ts";
          let lineage = original;
          export const select = (next = original) => { lineage = next };
        `
            ),
          };
        }
      );
    },
  });
  const core = await import("../../../packages/core/src/index.ts");
  const surface = await import(
    "../../../packages/core/src/evaluation/index.ts"
  );
  const { select } = await import(
    "../../../packages/core/src/modules/planning/make-true.ts"
  );
  const { lineage } = await import("./model.mjs");
  invariant.equal(loaded, 1);
  return { core, surface, select, lineage };
}

export function fixture(core, p) {
  const { program, revision: _, ...request } = p;
  const database = core.createDatabase();
  const evaluate = (expr, limits) =>
    core.evalLionSync(expr, { database, limits });
  evaluate(program);
  const input = ["quote", request];
  const make = ["plan/make-true", input];
  const proposal = evaluate(make);
  invariant.equal(proposal.status, "optimal");
  invariant.ok(proposal.coverage.cuts);
  const proved = ["quote", proposal];
  const verify = ["plan/verify?", input, proved];
  const replay = ["plan/replay", input, proved, ["quote", proposal.digest]];
  const expressions = { make, verify, replay };
  const values = { make: proposal, verify: true, replay: evaluate(replay) };
  invariant.equal(evaluate(verify), true);
  return { database, evaluate, expressions, values };
}

function breach(error, cap) {
  invariant.equal(error._tag, "ResourceLimitError");
  invariant.equal(error.limit, "steps");
  invariant.equal(error.limitValue, cap);
  invariant.ok(error.actual > cap);
  return { actual: error.actual, message: error.message };
}

function runner({ core, surface }, f) {
  const { database, evaluate } = f;
  function count(name) {
    const expr = f.expressions[name];
    const { value, metrics } = Effect.runSync(
      surface.runWithMetrics(expr, core.safeStdlib, { database })
    );
    invariant.deepEqual(value, f.values[name]);
    invariant.ok(metrics.steps > 0);
    return metrics.steps;
  }
  // Compare evalLionSync, which exposes ordinary success or a typed error,
  // to the onExit report of the public Effect API even on failed runs.
  function bounded(name, cap) {
    const expr = f.expressions[name];
    const limits = { maxSteps: cap };
    let failure;
    try {
      invariant.deepEqual(evaluate(expr, limits), f.values[name]);
    } catch (e) {
      failure = breach(e, cap);
    }
    const reports = [];
    const exit = Effect.runSyncExit(
      surface.run(expr, core.safeStdlib, {
        database,
        limits,
        onMetrics: (m) => reports.push(m.steps),
      })
    );
    invariant.equal(reports.length, 1);
    if (Exit.isSuccess(exit)) {
      invariant.equal(failure, undefined);
      invariant.deepEqual(exit.value, f.values[name]);
      return { ok: true, steps: reports[0] };
    }
    invariant.deepEqual(breach(Cause.squash(exit.cause), cap), failure);
    return { ok: false, steps: reports[0], actual: failure.actual };
  }
  return { count, bounded };
}

async function inspect() {
  const mounted = await mount();
  const { core, select, lineage } = mounted;
  const { controls } = await import("./cases.mjs");
  const f = fixture(core, controls().recursion);
  const { count, bounded } = runner(mounted, f);
  const both = (fn) =>
    [undefined, lineage].map((next) => {
      select(next);
      return fn();
    });
  const calls = {};
  for (const [index, name] of Object.keys(f.expressions).entries()) {
    const op = f.expressions[name][0];
    const binding = core.safeStdlib[op];
    const steps = both(() => {
      invariant.equal(core.safeStdlib[op], binding);
      invariant.throws(
        () => f.evaluate([op]),
        new RegExp(`takes ${index + 1} argument`)
      );
      return count(name);
    });
    const caps = [...new Set(steps.flatMap((n) => [n - 1, n]))].sort(
      (x, y) => x - y
    );
    const boundary = caps.map((cap) => {
      const results = both(() => bounded(name, cap));
      for (const [i, result] of results.entries()) {
        invariant.equal(result.ok, cap >= steps[i]);
        invariant.equal(result.steps, result.ok ? steps[i] : result.actual);
      }
      return { cap, results };
    });
    const separated = boundary.some(({ results: [a, b] }) => a.ok !== b.ok);
    calls[name] = { op, steps, boundary, separated };
  }
  const { cost, status, witness } = f.values.make;
  const path = witness.steps.map((step) => step.action.id);
  invariant.deepEqual(path, ["0", "1", "3"]);
  return {
    order: ["native", "candidate"],
    status,
    cost,
    path,
    calls,
    separated: Object.values(calls).some((c) => c.separated),
  };
}

export async function publicLimit() {
  const { stdout } = await promisify(execFile)("bun", [
    fileURLToPath(import.meta.url),
    "--child",
  ]);
  return JSON.parse(stdout);
}
if (import.meta.main) {
  console.log(
    JSON.stringify(
      process.argv[2] === "--child" ? await inspect() : await publicLimit()
    )
  );
}
