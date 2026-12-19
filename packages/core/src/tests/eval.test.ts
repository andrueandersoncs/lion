import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { matchPattern } from "../eval-pattern.ts";
import {
  analyze,
  BEL_F,
  BEL_T,
  BEL_U,
  BitemporalStore,
  createKernel,
  evaluate,
  ftApp,
  type JsonExpr,
  loadDatabase,
  makeEqAtom,
  makeIntLinAtom,
  objGet,
  rat,
  ratCmp,
  saveDatabase,
  solveSmt,
  V_FALSE,
  V_TRUE,
  vAdt,
  vArr,
  valEq,
  vBel,
  vRat,
  vStr,
} from "../index.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Layer 5: Unified 5-in-1 JSON S-Expression Language", () => {
  it.prop(
    "evaluates exact rationals, recursive closures, ADT/schema pattern matching, and typed holes",
    { n: intRange(0, 7), a: intRange(1, 9), b: intRange(1, 9) },
    ({ n, a, b }) => {
      // Exact rational identity: a/b + (b-a)/b === 1
      const qRes = evaluate(["+", ["rat", a, b], ["rat", b - a, b]]);
      expect(qRes.tag).toBe("ok");
      if (qRes.tag === "ok" && qRes.value.tag === "rat") {
        expect(ratCmp(qRes.value.value, rat(1n))).toBe(0);
      }

      // Recursive factorial via single canonical `let` + `fn`
      const factExpr: JsonExpr = [
        "let",
        [
          [
            "fact",
            [
              "fn",
              ["k"],
              ["if", ["<=", "k", 1], 1, ["*", "k", ["fact", ["-", "k", 1]]]],
            ],
          ],
        ],
        ["fact", n],
      ];
      let expected = 1n;
      for (let i = 2; i <= n; i++) {
        expected *= BigInt(i);
      }
      const fRes = evaluate(factExpr);
      expect(fRes.tag).toBe("ok");
      if (fRes.tag === "ok" && fRes.value.tag === "rat") {
        expect(fRes.value.value.num).toBe(expected);
        expect(fRes.value.value.den).toBe(1n);
      }

      // ADT + fits? schema matching + hole refusing fits?
      const matchRes = evaluate([
        "match",
        ["adt", "Pair", a, b],
        [
          ["adt", "Pair", "x", "y"],
          ["+", "x", "y"],
        ],
        ["_", 0],
      ]);
      expect(matchRes.tag).toBe("ok");
      if (matchRes.tag === "ok") {
        expect(valEq(matchRes.value as never, vRat(rat(BigInt(a + b))))).toBe(
          true
        );
      }
      const holeFit = evaluate([
        "fits?",
        ["hole", "pending"],
        ["quote", "any"],
      ]);
      expect(holeFit).toEqual({ tag: "ok", value: V_FALSE });
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "supports nested one-shot linear algebraic effect handlers, steering-safe catch, thunks, and capability-gated eval",
    { x: intRange(1, 20), y: intRange(1, 20) },
    ({ x, y }) => {
      // Nested handlers: inner handles `inc`, outer handles `scale`
      const nested: JsonExpr = [
        "handle",
        [
          "handle",
          ["+", ["perform", "inc", x], ["perform", "scale", y]],
          [["inc", "v", "k", ["k", ["+", "v", 1]]]],
        ],
        [["scale", "v", "k", ["k", ["*", "v", 10]]]],
      ];
      const nRes = evaluate(nested);
      expect(nRes.tag).toBe("ok");
      if (nRes.tag === "ok") {
        expect(
          valEq(nRes.value as never, vRat(rat(BigInt(x + 1 + y * 10))))
        ).toBe(true);
      }

      // Calling one-shot continuation `k` twice MUST fail with linearity error!
      const doubleResume: JsonExpr = [
        "handle",
        ["perform", "ask", x],
        [["ask", "v", "k", ["begin", ["k", "v"], ["k", "v"]]]],
      ];
      const drRes = evaluate(doubleResume);
      expect(drRes.tag).toBe("err");

      // `catch` catches `raise` errors, but NEVER catches `outOfFuel`!
      const caught = evaluate([
        "catch",
        ["raise", ["quote", "boom"]],
        "e",
        "e",
      ]);
      expect(caught).toEqual({ tag: "ok", value: vStr("boom") });
      const tiny = createKernel({ fuelBudget: 5 });
      const oom = tiny.eval([
        "catch",
        [
          "let",
          [["loop", ["fn", ["n"], ["loop", ["+", "n", 1]]]]],
          ["loop", 0],
        ],
        "e",
        999,
      ]);
      expect(oom.tag).toBe("outOfFuel");

      // Lazy thunk `delay`/`force` + host `eval`
      const thunkRes = evaluate([
        "let",
        [["t", ["delay", ["+", x, y]]]],
        ["force", "t"],
      ]);
      expect(thunkRes.tag).toBe("ok");
      if (thunkRes.tag === "ok") {
        expect(valEq(thunkRes.value as never, vRat(rat(BigInt(x + y))))).toBe(
          true
        );
      }
      const evalRes = evaluate(["eval", ["quote", ["+", x, y]]]);
      expect(evalRes.tag).toBe("ok");
      if (evalRes.tag === "ok") {
        expect(valEq(evalRes.value as never, vRat(rat(BigInt(x + y))))).toBe(
          true
        );
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "integrates Lisp inside WFS Datalog rules with deferral, rule-safe capability attenuation, assuming, and why",
    { baseVal: intRange(1, 10), specVal: intRange(11, 20) },
    ({ baseVal, specVal }) => {
      const k = createKernel();
      const setup = k.eval([
        "begin",
        ["rel", "num", ["quote", ["int"]]],
        ["fact", "num", baseVal],
        // Deferred `when` placed BEFORE positive `num` + `bind` computed column!
        [
          "rule",
          "doubled_big",
          ["big", "?x", "?d"],
          ["when", [">=", "?x", baseVal]],
          ["bind", "?d", ["*", "?x", 2]],
          ["num", "?x"],
        ],
        // WFS paradox `paradox() <- not paradox()` -> BEL_U!
        ["rule", "p_cycle", ["paradox"], ["not", ["paradox"]]],
      ]);
      expect(setup.tag).toBe("ok");

      // `big(baseVal, baseVal*2)` derived and explained via `why`
      expect(k.eval(["truth", ["big", baseVal, baseVal * 2]])).toEqual({
        tag: "ok",
        value: vBel(BEL_T),
      });
      const whyBig = k.eval(["why", ["big", baseVal, baseVal * 2]]);
      expect(whyBig.tag).toBe("ok");
      if (whyBig.tag === "ok" && whyBig.value.tag === "obj") {
        expect(objGet(whyBig.value, "kind")).toEqual(vStr("derived"));
      }

      // Rule attempting `eval` inside `when` MUST loudly propagate `blocked("eval")` (never silently treat as false!)
      const kIllegal = createKernel();
      kIllegal.eval([
        "begin",
        ["fact", "num", baseVal],
        [
          "rule",
          "illegal_eval",
          ["bad", "?x"],
          ["num", "?x"],
          ["when", ["eval", ["quote", true]]],
        ],
      ]);
      expect(kIllegal.eval(["truth", ["bad", baseVal]])).toEqual({
        tag: "blocked",
        capability: "eval",
      });

      // WFS paradox is BEL_U!
      expect(k.eval(["truth", ["paradox"]])).toEqual({
        tag: "ok",
        value: vBel(BEL_U),
      });

      // Speculative `assuming` derives `big(specVal, specVal*2)` inside scope without mutating outer DB!
      const inside = k.eval([
        "assuming",
        [["num", specVal]],
        ["truth", ["big", specVal, specVal * 2]],
      ]);
      expect(inside).toEqual({ tag: "ok", value: vBel(BEL_T) });
      expect(k.eval(["truth", ["big", specVal, specVal * 2]])).toEqual({
        tag: "ok",
        value: vBel(BEL_F),
      });
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "executes live De Bruijn proof engine (`prove` + `verify`), TLA+ (`check-system`), `disambiguate`, and Layer-B storage in JSON S-expressions",
    { n: intRange(0, 5) },
    ({ n }) => {
      const k = createKernel();

      // 1. Live WFS, SAT, LIA, SOS proofs + independent De Bruijn `verify`
      k.eval([
        "begin",
        ["fact", "seed", n],
        ["rule", "r_ok", ["ok_atom", "?x"], ["seed", "?x"]],
      ]);
      const wfsP = k.eval([
        "prove",
        {
          kind: ["quote", "wfs"],
          rel: ["quote", "ok_atom"],
          args: ["list", n],
        },
      ]);
      expect(wfsP.tag).toBe("ok");
      if (wfsP.tag === "ok" && wfsP.value.tag === "obj") {
        expect(objGet(wfsP.value, "status")).toEqual(vStr("proved"));
        const cid = objGet(wfsP.value, "certId");
        expect(cid?.tag).toBe("str");
        if (cid?.tag === "str") {
          const ver = k.eval(["verify", ["quote", cid.value]]);
          expect(ver.tag).toBe("ok");
          if (ver.tag === "ok" && ver.value.tag === "obj") {
            expect(objGet(ver.value, "ok")).toEqual(V_TRUE);
          }
        }
      }

      // SAT UNSAT & LIA integer split UNSAT & SOS (x - n)^2 + 1
      const satP = k.eval([
        "prove",
        { kind: ["quote", "sat"], cnf: ["quote", [[1], [-1]]] },
      ]);
      expect(satP.tag).toBe("ok");
      if (satP.tag === "ok" && satP.value.tag === "obj") {
        expect(objGet(satP.value, "status")).toEqual(vStr("unsat"));
      }
      const liaP = k.eval([
        "prove",
        {
          kind: ["quote", "lia"],
          sys: [
            "list",
            { coeffs: ["quote", [2]], rhs: 2 * n + 1 },
            { coeffs: ["quote", [-2]], rhs: -(2 * n + 1) },
          ],
        },
      ]);
      expect(liaP.tag).toBe("ok");
      if (liaP.tag === "ok" && liaP.value.tag === "obj") {
        expect(objGet(liaP.value, "status")).toEqual(vStr("unsat"));
        expect(objGet(liaP.value, "truth")).toEqual(vBel(BEL_T));
      }
      const sosP = k.eval([
        "prove",
        {
          kind: ["quote", "sos"],
          poly: { "x:2": 1, "x:1": -2 * n, "": n * n + 1 },
        },
      ]);
      expect(sosP.tag).toBe("ok");
      if (sosP.tag === "ok" && sosP.value.tag === "obj") {
        expect(objGet(sosP.value, "status")).toEqual(vStr("proved"));
      }
      const holeP = k.eval(["prove", ["hole", "missing_proof"]]);
      expect(holeP.tag).toBe("ok");
      if (holeP.tag === "ok" && holeP.value.tag === "obj") {
        expect(objGet(holeP.value, "truth")).toEqual(vBel(BEL_U));
      }

      // 2. TLA+ safety, WF/SF liveness, and safety-only symmetry rejection of liveness
      const toggleSys: JsonExpr = {
        states: ["quote", ["a", "b", "done"]],
        init: ["quote", ["a"]],
        step: {
          a: ["quote", ["b", "done"]],
          b: ["quote", ["a"]],
          done: ["quote", ["done"]],
        },
      };
      const symSafe = k.eval([
        "check-system",
        {
          kind: ["quote", "symmetry"],
          mode: ["quote", "safety"],
          sys: toggleSys,
          canon: {
            a: ["quote", "ab"],
            b: ["quote", "ab"],
            done: ["quote", "done"],
          },
          prop: ["quote", ["a", "b", "done"]],
        },
      ]);
      expect(symSafe.tag).toBe("ok");
      if (symSafe.tag === "ok" && symSafe.value.tag === "obj") {
        expect(objGet(symSafe.value, "status")).toEqual(vStr("safe"));
        expect(objGet(symSafe.value, "quotientSize")).toEqual(vRat(rat(2n)));
      }
      const symLive = k.eval([
        "check-system",
        {
          kind: ["quote", "symmetry"],
          mode: ["quote", "liveness"],
          sys: toggleSys,
          canon: {
            a: ["quote", "ab"],
            b: ["quote", "ab"],
            done: ["quote", "done"],
          },
        },
      ]);
      expect(symLive.tag).toBe("ok");
      if (symLive.tag === "ok" && symLive.value.tag === "obj") {
        expect(objGet(symLive.value, "status")).toEqual(vStr("rejected"));
      }

      // 3. Active Disambiguation (Decision #10)
      const dis = k.eval([
        "disambiguate",
        {
          hypotheses: {
            h1: { p1: ["quote", "yes"], p2: ["quote", "same"] },
            h2: { p1: ["quote", "no"], p2: ["quote", "same"] },
          },
          probes: ["quote", ["p2", "p1"]],
          observations: ["quote", []],
        },
      ]);
      expect(dis.tag).toBe("ok");
      if (dis.tag === "ok" && dis.value.tag === "obj") {
        expect(objGet(dis.value, "probe")).toEqual(vStr("p1"));
      }

      // 4. Layer-B Storage: OCC commit + Prolly root + Bitemporal physical excision
      const c1 = k.eval(["store/commit", 0, { k: n }]);
      expect(c1.tag).toBe("ok");
      if (c1.tag === "ok" && c1.value.tag === "obj") {
        expect(objGet(c1.value, "ok")).toEqual(V_TRUE);
      }
      const stale = k.eval(["store/commit", 0, { k: n + 1 }]);
      expect(stale.tag).toBe("ok");
      if (stale.tag === "ok" && stale.value.tag === "obj") {
        expect(objGet(stale.value, "ok")).toEqual(V_FALSE);
      }
      k.eval(["bitemp/append", ["quote", "secret"], n, 1, 0, 10]);
      k.eval(["bitemp/excise", ["quote", "secret"], ["quote", "gdpr"], 2]);
      expect(k.eval(["bitemp/query", ["quote", "secret"], 1, 5])).toEqual({
        tag: "ok",
        value: { tag: "arr", items: [] },
      });
      expect(k.eval(["bitemp/audit-len"])).toEqual({
        tag: "ok",
        value: vRat(rat(1n)),
      });
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "evaluates `and` and `or` as short-circuiting strict-boolean special forms equivalent to nested `if`",
    {
      bools: Arbitrary.schema(Schema.Array(Schema.Boolean)),
      nonBoolIdx: intRange(0, 3),
      prefixLen: intRange(0, 5),
      divisor: intRange(1, 10),
    },
    ({ bools, nonBoolIdx, prefixLen, divisor }) => {
      const sample = bools.slice(0, 8);
      const nonBoolExpr: JsonExpr = (
        [0, 1, ["quote", "yes"], null] as readonly JsonExpr[]
      )[nonBoolIdx] as JsonExpr;
      const desugarAnd = (items: readonly boolean[]): JsonExpr =>
        items.reduceRight<JsonExpr>(
          (acc, cur) => ["if", cur, acc, false],
          true
        );
      const desugarOr = (items: readonly boolean[]): JsonExpr =>
        items.reduceRight<JsonExpr>(
          (acc, cur) => ["if", cur, true, acc],
          false
        );

      // 1. Exact equivalence with nested `if` across 0..8 operands
      const andRes = evaluate(["and", ...sample]);
      const orRes = evaluate(["or", ...sample]);
      expect(andRes).toEqual(evaluate(desugarAnd(sample)));
      expect(orRes).toEqual(evaluate(desugarOr(sample)));
      expect(andRes).toEqual({
        tag: "ok",
        value: sample.every(Boolean) ? V_TRUE : V_FALSE,
      });
      expect(orRes).toEqual({
        tag: "ok",
        value: sample.some(Boolean) ? V_TRUE : V_FALSE,
      });

      // 2. Short-circuiting skips trailing raise, verify(null), division-by-zero, and non-bools
      const truePrefix = Array.from({ length: prefixLen }, () => true);
      const falsePrefix = Array.from({ length: prefixLen }, () => false);
      expect(
        evaluate([
          "and",
          ...truePrefix,
          false,
          ["raise", ["quote", "boom"]],
          ["verify", null],
          ["/", 1, 0],
          nonBoolExpr,
        ])
      ).toEqual({ tag: "ok", value: V_FALSE });
      expect(
        evaluate([
          "or",
          ...falsePrefix,
          true,
          ["raise", ["quote", "boom"]],
          ["verify", null],
          ["/", 1, 0],
          nonBoolExpr,
        ])
      ).toEqual({ tag: "ok", value: V_TRUE });

      // 3. Evaluated non-bool operands (single-arg or after non-deciding prefix) are strictly rejected
      const badAnd = evaluate(["and", ...truePrefix, nonBoolExpr]);
      const badOr = evaluate(["or", ...falsePrefix, nonBoolExpr]);
      expect(badAnd.tag).toBe("err");
      expect(badOr.tag).toBe("err");

      // 4. Short-circuiting with algebraic effects stops before firing later `perform` ops
      const effectAnd = evaluate([
        "let",
        [
          [
            "res",
            [
              "handle",
              [
                "and",
                ...truePrefix.map(
                  (_, i): JsonExpr => ["perform", "ask", i + 1]
                ),
                ["perform", "stop", 0],
                ["perform", "unreachable", 99],
              ],
              [
                ["ask", "v", "k", ["k", true]],
                ["stop", "v", "k", ["k", false]],
                ["unreachable", "v", "k", ["raise", ["quote", "ran"]]],
              ],
            ],
          ],
        ],
        "res",
      ]);
      expect(effectAnd).toEqual({ tag: "ok", value: V_FALSE });

      // 5. Lexical shadowing still permits local bindings named `and` / `or`
      expect(
        evaluate([
          "let",
          [["and", ["fn", ["a", "b"], ["+", "a", "b"]]]],
          ["and", prefixLen, divisor],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(BigInt(prefixLen + divisor))) });

      // 6. Datalog `when` guard short-circuits safely over zero divisors
      const k = createKernel();
      const dbRes = k.eval([
        "begin",
        ["fact", "d", 0],
        ["fact", "d", divisor],
        [
          "rule",
          "safe_div",
          ["ok_div", "?x"],
          ["d", "?x"],
          ["when", ["and", [">", "?x", 0], ["=", ["/", divisor, "?x"], 1]]],
        ],
        ["query", ["ok_div", "?x"]],
      ]);
      expect(dbRes.tag).toBe("ok");
      if (dbRes.tag === "ok" && dbRes.value.tag === "arr") {
        expect(dbRes.value.items.length).toBe(1);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "Batch B: O(1)-stack effectful thunks, letrec mutual recursion, handle return clause, richer match patterns & guards",
    { n: intRange(1, 20), m: intRange(1, 20) },
    ({ n, m }) => {
      // 1. O(1)-stack deep thunk chain (250 nested delay/force steps) + effectful thunk inside handle
      const deepThunk = evaluate([
        "let",
        [
          [
            "build",
            [
              "fn",
              ["k", "t"],
              [
                "if",
                ["<=", "k", 0],
                "t",
                ["build", ["-", "k", 1], ["delay", ["+", ["force", "t"], 1]]],
              ],
            ],
          ],
        ],
        ["force", ["build", 250, ["delay", n]]],
      ]);
      expect(deepThunk).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(n + 250))),
      });

      const effThunk = evaluate([
        "let",
        [["th", ["delay", ["+", ["perform", "ask", n], m]]]],
        [
          "handle",
          ["+", ["force", "th"], ["force", "th"]],
          [["ask", "x", "k", ["k", ["*", "x", 2]]]],
        ],
      ]);
      // Memoized after first force: (2n + m) + (2n + m) = 4n + 2m
      expect(effThunk).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(4 * n + 2 * m))),
      });

      // Aborted handler inside force cleanly un-marks thunk so a subsequent force succeeds
      const abortThunk = evaluate([
        "let",
        [["th", ["delay", ["perform", "ask", n]]]],
        [
          "begin",
          ["handle", ["force", "th"], [["ask", "x", "k", "x"]]],
          [
            "handle",
            ["force", "th"],
            [["ask", "x", "k", ["k", ["+", "x", 5]]]],
          ],
        ],
      ]);
      expect(abortThunk).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(n + 5))),
      });

      // 2. letrec mutual recursion (isEven / isOdd)
      const mutRec = evaluate([
        "letrec",
        [
          [
            "isEven",
            [
              "fn",
              ["k"],
              ["if", ["=", "k", 0], true, ["isOdd", ["-", "k", 1]]],
            ],
          ],
          [
            "isOdd",
            [
              "fn",
              ["k"],
              ["if", ["=", "k", 0], false, ["isEven", ["-", "k", 1]]],
            ],
          ],
        ],
        ["list", ["isEven", n], ["isOdd", n]],
      ]);
      expect(mutRec.tag).toBe("ok");
      if (mutRec.tag === "ok" && mutRec.value.tag === "arr") {
        expect(mutRec.value.items[0]).toEqual({
          tag: "bool",
          value: n % 2 === 0,
        });
        expect(mutRec.value.items[1]).toEqual({
          tag: "bool",
          value: n % 2 === 1,
        });
      }

      // 3. handle optional return clause transforms normal return AND resumed return
      const handleRet = evaluate([
        "handle",
        ["+", ["perform", "ask", n], m],
        [["ask", "x", "k", ["k", ["*", "x", 3]]]],
        ["v", ["+", "v", 100]],
      ]);
      expect(handleRet).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(3 * n + m + 100))),
      });

      // 4. match: non-linear duplicate variable check, obj, as, or, and when guards
      const matchFn = (valExpr: JsonExpr) =>
        evaluate([
          "match",
          valExpr,
          [
            ["list", "x", "x"],
            ["quote", "equal-pair"],
          ],
          [
            ["list", "a", "b"],
            ["when", [">", "a", "b"]],
            ["quote", "gt-pair"],
          ],
          [["obj", { k: "v" }], ["when", [">", "v", 0]], "v"],
          [
            ["as", "whole", ["or", ["adt", "A", "z"], ["adt", "B", "z"]]],
            ["list", "z", "whole"],
          ],
          ["_", ["quote", "other"]],
        ]);
      expect(matchFn(["list", n, n])).toEqual({
        tag: "ok",
        value: vStr("equal-pair"),
      });
      expect(matchFn(["list", n + 1, n])).toEqual({
        tag: "ok",
        value: vStr("gt-pair"),
      });
      expect(matchFn(["list", n, n + 1])).toEqual({
        tag: "ok",
        value: vStr("other"),
      });
      expect(matchFn({ k: m, extra: true })).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(m))),
      });
      expect(matchFn({ k: 0 })).toEqual({ tag: "ok", value: vStr("other") });
      const asOr = matchFn(["adt", "B", n]);
      expect(asOr.tag).toBe("ok");
      if (asOr.tag === "ok" && asOr.value.tag === "arr") {
        expect(asOr.value.items[0]).toEqual(vRat(rat(BigInt(n))));
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "Batch B: prove euf/smt/combine, check-system k-induction, open-ended bitemp validTo=null, and structural disambiguate",
    { n: intRange(1, 20) },
    ({ n }) => {
      const k = createKernel();

      // 1. prove euf (congruence equality + rigid conflict) + verify
      const eufRes = k.eval([
        "prove",
        {
          kind: ["quote", "euf"],
          eqs: ["quote", [[{ var: "a" }, { var: "b" }]]],
          target: [
            "quote",
            [
              { fn: "f", args: [{ var: "a" }] },
              { fn: "f", args: [{ var: "b" }] },
            ],
          ],
        },
      ]);
      expect(eufRes.tag).toBe("ok");
      const eufId =
        eufRes.tag === "ok" && eufRes.value.tag === "obj"
          ? objGet(eufRes.value, "certId")
          : undefined;
      expect(eufId?.tag).toBe("str");

      // 2. prove smt (Nelson-Oppen LIA + EUF unsat: x = y /\ f(x) != f(y)) + verify
      const smtRes = k.eval([
        "prove",
        {
          kind: ["quote", "smt"],
          domain: ["quote", "int"],
          cnf: ["quote", [[1], [2], [-3]]],
          atoms: [
            "quote",
            {
              "1": { tag: "lin", coeffs: [1, -1], rhs: 0 },
              "2": { tag: "lin", coeffs: [-1, 1], rhs: 0 },
              "3": {
                tag: "eq",
                lhs: { fn: "f", args: [{ var: "x" }] },
                rhs: { fn: "f", args: [{ var: "y" }] },
              },
            },
          ],
          sharedVars: ["quote", { x: 0, y: 1 }],
        },
      ]);
      expect(smtRes.tag).toBe("ok");
      const smtId =
        smtRes.tag === "ok" && smtRes.value.tag === "obj"
          ? objGet(smtRes.value, "certId")
          : undefined;
      expect(smtId?.tag).toBe("str");

      // 3. prove combine (and of eufId + smtId) + verify
      if (eufId?.tag === "str" && smtId?.tag === "str") {
        const combRes = k.eval([
          "prove",
          {
            kind: ["quote", "combine"],
            op: ["quote", "and"],
            left: ["quote", eufId.value],
            right: ["quote", smtId.value],
          },
        ]);
        expect(combRes.tag).toBe("ok");
        const combId =
          combRes.tag === "ok" && combRes.value.tag === "obj"
            ? objGet(combRes.value, "certId")
            : undefined;
        expect(combId?.tag).toBe("str");
        if (combId?.tag === "str") {
          const ver = k.eval(["verify", ["quote", combId.value]]);
          expect(ver.tag).toBe("ok");
          if (ver.tag === "ok" && ver.value.tag === "obj") {
            expect(objGet(ver.value, "ok")).toEqual(V_TRUE);
          }
        }
      }

      // 4. check-system k-induction: 2-inductive (k=1 fails inductive-step, k=2 safe + verified)
      const kIndSys = [
        "quote",
        {
          states: ["s0", "ghost", "bad"],
          init: ["s0"],
          step: { s0: ["s0"], ghost: ["bad"], bad: ["bad"] },
        },
      ] as JsonExpr;
      const k1 = k.eval([
        "check-system",
        {
          kind: ["quote", "k-induction"],
          sys: kIndSys,
          prop: ["quote", ["s0", "ghost"]],
          k: 1,
        },
      ]);
      expect(k1.tag).toBe("ok");
      if (k1.tag === "ok" && k1.value.tag === "obj") {
        expect(objGet(k1.value, "status")).toEqual(vStr("counterexample"));
        expect(objGet(k1.value, "kind")).toEqual(vStr("inductive-step"));
      }
      const k2 = k.eval([
        "check-system",
        {
          kind: ["quote", "k-induction"],
          sys: kIndSys,
          prop: ["quote", ["s0", "ghost"]],
          k: 2,
        },
      ]);
      expect(k2.tag).toBe("ok");
      if (k2.tag === "ok" && k2.value.tag === "obj") {
        expect(objGet(k2.value, "status")).toEqual(vStr("safe"));
        const cid = objGet(k2.value, "certId");
        expect(cid?.tag).toBe("str");
        if (cid?.tag === "str") {
          const ver = k.eval(["verify", ["quote", cid.value]]);
          expect(ver.tag).toBe("ok");
          if (ver.tag === "ok" && ver.value.tag === "obj") {
            expect(objGet(ver.value, "ok")).toEqual(V_TRUE);
          }
        }
      }

      // 5. Open-ended bitemp/append with validTo = null
      expect(
        k.eval(["bitemp/append", ["quote", "openKey"], n, 1, 10, null]).tag
      ).toBe("ok");
      const before = k.eval(["bitemp/query", ["quote", "openKey"], 1, 5]);
      const farFuture = k.eval([
        "bitemp/query",
        ["quote", "openKey"],
        1,
        1_000_000 + n,
      ]);
      expect(before.tag).toBe("ok");
      if (before.tag === "ok" && before.value.tag === "arr") {
        expect(before.value.items.length).toBe(0);
      }
      expect(farFuture.tag).toBe("ok");
      if (farFuture.tag === "ok" && farFuture.value.tag === "arr") {
        expect(farFuture.value.items.length).toBe(1);
      }

      // 6. Structural non-string outcomes in disambiguate
      const disStruct = k.eval([
        "disambiguate",
        {
          hypotheses: [
            "quote",
            {
              h1: { p1: { code: 200, ok: true }, p2: [1, 2] },
              h2: { p1: { code: 500, ok: false }, p2: [1, 2] },
            },
          ],
          probes: ["quote", ["p2", "p1"]],
          observations: ["quote", [{ probe: "p2", outcome: [1, 2] }]],
        },
      ]);
      expect(disStruct.tag).toBe("ok");
      if (disStruct.tag === "ok" && disStruct.value.tag === "obj") {
        expect(objGet(disStruct.value, "probe")).toEqual(vStr("p1"));
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "Adversarial regressions: CEK reinstall cycle/memo safety, symmetry hole/non-string rejection, letrec arity, bitemp inverted interval",
    { n: intRange(1, 30), extra: intRange(1, 20) },
    ({ n, extra }) => {
      // 1. CEK reinstall early cycleHit (2-thunk capture): never throws RangeError,
      // outer catch catches cleanly, and NEITHER thunk is left stuck in forcing!
      const makeCycleReinstall = (): JsonExpr => [
        "let",
        [
          ["t", ["delay", [["perform", "ask", n], 0]]],
          ["u", ["delay", ["force", "t"]]],
        ],
        [
          "handle",
          ["force", "u"],
          [
            [
              "ask",
              "v1",
              "k1",
              [
                "handle",
                ["force", "t"],
                [
                  [
                    "ask",
                    "v2",
                    "k2",
                    [
                      "k2",
                      ["fn", ["_"], ["k1", ["fn", ["_"], ["+", "v1", 99]]]],
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
      ];
      const cycleProg: JsonExpr = [
        "let",
        [
          ["t", ["delay", [["perform", "ask", n], 0]]],
          ["u", ["delay", ["force", "t"]]],
          [
            "r1",
            [
              "catch",
              [
                "handle",
                ["force", "u"],
                [
                  [
                    "ask",
                    "v1",
                    "k1",
                    [
                      "handle",
                      ["force", "t"],
                      [
                        [
                          "ask",
                          "v2",
                          "k2",
                          [
                            "k2",
                            [
                              "fn",
                              ["_"],
                              ["k1", ["fn", ["_"], ["+", "v1", 99]]],
                            ],
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
              ],
              "e",
              ["quote", "caught-cycle"],
            ],
          ],
          [
            "r2",
            [
              "handle",
              ["force", "u"],
              [["ask", "v", "k", ["k", ["fn", ["_"], ["+", "v", extra]]]]],
            ],
          ],
        ],
        ["list", "r1", "r2"],
      ];
      const cycRes = evaluate(cycleProg);
      expect(cycRes).toEqual({
        tag: "ok",
        value: {
          tag: "arr",
          items: [vStr("caught-cycle"), vRat(rat(BigInt(n + extra)))],
        },
      });

      // Uncaught cycle inside reinstall also returns clean `err` (no RangeError)
      const uncaughtCycle = evaluate(makeCycleReinstall());
      expect(uncaughtCycle.tag).toBe("err");
      if (uncaughtCycle.tag === "err") {
        expect(uncaughtCycle.error).toMatch(/cycle/i);
      }

      // 2. Already-forced thunk MUST NOT have its memoized value overwritten when outer k resumes!
      const memoOverwriteProg: JsonExpr = [
        "let",
        [
          ["t", ["delay", ["+", ["perform", "ask", n], 1]]],
          [
            "first",
            [
              "handle",
              ["force", "t"],
              [
                [
                  "ask",
                  "v",
                  "k",
                  [
                    "let",
                    [
                      [
                        "a",
                        [
                          "handle",
                          ["force", "t"],
                          [["ask", "v2", "k2", ["k2", ["+", "v2", 100]]]],
                        ],
                      ],
                    ],
                    ["list", "a", ["k", ["+", "v", 200]]],
                  ],
                ],
              ],
            ],
          ],
        ],
        ["list", ["nth", "first", 0], ["nth", "first", 1], ["force", "t"]],
      ];
      const memoRes = evaluate(memoOverwriteProg);
      const expectedMemo = vRat(rat(BigInt(n + 101)));
      expect(memoRes).toEqual({
        tag: "ok",
        value: {
          tag: "arr",
          items: [expectedMemo, vRat(rat(BigInt(n + 201))), expectedMemo],
        },
      });

      // 3. check-system symmetry MUST reject typed holes anywhere in spec and reject non-string canon entries!
      const k = createKernel();
      const symHole = k.eval([
        "check-system",
        {
          kind: ["quote", "symmetry"],
          sys: [
            "quote",
            {
              states: ["a", "b"],
              init: ["a"],
              step: { a: ["b"], b: ["b"] },
            },
          ],
          prop: ["quote", ["a", "b"]],
          canon: { a: ["hole", "h"], b: ["quote", "a"] },
        },
      ]);
      expect(symHole.tag).toBe("ok");
      if (symHole.tag === "ok" && symHole.value.tag === "obj") {
        expect(objGet(symHole.value, "status")).toEqual(vStr("unproved"));
        expect(objGet(symHole.value, "truth")).toEqual(vBel(BEL_U));
      }

      const symBadCanon = k.eval([
        "check-system",
        {
          kind: ["quote", "symmetry"],
          sys: [
            "quote",
            {
              states: ["a", "b"],
              init: ["a"],
              step: { a: ["b"], b: ["b"] },
            },
          ],
          prop: ["quote", ["a", "b"]],
          canon: ["quote", { a: n, b: "a" }],
        },
      ]);
      expect(symBadCanon.tag).toBe("err");

      // 4. letrec rejects extra body forms and non-fn/extra-body rhs at both eval and static analysis
      const badLetRecArity: JsonExpr = [
        "letrec",
        [["f", ["fn", ["x"], "x"]]],
        n,
        extra,
      ];
      expect(evaluate(badLetRecArity).tag).toBe("err");
      expect(
        analyze(badLetRecArity).diagnostics.some(
          (d) => d.code === "invalid-letrec-arity"
        )
      ).toBe(true);

      const badLetRecRhs: JsonExpr = [
        "letrec",
        [["f", ["fn", ["x"], "x", extra]]],
        ["f", n],
      ];
      expect(evaluate(badLetRecRhs).tag).toBe("err");
      expect(
        analyze(badLetRecRhs).diagnostics.some(
          (d) => d.code === "invalid-letrec-rhs"
        )
      ).toBe(true);

      // 5. bitemp/append rejects inverted validFrom > validTo intervals
      const badBitemp = k.eval([
        "bitemp/append",
        ["quote", "invKey"],
        n,
        1,
        n + extra,
        n,
      ]);
      expect(badBitemp.tag).toBe("err");
      const log = new BitemporalStore();
      expect(() =>
        log.append({
          key: "k",
          tx: 1n,
          val: vRat(rat(BigInt(n))),
          validFrom: BigInt(n + extra),
          validTo: BigInt(n),
          weight: 1n,
        })
      ).toThrow(RangeError);

      // 6. Round-3 Risk 6: direct `matchPattern` leaves `bindings` clean on failed `adt`/`list`,
      // and `prove smt` rejects non-safe-integer `sharedVars` coordinate indices!
      const bAdt = new Map();
      expect(
        matchPattern(
          ["adt", "Pair", "a", 999],
          vAdt("Pair", [vRat(rat(BigInt(n))), vRat(rat(BigInt(n + 1)))]),
          bAdt
        )
      ).toBe(false);
      expect(bAdt.size).toBe(0);

      const bList = new Map();
      expect(
        matchPattern(
          ["list", "a", 999],
          vArr([vRat(rat(BigInt(n))), vRat(rat(BigInt(n + 1)))]),
          bList
        )
      ).toBe(false);
      expect(bList.size).toBe(0);

      const badSmtIdx = k.eval([
        "prove",
        {
          kind: ["quote", "smt"],
          domain: ["quote", "int"],
          cnf: ["quote", [[1]]],
          atoms: ["quote", []],
          sharedVars: ["quote", { x: { $rat: ["9007199254740993", "1"] } }],
        },
      ]);
      expect(badSmtIdx.tag).toBe("err");

      // 7. Round-4 Blocker 2: MAX_SAFE_INTEGER SMT variable IDs MUST remap cleanly and prove UNSAT (NEVER false sat!)
      const maxId = Number.MAX_SAFE_INTEGER;
      const hiSmt = k.eval([
        "prove",
        {
          kind: ["quote", "smt"],
          domain: ["quote", "int"],
          cnf: ["list", ["list", 1], ["list", 2], ["list", maxId]],
          atoms: {
            "1": {
              tag: ["quote", "eq"],
              lhs: { var: ["quote", "a"] },
              rhs: { var: ["quote", "b"] },
            },
            "2": {
              tag: ["quote", "lin"],
              coeffs: ["list", 1, -1],
              rhs: -1,
            },
            [String(maxId)]: {
              tag: ["quote", "lin"],
              coeffs: ["list", 1, 0],
              rhs: 100 + n,
            },
          },
          sharedVars: { a: 0, b: 1 },
        },
      ]);
      expect(hiSmt.tag).toBe("ok");
      if (hiSmt.tag === "ok" && hiSmt.value.tag === "obj") {
        expect(objGet(hiSmt.value, "status")).toEqual(vStr("unsat"));
        expect(objGet(hiSmt.value, "certId")?.tag).toBe("str");
      }
      expect(
        k.eval([
          "prove",
          {
            kind: ["quote", "smt"],
            domain: ["quote", "int"],
            cnf: ["quote", [[1]]],
            atoms: {
              "01": {
                tag: ["quote", "lin"],
                coeffs: ["list", 1],
                rhs: n,
              },
            },
          },
        ]).tag
      ).toBe("err");
      const directOverflow = solveSmt({
        atoms: new Map([
          [1, makeEqAtom(ftApp("$var:a", []), ftApp("$var:b", []))],
          [2, makeIntLinAtom([rat(1n), rat(-1n)], rat(-1n))],
          [maxId, makeIntLinAtom([rat(1n), rat(0n)], rat(100n))],
        ]),
        cnf: [
          [{ pos: true, v: 1 }],
          [{ pos: true, v: 2 }],
          [{ pos: true, v: maxId }],
        ],
        domain: "int",
        sharedVars: new Map([
          ["a", 0],
          ["b", 1],
        ]),
      });
      expect(directOverflow.status).toBe("unknown");

      // 8. Round-6 Blocker 1: duplicate sharedVars coordinate (x:0, y:0) MUST keep x = y tautological (NEVER force x_0 = 0!)
      const dupSat = k.eval([
        "prove",
        [
          "quote",
          {
            atoms: {
              "1": { coeffs: [1], rhs: n + 1, tag: "lin" },
              "2": { coeffs: [-1], rhs: -(n + 1), tag: "lin" },
              "3": { lhs: { var: "x" }, rhs: { var: "y" }, tag: "eq" },
            },
            cnf: [[1], [2], [3]],
            domain: "int",
            kind: "smt",
            sharedVars: { x: 0, y: 0 },
          },
        ],
      ]);
      expect(dupSat.tag).toBe("ok");
      if (dupSat.tag === "ok" && dupSat.value.tag === "obj") {
        expect(objGet(dupSat.value, "status")).toEqual(vStr("sat"));
      }
      const dupUnsat = k.eval([
        "prove",
        [
          "quote",
          {
            atoms: {
              "1": { coeffs: [1], rhs: n + 1, tag: "lin" },
              "2": { coeffs: [-1], rhs: -(n + 1), tag: "lin" },
              "3": { lhs: { var: "x" }, rhs: { var: "y" }, tag: "eq" },
            },
            cnf: [[1], [2], [-3]],
            domain: "int",
            kind: "smt",
            sharedVars: { x: 0, y: 0 },
          },
        ],
      ]);
      expect(dupUnsat.tag).toBe("ok");
      if (dupUnsat.tag === "ok" && dupUnsat.value.tag === "obj") {
        expect(objGet(dupUnsat.value, "status")).toEqual(vStr("unsat"));
      }

      // 9. Round-7 Risk 3: prove smt MUST reject non-boolean `strict` on `lin` atoms!
      const badStrict = k.eval([
        "prove",
        [
          "quote",
          {
            atoms: {
              "1": { coeffs: [1], rhs: n, strict: "yes", tag: "lin" },
            },
            cnf: [[1]],
            domain: "int",
            kind: "smt",
          },
        ],
      ]);
      expect(badStrict.tag).toBe("err");

      // 10. Round-7 Blocker 1: rule snapshot inlining & free-var collection for 4-element `handle` return clause,
      // guarded `match` arms, `obj`/`as`/`or` patterns, inline `letrec`, and captured mutual-recursion `letrec`!
      const kRule = createKernel();
      const baseVal = n + 3;
      const ruleSetup = kRule.eval([
        "let",
        [
          ["bias", 100],
          ["x", 999],
          ["even", 777],
        ],
        [
          "letrec",
          [
            [
              "isEven",
              [
                "fn",
                ["m"],
                ["if", ["=", "m", 0], true, ["isOdd", ["-", "m", 1]]],
              ],
            ],
            [
              "isOdd",
              [
                "fn",
                ["m"],
                ["if", ["=", "m", 0], false, ["isEven", ["-", "m", 1]]],
              ],
            ],
          ],
          [
            "begin",
            ["fact", "seed", baseVal],
            ["fact", "rec", { x: baseVal }],
            // (a) 4-element handle return clause with deferred ?v and captured `bias`
            [
              "rule",
              "rHandle",
              ["outHandle", "?y"],
              ["seed", "?v"],
              [
                "bind",
                "?y",
                ["handle", ["+", "?v", 1], [], ["r", ["+", "r", "bias"]]],
              ],
            ],
            // (b) 3-element guarded match arm with pattern var shadowing outer `x=999` + deferred ?v
            [
              "rule",
              "rGuard",
              ["outGuard", "?y"],
              ["seed", "?v"],
              [
                "bind",
                "?y",
                [
                  "match",
                  "?v",
                  ["x", ["when", [">", "x", 0]], ["+", "x", "bias"]],
                  ["_", 0],
                ],
              ],
            ],
            // (c) `obj` & `as` patterns shadowing outer `x=999`, plus `?v` pattern binder (must NOT hang as free logic var!)
            [
              "rule",
              "rPat",
              ["outPat", "?y"],
              ["rec", "?r"],
              [
                "bind",
                "?y",
                [
                  "match",
                  "?r",
                  [
                    ["as", "w", ["obj", { x: "x" }]],
                    ["+", "x", ["get", "w", ["quote", "x"]]],
                  ],
                ],
              ],
            ],
            [
              "rule",
              "rPatQ",
              ["outPatQ", "?y"],
              ["rec", "?r"],
              [
                "bind",
                "?y",
                [
                  "match",
                  "?r",
                  [
                    ["obj", { x: "?q" }],
                    ["+", "?q", 1],
                  ],
                ],
              ],
            ],
            // (d) inline `letrec` shadowing outer `even=777` + captured mutual-recursion `isEven`
            [
              "rule",
              "rRecInline",
              ["outRecInline", "?y"],
              ["seed", "?v"],
              [
                "bind",
                "?y",
                [
                  "letrec",
                  [
                    [
                      "even",
                      [
                        "fn",
                        ["m"],
                        ["if", ["=", "m", 0], true, ["odd", ["-", "m", 1]]],
                      ],
                    ],
                    [
                      "odd",
                      [
                        "fn",
                        ["m"],
                        ["if", ["=", "m", 0], false, ["even", ["-", "m", 1]]],
                      ],
                    ],
                  ],
                  ["even", "?v"],
                ],
              ],
            ],
            [
              "rule",
              "rRecCap",
              ["outRecCap", "?y"],
              ["seed", "?v"],
              ["bind", "?y", ["isEven", "?v"]],
            ],
          ],
        ],
      ]);
      expect(ruleSetup.tag).toBe("ok");
      const reloaded = loadDatabase(saveDatabase(kRule.state.db));
      expect(reloaded.tag).toBe("ok");
      if (reloaded.tag === "ok") {
        const checkOne = (
          rel: string,
          expected: ReturnType<typeof vRat> | typeof V_TRUE | typeof V_FALSE
        ) => {
          for (const db of [kRule.state.db, reloaded.value]) {
            const rows = db.query({ rel, args: [{ tag: "var", name: "?y" }] });
            expect(rows.length).toBe(1);
            expect(rows[0]?.get("?y")).toEqual(expected);
          }
        };
        checkOne("outHandle", vRat(rat(BigInt(baseVal + 1 + 100))));
        checkOne("outGuard", vRat(rat(BigInt(baseVal + 100))));
        checkOne("outPat", vRat(rat(BigInt(baseVal * 2))));
        checkOne("outPatQ", vRat(rat(BigInt(baseVal + 1))));
        const parityVal = baseVal % 2 === 0 ? V_TRUE : V_FALSE;
        checkOne("outRecInline", parityVal);
        checkOne("outRecCap", parityVal);
      }

      // 11. Round-8/9 Blockers 1, 2 & 4: asymmetric/empty `or` patterns MUST be rejected with the exact
      // pattern error (including with fallback arms, unreachable arms, and Datalog `bind`), while boolean
      // `or` scrutinees & symmetric `or` patterns work; and `prove lra`/`lia`/`smt` reject non-boolean `strict`!
      const expectErrSubstr = (
        res: ReturnType<typeof evaluate>,
        substr: string
      ) => {
        expect(res.tag).toBe("err");
        if (res.tag === "err") {
          expect(res.error).toContain(substr);
        }
      };
      expectErrSubstr(
        evaluate(["match", n, [["or", 0, "x"], "x"]]),
        "exact same variables"
      );
      expectErrSubstr(
        evaluate(["match", n, [["or", 0, "x"], "x"], ["_", 999]]),
        "exact same variables"
      );
      expectErrSubstr(
        evaluate(["match", n, [["or"], 1], ["_", 999]]),
        "at least one alternative"
      );
      expectErrSubstr(
        evaluate(["match", n, [n, 42], [["or", n + 1, "x"], "x"]]),
        "exact same variables"
      );
      // Scrutinee `["or", true, false]` MUST NOT be mis-validated as a pattern!
      expect(
        evaluate(["match", ["or", true, false], [true, 1], [false, 0]])
      ).toEqual({ tag: "ok", value: vRat(rat(1n)) });
      // Malformed `adt`/`as` shapes stay aligned between `analyze` and `evaluate`:
      expect(
        analyze([
          "match",
          n,
          [["or", ["adt", 123, ["or", 0, "y"]], 42], 1],
          ["_", 0],
        ]).diagnostics.some((d) => d.code === "asymmetric-or-pattern")
      ).toBe(false);
      expect(
        analyze([
          "match",
          n,
          [["or", ["as", "x", ["or", 0, "y"], "extra"], 42], 1],
          ["_", 0],
        ]).diagnostics.some((d) => d.code === "asymmetric-or-pattern")
      ).toBe(false);
      // Round-10 Blocker 3: malformed `obj` pattern arity stays aligned between `analyze` and `evaluate`:
      expect(
        analyze([
          "match",
          n,
          [["or", ["obj", { a: "x" }, "extra"], 42], 1],
          ["_", 0],
        ]).diagnostics.some((d) => d.code === "asymmetric-or-pattern")
      ).toBe(false);
      expect(
        analyze([
          "match",
          n,
          [["obj", { a: "x" }, "extra"], "x"],
          ["_", 0],
        ]).diagnostics.some((d) => d.code === "unbound-symbol")
      ).toBe(true);
      // Round-11/12: `letrec` binding literally named `"fn"` MUST analyze cleanly AND propagate body `effectTier`!
      const letrecFnAna = analyze([
        "letrec",
        [["fn", ["fn", ["x"], ["perform", "io", "x"]]]],
        ["fn", n],
      ]);
      expect(letrecFnAna.diagnostics).toEqual([]);
      expect(letrecFnAna.root.effectTier).toBe("effect");
      expect(letrecFnAna.root.children[0]?.effectTier).toBe("effect");
      expect(
        matchPattern(["or", 0, "x"], vRat(rat(BigInt(n))), new Map())
      ).toBe(false);
      expect(
        analyze(["match", n, [["or", 0, "x"], "x"]]).diagnostics.some(
          (d) => d.code === "asymmetric-or-pattern"
        )
      ).toBe(true);
      const asymRule = createKernel();
      expectErrSubstr(
        asymRule.eval([
          "begin",
          ["rel", "p", ["quote", ["int"]]],
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "p", 0],
          [
            "let",
            [["x", baseVal]],
            [
              "rule",
              "rAsym",
              ["out", "?v"],
              ["p", "?s"],
              [
                "bind",
                "?v",
                ["match", "?s", [["or", 0, "x"], "x"], ["_", 999]],
              ],
            ],
          ],
          ["query", ["out", "?v"]],
        ]),
        "exact same variables"
      );
      const symRule = createKernel();
      expect(
        symRule.eval([
          "let",
          [["z", 999]],
          [
            "begin",
            ["fact", "box", ["adt", "A", baseVal]],
            ["fact", "box", ["adt", "B", baseVal + 1]],
            [
              "rule",
              "rSymOr",
              ["outOr", "?y"],
              ["box", "?b"],
              [
                "bind",
                "?y",
                [
                  "match",
                  "?b",
                  [
                    ["or", ["adt", "A", "z"], ["adt", "B", "z"]],
                    ["+", "z", 1],
                  ],
                ],
              ],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const symReloaded = loadDatabase(saveDatabase(symRule.state.db));
      expect(symReloaded.tag).toBe("ok");
      if (symReloaded.tag === "ok") {
        for (const db of [symRule.state.db, symReloaded.value]) {
          const vals = db
            .query({ rel: "outOr", args: [{ tag: "var", name: "?y" }] })
            .map((r) => r.get("?y"));
          expect(vals).toHaveLength(2);
          expect(vals).toContainEqual(vRat(rat(BigInt(baseVal + 1))));
          expect(vals).toContainEqual(vRat(rat(BigInt(baseVal + 2))));
        }
      }
      // Non-vacuous `strict` boolean check using canonical `sys` key for BOTH `lra` and `lia`!
      for (const kind of ["lra", "lia"] as const) {
        expectErrSubstr(
          k.eval([
            "prove",
            [
              "quote",
              {
                kind,
                sys: [{ coeffs: [1], rhs: n, strict: "true" }],
              },
            ],
          ]),
          "strict field must be boolean"
        );
      }
    },
    { arbitrary: { runs: 15 } }
  );
});
