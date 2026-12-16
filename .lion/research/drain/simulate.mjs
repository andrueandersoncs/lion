// GF.DRAIN. Differential execution of the three replaced declarations.
// Arrays are dense listing replies. Leaves script the solver/prover boundary.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { runInThisContext } from "node:vm";
import { Effect, Result } from "effect";
import ts from "typescript";
import { LogicError } from "../../../packages/core/src/errors/evaluation.ts";
import { Solved } from "../../../packages/core/src/logic/compile.ts";
import { file, replacement } from "./replace.mjs";

const source = readFileSync(file, "utf8");
const { snippets, old } = replacement(source);
const changed = Object.values(snippets).join("\n");
function load(body, deps, names) {
  const { outputText, diagnostics } = ts.transpileModule(body, {
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ESNext,
      module: ts.ModuleKind.CommonJS,
    },
  });
  invariant.equal(diagnostics.length, 0);
  const factory =
    runInThisContext(`(function(exports,${Object.keys(deps).join(",")}) {
    ${outputText}
    return {${names}};
  })`);
  return factory({}, ...Object.values(deps));
}

const support = [
  "withKnown",
  "toLogicError",
  "wrapSolverErrors",
  "optionalEffect",
  "MAX_EXHAUSTION_BRANCHES",
];
const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
const declarations = ast.statements.filter(
  (s) =>
    ts.isVariableStatement(s) &&
    support.includes(s.declarationList.declarations[0].name.getText())
);
invariant.equal(declarations.length, support.length);
const actual = load(
  declarations.map((s) => s.getText()).join("\n"),
  { Effect, Solved, LogicError },
  support.join(",")
);
export const limit = actual.MAX_EXHAUSTION_BRANCHES;
const methods = [
  "listedTyping",
  "listed",
  "hasInductiveTyping",
  "runInduction",
  "directSolve",
  "fallbackInduction",
  "certificateOfUnlisted",
  "countBoundedBoxCases",
];
export const leaves = [
  "none",
  "one",
  "many",
  "duplicate",
  "missing",
  "zero",
  "box",
  "induct",
  "fallback",
  ...methods.flatMap((m) => ["fail", "logic", "die"].map((f) => `${f}:${m}`)),
];
const modes = ["first", "all", "certificate", "exhaustion"];
function vars(tree, id, trace) {
  const depth = id.split(".").length - 1;
  // Distinct bindings at each level exercise passing the refined step on descent.
  return Object.assign(new Map([[`x${depth}`, id]]), { tree, id, trace });
}
function reply(method, v, flags) {
  const { tree: t, id } = v;
  const bad = typeof t === "string" && t.endsWith(`:${method}`);
  const tag = `${method}@${id}`;
  if (bad) {
    v.trace.push(["fault", t, id]);
    if (t.startsWith("die:")) {
      return Effect.die(tag);
    }
    if (t.startsWith("logic:")) {
      return Effect.die(new LogicError({ message: tag }));
    }
    return Effect.fail(tag);
  }
  const target = typeof t === "string" ? t.split(":")[1] : undefined;
  const ok = Effect.succeed;
  switch (method) {
    case "listedTyping":
      return ok(
        Array.isArray(t) || target === "listed"
          ? { parts: [`v${id}`, `s${id}`] }
          : undefined
      );
    case "listed":
      return ok(t.map((child, i) => vars(child, `${id}.${i}`, v.trace)));
    case "hasInductiveTyping":
      return ok(t === "induct" || target === "runInduction");
    case "fallbackInduction":
      return flags[0] ? ok([tag]) : Effect.fail(flags[1]);
    case "countBoundedBoxCases":
      return ok(t === "box" ? 3 : t === "zero" ? 0 : undefined);
    case "directSolve":
      if (t === "fallback" || target === "fallbackInduction") {
        return Effect.fail(tag);
      }
      break;
    case "certificateOfUnlisted":
      if (
        ["missing", "zero", "box"].includes(t) ||
        target === "countBoundedBoxCases"
      ) {
        return ok(undefined);
      }
      break;
    case "runInduction":
      break;
    default:
      throw new Error(method);
  }
  if (t === "none") {
    return ok([]);
  }
  if (t === "duplicate") {
    return ok([tag, tag]);
  }
  return ok(t === "many" ? [tag, `${tag}+1`] : [tag]);
}
function instrument(name) {
  return (model, ...args) => {
    const listed = name === "listed";
    const [v, ...flags] = args.slice(listed ? 2 : 1);
    const context = listed ? args.slice(0, 2) : args[0].symbols;
    // Record dependency requests and their execution separately.
    model.push([name, v.id, ...context, ...flags]);
    return Effect.suspend(() => {
      model.push(["run", name, v.id]);
      return reply(name, v, flags);
    });
  };
}
const host = {
  ...actual,
  Effect,
  Result,
  ...Object.fromEntries(methods.map((m) => [m, instrument(m)])),
  withKnown: (step, v) => {
    v.trace.push(["known", v.id, ...step.symbols]);
    return actual.withKnown(step, v);
  },
};
const compile = (body) =>
  load(
    body,
    host,
    "solveStep,certificateOf:exports.certificateOf,walkSolvedExhaustion"
  );
