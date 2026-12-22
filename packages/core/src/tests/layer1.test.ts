import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { DatalogEngine, makeDeferredFilter, type RelGoal } from "../datalog.ts";
import { ok } from "../effect.ts";
import {
  CongruenceEngine,
  checkCongCert,
  checkCongConflictCert,
  ftApp,
  ftConst,
} from "../euf-chase.ts";
import { rat } from "../rational.ts";
import {
  BEL_F,
  BEL_T,
  BEL_U,
  type Val,
  vArr,
  valCmp,
  valEq,
  valKey,
  vObj,
  vRat,
  vStr,
  vUnknown,
} from "../value.ts";
import {
  zAdd,
  zEq,
  zFilter,
  zFromEntries,
  zJoin,
  zJoinDelta,
  zMerge3,
  zNeg,
  zSub,
  zWeight,
  zZero,
} from "../zset.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const zEntriesArb = Arbitrary.schema(
  Schema.Array(
    Schema.Tuple([
      Schema.Literals(["a", "b", "c", "d"]),
      Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
    ])
  ).check(Schema.isMaxLength(8))
);

const edgeListArb = Arbitrary.schema(
  Schema.Array(
    Schema.Tuple([
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
      Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 })),
    ])
  ).check(Schema.isMaxLength(7))
);

const toZSet = (entries: readonly (readonly [string, number])[]) =>
  zFromEntries(entries.map(([k, w]) => [k, BigInt(w)] as const));

