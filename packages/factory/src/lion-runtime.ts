/**
 * Unified 5-in-1 Lion runtime adapter for `@lionlang/factory` built directly on
 * `@lionlang/core`, `@lionlang/store`, and `@lionlang/ui`.
 */

import {
  canonicalSortedJson,
  createFuel,
  DatalogEngine,
  type Env,
  err,
  expectData,
  formatLionProgram,
  type JsonExpr,
  KernelState,
  keyCmp,
  makeHostFn,
  ok,
  runEval,
  type Val,
  valFromJson,
} from "@lionlang/core";
import { runtimeValToJson } from "./lion-bindings.ts";
import { ruleExprDeps } from "./lion-cone.ts";
import { buildFactoryEnv, FactoryDatabase } from "./lion-db.ts";
import { EMPTY_BINDINGS, evalFastPureExpr, FAST_MISS } from "./lion-hof.ts";
import { whyExplanationToUiTree } from "./lion-why.ts";

export {
  checkFairLiveness,
  checkRefinement,
  checkSafety,
  createKernel,
  DatalogEngine,
  extractHoles,
  findDistinguishingProbe,
  formatLionProgram,
  type JsonExpr,
  loadDatabase,
  makeHostFn,
  type RuntimeVal,
  saveDatabase,
  sha256Hex,
  snapshotDatabase,
  type Val,
  valFromJson,
  valToJson,
  verifyProof,
  type WhyExplanation,
} from "@lionlang/core";
export {
  DistributedStore,
  FsObjectStore,
  MemoryObjectStore,
  type ObjectStore,
  openDistributedStore,
} from "@lionlang/store";
export { makeUiBindings, makeUiKernelBindings } from "@lionlang/ui";
export {
  createProofEnvelope,
  generateSigningKeyPair,
  type ProofEnvelope,
  type ProofEnvelopeVerification,
  type SigningKeyPair,
  verifyProofEnvelope,
} from "@lionlang/ui/verify";
export {
  FACTORY_HOST_BINDINGS,
  liftHostBindings,
  quoteArgExpr,
  quoteFactExpr,
  quoteFactTuple,
} from "./lion-bindings.ts";
export { buildFactoryEnv, FactoryDatabase } from "./lion-db.ts";
export {
  extractWhyBaseFacts,
  isWhyTreeDerived,
  whyExplanationToUiTree,
} from "./lion-why.ts";

export interface ExecutionLimits {
  readonly fuelBudget?: number;
  readonly maxDurationMs?: number;
  readonly maxFacts?: number;
  readonly maxSlots?: number;
  readonly maxSteps?: number;
  readonly signal?: AbortSignal;
}

export interface EvalOptions {
  readonly checkInvariants?: boolean;
  readonly database?: FactoryDatabase;
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly limits?: ExecutionLimits;
  readonly permissions?: { readonly readOnly?: boolean };
}

export interface QueryOptions {
  readonly limits?: ExecutionLimits;
  readonly order?: string;
}

const DEFAULT_FUEL = 20_000_000;

const fuelFromLimits = (limits?: ExecutionLimits): number =>
  limits?.fuelBudget ?? limits?.maxSteps ?? DEFAULT_FUEL;

const checkAborted = (limits?: ExecutionLimits): void => {
  if (limits?.signal?.aborted) {
    throw new Error("Operation aborted by signal");
  }
};

const collectExprRels = (
  expr: JsonExpr,
  knownRels: ReadonlySet<string>,
  out: Set<string>,
  needsProvenance: { value: boolean }
): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    if (expr !== null && typeof expr === "object" && !Array.isArray(expr)) {
      for (const v of Object.values(expr)) {
        collectExprRels(v, knownRels, out, needsProvenance);
      }
    }
    return;
  }
  const head = expr[0];
  if (head === "quote") {
    return;
  }
  if (head === "why") {
    needsProvenance.value = true;
  }
  if (typeof head === "string" && knownRels.has(head)) {
    out.add(head);
  }
  if (
    head === "prove" &&
    expr[1] &&
    typeof expr[1] === "object" &&
    !Array.isArray(expr[1])
  ) {
    const specObj = expr[1] as Record<string, JsonExpr>;
    const kindExpr = specObj.kind;
    if (
      Array.isArray(kindExpr) &&
      kindExpr[0] === "quote" &&
      kindExpr[1] === "datalog"
    ) {
      needsProvenance.value = true;
    }
    const relExpr = specObj.rel;
    if (
      Array.isArray(relExpr) &&
      relExpr[0] === "quote" &&
      typeof relExpr[1] === "string"
    ) {
      out.add(relExpr[1]);
    }
  }
  for (let i = typeof head === "string" ? 1 : 0; i < expr.length; i += 1) {
    collectExprRels(expr[i] as JsonExpr, knownRels, out, needsProvenance);
  }
};

const stripQuestionKeys = (
  row: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    out[k.startsWith("?") ? k.slice(1) : k] = v;
  }
  return out;
};

