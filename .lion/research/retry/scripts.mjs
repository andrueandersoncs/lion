// An open body runner issues replies to the actual solve and askDatabase.
// Observe calls between the consumer and runner. Do not substitute a JS
// port of the Lean controller for either implementation.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { compileFunction } from "node:vm";
import { Effect } from "effect";
import ts from "typescript";
import { replacement } from "./package.mjs";

const identity = (x) => x;
const escapedError = Object.freeze({ tag: "undirected" });
const similar = Object.freeze({ tag: "undirected" });
function once(src, a, b) {
  invariant.equal(src.split(a).length, 2, a);
  return src.replace(a, () => b);
}
export function loadProgram(changed, fault = "") {
  const text = changed
    ? replacement()
    : readFileSync("packages/core/src/logic/database.ts", "utf8");
  const start = text.indexOf("const solve = <");
  const end = text.indexOf(
    "/** The schema checks a goal says its answers fail",
    start
  );
  invariant.ok(start > 0 && end > start);
  let code = text.slice(start, end).replaceAll("export const ", "const ");
  // Two passive probes. Tracking entry to the catch independently of the
  // optional reset separates an absent observer from an omitted reset.
  code = once(code, "= taking();", "= opened(taking());");
  code = once(
    code,
    "if (observer !== undefined",
    "recovering(); if (observer !== undefined"
  );
  if (fault === "identity") {
    code = once(code, "error === UNDIRECTED", "error.tag === UNDIRECTED.tag");
  }
  if (fault === "reset") {
    code = once(code, "observer.reset();", "void observer;");
  }
  if (fault === "second") {
    code = once(
      code,
      'return attempt("full");',
      'return attempt("full").pipe(Effect.catchIf((e)=>e===UNDIRECTED,()=>attempt("full")));'
    );
  }
  if (fault === "private") {
    code = once(code, "opened(taking())", "opened(taking(), true)");
  }
  const { outputText, diagnostics } = ts.transpileModule(code, {
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.ESNext,
    },
    reportDiagnostics: true,
  });
  invariant.deepEqual(diagnostics, []);
  let context;
  const api = {
    Effect,
    UNDIRECTED: escapedError,
    isHomeQuestion: () => false,
    isForm: () => false,
    questionPlans: (bodies) => bodies.map((body) => ({ body })),
    compiling: Effect.sync,
    reading: (_db, k) => k(false),
    answering: (_db, base, bodies) => {
      invariant.equal(base, false);
      context.log.push([10, ...bodies]);
      return { bodies: context.chosen, model: true };
    },
    opened: (pair, reuse) => {
      const c = context;
      c.log.push([11, Number(!c.pair)]);
      if (reuse && c.pair) {
        return c.pair;
      }
      c.pair = pair;
      return pair;
    },
    recovering: () => {
      context.log.push([14]);
      context.catches++;
    },
    each: (mode, b, sink, vars, prior, only, observer, outputs) => {
      const c = context;
      invariant.equal(vars, undefined);
      invariant.equal(prior, undefined);
      invariant.equal(only, false);
      invariant.equal(outputs, undefined);
      invariant.equal(observer, c.observer);
      return Effect.gen(function* () {
        c.log.push([12, Number(mode), b]);
        for (;;) {
          const v = c.script[c.at++] ?? 0;
          if (!v) {
            return;
          }
          if (v >= 4) {
            return yield* Effect.fail(v === 4 ? escapedError : similar);
          }
          yield* sink(v === 1 ? [] : v === 2 ? [12] : [22, 22]);
          if (fault === "late" && v > 1) {
            return;
          }
          c.log.push([13, Number(mode), b]);
        }
      });
    },
  };
  const { solve, askDatabase } = compileFunction(
    `${outputText}\nreturn { solve, askDatabase };`,
    Object.keys(api)
  )(...Object.values(api));
  return (base, chosen, script, list) => {
    const c = { chosen, script, at: 0, log: [], catches: 0, resets: 0 };
    c.observer = list
      ? {
          reset() {
            c.resets++;
          },
        }
      : undefined;
    const taking = () => {
      const xs = [];
      return [
        xs,
        (batch) =>
          Effect.sync(() => {
            xs.push(...batch);
          }),
      ];
    };
    const args = [
      {},
      false,
      base,
      taking,
      ...(changed ? [identity] : []),
      c.observer,
    ];
    context = c;
    try {
      const operation = list ? solve(...args) : askDatabase({}, base);
      const result = Effect.runSync(
        Effect.match(operation, {
          onFailure: (e) => [e === escapedError ? 16 : e === similar ? 17 : 98],
          onSuccess: (x) => (list ? [15, ...x] : [15, Number(x)]),
        })
      );
      c.log.push(result);
      return { log: c.log, observer: c.resets === (list ? c.catches : 0) };
    } finally {
      context = undefined;
    }
  };
}

