/**
 * Local-first distributed read replica + authoritative remote writer + client-side `OptimisticOverlay` + `EpochSyncController` over Lion's `/v1/dis/*` protocol.
 */

import {
  type CommitRecord,
  type DisSyncReport,
  type DistributedSnapshot,
  type DistributedStore,
  type DisWalkBundle,
  EpochSyncController,
  LogicDatabase,
  MemoryObjectStore,
  type ObjectStore,
  type OptimisticOverlay,
  openDistributedStore,
  openOptimisticOverlay,
  type SyncCommitEvent,
  syncDistributedReplica,
} from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";

export interface RemoteReplicaOptions {
  readonly authToken?: string;
  /** Remote Lion server base URL (e.g. `http://127.0.0.1:4100`). */
  readonly baseUrl: string;
  /** Branch to track and commit onto (default `"main"`). */
  readonly branch?: string;
  readonly environment?: Record<string, unknown>;
  readonly fetch?: typeof globalThis.fetch;
  /** Local object store for durable or in-memory DIS block/commit cache. */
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
  readonly onEvent?: (event: SyncCommitEvent) => void;
}

/** Local-first distributed Lion replica: reads execute locally against content-addressed Prolly blocks while writes funnel through the authoritative remote writer with optimistic overlay prediction. */
export class RemoteDistributedReplica {
  readonly localStore: DistributedStore;

  readonly epochController = new EpochSyncController();

  readonly branch: string;

  private readonly baseUrl: string;

  private readonly fetchImpl: typeof globalThis.fetch;

  private readonly headers: Readonly<Record<string, string>>;

  private readonly environment: Record<string, unknown>;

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
    this.environment = options.environment ?? safeStdlib;
    this.headers = {
      "content-type": "application/json",
      ...(options.authToken === undefined
        ? {}
        : { authorization: `Bearer ${options.authToken}` }),
    };
    this.localStore = openDistributedStore(
      options.localObjectStore ?? new MemoryObjectStore()
    );
    this.overlay = openOptimisticOverlay(new LogicDatabase(), {
      environment: this.environment,
      ...(options.maxPendingOptimistic === undefined
        ? {}
        : { maxPending: options.maxPendingOptimistic }),
    });
  }

  /** O(1) current local predicted `LogicDatabase` (confirmed local DIS state + pending optimistic mutations). */
  db(): LogicDatabase {
    return this.overlay.db();
  }

  /** Current confirmed local `LogicDatabase` without speculative optimistic writes. */
  confirmedDb(): LogicDatabase {
    return this.overlay.baseDb();
  }

  /** Current optimistic overlay controller (`listen`, `listenStatus`, `pending`). */
  optimistic(): OptimisticOverlay {
    return this.overlay;
  }

  /** Opens an O(1) lazy demand-paged `DistributedSnapshot` from the local DIS store at the latest synced commit. */
  openLocalSnapshot(): Promise<DistributedSnapshot> {
    return Effect.runPromise(
      this.localStore.openSnapshot(this.branch, this.environment)
    );
  }

  private async postJson<T>(
    path: string,
    body: Readonly<Record<string, unknown>>
  ): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      body: JSON.stringify(body),
      headers: this.headers,
      method: "POST",
    });
    const parsed = (await res.json()) as Record<string, unknown>;
    if (!res.ok) {
      throw new Error(
        String(
          (parsed.error as { message?: string } | undefined)?.message ??
            parsed.message ??
            `HTTP ${res.status} on ${path}`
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
          (parsed.error as { message?: string } | undefined)?.message ??
            parsed.message ??
            `HTTP ${res.status} on ${path}`
        )
      );
    }
    return parsed as T;
  }

  /** Pulls ONLY missing content-addressed Prolly blocks & commits via `/v1/dis/walk`, verifies SHA-256 hashes, advances local branch ref, and reconciles optimistic overlays (serialized to prevent out-of-order overlay races). */
  sync(): Promise<DisSyncReport> {
    const runSync = async (): Promise<DisSyncReport> => {
      const report = await Effect.runPromise(
        syncDistributedReplica(
          this.localStore,
          this.branch,
          (req) =>
            Effect.tryPromise({
              catch: (e) => e as never,
              try: async () => {
                const res = await this.postJson<{
                  readonly bundle: DisWalkBundle;
                }>("/v1/dis/walk", req);
                return res.bundle;
              },
            }),
          { localBranch: this.branch }
        )
      );
      this.latestCommitId = report.headCommitId;
      const confirmed = await Effect.runPromise(
        this.localStore.branchAsDb(this.branch, this.environment)
      );
      await Effect.runPromise(this.overlay.advanceBase(confirmed));
      return report;
    };
    const next = this.syncChain.then(runSync, runSync);
    this.syncChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private applyBroadcastEvent(ev: SyncCommitEvent & { readonly seq: number }): {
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

  /** Polls commit broadcast events since last seen sequence, epoch-fencing and deduplicating via `EpochSyncController`, and triggers O(delta) `sync()` when new remote commits arrive. */
  async pollEvents(): Promise<readonly SyncCommitEvent[]> {
    const res = await this.getJson<{
      readonly events: readonly (SyncCommitEvent & { readonly seq: number })[];
    }>(`/v1/dis/events?since=${this.lastEventSeq}`);
    const delivered: SyncCommitEvent[] = [];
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

  /** Opens a live SSE push stream (`GET /v1/dis/events/stream`) that automatically epoch-fences, deduplicates, and triggers O(delta) `sync()` on remote commits. */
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
    const ev = JSON.parse(dataLines.join("\n")) as SyncCommitEvent & {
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

  /** Stops any active SSE push stream opened by `startStream()`. */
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

  /** Applies `program` speculatively on the local `OptimisticOverlay` immediately, submits to the authoritative remote writer (`/v1/eval` + `/v1/dis/commit`), and reconciles on confirmation or rollback. */
  async transact(
    program: unknown,
    options: {
      readonly meta?: Readonly<Record<string, unknown>>;
      readonly validFrom?: number;
      readonly validTo?: number;
    } = {}
  ): Promise<RemoteTransactResult> {
    const requestId = `req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    this.epochController.recordLocalRequest(requestId);
    await Effect.runPromise(this.overlay.transact(requestId, program));
    try {
      const committed = await this.postJson<{ readonly commit: CommitRecord }>(
        "/v1/dis/commit",
        {
          branch: this.branch,
          program,
          requestId,
          ...(options.meta === undefined ? {} : { meta: options.meta }),
          ...(options.validFrom === undefined
            ? {}
            : { validFrom: options.validFrom }),
          ...(options.validTo === undefined
            ? {}
            : { validTo: options.validTo }),
        }
      );
      const syncReport = await this.sync();
      await Effect.runPromise(this.overlay.ack(requestId, this.confirmedDb()));
      return { commit: committed.commit, requestId, syncReport };
    } catch (error) {
      await Effect.runPromise(
        this.overlay.abandon(
          requestId,
          error instanceof Error ? error.message : String(error)
        )
      );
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