const cmpSortVal = (a: unknown, b: unknown): number => {
  if (typeof a === "number" && typeof b === "number") {
    return a - b;
  }
  return keyCmp(String(a ?? ""), String(b ?? ""));
};

const isDbStatement = (form: JsonExpr): boolean =>
  Array.isArray(form) &&
  (form[0] === "rel" ||
    form[0] === "fact" ||
    form[0] === "retract" ||
    form[0] === "rule");

const evalDataExpr = (expr: JsonExpr, env: Env, fuelBudget: number): Val => {
  const fast = evalFastPureExpr(expr, EMPTY_BINDINGS);
  if (fast !== FAST_MISS && fast !== undefined) {
    return fast;
  }
  const state = new KernelState({ fuel: createFuel(fuelBudget) });
  const res = runEval(expr, env, state);
  if (res.tag !== "ok") {
    throw new Error(
      res.tag === "err" ? res.error : `Evaluation halted (${res.tag})`
    );
  }
  const d = expectData(res.value, "fact-arg");
  if (d.tag !== "ok") {
    throw new Error(d.tag === "err" ? d.error : `Non-data value (${d.tag})`);
  }
  return d.value;
};

const applyDbStatement = (
  db: FactoryDatabase,
  stmt: readonly JsonExpr[],
  env: Env,
  fuelBudget: number,
  touched: Set<string>
): void => {
  const op = stmt[0];
  if (op === "rel") {
    const name = stmt[1];
    if (typeof name !== "string") {
      throw new Error('rel: expected ["rel", name, schemas]');
    }
    const temp = new KernelState({ fuel: createFuel(fuelBudget) });
    const res = runEval(stmt as JsonExpr, env, temp);
    if (res.tag !== "ok") {
      throw new Error(
        res.tag === "err" ? res.error : `rel failed (${res.tag})`
      );
    }
    db.declareRelation(name, temp.db.schemas.get(name) ?? []);
    return;
  }
  if (op === "fact" || op === "retract") {
    const rel = stmt[1];
    if (typeof rel !== "string") {
      throw new Error(`${op}: expected string relation name`);
    }
    const args = stmt.slice(2).map((arg) => evalDataExpr(arg, env, fuelBudget));
    if (op === "fact") {
      db.assertFact(rel, args);
    } else {
      db.retractFact(rel, args);
    }
    touched.add(rel);
    return;
  }
  if (op === "rule") {
    db.addRuleExpr(stmt as JsonExpr, env);
    const deps = ruleExprDeps(stmt as JsonExpr);
    if (deps !== undefined) {
      touched.add(deps.headRel);
    }
  }
};

/** Evaluates a canonical 5-in-1 Lion JSON expression synchronously against an optional `FactoryDatabase`. */
export const evalLionSync = (
  expr: unknown,
  options: EvalOptions = {}
): unknown => {
  checkAborted(options.limits);
  const fuelBudget = fuelFromLimits(options.limits);
  const env = buildFactoryEnv(options.environment);
  const db = options.database ?? new FactoryDatabase();
  const checkInv = options.checkInvariants !== false;
  const program = expr as JsonExpr;

  let dbStmts: readonly JsonExpr[] = [];
  let tailExpr: JsonExpr | undefined;
  if (Array.isArray(program) && program[0] === "begin") {
    const body = program.slice(1) as JsonExpr[];
    if (body.every(isDbStatement)) {
      dbStmts = body;
    } else {
      let splitIdx = 0;
      while (
        splitIdx < body.length &&
        isDbStatement(body[splitIdx] as JsonExpr)
      ) {
        splitIdx += 1;
      }
      dbStmts = body.slice(0, splitIdx);
      const rest = body.slice(splitIdx);
      tailExpr = rest.length === 1 ? rest[0] : (["begin", ...rest] as JsonExpr);
    }
  } else if (isDbStatement(program)) {
    dbStmts = [program];
  } else {
    tailExpr = program;
  }

  if (dbStmts.length > 0) {
    if (options.permissions?.readOnly) {
      throw new Error("Cannot mutate database in read-only mode");
    }
    const backup = db.invRules.size > 0 && checkInv ? db.clone() : undefined;
    const touched = new Set<string>();
    try {
      for (const stmt of dbStmts) {
        checkAborted(options.limits);
        applyDbStatement(
          db,
          stmt as readonly JsonExpr[],
          env,
          fuelBudget,
          touched
        );
      }
      if (checkInv && db.invRules.size > 0 && touched.size > 0) {
        const allTouched =
          touched.has("__inv_violation") ||
          dbStmts.some((s) => Array.isArray(s) && s[0] === "rule")
            ? undefined
            : touched;
        db.checkInvariants(allTouched);
      }
    } catch (e) {
      if (backup !== undefined) {
        Object.assign(db, backup);
      }
      throw e;
    }
  }

  if (tailExpr === undefined) {
    return true;
  }

  const knownRels = new Set<string>(db.relations.keys());
  for (const r of db.derives.values()) {
    knownRels.add(r.head[0]);
  }
  const refRels = new Set<string>();
  const needsProv = { value: false };
  collectExprRels(tailExpr, knownRels, refRels, needsProv);

  const evalDb =
    refRels.size > 0
      ? db.materializeCone(refRels, undefined, needsProv.value).engine
      : new DatalogEngine();

  env.set(
    "db/assume",
    makeHostFn("db/assume", (args) => {
      const editsVal = args[0];
      const bodyVal = args[1];
      if (editsVal === undefined || bodyVal === undefined) {
        return err("db/assume: expected (edits, bodyExpr)");
      }
      const editsJson = runtimeValToJson(editsVal);
      const bodyJson = runtimeValToJson(bodyVal);
      if (!Array.isArray(editsJson)) {
        return err("db/assume: edits must be an array");
      }
      try {
        const res = assumeOnDb(
          db,
          editsJson as JsonExpr[],
          bodyJson as JsonExpr,
          {
            ...(options.environment
              ? { environment: options.environment }
              : {}),
            ...(options.limits ? { limits: options.limits } : {}),
          }
        );
        return ok(valFromJson(res ?? null));
      } catch (e) {
        return err(e instanceof Error ? e.message : String(e));
      }
    })
  );
  const state = new KernelState({ db: evalDb, fuel: createFuel(fuelBudget) });
  const outcome = runEval(tailExpr, env, state);
  if (outcome.tag !== "ok") {
    throw new Error(
      outcome.tag === "err"
        ? outcome.error
        : `Lion evaluation halted (${outcome.tag})`
    );
  }
  return runtimeValToJson(outcome.value);
};

