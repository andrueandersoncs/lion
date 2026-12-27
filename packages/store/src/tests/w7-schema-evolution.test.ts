import { describe, expect, it } from "@effect/vitest";
import {
  createKernel,
  keyCmp,
  rat,
  type Val,
  valKey,
  vRat,
  vStr,
  zAdd,
  zEq,
  zFromEntries,
  zIsPos,
  zLe,
  zMerge3,
  zNeg,
  zSingle,
  zTotal,
  zZero,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  addOptionalWithDefaultLens,
  bijToLens,
  canonDel,
  canonGet,
  canonOfEntries,
  canonRecEq,
  canonRecFromKey,
  canonRecKey,
  canonRecProllyHash,
  canonSet,
  centsToDollarsBij,
  checkF1Invariants,
  composeBijLens,
  composeLens,
  convertFieldValueBij,
  createF1Cluster,
  createWithDefault,
  defaultMaterializeLens,
  editLensBwdDelta,
  type F1Stage,
  f1AdvanceNode,
  f1Backfill,
  f1Delete,
  f1Read,
  f1RollbackStage,
  f1Upsert,
  idLens,
  liftBijLensZSet,
  normalizeDefaultField,
  renameFieldBij,
  rowUpdateDelta,
  stageDist,
  stageRank,
  swapFieldBij,
  unliftBijLensZSet,
} from "../schema-evolution.ts";

type R = ReturnType<typeof canonOfEntries>;
type F1 = ReturnType<typeof createF1Cluster>;
type Z = ReadonlyMap<string, bigint>;
type L = ReturnType<typeof idLens<R>>;
type SR = Record<string, F1Stage>;
type EC = ErrorConstructor;
type F2 = (a: R, b: R) => unknown;
const [nil, u] = [null as never, undefined as never];
const [idR, idV] = [(x: R) => x, (v: Val) => v];
const { array: aArr, map: aMap, schema: aSch } = Arbitrary;
const st = <F extends Schema.Struct.Fields>(f: F) => aSch(Schema.Struct(f));
const rng = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));
const aM = <T>(a: Arbitrary.Arbitrary<T>, maxLength: number, minLength = 0) =>
  aArr(a, { maxLength, minLength });
const q = (n: number | bigint, d: number | bigint = 1n): Val => vRat(rat(n, d));
const mkRec = (...es: (readonly [string, Val])[]) => canonOfEntries(es);
const at = <T>(xs: readonly T[], i: number) =>
  xs[((i % xs.length) + xs.length) % xs.length] as T;
const eqR = (a: R, b: R, ok = true) => expect(canonRecEq(a, b)).toBe(ok);
const eqZ = (a: Z, b: Z) => expect(zEq(a, b)).toBe(true);
const okF1 = (c: F1) => expect(checkF1Invariants(c).ok).toBe(true);
const errT = <T>(a: readonly T[], f: (x: T) => unknown, e: EC = RangeError) => {
  for (const x of a) {
    expect(() => f(x)).toThrow(e);
  }
};
const allThrow = (fs: (() => unknown)[], e: EC = RangeError) =>
  errT(fs, (f) => f(), e);
const mutP = (o: unknown, k: string | number, v: unknown) => () => {
  (o as Record<string | number, unknown>)[k] = v;
};
const adv = (c: F1, ns: readonly string[], s: F1Stage) =>
  ns.reduce((a, n) => f1AdvanceNode(a, n, s), c);
const rRat = (num: bigint, den: bigint) =>
  ({ tag: "rat", value: { den, num } }) as Val;
const mkF1 = (ns: SR, t = {}, bf: unknown = true, idx = new Map()): F1 => ({
  backfilled: bf as boolean,
  idx,
  nodeStages: new Map(Object.entries(ns)),
  tbl: new Map(Object.entries(t)),
});
const f1Bits = (c: F1) => {
  const r = checkF1Invariants(c);
  const b = (x: boolean) => (x ? "1" : "0");
  return `${b(r.ok)}${b(r.twoVersionLease)}${b(r.noOrphanWrite)}${b(r.indexConsistent)}${b(r.noDanglingRead)}`;
};
const lOk = (c: F1, n: string, t: F1Stage) =>
  [...c.nodeStages].every(([id, s]) => id === n || stageDist(s, t) <= 1);

