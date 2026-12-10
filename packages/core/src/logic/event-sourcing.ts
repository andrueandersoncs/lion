/**
 * Capability-mediated EventSourcing aggregate capsule hiding direct State mutation behind StateReader + writeEvent through pure cartesian Transitions with O(1) copy-on-snapshot event logs, atomic rollback, silent replayEvents, periodic snapshots, and coupled recoverKeepLog / dual-checkpoint recoverSome semantics.
 */

import { Effect } from "effect";
import { isCatchable, LogicError } from "@/errors/evaluation";
import { type EffectTier, joinEffectTiers } from "@/logic/calm-kernel";
import {
  classifyTransitionOpTier,
  isCartesianTransitionTier,
  isEventSchemaVersionSupported,
  isEventSourcingOpPermitted,
  isValidSnapshotInterval,
  shouldEmitEventSnapshot,
  shouldRestoreEventStateOnRollback,
} from "@/logic/event-sourcing-kernel";
import { proofSpecLogicError } from "@/logic/solver";

export interface StateReader<S> {
  readonly get: () => S;
  readonly read: <A>(selector: (state: S) => A) => A;
}

export interface StateCell<S> {
  readonly get: () => S;
  readonly set: (next: S) => void;
  readonly update: (fn: (current: S) => S) => void;
}

export interface ReaderCapability<R> {
  readonly read: <A>(selector: (env: R) => A) => A;
  readonly value: () => R;
}

export interface AbortCapability<Err> {
  readonly ensure: (condition: boolean, error: () => Err) => void;
  readonly fail: (error: Err) => never;
}

export interface EventSchemaVersionRange {
  readonly max: number;
  readonly min: number;
}

export interface TransitionEffectViolation {
  readonly op: string;
  readonly tier: EffectTier;
}

export interface TransitionValidationResult {
  readonly ok: boolean;
  readonly tier: EffectTier;
  readonly violations: readonly TransitionEffectViolation[];
}

export interface EventTransition<Ev, S, Err> {
  readonly lionProgram?: unknown;
  readonly run: (
    event: Ev,
    state: StateCell<S>,
    abort: AbortCapability<Err>
  ) => void;
  readonly schemaVersion?: EventSchemaVersionRange;
}

export interface EventSnapshot<S> {
  readonly appliedCount: number;
  readonly state: S;
}

export interface ReplayEventsOptions<S> {
  readonly atomicBatch?: boolean;
  readonly fromSnapshot?: EventSnapshot<S>;
}

export interface ExternalRollbackParticipant {
  readonly checkpoint: () => (keepLog: boolean) => void;
}

export interface EventSourcingCheckpoint {
  readonly restore: (keepLog: boolean) => void;
}

export interface EventSourcingRunOptions<Ev, S, Err> {
  readonly initialSnapshot?: EventSnapshot<S>;
  readonly snapshotEvery?: number;
  readonly transition: EventTransition<Ev, S, Err>;
  readonly verifyCartesian?: boolean;
}

export interface EventSourcingCapsule<Ev, S, Err> {
  readonly abort: AbortCapability<Err>;
  readonly checkpoint: (
    external?: ExternalRollbackParticipant
  ) => EventSourcingCheckpoint;
  readonly events: () => readonly Ev[];
  readonly latestSnapshot: () => EventSnapshot<S> | undefined;
  readonly recover: <A>(
    body: () => A,
    onAbort: (error: Err) => A,
    external?: ExternalRollbackParticipant
  ) => A;
  readonly recoverKeepLog: <A>(
    body: () => A,
    onAbort: (error: Err) => A,
    external?: ExternalRollbackParticipant
  ) => A;
  readonly recoverSome: <A>(
    body: () => A,
    onAbort: (error: Err) => RecoverSomeMatch<A>,
    keepLog?: boolean,
    external?: ExternalRollbackParticipant
  ) => A;
  readonly replayEvents: (
    events: Iterable<Ev>,
    options?: ReplayEventsOptions<S>
  ) => void;
  readonly snapshots: () => readonly EventSnapshot<S>[];
  readonly stateReader: StateReader<S>;
  readonly writeEvent: (
    event: Ev,
    overrideTransition?: EventTransition<Ev, S, Err>
  ) => void;
}

