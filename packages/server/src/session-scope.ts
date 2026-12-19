/**
 * Multi-tenant `scopeDomain` isolation, cooperative duration/fuel/fact budgets,
 * and scoped idempotency-receipt & checkpoint storage helpers for `@lionlang/server`.
 */

import {
  createFuel,
  type DatalogEngine,
  type FuelMeter,
  sha256Hex,
} from "@lionlang/core";
import type { DistributedStore } from "@lionlang/store/browser";
import { ApiError } from "./http-utils.ts";
import { readJsonObject, writeJsonObject } from "./wire.ts";

export interface ScopedCommitLike {
  readonly commitId: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface ScopedStoreLike {
  readonly gcRoots?: {
    readonly list: () => Promise<readonly { readonly commitId: string }[]>;
  };
  readonly getBranchHead: (
    branch: string
  ) => Promise<{ readonly headCommitId: string | null } | undefined>;
  readonly getCommit: (
    commitId: string
  ) => Promise<ScopedCommitLike | undefined>;
  readonly listBranches: () => Promise<
    readonly { readonly branch: string; readonly headCommitId: string | null }[]
  >;
  readonly log?: (ref: string) => Promise<readonly ScopedCommitLike[]>;
  readonly resolveRef: (ref: string) => Promise<string | undefined>;
}

export interface SessionCommitReceipt {
  readonly commitId: string;
  readonly found: true;
  readonly idempotencyKey: string;
  readonly merkleRoot: string;
  readonly programHash: string;
  readonly revision: number;
  readonly scopeDomain?: string;
  readonly value: unknown;
}

export interface SessionCheckpointRecord {
  readonly branch: string;
  readonly commitId: string | null;
  readonly revision: number;
  readonly timestampMs: number;
}

export const FACT_LIMIT_ERR_RE = /exceeds configured maxFacts limit/;
const SCOPE_DOMAIN_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;

export const receiptObjectKey = (
  prefix: string,
  branch: string,
  idempotencyKey: string,
  scopeDomain?: string
): string =>
  scopeDomain === undefined
    ? `${prefix}receipts/${encodeURIComponent(branch)}/${sha256Hex(idempotencyKey)}.json`
    : `${prefix}receipts/${encodeURIComponent(scopeDomain)}/${encodeURIComponent(branch)}/${sha256Hex(idempotencyKey)}.json`;

export const checkpointObjectKey = (
  prefix: string,
  branch: string,
  scopeDomain?: string
): string =>
  scopeDomain === undefined
    ? `${prefix}checkpoints/${encodeURIComponent(branch)}.json`
    : `${prefix}checkpoints/${encodeURIComponent(scopeDomain)}/${encodeURIComponent(branch)}.json`;

export const scopedIdempotencyKey = (
  scopeDomain: string | undefined,
  idempotencyKey: string | undefined
): string | undefined =>
  idempotencyKey === undefined || scopeDomain === undefined
    ? idempotencyKey
    : `scope:${encodeURIComponent(scopeDomain)}:${idempotencyKey}`;

export const resolveScopedPrefix = (
  prefix: string | undefined,
  scopeDomain: string | undefined
): string | undefined => {
  if (scopeDomain === undefined) {
    return prefix;
  }
  const base =
    prefix === undefined || prefix === ""
      ? ""
      : prefix.endsWith("/")
        ? prefix
        : `${prefix}/`;
  return `${base}scopes/${encodeURIComponent(scopeDomain)}/`;
};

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
  commit: ScopedCommitLike | undefined
): void => {
  if (scopeDomain === undefined || commit === undefined) {
    return;
  }
  const commitScope = commit.metadata?.scopeDomain;
  if (commitScope !== scopeDomain) {
    throw new ApiError({
      code: "forbidden",
      details: {
        actual: commitScope ?? null,
        commitId: commit.commitId,
        expected: scopeDomain,
      },
      message: `Commit "${commit.commitId}" belongs to scopeDomain "${String(commitScope ?? "<unscoped>")}", not "${scopeDomain}".`,
      tag: "PermissionError",
    });
  }
};

export const assertResolvedCommitScope = async (
  store: Pick<ScopedStoreLike, "getCommit">,
  scopeDomain: string | undefined,
  commitId: string
): Promise<void> => {
  if (scopeDomain === undefined) {
    return;
  }
  const commit = await store.getCommit(commitId);
  if (commit === undefined) {
    throw new ApiError({
      code: "forbidden",
      details: { commitId, expected: scopeDomain },
      message: `Commit "${commitId}" is unavailable for scopeDomain "${scopeDomain}".`,
      tag: "PermissionError",
    });
  }
  assertCommitScopeDomain(scopeDomain, commit);
};

