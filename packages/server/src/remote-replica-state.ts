/**
 * Browser-safe `EpochSyncController` (epoch-fenced deduplication) and
 * `OptimisticOverlay` (non-mutating speculative mutation replay) for
 * `RemoteDistributedReplica`.
 */

import {
  createFuel,
  createKernel,
  type DatalogEngine,
  decodeWire,
  HOST_INTERFACE,
  KernelState,
  type RuntimeVal,
  runEval,
  type Val,
  valFromJson,
} from "@lionlang/core";
import type { DisCommitEvent } from "./distributed-context.ts";
import { encodeWirePayload, liftWireExpr } from "./wire.ts";

export const DEFAULT_REPLICA_FUEL_BUDGET = 100_000;
const PURE_OP_FORMS = ["begin", "fact", "retract", "quote"] as const;

type PureBaseFactOp =
  | {
      readonly args: readonly Val[];
      readonly kind: "fact";
      readonly rel: string;
    }
  | {
      readonly args: readonly Val[];
      readonly kind: "retract";
      readonly rel: string;
    };

const parseGroundLiteralVal = (expr: unknown): Val | undefined => {
  if (
    expr === null ||
    typeof expr === "boolean" ||
    (typeof expr === "number" && Number.isFinite(expr))
  ) {
    return valFromJson(expr);
  }
  if (Array.isArray(expr) && expr.length === 2 && expr[0] === "quote") {
    try {
      return decodeWire(encodeWirePayload(expr[1]));
    } catch {
      return undefined;
    }
  }
  return undefined;
};

const parsePureBaseFactOps = (
  expr: unknown
): readonly PureBaseFactOp[] | undefined => {
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return undefined;
  }
  const head = expr[0];
  if (head === "begin") {
    const out: PureBaseFactOp[] = [];
    for (let i = 1; i < expr.length; i += 1) {
      const sub = parsePureBaseFactOps(expr[i]);
      if (sub === undefined) {
        return undefined;
      }
      out.push(...sub);
    }
    return out;
  }
  if ((head === "fact" || head === "retract") && typeof expr[1] === "string") {
    const args: Val[] = [];
    for (let i = 2; i < expr.length; i += 1) {
      const v = parseGroundLiteralVal(expr[i]);
      if (v === undefined) {
        return undefined;
      }
      args.push(v);
    }
    return [{ args, kind: head, rel: expr[1] }];
  }
  return undefined;
};

/** Epoch-fenced deduplicating controller for DIS commit broadcast events. */
export class EpochSyncController {
  private _epoch = 1;
  private readonly seenKeys = new Set<string>();
  private readonly localRequests = new Set<string>();

  get epoch(): number {
    return this._epoch;
  }

  advanceEpoch(): number {
    this._epoch += 1;
    return this._epoch;
  }

  recordLocalRequest(requestId: string): void {
    this.localRequests.add(requestId);
  }

  isLocalRequest(requestId: string | undefined): boolean {
    return requestId !== undefined && this.localRequests.has(requestId);
  }

  /** Accepts an event iff `ev.epoch >= this.epoch` and it has not already been delivered. */
  deliver(ev: DisCommitEvent): boolean {
    if (ev.epoch < this._epoch) {
      return false;
    }
    if (ev.epoch > this._epoch) {
      this._epoch = ev.epoch;
    }
    const key = `${ev.epoch}:${ev.branch}:${ev.commitId}`;
    if (this.seenKeys.has(key)) {
      return false;
    }
    this.seenKeys.add(key);
    return true;
  }
}

export interface PendingOptimisticMutation {
  readonly program: unknown;
  readonly pureOps?: readonly PureBaseFactOp[] | undefined;
  readonly requestId: string;
}

/** Non-mutating client-side optimistic overlay replaying unconfirmed local mutations above the confirmed `DatalogEngine`. */
export class OptimisticOverlay {
  private confirmed: DatalogEngine;
  private predicted: DatalogEngine;
  private readonly pendingList: PendingOptimisticMutation[] = [];
  private readonly bindings: Readonly<Record<string, RuntimeVal>> | undefined;
  private readonly fuelBudget: number;
  private readonly maxPending: number;

