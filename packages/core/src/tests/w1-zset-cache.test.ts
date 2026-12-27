import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  atomKey,
  BEL_T,
  createKernel,
  DatalogEngine,
  rat,
  vRat,
  type ZSet,
  zAdd,
  zDelayStream,
  zDifferentiateStream,
  zDistinctDelta,
  zDistinctPos,
  zDredOverDelete,
  zEq,
  zFromEntries,
  zIntegrateStream,
  zJoin,
  zJoinDeltaStream,
} from "../index.ts";

const intSchema = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));

const zsetEntryArb = Arbitrary.schema(
  Schema.Struct({ k: intSchema(0, 4), w: intSchema(-3, 3) })
);
const zsetArb = Arbitrary.map(
  Arbitrary.array(zsetEntryArb, { maxLength: 6, minLength: 0 }),
  (pairs): ZSet<string> =>
    zFromEntries(pairs.map(({ k, w }) => [`k${k}`, BigInt(w)] as const))
);
const streamArb = Arbitrary.array(zsetArb, { maxLength: 4, minLength: 1 });

describe("W1 @lionlang/core: DBSP Z-set stream primitives & activeBaseAtoms", () => {
  it.prop(
    "satisfies DBSP D(I(s))=s, I(D(s))=s, zJoinDeltaStream, zDistinctDelta, and zDredOverDelete laws",
    { da: streamArb, db: streamArb, delta: zsetArb, prev: zsetArb },
    ({ da, db, delta, prev }) => {
      const di = zDifferentiateStream(zIntegrateStream(da));
      const id = zIntegrateStream(zDifferentiateStream(da));
      for (let t = 0; t < da.length; t += 1) {
        expect(zEq(di[t] as ZSet<string>, da[t] as ZSet<string>)).toBe(true);
        expect(zEq(id[t] as ZSet<string>, da[t] as ZSet<string>)).toBe(true);
      }

      const len = Math.min(da.length, db.length);
      const daS = da.slice(0, len);
      const dbS = db.slice(0, len);
      const delA = zDelayStream(daS);
      expect(delA[0]?.size).toBe(0);
      const joinInt = zIntegrateStream(zJoinDeltaStream(daS, dbS));
      const intA = zIntegrateStream(daS);
      const intB = zIntegrateStream(dbS);
      for (let t = 0; t < len; t += 1) {
        expect(
          zEq(
            joinInt[t] as ZSet<string>,
            zJoin(intA[t] as ZSet<string>, intB[t] as ZSet<string>)
          )
        ).toBe(true);
      }

      const dd = zDistinctDelta(prev, delta);
      expect(
        zEq(zAdd(zDistinctPos(prev), dd), zDistinctPos(zAdd(prev, delta)))
      ).toBe(true);
      for (const k of dd.keys()) {
        expect(delta.has(k)).toBe(true);
      }

      expect(
        zDredOverDelete(
          new Set(["a"]),
          new Map([
            ["b", ["a"]],
            ["c", ["b"]],
          ])
        )
      ).toEqual(new Set(["a", "b", "c"]));
    },
    { arbitrary: { runs: 40 } }
  );

  it("never poisons wfsCache on outOfFuel steering or serves stale snapshots on in-place rules/schemas/baseFacts mutations", () => {
    // Blocker 1 regression: outOfFuel on filter rule must NOT poison subsequent replenished queries
    const k = createKernel({ fuelBudget: 5000 });
    expect(
      k.eval([
        "begin",
        ["fact", "a", 1],
        ["rule", "r", ["b", "?x"], ["a", "?x"], ["when", ["=", "?x", 1]]],
      ]).tag
    ).toBe("ok");
    k.state.fuel.remaining = 2;
    expect(k.eval(["query", ["b", "?x"]]).tag).toBe("outOfFuel");
    k.state.fuel.remaining = 100_000;
    const recovered = k.eval(["query", ["b", "?x"]]);
    expect(recovered.tag).toBe("ok");
    if (recovered.tag === "ok" && recovered.value.tag === "arr") {
      expect(recovered.value.items.length).toBe(1);
    }

    // Blocker 2 regressions: in-place replacement of rules, schemas, or baseFacts invalidates cache
    const db = new DatalogEngine();
    const n1 = vRat(rat(1n));
    db.assertFact("a", [n1]);
    db.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "a" }, tag: "pos" },
      ],
      head: { args: [{ name: "x", tag: "var" }], rel: "b" },
      id: "r1",
    });
    const s1 = db.evaluateWFS();
    expect(s1.loKeys.has(atomKey("b", [n1]))).toBe(true);

    // In-place rule replacement preserving length
    db.rules[0] = {
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "a" }, tag: "pos" },
      ],
      head: { args: [{ name: "x", tag: "var" }], rel: "c" },
      id: "r2",
    };
    const s2 = db.evaluateWFS();
    expect(s2.loKeys.has(atomKey("c", [n1]))).toBe(true);
    expect(s2.loKeys.has(atomKey("b", [n1]))).toBe(false);

    // In-place schema replacement preserving size
    db.declareRelation("c", [{ tag: "int" }]);
    const s3 = db.evaluateWFS();
    expect(s3.converged).toBe(true);
    db.schemas.set("c", [{ tag: "str" }]);
    const s4 = db.evaluateWFS();
    expect(s4.steering?.tag).toBe("err");

    // In-place baseFacts weight flip 1n -> -1n preserving map size
    const db2 = new DatalogEngine();
    db2.assertFact("a", [n1]);
    const k1 = atomKey("a", [n1]);
    expect(db2.evaluateWFS().loKeys.has(k1)).toBe(true);
    (db2.baseFacts as Map<string, bigint>).set(k1, -1n);
    expect(db2.activeBaseAtoms().size).toBe(0);
    expect(db2.evaluateWFS().loKeys.has(k1)).toBe(false);
    expect(db2.truthOf("a", [n1])).not.toEqual(BEL_T);
  });
});
