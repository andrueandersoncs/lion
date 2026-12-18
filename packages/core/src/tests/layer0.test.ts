import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  attenuate,
  blocked,
  catchOutcome,
  compCatch,
  compDone,
  compPerform,
  compPure,
  createFuel,
  err,
  forceThunk,
  HOST_INTERFACE,
  isSteering,
  makeOneShotResume,
  makeThunk,
  ok,
  outOfFuel,
  RULE_SAFE_INTERFACE,
  requireCap,
  runLinear,
  wait,
} from "../effect.ts";
import {
  parseRational,
  RAT_ONE,
  RAT_ZERO,
  rat,
  ratAdd,
  ratCmp,
  ratDiv,
  ratEq,
  ratIsInt,
  ratLe,
  ratMul,
  ratNeg,
  ratSub,
  ratToString,
} from "../rational.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  belAnd,
  belCertifies,
  belConsistent,
  belJoinK,
  belLeK,
  belNot,
  belOr,
  canonFields,
  canonVal,
  fits,
  type Schema as LionSchema,
  V_NULL,
  vAdt,
  vArr,
  valCmp,
  valEq,
  valFromJson,
  valKey,
  valToJson,
  vBool,
  vHole,
  vObj,
  vRat,
  vStr,
  vUnknown,
} from "../value.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const posInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 }))
);
const nonZeroInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 40 }))
);
const keyStr = Arbitrary.schema(
  Schema.Literals(["a", "b", "c", "d", "k1", "k2", "x", "y"])
);

describe("Layer 0: Rational (CanonicalData.QRat)", () => {
  it.prop(
    "field laws: add commutativity, associativity, inverse, and exact fraction identity",
    {
      n1: smallInt,
      d1: posInt,
      n2: smallInt,
      d2: posInt,
      n3: smallInt,
      d3: posInt,
    },
    ({ n1, d1, n2, d2, n3, d3 }) => {
      const a = rat(n1, d1);
      const b = rat(n2, d2);
      const c = rat(n3, d3);
      expect(ratEq(ratAdd(a, b), ratAdd(b, a))).toBe(true);
      expect(ratEq(ratAdd(ratAdd(a, b), c), ratAdd(a, ratAdd(b, c)))).toBe(
        true
      );
      expect(ratEq(ratAdd(a, ratNeg(a)), RAT_ZERO)).toBe(true);
      expect(ratEq(ratAdd(a, RAT_ZERO), a)).toBe(true);
      expect(ratEq(ratMul(a, b), ratMul(b, a))).toBe(true);
      expect(ratEq(ratMul(a, RAT_ONE), a)).toBe(true);
      expect(ratEq(ratSub(ratAdd(a, b), b), a)).toBe(true);
    }
  );

  it.prop(
    "exact rational division & string round-trip avoid IEEE-754 drift",
    { n: smallInt, d: nonZeroInt },
    ({ n, d }) => {
      const q = rat(n, d);
      expect(ratEq(parseRational(ratToString(q)), q)).toBe(true);
      // 1/d summed d times equals 1 exactly!
      const unit = rat(1, d);
      let acc = RAT_ZERO;
      for (let i = 0; i < d; i++) {
        acc = ratAdd(acc, unit);
      }
      expect(ratEq(acc, RAT_ONE)).toBe(true);
      if (n !== 0) {
        expect(ratEq(ratMul(ratDiv(RAT_ONE, q), q), RAT_ONE)).toBe(true);
      }
      // Beyond IEEE-754 float53 precision: 2^53 + 1 != 2^53
      const big = 9007199254740992n + BigInt(d);
      expect(ratEq(rat(big + 1n), rat(big))).toBe(false);
    }
  );

  it.prop(
    "total order laws (reflexive, antisymmetric, transitive)",
    {
      n1: smallInt,
      d1: posInt,
      n2: smallInt,
      d2: posInt,
      n3: smallInt,
      d3: posInt,
    },
    ({ n1, d1, n2, d2, n3, d3 }) => {
      const a = rat(n1, d1);
      const b = rat(n2, d2);
      const c = rat(n3, d3);
      expect(ratCmp(a, a)).toBe(0);
      expect(ratLe(a, b) || ratLe(b, a)).toBe(true);
      if (ratLe(a, b) && ratLe(b, a)) {
        expect(ratEq(a, b)).toBe(true);
      }
      if (ratLe(a, b) && ratLe(b, c)) {
        expect(ratLe(a, c)).toBe(true);
      }
      expect(ratIsInt(rat(n1 * d1, d1))).toBe(true);
    }
  );
});