const N2 = ["n0", "n1"] as const;
const NODES = ["n0", "n1", "n2"] as const;
const PKS = ["pk0", "pk1", "pk2", "pk3"] as const;
const IDXS = ["v0", "v1", "v2"] as const;
const KEYS = ["a", "b", "c", "hidden", "price", "status"] as const;
const STAGES = ["absent", "deleteOnly", "writeOnly", "public"] as const;
const c2d = centsToDollarsBij;
const priceBij = convertFieldValueBij("price", c2d.fwd, c2d.bwd);
const sh = (s: bigint) => (v: Val) =>
  v.tag === "rat" ? vRat(rat(v.value.num + s * v.value.den, v.value.den)) : v;
const off7 = convertFieldValueBij("b", sh(7n), sh(-7n));
const recArb = aMap(aM(st({ k: rng(0, 5), v: rng(-50, 50) }), 6), (p) =>
  canonOfEntries(p.map(({ k, v }) => [at(KEYS, k), q(v)]))
);
const richArb = aMap(
  st({ d: rng(1, 12), k: rng(0, 9), n: rng(-100, 100) }),
  ({ d, k, n }): Val => {
    const [s, t]: [Val, Val] = [vStr(`k${d}`), { tag: "bool", value: true }];
    const vs: Val[] = [
      { tag: "null" },
      { tag: "bool", value: n % 2 === 0 },
      q(n, d),
      vStr(`v"${n}\\${d}\n✓`),
      { items: [q(n), s], tag: "arr" },
      { fields: Object.entries({ a: s, z: q(n) }).reverse(), tag: "obj" },
      { args: [q(n), t], ctor: "Pair", tag: "adt" },
      { id: n, tag: "unknown" },
      { label: `h_${n}`, tag: "hole" },
      { tag: "bel", value: { hi: (n & 1) === 1, lo: (n & 2) === 2 } },
    ];
    return at(vs, k);
  }
);
const sF = (r: R, k: string, n: number) => (n <= 5 ? canonSet(r, k, q(n)) : r);
const recZArb = aMap(
  aM(st({ a: rng(-5, 6), b: rng(-5, 6), p: rng(-500, 500), w: rng(-3, 3) }), 8),
  (xs): Z =>
    zFromEntries(
      xs.map((x) => [
        canonRecKey(sF(sF(mkRec(["price", q(x.p)]), "a", x.a), "b", x.b)),
        BigInt(x.w),
      ])
    )
);
const big = rng(-50_000, 50_000);
const f1OpArb = st({ i: rng(0, 2), k: rng(0, 4), n: rng(0, 2), p: rng(0, 3) });
const vwb = (l: L, s: R, v1: R, v2: R) => {
  eqR(l.put(l.get(s), s), s);
  eqR(l.get(l.put(v1, s)), v1);
  eqR(l.get(l.put(v2, s)), v2);
  eqR(l.put(v2, l.put(v1, s)), l.put(v2, s));
};