export interface EventSourcingContext<R, Ev, S, Err> {
  readonly abort: AbortCapability<Err>;
  readonly capsule: EventSourcingCapsule<Ev, S, Err>;
  readonly reader: ReaderCapability<R>;
  readonly recover: <A>(
    body: () => A,
    onAbort: (error: Err) => A,
    external?: ExternalRollbackParticipant
  ) => A;
  readonly recoverKeepLog: <A>(
    body: () => A,
    onAbort: (error: Err) => A,
    external?: ExternalRollbackParticipant
  ) => A;
  readonly recoverSome: <A>(
    body: () => A,
    onAbort: (error: Err) => RecoverSomeMatch<A>,
    keepLog?: boolean,
    external?: ExternalRollbackParticipant
  ) => A;
  readonly replayEvents: (
    events: Iterable<Ev>,
    options?: ReplayEventsOptions<S>
  ) => void;
  readonly stateReader: StateReader<S>;
  readonly writeEvent: (
    event: Ev,
    overrideTransition?: EventTransition<Ev, S, Err>
  ) => void;
}

export interface EventSourcingSuccess<Ev, S, A> {
  readonly events: readonly Ev[];
  readonly ok: true;
  readonly snapshots: readonly EventSnapshot<S>[];
  readonly state: S;
  readonly value: A;
}

export interface EventSourcingFailure<Err> {
  readonly error: Err;
  readonly ok: false;
}

export type RecoverSomeMatch<A> =
  | { readonly handled: true; readonly value: A }
  | { readonly handled: false };

export type EventSourcingLogic<R, Ev, S, Err, A> = (
  ctx: EventSourcingContext<R, Ev, S, Err>
) => A;

export type EventSourcingResult<Ev, S, Err, A> =
  | EventSourcingSuccess<Ev, S, A>
  | EventSourcingFailure<Err>;

/** Internal per-capsule abort control signal token preventing cross-capsule abort leakage. */
class AbortSignalToken {
  readonly token: symbol;

  readonly error: unknown;

  constructor(token: symbol, error: unknown) {
    this.token = token;
    this.error = error;
  }
}

/** Typed Effect error wrapping an unhandled EventSourcing Abort payload. */
export class EventSourcingAbortError<Err = unknown> extends Error {
  readonly _tag = "EventSourcingAbortError";

  readonly abortValue: Err;

  constructor(abortValue: Err) {
    super(`EventSourcing aborted: ${String(abortValue)}`);
    this.name = "EventSourcingAbortError";
    this.abortValue = abortValue;
  }
}

/** Copy-on-snapshot event log using a shared immutable frozen prefix plus a mutable pending buffer for O(1) rollback across nested checkpoints. */
export class CopyOnSnapshotEventLog<Ev> {
  private frozen: readonly Ev[] = [];

  private pending: Ev[] = [];

  /** Appends a single event in O(1) to the mutable pending buffer. */
  write(event: Ev): void {
    this.pending.push(event);
  }

  /** Freezes pending events into the shared immutable prefix in O(|pending|) and returns an O(1) rollback handle. */
  snapshot(): readonly Ev[] {
    if (this.pending.length > 0) {
      this.frozen = [...this.frozen, ...this.pending];
      this.pending = [];
    }
    return this.frozen;
  }

  /** Restores the log to a previously captured snapshot handle in O(1). */
  rollback(to: readonly Ev[]): void {
    this.frozen = to;
    this.pending = [];
  }

  /** Materializes all currently recorded events in write order. */
  events(): readonly Ev[] {
    if (this.pending.length === 0) {
      return this.frozen;
    }
    return [...this.frozen, ...this.pending];
  }

  /** Total number of recorded events. */
  get size(): number {
    return this.frozen.length + this.pending.length;
  }
}

const eventSourcingError = (kind: string, detail: string): LogicError =>
  proofSpecLogicError("event-sourcing", kind, detail);

const isAbortSignalFor = (
  thrown: unknown,
  token: symbol
): thrown is AbortSignalToken =>
  thrown instanceof AbortSignalToken && thrown.token === token;

const scanTransitionAst = (
  node: unknown,
  violations: TransitionEffectViolation[],
  seen: Set<string>
): EffectTier => {
  if (Array.isArray(node)) {
    if (node.length === 0) {
      return "cartesian";
    }
    const head = node[0];
    if (head === "quote") {
      return "cartesian";
    }
    let tier: EffectTier = "cartesian";
    if (typeof head === "string") {
      if (!isEventSourcingOpPermitted(head)) {
        const opTier = classifyTransitionOpTier(head);
        tier = joinEffectTiers(tier, opTier);
        const dedupKey = `${head}:${opTier}`;
        if (!seen.has(dedupKey)) {
          seen.add(dedupKey);
          violations.push({ op: head, tier: opTier });
        }
      }
    } else {
      tier = joinEffectTiers(tier, scanTransitionAst(head, violations, seen));
    }
    for (let i = 1; i < node.length; i += 1) {
      tier = joinEffectTiers(
        tier,
        scanTransitionAst(node[i], violations, seen)
      );
    }
    return tier;
  }
  if (typeof node === "object" && node !== null) {
    let tier: EffectTier = "cartesian";
    for (const val of Object.values(node as Record<string, unknown>)) {
      tier = joinEffectTiers(tier, scanTransitionAst(val, violations, seen));
    }
    return tier;
  }
  return "cartesian";
};