const before = compile(old.join("\n"));
const after = compile(changed);

function observe(
  impl,
  mode,
  tree,
  { keeps = false, checked = 0, incomplete = false } = {}
) {
  const trace = [];
  const state = {
    certs: [],
    checkedCases: checked,
    emptyDomain: false,
    incomplete,
    sawBox: false,
    sawGround: false,
  };
  const step = new Solved(
    [],
    ["x0", "x1", "x2", "x3"],
    [],
    keeps ? ["x1"] : [],
    []
  );
  const v = vars(tree, "r", trace);
  const job =
    mode === "exhaustion"
      ? impl.walkSolvedExhaustion(trace, step, v, state)
      : mode === "certificate"
        ? impl.certificateOf(trace, step, v)
        : impl.solveStep(trace, step, v, mode === "first");
  const exit = Effect.runSyncExit(job);
  const result =
    exit._tag === "Success"
      ? { value: exit.value }
      : {
          errors: exit.cause.reasons.map((r) => {
            const e = r._tag === "Fail" ? r.error : r.defect;
            invariant.ok(typeof e === "string" || e instanceof LogicError);
            return [
              r._tag,
              e instanceof LogicError ? "LogicError" : "string",
              String(e.message ?? e),
            ];
          }),
        };
  return { result, trace, state };
}
export function compare(mode, tree, options) {
  invariant.ok(modes.includes(mode));
  return {
    original: observe(before, mode, tree, options),
    replacement: observe(after, mode, tree, options),
  };
}

const edits = {
  eager: ["if (done) return done[0];", ""],
  dropEmpty: ["size === 0 ? undefined : []", "[]"],
  stale: [
    "searchListed(model, step, next, view)",
    "searchListed(model, asked, next, view)",
  ],
  bound: [
    "checkedCases > MAX_EXHAUSTION_BRANCHES",
    "checkedCases >= MAX_EXHAUSTION_BRANCHES",
  ],
};
function mutant([from, to]) {
  invariant.equal(changed.split(from).length, 2, from);
  return compile(changed.replace(from, to));
}

export function simulate() {
  const trees = [
    [],
    [[]],
    [["one"], []],
    [[], ["one"]],
    ["one", "many", "duplicate"],
    ["one", "none", "fail:listedTyping"],
    ["box", "none", "one", "missing", "die:listed"],
    ...leaves.flatMap((l) => [
      l,
      [l, "one"],
      [["none", l], "one"],
      ["one", [l, "one"]],
    ]),
  ];
  const trials = trees.flatMap((tree) =>
    [false, true].map((keeps) => [tree, { keeps }])
  );
  const rows = [];
  const hash = createHash("sha256");
  const byMode = {};
  const differences = [];
  const faults = new Set();
  for (const mode of modes) {
    const cases = [...trials];
    if (mode === "exhaustion") {
      for (const checked of [limit - 1, limit, limit + 1]) {
        for (const tree of [
          ["one", "one", "fail:listedTyping"],
          ["box", "none"],
          "one",
          [],
        ]) {
          cases.push([tree, { checked }]);
        }
      }
      cases.push([["fail:listedTyping"], { incomplete: true }]);
    }
    const counts = {
      cases: cases.length,
      failures: 0,
      missing: 0,
      empty: 0,
      multi: 0,
      requests: 0,
    };
    byMode[mode] = counts;
    for (const [tree, options] of cases) {
      const { original, replacement: next } = compare(mode, tree, options);
      if (!isDeepStrictEqual(original, next)) {
        differences.push({ mode, tree, options, original, next });
      }
      const { value, errors } = original.result;
      if (errors) {
        counts.failures++;
      } else if (mode !== "exhaustion" && value === undefined) {
        counts.missing++;
      } else if (value?.length === 0) {
        counts.empty++;
      } else if (value?.length > 1) {
        counts.multi++;
      }
      for (const [kind, name] of original.trace) {
        if (kind === "fault") {
          faults.add(name);
        }
        if (kind === "run") {
          counts.requests++;
        }
      }
      hash.update(JSON.stringify([mode, tree, options, original]));
      rows.push({ mode, tree, options, original });
    }
  }
  const mutations = {};
  for (const [name, edit] of Object.entries(edits)) {
    const bad = mutant(edit);
    mutations[name] = rows.filter(
      ({ mode, tree, options, original }) =>
        !isDeepStrictEqual(original, observe(bad, mode, tree, options))
    ).length;
  }
  return {
    scope:
      "Dense synthetic listings and scripted synchronous Effect replies. Compare requested and run dependency calls, results, failure kind and message, final exhaustion state. Excludes stack, object identity, interrupts and real solver semantics.",
    trees: new Set(rows.map(({ tree }) => JSON.stringify(tree))).size,
    baseTrees: trees.length,
    injectedFaults: faults.size,
    skippedFaults: leaves.filter((l) => l.includes(":") && !faults.has(l)),
    comparisons: rows.length,
    mismatches: differences.length,
    firstMismatch: differences[0] ?? null,
    byMode,
    limit,
    mutations,
    digest: hash.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(simulate()));
}
