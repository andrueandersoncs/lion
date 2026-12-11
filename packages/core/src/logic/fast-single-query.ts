/**
 * Zero-overhead fast path for single-atom plain relation queries and distinct query-row sinks, preserving exact Lion variable/identifier/groundness semantics.
 */

import { Effect } from "effect";
import { logicError, producedNonData } from "@/errors/evaluation";
import type { LogicDatabase } from "@/logic/database";
import { fastRowKey, fastScalarKey } from "@/logic/fast-aggregates";
import { readable, type Sink, type TupleSet, type Vars } from "@/logic/model";
import { isGroundValue, isNamespacedName, sameValue } from "@/logic/terms";

const LOGIC_VAR_PATTERN = /^\?(?:_|[A-Za-z][\w-]*)$/;

interface ParsedAtomArgs {
  readonly constPos: readonly number[];
  readonly constVals: readonly unknown[];
  readonly needsDedup: boolean;
  readonly outputCols: readonly (readonly [number, string])[];
  readonly selfChecks: readonly (readonly [number, number])[];
}

const isBoundName = (
  arg: string,
  database: LogicDatabase,
  stdlibBindings: Readonly<Record<string, unknown>>
): boolean =>
  arg in stdlibBindings ||
  database.relations.has(arg) ||
  database.schemas.has(arg) ||
  database.definitions.has(arg);

const isPlainLiteralArg = (
  arg: unknown,
  database: LogicDatabase,
  stdlibBindings: Readonly<Record<string, unknown>>
): boolean => {
  if (typeof arg === "number" || typeof arg === "boolean" || arg === null) {
    return typeof arg !== "number" || Number.isFinite(arg);
  }
  if (typeof arg === "string") {
    return !(
      arg.startsWith("?") ||
      isNamespacedName(arg) ||
      isBoundName(arg, database, stdlibBindings)
    );
  }
  return false;
};

const parseSingleAtomArgs = (
  args: readonly unknown[],
  database: LogicDatabase,
  stdlibBindings: Readonly<Record<string, unknown>>
): ParsedAtomArgs | undefined => {
  const constPos: number[] = [];
  const constVals: unknown[] = [];
  const outputCols: [number, string][] = [];
  const selfChecks: [number, number][] = [];
  const firstColByVar = new Map<string, number>();
  let needsDedup = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (typeof arg === "string" && arg.startsWith("?")) {
      if (
        !LOGIC_VAR_PATTERN.test(arg) ||
        isBoundName(arg, database, stdlibBindings)
      ) {
        return undefined;
      }
      const name = arg.slice(1);
      if (name.startsWith("_")) {
        needsDedup = true;
        continue;
      }
      const prev = firstColByVar.get(name);
      if (prev === undefined) {
        firstColByVar.set(name, i);
        outputCols.push([i, name]);
      } else {
        selfChecks.push([prev, i]);
      }
      continue;
    }
    if (!isPlainLiteralArg(arg, database, stdlibBindings)) {
      return undefined;
    }
    constPos.push(i);
    constVals.push(arg);
  }
  return { constPos, constVals, needsDedup, outputCols, selfChecks };
};

const tupleMatchesSelfChecks = (
  tuple: readonly unknown[],
  checks: readonly (readonly [number, number])[]
): boolean => {
  for (const [a, b] of checks) {
    if (!sameValue(tuple[a], tuple[b])) {
      return false;
    }
  }
  return true;
};

const resolveFastRows = (
  database: LogicDatabase,
  relName: string
): { readonly ok: boolean; readonly rows: TupleSet | undefined } => {
  const model = database.model;
  if (
    database.externalView !== undefined ||
    model?.view !== undefined ||
    model?.negatedView !== undefined
  ) {
    return { ok: false, rows: undefined };
  }
  if (model !== undefined) {
    if (model.strata.has(relName)) {
      if (!readable(model, relName) || model.possible.has(relName)) {
        return { ok: false, rows: undefined };
      }
      model.read.add(relName);
      return { ok: true, rows: model.relations.get(relName) };
    }
    return { ok: true, rows: database.facts.get(relName) };
  }
  return database.rules.length > 0
    ? { ok: false, rows: undefined }
    : { ok: true, rows: database.facts.get(relName) };
};