const shapes = [
  [[], [2]],
  [[3], [2]],
  [
    [3, 4],
    [1, 2],
  ],
  [[3], []],
];
const more = [
  [2, 4, 3, 0, 4],
  [1, 2, 3, 4, 2, 1, 0, 0],
  [2, 0, 4, 3, 0, 0],
];
export function complete(keys, matrix) {
  const todo = new Set(keys);
  for (const [bs, ps, xs] of matrix) {
    invariant.ok(
      todo.delete(JSON.stringify([bs, ps, xs])),
      "unexpected or repeated script"
    );
  }
  invariant.equal(todo.size, 0, "missing script");
}
export function scripts(data) {
  const matrix = data
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  const todo = new Set();
  for (const [bs, ps] of shapes) {
    const words = Array.from({ length: 6 ** 4 }, (_, i) =>
      [0, 1, 2, 3].map((j) => Math.floor(i / 6 ** j) % 6)
    );
    for (const xs of words.concat(more)) {
      todo.add(JSON.stringify([bs, ps, xs]));
    }
  }
  complete(todo, matrix);
  const both = [loadProgram(false), loadProgram(true)];
  const mutants = Object.fromEntries(
    ["identity", "reset", "second", "private", "late"].map((name) => [
      name,
      loadProgram(true, name),
    ])
  );
  const witnesses = {},
    results = {};
  let checks = 0,
    catches = 0,
    partial = 0;
  for (const [bs, ps, xs, hits, rows] of matrix) {
    const reset = rows.findIndex((r) => r[0] === 14);
    if (reset >= 0) {
      catches++;
      if (rows.slice(0, reset).some((r) => r[0] === 13)) {
        partial++;
      }
    }
    const end = rows.at(-1)[0];
    invariant.ok([15, 16, 17].includes(end));
    results[end] = (results[end] ?? 0) + 1;
    for (const list of [true, false]) {
      const expected = { log: list ? rows : hits, observer: true };
      for (const execute of both) {
        const actual = execute(bs, ps, xs, list);
        invariant.deepEqual(
          actual,
          expected,
          JSON.stringify({ bs, ps, xs, list, actual, expected })
        );
        checks++;
      }
      for (const [name, execute] of Object.entries(mutants)) {
        if (witnesses[name]) {
          continue;
        }
        const saw = execute(bs, ps, xs, list);
        if (!same(saw, expected)) {
          witnesses[name] = { bs, ps, xs, list, saw, expected };
        }
      }
    }
  }
  invariant.equal(checks, 4 * shapes.length * (6 ** 4 + more.length));
  invariant.deepEqual(
    Object.keys(witnesses).sort(),
    Object.keys(mutants).sort()
  );
  invariant.ok(catches > partial && partial > 0);
  return {
    trials: matrix.length,
    checks,
    catches,
    partial,
    results,
    witnesses,
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(scripts(await Bun.stdin.text())));
}
