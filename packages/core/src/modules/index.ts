/**
 * Lion standard library root registry aggregating all stdlib modules.
 */

import { installReplay } from "@/logic/proof-replay";
import { nameFunctions, readsOnlyArguments } from "@/logic/terms";
import { createPlanner } from "@/modules/planning/make-true";
import { planningModule } from "@/modules/planning/native";
import { createRealizer } from "@/modules/planning/realize";
import { runtimeFor, type Scope } from "@/modules/planning/runtime";
import { module as aggregate } from "./aggregate.ts";
import { module as array } from "./array.ts";
import { module as boolean } from "./boolean.ts";
import { module as console } from "./console.ts";
import { module as db } from "./db.ts";
import { module as func } from "./func.ts";
import { module as graph } from "./graph.ts";
import { module as number } from "./number.ts";
import { module as object } from "./object.ts";
import { module as proof } from "./proof.ts";
import { module as quantity } from "./quantity.ts";
import { module as schema } from "./schema.ts";
import { module as string } from "./string.ts";
import { module as time } from "./time.ts";
import { module as value } from "./value.ts";

export const namespaceEntries = (
  namespace: string,
  record: Record<string, unknown>
) => {
  const result: Record<string, unknown> = {};
  for (const entry of Object.entries(record)) {
    const [key, value] = entry;
    result[`${namespace}/${key}`] = value;
  }
  return result;
};

const pureStdlib = {
  ...namespaceEntries("aggregate", aggregate),
  ...namespaceEntries("array", array),
  ...namespaceEntries("boolean", boolean),
  ...namespaceEntries("console", console),
  ...namespaceEntries("func", func),
  ...namespaceEntries("graph", graph),
  ...namespaceEntries("number", number),
  ...namespaceEntries("object", object),
  ...namespaceEntries("proof", proof),
  ...namespaceEntries("quantity", quantity),
  ...namespaceEntries("schema", schema),
  ...namespaceEntries("string", string),
  ...namespaceEntries("time", time),
  ...namespaceEntries("value", value),
};

const base = { ...pureStdlib, ...namespaceEntries("db", db) };
const planScope = (): Scope => planningScope;
export const plan = planningModule(planScope);
export const stdlib = {
  ...base,
  ...namespaceEntries("plan", plan),
};

/** Standard library names excluded from `safeStdlib` because they perform host I/O or arbitrary JavaScript object/method reflection. */
export const UNSAFE_STDLIB_NAMES: ReadonlySet<string> = new Set([
  "console/log",
  "console/log-json",
  "func/bind",
  "func/callback",
  "object/call-method",
  "object/call-method-path",
  "object/get-method",
  "object/get-method-path",
  "object/new",
]);

/** Capability-safe standard library for untrusted and multi-tenant evaluation: pure JSON, logic, schema, graph, quantity, time, and proof operations only. */
export const safeStdlib: Readonly<Record<string, unknown>> = Object.freeze(
  Object.fromEntries(
    Object.entries(stdlib).filter(([name]) => !UNSAFE_STDLIB_NAMES.has(name))
  )
);

// Inner sessions cannot call planning recursively or acquire host I/O.
const planningScope: Scope = Object.freeze(
  Object.fromEntries(
    Object.entries(base).filter(([k]) => !UNSAFE_STDLIB_NAMES.has(k))
  )
);
const runtime = runtimeFor(planScope);
const replayScope = Object.freeze(
  Object.fromEntries(
    Object.entries(planningScope).filter(
      ([key]) =>
        !key.startsWith("db/") &&
        (!key.startsWith("proof/") || key === "proof/prove")
    )
  )
);
const checker = runtimeFor(() => replayScope);
installReplay((program, database) =>
  database
    ? runtime.evaluate(program, undefined, database, { readOnly: true })
    : checker.evaluate(program)
);
const planner = createPlanner(runtime);
export const { makeTrue, verifyChange, approveChange } = planner;
export const { realizeChange, verifyRealization, approveRealization } =
  createRealizer(runtime, planner);
nameFunctions(stdlib);

readsOnlyArguments(pureStdlib);