/** Statically verifies that a Lion Transition AST uses only pure deterministic (`cartesian`) operators, rejecting `markov` (`time/now`, `math/random`, `ask`, `opaque-host`) and `linear` (`set!`, `fact`, `retract`, `console/log`) ops via `calm-kernel`. */
export const verifyTransitionCartesian = (
  expression: unknown
): TransitionValidationResult => {
  const violations: TransitionEffectViolation[] = [];
  const seen = new Set<string>();
  const tier = scanTransitionAst(expression, violations, seen);
  return { ok: isCartesianTransitionTier(tier), tier, violations };
};

const assertTransitionCartesian = <Ev, S, Err>(
  transition: EventTransition<Ev, S, Err>,
  verifyCartesian: boolean
): void => {
  if (!verifyCartesian || transition.lionProgram === undefined) {
    return;
  }
  const check = verifyTransitionCartesian(transition.lionProgram);
  if (!check.ok) {
    const detail = check.violations
      .map((v) => `${v.op} (${v.tier})`)
      .join(", ");
    {
      const msg = `non-cartesian: ${detail}`;
      throw eventSourcingError("transition", msg);
    }
  }
};

const assertEventSchemaVersion = (
  event: unknown,
  range: EventSchemaVersionRange | undefined
): void => {
  if (range === undefined) {
    return;
  }
  const record =
    typeof event === "object" && event !== null
      ? (event as Readonly<Record<string, unknown>>)
      : undefined;
  const rawVersion = record?.["schemaVersion"] ?? record?.["version"];
  if (
    typeof rawVersion !== "number" ||
    !Number.isInteger(rawVersion) ||
    !isEventSchemaVersionSupported(rawVersion, range.min, range.max)
  ) {
    const msg = `version=${String(rawVersion)} range=[${range.min}..${range.max}]`;
    throw eventSourcingError("schema-version", msg);
  }
};