describe("Layer 0: Canonical Values, Bilattice & Value-as-Schema", () => {
  it.prop(
    "canonFields is key-order invariant for distinct keys, strictly sorted, and idempotent",
    { k1: keyStr, k2: keyStr, v1: smallInt, v2: smallInt },
    ({ k1, k2, v1, v2 }) => {
      const a = vRat(rat(v1));
      const b = vRat(rat(v2));
      const c1 = canonFields([
        [k1, a],
        [k2, b],
      ]);
      expect(canonFields(c1)).toEqual(c1);
      if (k1 !== k2) {
        const o1 = vObj([
          [k1, a],
          [k2, b],
        ]);
        const o2 = vObj([
          [k2, b],
          [k1, a],
        ]);
        expect(valEq(o1, o2)).toBe(true);
        expect(valKey(o1)).toBe(valKey(o2));
        expect(valCmp(o1, o2)).toBe(0);
      }
      // Unknown is strictly distinct from null
      expect(valEq(vUnknown(Math.abs(v1)), V_NULL)).toBe(false);
    }
  );

  it.prop(
    "JSON round-trip and canonical value idempotence preserve structural equality",
    {
      n: smallInt,
      d: posInt,
      k: keyStr,
      flag: Arbitrary.schema(Schema.Boolean),
    },
    ({ n, d, k, flag }) => {
      const orig = vObj([
        [
          k,
          vArr([
            vRat(rat(n, d)),
            vBool(flag),
            V_NULL,
            vStr(k),
            vAdt("Pair", [vRat(rat(n))]),
          ]),
        ],
      ]);
      const round = valFromJson(valToJson(orig));
      expect(valEq(orig, round)).toBe(true);
      expect(valEq(canonVal(orig), orig)).toBe(true);
    }
  );

  it.prop(
    "bilattice: consistent fragment closed under and/or/not, holes and conflicts never certify",
    {
      aIdx: Arbitrary.schema(Schema.Literals([0, 1, 2])),
      bIdx: Arbitrary.schema(Schema.Literals([0, 1, 2])),
    },
    ({ aIdx, bIdx }) => {
      const consistentVals = [BEL_T, BEL_F, BEL_U] as const;
      const a = consistentVals[aIdx] ?? BEL_U;
      const b = consistentVals[bIdx] ?? BEL_U;
      expect(belConsistent(belAnd(a, b))).toBe(true);
      expect(belConsistent(belOr(a, b))).toBe(true);
      expect(belConsistent(belNot(a))).toBe(true);
      // Knowledge monotonicity from U
      expect(belLeK(BEL_U, a)).toBe(true);
      expect(belLeK(belNot(BEL_U), belNot(a))).toBe(true);
      // Neither hole (U) nor conflict (C) can ever certify
      expect(belCertifies(BEL_U)).toBe(false);
      expect(belCertifies(BEL_C)).toBe(false);
      expect(belCertifies(BEL_F)).toBe(false);
      expect(belCertifies(BEL_T)).toBe(true);
    }
  );

  it.prop(
    "EffectWP.certifiesSafe & EffectWP.joinK: 4x4 bilattice join LUB, conflict revocation, and consistent monotonicity",
    {
      aIdx: Arbitrary.schema(Schema.Literals([0, 1, 2, 3])),
      bIdx: Arbitrary.schema(Schema.Literals([0, 1, 2, 3])),
      cIdx: Arbitrary.schema(Schema.Literals([0, 1, 2, 3])),
    },
    ({ aIdx, bIdx, cIdx }) => {
      const all = [BEL_T, BEL_F, BEL_U, BEL_C] as const;
      const a = all[aIdx] ?? BEL_U;
      const b = all[bIdx] ?? BEL_U;
      const c = all[cIdx] ?? BEL_U;
      // joinK commutativity & LUB in <=_k, with T joinK F = C
      expect(belJoinK(a, b)).toEqual(belJoinK(b, a));
      expect(belLeK(a, belJoinK(a, b))).toBe(true);
      expect(belLeK(b, belJoinK(a, b))).toBe(true);
      if (belLeK(a, c) && belLeK(b, c)) {
        expect(belLeK(belJoinK(a, b), c)).toBe(true);
      }
      expect(belJoinK(BEL_T, BEL_F)).toEqual(BEL_C);
      // certifiesSafe(x) <-> x.lo && Consistent(x), monotone over consistent refinements
      expect(belCertifies(a)).toBe(a.lo && belConsistent(a));
      if (belLeK(a, b) && belConsistent(b) && belCertifies(a)) {
        expect(belCertifies(b)).toBe(true);
      }
      // Negative control: T <=_k C yet conflict strictly revokes certification
      expect(belLeK(BEL_T, BEL_C)).toBe(true);
      expect(belCertifies(BEL_T)).toBe(true);
      expect(belCertifies(BEL_C)).toBe(false);
    }
  );

  it.prop(
    "unified Value-as-Schema: range, obj key-order invariance, ADT tags, and hole refusal",
    { lo: smallInt, span: posInt, x: smallInt, k1: keyStr, k2: keyStr },
    ({ lo, span, x, k1, k2 }) => {
      const hi = lo + span;
      const rangeSchema: LionSchema = {
        tag: "range",
        lo: rat(lo),
        hi: rat(hi),
      };
      expect(fits(vRat(rat(x)), rangeSchema)).toBe(x >= lo && x <= hi);
      expect(fits(vHole("h"), rangeSchema)).toBe(false);
      expect(fits(vHole("h"), { tag: "any" })).toBe(false);
      if (k1 !== k2) {
        const objSchema: LionSchema = {
          tag: "obj",
          fields: [
            [k1, { tag: "int" }],
            [k2, { tag: "bool" }],
          ],
        };
        const o1 = vObj([
          [k1, vRat(rat(x))],
          [k2, vBool(true)],
        ]);
        const o2 = vObj([
          [k2, vBool(true)],
          [k1, vRat(rat(x))],
        ]);
        expect(fits(o1, objSchema)).toBe(true);
        expect(fits(o2, objSchema)).toBe(true);
      }
      const adtSchema: LionSchema = {
        tag: "adt",
        ctor: "Ok",
        args: [{ tag: "int" }],
      };
      expect(fits(vAdt("Ok", [vRat(rat(x))]), adtSchema)).toBe(true);
      expect(fits(vAdt("Err", [vRat(rat(x))]), adtSchema)).toBe(false);
    }
  );
});

