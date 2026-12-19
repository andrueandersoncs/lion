/**
 * Stateful DIS runtime context (`DisHttpContext`), SSE live commit-broadcast
 * stream (`GET /v1/dis/events/stream`), and session host adapter backed
 * directly by `@lionlang/store`'s `DistributedStore` and `GcRootsStore`.
 */

import type http from "node:http";
import type { CapInterface, DatalogEngine, RuntimeVal } from "@lionlang/core";
import {
  type BranchRef,
  type CommitRecord,
  type DistributedStore,
  type GcRootPin,
  type GcRootsStore,
  MemoryObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import {
  assertCommitScopeDomain,
  assertResolvedCommitScope,
  assertStoreGcScope,
  assertStoreHistoryScope,
  assertStoreRefScope,
} from "./session-scope.ts";

export interface DisWalkBundle {
  readonly branch: string;
  readonly commits: readonly CommitRecord[];
  readonly epoch: number;
  readonly headCommitId: string | null;
  readonly snapshots: Readonly<Record<string, string>>;
}

const utf8Dec = new TextDecoder("utf-8", { fatal: true });

export interface DisCommitEvent {
  readonly branch: string;
  readonly commitId: string;
  readonly epoch: number;
  readonly requestId?: string;
}

export interface DisBroadcastRecord extends DisCommitEvent {
  readonly seq: number;
  readonly timestampMs: number;
}

export interface DisHttpHost {
  readonly applyCommittedBranchState?: (
    branchName: string,
    db: DatalogEngine,
    commitId: string | null,
    epoch: number
  ) => void;
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  readonly fuelBudget?: number;
  readonly getDb: (branch?: string) => DatalogEngine;
  readonly maxDurationMs?: number;
  readonly maxFacts?: number;
  readonly readOnly?: boolean;
  readonly scopeDomain?: string;
  readonly writeCaps?: CapInterface;
}

/** Stateful DIS runtime context attached to a Lion HTTP server. */
export class DisHttpContext {
  readonly store: DistributedStore;
  readonly gcRoots: GcRootsStore;

  private readonly events: DisBroadcastRecord[] = [];
  private readonly eventScopes = new WeakMap<DisBroadcastRecord, string>();
  private readonly subscribers = new Set<{
    readonly listener: (ev: DisBroadcastRecord) => void;
    readonly scopeDomain: string | undefined;
  }>();
  private _epoch = 1;
  private seq = 0;
  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(store?: DistributedStore) {
    this.store = store ?? openDistributedStore(new MemoryObjectStore());
    this.gcRoots = this.store.gcRoots;
  }

  get epoch(): number {
    return this._epoch;
  }

  /** Advances the server broadcast epoch (e.g. after writer restart or failover) to fence stale epochs. */
  advanceEpoch(): number {
    this._epoch += 1;
    return this._epoch;
  }

  /** Serializes mutating DIS requests so concurrent writers cannot interleave branch mutations. */
  enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(task, task);
    this.writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  recordCommitEvent(
    branch: string,
    commitId: string,
    requestId?: string,
    scopeDomain?: string
  ): DisBroadcastRecord {
    this.seq += 1;
    const rec: DisBroadcastRecord = {
      branch,
      commitId,
      epoch: this._epoch,
      ...(requestId === undefined ? {} : { requestId }),
      seq: this.seq,
      timestampMs: Date.now(),
    };
    if (scopeDomain !== undefined) {
      this.eventScopes.set(rec, scopeDomain);
    }
    this.events.push(rec);
    if (this.events.length > 2048) {
      this.events.shift();
    }
    for (const sub of this.subscribers) {
      if (sub.scopeDomain !== undefined && sub.scopeDomain !== scopeDomain) {
        continue;
      }
      try {
        sub.listener(rec);
      } catch {
        // Ignore broken SSE subscriber callbacks so commits never fail.
      }
    }
    return rec;
  }

  /** Subscribes to live DIS commit broadcast events (used by `/v1/dis/events/stream` SSE). */
  subscribe(
    listener: (ev: DisBroadcastRecord) => void,
    scopeDomain?: string
  ): () => void {
    const entry = { listener, scopeDomain };
    this.subscribers.add(entry);
    return () => {
      this.subscribers.delete(entry);
    };
  }

  eventsSince(
    afterSeq: number,
    scopeDomain?: string
  ): readonly DisBroadcastRecord[] {
    return this.events.filter(
      (e) =>
        e.seq > afterSeq &&
        (scopeDomain === undefined || this.eventScopes.get(e) === scopeDomain)
    );
  }
}

/** Verifies that a DIS branch or commit ref belongs to `scopeDomain` when scoped. */
export const assertDisRefScope = (
  ctx: DisHttpContext,
  scopeDomain: string | undefined,
  refName: string
): Promise<void> => assertStoreRefScope(ctx.store, scopeDomain, refName);

export const assertDisCommitScope = async (
  ctx: DisHttpContext,
  scopeDomain: string | undefined,
  commitId: string
): Promise<CommitRecord | undefined> => {
  const commit = await ctx.store.getCommit(commitId);
  assertCommitScopeDomain(scopeDomain, commit);
  return commit;
};

export const assertDisCommitsScope = (
  scopeDomain: string | undefined,
  commits: readonly CommitRecord[]
): void => {
  if (scopeDomain === undefined) {
    return;
  }
  for (const c of commits) {
    assertCommitScopeDomain(scopeDomain, c);
  }
};

export const filterScopedBranches = async (
  ctx: DisHttpContext,
  scopeDomain: string | undefined
): Promise<readonly BranchRef[]> => {
  const branches = await ctx.store.listBranches();
  if (scopeDomain === undefined) {
    return branches;
  }
  const out: BranchRef[] = [];
  for (const b of branches) {
    if (b.headCommitId === null) {
      out.push(b);
      continue;
    }
    const commit = await ctx.store.getCommit(b.headCommitId);
    if (commit?.metadata?.scopeDomain === scopeDomain) {
      out.push(b);
    }
  }
  return out;
};

export const filterScopedGcRoots = async (
  ctx: DisHttpContext,
  scopeDomain: string | undefined
): Promise<readonly GcRootPin[]> => {
  const roots = await ctx.gcRoots.list();
  if (scopeDomain === undefined) {
    return roots;
  }
  const out: GcRootPin[] = [];
  for (const root of roots) {
    const commit = await ctx.store.getCommit(root.commitId);
    if (commit?.metadata?.scopeDomain === scopeDomain) {
      out.push(root);
    }
  }
  return out;
};

export const assertDisHistoryScope = (
  ctx: DisHttpContext,
  scopeDomain: string | undefined,
  refName: string
): Promise<void> => assertStoreHistoryScope(ctx.store, scopeDomain, refName);

export const assertDisGcRootNameScope = async (
  ctx: DisHttpContext,
  scopeDomain: string | undefined,
  name: string
): Promise<void> => {
  if (scopeDomain === undefined) {
    return;
  }
  const found = (await ctx.gcRoots.list()).find((r) => r.name === name);
  if (found !== undefined) {
    await assertResolvedCommitScope(ctx.store, scopeDomain, found.commitId);
  }
};

export const assertDisGcScope = (
  ctx: DisHttpContext,
  scopeDomain: string | undefined,
  pinnedRoots?: readonly string[]
): Promise<void> => assertStoreGcScope(ctx.store, scopeDomain, pinnedRoots);

export const buildWalkBundle = async (
  ctx: DisHttpContext,
  targetRef: string,
  haveCommits: ReadonlySet<string>,
  haveSnapshots: ReadonlySet<string>,
  scopeDomain?: string
): Promise<DisWalkBundle> => {
  await assertDisRefScope(ctx, scopeDomain, targetRef);
  const branchRef = await ctx.store.getBranchHead(targetRef);
  const headCommitId =
    branchRef === undefined
      ? ((await ctx.store.resolveRef(targetRef)) ?? null)
      : branchRef.headCommitId;
  const epoch = branchRef?.epoch ?? 0;
  if (headCommitId === null) {
    return {
      branch: targetRef,
      commits: [],
      epoch,
      headCommitId: null,
      snapshots: {},
    };
  }
  const allCommits = await ctx.store.log(headCommitId);
  assertDisCommitsScope(scopeDomain, allCommits);
  const commits = allCommits.filter((c) => !haveCommits.has(c.commitId));
  const snapshots: Record<string, string> = {};
  for (const c of allCommits) {
    if (haveSnapshots.has(c.snapshotHash) || c.snapshotHash in snapshots) {
      continue;
    }
    if (haveCommits.has(c.commitId) && c.commitId !== headCommitId) {
      continue;
    }
    const raw = await ctx.store.objectStore.get(
      `${ctx.store.prefix}snapshots/${c.snapshotHash}.json`
    );
    if (raw !== undefined) {
      snapshots[c.snapshotHash] = utf8Dec.decode(raw);
    }
  }
  return { branch: targetRef, commits, epoch, headCommitId, snapshots };
};

/** Builds a `DisHttpHost` bound to a `LionRuntimeSession`-like object. */
export const createSessionDisHost = (session: {
  readonly applyCommittedBranchState: (
    branchName: string,
    db: DatalogEngine,
    commitId: string | null,
    epoch: number
  ) => void;
  readonly bindings: Readonly<Record<string, RuntimeVal>> | undefined;
  readonly database: DatalogEngine;
  readonly fuelBudget: number;
  readonly maxDurationMs?: number | undefined;
  readonly maxFacts?: number | undefined;
  readonly readOnly: boolean;
  readonly scopeDomain?: string | undefined;
  readonly writeCaps: CapInterface;
}): DisHttpHost => ({
  applyCommittedBranchState: (branchName, db, commitId, epoch) =>
    session.applyCommittedBranchState(branchName, db, commitId, epoch),
  ...(session.bindings === undefined ? {} : { bindings: session.bindings }),
  fuelBudget: session.fuelBudget,
  getDb: () => session.database,
  ...(session.maxDurationMs === undefined
    ? {}
    : { maxDurationMs: session.maxDurationMs }),
  ...(session.maxFacts === undefined ? {} : { maxFacts: session.maxFacts }),
  readOnly: session.readOnly,
  ...(session.scopeDomain === undefined
    ? {}
    : { scopeDomain: session.scopeDomain }),
  writeCaps: session.writeCaps,
});

const parseNonNegativeSeq = (
  raw: string | readonly string[] | null | undefined
): number => {
  const first = Array.isArray(raw) ? raw[0] : raw;
  if (typeof first !== "string" || first.trim() === "") {
    return 0;
  }
  const n = Number(first.trim());
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
};

/** Streams live DIS commit broadcast events via Server-Sent Events (`GET /v1/dis/events/stream`). */
export const tryHandleDisEventsSseStream = (
  ctx: DisHttpContext,
  method: string,
  url: URL,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  baseHeaders: Readonly<Record<string, string>>,
  scopeDomain?: string
): boolean => {
  if (method !== "GET" || url.pathname !== "/v1/dis/events/stream") {
    return false;
  }
  const since = Math.max(
    parseNonNegativeSeq(url.searchParams.get("since")),
    parseNonNegativeSeq(req.headers["last-event-id"])
  );
  req.socket?.setTimeout(0);
  res.writeHead(200, {
    ...baseHeaders,
    "cache-control": "no-cache",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
  });
  let closed = false;
  let unsubscribe = (): void => undefined;
  const cleanup = (): void => {
    if (closed) {
      return;
    }
    closed = true;
    unsubscribe();
  };
  const writeFrame = (ev: DisBroadcastRecord): void => {
    if (closed || res.writableEnded || res.destroyed) {
      cleanup();
      return;
    }
    try {
      res.write(
        `id: ${ev.seq}\nevent: commit\ndata: ${JSON.stringify(ev)}\n\n`
      );
    } catch {
      cleanup();
    }
  };
  try {
    res.write(`: connected epoch=${ctx.epoch}\n\n`);
    for (const ev of ctx.eventsSince(since, scopeDomain)) {
      writeFrame(ev);
    }
  } catch {
    cleanup();
    return true;
  }
  unsubscribe = ctx.subscribe(writeFrame, scopeDomain);
  req.on("close", cleanup);
  res.on("close", cleanup);
  res.on("error", cleanup);
  return true;
};
