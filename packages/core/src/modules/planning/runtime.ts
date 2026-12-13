/** The planner can run on the server or in a browser. Each branch has a fresh Lion database. */
import { Cause, Effect, Exit } from "effect";
import { run } from "@/evaluation/evaluate";
import type { DatabasePermissions, ExecutionMeter } from "@/evaluation/sandbox";
import { copyOf, LogicDatabase } from "@/logic/database";
import { sortCanonicalValue } from "@/logic/envelope-kernel";
import { partialViews, planningInvariants } from "@/logic/planning-view";
import { saveDatabase } from "@/logic/snapshot-write";
import { isPlainObject } from "@/logic/terms";
import { sha256Utf8 } from "@/modules/lib/encoding";

export const requireCondition: (ok: unknown, message: string) => asserts ok = (
  ok,
  message
) => {
  if (!ok) {
    throw new Error(message);
  }
};
export const strict = (x: unknown, keys: readonly string[]) =>
  requireCondition(
    isPlainObject(x) && Object.keys(x).every((k) => keys.includes(k)),
    "Invalid planner field"
  );
export const equal = (a: unknown, b: unknown): boolean => {
  if (a === b) {
    return true;
  }
  if (Array.isArray(a)) {
    return (
      Array.isArray(b) &&
      a.length === b.length &&
      Object.keys(a).length === a.length &&
      a.every((v, i) => equal(v, b[i]))
    );
  }
  return (
    isPlainObject(a) &&
    isPlainObject(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((k) => Object.hasOwn(b, k) && equal(a[k], b[k]))
  );
};
export const plainCopy = <T>(input: T): T => {
  const copy = JSON.parse(JSON.stringify(input)) as T;
  requireCondition(equal(copy, input), "Expected plain JSON data");
  return copy;
};
export const digest = (data: unknown) =>
  sha256Utf8(JSON.stringify(sortCanonicalValue(data)));
const sync = <T, E>(effect: Effect.Effect<T, E>) => {
  const result = Effect.runSyncExit(effect);
  if (Exit.isSuccess(result)) {
    return result.value;
  }
  throw Cause.squash(result.cause);
};
export type Scope = Readonly<Record<string, unknown>>;
export const snapshotOf = (
  database: LogicDatabase,
  stdlib: Scope,
  relations?: readonly string[]
) => {
  requireCondition(
    !(database.externalView || partialViews.has(database)),
    "Planning requires a fully materialized database"
  );
  const required = planningInvariants(database);
  const view =
    required === database.invariants && !relations
      ? database
      : copyOf(database, [], "clone");
  if (view !== database) {
    view.invariants = [...required];
  }
  if (relations !== undefined) {
    requireCondition(
      Array.isArray(relations) &&
        relations.length > 0 &&
        new Set(relations).size === relations.length &&
        relations.every((name) => database.relations.has(name)),
      "Invalid relation scope"
    );
    // Plan over this explicitly declared subdatabase. Preserve every invariant.
    // Outside dependencies are errors when reloading the program.
    const scope = new Set(relations);
    view.rules = view.rules.filter((r) => scope.has(r.head.relation.name));
    for (const name of view.relations.keys()) {
      if (!scope.has(name)) {
        view.relations.delete(name);
        view.facts.delete(name);
      }
    }
  }
  const options = {
    preserveHistory: true,
    isBound: (name: string) => Object.hasOwn(stdlib, name),
  };
  const snapshot = sync(saveDatabase(view, options));
  return snapshot;
};
export const runtimeFor = (getScope: () => Scope, meter?: ExecutionMeter) => {
  const limits = meter?.limits;
  const evaluate = (
    program: unknown,
    extra?: Scope,
    database?: LogicDatabase,
    permissions?: DatabasePermissions
  ) => {
    const error = meter?.tick(1, true);
    if (error) {
      throw error;
    }
    const env = getScope();
    return sync(
      run(program, extra ? { ...env, ...extra } : env, {
        ...(database ? { database } : {}),
        ...(permissions ? { permissions } : {}),
        limits: {
          ...limits,
          maxSteps: Math.min(limits?.maxSteps ?? 250_000, 250_000),
          maxFacts: Math.min(limits?.maxFacts ?? 50_000, 50_000),
          maxSlots: Math.min(limits?.maxSlots ?? 250_000, 250_000),
        },
        ...(meter
          ? {
              onMetrics: (report: { steps: number }) => {
                const e = meter.tick(report.steps, true);
                if (e) {
                  throw e;
                }
              },
            }
          : {}),
      })
    );
  };
  const session = () => {
    const database = new LogicDatabase();
    return {
      database,
      evalSync: (program: unknown, permissions?: DatabasePermissions) =>
        evaluate(program, undefined, database, permissions),
      snapshot: () => snapshotOf(database, getScope()),
    };
  };
  const charge = (steps: number) => {
    const error = meter?.tick(steps, true);
    if (error) {
      throw error;
    }
  };
  return { evaluate, session, charge };
};
export type Runtime = ReturnType<typeof runtimeFor>;
export type Session = ReturnType<Runtime["session"]>;