describe("Layer 1: Z-Sets & DBSP Bilinear Incrementalism", () => {
  it.prop(
    "satisfies abelian group laws and exact subtraction cancellation",
    { a: zEntriesArb, b: zEntriesArb, c: zEntriesArb },
    ({ a, b, c }) => {
      const za = toZSet(a);
      const zb = toZSet(b);
      const zc = toZSet(c);
      expect(zEq(zAdd(za, zb), zAdd(zb, za))).toBe(true);
      expect(zEq(zAdd(zAdd(za, zb), zc), zAdd(za, zAdd(zb, zc)))).toBe(true);
      expect(zEq(zAdd(za, zZero()), za)).toBe(true);
      expect(zEq(zAdd(za, zNeg(za)), zZero())).toBe(true);
      expect(zEq(zAdd(zb, zSub(za, zb)), za)).toBe(true);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "satisfies exact DBSP bilinear incremental join identity",
    { a: zEntriesArb, da: zEntriesArb, b: zEntriesArb, db: zEntriesArb },
    ({ a, da, b, db }) => {
      const za = toZSet(a);
      const zda = toZSet(da);
      const zb = toZSet(b);
      const zdb = toZSet(db);
      const lhs = zJoin(zAdd(za, zda), zAdd(zb, zdb));
      const rhs = zAdd(zJoin(za, zb), zJoinDelta(za, zda, zb, zdb));
      expect(zEq(lhs, rhs)).toBe(true);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "filter is linear and 3-way Z-set merge is commutative",
    { base: zEntriesArb, left: zEntriesArb, right: zEntriesArb },
    ({ base, left, right }) => {
      const zb = toZSet(base);
      const zl = toZSet(left);
      const zr = toZSet(right);
      const pred = (k: string) => k === "a" || k === "c";
      expect(
        zEq(
          zFilter(zAdd(zl, zr), pred),
          zAdd(zFilter(zl, pred), zFilter(zr, pred))
        )
      ).toBe(true);
      expect(zEq(zMerge3(zb, zl, zr), zMerge3(zb, zr, zl))).toBe(true);
      expect(zEq(zMerge3(zb, zl, zb), zl)).toBe(true);
      expect(zWeight(zAdd(zl, zr), "a")).toBe(
        zWeight(zl, "a") + zWeight(zr, "a")
      );
    },
    { arbitrary: { runs: 60 } }
  );
});

describe("Layer 1: Proof-Producing Congruence Closure & Skolem Chase", () => {
  it.prop(
    "proves congruence f(x) = f(y) from chains of equalities and verifies via De Bruijn checkCongCert",
    { n1: intRange(-10, 10), n2: intRange(-10, 10), n3: intRange(-10, 10) },
    ({ n1, n2, n3 }) => {
      const a = ftConst(vRat(rat(BigInt(n1))));
      const b = ftConst(vRat(rat(BigInt(n2))));
      const c = ftConst(vRat(rat(BigInt(n3))));
      const fa = ftApp("f", [a]);
      const fc = ftApp("f", [c]);
      const eng = new CongruenceEngine();
      eng.register(fa);
      eng.register(fc);
      eng.assertEq(a, b);
      eng.assertEq(b, c);
      expect(eng.areEqual(fa, fc)).toBe(true);
      const cert = eng.explain(fa, fc);
      expect(cert).toBeDefined();
      const hyps = [[a, b] as const, [b, c] as const];
      expect(cert !== undefined && checkCongCert(hyps, cert, fa, fc)).toBe(
        true
      );
      const gc = ftApp("g", [c]);
      expect(cert !== undefined && checkCongCert(hyps, cert, fa, gc)).toBe(
        false
      );
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "detects rigid-constant conflicts with verified CongConflictCert and enforces Skolem depth guard",
    { x: intRange(0, 5), offset: intRange(1, 5) },
    ({ x, offset }) => {
      const c1 = ftConst(vRat(rat(BigInt(x))));
      const c2 = ftConst(vRat(rat(BigInt(x + offset))));
      const sk = ftApp("f", [c1]);
      const eng = new CongruenceEngine();
      eng.assertEq(c1, sk);
      eng.assertEq(sk, c2);
      const conflict = eng.findRigidConflict();
      expect(conflict).toBeDefined();
      const hyps = [[c1, sk] as const, [sk, c2] as const];
      expect(
        conflict !== undefined &&
          checkCongConflictCert(hyps, conflict.cert, conflict.c1, conflict.c2)
      ).toBe(true);
      const s1 = eng.inventSkolem("r", [c1], 2);
      const s2 = eng.inventSkolem("r", [c1], 2);
      expect(s1).toBeDefined();
      expect(s2).toEqual(s1);
      const deep1 =
        s1 === undefined ? undefined : eng.inventSkolem("r", [s1], 2);
      expect(deep1).toBeDefined();
      const tooDeep =
        deep1 === undefined ? undefined : eng.inventSkolem("r", [deep1], 2);
      expect(tooDeep).toBeUndefined();
      // Congruent arguments reuse the existing Skolem witness when within maxDepth and without rigid conflicts.
      if (s1 !== undefined && deep1 !== undefined) {
        const eng2 = new CongruenceEngine();
        const a1 = eng2.inventSkolem("r", [c1], 2);
        const a2 =
          a1 === undefined ? undefined : eng2.inventSkolem("r", [a1], 2);
        const freshC = ftConst(vStr("fresh_unreg"));
        const engTerms = (
          eng2 as unknown as { terms: ReadonlyMap<string, unknown> }
        ).terms;
        const termsBefore = engTerms.size;
        expect(eng2.inventSkolem("r", [freshC], 0)).toBeUndefined();
        expect(eng2.inventSkolem("r", [freshC], -1)).toBeUndefined();
        expect(eng2.inventSkolem("r", [freshC], Number.NaN)).toBeUndefined();
        expect(
          eng2.inventSkolem("r", [freshC], Number.POSITIVE_INFINITY)
        ).toBeUndefined();
        expect(engTerms.size).toBe(termsBefore);
        if (a1 !== undefined && a2 !== undefined) {
          eng2.assertEq(a1, a2);
          expect(eng2.inventSkolem("r", [a2], 2)).toEqual(a2);
          expect(eng2.inventSkolem("r", [a2], 1)).toBeUndefined();
        }
      }
    },
    { arbitrary: { runs: 40 } }
  );
});

describe("Layer 1: 3-Valued WFS Datalog+-, Deferral & Chase", () => {
  it.prop(
    "evaluates negative cycle p ← ¬p to BEL_U (never BEL_T) and refuses WfsCert emission",
    { tag: Arbitrary.schema(Schema.Literals(["p", "q", "r"])) },
    ({ tag }) => {
      const db = new DatalogEngine();
      db.addRule({
        id: "paradox",
        head: { rel: tag, args: [] },
        body: [{ tag: "neg", goal: { rel: tag, args: [] } }],
      });
      expect(db.isCalmMonotone()).toBe(false);
      const snap = db.evaluateWFS();
      expect(db.truthOf(tag, [], snap)).toEqual(BEL_U);
      expect(db.why(tag, [], snap).kind).toBe("undecided");
      expect(db.emitWfsCert(tag, [], snap)).toBeUndefined();
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "computes exact 2-stratum WFS negation and emits WfsCert iff BEL_T",
    { present: intRange(0, 10), absent: intRange(11, 20) },
    ({ present, absent }) => {
      const db = new DatalogEngine();
      const vp = vRat(rat(BigInt(present)));
      const va = vRat(rat(BigInt(absent)));
      db.assertFact("dom", [vp]);
      db.assertFact("dom", [va]);
      db.assertFact("base", [vp]);
      db.addRule({
        id: "r_mid",
        head: { rel: "mid", args: [{ tag: "var", name: "x" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "dom", args: [{ tag: "var", name: "x" }] },
          },
          {
            tag: "neg",
            goal: { rel: "base", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      db.addRule({
        id: "r_top",
        head: { rel: "top", args: [{ tag: "var", name: "x" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "dom", args: [{ tag: "var", name: "x" }] },
          },
          {
            tag: "neg",
            goal: { rel: "mid", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      const snap = db.evaluateWFS();
      expect(db.truthOf("base", [vp], snap)).toEqual(BEL_T);
      expect(db.truthOf("mid", [vp], snap)).toEqual(BEL_F);
      expect(db.truthOf("top", [vp], snap)).toEqual(BEL_T);
      expect(db.emitWfsCert("top", [vp], snap)).toBeDefined();
      expect(db.emitWfsCert("mid", [vp], snap)).toBeUndefined();
      expect(db.truthOf("base", [va], snap)).toEqual(BEL_F);
      expect(db.truthOf("mid", [va], snap)).toEqual(BEL_T);
      expect(db.truthOf("top", [va], snap)).toEqual(BEL_F);
      expect(db.emitWfsCert("mid", [va], snap)).toBeDefined();
      expect(db.emitWfsCert("top", [va], snap)).toBeUndefined();
      expect(db.why("top", [va], snap).kind).toBe("absent");
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "monotone transitive closure is permutation-invariant (CALM) and deferred filters are clause-order-independent",
    { edges: edgeListArb, threshold: intRange(0, 4) },
    ({ edges, threshold }) => {
      const makeDb = (
        edgeList: readonly (readonly [number, number])[],
        filterFirst: boolean
      ) => {
        const db = new DatalogEngine();
        for (const [u, v] of edgeList) {
          db.assertFact("edge", [vRat(rat(BigInt(u))), vRat(rat(BigInt(v)))]);
        }
        db.addRule({
          id: "tc_base",
          head: {
            rel: "path",
            args: [
              { tag: "var", name: "x" },
              { tag: "var", name: "y" },
            ],
          },
          body: [
            {
              tag: "pos",
              goal: {
                rel: "edge",
                args: [
                  { tag: "var", name: "x" },
                  { tag: "var", name: "y" },
                ],
              },
            },
          ],
        });
        db.addRule({
          id: "tc_step",
          head: {
            rel: "path",
            args: [
              { tag: "var", name: "x" },
              { tag: "var", name: "z" },
            ],
          },
          body: [
            {
              tag: "pos",
              goal: {
                rel: "edge",
                args: [
                  { tag: "var", name: "x" },
                  { tag: "var", name: "y" },
                ],
              },
            },
            {
              tag: "pos",
              goal: {
                rel: "path",
                args: [
                  { tag: "var", name: "y" },
                  { tag: "var", name: "z" },
                ],
              },
            },
          ],
        });
        const posGoal = {
          tag: "pos" as const,
          goal: {
            rel: "path",
            args: [
              { tag: "var" as const, name: "x" },
              { tag: "var" as const, name: "y" },
            ],
          },
        };
        const filterGoal = makeDeferredFilter(["x", "y"], (env) => {
          const xv = env.get("x");
          const yv = env.get("y");
          if (xv?.tag === "rat" && yv?.tag === "rat") {
            return ok(
              xv.value.num >= BigInt(threshold) &&
                yv.value.num >= BigInt(threshold)
            );
          }
          return ok(false);
        });
        db.addRule({
          id: "filtered_path",
          head: {
            rel: "hi_path",
            args: [
              { tag: "var", name: "x" },
              { tag: "var", name: "y" },
            ],
          },
          body: filterFirst ? [filterGoal, posGoal] : [posGoal, filterGoal],
        });
        return db;
      };

      const db1 = makeDb(edges, false);
      const db2 = makeDb([...edges].reverse(), true);
      expect(db1.isCalmMonotone()).toBe(true);
      const q: RelGoal = {
        rel: "hi_path",
        args: [
          { tag: "var", name: "a" },
          { tag: "var", name: "b" },
        ],
      };
      const fmtRow = (m: ReadonlyMap<string, import("../value.ts").Val>) => {
        const a = m.get("a");
        const b = m.get("b");
        return `${a?.tag === "rat" ? a.value.num : ""}:${b?.tag === "rat" ? b.value.num : ""}`;
      };
      const r1 = new Set(db1.query(q).map(fmtRow));
      const r2 = new Set(db2.query(q).map(fmtRow));
      expect(r1).toEqual(r2);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "invents existential Skolem witnesses, enforces EGD merges, and isolates hi-phase EGDs from lo-phase",
    {
      key: Arbitrary.schema(Schema.Literals(["k1", "k2"])),
      v1: intRange(1, 5),
      v2: intRange(6, 10),
    },
    ({ key, v1, v2 }) => {
      const db = new DatalogEngine();
      db.assertFact("person", [vStr(key)]);
      db.assertFact("blocked", [vStr(key)]);
      db.addRule({
        id: "tgd_mgr",
        existsVars: ["m"],
        head: {
          rel: "manager",
          args: [
            { tag: "var", name: "p" },
            { tag: "var", name: "m" },
          ],
        },
        body: [
          {
            tag: "pos",
            goal: { rel: "person", args: [{ tag: "var", name: "p" }] },
          },
        ],
      });
      db.addRule({
        id: "egd_blocked",
        egdEq: [
          { tag: "val", value: vStr("X") },
          { tag: "val", value: vStr("Y") },
        ],
        body: [
          {
            tag: "pos",
            goal: { rel: "person", args: [{ tag: "var", name: "k" }] },
          },
          {
            tag: "neg",
            goal: { rel: "blocked", args: [{ tag: "var", name: "k" }] },
          },
        ],
      });
      const snap = db.evaluateWFS();
      const mgrs = db.query(
        {
          rel: "manager",
          args: [
            { tag: "val", value: vStr(key) },
            { tag: "var", name: "m" },
          ],
        },
        snap
      );
      expect(mgrs.length).toBe(1);
      expect(mgrs[0]?.get("m")?.tag).toBe("unknown");
      expect(snap.inconsistent).toBe(false);
      expect(snap.cong.areEqual(ftConst(vStr("X")), ftConst(vStr("Y")))).toBe(
        false
      );

      // Separate inconsistent DB: EGD equating distinct rigid constants v1 != v2 -> BEL_C conflict!
      const conflictDb = new DatalogEngine();
      conflictDb.assertFact("kv", [vStr(key), vRat(rat(BigInt(v1)))]);
      conflictDb.assertFact("kv", [vStr(key), vRat(rat(BigInt(v2)))]);
      conflictDb.addRule({
        id: "egd_kv",
        egdEq: [
          { tag: "var", name: "a" },
          { tag: "var", name: "b" },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "kv",
              args: [
                { tag: "var", name: "k" },
                { tag: "var", name: "a" },
              ],
            },
          },
          {
            tag: "pos",
            goal: {
              rel: "kv",
              args: [
                { tag: "var", name: "k" },
                { tag: "var", name: "b" },
              ],
            },
          },
        ],
      });
      const cSnap = conflictDb.evaluateWFS();
      expect(cSnap.inconsistent).toBe(true);
      expect(cSnap.cong.findRigidConflict()).toBeDefined();
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "isolates freshly invented exists Skolems from direct-TS compute callbacks returning foreign vUnknown(id)",
    { foreignId: Arbitrary.schema(Schema.Literals([1, 2, 7])) },
    ({ foreignId }) => {
      const db = new DatalogEngine();
      db.assertFact("seed", [vStr("bob")]);
      db.addRule({
        id: "r_boss",
        head: {
          rel: "boss",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?b" },
          ],
        },
        existsVars: ["?b"],
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      db.addRule({
        id: "r_egd",
        egdEq: [
          { tag: "var", name: "?b" },
          { tag: "val", value: vStr("eve") },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "boss",
              args: [
                { tag: "val", value: vStr("bob") },
                { tag: "var", name: "?b" },
              ],
            },
          },
        ],
      });
      // Structural brand isolation before opaque compute: branded `?b = "eve"` never equates foreign `vUnknown(foreignId)`.
      const snap0 = db.evaluateWFS();
      expect(snap0.converged).toBe(true);
      expect(db.truthOf("boss", [vStr("bob"), vStr("eve")], snap0)).toEqual(
        BEL_T
      );
      expect(
        db.truthOf(
          "boss",
          [vStr("bob"), { tag: "unknown", id: foreignId }],
          snap0
        )
      ).toEqual(BEL_F);
      // Direct-TS opaque compute returning unresolved foreign `vUnknown(foreignId)` fails closed (`BEL_U`, no WfsCert).
      db.addRule({
        id: "r_dyn_ts",
        head: { rel: "alice_boss", args: [{ tag: "var", name: "?u" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "val", value: vStr("bob") }] },
          },
          {
            tag: "compute",
            targetVar: "?u",
            freeVars: [],
            evalFn: () => ({
              tag: "ok",
              value: { tag: "unknown", id: foreignId },
            }),
          },
        ],
      });
      const snap = db.evaluateWFS();
      expect(snap.converged).toBe(false);
      expect(db.truthOf("alice_boss", [vStr("eve")], snap)).toEqual(BEL_U);
      expect(db.emitWfsCert("alice_boss", [vStr("eve")], snap)).toBeUndefined();
      // Explicitly equating foreign `vUnknown(foreignId) = "eve"` resolves cleanly to `BEL_T`.
      db.addRule({
        id: "r_eq_foreign",
        egdEq: [
          { tag: "val", value: { tag: "unknown", id: foreignId } },
          { tag: "val", value: vStr("eve") },
        ],
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "val", value: vStr("bob") }] },
          },
        ],
      });
      const snapEq = db.evaluateWFS();
      expect(snapEq.converged).toBe(true);
      expect(db.truthOf("alice_boss", [vStr("eve")], snapEq)).toEqual(BEL_T);
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "isolates branded existential Skolems structurally even when an adversarial compute callback spies on and mimics Skolem IDs",
    { seed: Arbitrary.schema(Schema.Literals(["a", "b"])) },
    ({ seed }) => {
      const db = new DatalogEngine();
      let lastSeen = 0;
      db.assertFact("seed", [vStr(seed)]);
      db.addRule({
        id: "r_ex",
        head: { rel: "p", args: [{ tag: "var", name: "?u" }] },
        existsVars: ["?u"],
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "var", name: "?s" }] },
          },
        ],
      });
      db.addRule({
        id: "r_egd",
        egdEq: [
          { tag: "var", name: "?u" },
          { tag: "val", value: vStr("eve") },
        ],
        body: [
          {
            tag: "pos",
            goal: { rel: "p", args: [{ tag: "var", name: "?u" }] },
          },
        ],
      });
      let opaqueSaw: Val | undefined;
      db.addRule({
        id: "r_opaque_spy",
        head: { rel: "opaque_spied", args: [{ tag: "var", name: "?s" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "p", args: [{ tag: "var", name: "?u" }] },
          },
          {
            tag: "compute",
            targetVar: "?s",
            freeVars: ["?u"],
            evalFn: (env) => {
              opaqueSaw = env.get("?u");
              return { tag: "ok", value: vStr("ok") };
            },
          },
        ],
      });
      db.addRule({
        id: "r_spy",
        head: { rel: "spied", args: [{ tag: "var", name: "?s" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "p", args: [{ tag: "var", name: "?u" }] },
          },
          {
            tag: "compute",
            congruenceSafe: true,
            targetVar: "?s",
            freeVars: ["?u"],
            evalFn: (env) => {
              const u = env.get("?u");
              if (u?.tag === "unknown") {
                lastSeen = u.id;
              }
              return { tag: "ok", value: vStr("ok") };
            },
          },
        ],
      });
      db.addRule({
        id: "r_chase",
        head: { rel: "q", args: [{ tag: "var", name: "?f" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "spied", args: [{ tag: "val", value: vStr("ok") }] },
          },
          {
            tag: "compute",
            congruenceSafe: true,
            targetVar: "?f",
            freeVars: [],
            evalFn: () => ({
              tag: "ok",
              value: { tag: "unknown", id: lastSeen },
            }),
          },
        ],
      });
      const snap = db.evaluateWFS();
      expect(snap.converged).toBe(true);
      // Mode-1 Leibniz extensionality: opaque compute receives ground-normalized "eve" (never raw Skolem).
      expect(opaqueSaw).toEqual(vStr("eve"));
      // Even when a congruenceSafe callback spies Skolem id=1 and forges foreign vUnknown(1),
      // non-forgeable Skolem branding keeps them structurally disjoint!
      expect(lastSeen).toBe(1);
      expect(db.truthOf("p", [vStr("eve")], snap)).toEqual(BEL_T);
      expect(db.truthOf("p", [{ tag: "unknown", id: 1 }], snap)).toEqual(BEL_F);
      expect(db.truthOf("q", [vStr("eve")], snap)).toEqual(BEL_F);
      expect(db.truthOf("q", [{ tag: "unknown", id: 1 }], snap)).toEqual(BEL_T);
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "isolates Skolems across independent engines and duplicate rule IDs, while preserving valCmp/valEq/valKey total-order laws",
    { seed: Arbitrary.schema(Schema.Literals(["alice", "bob", "carol"])) },
    ({ seed }) => {
      const db1 = new DatalogEngine();
      const db2 = new DatalogEngine();
      db1.assertFact("a", [vStr(seed)]);
      db1.assertFact("b", [vStr(seed)]);
      db1.addRule({
        id: "r1",
        head: {
          rel: "manager",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?x" },
          ],
        },
        existsVars: ["?x"],
        body: [
          {
            tag: "pos",
            goal: { rel: "a", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      // Duplicate rule ID inside the same engine must not silently alias witnesses.
      db1.addRule({
        id: "r1",
        head: {
          rel: "badge",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?x" },
          ],
        },
        existsVars: ["?x"],
        body: [
          {
            tag: "pos",
            goal: { rel: "b", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      db2.assertFact("a", [vStr(seed)]);
      db2.addRule({
        id: "r1",
        head: {
          rel: "desk",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?x" },
          ],
        },
        existsVars: ["?x"],
        body: [
          {
            tag: "pos",
            goal: { rel: "a", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });

      const snap1 = db1.evaluateWFS();
      const snap2 = db2.evaluateWFS();
      const mgr = db1
        .query(
          {
            rel: "manager",
            args: [
              { tag: "val", value: vStr(seed) },
              { tag: "var", name: "?x" },
            ],
          },
          snap1
        )[0]
        ?.get("?x") as Val;
      const badge = db1
        .query(
          {
            rel: "badge",
            args: [
              { tag: "val", value: vStr(seed) },
              { tag: "var", name: "?x" },
            ],
          },
          snap1
        )[0]
        ?.get("?x") as Val;
      const desk = db2
        .query(
          {
            rel: "desk",
            args: [
              { tag: "val", value: vStr(seed) },
              { tag: "var", name: "?x" },
            ],
          },
          snap2
        )[0]
        ?.get("?x") as Val;

      // Cross-engine Skolem isolation (even with identical id=1, rule.id="r1", and arg)
      expect(valEq(mgr, desk)).toBe(false);
      expect(db1.truthOf("manager", [vStr(seed), desk], snap1)).toEqual(BEL_F);
      // Same-engine duplicate rule.id isolation
      expect(valEq(mgr, badge)).toBe(false);
      expect(db1.truthOf("manager", [vStr(seed), badge], snap1)).toEqual(BEL_F);
      // Clone shares lineage and preserves parent Skolem identity
      const cloned = db1.clone();
      expect(cloned.truthOf("manager", [vStr(seed), mgr])).toEqual(BEL_T);
      expect(cloned.truthOf("manager", [vStr(seed), desk])).toEqual(BEL_F);

      // Strict total-order laws across mixed foreign + single/cross-engine branded unknowns + nested wrappers
      const pool: Val[] = [
        vUnknown(1),
        vUnknown(2),
        mgr,
        badge,
        desk,
        vArr([vUnknown(1)]),
        vArr([mgr]),
        vArr([desk]),
        vObj([["u", vUnknown(1)]]),
        vObj([["u", mgr]]),
        vObj([["u", desk]]),
      ];
      for (const a of pool) {
        expect(valCmp(a, a)).toBe(0);
        expect(valEq(a, a)).toBe(true);
        for (const b of pool) {
          const ab = valCmp(a, b);
          const ba = valCmp(b, a);
          expect(ab).toBe(ba === 0 ? 0 : -ba);
          expect(valEq(a, b)).toBe(ab === 0);
          expect(valKey(a) === valKey(b)).toBe(ab === 0);
          for (const c of pool) {
            const bc = valCmp(b, c);
            const ac = valCmp(a, c);
            if (ab <= 0 && bc <= 0) {
              expect(ac).toBeLessThanOrEqual(0);
            }
          }
        }
      }
    },
    { arbitrary: { runs: 6 } }
  );
});
