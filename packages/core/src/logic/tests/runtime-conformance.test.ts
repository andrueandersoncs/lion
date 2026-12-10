/**
 * Live runtime-to-spec conformance verification (`proof/trace`).
 *
 * Bridges Lion's abstract formal specifications to Lion's actual TypeScript
 * engine implementations (`JournaledDatabase`, `weights.ts`) by
 * driving real randomized operations on the live classes, extracting concrete
 * execution traces, and validating every transition with `proof/trace` +
 * `proof/valid?`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import { stdlib } from "@/modules";

const occOp = Arbitrary.schema(Schema.Literals(["commit", "stale"]));

const graphNode = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
);

const edgeOp = Arbitrary.all({
  from: graphNode,
  kind: Arbitrary.schema(Schema.Literals(["add", "remove"])),
  to: graphNode,
});

describe("Lion-on-Lion runtime trace conformance (proof/trace)", () => {
  it.effect.prop(
    "JournaledDatabase live OCC execution trace conforms to monotonic revision spec via proof/trace",
    {
      ops: Arbitrary.array(occOp, { maxLength: 10, minLength: 2 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, stdlib);
        yield* journal.commit(["relation", "entry", ["id"], { key: ["id"] }]);

        let committed = journal.revision;
        let rejected = 0;
        const trace: {
          readonly action?: string;
          readonly state: {
            readonly committed: number;
            readonly rejected: number;
            readonly revision: number;
          };
        }[] = [{ state: { committed, rejected, revision: journal.revision } }];

        for (const [idx, kind] of ops.entries()) {
          if (kind === "commit") {
            yield* journal.commit(["fact", ["entry", idx + 1]], {
              expectedRevision: journal.revision,
            });
            committed += 1;
            trace.push({
              action: "commit",
              state: { committed, rejected, revision: journal.revision },
            });
          } else {
            const exit = yield* Effect.exit(
              journal.commit(["fact", ["entry", 1000 + idx]], {
                expectedRevision: journal.revision - 1,
              })
            );
            expect(Exit.isFailure(exit)).toBe(true);
            rejected += 1;
            trace.push({
              action: "rejectStale",
              state: { committed, rejected, revision: journal.revision },
            });
          }
        }

        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/trace",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s2", "revision"],
                  ["object/get", "s", "revision"],
                ],
              ],
              actions: {
                commit: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "revision"],
                      ["number/add", ["object/get", "s", "revision"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "committed"],
                      ["number/add", ["object/get", "s", "committed"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "rejected"],
                      ["object/get", "s", "rejected"],
                    ],
                  ],
                ],
                rejectStale: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "revision"],
                      ["object/get", "s", "revision"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "committed"],
                      ["object/get", "s", "committed"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "rejected"],
                      ["number/add", ["object/get", "s", "rejected"], 1],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "revision"], 1],
                  ["=", ["object/get", "s", "committed"], 1],
                  ["=", ["object/get", "s", "rejected"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "=",
                  ["object/get", "s", "revision"],
                  ["object/get", "s", "committed"],
                ],
              ],
              trace: ["quote", trace],
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };

        expect(res.valid).toBe(true);
        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "weights.ts incremental cyclic-reachability maintenance conforms to monotonic/exact derivation spec via proof/trace",
    {
      ops: Arbitrary.array(edgeOp, { maxLength: 14, minLength: 3 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const schemaAndRules = [
          "begin",
          ["relation", "edge", ["from", "to"]],
          ["relation", "reach", ["from", "to"]],
          ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
          [
            "rule",
            ["reach", "?x", "?z"],
            ["edge", "?x", "?y"],
            ["reach", "?y", "?z"],
          ],
        ];
        const liveDb = new LogicDatabase();
        yield* run(schemaAndRules, stdlib, { database: liveDb });
        // Prime the model so subsequent fact/retract calls go through weights.ts incremental maintenance.
        yield* run(
          [
            "aggregate/count",
            ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
          ],
          stdlib,
          {
            database: liveDb,
          }
        );

        const activeEdges = new Set<string>();
        const parseEdge = (key: string): readonly [number, number] => {
          const [a, b] = key.split(":");
          return [Number(a), Number(b)];
        };
        const freshReachCount = () =>
          Effect.gen(function* () {
            const freshDb = new LogicDatabase();
            const facts = [...activeEdges].map((k) => {
              const [a, b] = parseEdge(k);
              return ["edge", a, b];
            });
            yield* run(
              [
                ...schemaAndRules,
                ...(facts.length > 0 ? [["fact", ...facts]] : []),
              ],
              stdlib,
              { database: freshDb }
            );
            return (yield* run(
              [
                "aggregate/count",
                ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
              ],
              stdlib,
              { database: freshDb }
            )) as number;
          });

        const trace: {
          readonly action?: string;
          readonly state: {
            readonly edges: number;
            readonly freshReach: number;
            readonly liveReach: number;
          };
        }[] = [{ state: { edges: 0, freshReach: 0, liveReach: 0 } }];

        for (const op of ops) {
          const key = `${op.from}:${op.to}`;
          if (op.kind === "add" && !activeEdges.has(key)) {
            activeEdges.add(key);
            yield* run(["fact", ["edge", op.from, op.to]], stdlib, {
              database: liveDb,
            });
            const liveReach = (yield* run(
              [
                "aggregate/count",
                ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
              ],
              stdlib,
              { database: liveDb }
            )) as number;
            const freshReach = yield* freshReachCount();
            trace.push({
              action: "addEdge",
              state: { edges: activeEdges.size, freshReach, liveReach },
            });
          } else if (op.kind === "remove" && activeEdges.has(key)) {
            activeEdges.delete(key);
            yield* run(["retract", ["edge", op.from, op.to]], stdlib, {
              database: liveDb,
            });
            const liveReach = (yield* run(
              [
                "aggregate/count",
                ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
              ],
              stdlib,
              { database: liveDb }
            )) as number;
            const freshReach = yield* freshReachCount();
            trace.push({
              action: "removeEdge",
              state: { edges: activeEdges.size, freshReach, liveReach },
            });
          }
        }

        const verifyDb = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/trace",
            {
              actions: {
                addEdge: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "edges"],
                      ["number/add", ["object/get", "s", "edges"], 1],
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s", "liveReach"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s2", "freshReach"],
                    ],
                  ],
                ],
                removeEdge: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "edges"],
                      ["number/subtract", ["object/get", "s", "edges"], 1],
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s", "liveReach"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s2", "freshReach"],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "edges"], 0],
                  ["=", ["object/get", "s", "liveReach"], 0],
                  ["=", ["object/get", "s", "freshReach"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "and",
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "edges"],
                    0,
                  ],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "liveReach"],
                    0,
                  ],
                  [
                    "=",
                    ["object/get", "s", "liveReach"],
                    ["object/get", "s", "freshReach"],
                  ],
                ],
              ],
              stuttering: true,
              trace: ["quote", trace],
            },
          ],
          stdlib,
          { database: verifyDb }
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };

        expect(res.valid).toBe(true);
        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: verifyDb,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );
});
