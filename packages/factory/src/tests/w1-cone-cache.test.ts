import { describe, expect, it } from "@effect/vitest";
import { atomKey, rat, vRat } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { buildFactoryEnv, FactoryDatabase } from "../lion-db.ts";
import { assumeOnDb, evalLionSync } from "../lion-runtime.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("W1 FactoryDatabase selective WfsConeClosed cache invalidation", () => {
  it.prop(
    "retains disjoint cone cache entries across mutations while invalidating positive and negative overlapping cones",
    { a: intRange(1, 25), b: intRange(1, 25) },
    ({ a, b }) => {
      const db = new FactoryDatabase();
      const env = buildFactoryEnv();
      db.declareRelation("left_in", [{ tag: "int" }]);
      db.declareRelation("right_in", [{ tag: "int" }]);
      db.declareRelation("right_blk", [{ tag: "int" }]);
      db.addRuleExpr(
        ["rule", "r_left", ["left_out", "?x"], ["left_in", "?x"]],
        env
      );
      db.addRuleExpr(
        [
          "rule",
          "r_right",
          ["right_out", "?x"],
          ["right_in", "?x"],
          ["not", ["right_blk", "?x"]],
        ],
        env
      );

      db.assertFact("left_in", [vRat(rat(BigInt(a)))]);
      db.assertFact("right_in", [vRat(rat(BigInt(b)))]);

      const left1 = db.materializeCone(new Set(["left_out"]), env);
      const right1 = db.materializeCone(new Set(["right_out"]), env);
      expect(
        left1.snap.loKeys.has(atomKey("left_out", [vRat(rat(BigInt(a)))]))
      ).toBe(true);
      expect(
        right1.snap.loKeys.has(atomKey("right_out", [vRat(rat(BigInt(b)))]))
      ).toBe(true);

      // Mutating right_blk overlaps right_out (via negBody!) but is DISJOINT from left_out
      db.assertFact("right_blk", [vRat(rat(BigInt(b)))]);

      const left2 = db.materializeCone(new Set(["left_out"]), env);
      const right2 = db.materializeCone(new Set(["right_out"]), env);
      // Disjoint cone stays cached (snapshot reused, engine isolated!)
      expect(left2.snap).toBe(left1.snap);
      expect(left2.engine).not.toBe(left1.engine);
      // Overlapping negative dependency invalidated and recomputed accurately
      expect(right2.snap).not.toBe(right1.snap);
      expect(
        right2.snap.loKeys.has(atomKey("right_out", [vRat(rat(BigInt(b)))]))
      ).toBe(false);

      // Blocker 6 regression: cloned FactoryDatabase copies revDepsByRel and invalidates caches + invariants
      const cloned = db.clone();
      const cVal = a + 100;
      cloned.assertFact("left_in", [vRat(rat(BigInt(cVal)))]);
      const leftCloned = cloned.materializeCone(new Set(["left_out"]), env);
      expect(
        leftCloned.snap.loKeys.has(
          atomKey("left_out", [vRat(rat(BigInt(cVal)))])
        )
      ).toBe(true);

      // Also verify invariant violation on cloned DB after prior checkInvariants cached empty derived relation
      const invDb = new FactoryDatabase();
      invDb.declareRelation("in_rel", [{ tag: "int" }]);
      invDb.addRuleExpr(
        ["rule", "r_bad", ["bad", "?x"], ["in_rel", "?x"]],
        env
      );
      invDb.addRuleExpr(
        [
          "rule",
          "inv_bad",
          ["__inv_violation", ["quote", "no_bad"], "?x"],
          ["bad", "?x"],
        ],
        env
      );
      invDb.checkInvariants(undefined, env);
      const invClone = invDb.clone();
      invClone.assertFact("in_rel", [vRat(rat(BigInt(a)))]);
      expect(() => invClone.checkInvariants(new Set(["in_rel"]), env)).toThrow(
        /Invariant violated/i
      );
    },
    { arbitrary: { runs: 20 } }
  );

  it("never poisons parent FactoryDatabase coneCache via assumeOnDb or evalLionSync writes (R2 Blocker 1 regression)", () => {
    const db = new FactoryDatabase();
    const env = buildFactoryEnv();
    db.declareRelation("left_in", [{ tag: "int" }]);
    db.declareRelation("left_out", [{ tag: "int" }]);
    db.declareRelation("right_in", [{ tag: "int" }]);
    db.declareRelation("right_out", [{ tag: "int" }]);
    db.addRuleExpr(
      ["rule", "r_left", ["left_out", "?x"], ["left_in", "?x"]],
      env
    );
    db.addRuleExpr(
      ["rule", "r_right", ["right_out", "?x"], ["right_in", "?x"]],
      env
    );
    db.assertFact("left_in", [vRat(rat(1n))]);
    db.assertFact("right_in", [vRat(rat(2n))]);

    expect(
      evalLionSync(["query", ["left_out", "?x"]], { database: db })
    ).toEqual([{ "?x": 1 }]);
    expect(
      assumeOnDb(
        db,
        [["fact", "right_in", 99]],
        [
          "let",
          [["_", ["fact", "left_out", 999]]],
          ["query", ["left_out", "?x"]],
        ]
      )
    ).toEqual([{ "?x": 1 }, { "?x": 999 }]);

    // Parent FactoryDatabase must remain completely isolated both immediately and after disjoint edits
    expect(
      evalLionSync(["query", ["left_out", "?x"]], { database: db })
    ).toEqual([{ "?x": 1 }]);
    expect(
      evalLionSync(
        ["begin", ["fact", "right_in", 5], ["query", ["left_out", "?x"]]],
        { database: db }
      )
    ).toEqual([{ "?x": 1 }]);
  });
});
