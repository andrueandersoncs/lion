import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { rat } from "../rational.ts";
import {
  BitemporalStore,
  mergeKv3,
  OverlayStore,
  prollyRoot,
  sha256Hex,
  VersionedStore,
} from "../storage.ts";
import { type Val, valEq, vObj, vRat, vStr } from "../value.ts";
import { zEq } from "../zset.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Layer 4: Bitemporal Algebra & Physical Excision", () => {
  it.prop(
    "sliceTx commutes with sliceValid, history is immutable, and physical excision erases all views while preserving audit + other keys",
    {
      tx1: intRange(1, 5),
      tx2: intRange(6, 10),
      vt1: intRange(1, 5),
      vt2: intRange(6, 10),
      valSecret: intRange(10, 50),
      valOther: intRange(51, 99),
    },
    ({ tx1, tx2, vt1, vt2, valSecret, valOther }) => {
      let store = new BitemporalStore();
      store = store.append({
        key: "pii",
        tx: BigInt(tx1),
        validFrom: BigInt(vt1),
        validTo: BigInt(vt2 + 5),
        val: vRat(rat(BigInt(valSecret))),
        weight: 1n,
      });
      store = store.append({
        key: "other",
        tx: BigInt(tx1),
        validFrom: BigInt(vt1),
        validTo: BigInt(vt2 + 5),
        val: vRat(rat(BigInt(valOther))),
        weight: 1n,
      });
      // Commutation law: sliceTx(tx).sliceValid(vt) === sliceValid(vt).sliceTx(tx)
      const s1 = store.sliceTx(BigInt(tx1)).sliceValid(BigInt(vt1));
      const s2 = store.sliceValid(BigInt(vt1)).sliceTx(BigInt(tx1));
      expect(s1.records).toEqual(s2.records);

      // Logical retraction at tx2 hides pii at tx2, BUT leaks pii in historical query at tx1!
      const retracted = store.append({
        key: "pii",
        tx: BigInt(tx2),
        validFrom: BigInt(vt1),
        validTo: BigInt(vt2 + 5),
        val: vRat(rat(BigInt(valSecret))),
        weight: -1n,
      });
      expect(
        retracted.valuesForKey("pii", BigInt(tx2), BigInt(vt1)).length
      ).toBe(0);
      expect(
        retracted.valuesForKey("pii", BigInt(tx1), BigInt(vt1)).length
      ).toBe(1); // Historical leak!
      // History immutability for unmodified earlier query
      expect(
        zEq(
          retracted.queryAt(BigInt(tx1), BigInt(vt1)),
          store.queryAt(BigInt(tx1), BigInt(vt1))
        )
      ).toBe(true);

      // Physical excision erases pii at BOTH historical tx1 AND current tx2, preserves other, logs hashed receipt
      const excised = retracted.excise("pii", "gdpr", BigInt(tx2 + 1));
      expect(excised.valuesForKey("pii", BigInt(tx1), BigInt(vt1)).length).toBe(
        0
      );
      expect(excised.valuesForKey("pii", BigInt(tx2), BigInt(vt1)).length).toBe(
        0
      );
      expect(excised.valuesForKey("other", BigInt(tx1), BigInt(vt1))).toEqual([
        vRat(rat(BigInt(valOther))),
      ]);
      expect(excised.auditLog.length).toBe(1);
      expect(excised.auditLog[0]?.excisedKeyHash).toBe(sha256Hex("pii"));
      expect(excised.auditLog[0]?.removedCount).toBe(2);
    },
    { arbitrary: { runs: 30 } }
  );
});

