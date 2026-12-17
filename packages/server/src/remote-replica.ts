/**
 * Browser-safe local-first distributed read replica + authoritative remote
 * writer + client-side `OptimisticOverlay` + `EpochSyncController` over Lion's
 * `/v1/dis/*` protocol backed by `@lionlang/core` and `@lionlang/store/browser`.
 */

import {
  canonicalSortedJson,
  createFuel,
  createKernel,
  DatalogEngine,
  KernelState,
  type RuntimeVal,
  runEval,
  sha256Hex,
} from "@lionlang/core";
import {
  type BranchRef,
  type CommitRecord,
  type DistributedStore,
  MemoryObjectStore,
  type ObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import type { DisCommitEvent } from "./distributed-context.ts";
import type { DisWalkBundle } from "./distributed-http.ts";
import {
  DEFAULT_REPLICA_FUEL_BUDGET,
  EpochSyncController,
  OptimisticOverlay,
} from "./remote-replica-state.ts";
import {
  encodeRuntimeVal,
  liftWireExpr,
  stringifyWirePayload,
} from "./wire.ts";

export {
  EpochSyncController,
  OptimisticOverlay,
  type PendingOptimisticMutation,
} from "./remote-replica-state.ts";

export interface DisSyncReport {
  readonly branch: string;
  readonly epoch: number;
  readonly headCommitId: string | null;
  readonly transferredCommits: number;
  readonly transferredSnapshots: number;
}

export interface RemoteReplicaOptions {
  readonly authToken?: string;
  /** Remote Lion server base URL (e.g. `http://127.0.0.1:4100`). */
  readonly baseUrl: string;
  /** Optional custom host bindings for local evaluation. */
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  /** Branch to track and commit onto (default `"main"`). */
  readonly branch?: string;
  readonly fetch?: typeof globalThis.fetch;
  readonly fuelBudget?: number;
  /** Local object store for durable or in-memory DIS commit/snapshot cache. */
  readonly localObjectStore?: ObjectStore;
  readonly maxPendingOptimistic?: number;
}

export interface RemoteTransactResult {
  readonly commit: CommitRecord;
  readonly requestId: string;
  readonly syncReport: DisSyncReport;
}

export interface RemoteStreamOptions {
  readonly onError?: (error: unknown) => void;
  readonly onEvent?: (event: DisCommitEvent) => void;
}

const utf8Enc = new TextEncoder();

/** Local-first distributed Lion replica over `/v1/dis/*` with SHA-256 verified O(delta) sync and SSE push. */
export class RemoteDistributedReplica {
  readonly localStore: DistributedStore;
  readonly epochController = new EpochSyncController();
  readonly branch: string;

  private readonly baseUrl: string;
  private readonly fetchImpl: typeof globalThis.fetch;
  private readonly headers: Readonly<Record<string, string>>;
  private readonly bindings: Readonly<Record<string, RuntimeVal>> | undefined;
  private readonly fuelBudget: number;
  private readonly overlay: OptimisticOverlay;
  private lastEventSeq = 0;
  private lastEventEpoch = 0;
  private latestCommitId: string | undefined;
  private streamAbort: AbortController | undefined;
  private streamReader: { cancel(): Promise<unknown> } | undefined;
  private syncChain: Promise<unknown> = Promise.resolve();

  constructor(options: RemoteReplicaOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.branch = options.branch ?? "main";
    const customFetch = options.fetch;
    this.fetchImpl = (
      customFetch === undefined || customFetch === globalThis.fetch
        ? (...args: Parameters<typeof globalThis.fetch>) =>
            globalThis.fetch(...args)
        : (...args: Parameters<typeof globalThis.fetch>) => customFetch(...args)
    ) as typeof globalThis.fetch;
    this.bindings = options.bindings;
    this.fuelBudget = options.fuelBudget ?? DEFAULT_REPLICA_FUEL_BUDGET;
    this.headers = {
      "content-type": "application/json",
      ...(options.authToken === undefined
        ? {}
        : { authorization: `Bearer ${options.authToken}` }),
    };
    this.localStore = openDistributedStore(
      options.localObjectStore ?? new MemoryObjectStore()
    );
    this.overlay = new OptimisticOverlay(new DatalogEngine(), {
      ...(this.bindings === undefined ? {} : { bindings: this.bindings }),
      fuelBudget: this.fuelBudget,
      ...(options.maxPendingOptimistic === undefined
        ? {}
        : { maxPending: options.maxPendingOptimistic }),
    });
  }

  db(): DatalogEngine {
    return this.overlay.db();
  }

  confirmedDb(): DatalogEngine {
    return this.overlay.baseDb();
  }

  optimistic(): OptimisticOverlay {
    return this.overlay;
  }

  /** Evaluates a read-only Lion query or expression locally against the synced `DatalogEngine`. */
  evalLocal(program: unknown): unknown {
    const seed = createKernel(
      this.bindings === undefined ? undefined : { bindings: this.bindings }
    );
    const state = new KernelState({
      db: this.db(),
      fuel: createFuel(this.fuelBudget),
    });
    const out = runEval(liftWireExpr(program), seed.env, state);
    if (out.tag !== "ok") {
      throw new Error(out.tag === "err" ? out.error : `Eval ${out.tag}`);
    }
    return encodeRuntimeVal(out.value);
  }

  private async postJson<T>(
    path: string,
    body: Readonly<Record<string, unknown>>
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      body: stringifyWirePayload(body),
      headers: this.headers,
      method: "POST",
    });
    const parsed = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        String(
          parsed.error ?? parsed.message ?? `HTTP ${res.status} on ${path}`
        )
      );
    }
    return parsed as T;
  }

  private async getJson<T>(path: string): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      headers: this.headers,
      method: "GET",
    });
    const parsed = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        String(
          parsed.error ?? parsed.message ?? `HTTP ${res.status} on ${path}`
        )
      );
    }
    return parsed as T;
  }

  /** Pulls ONLY missing content-addressed commits & snapshots via `/v1/dis/walk`, verifies SHA-256 hashes, and advances local state. */
  sync(): Promise<DisSyncReport> {
    const runSync = async (): Promise<DisSyncReport> => {
      const store = this.localStore.objectStore;
      const prefix = this.localStore.prefix;
      const haveCommitKeys = await store.list(`${prefix}commits/`);
      const haveSnapKeys = await store.list(`${prefix}snapshots/`);
      const haveCommits = haveCommitKeys
        .filter((k) => k.endsWith(".json"))
        .map((k) => k.slice(`${prefix}commits/`.length, -5));
      const haveSnapshots = haveSnapKeys
        .filter((k) => k.endsWith(".json"))
        .map((k) => k.slice(`${prefix}snapshots/`.length, -5));

      const { bundle } = await this.postJson<{
        readonly bundle: DisWalkBundle;
      }>("/v1/dis/walk", {
        haveCommits,
        haveSnapshots,
        targetRef: this.branch,
      });

      let transferredSnapshots = 0;
      for (const [hash, text] of Object.entries(bundle.snapshots)) {
        if (sha256Hex(text) !== hash) {
          throw new Error(`Snapshot SHA-256 integrity failure for "${hash}".`);
        }
        await store.put(
          `${prefix}snapshots/${hash}.json`,
          utf8Enc.encode(text)
        );
        transferredSnapshots += 1;
      }

      let transferredCommits = 0;
      for (const commit of bundle.commits) {
        const { commitId, ...rest } = commit;
        if (sha256Hex(canonicalSortedJson(rest)) !== commitId) {
          throw new Error(`Commit CID integrity failure for "${commitId}".`);
        }
        await store.put(
          `${prefix}commits/${commitId}.json`,
          utf8Enc.encode(canonicalSortedJson(commit))
        );
        transferredCommits += 1;
      }

      if (bundle.headCommitId !== null) {
        const nextRef: BranchRef = {
          branch: this.branch,
          epoch: Math.max(1, bundle.epoch),
          headCommitId: bundle.headCommitId,
          updatedAtMs: Date.now(),
        };
        await store.put(
          `${prefix}refs/heads/${encodeURIComponent(this.branch)}.json`,
          utf8Enc.encode(canonicalSortedJson(nextRef))
        );
        this.latestCommitId = bundle.headCommitId;
        const confirmed = await this.localStore.loadSnapshot(
          bundle.headCommitId
        );
        this.overlay.advanceBase(confirmed);
      }

      return {
        branch: this.branch,
        epoch: bundle.epoch,
        headCommitId: bundle.headCommitId,
        transferredCommits,
        transferredSnapshots,
      };
    };

    const next = this.syncChain.then(runSync, runSync);
    this.syncChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private applyBroadcastEvent(ev: DisCommitEvent & { readonly seq: number }): {
    readonly delivered: boolean;
    readonly needsSync: boolean;
  } {
    if (!this.epochController.deliver(ev)) {
      return { delivered: false, needsSync: false };
    }
    if (ev.epoch > this.lastEventEpoch) {
      this.lastEventEpoch = ev.epoch;
      this.lastEventSeq = ev.seq;
    } else if (ev.seq > this.lastEventSeq) {
      this.lastEventSeq = ev.seq;
    }
    return {
      delivered: true,
      needsSync:
        ev.branch === this.branch && ev.commitId !== this.latestCommitId,
    };
  }

  async pollEvents(): Promise<readonly DisCommitEvent[]> {
    const res = await this.getJson<{
      readonly events: readonly (DisCommitEvent & { readonly seq: number })[];
    }>(`/v1/dis/events?since=${this.lastEventSeq}`);
    const delivered: DisCommitEvent[] = [];
    let needsSync = false;
    for (const ev of res.events) {
      const status = this.applyBroadcastEvent(ev);
      if (status.delivered) {
        delivered.push(ev);
        if (status.needsSync) {
          needsSync = true;
        }
      }
    }
    if (needsSync) {
      await this.sync();
    }
    return delivered;
  }

  async startStream(options: RemoteStreamOptions = {}): Promise<void> {
    this.stopStream();
    const ctrl = new AbortController();
    this.streamAbort = ctrl;
    const res = await this.fetchImpl(
      `${this.baseUrl}/v1/dis/events/stream?since=${this.lastEventSeq}`,
      {
        headers: { ...this.headers, accept: "text/event-stream" },
        method: "GET",
        signal: ctrl.signal,
      }
    );
    if (ctrl.signal.aborted) {
      await res.body?.cancel().catch(() => undefined);
      return;
    }
    if (!res.ok || res.body === null) {
      this.streamAbort = undefined;
      throw new Error(`HTTP ${res.status} opening DIS event stream`);
    }
    const reader = res.body.getReader();
    this.streamReader = reader;
    const decoder = new TextDecoder();
    const consumeLoop = async () => {
      let buf = "";
      try {
        while (!ctrl.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) {
            if (!ctrl.signal.aborted) {
              options.onError?.(
                new Error("DIS event stream closed unexpectedly by server")
              );
            }
            break;
          }
          buf += decoder
            .decode(chunk.value, { stream: true })
            .replace(/\r\n/g, "\n");
          let sep = buf.indexOf("\n\n");
          while (sep >= 0) {
            const frame = buf.slice(0, sep);
            buf = buf.slice(sep + 2);
            await this.processSseFrame(frame, options);
            sep = buf.indexOf("\n\n");
          }
        }
      } catch (err) {
        if (!ctrl.signal.aborted) {
          options.onError?.(err);
        }
      } finally {
        if (this.streamReader === reader) {
          this.streamReader = undefined;
        }
        if (ctrl.signal.aborted) {
          await reader.cancel().catch(() => undefined);
        }
        reader.releaseLock();
      }
    };
    consumeLoop().catch(() => undefined);
  }

  private async processSseFrame(
    frame: string,
    options: RemoteStreamOptions
  ): Promise<void> {
    const dataLines: string[] = [];
    for (const line of frame.split("\n")) {
      if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) {
      return;
    }
    const ev = JSON.parse(dataLines.join("\n")) as DisCommitEvent & {
      readonly seq: number;
    };
    const status = this.applyBroadcastEvent(ev);
    if (status.delivered) {
      if (status.needsSync) {
        await this.sync();
      }
      options.onEvent?.(ev);
    }
  }

  stopStream(): void {
    if (this.streamAbort !== undefined) {
      this.streamAbort.abort();
      this.streamAbort = undefined;
    }
    if (this.streamReader !== undefined) {
      const reader = this.streamReader;
      this.streamReader = undefined;
      reader.cancel().catch(() => undefined);
    }
  }

  async transact(
    program: unknown,
    options: {
      readonly idempotencyKey?: string;
      readonly message?: string;
      readonly meta?: Readonly<Record<string, unknown>>;
    } = {}
  ): Promise<RemoteTransactResult> {
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    this.epochController.recordLocalRequest(requestId);
    this.overlay.transact(requestId, program);
    try {
      const committed = await this.postJson<{ readonly commit: CommitRecord }>(
        "/v1/dis/commit",
        {
          branch: this.branch,
          ...(options.idempotencyKey === undefined
            ? {}
            : { idempotencyKey: options.idempotencyKey }),
          ...(options.message === undefined
            ? {}
            : { message: options.message }),
          ...(options.meta === undefined ? {} : { meta: options.meta }),
          program,
          requestId,
        }
      );
      const syncReport = await this.sync();
      this.overlay.ack(requestId, this.confirmedDb());
      return { commit: committed.commit, requestId, syncReport };
    } catch (error) {
      this.overlay.abandon(requestId);
      throw error;
    }
  }

  close(): void {
    this.stopStream();
    this.overlay.close();
  }
}

/** Opens a local-first `RemoteDistributedReplica` connected to a Lion server exposing `/v1/dis/*`. */
export const openRemoteReplica = (
  options: RemoteReplicaOptions
): RemoteDistributedReplica => new RemoteDistributedReplica(options);
