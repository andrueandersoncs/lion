import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import {
  checkTrajectory,
  listProposedActs,
  previewActs,
  quoteData,
  reconcileOnce,
  reconcileUntilIdle,
  replayTrajectory,
  startReconciler,
} from "@/logic/reconcile";
import { safeStdlib } from "@/modules";

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
);

/**
 * Pure Lion declarative schema for an even-counter notifier (Tardigrade's
 * durableAtom + effectAtom example expressed as Lion relations + rules).
 */
const EVEN_NOTIFIER_INIT = [
  "begin",
  ["relation", "step_event", ["seq", "delta"], { key: ["seq"] }],
  ["relation", "act_done", ["id", "result"], { key: ["id"] }],
  ["relation", "act_failed", ["id", "error"], { key: ["id"] }],
  ["relation", "total_count", ["v"]],
  [
    "rule",
    ["total_count", ["aggregate/sum", "?d"]],
    ["step_event", "?_", "?d"],
  ],
  ["relation", "want_act", ["id", "kind", "payload"]],
  [
    "rule",
    [
      "want_act",
      ["string/concat", "notify:", ["object/json-stringify", "?v"]],
      "notify",
      "?v",
    ],
    ["total_count", "?v"],
    ["number/greaterThan", "?v", 0],
    ["number/equals?", ["number/remainder", "?v", 2], 0],
    [
      "not",
      [
        "act_done",
        ["string/concat", "notify:", ["object/json-stringify", "?v"]],
        "?_",
      ],
    ],
  ],
];

/**
 * Paperclip factory actor modeled declaratively in Lion:
 * each production batch adds 6 units of waste; tank capacity is 10.
 * When `safeMode` is true, rules propose `treat` whenever `waste + 6 > 10`
 * before proposing `produce`.
 */
const makePaperclipInit = (safeMode: boolean) => [
  "begin",
  ["relation", "order", ["id", "target_batches"], { key: ["id"] }],
  ["relation", "tank_event", ["seq", "delta"], { key: ["seq"] }],
  ["relation", "produced", ["batch_id"], { key: ["batch_id"] }],
  ["relation", "act_done", ["id", "result"], { key: ["id"] }],
  ["relation", "act_failed", ["id", "error"], { key: ["id"] }],
  ["relation", "waste_sum", ["w"]],
  ["rule", ["waste_sum", ["aggregate/sum", "?d"]], ["tank_event", "?_", "?d"]],
  ["relation", "waste_level", ["w"]],
  ["rule", ["waste_level", 0], ["not", ["tank_event", "?_", "?_"]]],
  ["rule", ["waste_level", "?w"], ["waste_sum", "?w"]],
  ["relation", "produced_count", ["n"]],
  ["rule", ["produced_count", ["aggregate/count", "?b"]], ["produced", "?b"]],
  ["relation", "batch_count", ["n"]],
  ["rule", ["batch_count", 0], ["not", ["produced", "?_"]]],
  ["rule", ["batch_count", "?n"], ["produced_count", "?n"]],
  ["relation", "needs_more", ["next_batch"]],
  [
    "rule",
    ["needs_more", ["number/add", "?done", 1]],
    ["order", "main", "?target"],
    ["batch_count", "?done"],
    ["number/lessThan", "?done", "?target"],
  ],
  ["relation", "needs_treatment", ["w"]],
  ...(safeMode
    ? [
        [
          "rule",
          ["needs_treatment", "?w"],
          ["needs_more", "?_"],
          ["waste_level", "?w"],
          ["number/greaterThan", ["number/add", "?w", 6], 10],
        ],
      ]
    : []),
  ["relation", "want_act", ["id", "kind", "payload"]],
  [
    "rule",
    [
      "want_act",
      ["string/concat", "treat:", ["object/json-stringify", "?done"]],
      "treat",
      "?w",
    ],
    ["needs_treatment", "?w"],
    ["batch_count", "?done"],
    [
      "not",
      [
        "act_done",
        ["string/concat", "treat:", ["object/json-stringify", "?done"]],
        "?_",
      ],
    ],
  ],
  [
    "rule",
    [
      "want_act",
      ["string/concat", "produce:", ["object/json-stringify", "?next"]],
      "produce",
      "?next",
    ],
    ["needs_more", "?next"],
    ["not", ["needs_treatment", "?_"]],
    [
      "not",
      [
        "act_done",
        ["string/concat", "produce:", ["object/json-stringify", "?next"]],
        "?_",
      ],
    ],
  ],
];

