import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { isCatchable, LogicError, steers } from "@/errors/evaluation";
import { LINEAR_EFFECT_OPS, MARKOV_EFFECT_OPS } from "@/logic/calm-kernel";
import {
  CopyOnSnapshotEventLog,
  createEventSourcingCapsule,
  EventSourcingAbortError,
  type EventTransition,
  type ExternalRollbackParticipant,
  replayEvents,
  runEventSourcing,
  runEventSourcingEffect,
  runEventSourcingInfallible,
  verifyTransitionCartesian,
  writeEvent,
} from "@/logic/event-sourcing";
import {
  type EventSourcingLogic,
  replayEvents as journalReplayEvents,
  runEventSourcing as journalRunEventSourcing,
} from "@/logic/journal";

interface AccountState {
  readonly balance: number;
  readonly txCount: number;
}

type AccountEvent =
  | {
      readonly amount: number;
      readonly kind: "deposited";
      readonly version?: number;
    }
  | {
      readonly amount: number;
      readonly kind: "withdrawn";
      readonly version?: number;
    }
  | {
      readonly amount: number;
      readonly kind: "corrupt-halfway";
      readonly version?: number;
    };

interface AccountConfig {
  readonly maxDeposit: number;
  readonly maxWithdrawal: number;
}

const accountTransition: EventTransition<AccountEvent, AccountState, string> = {
  lionProgram: [
    "lambda",
    ["ev", "state"],
    [
      "cond",
      [
        ["=", ["object/get", "ev", "kind"], ["quote", "deposited"]],
        [
          "number/add",
          ["object/get", "state", "balance"],
          ["object/get", "ev", "amount"],
        ],
      ],
      [
        "else",
        [
          "number/subtract",
          ["object/get", "state", "balance"],
          ["object/get", "ev", "amount"],
        ],
      ],
    ],
  ],
  run: (ev, state, abort) => {
    if (ev.kind === "deposited") {
      abort.ensure(ev.amount > 0, () => "non-positive-deposit");
      state.update((s) => ({
        balance: s.balance + ev.amount,
        txCount: s.txCount + 1,
      }));
      return;
    }
    if (ev.kind === "withdrawn") {
      abort.ensure(ev.amount > 0, () => "non-positive-withdrawal");
      abort.ensure(
        state.get().balance >= ev.amount,
        () => "insufficient-balance"
      );
      state.update((s) => ({
        balance: s.balance - ev.amount,
        txCount: s.txCount + 1,
      }));
      return;
    }
    // Mutates state halfway, then fails to test atomic per-transition rollback.
    state.set({ balance: -999_999, txCount: state.get().txCount + 99 });
    if (ev.amount < 0) {
      throw new Error("unexpected-transition-defect");
    }
    abort.fail("aborted-mid-transition");
  },
};

const posAmountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
);
const opSeqArb = Arbitrary.array(
  Arbitrary.all({
    amount: posAmountArb,
    kind: Arbitrary.schema(Schema.Literals(["deposited", "withdrawn"])),
  }),
  { maxLength: 16, minLength: 1 }
);

const expectedBalanceDelta = (events: readonly AccountEvent[]): number =>
  events.reduce((acc, ev) => {
    if (ev.kind === "deposited") {
      return acc + ev.amount;
    }
    if (ev.kind === "withdrawn") {
      return acc - ev.amount;
    }
    return acc;
  }, 0);