  constructor(
    initialDb: DatalogEngine,
    opts?: {
      readonly bindings?: Readonly<Record<string, RuntimeVal>>;
      readonly fuelBudget?: number;
      readonly maxPending?: number;
    }
  ) {
    this.confirmed = initialDb;
    this.predicted = initialDb.clone();
    this.bindings = opts?.bindings;
    this.fuelBudget = opts?.fuelBudget ?? DEFAULT_REPLICA_FUEL_BUDGET;
    this.maxPending = Math.max(1, opts?.maxPending ?? 64);
  }

  db(): DatalogEngine {
    return this.predicted;
  }

  baseDb(): DatalogEngine {
    return this.confirmed;
  }

  pending(): readonly PendingOptimisticMutation[] {
    return this.pendingList;
  }

  private applyPureOps(
    db: DatalogEngine,
    ops: readonly PureBaseFactOp[]
  ): void {
    for (const op of ops) {
      if (op.kind === "fact") {
        const res = db.assertFact(op.rel, op.args);
        if (res.tag !== "ok") {
          throw new Error(res.tag === "err" ? res.error : "fact failed");
        }
      } else {
        db.retractFact(op.rel, op.args);
      }
    }
  }

  private applyProgram(
    db: DatalogEngine,
    program: unknown,
    pureOps?: readonly PureBaseFactOp[]
  ): void {
    if (pureOps !== undefined) {
      this.applyPureOps(db, pureOps);
      return;
    }
    const seed = createKernel(
      this.bindings === undefined ? undefined : { bindings: this.bindings }
    );
    const state = new KernelState({
      caps: HOST_INTERFACE,
      db,
      fuel: createFuel(this.fuelBudget),
    });
    const out = runEval(liftWireExpr(program), seed.env, state);
    if (out.tag !== "ok") {
      const msg =
        out.tag === "err"
          ? out.error
          : out.tag === "blocked"
            ? `capability blocked (${out.capability})`
            : out.tag === "outOfFuel"
              ? "evaluation fuel budget exhausted"
              : `deferred (${out.reason})`;
      throw new Error(msg);
    }
  }

  private recompute(): void {
    const next = this.confirmed.clone();
    for (const item of this.pendingList) {
      try {
        this.applyProgram(next, item.program, item.pureOps);
      } catch {
        // Ignore speculative conflict during rebase; remote confirmation is authoritative.
      }
    }
    this.predicted = next;
  }

  transact(requestId: string, program: unknown): void {
    if (this.pendingList.length >= this.maxPending) {
      throw new Error("Optimistic overlay pending mutation limit reached.");
    }
    const bindingsShadowPure =
      this.bindings !== undefined &&
      PURE_OP_FORMS.some((k) =>
        Object.hasOwn(this.bindings as Record<string, unknown>, k)
      );
    const pureOps =
      this.fuelBudget >= 1000 && !bindingsShadowPure
        ? parsePureBaseFactOps(program)
        : undefined;
    const staged = this.predicted.clone();
    this.applyProgram(staged, program);
    this.pendingList.push({ program, pureOps, requestId });
    this.predicted = staged;
  }

  advanceBase(confirmedDb: DatalogEngine): void {
    this.confirmed = confirmedDb;
    this.recompute();
  }

  ack(requestId: string, confirmedDb: DatalogEngine): void {
    const idx = this.pendingList.findIndex((p) => p.requestId === requestId);
    if (idx >= 0) {
      this.pendingList.splice(idx, 1);
    }
    this.confirmed = confirmedDb;
    this.recompute();
  }

  abandon(requestId: string): void {
    const idx = this.pendingList.findIndex((p) => p.requestId === requestId);
    if (idx >= 0) {
      this.pendingList.splice(idx, 1);
    }
    this.recompute();
  }

  close(): void {
    this.pendingList.length = 0;
  }
}
