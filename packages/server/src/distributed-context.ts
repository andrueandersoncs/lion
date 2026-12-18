/**
 * Stateful DIS runtime context (`DisHttpContext`), SSE live commit-broadcast
 * stream (`GET /v1/dis/events/stream`), and session host adapter backed
 * directly by `@lionlang/store`'s `DistributedStore` and `GcRootsStore`.
 */

import type http from "node:http";
import type { CapInterface, DatalogEngine, RuntimeVal } from "@lionlang/core";
import {
  type DistributedStore,
  type GcRootsStore,
  MemoryObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import { assertCommitScopeDomain } from "./session-helpers.ts";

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
  private readonly subscribers = new Set<(ev: DisBroadcastRecord) => void>();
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
    requestId?: string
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
    this.events.push(rec);
    if (this.events.length > 2048) {
      this.events.shift();
    }
    for (const sub of this.subscribers) {
      try {
        sub(rec);
      } catch {
        // Ignore broken SSE subscriber callbacks so commits never fail.
      }
    }
    return rec;
  }

  /** Subscribes to live DIS commit broadcast events (used by `/v1/dis/events/stream` SSE). */
  subscribe(listener: (ev: DisBroadcastRecord) => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  eventsSince(afterSeq: number): readonly DisBroadcastRecord[] {
    return this.events.filter((e) => e.seq > afterSeq);
  }
}

/** Verifies that a DIS branch or commit ref belongs to `scopeDomain` when scoped. */
export const assertDisRefScope = async (
  ctx: DisHttpContext,
  scopeDomain: string | undefined,
  refName: string
): Promise<void> => {
  if (scopeDomain === undefined) {
    return;
  }
  const head = await ctx.store.getBranchHead(refName);
  const cid =
    head === undefined
      ? await ctx.store.resolveRef(refName)
      : head.headCommitId;
  if (cid != null) {
    assertCommitScopeDomain(scopeDomain, await ctx.store.getCommit(cid));
  }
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
  baseHeaders: Readonly<Record<string, string>>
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
    for (const ev of ctx.eventsSince(since)) {
      writeFrame(ev);
    }
  } catch {
    cleanup();
    return true;
  }
  unsubscribe = ctx.subscribe(writeFrame);
  req.on("close", cleanup);
  res.on("close", cleanup);
  res.on("error", cleanup);
  return true;
};
