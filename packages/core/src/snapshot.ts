/**
 * Canonical Datalog database snapshot serialization (`saveDatabase`,
 * `loadDatabase`, `snapshotDatabase`) and typed-hole partial evaluation
 * (`runIncomplete`) built directly on the 5-in-1 kernel.
 */
import { extractHoles, type HoleDescriptor } from "./analyze.ts";
import type {
  DatalogEngine,
  DatalogRule,
  LogicArg,
  RelGoal,
} from "./datalog.ts";
import { type Outcome, ok } from "./effect.ts";
import { runEval } from "./eval.ts";
import {
  defaultEnv,
  type Env,
  type JsonExpr,
  KernelState,
  type RuntimeVal,
} from "./eval-primitives.ts";
import { encodeWire } from "./format.ts";
import { rat } from "./rational.ts";
import { schemaToJson } from "./schema.ts";
import { prollyRoot } from "./storage.ts";
import {
  keyCmp,
  type Schema,
  V_FALSE,
  V_NULL,
  type Val,
  vArr,
  vObj,
  vRat,
  vStr,
} from "./value.ts";

const quoteVal = (v: Val): JsonExpr => ["quote", encodeWire(v) as JsonExpr];

const logicArgToExpr = (a: LogicArg): JsonExpr =>
  a.tag === "var" ? a.name : quoteVal(a.value);

const relGoalToExpr = (g: RelGoal): JsonExpr => [
  g.rel,
  ...g.args.map(logicArgToExpr),
];

const ruleToExpr = (r: DatalogRule): JsonExpr | undefined => {
  let headExpr: JsonExpr;
  if (r.egdEq !== undefined) {
    headExpr = ["=", logicArgToExpr(r.egdEq[0]), logicArgToExpr(r.egdEq[1])];
  } else if (r.head !== undefined && r.existsVars !== undefined) {
    headExpr = ["exists", [...r.existsVars], relGoalToExpr(r.head)];
  } else if (r.head === undefined) {
    return undefined;
  } else {
    headExpr = relGoalToExpr(r.head);
  }
  const bodyExprs: JsonExpr[] = [];
  for (const b of r.body) {
    if (b.tag === "pos") {
      bodyExprs.push(relGoalToExpr(b.goal));
    } else if (b.tag === "neg") {
      bodyExprs.push(["not", relGoalToExpr(b.goal)]);
    } else if (b.tag === "eq") {
      bodyExprs.push(["=", logicArgToExpr(b.left), logicArgToExpr(b.right)]);
    } else if (b.sourceExpr === undefined) {
      return undefined;
    } else {
      // Closure-backed `when`/`bind` with captured lexical values already inlined.
      bodyExprs.push(b.sourceExpr as JsonExpr);
    }
  }
  return ["rule", r.id, headExpr, ...bodyExprs];
};

/**
 * Serializes a `DatalogEngine`'s relation schemas, active positive base facts,
 * and declarative rules into a canonical `["begin", ...]` JSON S-expression.
 */
export const saveDatabase = (db: DatalogEngine): JsonExpr => {
  const stmts: JsonExpr[] = [];
  const relNames = [...db.schemas.keys()].sort(keyCmp);
  for (const name of relNames) {
    const cols = db.schemas.get(name) ?? [];
    stmts.push(["rel", name, ["quote", cols.map(schemaToJson)]]);
  }
  const snap = db.evaluateWFS();
  const baseKeys = [...db.baseFacts.entries()]
    .filter(([, w]) => w > 0n)
    .map(([k]) => k)
    .sort(keyCmp);
  for (const k of baseKeys) {
    const atom = snap.atomsByKey.get(k);
    if (atom !== undefined) {
      stmts.push(["fact", atom.rel, ...atom.args.map(quoteVal)]);
    }
  }
  for (const r of db.rules) {
    const expr = ruleToExpr(r);
    if (expr !== undefined) {
      stmts.push(expr);
    }
  }
  return ["begin", ...stmts];
};

