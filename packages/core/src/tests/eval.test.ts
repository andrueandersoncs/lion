import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  BEL_F,
  BEL_T,
  BEL_U,
  createKernel,
  evaluate,
  type JsonExpr,
  objGet,
  rat,
  ratCmp,
  V_FALSE,
  V_TRUE,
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
});