/** Creates a capability-mediated EventSourcing capsule hiding direct State mutation behind StateReader + writeEvent through pure cartesian Transitions with atomic rollback, silent replayEvents, periodic snapshots, and coupled recoverKeepLog / dual-checkpoint recoverSome semantics. */
export const createEventSourcingCapsule = <Ev, S, Err>(
  initialState: S,
  options: EventSourcingRunOptions<Ev, S, Err>
): EventSourcingCapsule<Ev, S, Err> => {
  const verifyCartesian = options.verifyCartesian !== false;
  assertTransitionCartesian(options.transition, verifyCartesian);
  const snapshotEvery = options.snapshotEvery ?? 0;
  if (
    options.snapshotEvery !== undefined &&
    !isValidSnapshotInterval(snapshotEvery)
  ) {
    const msg = `snapshotEvery=${snapshotEvery}`;
    throw eventSourcingError("snapshot-interval", msg);
  }
  const abortToken = Symbol("EventSourcingAbort");
  const log = new CopyOnSnapshotEventLog<Ev>();
  let currentState: S =
    options.initialSnapshot === undefined
      ? initialState
      : options.initialSnapshot.state;
  let appliedCount: number =
    options.initialSnapshot === undefined
      ? 0
      : options.initialSnapshot.appliedCount;
  const recordedSnapshots: EventSnapshot<S>[] =
    options.initialSnapshot === undefined ? [] : [options.initialSnapshot];
  const stateReader: StateReader<S> = {
    get: () => currentState,
    read: <A>(selector: (state: S) => A): A => selector(currentState),
  };
  const transitionCell: StateCell<S> = {
    get: () => currentState,
    set: (next: S) => {
      currentState = next;
    },
    update: (fn: (current: S) => S) => {
      currentState = fn(currentState);
    },
  };
  const abort: AbortCapability<Err> = {
    ensure: (condition: boolean, error: () => Err) => {
      if (!condition) {
        throw new AbortSignalToken(abortToken, error());
      }
    },
    fail: (error: Err) => {
      throw new AbortSignalToken(abortToken, error);
    },
  };
  const maybeRecordSnapshot = () => {
    if (shouldEmitEventSnapshot(appliedCount, snapshotEvery)) {
      recordedSnapshots.push({ appliedCount, state: currentState });
    }
  };
  const applyTransition = (
    event: Ev,
    transition: EventTransition<Ev, S, Err>
  ) => {
    assertEventSchemaVersion(event, transition.schemaVersion);
    const before = currentState;
    let completed = false;
    try {
      transition.run(event, transitionCell, abort);
      completed = true;
    } finally {
      if (!completed) {
        currentState = before;
      }
    }
    appliedCount += 1;
    return maybeRecordSnapshot();
  };
  const writeEventFn = (
    event: Ev,
    overrideTransition?: EventTransition<Ev, S, Err>
  ) => {
    const activeTransition = overrideTransition ?? options.transition;
    if (overrideTransition !== undefined) {
      assertTransitionCartesian(overrideTransition, verifyCartesian);
    }
    applyTransition(event, activeTransition);
    return log.write(event);
  };
  const checkpoint = (external?: ExternalRollbackParticipant) => {
    const savedState = currentState;
    const savedLog = log.snapshot();
    const savedApplied = appliedCount;
    const savedSnapshotsLen = recordedSnapshots.length;
    const restoreExternal = external?.checkpoint();
    return {
      restore: (keepLog: boolean) => {
        const producedState = currentState;
        if (restoreExternal !== undefined) {
          restoreExternal(keepLog);
        }
        if (shouldRestoreEventStateOnRollback(keepLog)) {
          currentState = savedState;
          log.rollback(savedLog);
          appliedCount = savedApplied;
          recordedSnapshots.length = savedSnapshotsLen;
        } else {
          currentState = producedState;
        }
      },
    };
  };
  const replayEventsFn = (
    events: Iterable<Ev>,
    replayOptions?: ReplayEventsOptions<S>
  ) => {
    const batchCp =
      replayOptions?.atomicBatch === true ? checkpoint() : undefined;
    let batchCompleted = false;
    try {
      const snap = replayOptions?.fromSnapshot;
      if (snap !== undefined) {
        currentState = snap.state;
        appliedCount = snap.appliedCount;
      }
      for (const ev of events) {
        applyTransition(ev, options.transition);
      }
      batchCompleted = true;
    } finally {
      if (!batchCompleted && batchCp !== undefined) {
        batchCp.restore(false);
      }
    }
  };
  const runRecover = <A>(
    body: () => A,
    onAbort: (error: Err) => A,
    keepLog: boolean,
    external?: ExternalRollbackParticipant
  ): A => {
    const cp = checkpoint(external);
    let settled = false;
    try {
      const value = body();
      settled = true;
      return value;
    } catch (thrown) {
      if (isAbortSignalFor(thrown, abortToken)) {
        cp.restore(keepLog);
        settled = true;
        return onAbort(thrown.error as Err);
      }
      throw thrown;
    } finally {
      if (!settled) {
        cp.restore(false);
      }
    }
  };
  const recoverSome = <A>(
    body: () => A,
    onAbort: (error: Err) => RecoverSomeMatch<A>,
    keepLog = false,
    external?: ExternalRollbackParticipant
  ): A => {
    const cpBefore = checkpoint(external);
    let settled = false;
    try {
      const value = body();
      settled = true;
      return value;
    } catch (thrown) {
      if (isAbortSignalFor(thrown, abortToken)) {
        const cpFailed = checkpoint(external);
        cpBefore.restore(keepLog);
        const matched = onAbort(thrown.error as Err);
        if (matched.handled) {
          settled = true;
          return matched.value;
        }
        cpFailed.restore(false);
        settled = true;
        throw thrown;
      }
      throw thrown;
    } finally {
      if (!settled) {
        cpBefore.restore(false);
      }
    }
  };
  return {
    abort,
    checkpoint,
    events: () => log.events(),
    latestSnapshot: () =>
      recordedSnapshots.length === 0
        ? undefined
        : recordedSnapshots[recordedSnapshots.length - 1],
    recover: <A>(
      body: () => A,
      onAbort: (error: Err) => A,
      external?: ExternalRollbackParticipant
    ): A => runRecover(body, onAbort, false, external),
    recoverKeepLog: <A>(
      body: () => A,
      onAbort: (error: Err) => A,
      external?: ExternalRollbackParticipant
    ): A => runRecover(body, onAbort, true, external),
    recoverSome,
    replayEvents: replayEventsFn,
    snapshots: () => [...recordedSnapshots],
    stateReader,
    writeEvent: writeEventFn,
  };
};