describe("Layer 4: Prolly Root, 3-Way KV Merge, OCC & Non-Mutating Overlays", () => {
  it.prop(
    "prollyRoot is invariant under entry insertion order, object field order, and rational normalization",
    { n1: intRange(-20, 20), n2: intRange(-20, 20), scale: intRange(2, 7) },
    ({ n1, n2, scale }) => {
      const a1 = vObj([
        ["b", vRat(rat(BigInt(n1), 1n))],
        ["a", vStr("hello")],
      ]);
      const a2 = vObj([
        ["a", vStr("hello")],
        ["b", vRat(rat(BigInt(n1 * scale), BigInt(scale)))],
      ]);
      const b1 = vRat(rat(BigInt(n2)));
      const r1 = prollyRoot([
        ["k1", a1],
        ["k2", b1],
      ]);
      const r2 = prollyRoot([
        ["k2", b1],
        ["k1", a2],
      ]);
      expect(r1).toBe(r2);
      expect(r1.length).toBe(64);
      // Distinct value changes root
      const r3 = prollyRoot([
        ["k2", vRat(rat(BigInt(n2 + 1)))],
        ["k1", a2],
      ]);
      expect(r3).not.toBe(r1);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "3-way KV merge is commutative and surfaces explicit conflicts on divergent edits",
    {
      b: intRange(0, 10),
      l: intRange(11, 20),
      r: intRange(21, 30),
    },
    ({ b, l, r }) => {
      const base = new Map<string, Val>([
        ["shared", vRat(rat(BigInt(b)))],
        ["leftOnly", vRat(rat(BigInt(b)))],
        ["rightOnly", vRat(rat(BigInt(b)))],
      ]);
      const left = new Map<string, Val>([
        ["shared", vRat(rat(BigInt(l)))],
        ["leftOnly", vRat(rat(BigInt(l)))],
        ["rightOnly", vRat(rat(BigInt(b)))],
      ]);
      const right = new Map<string, Val>([
        ["shared", vRat(rat(BigInt(r)))],
        ["leftOnly", vRat(rat(BigInt(b)))],
        ["rightOnly", vRat(rat(BigInt(r)))],
      ]);
      const mLR = mergeKv3(base, left, right);
      const mRL = mergeKv3(base, right, left);
      // Commutativity of merged map and conflict keys
      expect([...mLR.merged.keys()]).toEqual([...mRL.merged.keys()]);
      for (const [k, v] of mLR.merged) {
        expect(valEq(v, mRL.merged.get(k) as Val)).toBe(true);
      }
      expect(mLR.conflicts.map((c) => c.key)).toEqual(["shared"]);
      expect(mRL.conflicts.map((c) => c.key)).toEqual(["shared"]);
      expect(
        valEq(mLR.merged.get("leftOnly") as Val, vRat(rat(BigInt(l))))
      ).toBe(true);
      expect(
        valEq(mLR.merged.get("rightOnly") as Val, vRat(rat(BigInt(r))))
      ).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "OCC rejects stale revision commits and OverlayStore never mutates its base",
    { v1: intRange(0, 20), v2: intRange(21, 40) },
    ({ v1, v2 }) => {
      const s0 = new VersionedStore();
      const c1 = s0.commit(0n, [["x", vRat(rat(BigInt(v1)))]]);
      expect(c1.ok).toBe(true);
      if (!c1.ok) {
        return;
      }
      expect(c1.store.rev).toBe(1n);
      // Stale commit against rev 0 on s1 fails!
      const stale = c1.store.commit(0n, [["x", vRat(rat(BigInt(v2)))]]);
      expect(stale.ok).toBe(false);
      // Original s0 remained completely immutable
      expect(s0.get("x")).toBeUndefined();
      // OverlayStore isolates speculative writes & deletes
      const ov = new OverlayStore(c1.store.data);
      ov.set("x", vRat(rat(BigInt(v2))));
      ov.set("temp", vStr("speculative"));
      expect(valEq(ov.get("x") as Val, vRat(rat(BigInt(v2))))).toBe(true);
      expect(valEq(c1.store.get("x") as Val, vRat(rat(BigInt(v1))))).toBe(true);
      expect(c1.store.get("temp")).toBeUndefined();
      ov.delete("x");
      expect(ov.get("x")).toBeUndefined();
      expect(valEq(c1.store.get("x") as Val, vRat(rat(BigInt(v1))))).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );
});
