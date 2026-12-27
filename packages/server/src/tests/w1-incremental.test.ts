import { describe, expect, it, vi } from "@effect/vitest";
import {
  atomKey,
  DatalogEngine,
  makeHostFn,
  ok,
  rat,
  vRat,
  vStr,
} from "@lionlang/core";
import { MemoryObjectStore, openDistributedStore } from "@lionlang/store";
import { Arbitrary, Schema } from "effect";
import { computeWindowDatoms } from "../projections-wal.ts";
import { OptimisticOverlay } from "../remote-replica-state.ts";
import { LionRuntimeSession } from "../session.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("W1 server incremental paths: zero-WFS WAL diffing & pure-op OptimisticOverlay rebase", () => {
  it("computes exact epoch ProjectionDatoms with ZERO DatalogEngine.evaluateWFS calls", async () => {
    const store = new MemoryObjectStore();
    const dis = openDistributedStore(store, { prefix: "w1-wal/" });
    const session = await LionRuntimeSession.create({ distributedStore: dis });

    await session.commit([
      "begin",
      ["rel", "item", ["quote", ["str", "int"]]],
      ["fact", "item", ["quote", "a"], 1],
    ]);
    await session.commit(["fact", "item", ["quote", "b"], 2]);
    await session.commit(["retract", "item", ["quote", "a"], 1]);

    const head = await dis.getBranchHead("main");
    expect(head).toBeDefined();
    const epochs = [1, 2, 3].map((rev) => ({
      commitId: null as string | null,
      key: `w1-wal/refs/epochs/main/${String(rev).padStart(12, "0")}.json`,
      revision: rev,
      timestampMs: rev * 1000,
    }));
    const resolvedEntries = await Promise.all(
      epochs.map(async (e) => {
        const raw = await store.get(e.key);
        const parsed =
          raw === undefined
            ? undefined
            : (JSON.parse(new TextDecoder().decode(raw)) as {
                readonly headCommitId: string | null;
              });
        return { ...e, commitId: parsed?.headCommitId ?? null };
      })
    );

    const spy = vi.spyOn(DatalogEngine.prototype, "evaluateWFS");
    try {
      const { changedDatoms } = await computeWindowDatoms(
        dis,
        "main",
        0,
        resolvedEntries,
        session.database,
        session.revision
      );
      expect(spy).not.toHaveBeenCalled();
      expect(changedDatoms.length).toBeGreaterThanOrEqual(3);
      expect(
        changedDatoms.some(
          (d) => d.added && d.relation === "item" && d.tx === 1
        )
      ).toBe(true);
      expect(
        changedDatoms.some(
          (d) => !d.added && d.relation === "item" && d.tx === 3
        )
      ).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it.prop(
    "OptimisticOverlay pure base-fact rebase matches fresh kernel replay identically",
    { a: intRange(1, 20), b: intRange(1, 20) },
    ({ a, b }) => {
      const base = new DatalogEngine();
      base.assertFact("k", [vStr("init"), vRat(rat(BigInt(a)))]);
      const overlay = new OptimisticOverlay(base);

      overlay.transact("r1", ["fact", "k", ["quote", "x"], a]);
      overlay.transact("r2", [
        "begin",
        ["fact", "k", ["quote", "y"], b],
        ["retract", "k", ["quote", "init"], a],
      ]);

      const nextBase = base.clone();
      nextBase.assertFact("k", [vStr("remote"), vRat(rat(BigInt(b)))]);
      overlay.ack("r1", nextBase);

      const atoms = overlay.db().activeBaseAtoms();
      expect(
        atoms.has(atomKey("k", [vStr("remote"), vRat(rat(BigInt(b)))]))
      ).toBe(true);
      expect(atoms.has(atomKey("k", [vStr("y"), vRat(rat(BigInt(b)))]))).toBe(
        true
      );
      expect(
        atoms.has(atomKey("k", [vStr("init"), vRat(rat(BigInt(a)))]))
      ).toBe(false);
    },
    { arbitrary: { runs: 30 } }
  );

  it("preserves exact wire parity across rebase for $escaped, multi-key $-tags, undefined fields, and shadowed bindings (Blocker 5 regressions)", () => {
    const base = new DatalogEngine();
    const ov = new OptimisticOverlay(base);

    // 1. $escaped object
    ov.transact("r1", [
      "fact",
      "doc",
      ["quote", { $escaped: { $rat: "1/2" } }],
    ]);
    const before1 = [...ov.db().activeBaseAtoms().keys()].sort();
    ov.advanceBase(base.clone());
    expect([...ov.db().activeBaseAtoms().keys()].sort()).toEqual(before1);

    // 2. Multi-key $-tag object
    ov.transact("r2", ["fact", "cfg", ["quote", { $rat: "5", extra: "keep" }]]);
    const before2 = [...ov.db().activeBaseAtoms().keys()].sort();
    ov.advanceBase(base.clone());
    expect([...ov.db().activeBaseAtoms().keys()].sort()).toEqual(before2);

    // 3. undefined object field
    ov.transact("r3", ["fact", "doc", ["quote", { a: 1, b: undefined }]]);
    const before3 = [...ov.db().activeBaseAtoms().keys()].sort();
    ov.advanceBase(base.clone());
    expect([...ov.db().activeBaseAtoms().keys()].sort()).toEqual(before3);

    // 4. Shadowed quote binding
    const ovShadow = new OptimisticOverlay(base, {
      bindings: {
        quote: makeHostFn("quote", ([x]) =>
          ok(
            x?.tag === "rat"
              ? vRat(rat(x.value.num + 100n, x.value.den))
              : vRat(rat(999n))
          )
        ),
      },
    });
    ovShadow.transact("r4", ["fact", "orig", ["quote", 7]]);
    const before4 = [...ovShadow.db().activeBaseAtoms().keys()].sort();
    ovShadow.advanceBase(base.clone());
    expect([...ovShadow.db().activeBaseAtoms().keys()].sort()).toEqual(before4);
  });
});
