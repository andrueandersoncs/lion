import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { type ChangeProposal, createSession, query } from "@/index";

it.effect.prop(
  "returned nested values cannot invalidate a stored key or its history",
  { n: Schema.Int },
  ({ n }) =>
    Effect.gen(function* () {
      const db = createSession();
      const value = { a: [{ n }] };
      db.evalSync([
        "begin",
        ["relation", "r", ["data"]],
        ["fact", ["r", ["quote", value]]],
      ]);
      const rev = db.database.revision;
      const goal = ["r", "?data"];
      for (const v of [
        (yield* Effect.promise(() => query(db.database, goal)))[0]?.data,
        (db.evalSync(["query", goal]) as { data: unknown }[])[0]?.data,
        (
          db.evalSync(["assuming", ["fact", ["r", 1]], ["query", goal]]) as {
            data: unknown;
          }[]
        )[0]?.data,
        (db.evalSync(["find", "?data", goal]) as unknown[])[0],
      ]) {
        const nested = (v as typeof value).a[0];
        expect(nested).toBeDefined();
        if (nested) {
          Reflect.set(nested, "n", null);
        }
        expect(db.evalSync(["query", goal])).toEqual([
          { data: { a: [{ n }] } },
        ]);
        expect(
          db.evalSync(["query", ["r", ["quote", { a: [{ n }] }]]])
        ).toEqual([{}]);
        expect(db.database.revision).toBe(rev);
      }
    }),
  { arbitrary: { runs: 8 } }
);

it.prop(
  "zero edits preserve transaction cutoffs and every live invariant",
  { id: Schema.Int },
  ({ id: raw }) => {
    const id = raw === 0 ? 0 : raw;
    const s = createSession();
    const count = [
      "db/as-of",
      1,
      ["lambda", [], ["aggregate/count", ["find", "?y", ["link", id, "?y"]]]],
    ];
    s.evalSync([
      "begin",
      ["relation", "n", ["x"]],
      ["relation", "link", ["from", "to"]],
      ["relation", "counted", ["x", "c"]],
      ["relation", "ready", ["id"]],
      ["fact", ["n", id], ["link", id, 1]],
      ["fact", ["link", id, 2]],
      ["rule", ["counted", "?x", count], ["n", "?x"]],
      [
        "invariant",
        ["and", ["ready", id], ["counted", id, 1]],
        { assert: "none" },
      ],
    ]);
    for (const [goal, actions, status] of [
      [["counted", id, 1], [], "optimal"],
      [["counted", id, 2], [], "impossible"],
      [
        ["ready", id],
        [{ id: "activate", edit: ["fact", ["ready", id]], cost: 1 }],
        "impossible",
      ],
    ] as const) {
      const req = [
        "quote",
        {
          goal,
          actions,
          preserve: [],
          budget: 2,
          protect: [{ relation: "counted", except: [] }],
        },
      ];
      const q = s.evalSync(["plan/make-true", req]) as ChangeProposal;
      expect(q.status).toBe(status);
      const reversed = JSON.parse(
        JSON.stringify(q, (_, v) =>
          v && typeof v === "object" && !Array.isArray(v)
            ? Object.fromEntries(Object.entries(v).reverse())
            : v
        )
      );
      expect(s.evalSync(["plan/verify?", req, ["quote", reversed]])).toBe(true);
      if (status === "optimal") {
        const replay = createSession();
        replay.evalSync(
          s.evalSync(["plan/replay", req, ["quote", q], q.digest])
        );
        expect(replay.evalSync(["query", goal])).toEqual([{}]);
        expect(replay.database.txLog.map((t) => t.txData)).toEqual(
          s.database.txLog.map((t) => t.txData)
        );
      }
    }
    expect(() => s.evalSync(["fact", ["ready", id]])).toThrow();
  },
  { arbitrary: { runs: 4 } }
);