describe("Layer 0: Fibered Capabilities, Steering Isolation & Linear Handlers", () => {
  it.prop(
    "catch handles err only and never swallows wait, outOfFuel, or blocked",
    { msg: keyStr, fallback: smallInt },
    ({ msg, fallback }) => {
      expect(catchOutcome(err<number>(msg), () => ok(fallback))).toEqual(
        ok(fallback)
      );
      expect(catchOutcome(wait<number>(msg), () => ok(fallback))).toEqual(
        wait(msg)
      );
      expect(catchOutcome(outOfFuel<number>(), () => ok(fallback))).toEqual(
        outOfFuel()
      );
      expect(catchOutcome(blocked<number>("eval"), () => ok(fallback))).toEqual(
        blocked("eval")
      );
      expect(isSteering(wait(msg))).toBe(true);
      expect(isSteering(outOfFuel())).toBe(true);
      expect(isSteering(blocked("eval"))).toBe(true);
      expect(isSteering(err(msg))).toBe(false);
      expect(isSteering(ok(fallback))).toBe(false);
    }
  );

  it.prop(
    "capability attenuation strictly gates eval in rule-safe scopes and commutes",
    {
      cap: Arbitrary.schema(
        Schema.Literals([
          "pure",
          "read-db",
          "write-db",
          "eval",
          "prove",
        ] as const)
      ),
    },
    ({ cap }) => {
      expect(requireCap(RULE_SAFE_INTERFACE, "eval")).toEqual(blocked("eval"));
      expect(requireCap(HOST_INTERFACE, cap)).toEqual(ok(true));
      const a = new Set(["pure", "read-db", "prove"] as const);
      const b = new Set(["pure", "read-db", "eval"] as const);
      const ab = attenuate(attenuate(HOST_INTERFACE, a), b);
      const ba = attenuate(attenuate(HOST_INTERFACE, b), a);
      expect([...ab.allowed].sort()).toEqual([...ba.allowed].sort());
      expect(ab.allowed.has("eval")).toBe(false);
    }
  );

  it.prop(
    "one-shot linear handler, fuel exhaustion, and cycle-detecting thunks",
    { n: posInt, init: smallInt },
    ({ n, init }) => {
      // One-shot resumption rejects second invocation
      const resume = makeOneShotResume<number, number>((x) => ok(x + 1));
      expect(resume(init)).toEqual(ok(init + 1));
      expect(resume(init).tag).toBe("err");

      // Linear handler with insufficient fuel produces uncatchable outOfFuel
      const comp = compCatch(compPerform<"inc", number>("inc"), () =>
        compPure(999)
      );
      const resZero = runLinear(
        comp,
        { onOp: (_op, s) => ({ tag: "resume", reply: s + 1, state: s + 1 }) },
        init,
        createFuel(0)
      );
      expect(resZero.outcome).toEqual(outOfFuel());

      const resOk = runLinear(
        comp,
        { onOp: (_op, s) => ({ tag: "resume", reply: s + 1, state: s + 1 }) },
        init,
        createFuel(n)
      );
      expect(resOk.outcome).toEqual(ok(init + 1));
      expect(resOk.steps).toBe(1);

      // Steering inside compCatch is never swallowed
      const resBlocked = runLinear(
        compCatch(compDone<"inc", number, number>(blocked("eval")), () =>
          compPure(0)
        ),
        { onOp: (_op, s) => ({ tag: "resume", reply: s, state: s }) },
        0
      );
      expect(resBlocked.outcome).toEqual(blocked("eval"));

      // Thunk memoizes ok once, detects cycle, and does NOT memoize error
      let calls = 0;
      const th = makeThunk(() => {
        calls += 1;
        return ok(init);
      });
      expect(forceThunk(th)).toEqual(ok(init));
      expect(forceThunk(th)).toEqual(ok(init));
      expect(calls).toBe(1);

      let errCalls = 0;
      const errTh = makeThunk(() => {
        errCalls += 1;
        return errCalls === 1 ? err("transient") : ok(init);
      });
      expect(forceThunk(errTh).tag).toBe("err");
      expect(forceThunk(errTh)).toEqual(ok(init));
      expect(errCalls).toBe(2);

      const cycTh = makeThunk(
        (): ReturnType<typeof ok<number>> => forceThunk(cycTh)
      );
      expect(forceThunk(cycTh)).toEqual(err("Thunk cycle detected"));
    }
  );
});