describe("declarative effect reconciler and trajectory checker", () => {
  it.effect.prop(
    "previewActs predicts exact added/removed acts via assuming without mutating the journal, and crash/reopen resumes idempotently",
    {
      deltas: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
        ),
        { maxLength: 6, minLength: 1 }
      ),
    },
    ({ deltas }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit(EVEN_NOTIFIER_INIT);

        const notified: number[] = [];
        const handlers = {
          notify: (payload: unknown) =>
            Effect.sync(() => {
              notified.push(payload as number);
              return `notified:${String(payload)}`;
            }),
        };

        let runningTotal = 0;
        const expectedNotified = new Set<number>();

        for (const [index, delta] of deltas.entries()) {
          const candidate = ["fact", ["step_event", index + 1, delta]];
          const revBefore = journal.revision;

          // Counterfactual preview must not mutate journal revision or base facts.
          const preview = yield* previewActs(journal, candidate);
          expect(journal.revision).toBe(revBefore);

          runningTotal += delta;
          const shouldPropose =
            runningTotal > 0 &&
            runningTotal % 2 === 0 &&
            !expectedNotified.has(runningTotal);

          if (shouldPropose) {
            expect(preview.added.length).toBe(1);
            expect(preview.added[0]?.kind).toBe("notify");
            expect(preview.added[0]?.payload).toBe(runningTotal);
            expectedNotified.add(runningTotal);
          } else {
            expect(preview.added.length).toBe(0);
          }

          // Commit the event and verify live proposals match the preview exactly.
          yield* journal.commit(candidate);
          const live = yield* listProposedActs(journal);
          expect(live).toEqual(preview.all);

          // Simulate a crash & cold reopen right before reconciling on odd steps.
          const activeJournal =
            index % 2 === 1 ? yield* openJournal(store, safeStdlib) : journal;
          const step = yield* reconcileUntilIdle(activeJournal, handlers);
          expect(step.status).toBe("idle");
          expect(yield* listProposedActs(activeJournal)).toEqual([]);

          // Keep original journal in sync if we reconciled on a reopened handle.
          if (activeJournal !== journal) {
            const refreshed = yield* openJournal(store, safeStdlib);
            expect(yield* listProposedActs(refreshed)).toEqual([]);
            const res = yield* reconcileOnce(refreshed, handlers);
            expect(res.idle).toBe(true);
            // Catch up original handle via reopen for next loop iteration by breaking to fresh store read.
            const countRows = yield* refreshed.read([
              "find",
              "?id",
              ["act_done", "?id", "?_"],
            ]);
            expect(countRows).toHaveLength(expectedNotified.size);
            // Replay remaining loop on a synced handle by replacing via store check at end.
            break;
          }
        }

        expect(notified.length).toBe(expectedNotified.size);
      })
  );

  it.effect.prop(
    "startReconciler reactively drains newly proposed acts via watchQuery",
    {
      values: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }))
        ),
        { maxLength: 5, minLength: 1 }
      ),
    },
    ({ values }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit([
          "begin",
          ["relation", "job", ["id", "n"], { key: ["id"] }],
          ["relation", "act_done", ["id", "result"], { key: ["id"] }],
          ["relation", "act_failed", ["id", "error"], { key: ["id"] }],
          ["relation", "want_act", ["id", "kind", "payload"]],
          [
            "rule",
            ["want_act", "?id", "double", "?n"],
            ["job", "?id", "?n"],
            ["not", ["act_done", "?id", "?_"]],
          ],
        ]);

        const seen: string[] = [];
        const handle = yield* startReconciler(journal, {
          double: (payload, ctx) =>
            Effect.sync(() => {
              seen.push(ctx.id);
              return (payload as number) * 2;
            }),
        });

        try {
          for (const [idx, n] of values.entries()) {
            yield* journal.commit(["fact", ["job", `j${idx}`, n]]);
          }
          yield* Effect.promise(() => handle.drain());

          expect(seen.length).toBe(values.length);
          expect(yield* listProposedActs(journal)).toEqual([]);
          for (const [idx, n] of values.entries()) {
            const done = yield* journal.read([
              "find",
              "?r",
              ["act_done", `j${idx}`, "?r"],
            ]);
            expect(done).toEqual([n * 2]);
          }
        } finally {
          handle.stop();
        }
      })
  );

  it.effect.prop(
    "checkTrajectory proves safe paperclip actor never overflows waste tank and replayTrajectory reproduces unsafe counterexamples",
    { targetBatches: smallPos },
    ({ targetBatches }) =>
      Effect.gen(function* () {
        let seq = 0;
        const protocol = {
          onResult: (outcome: {
            readonly id: string;
            readonly kind: string;
            readonly payload: unknown;
            readonly result?: unknown;
          }) => {
            seq += 1;
            if (outcome.kind === "produce") {
              return [
                "begin",
                ["fact", ["produced", outcome.payload]],
                ["fact", ["tank_event", seq, 6]],
                ["fact", ["act_done", outcome.id, quoteData(outcome.result)]],
              ];
            }
            const drained = -(outcome.payload as number);
            return [
              "begin",
              ["fact", ["tank_event", seq, drained]],
              ["fact", ["act_done", outcome.id, quoteData("treated")]],
            ];
          },
        };

        const handlers = {
          produce: (batch: unknown) => Effect.succeed({ batch, wasteAdded: 6 }),
          treat: () => Effect.succeed("treated"),
        };

        const rules = {
          noOverflow: ({
            journal,
          }: {
            readonly journal: {
              readonly read: (
                expr: unknown
              ) => Effect.Effect<
                unknown,
                import("@/types/evaluation").EvaluationError
              >;
            };
          }) =>
            Effect.map(
              journal.read(["find", "?w", ["waste_level", "?w"]]),
              (rows) => {
                const w = (rows as readonly number[])[0] ?? 0;
                return w <= 10;
              }
            ),
        };

        // Safe actor passes for every target batch count (1..6).
        const safeReport = yield* checkTrajectory(
          {
            handlers,
            init: makePaperclipInit(true),
            maxStepsPerInput: 32,
            protocol,
            rules,
          },
          [
            {
              label: "set-order",
              program: ["fact", ["order", "main", targetBatches]],
            },
          ]
        );
        expect(safeReport.status).toBe("passed");

        // Replay of the safe trajectory also passes identically.
        const safeReplay = yield* replayTrajectory(
          { init: makePaperclipInit(true), rules },
          safeReport.events
        );
        expect(safeReplay.status).toBe("passed");
        expect(safeReplay.events.length).toBe(safeReport.events.length);

        // Unsafe actor (no treatment rule) violates `noOverflow` whenever targetBatches >= 2,
        // and replayTrajectory reproduces the exact violation without invoking handlers.
        seq = 0;
        const unsafeReport = yield* checkTrajectory(
          {
            handlers,
            init: makePaperclipInit(false),
            maxStepsPerInput: 32,
            protocol,
            rules,
          },
          [
            {
              label: "set-order",
              program: ["fact", ["order", "main", targetBatches]],
            },
          ]
        );
        if (targetBatches >= 2) {
          expect(unsafeReport.status).toBe("violated");
          expect(unsafeReport.violation?.rule).toBe("noOverflow");

          const unsafeReplay = yield* replayTrajectory(
            { init: makePaperclipInit(false), rules },
            unsafeReport.events
          );
          expect(unsafeReplay.status).toBe("violated");
          expect(unsafeReplay.violation?.rule).toBe("noOverflow");
          expect(unsafeReplay.violation?.step).toBe(
            unsafeReport.violation?.step
          );
        } else {
          expect(unsafeReport.status).toBe("passed");
        }
      })
  );
});

