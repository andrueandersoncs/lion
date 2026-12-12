import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect } from "effect";
import { run } from "@/evaluation/evaluate";
import { analyzeCalm } from "@/logic/calm-analysis";
import { LogicDatabase } from "@/logic/database";
import { stdlib } from "@/modules";
import { element } from "./programs";

type Move = readonly [string, string];

const NODES = ["a", "b", "c", "d", "e", "f"] as const;
const nodeArb = element<string>(NODES);
const moveArb = Arbitrary.all([nodeArb, nodeArb]) as Arbitrary.Arbitrary<Move>;
const graphArb = Arbitrary.array(moveArb, { maxLength: 12 });

/** Independent reference Van Gelder alternating-fixpoint solver for win-move. */
const referenceWinMove = (moves: readonly Move[]) => {
  const positions = new Set<string>();
  const outgoing = new Map<string, Set<string>>();
  for (const [from, to] of moves) {
    positions.add(from);
    positions.add(to);
    const next = outgoing.get(from) ?? new Set<string>();
    next.add(to);
    outgoing.set(from, next);
  }
  const step = (blocked: ReadonlySet<string>) => {
    const derived = new Set<string>();
    for (const [from, targets] of outgoing) {
      for (const to of targets) {
        if (!blocked.has(to)) {
          derived.add(from);
          break;
        }
      }
    }
    return derived;
  };
  const same = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    a.size === b.size && [...a].every((x) => b.has(x));

  let T = new Set<string>();
  let U = new Set<string>();
  for (;;) {
    const nextU = step(T);
    const nextT = step(nextU);
    if (same(nextT, T) && same(nextU, U)) {
      T = nextT;
      U = nextU;
      break;
    }
    T = nextT;
    U = nextU;
  }
  const all = [...positions].sort();
  return {
    won: all.filter((x) => T.has(x)),
    lost: all.filter((x) => !U.has(x)),
    drawn: all.filter((x) => U.has(x) && !T.has(x)),
  };
};

const winMoveProgram = (moves: readonly Move[]) => [
  "begin",
  ["relation", "move", ["from", "to"]],
  ["relation", "pos", ["node"]],
  ["relation", "win", ["node"]],
  ...moves.map(([from, to]) => ["fact", ["move", from, to]]),
  ["rule", ["pos", "?x"], ["move", "?x", "?_"]],
  ["rule", ["pos", "?y"], ["move", "?_", "?y"]],
  ["rule", ["win", "?x"], ["move", "?x", "?y"], ["not", ["win", "?y"]]],
];

const classifyWinMove = (database: LogicDatabase) =>
  run(
    {
      won: ["find", "?x", ["win", "?x"]],
      lost: ["find", "?x", ["and", ["pos", "?x"], ["not", ["win", "?x"]]]],
      drawn: [
        "find",
        "?x",
        [
          "and",
          ["pos", "?x"],
          ["boolean/not", ["win", "?x"]],
          ["boolean/not", ["not", ["win", "?x"]]],
        ],
      ],
    },
    stdlib,
    { database }
  );