export const assertStoreRefScope = async (
  store: Pick<ScopedStoreLike, "getBranchHead" | "getCommit" | "resolveRef">,
  scopeDomain: string | undefined,
  refName: string
): Promise<void> => {
  if (scopeDomain === undefined) {
    return;
  }
  const head = await store.getBranchHead(refName);
  const cid =
    head === undefined ? await store.resolveRef(refName) : head.headCommitId;
  if (cid != null) {
    await assertResolvedCommitScope(store, scopeDomain, cid);
  }
};

export const assertStoreHistoryScope = async (
  store: Pick<
    ScopedStoreLike,
    "getBranchHead" | "getCommit" | "log" | "resolveRef"
  >,
  scopeDomain: string | undefined,
  refName: string
): Promise<void> => {
  if (scopeDomain === undefined) {
    return;
  }
  await assertStoreRefScope(store, scopeDomain, refName);
  if (store.log !== undefined) {
    const cid = await store.resolveRef(refName);
    if (cid !== undefined) {
      for (const c of await store.log(cid)) {
        assertCommitScopeDomain(scopeDomain, c);
      }
    }
  }
};

export const assertStoreGcScope = async (
  store: ScopedStoreLike,
  scopeDomain: string | undefined,
  pinnedRoots?: readonly string[]
): Promise<void> => {
  if (scopeDomain === undefined) {
    return;
  }
  for (const r of pinnedRoots ?? []) {
    await assertStoreRefScope(store, scopeDomain, r);
  }
  for (const b of await store.listBranches()) {
    if (b.headCommitId !== null) {
      await assertResolvedCommitScope(store, scopeDomain, b.headCommitId);
    }
  }
  if (store.gcRoots !== undefined) {
    for (const root of await store.gcRoots.list()) {
      await assertResolvedCommitScope(store, scopeDomain, root.commitId);
    }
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

export const loadCommitReceipt = async (
  store: DistributedStore,
  branch: {
    readonly name: string;
    readonly receipts: Map<string, SessionCommitReceipt>;
  },
  idempotencyKey: string,
  scopeDomain?: string
): Promise<SessionCommitReceipt | undefined> => {
  const cached = branch.receipts.get(idempotencyKey);
  if (cached !== undefined) {
    return cached;
  }
  const stored = await readJsonObject<SessionCommitReceipt>(
    store.objectStore,
    receiptObjectKey(store.prefix, branch.name, idempotencyKey, scopeDomain),
    `commit receipt "${idempotencyKey}"`
  );
  if (stored !== undefined) {
    if (scopeDomain !== undefined) {
      if (stored.scopeDomain !== scopeDomain) {
        return undefined;
      }
      await assertResolvedCommitScope(store, scopeDomain, stored.commitId);
    }
    branch.receipts.set(idempotencyKey, stored);
  }
  return stored;
};

export const publishSessionCheckpoint = async (
  store: DistributedStore,
  branch: {
    readonly headCommitId: string | null;
    readonly name: string;
    readonly revision: number;
  },
  scopeDomain?: string
): Promise<SessionCheckpointRecord> => {
  const record: SessionCheckpointRecord = {
    branch: branch.name,
    commitId: branch.headCommitId,
    revision: branch.revision,
    timestampMs: Date.now(),
  };
  await writeJsonObject(
    store.objectStore,
    checkpointObjectKey(store.prefix, branch.name, scopeDomain),
    record
  );
  return record;
};

export const readSessionCheckpoint = async (
  store: DistributedStore,
  branchName: string,
  scopeDomain?: string
): Promise<SessionCheckpointRecord | undefined> => {
  const cp = await readJsonObject<SessionCheckpointRecord>(
    store.objectStore,
    checkpointObjectKey(store.prefix, branchName, scopeDomain),
    `checkpoint "${branchName}"`
  );
  if (scopeDomain !== undefined && cp !== undefined) {
    if (cp.commitId != null) {
      await assertResolvedCommitScope(store, scopeDomain, cp.commitId);
    } else if (cp.revision > 0) {
      throw new ApiError({
        code: "forbidden",
        details: { branch: branchName, expected: scopeDomain },
        message: `Checkpoint for branch "${branchName}" has no verified commit for scopeDomain "${scopeDomain}".`,
        tag: "PermissionError",
      });
    }
  }
  return cp;
};