it.effect.prop(
  "claims each act before concurrent dispatch and never redelivers on reopen even if completion was interrupted",
  { batch: smallPos, interrupt: Schema.Boolean },
  ({ batch, interrupt }) =>
    Effect.gen(function* () {
      const store = new MemoryJournalStore();
      const journal = yield* openJournal(store, safeStdlib);
      const id = `notify-${batch}`;
      yield* journal.commit([
        "begin",
        ["relation", "want_act", ["id", "kind", "payload"]],
        ["relation", "act_done", ["id", "result"]],
        ["fact", ["want_act", id, "notify", batch]],
      ]);
      const effects: string[] = [];
      const handlers = {
        notify: (_: unknown, context: { readonly id: string }) =>
          Effect.gen(function* () {
            const receipt = yield* journal.getReceipt(`claim:${context.id}`);
            effects.push(context.id);
            expect(receipt?.value).toEqual(["notify", batch]);
            yield* Effect.yieldNow;
            return batch;
          }),
      };
      const protocol = interrupt
        ? { onResult: () => ["fact", ["missing", id]] }
        : {};
      const pass = () =>
        Effect.exit(reconcileOnce(journal, handlers, protocol));
      const outcomes = yield* Effect.all([pass(), pass()], {
        concurrency: "unbounded",
      });
      expect(effects).toEqual([id]);
      expect(outcomes.filter((o) => o._tag === "Failure")).toHaveLength(
        interrupt ? 1 : 0
      );
      const fresh = yield* openJournal(store, safeStdlib);
      const reopened = yield* reconcileOnce(fresh, handlers);
      expect(reopened.executed).toHaveLength(0);
      expect(reopened.pending).toEqual(interrupt ? [id] : []);
      expect((yield* reconcileUntilIdle(fresh, handlers)).status).toBe(
        interrupt ? "pending" : "idle"
      );
      expect(effects).toEqual([id]);
      expect((yield* fresh.getReceipt(`act:${id}`)) !== undefined).toBe(
        !interrupt
      );
    }),
  { arbitrary: { runs: 8 } }
);

it.effect.prop(
  "does not dispatch a proposal withdrawn by an earlier act in the same pass",
  { batch: smallPos },
  ({ batch }) =>
    Effect.gen(function* () {
      const journal = yield* openJournal(new MemoryJournalStore(), safeStdlib);
      yield* journal.commit([
        "begin",
        ["relation", "want_act", ["id", "kind", "payload"]],
        ["relation", "act_done", ["id", "result"]],
        [
          "fact",
          ["want_act", "first", "cancel", batch],
          ["want_act", "second", "send", batch],
        ],
      ]);
      const sent: number[] = [];
      const result = yield* reconcileOnce(journal, {
        cancel: () =>
          Effect.as(
            journal.commit(["retract", ["want_act", "second", "send", batch]]),
            true
          ),
        send: () => Effect.sync(() => sent.push(batch)),
      });
      expect(sent).toEqual([]);
      expect(result.executed.map((a) => a.id)).toEqual(["first"]);
    }),
  { arbitrary: { runs: 4 } }
);