describe("capability-mediated EventSourcing capsule", () => {
  it("hides direct State mutation behind StateReader + writeEvent and re-exports cleanly from journal", () => {
    const program: EventSourcingLogic<
      AccountConfig,
      AccountEvent,
      AccountState,
      string,
      number
    > = (ctx) => {
      // Capability mediation: neither stateReader nor capsule nor ctx exposes set/update.
      expect("set" in ctx.stateReader).toBe(false);
      expect("update" in ctx.stateReader).toBe(false);
      expect("set" in ctx.capsule).toBe(false);
      expect("update" in ctx.capsule).toBe(false);

      const maxDeposit = ctx.reader.read((cfg) => cfg.maxDeposit);
      ctx.abort.ensure(maxDeposit >= 40, () => "exceeds-max-deposit");
      ctx.writeEvent({ amount: 40, kind: "deposited" });
      ctx.writeEvent({ amount: 15, kind: "withdrawn" });
      return ctx.stateReader.read((s) => s.balance);
    };

    const res = journalRunEventSourcing(
      { balance: 100, txCount: 0 },
      { maxDeposit: 100, maxWithdrawal: 50 },
      { transition: accountTransition },
      program
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toBe(125);
      expect(res.state).toEqual({ balance: 125, txCount: 2 });
      expect(res.events).toEqual([
        { amount: 40, kind: "deposited" },
        { amount: 15, kind: "withdrawn" },
      ]);
    }
  });

  it("statically gates Transition ASTs against CALM markov and linear ops while allowing pure cartesian ops and quotes", () => {
    const pureCheck = verifyTransitionCartesian([
      "lambda",
      ["ev", "s"],
      [
        "cond",
        [
          ["=", ["object/get", "ev", "tag"], ["quote", ["time/now", "set!"]]],
          1,
        ],
        ["else", ["number/add", ["object/get", "s", "balance"], 1]],
      ],
    ]);
    expect(pureCheck).toEqual({ ok: true, tier: "cartesian", violations: [] });

    for (const markovOp of MARKOV_EFFECT_OPS) {
      const check = verifyTransitionCartesian(["begin", [markovOp]]);
      expect(check.ok).toBe(false);
      expect(check.tier).toBe("markov");
      expect(check.violations).toEqual([{ op: markovOp, tier: "markov" }]);
    }

    for (const linearOp of LINEAR_EFFECT_OPS) {
      const check = verifyTransitionCartesian(["begin", [linearOp, "x", 1]]);
      expect(check.ok).toBe(false);
      expect(check.tier).toBe("linear");
      expect(check.violations).toEqual([{ op: linearOp, tier: "linear" }]);
    }

    expect(() =>
      createEventSourcingCapsule(
        { balance: 0, txCount: 0 },
        {
          transition: {
            lionProgram: ["number/add", ["time/now"], ["set!", "x", 1]],
            run: () => undefined,
          },
        }
      )
    ).toThrow(LogicError);
  });

  it.prop(
    "enforces versioned event schema windows before mutating state or emitting events",
    {
      version: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 6 }))
      ),
    },
    ({ version }) => {
      const versionedTransition: EventTransition<
        AccountEvent,
        AccountState,
        string
      > = {
        ...accountTransition,
        schemaVersion: { max: 3, min: 1 },
      };
      const capsule = createEventSourcingCapsule(
        { balance: 50, txCount: 0 },
        { transition: versionedTransition }
      );

      if (version >= 1 && version <= 3) {
        writeEvent(capsule, { amount: 10, kind: "deposited", version });
        expect(capsule.stateReader.get()).toEqual({ balance: 60, txCount: 1 });
        expect(capsule.events()).toHaveLength(1);
      } else {
        expect(() =>
          writeEvent(capsule, { amount: 10, kind: "deposited", version })
        ).toThrow(LogicError);
        expect(capsule.stateReader.get()).toEqual({ balance: 50, txCount: 0 });
        expect(capsule.events()).toEqual([]);
      }
    }
  );

  it.prop(
    "rolls back half-mutated transitions atomically on both Abort.fail and thrown exceptions without recording the event",
    {
      initial: posAmountArb,
      useDefect: Arbitrary.schema(Schema.Boolean),
    },
    ({ initial, useDefect }) => {
      const capsule = createEventSourcingCapsule(
        { balance: initial, txCount: 0 },
        { transition: accountTransition }
      );

      if (useDefect) {
        expect(() =>
          capsule.writeEvent({ amount: -1, kind: "corrupt-halfway" })
        ).toThrow("unexpected-transition-defect");
      } else {
        const res = capsule.recover(
          () => {
            capsule.writeEvent({ amount: 1, kind: "corrupt-halfway" });
            return "unreachable";
          },
          (err) => err
        );
        expect(res).toBe("aborted-mid-transition");
      }

      expect(capsule.stateReader.get()).toEqual({
        balance: initial,
        txCount: 0,
      });
      expect(capsule.events()).toEqual([]);
    }
  );

  it.prop(
    "silently replays events without emitting them, supports atomicBatch rollback, and matches snapshot-accelerated rehydration",
    {
      deposits: Arbitrary.array(posAmountArb, { maxLength: 12, minLength: 3 }),
      snapshotEvery: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
      ),
    },
    ({ deposits, snapshotEvery }) => {
      const persisted: AccountEvent[] = deposits.map((amount) => ({
        amount,
        kind: "deposited",
      }));

      // 1. Live write with periodic snapshots
      const live = runEventSourcingInfallible<
        undefined,
        AccountEvent,
        AccountState,
        ReturnType<
          typeof createEventSourcingCapsule<AccountEvent, AccountState, never>
        > extends {
          readonly latestSnapshot: () => infer R;
        }
          ? R
          : never
      >(
        { balance: 0, txCount: 0 },
        undefined,
        {
          snapshotEvery,
          transition: {
            run: (ev, state) => {
              state.update((s) => ({
                balance: s.balance + ev.amount,
                txCount: s.txCount + 1,
              }));
            },
          },
        },
        (ctx) => {
          for (const ev of persisted) {
            ctx.writeEvent(ev);
          }
          return ctx.capsule.latestSnapshot();
        }
      );

      expect(live.events).toEqual(persisted);
      expect(live.snapshots.length).toBe(
        Math.floor(deposits.length / snapshotEvery)
      );

      // 2. Silent replay from event 0 leaves emitted log empty while rebuilding identical state
      const rehydrated = createEventSourcingCapsule(
        { balance: 0, txCount: 0 },
        { transition: accountTransition }
      );
      journalReplayEvents(rehydrated, persisted);
      expect(rehydrated.stateReader.get()).toEqual(live.state);
      expect(rehydrated.events()).toEqual([]);

      // 3. Snapshot-accelerated replay replays only tail events after latest snapshot
      const snap = live.value;
      if (snap !== undefined) {
        const fast = createEventSourcingCapsule(
          { balance: 0, txCount: 0 },
          { transition: accountTransition }
        );
        replayEvents(fast, persisted.slice(snap.appliedCount), {
          fromSnapshot: snap,
        });
        expect(fast.stateReader.get()).toEqual(live.state);
        expect(fast.events()).toEqual([]);
      }

      // 4. Atomic batch replay rolls back earlier batch events when a later replayed event fails
      const atomicCapsule = createEventSourcingCapsule(
        { balance: 0, txCount: 0 },
        { transition: accountTransition }
      );
      const outcome = atomicCapsule.recover(
        () => {
          atomicCapsule.replayEvents(
            [
              ...persisted,
              { amount: live.state.balance + 1, kind: "withdrawn" },
            ],
            { atomicBatch: true }
          );
          return "ok";
        },
        (err) => err
      );
      expect(outcome).toBe("insufficient-balance");
      expect(atomicCapsule.stateReader.get()).toEqual({
        balance: 0,
        txCount: 0,
      });
      expect(atomicCapsule.events()).toEqual([]);
    }
  );

  it.prop(
    "preserves state === initial + delta(events) across arbitrary writeEvent, recover, recoverKeepLog, and aliasing external lenses",
    {
      initial: posAmountArb,
      ops: opSeqArb,
    },
    ({ initial, ops }) => {
      const result = runEventSourcing(
        { balance: initial, txCount: 0 },
        { maxDeposit: 1000, maxWithdrawal: 1000 },
        { snapshotEvery: 2, transition: accountTransition },
        (ctx) => {
          let externalAux = 0;
          const externalParticipant: ExternalRollbackParticipant = {
            checkpoint: () => {
              const savedAux = externalAux;
              return () => {
                externalAux = savedAux;
              };
            },
          };

          for (const [idx, op] of ops.entries()) {
            const event: AccountEvent =
              op.kind === "deposited"
                ? { amount: op.amount, kind: "deposited" }
                : { amount: op.amount, kind: "withdrawn" };

            if (idx % 3 === 0) {
              // recover (keepLog = false): rolls back both state and emitted events on failure
              ctx.recover(
                () => {
                  externalAux += 1;
                  ctx.writeEvent(event);
                  if (idx % 2 === 0) {
                    ctx.abort.fail("speculative-rollback");
                  }
                },
                () => undefined,
                externalParticipant
              );
            } else if (idx % 3 === 1) {
              // recoverKeepLog (keepLog = true): keeps both emitted events AND event-produced state,
              // while still rolling back externalAux!
              const auxBefore = externalAux;
              ctx.recoverKeepLog(
                () => {
                  externalAux += 7;
                  ctx.writeEvent(event);
                  ctx.abort.fail("keep-events-after-step");
                },
                () => undefined,
                externalParticipant
              );
              expect(externalAux).toBe(auxBefore);
            } else {
              // Normal recover wrapping guarded withdrawal
              ctx.recover(
                () => {
                  ctx.writeEvent(event);
                },
                () => undefined
              );
            }

            // State-equals-log invariant MUST hold after every single step!
            expect(ctx.stateReader.get().balance).toBe(
              initial + expectedBalanceDelta(ctx.capsule.events())
            );
            expect(ctx.stateReader.get().txCount).toBe(
              ctx.capsule.events().length
            );
          }

          return ctx.stateReader.get().balance;
        }
      );

      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.state.balance).toBe(
          initial + expectedBalanceDelta(result.events)
        );
        expect(result.state.txCount).toBe(result.events.length);
      }
    }
  );

  it("enforces dual-checkpoint recoverSome semantics and rolls back on uncaught non-abort exceptions", () => {
    const capsule = createEventSourcingCapsule(
      { balance: 100, txCount: 0 },
      { transition: accountTransition }
    );

    // 1. Unmatched error in inner recoverSome restores post-failure state & events
    // so outer recoverKeepLog STILL preserves the failed inner block's emitted events!
    const outerHandled = capsule.recoverKeepLog<string>(
      () =>
        capsule.recoverSome<string>(
          () => {
            capsule.writeEvent({ amount: 25, kind: "deposited" });
            return capsule.abort.fail("unmatched-error");
          },
          (err) => {
            // Handler guard sees rolled-back state (100, 0 events) because inner keepLog = false
            expect(capsule.stateReader.get()).toEqual({
              balance: 100,
              txCount: 0,
            });
            expect(capsule.events()).toEqual([]);
            return err === "matched-error"
              ? { handled: true, value: "inner-handled" }
              : { handled: false };
          },
          false
        ),
      (err) => `outer:${err}`
    );

    expect(outerHandled).toBe("outer:unmatched-error");
    expect(capsule.stateReader.get()).toEqual({ balance: 125, txCount: 1 });
    expect(capsule.events()).toEqual([{ amount: 25, kind: "deposited" }]);

    // 2. Matched error in recoverSome(keepLog = false) rolls back state & log and runs handler on restored state
    const matchedRes = capsule.recoverSome<string>(
      () => {
        capsule.writeEvent({ amount: 10, kind: "deposited" });
        return capsule.abort.fail("recoverable");
      },
      (err) => {
        expect(capsule.stateReader.get()).toEqual({ balance: 125, txCount: 1 });
        expect(capsule.events()).toHaveLength(1);
        return err === "recoverable"
          ? { handled: true, value: "handled-cleanly" }
          : { handled: false };
      },
      false
    );
    expect(matchedRes).toBe("handled-cleanly");
    expect(capsule.stateReader.get()).toEqual({ balance: 125, txCount: 1 });

    // 3. Uncaught non-abort exception inside recover / recoverKeepLog STILL rolls back dirty state & log!
    expect(() =>
      capsule.recoverKeepLog(
        () => {
          capsule.writeEvent({ amount: 50, kind: "deposited" });
          throw new TypeError("unexpected-runtime-crash");
        },
        () => "should-not-catch-defect"
      )
    ).toThrow(TypeError);
    expect(capsule.stateReader.get()).toEqual({ balance: 125, txCount: 1 });
    expect(capsule.events()).toHaveLength(1);
  });

  it.prop(
    "CopyOnSnapshotEventLog preserves shared immutable snapshots in O(1) rollback across nested checkpoints",
    {
      prefix: Arbitrary.array(posAmountArb, { maxLength: 8, minLength: 1 }),
      branchA: Arbitrary.array(posAmountArb, { maxLength: 5, minLength: 1 }),
      branchB: Arbitrary.array(posAmountArb, { maxLength: 5, minLength: 1 }),
    },
    ({ branchA, branchB, prefix }) => {
      const log = new CopyOnSnapshotEventLog<number>();
      for (const x of prefix) {
        log.write(x);
      }
      const snap1 = log.snapshot();
      expect(snap1).toEqual(prefix);

      for (const x of branchA) {
        log.write(x);
      }
      expect(log.events()).toEqual([...prefix, ...branchA]);
      expect(log.size).toBe(prefix.length + branchA.length);
      // Previously captured snapshot must remain untouched!
      expect(snap1).toEqual(prefix);

      log.rollback(snap1);
      expect(log.events()).toEqual(prefix);

      for (const x of branchB) {
        log.write(x);
      }
      expect(log.events()).toEqual([...prefix, ...branchB]);
    }
  );

  it.effect.prop(
    "runEventSourcingEffect surfaces EventSourcingAbortError, LogicError, and preserves non-catchable steering signals",
    {
      deposit: posAmountArb,
      withdraw: posAmountArb,
    },
    ({ deposit, withdraw }) =>
      Effect.gen(function* () {
        const okExit = yield* Effect.exit(
          runEventSourcingEffect(
            { balance: 0, txCount: 0 },
            undefined,
            { transition: accountTransition },
            (ctx) => {
              ctx.writeEvent({ amount: deposit, kind: "deposited" });
              ctx.writeEvent({ amount: withdraw, kind: "withdrawn" });
              return ctx.stateReader.get().balance;
            }
          )
        );

        if (deposit >= withdraw) {
          expect(Exit.isSuccess(okExit)).toBe(true);
          if (Exit.isSuccess(okExit)) {
            expect(okExit.value.state.balance).toBe(deposit - withdraw);
            expect(okExit.value.events).toHaveLength(2);
          }
        } else {
          expect(Exit.isFailure(okExit)).toBe(true);
          if (Exit.isFailure(okExit)) {
            const err = okExit.cause.reasons[0];
            expect(err?._tag).toBe("Fail");
            if (err?._tag === "Fail") {
              expect(err.error).toBeInstanceOf(EventSourcingAbortError);
              expect(
                (err.error as EventSourcingAbortError<string>).abortValue
              ).toBe("insufficient-balance");
            }
          }
        }

        // Steering / sandbox limit signals (!isCatchable) must pass through untouched
        const steeringSignal = steers(
          new LogicError({ message: "sandbox-step-limit" })
        );
        expect(isCatchable(steeringSignal)).toBe(false);
        const steeredExit = yield* Effect.exit(
          runEventSourcingEffect(
            { balance: 10, txCount: 0 },
            undefined,
            { transition: accountTransition },
            (ctx) => {
              ctx.writeEvent({ amount: 5, kind: "deposited" });
              throw steeringSignal;
            }
          )
        );
        expect(Exit.isFailure(steeredExit)).toBe(true);
        if (Exit.isFailure(steeredExit)) {
          const reason = steeredExit.cause.reasons[0];
          expect(reason?._tag).toBe("Fail");
          if (reason?._tag === "Fail") {
            expect(reason.error).toBe(steeringSignal);
            expect(isCatchable(reason.error)).toBe(false);
          }
        }
      })
  );

  it("rejects non-positive snapshotEvery configuration with LogicError", () => {
    expect(() =>
      createEventSourcingCapsule(
        { balance: 0, txCount: 0 },
        { snapshotEvery: 0, transition: accountTransition }
      )
    ).toThrow(LogicError);
  });
});