describe("W7 @lionlang/store: Live Schema Evolution & Upgrade Safety (S-08)", () => {
  it.prop(
    "CanonRec: sorted iteration, extensionality, Prolly tamper detection, and key bijection",
    { keys: aM(aSch(rng(0, 5)), 6), vals: aM(richArb, 6) },
    ({ keys, vals }) => {
      const r1 = canonOfEntries(
        keys.slice(0, vals.length).map((k, i) => [at(KEYS, k), vals[i] as Val])
      );
      const sorted = [...r1.keys()].every(
        (k, i, a) => i === 0 || keyCmp(a[i - 1] as string, k) === -1
      );
      const key = canonRecKey(r1);
      const mut = canonSet(r1, "sentinel", q(12345678901234567890n, 7n));
      const back = canonRecFromKey(key);
      eqR(back, r1);
      eqR(r1, mut, false);
      const [h, kM] = [canonRecProllyHash, canonRecKey(mut)];
      const ok1 = sorted && canonRecKey(back) === key && key !== kM;
      expect(ok1 && h(r1) !== h(mut)).toBe(true);
      eqR(canonDel(mut, "sentinel"), r1);
    }
  );
  it.prop(
    "Cambria VWB Lens Laws (GetPut, PutGet, PutPut) across all combinators and compositions",
    { c1: big, c2: big, s: recArb, v1: recArb, v2: recArb },
    ({ c1, c2, s, v1, v2 }) => {
      const [d, del, set] = [q(0), canonDel, canonSet];
      const [sB, v1A, v2A] = [del(s, "b"), del(v1, "a"), del(v2, "a")];
      const [v1H, v2H] = [del(v1, "hidden"), del(v2, "hidden")];
      const [ren, sw] = [renameFieldBij("a", "b"), swapFieldBij("a", "b")];
      const opt = addOptionalWithDefaultLens("hidden", d);
      vwb(idLens<R>(), s, v1, v2);
      vwb(bijToLens(ren), sB, v1A, v2A);
      vwb(bijToLens(sw), s, v1, v2);
      vwb(bijToLens(swapFieldBij("a", "a")), s, v1, v2);
      vwb(opt, s, v1H, v2H);
      const cr = createWithDefault(v1H, "hidden", d);
      eqR(opt.get(cr), v1H);
      expect(valKey(canonGet(cr, "hidden") as Val)).toBe(valKey(d));
      const stR = (r: R) => set(r, "status", canonGet(r, "status") ?? d);
      const mat = defaultMaterializeLens("status", d);
      vwb(mat, normalizeDefaultField(s, "status", d), stR(v1), stR(v2));
      const pf = (r: R, n: number) => set(r, "price", c2d.fwd(q(n)));
      vwb(bijToLens(priceBij), set(s, "price", q(c1)), pf(v1, c1), pf(v2, c2));
      const cL = composeLens(bijToLens(sw), bijToLens(off7));
      vwb(composeLens(cL, opt), s, v1H, v2H);
      vwb(bijToLens(composeBijLens(ren, off7)), sB, v1A, v2A);
    }
  );
  it.prop(
    "Signed Z-Set Delta Transport preserves weight, linearity, cancellation, round-trip, CALM, and zMerge3",
    { a: recZArb, b: recZArb, base: recZArb, r1: recArb, r2: recArb },
    ({ a, b, base, r1, r2 }) => {
      const l1 = swapFieldBij("a", "b");
      const opt = addOptionalWithDefaultLens("hidden", q(0));
      const comp = composeBijLens(l1, priceBij);
      const lift = (z: Z) => liftBijLensZSet(comp, z);
      const [la, lb, d12] = [lift(a), lift(b), rowUpdateDelta(r1, r2)];
      expect([zTotal(la), zTotal(lb)]).toEqual([zTotal(a), zTotal(b)]);
      eqZ(lift(zAdd(a, b)), zAdd(la, lb));
      eqZ(lift(zNeg(a)), zNeg(la));
      eqZ(zAdd(la, lift(zNeg(a))), zZero());
      eqZ(unliftBijLensZSet(comp, la), a);
      eqZ(lift(unliftBijLensZSet(comp, la)), la);
      eqZ(la, liftBijLensZSet(priceBij, liftBijLensZSet(l1, a)));
      const mOk = (!zIsPos(a) || zIsPos(la)) && (!zLe(a, b) || zLe(la, lb));
      expect(mOk).toBe(true);
      eqZ(lift(zMerge3(base, a, b)), zMerge3(lift(base), la, lb));
      eqZ(rowUpdateDelta(r1, r1), zZero());
      eqZ(
        zAdd(zSingle(canonRecKey(r1), 1n), d12),
        zSingle(canonRecKey(r2), 1n)
      );
      eqZ(liftBijLensZSet(l1, d12), rowUpdateDelta(l1.fwd(r1), l1.fwd(r2)));
      eqZ(editLensBwdDelta(opt, r1, opt.get(r1)), zZero());
    }
  );
  it.prop(
    "F1 mixed-version interleaving maintains invariants across upserts, deletes, advances, backfills, rollbacks",
    { ops: aM(f1OpArb, 45, 5) },
    ({ ops }) => {
      let c = createF1Cluster(NODES);
      const tryOp = (ok: boolean, fn: () => F1) => {
        if (!ok) {
          expect(fn).toThrow();
          return c;
        }
        return fn();
      };
      okF1(c);
      for (const op of ops) {
        const [n, pk] = [at(NODES, op.n), at(PKS, op.p)];
        const ord = stageRank(c.nodeStages.get(n) as F1Stage);
        const [nx, pv] = [STAGES[ord + 1], STAGES[ord - 1]];
        const okA = !!nx && lOk(c, n, nx) && (nx !== "public" || c.backfilled);
        const okB = [...c.nodeStages.values()].every((s) => stageRank(s) >= 2);
        const step = [
          () => f1Upsert(c, n, pk, at(IDXS, op.i)),
          () => f1Delete(c, n, pk),
          () => (nx ? tryOp(okA, () => f1AdvanceNode(c, n, nx)) : c),
          () => tryOp(okB, () => f1Backfill(c)),
          () => (pv ? tryOp(lOk(c, n, pv), () => f1RollbackStage(c, n)) : c),
        ];
        c = (step[op.k] as () => F1)();
        okF1(c);
      }
    }
  );
  it.prop(
    "F1 full 4-stage online upgrade with mixed writes and lossless rollback preserves tbl and empties idx",
    { ops: aM(f1OpArb, 20, 4) },
    ({ ops }) => {
      let c = createF1Cluster(NODES);
      let cur = 0;
      for (const t of ["deleteOnly", "writeOnly", "public"] as const) {
        c = t === "public" ? f1Backfill(c) : c;
        for (const n of NODES) {
          const o = at(ops, cur++);
          const [wn, pk] = [at(NODES, o.n), at(PKS, o.p)];
          c = f1AdvanceNode(c, n, t);
          const del = o.k % 3 === 0;
          c = del ? f1Delete(c, wn, pk) : f1Upsert(c, wn, pk, at(IDXS, o.i));
          okF1(c);
        }
      }
      expect(f1Bits(c)).toBe("11111");
      const saved = [...c.tbl.entries()];
      for (const n of [...NODES, ...NODES, ...NODES]) {
        c = f1RollbackStage(c, n);
        okF1(c);
      }
      const abs = [...c.nodeStages.values()].every((s) => s === "absent");
      expect([abs, c.idx.size, [...c.tbl.entries()]]).toEqual([true, 0, saved]);
    }
  );
  it("Scaling: 250-record Cambria Z-set 3-way merge, 200-field sticky parse, and 500-op 5-node F1 lifecycle", () => {
    const ren = renameFieldBij("amount_cents", "price");
    const pipe = composeBijLens(ren, priceBij);
    const lift = (z: Z) => liftBijLensZSet(pipe, z);
    const rk = (c: number, id: number) =>
      canonRecKey(mkRec(["amount_cents", q(c)], ["id", q(id)]));
    const rows = Array.from({ length: 250 }, (_, i) => [rk(i * 10 + 1, i), 1n]);
    const base = zFromEntries(rows as [string, bigint][]);
    const l = zAdd(base, zSingle(rk(11, 1), -1n));
    const r = zAdd(base, zSingle(rk(9999, 999), 1n));
    const merged = zMerge3(base, l, r);
    const lifted = lift(merged);
    expect(zTotal(lifted)).toBe(250n);
    eqZ(lifted, zMerge3(lift(base), lift(l), lift(r)));
    eqZ(unliftBijLensZSet(pipe, lifted), merged);
    const wEs = Array.from({ length: 200 }, (_, i) => [`f${i}`, q(i, 3)]);
    const wide = canonOfEntries(wEs as [string, Val][]);
    eqR(canonRecFromKey(canonRecKey(wide)), wide);
    const ns = ["n0", "n1", "n2", "n3", "n4"] as const;
    let f1 = createF1Cluster(ns);
    for (let i = 0; i < 100; i++) {
      f1 = f1Upsert(f1, at(ns, i), `pk${i % 40}`, `k${i % 15}`);
    }
    for (const s of ["deleteOnly", "writeOnly", "public"] as const) {
      f1 = s === "public" ? f1Backfill(f1) : f1;
      for (const n of ns) {
        f1 = f1AdvanceNode(f1, n, s);
        for (let j = 0; j < 20; j++) {
          const [pk, d] = [`pk${(j * 3) % 40}`, j % 4 === 0 && s !== "public"];
          const [n1, n2, k] = [
            at(ns, j + 1),
            at(ns, j + 2),
            `k${(j + 5) % 15}`,
          ];
          f1 = d ? f1Delete(f1, n1, pk) : f1Upsert(f1, n2, pk, k);
        }
        okF1(f1);
      }
    }
    expect(f1Bits(f1)).toBe("11111");
  });
  it("Controls 1-6, non-canonical/stateful BijLenses, malformed keys, bad cents, and bad F1 args", () => {
    const c1 = createF1Cluster(N2);
    const c2d0 = adv(createF1Cluster(NODES), NODES, "deleteOnly");
    const c2 = adv(c2d0, ["n1", "n2"], "writeOnly");
    const c6a = createF1Cluster(N2, new Map([["pk5", "v77"]]));
    const c6d = adv(c6a, N2, "deleteOnly");
    const c6w = adv(c6d, N2, "writeOnly");
    const j1 = mkF1({ n0: "absent", n1: "public" });
    const del = f1Delete(f1Upsert(j1, "n1", "pk1", "v42"), "n0", "pk1");
    const j2 = mkF1({ n0: "deleteOnly", n1: "writeOnly", n2: "public" });
    const ins = f1Upsert(j2, "n0", "pk7", "v100");
    const sk6 = mkF1({ n0: "public", n1: "writeOnly" }, { pk5: "v77" }, false);
    const c126 = `${del.tbl.get("pk1")}|${f1Read(del, "n1", "v42", "pk1")}|${f1Bits(del)};${ins.tbl.get("pk7")}|${f1Read(ins, "n2", "v100", "pk7")}|${f1Bits(ins)};${f1Read(sk6, "n0", "v77", "pk5")}|${f1Bits(sk6)}`;
    expect(c126).toBe("undefined|true|00000;v100|false|00100;false|01100");
    const [hid, hk] = [mkRec(["a", q(10)], ["hidden", q(99)]), "hidden"];
    const lossy: L = { get: (s) => canonDel(s, hk), put: (v) => v };
    const safe = addOptionalWithDefaultLens(hk, q(0));
    eqR(lossy.put(lossy.get(hid), hid), hid, false);
    eqR(safe.put(safe.get(hid), hid), hid);
    const mv = (a: string, b: string) => (r: R) =>
      r.has(a) ? canonSet(canonDel(r, a), b, r.get(a) as Val) : r;
    const naive: L = { get: mv("a", "b"), put: mv("b", "a") };
    const col = mkRec(["a", q(10)], ["b", q(20)]);
    eqR(naive.put(naive.get(col), col), col, false);
    eqR(naive.get(naive.put(col, col)), col, false);
    const [ren, sw] = [renameFieldBij("a", "b"), swapFieldBij("a", "b")];
    const [r4, r4b] = [mkRec(["a", q(42)]), mkRec(["b", q(42)])];
    const [k1, k2] = [canonRecKey(r4), canonRecKey(r4b)];
    const [s1, r2] = [zSingle(k1, 1n), zSingle(k2, -1n)];
    const leak = zAdd(s1, r2);
    const lS = `${leak.get(k1)},${leak.get(k2)},${zEq(leak, zZero())}`;
    expect(lS).toBe("1,-1,false");
    eqZ(zAdd(s1, unliftBijLensZSet(sw, r2)), zZero());
    eqZ(zAdd(liftBijLensZSet(sw, s1), r2), zZero());
    class ClsBij {
      readonly p = ["a", "b"] as const;
      fwd(r: R) {
        return swapFieldBij(...this.p).fwd(r);
      }
      bwd(r: R) {
        return this.fwd(r);
      }
    }
    const selfInv = {
      bwd(r: R) {
        return this.fwd(r);
      },
      fwd: (r: R) => sw.fwd(r),
    };
    for (const b of [selfInv, new ClsBij()]) {
      const [s2, l] = [zSingle(k2, 1n), bijToLens(b)];
      eqZ(liftBijLensZSet(b, s1), s2);
      eqZ(unliftBijLensZSet(b, s2), s1);
      eqR(l.get(r4), r4b);
      eqR(l.put(r4b, r4), r4);
    }
    const [rA, rB] = [mkRec(["a", q(1)]), mkRec(["a", q(2)])];
    const [kA, kB] = [canonRecKey(rA), canonRecKey(rB)];
    const [zA, zB] = [zSingle(kA, 1n), zSingle(kB, 1n)];
    const [zSame, zOpp] = [zAdd(zA, zB), zAdd(zA, zSingle(kB, -1n))];
    const pr = (ks: string[]) => new Map(ks.map((k) => [k, q(1)])) as never;
    const sneak = {
      bwd: (v: R) => ([...v.keys()][0] === "x" ? rA : rB),
      fwd: (s: R) =>
        pr(valKey(s.get("a") as Val) === "q:1" ? ["x", "y"] : ["y", "x"]),
    };
    const mkSt = () => {
      const log: R[] = [];
      const fwd = (s: R) => (log.push(s) >= 0 ? mkRec(["x", q(0)]) : s);
      return { bwd: () => log.shift() ?? mkRec(), fwd };
    };
    const badKs =
      '|""|q:42|{"b":q:1,"a":q:2}|{"a":q:1,"a":q:2}|{"a":q:2/4}|{"a":q:+1}|{"a":sk:1:x}|{"a":q:1}x|{"a":u:01}|{"a":u:-0}|{"a":q:0/0}';
    const mat = defaultMaterializeLens("status", vStr("open"));
    const c2s = `${valKey(c2d.fwd(rRat(200n, 2n)))}|${valKey(c2d.bwd(rRat(2n, 4n)))}`;
    expect(c2s).toBe("q:1|q:50");
    const adv1 = (s: F1Stage) => f1AdvanceNode(c1, "n0", s);
    const advP = (x: F1) => f1AdvanceNode(x, "n2", "public");
    errT(["public", "writeOnly", "BOGUS"] as F1Stage[], adv1);
    errT([c2, { ...c2, backfilled: true }], advP);
    errT([[], ["n0", "n0"]], createF1Cluster);
    errT([col, mkRec(["b", q(20)])], ren.fwd);
    errT([col, mkRec(["a", q(10)])], ren.bwd);
    errT([zSame, zOpp, zB], (z) => liftBijLensZSet(sneak, z));
    errT([zSame, zOpp], (z) => liftBijLensZSet(mkSt(), z));
    errT(badKs.split("|"), canonRecFromKey);
    errT([q(1, 2), vStr("100")], c2d.fwd);
    errT([q(1, 3), { tag: "null" }], c2d.bwd);
    const mkHB = (rev = false) => {
      let n = 0;
      const d = (r: R) => canonDel(r, "n");
      const s = (r: R) => canonSet(r, "n", q(n++));
      return rev ? { bwd: s, fwd: d } : { bwd: d, fwd: s };
    };
    const badSt = mkF1({ n0: "BOGUS" as F1Stage }, {}, false);
    const badBf = mkF1({ n0: "writeOnly" }, {}, "false");
    const oIdx = new Map([["k", new Set(["p"])]]);
    const orph = mkF1({ n0: "writeOnly" }, {}, false, oIdx);
    const invS = [badSt, badBf, orph].map((x) => {
      const r = checkF1Invariants(x);
      return `${r.ok}|${r.twoVersionLease}|${r.noOrphanWrite}|${r.violations[0]}`;
    });
    expect(`${invS.join(";")}|${f1Read(c6a, "n0", "v77", "missing")}`).toBe(
      "false|false|true|invalidStage;false|true|true|invalidBackfilled;false|true|false|orphan index entry|false"
    );
    const mkW = (w: unknown) => new Map([[kA, w as never]]) as Z;
    const badWs = [...["1", { valueOf: () => 1n }].map(mkW), "" as never];
    const zAn0 = zSingle(canonRecKey(mkRec(["a", q(1)], ["n", q(0)])), 1n);
    for (const [i, lf] of [liftBijLensZSet, unliftBijLensZSet].entries()) {
      errT(badWs, (z) => lf(sw, z));
      errT([zZero(), zA], (z) => lf(nil, z));
      errT([false, true], (v) => lf(mkHB(v), v === (i === 0) ? zAn0 : zA));
    }
    const tg = (x: F1) => (x === badSt ? "deleteOnly" : "public");
    errT([badSt, badBf, orph, c6w], (x) => f1AdvanceNode(x, "n0", tg(x)));
    errT([c6a, c6d, orph], f1Backfill);
    errT([c1, orph], (x) => f1RollbackStage(x, "n0"));
    const badT = ["", ["ab"], [["p", "k", "x"]], [["p"]]] as never[];
    errT(badT, (t) => createF1Cluster(N2, t));
    errT([nil, { put: () => rA } as never], (l) => editLensBwdDelta(l, rA, rA));
    errT([u, "v77"], (k) => f1Read(c6a, "n0", k, k === u ? "pk5" : u));
    allThrow([
      () => stageRank("BOGUS" as F1Stage),
      () => f1Upsert(badBf, "n0", "p", "k"),
      () => f1Delete(badBf, "n0", "p"),
      () => f1Upsert(c6a, "n0", "pk5", u),
      () => f1Delete(c6a, "n0", u),
      () => f1Upsert(c1, "missing", "pk1", "v1"),
      () => f1Read(c1, "missing", "v1", "pk1"),
      () => safe.put(hid, hid),
      () => createWithDefault(hid, hk, q(0)),
      () => renameFieldBij("a", "a"),
      () => unliftBijLensZSet({ bwd: sneak.fwd, fwd: sneak.bwd }, zSame),
      () => liftBijLensZSet({ bwd: idR, fwd: () => mkRec() }, zA),
      () => canonOfEntries("" as never),
      () => bijToLens(nil),
      () => convertFieldValueBij("a", nil, idV),
      () => convertFieldValueBij("a", idV, nil),
      () => mat.get(mkRec(["status", vStr("open")])),
      () => mat.put(mkRec(), mkRec()),
    ]);
    expect(c6a.tbl.get("pk5")).toBe("v77");
  });
  it("Sealed CanonRec boundary: rejects forged records, post-seal mutations, malformed/cyclic Vals", () => {
    const kern = createKernel();
    const rule = ["rule", "r", ["exists", ["?s"], ["u", "?s"]], ["a", 1]];
    kern.eval(["begin", ["fact", "a", 1], rule]);
    const atoms = [...kern.state.db.evaluateWFS().atomsByKey.values()];
    const sk = atoms.find((x) => x.rel === "u")?.args[0] as Val;
    expect(valKey(sk).startsWith("sk:")).toBe(true);
    const ok = mkRec(
      ["a", q(1)],
      ["arr", { items: [q(2)], tag: "arr" }],
      ["adt", { args: [q(3)], ctor: "C", tag: "adt" }],
      ["b", { tag: "bel", value: { hi: true, lo: false } }],
      ["o", { fields: [["x", q(4)]], tag: "obj" }]
    );
    const z1 = zSingle(canonRecKey(ok), 1n);
    const rawM = (es: [string, Val][]) => new Map(es) as unknown as R;
    const a1: [string, Val] = ["a", q(1)];
    const dup = (v: Val): [string, Val][] => [a1, ["a", v]];
    const [b0, sp] = [rRat(0n, 0n), new Array(1) as Val[]];
    const cyc: Val = { items: [], tag: "arr" };
    (cyc.items as Val[]).push(cyc);
    const w3 = (x: Val[], o: unknown): Val[] => [
      { items: x, tag: "arr" },
      { fields: o as never, tag: "obj" },
      { args: x, ctor: "P", tag: "adt" },
    ];
    const zRat = [b0, ...w3([b0], [["k", b0]])];
    const uIds = [Number.NaN, Number.POSITIVE_INFINITY, 1.5, 2 ** 53];
    const badU: Val[] = uIds.map((id) => ({ id, tag: "unknown" }));
    const badVals: Val[] = [
      ...[...zRat, ...w3(sp, sp), ...badU],
      ...[rRat(1n, 0n), rRat(1n, -2n), sk, cyc, nil],
      { fields: dup(b0), tag: "obj" },
      { tag: Object.create(null) } as never,
      { tag: "__proto__" } as never,
    ];
    const mVals: Val[] = [q(1), ...zRat, rRat(1n, -2n), badU[0] as Val, sk];
    const forged: R[] = [
      ...mVals.map((v) => rawM([["a", v]])),
      rawM(Object.entries({ b: q(1), a: q(2) })),
      new Proxy(ok, {}),
      Object.create(ok),
      nil,
    ];
    const bijs = [
      renameFieldBij("p", "q"),
      swapFieldBij("p", "q"),
      swapFieldBij("a", "a"),
      convertFieldValueBij("a", idV, idV),
    ];
    const f2 = (fn: F2) => [(f: R) => fn(f, ok), (f: R) => fn(ok, f)];
    const chkRec: ((f: R) => unknown)[] = [
      ...[canonRecKey, canonRecProllyHash],
      (f) => canonGet(f, "a"),
      (f) => canonSet(f, "k", q(1)),
      ...["a", "missing"].map((k) => (f: R) => canonDel(f, k)),
      (f) => canonRecEq(f, f),
      (f) => createWithDefault(f, "z", q(0)),
      (f) => normalizeDefaultField(f, "z", q(0)),
      (f) => editLensBwdDelta({ get: idR, put: () => f }, ok, ok),
      ...[canonRecEq, rowUpdateDelta].flatMap(f2),
      ...f2((a, b) => editLensBwdDelta(idLens<R>(), a, b)),
      ...bijs.flatMap((b) => [b.fwd, b.bwd]),
      ...[addOptionalWithDefaultLens, defaultMaterializeLens]
        .map((fn) => fn("z", q(0)))
        .flatMap((l) => [l.get, ...f2(l.put)]),
      ...[liftBijLensZSet, unliftBijLensZSet].flatMap((lf) => [
        (f: R) => lf({ bwd: idR, fwd: () => f }, z1),
        (f: R) => lf({ bwd: () => f, fwd: idR }, z1),
      ]),
    ];
    for (const f of forged) {
      errT(chkRec, (fn) => fn(f));
    }
    const ks: string[] = [];
    ok.forEach((v, k, m) => {
      expect(m === ok && ks.push(k) > 0).toBe(true);
      expect(() => Map.prototype.set.call(m, "e", v)).toThrow(TypeError);
    });
    expect(ks).toEqual(["a", "adt", "arr", "b", "o"]);
    const g = (k: string) => canonGet(ok, k) as Record<string, unknown>;
    const muts = [
      () => Map.prototype.set.call(ok, "e", q(9)),
      () => Map.prototype.delete.call(ok, "a"),
      ...["size", "extra"].map((k) => mutP(ok, k, 99)),
      mutP(g("a").value, "num", 9n),
      mutP(g("b").value, "lo", true),
      () => (g("arr").items as Val[]).push(q(1)),
      () => (g("adt").args as Val[]).push(q(1)),
      mutP((g("o").fields as unknown[])[0], 0, "z"),
      () => (g("o").fields as unknown[]).push(["z", q(1)]),
    ];
    allThrow(muts, TypeError);
    const cv = (v: Val, fn = () => v) => convertFieldValueBij("a", fn, fn);
    const chkVal: ((v: Val) => unknown)[] = [
      (v) => canonOfEntries([["a", v]]),
      (v) => canonOfEntries(dup(v)),
      (v) => canonSet(ok, "k", v),
      (v) => createWithDefault(ok, "z", v),
      (v) => addOptionalWithDefaultLens("z", v),
      (v) => defaultMaterializeLens("z", v),
      ...["z", "a"].map((k) => (v: Val) => normalizeDefaultField(ok, k, v)),
      ...["fwd", "bwd"].map((m) => (v: Val) => cv(v)[m as "fwd" | "bwd"](ok)),
      ...[c2d.fwd, c2d.bwd],
    ];
    for (const bv of badVals) {
      errT(chkVal, (fn) => fn(bv));
    }
    const [leaf, nz] = [vStr("x"), mkRec(["u", { id: -0, tag: "unknown" }])];
    const g0 = (canonGet(nz, "u") as { id: number }).id;
    const dK = canonRecKey(mkRec(["d", { items: [leaf, leaf], tag: "arr" }]));
    expect(`${canonRecKey(nz)}|${Object.is(g0, 0)}|${dK}`).toBe(
      '{"u":u:0}|true|{"d":[s:"x",s:"x"]}'
    );
  });
});
