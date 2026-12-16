import invariant from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, promisify } from "node:util";
import { Effect } from "effect";

const order = ["native", "candidate", "repeat"];

// Fail closed if a call site, the import or either boundary has drifted.
export function patch(original, which) {
  let src = original;
  invariant.ok(order.includes(which));
  if (which === "native") {
    return src;
  }
  const once = (key) => {
    invariant.equal(src.split(key).length, 2, key);
    return src.indexOf(key);
  };
  const from = once("const certify =");
  const to = once("const present =");
  invariant.ok(from < to);
  src = src.slice(0, from) + src.slice(to);
  const target = 'import search from "./make-true.json" with { type: "json" };';
  once(target);
  const file = fileURLToPath(new URL("./language.mjs", import.meta.url));
  src = src.replace(
    target,
    () =>
      `import { search, certify, reconstruct, repeat } from ${JSON.stringify(file)};`
  );
  const checker = which === "candidate" ? "reconstruct" : "repeat";
  for (const args of ["p, world, visits", "current, world, proposal.visits"]) {
    const call = `reconstruct(${args})`;
    once(call);
    src = src.replace(call, `${checker}(runtime, ${args})`);
  }
  return src;
}

async function inspect(which, baseline) {
  let loaded = 0;
  Bun.plugin({
    name: "trace",
    setup(build) {
      build.onLoad(
        { filter: /\/core\/src\/modules\/planning\/make-true\.ts$/ },
        ({ path }) => {
          loaded++;
          return {
            loader: "ts",
            contents: patch(readFileSync(path, "utf8"), which),
          };
        }
      );
    },
  });
  const core = await import("../../../packages/core/src/index.ts");
  const { runWithMetrics } = await import(
    "../../../packages/core/src/evaluation/index.ts"
  );
  const { digest } = await import(
    "../../../packages/core/src/modules/planning/runtime.ts"
  );
  invariant.equal(loaded, 1);
  const database = core.createDatabase();
  const evaluate = (expr, maxSteps) =>
    core.evalLionSync(expr, { database, limits: { maxSteps } });
  const relation = ["relation", "on", ["i"]];
  evaluate(relation);
  const input = [
    "quote",
    {
      budget: 2,
      actions: [0, 1].map((i) => ({
        id: String(i),
        cost: 1,
        edit: ["fact", ["on", i]],
      })),
      goal: ["or", ["on", 0], ["on", 1]],
      preserve: [],
    },
  ];
  const make = ["plan/make-true", input];
  const proposal = evaluate(make);
  const proof = ["quote", proposal];
  const verify = ["plan/verify?", input, proof];
  const replay = ["plan/replay", input, proof, ["quote", proposal.digest]];
  // A fresh database has a random identity. Verify the exact same proposal
  // locally, then omit only the three identity-dependent fields across runs.
  const { digest: signed, ...body } = proposal;
  invariant.equal(signed, digest(body));
  const { revision, basis, ...stable } = body;
  for (const key of [revision, basis]) {
    invariant.match(key, /^[0-9a-f]{64}$/);
  }
  const other = core.createDatabase();
  core.evalLionSync(relation, { database: other });
  invariant.equal(core.evalLionSync(verify, { database: other }), false);
  const expected = {
    make: proposal,
    verify: true,
    replay: ["begin", relation, ["fact", ["on", 0]]],
  };
  const calls = {};
  for (const [name, expr] of Object.entries({ make, verify, replay })) {
    const {
      value,
      metrics: { steps },
    } = Effect.runSync(runWithMetrics(expr, core.safeStdlib, { database }));
    invariant.deepEqual(value, expected[name]);
    invariant.ok(steps > 1);
    const caps = new Set([
      steps - 1,
      steps,
      steps + 1,
      baseline[name] ?? steps,
    ]);
    const boundary = [...caps]
      .sort((a, b) => a - b)
      .map((cap) => {
        if (cap < steps) {
          let actual;
          invariant.throws(
            () => evaluate(expr, cap),
            (e) => {
              actual = e.actual;
              return (
                e._tag === "ResourceLimitError" &&
                e.limit === "steps" &&
                e.limitValue === cap &&
                actual > cap
              );
            }
          );
          return { cap, ok: false, actual };
        }
        invariant.deepEqual(evaluate(expr, cap), value);
        return { cap, ok: true };
      });
    calls[name] = { op: expr[0], steps, boundary };
  }
  return { calls, stable };
}

async function child(which, baseline = {}) {
  const { stdout } = await promisify(execFile)("bun", [
    fileURLToPath(import.meta.url),
    "--child",
    which,
    JSON.stringify(baseline),
  ]);
  return JSON.parse(stdout);
}

export async function publicLimits() {
  const native = await child("native");
  const names = Object.keys(native.calls);
  const baseline = Object.fromEntries(
    names.map((name) => [name, native.calls[name].steps])
  );
  const runs = [
    native,
    ...(await Promise.all(
      order.slice(1).map((which) => child(which, baseline))
    )),
  ];
  const calls = {};
  for (const name of names) {
    const series = runs.map((r) => r.calls[name]);
    const op = series[0].op;
    invariant.ok(series.every((c) => c.op === op));
    calls[name] = {
      op,
      steps: series.map((c) => c.steps),
      boundary: series.map((c) => c.boundary),
    };
  }
  const { status, cost, visits } = native.stable;
  return {
    order,
    status,
    cost,
    visits,
    calls,
    values: runs.every((r) => isDeepStrictEqual(r.stable, native.stable)),
    threshold: isDeepStrictEqual(native.calls, runs[1].calls),
    repeat: Object.values(calls).some(({ steps: [n, , r] }) => n !== r),
  };
}

if (import.meta.main) {
  console.log(
    JSON.stringify(
      process.argv[2] === "--child"
        ? await inspect(process.argv[3], JSON.parse(process.argv[4]))
        : await publicLimits()
    )
  );
}