/** Applies the transition for `event` atomically on `capsule` and appends `event` to the emitted event log iff the transition completes. */
export const writeEvent = <Ev, S, Err>(
  capsule: EventSourcingCapsule<Ev, S, Err>,
  event: Ev,
  overrideTransition?: EventTransition<Ev, S, Err>
): void => capsule.writeEvent(event, overrideTransition);

/** Silently replays persisted events through `capsule`'s transition to rehydrate state without recording them in the emitted event log. */
export const replayEvents = <Ev, S, Err>(
  capsule: EventSourcingCapsule<Ev, S, Err>,
  events: Iterable<Ev>,
  options?: ReplayEventsOptions<S>
): void => capsule.replayEvents(events, options);

/** Runs a capability-mediated `EventSourcingLogic` program exposing only `Reader`, `StateReader`, `Abort`, and `writeEvent`/`replayEvents`/`recover*` — withholding direct `State` mutation. */
export const runEventSourcing = <R, Ev, S, Err, A>(
  initialState: S,
  env: R,
  options: EventSourcingRunOptions<Ev, S, Err>,
  program: EventSourcingLogic<R, Ev, S, Err, A>
): EventSourcingResult<Ev, S, Err, A> => {
  const capsule = createEventSourcingCapsule(initialState, options);
  const reader: ReaderCapability<R> = {
    read: <B>(selector: (value: R) => B): B => selector(env),
    value: () => env,
  };
  const ctx: EventSourcingContext<R, Ev, S, Err> = {
    abort: capsule.abort,
    capsule,
    reader,
    recover: capsule.recover,
    recoverKeepLog: capsule.recoverKeepLog,
    recoverSome: capsule.recoverSome,
    replayEvents: capsule.replayEvents,
    stateReader: capsule.stateReader,
    writeEvent: capsule.writeEvent,
  };
  return capsule.recover(
    () => {
      const value = program(ctx);
      return {
        events: capsule.events(),
        ok: true,
        snapshots: capsule.snapshots(),
        state: capsule.stateReader.get(),
        value,
      } as EventSourcingResult<Ev, S, Err, A>;
    },
    (error) => ({ error, ok: false }) as EventSourcingResult<Ev, S, Err, A>
  );
};

/** Runs an infallible (`Err = never`) capability-mediated `EventSourcingLogic` program and directly returns `{ events, state, value, snapshots }`. */
export const runEventSourcingInfallible = <R, Ev, S, A>(
  initialState: S,
  env: R,
  options: EventSourcingRunOptions<Ev, S, never>,
  program: EventSourcingLogic<R, Ev, S, never, A>
): Omit<EventSourcingSuccess<Ev, S, A>, "ok"> => {
  const result = runEventSourcing(initialState, env, options, program);
  if (!result.ok) {
    const msg = "unexpected-abort";
    throw eventSourcingError("infallible", msg);
  }
  return {
    events: result.events,
    snapshots: result.snapshots,
    state: result.state,
    value: result.value,
  };
};

/** Runs a capability-mediated `EventSourcingLogic` program inside Effect, surfacing typed aborts as `EventSourcingAbortError` and contract violations as `LogicError` while preserving non-catchable Lion steering / sandbox signals (`!isCatchable`). */
export const runEventSourcingEffect = <R, Ev, S, Err, A>(
  initialState: S,
  env: R,
  options: EventSourcingRunOptions<Ev, S, Err>,
  program: EventSourcingLogic<R, Ev, S, Err, A>
): Effect.Effect<
  Omit<EventSourcingSuccess<Ev, S, A>, "ok">,
  LogicError | EventSourcingAbortError<Err>
> =>
  Effect.suspend(
    (): Effect.Effect<
      Omit<EventSourcingSuccess<Ev, S, A>, "ok">,
      LogicError | EventSourcingAbortError<Err>
    > => {
      try {
        const res = runEventSourcing(initialState, env, options, program);
        if (!res.ok) {
          return Effect.fail(new EventSourcingAbortError<Err>(res.error));
        }
        return Effect.succeed({
          events: res.events,
          snapshots: res.snapshots,
          state: res.state,
          value: res.value,
        });
      } catch (thrown) {
        if (!isCatchable(thrown)) {
          return Effect.fail(thrown as LogicError);
        }
        if (thrown instanceof LogicError) {
          return Effect.fail(thrown);
        }
        return Effect.die(thrown);
      }
    }
  );
