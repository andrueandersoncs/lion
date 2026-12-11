/**
 * Stateful DIS runtime context (`DisHttpContext`), SSE live commit-broadcast stream (`GET /v1/dis/events/stream`), and session host adapter for `@lionlang/server`.
 */

import type http from "node:http";
import type {
  DatabasePermissions,
  ExecutionLimits,
} from "@lionlang/core/evaluation";
import {
  type DistributedStore,
  DurableGcRoots,
  type LogicDatabase,
  MemoryObjectStore,
  openDistributedStore,
  type SyncCommitEvent,
} from "@lionlang/core/logic";
import { Effect } from "effect";

export interface DisHttpHost {
  readonly commitProgram?: (
    program: unknown,
    meta?: Readonly<Record<string, unknown>>
  ) => Effect.Effect<unknown, unknown>;
  readonly environment?: Record<string, unknown>;
  readonly getDb: () => LogicDatabase;
  readonly limits?: ExecutionLimits;
  readonly permissions?: DatabasePermissions;
  readonly readOnly?: boolean;
}

export interface DisBroadcastRecord extends SyncCommitEvent {
  readonly seq: number;
  readonly timestampMs: number;
}

/** Stateful DIS runtime context attached to a Lion HTTP server. */
export class DisHttpContext {
  readonly store: DistributedStore;

  readonly gcRoots: DurableGcRoots;

  private readonly events: DisBroadcastRecord[] = [];

  private readonly subscribers = new Set<(ev: DisBroadcastRecord) => void>();

  private _epoch = 1;

  private seq = 0;

  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(store?: DistributedStore) {
    this.store = store ?? openDistributedStore(new MemoryObjectStore());
    this.gcRoots = new DurableGcRoots(this.store);
  }

  get epoch(): number {
    return this._epoch;
  }

  /** Advances the server broadcast epoch (e.g. after writer restart or failover) to fence stale epochs. */
  advanceEpoch(): number {
    this._epoch += 1;
    return this._epoch;
  }

  /** Serializes mutating DIS requests so concurrent writers cannot interleave `session.database` mutations. */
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

/** Builds a `DisHttpHost` bound to a `LionRuntimeSession`-like object. */
export const createSessionDisHost = (session: {
  readonly commit: (
    program: unknown,
    options?: { readonly meta?: Readonly<Record<string, unknown>> }
  ) => Effect.Effect<unknown, unknown>;
  readonly database: LogicDatabase;
  readonly environment: Record<string, unknown>;
  readonly limits: ExecutionLimits | undefined;
  readonly permissions: DatabasePermissions | undefined;
  readonly replica: unknown;
}): DisHttpHost => ({
  commitProgram: (program, meta) =>
    session.commit(program, meta === undefined ? {} : { meta }),
  environment: session.environment,
  getDb: () => session.database,
  ...(session.limits === undefined ? {} : { limits: session.limits }),
  ...(session.permissions === undefined
    ? {}
    : { permissions: session.permissions }),
  readOnly:
    session.replica !== undefined || session.permissions?.readOnly === true,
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

/** Summarizes branch heads and commit metadata for an attached `DistributedStore`. */
export const inspectDistributedStoreSummary = (
  store: DistributedStore
): Effect.Effect<Record<string, unknown>, unknown> =>
  Effect.gen(function* () {
    const heads = yield* store.listBranches();
    const branches: Record<string, unknown> = {};
    for (const name of Object.keys(heads).sort()) {
      const commitId = heads[name] as string;
      const commit = yield* store.getCommit(commitId);
      branches[name] = {
        commitId: commit.commitId,
        fusedRoots: commit.fusedRoots !== undefined,
        parentCount: commit.parents.length,
        relationCount: Object.keys(commit.relationRoots).length,
        timestampMs: commit.timestampMs,
        tx: commit.tx,
      };
    }
    return {
      branchCount: Object.keys(branches).length,
      branches,
    };
  });