const scanSingleAtomRows = (
  rows: TupleSet,
  parsed: ParsedAtomArgs
): readonly Record<string, unknown>[] | undefined => {
  const { constPos, constVals, needsDedup, outputCols, selfChecks } = parsed;
  const sortedNames = needsDedup
    ? outputCols.map(([, name]) => name).sort()
    : undefined;
  const seen = needsDedup ? new Set<string>() : undefined;
  const out: Record<string, unknown>[] = [];
  for (const tuple of rows.lookup(constPos, constVals)) {
    if (selfChecks.length > 0 && !tupleMatchesSelfChecks(tuple, selfChecks)) {
      continue;
    }
    const row: Record<string, unknown> = {};
    for (const [col, name] of outputCols) {
      const val = tuple[col];
      if (!isGroundValue(val)) {
        return undefined;
      }
      row[name] = val;
    }
    if (seen !== undefined && sortedNames !== undefined) {
      const key = fastRowKey(sortedNames, row);
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
    }
    out.push(row);
  }
  return out;
};

/** Executes a single-atom plain relation query (`["rel", ...args]`) synchronously against an already-readable `TupleSet`. Returns `undefined` whenever full evaluation is needed. */
export const runFastSingleAtomQuery = (
  database: LogicDatabase,
  goal: unknown,
  stdlibBindings: Readonly<Record<string, unknown>>
): readonly Record<string, unknown>[] | undefined => {
  if (
    database.activeBudget !== undefined ||
    !Array.isArray(goal) ||
    goal.length === 0 ||
    typeof goal[0] !== "string"
  ) {
    return undefined;
  }
  const relName = goal[0];
  if (relName in stdlibBindings || database.definitions.has(relName)) {
    return undefined;
  }
  const relation = database.relations.get(relName);
  if (
    relation === undefined ||
    relation.computed !== undefined ||
    goal.length - 1 !== relation.columns.length
  ) {
    return undefined;
  }
  const parsed = parseSingleAtomArgs(goal.slice(1), database, stdlibBindings);
  if (parsed === undefined) {
    return undefined;
  }
  const resolved = resolveFastRows(database, relName);
  if (!resolved.ok) {
    return undefined;
  }
  return resolved.rows === undefined
    ? []
    : scanSingleAtomRows(resolved.rows, parsed);
};

export const projectRow = (
  outputs: readonly string[],
  vars: Vars
): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  for (const name of outputs) {
    if (vars.has(name)) {
      row[name] = vars.get(name);
    }
  }
  return row;
};

/** Creates a `[rowsMap, sink]` pair projecting and deduplicating ground query rows in one pass with pre-encoded key names. */
export const createDistinctQueryRowSink = (
  outputs: readonly string[]
): readonly [Map<string, Record<string, unknown>>, Sink] => {
  const sortedOutputs = [...outputs].sort();
  const encodedKeys = sortedOutputs.map((name) => fastScalarKey(name));
  const outCount = outputs.length;
  const rows = new Map<string, Record<string, unknown>>();
  const sink: Sink = (answers) => {
    for (const vars of answers) {
      const row: Record<string, unknown> = {};
      let ground = true;
      for (let i = 0; i < outCount; i += 1) {
        const name = outputs[i] as string;
        if (vars.has(name)) {
          const val = vars.get(name);
          row[name] = val;
          if (!isGroundValue(val)) {
            ground = false;
          }
        }
      }
      if (!ground) {
        return logicError(producedNonData("The query", row));
      }
      let key = "";
      for (let i = 0; i < outCount; i += 1) {
        const name = sortedOutputs[i] as string;
        if (Object.hasOwn(row, name)) {
          key += `${encodedKeys[i] as string}\u0000${fastScalarKey(row[name])}\u0000`;
        }
      }
      if (!rows.has(key)) {
        rows.set(key, row);
      }
    }
    return Effect.void;
  };
  return [rows, sink] as const;
};