/** Evaluates a canonical Lion database program into a fresh `DatalogEngine`. */
export const loadDatabase = (
  expr: JsonExpr,
  opts?: { readonly fuelBudget?: number }
): Outcome<DatalogEngine, string> => {
  const env = defaultEnv();
  const state = new KernelState();
  if (opts?.fuelBudget !== undefined) {
    state.fuel.remaining = opts.fuelBudget;
  }
  const res = runEval(expr, env, state);
  return res.tag === "ok" ? ok(state.db) : res;
};

export interface DatabaseSnapshot {
  readonly baseFactCount: number;
  readonly calmMonotone: boolean;
  readonly derivedFactCount: number;
  readonly merkleRoot: string;
  readonly relations: readonly {
    readonly arity: number;
    readonly name: string;
    readonly schemas: readonly JsonExpr[];
  }[];
  readonly ruleCount: number;
  readonly version: number;
}

/** Returns a deterministic structural summary + Prolly Merkle root of a `DatalogEngine`. */
export const snapshotDatabase = (db: DatalogEngine): DatabaseSnapshot => {
  const snap = db.evaluateWFS();
  const kvEntries: [string, Val][] = [];
  let baseFactCount = 0;
  for (const [k, w] of db.baseFacts) {
    if (w > 0n) {
      baseFactCount += 1;
      kvEntries.push([k, vRat(rat(w))]);
    }
  }
  const relations = [...db.schemas.entries()]
    .sort(([a], [b]) => keyCmp(a, b))
    .map(([name, cols]) => ({
      name,
      arity: cols.length,
      schemas: cols.map(schemaToJson),
    }));
  return {
    version: db.version,
    relations,
    baseFactCount,
    derivedFactCount: snap.loKeys.size,
    ruleCount: db.rules.length,
    calmMonotone: db.isCalmMonotone(),
    merkleRoot: prollyRoot(kvEntries),
  };
};

/* ── Typed-Hole Partial Evaluation (`runIncomplete`) ───────────────────── */

export interface IncompleteHoleClosure {
  readonly label: string;
  readonly path: readonly (string | number)[];
  readonly pointer: string;
  readonly scope: readonly string[];
}

export interface IncompleteEvalReport {
  readonly complete: boolean;
  readonly holes: readonly IncompleteHoleClosure[];
  readonly outcome: Outcome<RuntimeVal, string>;
}

/**
 * Evaluates a Lion JSON S-expression while collecting static typed-hole
 * metadata (`["hole", label]`). If the program evaluates cleanly around
 * holes (e.g. inside unused branches or as first-class `vHole` values),
 * `outcome` preserves the live result alongside all detected holes.
 */
export const runIncomplete = (
  expr: JsonExpr,
  env?: Env,
  state?: KernelState
): IncompleteEvalReport => {
  const holes: HoleDescriptor[] = [...extractHoles(expr)];
  const activeEnv = env ?? defaultEnv();
  const activeState = state ?? new KernelState();
  const outcome = runEval(expr, activeEnv, activeState);
  return {
    complete: holes.length === 0 && outcome.tag === "ok",
    holes: holes.map((h) => ({
      label: h.label,
      path: h.path,
      pointer: h.pointer,
      scope: h.scope,
    })),
    outcome,
  };
};

/** Canonical default literal value for a given kernel `Schema` (used by hole filling & UI). */
export const defaultLiteralForSchema = (s: Schema): Val => {
  switch (s.tag) {
    case "any":
    case "null":
      return V_NULL;
    case "bool":
      return V_FALSE;
    case "int":
    case "rat":
      return vRat(rat(0n));
    case "range":
      return vRat(s.lo);
    case "str":
      return vStr("");
    case "lit":
      return s.value;
    case "enum":
      return s.values[0] ?? V_NULL;
    case "arr":
      return vArr([]);
    case "obj":
      return vObj(s.fields.map(([k, fs]) => [k, defaultLiteralForSchema(fs)]));
    case "adt":
      return {
        tag: "adt",
        ctor: s.ctor,
        args: s.args.map(defaultLiteralForSchema),
      };
    case "or":
      return defaultLiteralForSchema(s.left);
    case "and":
      return defaultLiteralForSchema(s.left);
    case "not":
      return V_NULL;
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
};
