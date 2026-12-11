/**
 * Local-first `OptimisticOverlay` for Lion: O(1) predicted `LogicDatabase` reads, bounded pending queue, watermark reconciliation, deterministic conflict replay, and incremental status/diff listeners.
 */

import { Effect, Result } from "effect";
import { errorMessage, type LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { copyOf, type LogicDatabase, type TxReport } from "@/logic/database";
import { dbApiError } from "@/logic/datomic";
import {
  canEnqueueOptimistic,
  isPendingSuperseded,
  nextOverlayStatus,
} from "@/logic/optimistic-kernel";
import { safeStdlib } from "@/modules/index";
import type { EvaluationError } from "@/types/evaluation";

export type OptimisticTxStatus =
  | "abandoned"
  | "conflict"
  | "confirmed"
  | "pending";

export interface OptimisticEntry {
  readonly baseRevisionAtSubmit: number;
  readonly confirmedAtTx?: number;
  readonly confirmedImmediate?: boolean;
  readonly error?: string;
  readonly program: unknown;
  readonly status: OptimisticTxStatus;
  readonly submittedAtMs: number;
  readonly txId: string;
}

export interface OptimisticDiffEvent {
  readonly baseRevision: number;
  readonly pendingCount: number;
  readonly predictedDb: LogicDatabase;
  readonly reports: readonly TxReport[];
}

export interface OptimisticStatusEvent {
  readonly entry: OptimisticEntry;
  readonly previousStatus: OptimisticTxStatus | undefined;
}

export interface OptimisticOverlayOptions {
  readonly environment?: Record<string, unknown>;
  /** Maximum concurrent pending optimistic transactions (default 64). */
  readonly maxPending?: number;
}

/** Local-first optimistic transaction overlay wrapping a confirmed `LogicDatabase` and maintaining an immediately queryable predicted `LogicDatabase`. */
export class OptimisticOverlay {
  private confirmedDb: LogicDatabase;

  private predictedDb: LogicDatabase;

  private readonly environment: Record<string, unknown>;

  private readonly maxPending: number;

  private entries: OptimisticEntry[] = [];

  private readonly diffListeners = new Set<(ev: OptimisticDiffEvent) => void>();

  private readonly statusListeners = new Set<
    (ev: OptimisticStatusEvent) => void
  >();

  private closed = false;

  constructor(
    initialBaseDb: LogicDatabase,
    options: OptimisticOverlayOptions = {}
  ) {
    this.confirmedDb = copyOf(initialBaseDb, [], "clone");
    this.predictedDb = copyOf(initialBaseDb, [], "clone");
    this.environment = options.environment ?? safeStdlib;
    this.maxPending = Math.max(1, options.maxPending ?? 64);
  }

  /** O(1) current predicted `LogicDatabase` incorporating confirmed base plus all applicable pending optimistic transactions. */
  db(): LogicDatabase {
    return this.predictedDb;
  }

  /** Current confirmed base `LogicDatabase` without speculative optimistic mutations. */
  baseDb(): LogicDatabase {
    return this.confirmedDb;
  }

  /** Snapshot of all currently pending/conflicted optimistic entries. */
  pending(): readonly OptimisticEntry[] {
    return this.entries.filter(
      (e) => e.status === "pending" || e.status === "conflict"
    );
  }

  /** Registers a listener invoked whenever the predicted `LogicDatabase` advances or reconciles. */
  listen(cb: (ev: OptimisticDiffEvent) => void): () => void {
    this.diffListeners.add(cb);
    return () => {
      this.diffListeners.delete(cb);
    };
  }

  /** Registers a listener invoked on every optimistic transaction lifecycle status change. */
  listenStatus(cb: (ev: OptimisticStatusEvent) => void): () => void {
    this.statusListeners.add(cb);
    return () => {
      this.statusListeners.delete(cb);
    };
  }

  close(): void {
    this.closed = true;
    this.diffListeners.clear();
    this.statusListeners.clear();
  }

  private emitStatus(
    entry: OptimisticEntry,
    previousStatus: OptimisticTxStatus | undefined
  ): void {
    if (previousStatus === entry.status) {
      return;
    }
    for (const cb of this.statusListeners) {
      cb({ entry, previousStatus });
    }
  }

  private rebuildPredicted(): Effect.Effect<OptimisticDiffEvent, LogicError> {
    return Effect.gen({ self: this }, function* () {
      let nextPredicted = copyOf(this.confirmedDb, [], "clone");
      const reports: TxReport[] = [];
      const nextEntries: OptimisticEntry[] = [];
      for (const entry of this.entries) {
        if (entry.status === "abandoned") {
          continue;
        }
        if (
          entry.confirmedImmediate === true ||
          (entry.confirmedAtTx !== undefined &&
            isPendingSuperseded(
              entry.confirmedAtTx,
              this.confirmedDb.nextTxId - 1
            ))
        ) {
          const settled: OptimisticEntry = {
            ...entry,
            status: nextOverlayStatus(true, false, false) as OptimisticTxStatus,
          };
          this.emitStatus(settled, entry.status);
          continue;
        }
        const attemptDb = copyOf(nextPredicted, [], "clone");
        const beforeReport = attemptDb.lastTxReport;
        const outcome = yield* Effect.result(
          run(entry.program, this.environment, { database: attemptDb })
        );
        if (Result.isSuccess(outcome)) {
          nextPredicted = attemptDb;
          const updated: OptimisticEntry = {
            ...entry,
            status: nextOverlayStatus(
              false,
              false,
              false
            ) as OptimisticTxStatus,
          };
          nextEntries.push(updated);
          this.emitStatus(updated, entry.status);
          if (
            nextPredicted.lastTxReport !== undefined &&
            nextPredicted.lastTxReport !== beforeReport
          ) {
            reports.push(nextPredicted.lastTxReport);
          }
        } else {
          const conflicted: OptimisticEntry = {
            ...entry,
            error: errorMessage(outcome.failure),
            status: nextOverlayStatus(false, true, false) as OptimisticTxStatus,
          };
          nextEntries.push(conflicted);
          this.emitStatus(conflicted, entry.status);
        }
      }
      this.entries = nextEntries;
      this.predictedDb = nextPredicted;
      const event: OptimisticDiffEvent = {
        baseRevision: this.confirmedDb.revision,
        pendingCount: this.pending().length,
        predictedDb: this.predictedDb,
        reports,
      };
      for (const cb of this.diffListeners) {
        cb(event);
      }
      return event;
    });
  }

  /** Enqueues a local optimistic Lion program (`["fact", ...]`, `["retract", ...]`, `["begin", ...]`) and immediately recomputes the predicted database. */
  transact(
    txId: string,
    program: unknown
  ): Effect.Effect<OptimisticEntry, EvaluationError> {
    return Effect.gen({ self: this }, function* () {
      if (this.closed) {
        return yield* dbApiError("optimistic/transact", "overlay closed", txId);
      }
      if (
        this.entries.some((e) => e.txId === txId && e.status !== "abandoned")
      ) {
        return yield* dbApiError("optimistic/transact", "duplicate txId", txId);
      }
      const activeCount = this.pending().length;
      if (!canEnqueueOptimistic(activeCount, this.maxPending)) {
        return yield* dbApiError(
          "optimistic/transact",
          "pending queue full",
          `${activeCount}/${this.maxPending}`
        );
      }
      const initial: OptimisticEntry = {
        baseRevisionAtSubmit: this.confirmedDb.revision,
        program,
        status: nextOverlayStatus(false, false, false) as OptimisticTxStatus,
        submittedAtMs: Date.now(),
        txId,
      };
      this.entries.push(initial);
      yield* this.rebuildPredicted();
      return this.entries.find((e) => e.txId === txId) ?? initial;
    });
  }

  /** Marks `txId` confirmed (optionally advancing the confirmed base database) and reconciles all remaining pending entries. */
  ack(
    txId: string,
    confirmedBaseDb?: LogicDatabase,
    confirmedAtTx?: number
  ): Effect.Effect<OptimisticDiffEvent, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (confirmedBaseDb !== undefined) {
        this.confirmedDb = copyOf(confirmedBaseDb, [], "clone");
      }
      this.entries = this.entries.map((e) => {
        if (e.txId !== txId) {
          return e;
        }
        return confirmedAtTx === undefined
          ? {
              ...e,
              confirmedAtTx: Math.max(1, this.confirmedDb.nextTxId - 1),
              confirmedImmediate: true,
            }
          : { ...e, confirmedAtTx };
      });
      return yield* this.rebuildPredicted();
    });
  }

  /** Advances the confirmed base database (e.g. from remote commit broadcast) and deterministically replays all remaining pending optimistic transactions. */
  advanceBase(
    newBaseDb: LogicDatabase
  ): Effect.Effect<OptimisticDiffEvent, LogicError> {
    this.confirmedDb = copyOf(newBaseDb, [], "clone");
    return this.rebuildPredicted();
  }

  /** Rejects or abandons `txId`, removing its speculative effects and cleanly replaying all remaining pending entries. */
  abandon(
    txId: string,
    reason?: string
  ): Effect.Effect<OptimisticDiffEvent, LogicError> {
    return Effect.gen({ self: this }, function* () {
      for (let i = 0; i < this.entries.length; i += 1) {
        const cur = this.entries[i] as OptimisticEntry;
        if (cur.txId === txId) {
          const abandoned: OptimisticEntry = {
            ...cur,
            ...(reason === undefined ? {} : { error: reason }),
            status: nextOverlayStatus(false, false, true) as OptimisticTxStatus,
          };
          this.entries[i] = abandoned;
          this.emitStatus(abandoned, cur.status);
          break;
        }
      }
      return yield* this.rebuildPredicted();
    });
  }
}

/** Opens a new `OptimisticOverlay` over `baseDb`. */
export const openOptimisticOverlay = (
  baseDb: LogicDatabase,
  options: OptimisticOverlayOptions = {}
): OptimisticOverlay => new OptimisticOverlay(baseDb, options);