/** Async convenience wrapper around `evalLionSync`. */
export const evalLion = (
  expr: unknown,
  options: EvalOptions = {}
): Promise<unknown> =>
  Promise.resolve().then(() => evalLionSync(expr, options));

/** Loads a canonical 5-in-1 Lion database program into a fresh `FactoryDatabase`. */
export const loadFactoryDb = (
  program: unknown,
  options: Omit<EvalOptions, "database"> = {}
): FactoryDatabase => {
  const db = new FactoryDatabase();
  evalLionSync(program, { ...options, database: db });
  return db;
};

/** Queries a `FactoryDatabase` with a single goal or `["and", ...goals]` and returns plain JS binding rows. */
export const queryDb = (
  db: FactoryDatabase,
  goal: unknown,
  options: QueryOptions = {}
): readonly Record<string, unknown>[] => {
  const goals =
    Array.isArray(goal) && goal[0] === "and"
      ? (goal.slice(1) as JsonExpr[])
      : [goal as JsonExpr];
  const raw = evalLionSync(["query", ...goals], {
    database: db,
    ...(options.limits ? { limits: options.limits } : {}),
  });
  const rows = Array.isArray(raw)
    ? (raw as Record<string, unknown>[]).map(stripQuestionKeys)
    : [];
  if (options.order !== undefined) {
    const col = options.order;
    rows.sort((a, b) => cmpSortVal(a[col], b[col]));
  } else if (rows.length > 1) {
    rows.sort((a, b) => keyCmp(canonicalSortedJson(a), canonicalSortedJson(b)));
  }
  return rows;
};

/** Explains a ground goal `[rel, ...args]` against a `FactoryDatabase` with full derivation provenance. */
export const whyDb = (
  db: FactoryDatabase,
  goal: unknown,
  options: { readonly limits?: ExecutionLimits } = {}
): Readonly<Record<string, unknown>> => {
  checkAborted(options.limits);
  if (!Array.isArray(goal) || typeof goal[0] !== "string") {
    throw new Error("whyDb: expected [rel, ...args]");
  }
  const rel = goal[0];
  const env = buildFactoryEnv();
  const fuel = fuelFromLimits(options.limits);
  const args = (goal.slice(1) as JsonExpr[]).map((a) =>
    evalDataExpr(a, env, fuel)
  );
  const { engine, snap } = db.materializeCone(new Set([rel]), env, true);
  return whyExplanationToUiTree(engine.why(rel, args, snap));
};

/** Evaluates a counterfactual expression after applying temporary `fact`/`retract` edits on a cloned database. */
export const assumeOnDb = (
  db: FactoryDatabase,
  edits: readonly JsonExpr[],
  body: JsonExpr,
  options: Omit<EvalOptions, "database"> = {}
): unknown => {
  const clone = db.clone();
  return evalLionSync(["begin", ...edits, body], {
    ...options,
    checkInvariants: false,
    database: clone,
  });
};

export const snapshotDb = (db: FactoryDatabase): JsonExpr => db.snapshot();
export const formatDbSnapshot = (db: FactoryDatabase): string =>
  formatLionProgram(db.snapshot());
export const copyDb = (db: FactoryDatabase): FactoryDatabase => db.clone();

export const createFactorySession = (opts?: {
  readonly environment?: Readonly<Record<string, unknown>>;
  readonly limits?: ExecutionLimits;
}) => {
  const database = new FactoryDatabase();
  return {
    database,
    evalSync: (expr: unknown, callOpts?: Omit<EvalOptions, "database">) =>
      evalLionSync(expr, { ...opts, ...callOpts, database }),
    snapshot: () => database.snapshot(),
  };
};
