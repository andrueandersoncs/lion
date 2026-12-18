/**
 * Shared types, pure kernel evaluation helpers, capability attenuation,
 * watch-delta diffing, CALM analysis, and monotonic delta merge helpers for
 * `LionRuntimeSession`.
 */

import {
  atomKey,
  attenuate,
  type CapInterface,
  createFuel,
  type DatalogEngine,
  decodeWire,
  encodeWire,
  type FuelMeter,
  HOST_INTERFACE,
  isDataVal,
  type JsonExpr,
  keyCmp,
  type Outcome,
  type ProgramSchemaMode,
  parseSchemaVal,
  type RuntimeVal,
  type Schema,
  schemaToJson,
  sha256Hex,
  snapshotDatabase,
  type Val,
  valKey,
  zWeight,
} from "@lionlang/core";
import { ApiError } from "./http-utils.ts";

export const DEFAULT_FUEL_BUDGET = 100_000;

/** Capability interface strictly permitting pure evaluation, DB reads, proofs, and clock (blocking writes). */
export const READ_ONLY_CAPS: CapInterface = attenuate(
  HOST_INTERFACE,
  new Set(["pure", "read-db", "prove", "clock"]),
  "server-read-only"
);

export interface EvalReadOnlyOptions {
  readonly incomplete?: boolean;
}