describe("well-founded semantics for recursive negation", () => {
  it.effect.prop(
    "matches the Van Gelder alternating fixpoint on arbitrary win-move graphs",
    { moves: graphArb },
    ({ moves }) =>
      Effect.gen(function* () {
        const database = new LogicDatabase();
        yield* run(winMoveProgram(moves), stdlib, { database });
        const actual = yield* classifyWinMove(database);
        const expected = referenceWinMove(moves);
        expect(actual).toEqual(expected);

        // Downstream alias and negated rules preserve exact 3-valued semantics.
        yield* run(
          [
            "begin",
            ["relation", "alias", ["node"]],
            ["relation", "lose", ["node"]],
            ["rule", ["alias", "?x"], ["win", "?x"]],
            ["rule", ["lose", "?x"], ["pos", "?x"], ["not", ["win", "?x"]]],
          ],
          stdlib,
          { database }
        );
        const downstream = yield* run(
          {
            aliasTrue: ["find", "?x", ["alias", "?x"]],
            aliasFalse: [
              "find",
              "?x",
              ["and", ["pos", "?x"], ["not", ["alias", "?x"]]],
            ],
            loseTrue: ["find", "?x", ["lose", "?x"]],
            loseFalse: [
              "find",
              "?x",
              ["and", ["pos", "?x"], ["not", ["lose", "?x"]]],
            ],
          },
          stdlib,
          { database }
        );
        expect(downstream).toEqual({
          aliasTrue: expected.won,
          aliasFalse: expected.lost,
          loseTrue: expected.lost,
          loseFalse: expected.won,
        });

        // Goal-directed queries match full derivation for every node.
        for (const node of [
          ...expected.won,
          ...expected.lost,
          ...expected.drawn,
        ]) {
          const direct = (yield* run(["query", ["win", node]], stdlib, {
            database,
          })) as unknown[];
          expect(direct.length > 0).toBe(expected.won.includes(node));
        }

        // CALM analysis marks recursive negation as coordinated.
        const calm = analyzeCalm(database);
        expect(calm.coordinatedRelations).toContain("win");
        expect(calm.points.some((p) => p.kind === "negation")).toBe(true);
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "stays equivalent to fresh derivation under incremental fact additions, retractions, and assuming",
    {
      initial: graphArb,
      added: Arbitrary.array(moveArb, { maxLength: 4 }),
      removed: Arbitrary.array(moveArb, { maxLength: 4 }),
    },
    ({ added, initial, removed }) =>
      Effect.gen(function* () {
        const incremental = new LogicDatabase();
        yield* run(winMoveProgram(initial), stdlib, { database: incremental });
        // Force initial derivation before mutating.
        yield* classifyWinMove(incremental);

        // Counterfactual assuming on a new move matches a fresh database.
        const [hypFrom, hypTo] = added[0] ?? ["a", "b"];
        const assumed = yield* run(
          [
            "assuming",
            ["fact", ["move", hypFrom, hypTo]],
            {
              won: ["find", "?x", ["win", "?x"]],
              lost: [
                "find",
                "?x",
                ["and", ["pos", "?x"], ["not", ["win", "?x"]]],
              ],
              drawn: [
                "find",
                "?x",
                [
                  "and",
                  ["pos", "?x"],
                  ["boolean/not", ["win", "?x"]],
                  ["boolean/not", ["not", ["win", "?x"]]],
                ],
              ],
            },
          ],
          stdlib,
          { database: incremental }
        );
        expect(assumed).toEqual(
          referenceWinMove([...initial, [hypFrom, hypTo]])
        );

        // Apply additions and retractions incrementally.
        for (const [from, to] of added) {
          yield* run(["fact", ["move", from, to]], stdlib, {
            database: incremental,
          });
        }
        for (const [from, to] of removed) {
          yield* run(["retract", ["move", from, to]], stdlib, {
            database: incremental,
          });
        }

        const removedKeys = new Set(removed.map(([a, b]) => `${a}\0${b}`));
        const finalMoves = [...initial, ...added].filter(
          ([a, b]) => !removedKeys.has(`${a}\0${b}`)
        );
        const actual = yield* classifyWinMove(incremental);
        expect(actual).toEqual(referenceWinMove(finalMoves));
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "explains won, lost, and drawn positions with why without falsely marking drawn nodes as given",
    { moves: graphArb },
    ({ moves }) =>
      Effect.gen(function* () {
        const database = new LogicDatabase();
        yield* run(winMoveProgram(moves), stdlib, { database });
        const expected = referenceWinMove(moves);
        for (const node of expected.won) {
          const tree = (yield* run(["why", ["win", node]], stdlib, {
            database,
          })) as Record<string, unknown>;
          expect(tree.fact).toEqual(["win", node]);
          expect(tree.rule).toBeDefined();
        }
        for (const node of expected.drawn) {
          const tree = (yield* run(["why", ["win", node]], stdlib, {
            database,
          })) as Record<string, unknown>;
          expect(tree.absent).toEqual(["win", node]);
          expect(JSON.stringify(tree)).toContain('"undecided"');
        }
      }),
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "still rejects nested double negation or aggregation through recursive negation",
    { node: nodeArb },
    ({ node }) =>
      Effect.gen(function* () {
        const nestedNot = yield* run(
          [
            "begin",
            ["relation", "n", ["x"]],
            ["relation", "p", ["x"]],
            ["fact", ["n", node]],
            [
              "rule",
              ["p", "?x"],
              ["n", "?x"],
              ["not", ["and", ["n", "?x"], ["not", ["p", "?x"]]]],
            ],
          ],
          stdlib
        ).pipe(
          Effect.flip,
          Effect.map((e) => String((e as { message?: unknown }).message))
        );
        expect(nestedNot).toContain("cannot go through recursion");

        const aggNeg = yield* run(
          [
            "begin",
            ["relation", "n", ["x"]],
            ["relation", "agg", ["x", "k"]],
            ["fact", ["n", ["quote", node]]],
            [
              "rule",
              ["agg", "?x", ["aggregate/max", 1]],
              ["n", "?x"],
              ["not", ["agg", "?x", "?_"]],
            ],
          ],
          stdlib
        ).pipe(
          Effect.flip,
          Effect.map((e) => String((e as { message?: unknown }).message))
        );
        expect(aggNeg).toContain("cannot go through recursion");
      }),
    { arbitrary: { runs: 10 } }
  );
});