export interface SessionCommitOptions {
  readonly branch?: string;
  readonly expectedParent?: string | null;
  readonly expectedRevision?: number;
  readonly idempotencyKey?: string;
  readonly message?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

export interface SessionCommitReceipt {
  readonly commitId: string;
  readonly found: true;
  readonly idempotencyKey: string;
  readonly merkleRoot: string;
  readonly programHash: string;
  readonly revision: number;
  readonly value: unknown;
}

export interface SessionBranchArgs {
  readonly action: "delete" | "fork" | "list" | "merge";
  readonly conflictStrategy?: "fail" | "ours" | "theirs";
  readonly from?: string;
  readonly keepBranch?: boolean;
  readonly name?: string;
  readonly target?: string;
}

export interface SessionProgramSchemaOptions {
  readonly mode?: ProgramSchemaMode;
}

export interface SessionCheckpointRecord {
  readonly branch: string;
  readonly commitId: string | null;
  readonly revision: number;
  readonly timestampMs: number;
}

export interface WatchDelta {
  readonly added: readonly unknown[];
  readonly answers: readonly unknown[];
  readonly removed: readonly unknown[];
  readonly revision: number;
}

export interface WatchSubscription {
  readonly onDelta: (delta: WatchDelta) => void;
  prevAnswers: Map<string, Val>;
  readonly queryExpr: JsonExpr;
}

export interface BranchRuntimeState {
  db: DatalogEngine;
  headCommitId: string | null;
  readonly name: string;
  readonly receipts: Map<string, SessionCommitReceipt>;
  revision: number;
  readonly watchers: Set<WatchSubscription>;
}

export interface MonotonicDeltaFact {
  readonly args: readonly unknown[];
  readonly rel: string;
}

export interface MonotonicDeltaRelation {
  readonly name: string;
  readonly schemas: readonly unknown[];
}

export interface MonotonicDeltaPayload {
  readonly calmMonotone: boolean;
  readonly facts: readonly MonotonicDeltaFact[];
  readonly kind: "lion-monotonic-delta";
  readonly merkleRoot: string;
  readonly relations: readonly MonotonicDeltaRelation[];
  readonly version: 2;
}

export interface CalmReport {
  readonly calmMonotone: boolean;
  readonly coordinationFree: boolean;
  readonly monotoneRules: readonly string[];
  readonly nonMonotoneRules: readonly string[];
  readonly relations: readonly string[];
  readonly revision: number;
}

export const forbiddenWriteError = (action: string): ApiError =>
  new ApiError({
    code: "forbidden",
    details: { action },
    message: `Action "${action}" is not allowed on a read-only or replica Lion session.`,
    tag: "PermissionError",
  });

export const unknownBranchError = (branch: string): ApiError =>
  new ApiError({
    code: "not_found",
    details: { branch },
    message: `Unknown branch "${branch}".`,
    tag: "NotFoundError",
  });

/** Maps a non-`ok` kernel `Outcome` to its semantic `ApiError` (403/429/400). */
export const outcomeToApiError = (
  outcome: Exclude<Outcome<unknown, string>, { readonly tag: "ok" }>
): ApiError => {
  switch (outcome.tag) {
    case "blocked":
      return new ApiError({
        code: "forbidden",
        details: { capability: outcome.capability },
        message: `Capability "${outcome.capability}" is not allowed in this session.`,
        tag: "PermissionError",
      });
    case "outOfFuel":
      return new ApiError({
        code: "rate_limited",
        message: "Evaluation fuel budget exhausted.",
        tag: "ResourceLimitError",
      });
    case "wait":
      return new ApiError({
        code: "bad_request",
        message: `Evaluation deferred (${outcome.reason}).`,
        tag: "EvalError",
      });
    case "err":
      if (FACT_LIMIT_ERR_RE.test(outcome.error)) {
        return new ApiError({
          code: "rate_limited",
          message: outcome.error,
          tag: "ResourceLimitError",
        });
      }
      return new ApiError({
        code: "bad_request",
        message: outcome.error,
        tag: "EvalError",
      });
    default: {
      const _exhaustive: never = outcome;
      return new ApiError({
        code: "bad_request",
        message: String(_exhaustive),
      });
    }
  }
};

/** Converts an evaluated watch query `RuntimeVal` into a `valKey`-indexed map of canonical answers. */
export const extractWatchAnswerMap = (value: RuntimeVal): Map<string, Val> => {
  const out = new Map<string, Val>();
  if (!isDataVal(value)) {
    return out;
  }
  const items = value.tag === "arr" ? value.items : [value];
  for (const item of items) {
    out.set(valKey(item), item);
  }
  return out;
};

/** Computes exact set differences between two `valKey`-indexed watch answer snapshots. */
export const computeWatchDelta = (
  prev: ReadonlyMap<string, Val>,
  next: ReadonlyMap<string, Val>,
  revision: number
): WatchDelta | undefined => {
  const added: unknown[] = [];
  const removed: unknown[] = [];
  for (const [k, v] of next) {
    if (!prev.has(k)) {
      added.push(encodeWire(v));
    }
  }
  for (const [k, v] of prev) {
    if (!next.has(k)) {
      removed.push(encodeWire(v));
    }
  }
  if (added.length === 0 && removed.length === 0) {
    return undefined;
  }
  const answers = [...next.entries()]
    .sort(([a], [b]) => keyCmp(a, b))
    .map(([, v]) => encodeWire(v));
  return { added, answers, removed, revision };
};

/** Classifies CALM monotonicity and rule stratification for `db`. */
export const buildCalmReport = (
  db: DatalogEngine,
  revision: number
): CalmReport => {
  const monotoneRules: string[] = [];
  const nonMonotoneRules: string[] = [];
  for (const r of db.rules) {
    if (r.body.some((g) => g.tag === "neg")) {
      nonMonotoneRules.push(r.id);
    } else {
      monotoneRules.push(r.id);
    }
  }
  const calmMonotone = db.isCalmMonotone();
  return {
    calmMonotone,
    coordinationFree: calmMonotone,
    monotoneRules: monotoneRules.sort(keyCmp),
    nonMonotoneRules: nonMonotoneRules.sort(keyCmp),
    relations: [...db.schemas.keys()].sort(keyCmp),
    revision,
  };
};

/** Extracts a portable CALM monotonic delta payload (schemas + active base facts) from `db`. */
export const extractMonotonicDeltaFromDb = (
  db: DatalogEngine,
  relationFilter?: readonly string[]
): MonotonicDeltaPayload => {
  const allowed =
    relationFilter === undefined || relationFilter.length === 0
      ? undefined
      : new Set(relationFilter);
  const snapInfo = snapshotDatabase(db);
  const wfs = db.evaluateWFS();
  const relations: MonotonicDeltaRelation[] = [];
  for (const [name, cols] of [...db.schemas.entries()].sort(([a], [b]) =>
    keyCmp(a, b)
  )) {
    if (allowed !== undefined && !allowed.has(name)) {
      continue;
    }
    relations.push({ name, schemas: cols.map(schemaToJson) });
  }
  const facts: MonotonicDeltaFact[] = [];
  const baseKeys = [...db.baseFacts.entries()]
    .filter(([, w]) => w > 0n)
    .map(([k]) => k)
    .sort(keyCmp);
  for (const k of baseKeys) {
    const atom = wfs.atomsByKey.get(k);
    if (atom === undefined) {
      continue;
    }
    if (allowed !== undefined && !allowed.has(atom.rel)) {
      continue;
    }
    facts.push({ args: atom.args.map(encodeWire), rel: atom.rel });
  }
  return {
    calmMonotone: snapInfo.calmMonotone,
    facts,
    kind: "lion-monotonic-delta",
    merkleRoot: snapInfo.merkleRoot,
    relations,
    version: 2,
  };
};

/**
 * Merges a monotonic delta payload into a cloned `DatalogEngine` using idempotent
 * set-union semantics (skipping facts already present with positive weight so
 * Prolly Merkle roots converge identically across arbitrary gossip orders).
 */
export const applyMonotonicDeltaToDb = (
  staged: DatalogEngine,
  delta: MonotonicDeltaPayload
): { readonly addedFacts: number; readonly addedRelations: number } => {
  let addedRelations = 0;
  for (const rel of delta.relations ?? []) {
    if (staged.schemas.has(rel.name)) {
      continue;
    }
    const cols: Schema[] = [];
    for (const rawCol of rel.schemas) {
      const parsed = parseSchemaVal(decodeWire(rawCol));
      if (parsed.tag !== "ok") {
        throw outcomeToApiError(parsed);
      }
      cols.push(parsed.value);
    }
    staged.declareRelation(rel.name, cols);
    addedRelations += 1;
  }

  let addedFacts = 0;
  for (const fact of delta.facts ?? []) {
    const decodedArgs = fact.args.map(decodeWire);
    const key = atomKey(fact.rel, decodedArgs);
    if (zWeight(staged.baseFacts, key) > 0n) {
      continue;
    }
    const res = staged.assertFact(fact.rel, decodedArgs);
    if (res.tag !== "ok") {
      throw outcomeToApiError(res);
    }
    addedFacts += 1;
  }
  return { addedFacts, addedRelations };
};

export const receiptObjectKey = (
  prefix: string,
  branch: string,
  idempotencyKey: string
): string =>
  `${prefix}receipts/${encodeURIComponent(branch)}/${sha256Hex(idempotencyKey)}.json`;

export const checkpointObjectKey = (prefix: string, branch: string): string =>
  `${prefix}checkpoints/${encodeURIComponent(branch)}.json`;

export const createSessionFuel = (
  fuelBudget: number,
  maxDurationMs: number | undefined
): { readonly didExceedDuration: () => boolean; readonly fuel: FuelMeter } => {
  if (maxDurationMs === undefined) {
    return { didExceedDuration: () => false, fuel: createFuel(fuelBudget) };
  }
  let rem = fuelBudget;
  const deadline = performance.now() + maxDurationMs;
  let ticks = 0;
  let timedOut = false;
  const fuel: FuelMeter = {
    get remaining(): number {
      if (timedOut) {
        return 0;
      }
      if ((ticks & 0xff) === 0 && performance.now() >= deadline) {
        timedOut = true;
        return 0;
      }
      return rem;
    },
    set remaining(value: number) {
      ticks += 1;
      rem = value;
    },
  };
  return { didExceedDuration: () => timedOut, fuel };
};

export const durationExceededError = (
  maxDurationMs: number | undefined
): ApiError =>
  new ApiError({
    code: "rate_limited",
    details: { maxDurationMs },
    message: `Evaluation exceeded cooperative duration limit of ${String(maxDurationMs)}ms.`,
    tag: "ResourceLimitError",
  });

const FACT_LIMIT_ERR_RE = /exceeds configured maxFacts limit/;
const SCOPE_DOMAIN_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export const validateScopeDomain = (
  scopeDomain: string | undefined
): string | undefined => {
  if (scopeDomain === undefined) {
    return undefined;
  }
  if (!SCOPE_DOMAIN_RE.test(scopeDomain) || scopeDomain.includes("..")) {
    throw new ApiError({
      code: "bad_request",
      details: { scopeDomain },
      message: `Invalid scopeDomain "${scopeDomain}": expected 1-128 chars matching [A-Za-z0-9][A-Za-z0-9._:/-]* without "..".`,
      tag: "ValidationError",
    });
  }
  return scopeDomain;
};

export const resolveScopedMetadata = (
  scopeDomain: string | undefined,
  meta: Readonly<Record<string, unknown>> | undefined
): Readonly<Record<string, unknown>> | undefined => {
  if (scopeDomain === undefined) {
    return meta;
  }
  if (meta?.scopeDomain !== undefined && meta.scopeDomain !== scopeDomain) {
    throw new ApiError({
      code: "forbidden",
      details: { actual: meta.scopeDomain, expected: scopeDomain },
      message: `Commit metadata scopeDomain "${String(meta.scopeDomain)}" does not match session scopeDomain "${scopeDomain}".`,
      tag: "PermissionError",
    });
  }
  return { ...(meta ?? {}), scopeDomain };
};

export const assertCommitScopeDomain = (
  scopeDomain: string | undefined,
  commit:
    | {
        readonly commitId: string;
        readonly metadata?: Readonly<Record<string, unknown>>;
      }
    | undefined
): void => {
  if (scopeDomain === undefined || commit === undefined) {
    return;
  }
  const commitScope = commit.metadata?.scopeDomain;
  if (commitScope !== undefined && commitScope !== scopeDomain) {
    throw new ApiError({
      code: "forbidden",
      details: {
        actual: commitScope,
        commitId: commit.commitId,
        expected: scopeDomain,
      },
      message: `Commit "${commit.commitId}" belongs to scopeDomain "${String(commitScope)}", not "${scopeDomain}".`,
      tag: "PermissionError",
    });
  }
};

export const mapFactBudgetError = (
  err: unknown,
  maxFacts: number | undefined
): unknown => {
  if (err instanceof ApiError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (maxFacts !== undefined && FACT_LIMIT_ERR_RE.test(msg)) {
    return new ApiError({
      code: "rate_limited",
      details: { maxFacts },
      message: msg,
      tag: "ResourceLimitError",
    });
  }
  return err;
};

export const assertWithinFactBudget = (
  db: DatalogEngine,
  maxFacts: number | undefined
): void => {
  if (maxFacts === undefined) {
    return;
  }
  let factCount = 0;
  for (const w of db.baseFacts.values()) {
    if (w > 0n) {
      factCount += 1;
    }
  }
  if (factCount > maxFacts) {
    throw new ApiError({
      code: "rate_limited",
      details: { factCount, maxFacts },
      message: `Database fact count (${factCount}) exceeds configured maxFacts limit (${maxFacts}).`,
      tag: "ResourceLimitError",
    });
  }
};
