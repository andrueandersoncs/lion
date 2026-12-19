import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  BEL_F,
  BEL_T,
  BEL_U,
  checkEffectRefinement,
  createKernel,
  evalWpIneq,
  fillWpHole,
  isDataVal,
  KernelState,
  objGet,
  RULE_SAFE_INTERFACE,
  rat,
  runEffectFuel,
  runEval,
  valToJson,
  verifyEffectWp,
  verifyProof,
  type WpExpr,
  type WpIneq,
  type WpStmt,
} from "../index.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -25, maximum: 25 }))
);
const nonNegInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 25 }))
);
const posInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);

const lit = (n: number): WpExpr => ({ const: rat(BigInt(n)) });
const v = (name: string, coeff = 1, c = 0): WpExpr => ({
  const: rat(BigInt(c)),
  terms: { [name]: rat(BigInt(coeff)) },
});
const eq = (lhs: WpExpr, rhs: WpExpr): WpIneq => ({ lhs, op: "=", rhs });
const ge = (lhs: WpExpr, rhs: WpExpr): WpIneq => ({ lhs, op: ">=", rhs });
const le = (lhs: WpExpr, rhs: WpExpr): WpIneq => ({ lhs, op: "<=", rhs });
const gt = (lhs: WpExpr, rhs: WpExpr): WpIneq => ({ lhs, op: ">", rhs });

describe("EffectWP: handler-indexed WP soundness, Plotkin-Power laws & steering isolation", () => {
  it.prop(
    "read-before-clear proves relational old-value postcondition and matches runEffectFuel",
    { c: smallInt, x0: smallInt },
    ({ c, x0 }) => {
      const prog: WpStmt = {
        tag: "get",
        stateVar: "flag",
        bind: "old",
        body: {
          tag: "put",
          stateVar: "flag",
          expr: lit(c),
          body: { tag: "ret", expr: v("old") },
        },
      };
      const res = verifyEffectWp({
        domain: "int",
        stateVars: ["flag"],
        pre: [],
        post: [eq(v("result"), v("flag@0")), eq(v("flag"), lit(c))],
        program: prog,
      });
      expect(res.status).toBe("proved");
      if (res.status !== "proved") {
        return;
      }
      expect(verifyProof(res.cert, res.claim).ok).toBe(true);
      const exec = runEffectFuel(prog, { flag: rat(BigInt(x0)) }, 10);
      expect(exec.outcome).toEqual({ tag: "ok", value: rat(BigInt(x0)) });
      expect(exec.state.flag).toEqual(rat(BigInt(c)));
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "negative control: silent overwrite before read is falsified with concrete counterexample",
    { c: smallInt },
    ({ c }) => {
      const broken: WpStmt = {
        tag: "put",
        stateVar: "flag",
        expr: lit(c),
        body: {
          tag: "get",
          stateVar: "flag",
          bind: "cur",
          body: { tag: "ret", expr: v("cur") },
        },
      };
      const res = verifyEffectWp({
        domain: "int",
        stateVars: ["flag"],
        pre: [],
        post: [eq(v("result"), v("flag@0"))],
        program: broken,
      });
      expect(res.status).toBe("counterexample");
      if (res.status === "counterexample") {
        const initFlag = res.counterexample["flag@0"];
        expect(initFlag).toBeDefined();
        if (initFlag !== undefined) {
          expect(initFlag.num).not.toBe(BigInt(c));
        }
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "all four Plotkin-Power state algebraic laws are proved as De Bruijn PT-equivalences",
    { a: smallInt, b: smallInt, c: smallInt },
    ({ a, b, c }) => {
      // Law 1: get-put
      const r1 = checkEffectRefinement({
        domain: "real",
        stateVars: ["s"],
        pre: [],
        progA: {
          tag: "get",
          stateVar: "s",
          bind: "x",
          body: {
            tag: "put",
            stateVar: "s",
            expr: v("x"),
            body: { tag: "ret", expr: v("x", 1, a) },
          },
        },
        progB: {
          tag: "get",
          stateVar: "s",
          bind: "x",
          body: { tag: "ret", expr: v("x", 1, a) },
        },
      });
      expect(r1.status).toBe("proved");
      if (r1.status === "proved") {
        expect(verifyProof(r1.cert, r1.claim).ok).toBe(true);
      }

      // Law 2: get-get
      const r2 = checkEffectRefinement({
        domain: "real",
        stateVars: ["s"],
        pre: [],
        progA: {
          tag: "get",
          stateVar: "s",
          bind: "x1",
          body: {
            tag: "get",
            stateVar: "s",
            bind: "x2",
            body: {
              tag: "ret",
              expr: { terms: { x1: rat(1n), x2: rat(1n) } },
            },
          },
        },
        progB: {
          tag: "get",
          stateVar: "s",
          bind: "x",
          body: { tag: "ret", expr: v("x", 2) },
        },
      });
      expect(r2.status).toBe("proved");

      // Law 3: put-put
      const r3 = checkEffectRefinement({
        domain: "real",
        stateVars: ["s"],
        pre: [],
        progA: {
          tag: "put",
          stateVar: "s",
          expr: lit(a),
          body: {
            tag: "put",
            stateVar: "s",
            expr: lit(b),
            body: { tag: "ret", expr: lit(c) },
          },
        },
        progB: {
          tag: "put",
          stateVar: "s",
          expr: lit(b),
          body: { tag: "ret", expr: lit(c) },
        },
      });
      expect(r3.status).toBe("proved");

      // Law 4: put-get
      const r4 = checkEffectRefinement({
        domain: "real",
        stateVars: ["s"],
        pre: [],
        progA: {
          tag: "put",
          stateVar: "s",
          expr: lit(a),
          body: {
            tag: "get",
            stateVar: "s",
            bind: "x",
            body: { tag: "ret", expr: v("x", 1, b) },
          },
        },
        progB: {
          tag: "put",
          stateVar: "s",
          expr: lit(a),
          body: { tag: "ret", expr: lit(a + b) },
        },
      });
      expect(r4.status).toBe("proved");
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "negative control: distinct state writes fail PT-equivalence",
    { a: smallInt, d: posInt },
    ({ a, d }) => {
      const res = checkEffectRefinement({
        domain: "real",
        stateVars: ["s"],
        pre: [],
        progA: {
          tag: "put",
          stateVar: "s",
          expr: lit(a),
          body: { tag: "ret", expr: lit(0) },
        },
        progB: {
          tag: "put",
          stateVar: "s",
          expr: lit(a + d),
          body: { tag: "ret", expr: lit(0) },
        },
      });
      expect(res.status).toBe("counterexample");
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "assuming restores outer state and catch handles err while never swallowing steering signals",
    { d: smallInt, k: smallInt, x0: smallInt },
    ({ d, k, x0 }) => {
      const assumingProg: WpStmt = {
        tag: "assuming",
        stateVar: "x",
        expr: v("x", 1, d),
        bind: "seen",
        body: {
          tag: "get",
          stateVar: "x",
          bind: "t",
          body: { tag: "ret", expr: v("t") },
        },
        cont: { tag: "ret", expr: v("seen") },
      };
      const aRes = verifyEffectWp({
        domain: "int",
        stateVars: ["x"],
        pre: [],
        post: [eq(v("result"), v("x@0", 1, d)), eq(v("x"), v("x@0"))],
        program: assumingProg,
      });
      expect(aRes.status).toBe("proved");
      const aRun = runEffectFuel(assumingProg, { x: rat(BigInt(x0)) }, 10);
      expect(aRun.outcome).toEqual({ tag: "ok", value: rat(BigInt(x0 + d)) });
      expect(aRun.state.x).toEqual(rat(BigInt(x0)));

      // Catching `.err` succeeds cleanly.
      const catchErr: WpStmt = {
        tag: "catch",
        body: { tag: "raise", error: "boom" },
        handler: { tag: "ret", expr: lit(k) },
      };
      const cRes = verifyEffectWp({
        domain: "int",
        stateVars: [],
        pre: [],
        post: [eq(v("result"), lit(k))],
        program: catchErr,
      });
      expect(cRes.status).toBe("proved");
      expect(runEffectFuel(catchErr, {}, 10).outcome).toEqual({
        tag: "ok",
        value: rat(BigInt(k)),
      });

      // Uncatchable steering signals bypass catch and are rejected under `must`!
      for (const sk of ["wait", "outOfFuel", "blocked"] as const) {
        const steerCatch: WpStmt = {
          tag: "catch",
          body: { tag: "steer", kind: sk },
          handler: { tag: "ret", expr: lit(k) },
        };
        const sRes = verifyEffectWp({
          domain: "int",
          stateVars: [],
          pre: [],
          post: [eq(v("result"), lit(k))],
          program: steerCatch,
        });
        expect(sRes.status).toBe("counterexample");
        expect(runEffectFuel(steerCatch, {}, 10).outcome.tag).toBe(sk);
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "negative control: unsatisfiable preconditions are rejected as vacuous",
    { lo: smallInt, gap: posInt },
    ({ lo, gap }) => {
      const res = verifyEffectWp({
        domain: "int",
        stateVars: ["x"],
        pre: [ge(v("x"), lit(lo + gap)), le(v("x"), lit(lo))],
        post: [eq(v("result"), lit(999))],
        program: { tag: "ret", expr: lit(0) },
      });
      expect(res.status).toBe("vacuous");
    },
    { arbitrary: { runs: 20 } }
  );
});

describe("EffectWP: general recursion as an effect (petrol partial + ranking total)", () => {
  const f91Prog: WpStmt = {
    tag: "if",
    cond: gt(v("i"), lit(100)),
    thenBranch: { tag: "ret", expr: v("i", 1, -10) },
    elseBranch: {
      tag: "recCall",
      arg: v("i", 1, 11),
      bind: "o1",
      body: {
        tag: "recCall",
        arg: v("o1"),
        bind: "o2",
        body: { tag: "ret", expr: v("o2") },
      },
    },
  };

  // McCarthy f91 linear postcondition: for i <= 100 result = 91; for i > 100 result = i - 10.
  // Expressed on the i <= 100 & i > 100 guarded sub-specification via linear bounds:
  // result >= 91, result >= i - 10, and on i <= 100 exact check via two-branch verification.
  it.prop(
    "McCarthy f91 partial correctness is De Bruijn-certified and petrol-sound for arbitrary fuel",
    {
      fuel: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 60 }))
      ),
      i: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 85, maximum: 115 }))
      ),
    },
    ({ fuel, i }) => {
      const res = verifyEffectWp({
        domain: "int",
        mode: "partial",
        inputVar: "i",
        stateVars: [],
        pre: [ge(v("i"), lit(0))],
        post: [ge(v("result"), lit(91)), ge(v("result"), v("i", 1, -10))],
        program: f91Prog,
      });
      expect(res.status).toBe("proved");
      if (res.status === "proved") {
        expect(verifyProof(res.cert, res.claim).ok).toBe(true);
      }

      // Petrol soundness: EVERY fuel run either hits outOfFuel OR satisfies f91 exact value & post!
      const exec = runEffectFuel(f91Prog, {}, fuel, {
        inputVar: "i",
        inputVal: rat(BigInt(i)),
      });
      if (exec.outcome.tag === "ok") {
        const expected = i > 100 ? i - 10 : 91;
        expect(exec.outcome.value).toEqual(rat(BigInt(expected)));
        const env = new Map([
          ["i", rat(BigInt(i))],
          ["result", exec.outcome.value],
        ]);
        expect(evalWpIneq(ge(v("result"), lit(91)), env)).toBe(true);
        expect(evalWpIneq(ge(v("result"), v("i", 1, -10)), env)).toBe(true);
      } else {
        expect(exec.outcome.tag).toBe("outOfFuel");
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "total recursive linear function with integer ranking proves must-termination & matches execution",
    {
      k: posInt,
      n: nonNegInt,
    },
    ({ k, n }) => {
      const multProg: WpStmt = {
        tag: "if",
        cond: le(v("i"), lit(0)),
        thenBranch: { tag: "ret", expr: lit(0) },
        elseBranch: {
          tag: "recCall",
          arg: v("i", 1, -1),
          bind: "sub",
          body: { tag: "ret", expr: v("sub", 1, k) },
        },
      };
      const res = verifyEffectWp({
        domain: "int",
        mode: "must",
        inputVar: "i",
        stateVars: [],
        pre: [ge(v("i"), lit(0))],
        post: [eq(v("result"), v("i", k))],
        ranking: v("i"),
        program: multProg,
      });
      expect(res.status).toBe("proved");
      if (res.status === "proved") {
        expect(verifyProof(res.cert, res.claim).ok).toBe(true);
      }

      // With fuel = n, total recursion ALWAYS completes with exact result k * n!
      const exec = runEffectFuel(multProg, {}, n, {
        inputVar: "i",
        inputVal: rat(BigInt(n)),
      });
      expect(exec.outcome).toEqual({ tag: "ok", value: rat(BigInt(k * n)) });

      // Negative control: omitting ranking under `must` is rejected.
      const noRank = verifyEffectWp({
        domain: "int",
        mode: "must",
        inputVar: "i",
        stateVars: [],
        pre: [ge(v("i"), lit(0))],
        post: [eq(v("result"), v("i", k))],
        program: multProg,
      });
      expect(noRank.status).toBe("unknown");

      // Negative control: wrong postcondition `result = k*i + 1` is falsified.
      const wrongPost = verifyEffectWp({
        domain: "int",
        mode: "must",
        inputVar: "i",
        stateVars: [],
        pre: [ge(v("i"), lit(0))],
        post: [eq(v("result"), v("i", k, 1))],
        ranking: v("i"),
        program: multProg,
      });
      expect(wrongPost.status).toBe("counterexample");
    },
    { arbitrary: { runs: 20 } }
  );
});

describe("EffectWP: specification holes & bidirectional stepwise refinement", () => {
  it.prop(
    "unfilled specHole blocks certification, reports forward residual, and fillWpHole certifies end-to-end",
    {
      a: nonNegInt,
      b: nonNegInt,
      c: nonNegInt,
      slack: nonNegInt,
      x0: nonNegInt,
    },
    ({ a, b, c, slack, x0 }) => {
      const mixed: WpStmt = {
        tag: "put",
        stateVar: "x",
        expr: v("x", 1, a),
        body: {
          tag: "specHole",
          id: "h1",
          pre: [ge(v("x"), lit(a))],
          post: [ge(v("result"), v("x", 1, b))],
          bind: "r",
          body: { tag: "ret", expr: v("r", 1, c) },
        },
      };
      const baseSpec = {
        domain: "int" as const,
        stateVars: ["x"],
        pre: [ge(v("x"), lit(0))],
        post: [ge(v("result"), lit(a + b + c))],
      };

      // Step 1: mixed program verifies surrounding code, returns `incomplete` + hole obligation (NO cert!).
      const step1 = verifyEffectWp({ ...baseSpec, program: mixed });
      expect(step1.status).toBe("incomplete");
      if (step1.status === "incomplete") {
        expect(step1.isExecutable).toBe(false);
        expect(step1.holeObligations.length).toBe(1);
        expect(step1.holeObligations[0]?.id).toBe("h1");
      }
      // Runtime fails closed on unfilled hole.
      expect(runEffectFuel(mixed, { x: rat(BigInt(x0)) }, 10).outcome).toEqual({
        tag: "blocked",
        capability: "hole:h1",
      });

      // Step 2: fill hole with valid refinement `get(x -> cur); ret(cur + b + slack)` -> certified!
      const goodImpl: WpStmt = {
        tag: "get",
        stateVar: "x",
        bind: "cur",
        body: { tag: "ret", expr: v("cur", 1, b + slack) },
      };
      const filled = fillWpHole(mixed, "h1", goodImpl);
      const step2 = verifyEffectWp({ ...baseSpec, program: filled });
      expect(step2.status).toBe("proved");
      if (step2.status === "proved") {
        expect(step2.isExecutable).toBe(true);
        expect(verifyProof(step2.cert, step2.claim).ok).toBe(true);
      }
      const runFilled = runEffectFuel(filled, { x: rat(BigInt(x0)) }, 10);
      expect(runFilled.outcome).toEqual({
        tag: "ok",
        value: rat(BigInt(x0 + a + b + slack + c)),
      });

      // Step 3 (negative control): bad fill violates postcondition -> counterexample!
      const badImpl: WpStmt = {
        tag: "get",
        stateVar: "x",
        bind: "cur",
        body: { tag: "ret", expr: v("cur", 1, b - 1) },
      };
      const stepBad = verifyEffectWp({
        ...baseSpec,
        program: fillWpHole(mixed, "h1", badImpl),
      });
      expect(stepBad.status).toBe("counterexample");
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "negative control: violated specHole precondition is caught before hole is filled",
    { badVal: posInt },
    ({ badVal }) => {
      const brokenPrefix: WpStmt = {
        tag: "put",
        stateVar: "x",
        expr: lit(-badVal),
        body: {
          tag: "specHole",
          id: "h1",
          pre: [ge(v("x"), lit(0))],
          post: [ge(v("result"), lit(0))],
          bind: "r",
          body: { tag: "ret", expr: v("r") },
        },
      };
      const res = verifyEffectWp({
        domain: "int",
        stateVars: ["x"],
        pre: [ge(v("x"), lit(0))],
        post: [ge(v("result"), lit(0))],
        program: brokenPrefix,
      });
      expect(res.status).toBe("counterexample");
      if (res.status === "counterexample") {
        expect(res.failedVc).toBe("specHole(h1):pre[0]");
      }
    },
    { arbitrary: { runs: 15 } }
  );
});

describe("Lion S-expression `prove wp` / `prove refine` / `verify` integration", () => {
  it.prop(
    "prove wp & prove refine register De Bruijn certs re-verified by verify and enforce capability gating",
    { a: smallInt, b: smallInt },
    ({ a, b }) => {
      const session = createKernel();
      const wpRes = session.eval([
        "let",
        [
          [
            "p",
            [
              "prove",
              {
                kind: ["quote", "wp"],
                domain: ["quote", "int"],
                stateVars: ["quote", ["flag"]],
                pre: ["quote", []],
                post: [
                  "quote",
                  [
                    {
                      lhs: { terms: { result: 1 } },
                      op: "=",
                      rhs: { terms: { "flag@0": 1 } },
                    },
                    { lhs: { terms: { flag: 1 } }, op: "=", rhs: { const: a } },
                  ],
                ],
                program: [
                  "quote",
                  {
                    tag: "get",
                    stateVar: "flag",
                    bind: "old",
                    body: {
                      tag: "put",
                      stateVar: "flag",
                      expr: { const: a },
                      body: { tag: "ret", expr: { terms: { old: 1 } } },
                    },
                  },
                ],
              },
            ],
          ],
          [
            "ref",
            [
              "prove",
              {
                kind: ["quote", "refine"],
                domain: ["quote", "real"],
                stateVars: ["quote", ["s"]],
                pre: ["quote", []],
                progA: [
                  "quote",
                  {
                    tag: "put",
                    stateVar: "s",
                    expr: { const: a },
                    body: {
                      tag: "get",
                      stateVar: "s",
                      bind: "v",
                      body: { tag: "ret", expr: { const: b, terms: { v: 1 } } },
                    },
                  },
                ],
                progB: [
                  "quote",
                  {
                    tag: "put",
                    stateVar: "s",
                    expr: { const: a },
                    body: { tag: "ret", expr: { const: a + b } },
                  },
                ],
              },
            ],
          ],
          [
            "inc",
            [
              "prove",
              {
                kind: ["quote", "wp"],
                domain: ["quote", "int"],
                stateVars: ["quote", ["x"]],
                pre: [
                  "quote",
                  [{ lhs: { terms: { x: 1 } }, op: ">=", rhs: { const: 0 } }],
                ],
                post: [
                  "quote",
                  [
                    {
                      lhs: { terms: { result: 1 } },
                      op: ">=",
                      rhs: { const: 0 },
                    },
                  ],
                ],
                program: [
                  "quote",
                  {
                    tag: "specHole",
                    id: "h1",
                    pre: [
                      { lhs: { terms: { x: 1 } }, op: ">=", rhs: { const: 0 } },
                    ],
                    post: [
                      {
                        lhs: { terms: { result: 1 } },
                        op: ">=",
                        rhs: { const: 0 },
                      },
                    ],
                    bind: "r",
                    body: { tag: "ret", expr: { terms: { r: 1 } } },
                  },
                ],
              },
            ],
          ],
        ],
        {
          wpStatus: ["get", "p", ["quote", "status"]],
          wpTruth: ["get", "p", ["quote", "truth"]],
          wpVer: ["verify", ["get", "p", ["quote", "certId"]]],
          refStatus: ["get", "ref", ["quote", "status"]],
          refVer: ["verify", ["get", "ref", ["quote", "certId"]]],
          incStatus: ["get", "inc", ["quote", "status"]],
          incTruth: ["get", "inc", ["quote", "truth"]],
          incExec: ["get", "inc", ["quote", "isExecutable"]],
        },
      ]);
      expect(wpRes.tag).toBe("ok");
      if (wpRes.tag === "ok" && isDataVal(wpRes.value)) {
        const js = valToJson(wpRes.value) as Record<string, unknown>;
        expect(js.wpStatus).toBe("proved");
        expect(objGet(wpRes.value, "wpTruth")).toEqual({
          tag: "bel",
          value: BEL_T,
        });
        expect((js.wpVer as Record<string, unknown>).ok).toBe(true);
        expect(js.refStatus).toBe("proved");
        expect((js.refVer as Record<string, unknown>).ok).toBe(true);
        expect(js.incStatus).toBe("incomplete");
        expect(objGet(wpRes.value, "incTruth")).toEqual({
          tag: "bel",
          value: BEL_U,
        });
        expect(js.incExec).toBe(false);
      }

      // Falsified `prove wp` returns `truth: bel/F`.
      const bad = session.eval([
        "prove",
        {
          kind: ["quote", "wp"],
          domain: ["quote", "int"],
          stateVars: ["quote", []],
          pre: ["quote", []],
          post: [
            "quote",
            [{ lhs: { terms: { result: 1 } }, op: "=", rhs: { const: a + 1 } }],
          ],
          program: ["quote", { tag: "ret", expr: { const: a } }],
        },
      ]);
      expect(bad.tag).toBe("ok");
      if (bad.tag === "ok" && isDataVal(bad.value)) {
        expect(objGet(bad.value, "truth")).toEqual({
          tag: "bel",
          value: BEL_F,
        });
      }

      // Capability gating: `prove wp` is blocked under RULE_SAFE_INTERFACE.
      const gated = runEval(
        [
          "prove",
          {
            kind: ["quote", "wp"],
            domain: ["quote", "int"],
            stateVars: ["quote", []],
            pre: ["quote", []],
            post: ["quote", []],
            program: ["quote", { tag: "ret", expr: { const: 0 } }],
          },
        ],
        undefined,
        new KernelState({ caps: RULE_SAFE_INTERFACE })
      );
      expect(gated).toEqual({ tag: "blocked", capability: "prove" });
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "Adversarial regressions: integer-domain fractional rejection, recCall scope/undeclared stateVar, refinement error/state/mode soundness, reserved names",
    { n: posInt, val: posInt },
    ({ n, val }) => {
      // 1. Blocker 1: fractional recCall(n * 1/2) under domain:"int" MUST NEVER certify false postcondition or divergence!
      const halfExpr: WpExpr = { terms: { n: rat(1n, 2n) } };
      const fracFalseProg: WpStmt = {
        tag: "if",
        cond: le(v("n"), lit(0)),
        thenBranch: { tag: "ret", expr: lit(0) },
        elseBranch: {
          tag: "if",
          cond: ge(v("n"), lit(1)),
          thenBranch: {
            tag: "recCall",
            arg: halfExpr,
            bind: "r",
            body: { tag: "ret", expr: v("r") },
          },
          elseBranch: { tag: "ret", expr: lit(999) },
        },
      };
      const fracFalseRes = verifyEffectWp({
        domain: "int",
        mode: "partial",
        inputVar: "n",
        stateVars: [],
        pre: [ge(v("n"), lit(0))],
        post: [eq(v("result"), lit(0))],
        program: fracFalseProg,
      });
      expect(fracFalseRes.status).toBe("unknown");
      // Runtime confirms 999 is reachable from integer n = 1 via 1/2!
      expect(
        runEffectFuel(fracFalseProg, {}, 10, {
          inputVar: "n",
          inputVal: rat(1n),
        }).outcome
      ).toEqual({ tag: "ok", value: rat(999n) });

      // Fractional diverging recursion under mode:"must" MUST return unknown (never proved!)
      const fracDivProg: WpStmt = {
        tag: "if",
        cond: le(v("n"), lit(0)),
        thenBranch: { tag: "ret", expr: lit(0) },
        elseBranch: {
          tag: "recCall",
          arg: halfExpr,
          bind: "r",
          body: { tag: "ret", expr: v("r") },
        },
      };
      expect(
        verifyEffectWp({
          domain: "int",
          mode: "must",
          inputVar: "n",
          stateVars: [],
          pre: [ge(v("n"), lit(0))],
          post: [eq(v("result"), lit(0))],
          ranking: v("n"),
          program: fracDivProg,
        }).status
      ).toBe("unknown");

      // Fractional put & ranking under domain:"int" MUST return unknown
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["x"],
          pre: [ge(v("x"), lit(0))],
          post: [ge(v("result"), lit(0))],
          program: {
            tag: "put",
            stateVar: "x",
            expr: { terms: { x: rat(1n, 2n) } },
            body: {
              tag: "get",
              stateVar: "x",
              bind: "r",
              body: { tag: "ret", expr: v("r") },
            },
          },
        }).status
      ).toBe("unknown");

      // 2. Blocker 2a: caller local `let x = 100` shadowing stateVar `x` MUST NOT leak into recCall precondition!
      const shadowProg: WpStmt = {
        tag: "if",
        cond: le(v("n"), lit(0)),
        thenBranch: {
          tag: "get",
          stateVar: "x",
          bind: "v",
          body: { tag: "ret", expr: v("v") },
        },
        elseBranch: {
          tag: "let",
          name: "x",
          expr: lit(100),
          body: {
            tag: "recCall",
            arg: v("n", 1, -1),
            bind: "r",
            body: { tag: "ret", expr: v("r") },
          },
        },
      };
      const shadowRes = verifyEffectWp({
        domain: "int",
        mode: "partial",
        inputVar: "n",
        stateVars: ["x"],
        pre: [ge(v("n"), lit(0)), ge(v("x"), lit(0))],
        post: [ge(v("result"), lit(10))],
        program: shadowProg,
      });
      expect(shadowRes.status).toBe("counterexample");
      expect(
        runEffectFuel(shadowProg, { x: rat(0n) }, 10, {
          inputVar: "n",
          inputVal: rat(1n),
        }).outcome
      ).toEqual({ tag: "ok", value: rat(0n) });

      // 3. Blocker 2b: undeclared stateVar in put/get/assuming/specHole.modifies MUST be rejected as unknown!
      const undeclProg: WpStmt = {
        tag: "put",
        stateVar: "y",
        expr: lit(val + 1),
        body: {
          tag: "get",
          stateVar: "y",
          bind: "r",
          body: { tag: "ret", expr: v("r") },
        },
      };
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["x"],
          pre: [ge(v("x"), lit(0))],
          post: [eq(v("result"), lit(1))],
          program: undeclProg,
        }).status
      ).toBe("unknown");

      // 4. Risk 5: reserved stateVar names (`result`, `x@0`) and `inputVar ∈ stateVars` rejected!
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["result"],
          pre: [],
          post: [],
          program: { tag: "ret", expr: lit(0) },
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          inputVar: "x",
          stateVars: ["x"],
          pre: [],
          post: [],
          program: { tag: "ret", expr: lit(0) },
        }).status
      ).toBe("unknown");

      // 5. Blocker 3: checkEffectRefinement MUST check error tags, err final states, equivalence:false, and mode!
      const errA: WpStmt = {
        tag: "put",
        stateVar: "x",
        expr: lit(val),
        body: { tag: "raise", error: "A" },
      };
      const errB: WpStmt = {
        tag: "put",
        stateVar: "x",
        expr: lit(val + 10),
        body: { tag: "raise", error: "B" },
      };
      const errASameTagDiffState: WpStmt = {
        tag: "put",
        stateVar: "x",
        expr: lit(val + 10),
        body: { tag: "raise", error: "A" },
      };
      expect(
        checkEffectRefinement({
          domain: "int",
          equivalence: true,
          pre: [],
          progA: errA,
          progB: errB,
          stateVars: ["x"],
        }).status
      ).toBe("counterexample");
      expect(
        checkEffectRefinement({
          domain: "int",
          equivalence: true,
          pre: [],
          progA: errA,
          progB: errASameTagDiffState,
          stateVars: ["x"],
        }).status
      ).toBe("counterexample");

      // `raise` MUST NEVER refine `ret` even under `equivalence: false` and `mode: "partial"`!
      expect(
        checkEffectRefinement({
          domain: "int",
          equivalence: false,
          mode: "partial",
          pre: [],
          progA: { tag: "raise", error: "boom" },
          progB: { tag: "ret", expr: lit(val) },
          stateVars: [],
        }).status
      ).toBe("counterexample");

      // `outOfFuel` MUST NEVER refine `ret` or `raise` (even under `mode: "partial"`), because
      // `wp(outOfFuel, fuelSafe(P)) = True` while `wp(ret/raise, P)` is strictly stronger!
      expect(
        checkEffectRefinement({
          domain: "int",
          equivalence: false,
          mode: "partial",
          pre: [],
          progA: { tag: "steer", kind: "outOfFuel" },
          progB: { tag: "ret", expr: lit(n) },
          stateVars: [],
        }).status
      ).toBe("counterexample");
      expect(
        checkEffectRefinement({
          domain: "int",
          equivalence: false,
          mode: "partial",
          pre: [],
          progA: { tag: "steer", kind: "outOfFuel" },
          progB: { tag: "raise", error: "boom" },
          stateVars: [],
        }).status
      ).toBe("counterexample");

      // Conversely, `ret(n) ⊑ outOfFuel` holds ONLY under `equivalence: false` + `mode: "partial"` (NEVER `mode: "must"`)!
      expect(
        checkEffectRefinement({
          domain: "int",
          equivalence: false,
          mode: "must",
          pre: [],
          progA: { tag: "ret", expr: lit(n) },
          progB: { tag: "steer", kind: "outOfFuel" },
          stateVars: [],
        }).status
      ).toBe("counterexample");
      const partialOom = checkEffectRefinement({
        domain: "int",
        equivalence: false,
        mode: "partial",
        pre: [],
        progA: { tag: "ret", expr: lit(n) },
        progB: { tag: "steer", kind: "outOfFuel" },
        stateVars: [],
      });
      expect(partialOom.status).toBe("proved");

      // 6. Round-2 Blocker 1: non-integral `ret(1/2)` under `domain: "int"` MUST return `unknown`
      // (preventing vacuous LIA `2 * __wp_rec_0 = 1` discharge in both `recCall` and `specHole`)!
      const fracRetRec: WpStmt = {
        tag: "if",
        cond: le(v("n"), lit(0)),
        thenBranch: { tag: "ret", expr: { const: rat(1n, 2n) } },
        elseBranch: {
          tag: "recCall",
          arg: v("n", 1, -1),
          bind: "r",
          body: { tag: "ret", expr: lit(0) },
        },
      };
      expect(
        verifyEffectWp({
          domain: "int",
          inputVar: "n",
          mode: "must",
          post: [eq(v("result", 2), lit(1))],
          pre: [ge(v("n"), lit(0))],
          program: fracRetRec,
          ranking: v("n"),
          stateVars: [],
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          post: [eq(v("result", 2), lit(1))],
          pre: [],
          program: { tag: "ret", expr: { const: rat(1n, 2n) } },
          stateVars: [],
        }).status
      ).toBe("unknown");

      // 7. Round-2 Blocker 3 + Risks 3-4: `@0` / undeclared free vars / reserved binders rejected in executable exprs;
      // HoleObligation preserves `modifies`!
      expect(
        verifyEffectWp({
          domain: "int",
          post: [eq(v("result"), lit(1))],
          pre: [eq(v("x"), lit(1))],
          program: { tag: "ret", expr: v("x@0") },
          stateVars: ["x"],
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          post: [eq(v("result"), lit(0))],
          pre: [],
          program: { tag: "ret", expr: v("undeclaredVar") },
          stateVars: [],
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          post: [],
          pre: [],
          program: {
            tag: "let",
            name: "result",
            expr: lit(1),
            body: { tag: "ret", expr: lit(1) },
          },
          stateVars: [],
        }).status
      ).toBe("unknown");
      const holeWithMod = verifyEffectWp({
        domain: "int",
        post: [ge(v("result"), lit(0))],
        pre: [ge(v("x"), lit(0))],
        program: {
          tag: "specHole",
          id: "hMod",
          modifies: ["x"],
          pre: [ge(v("x"), lit(0))],
          post: [ge(v("result"), lit(0))],
          bind: "r",
          body: { tag: "ret", expr: v("r") },
        },
        stateVars: ["x"],
      });
      expect(holeWithMod.status).toBe("incomplete");
      if (holeWithMod.status === "incomplete") {
        expect(holeWithMod.holeObligations[0]?.modifies).toEqual(["x"]);
      }

      // 8. Round-3 Blocker 1: local shadowing of stateVars across `specHole` MUST be rejected
      // (prevents vacuous hole-post contradiction, pre spoofing, and capture on `fillWpHole`)!
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["x"],
          pre: [eq(v("x"), lit(0))],
          post: [eq(v("result"), lit(999_999))],
          program: {
            tag: "get",
            stateVar: "x",
            bind: "x",
            body: {
              tag: "specHole",
              id: "h1",
              modifies: ["x"],
              pre: [eq(v("x"), lit(0))],
              post: [eq(v("x"), lit(1))],
              bind: "r",
              body: { tag: "ret", expr: lit(0) },
            },
          },
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["x"],
          pre: [eq(v("x"), lit(0))],
          post: [eq(v("result"), lit(val))],
          program: {
            tag: "let",
            name: "x",
            expr: lit(val),
            body: {
              tag: "specHole",
              id: "h3",
              pre: [eq(v("x"), lit(val))],
              post: [eq(v("result"), lit(val))],
              bind: "r",
              body: { tag: "ret", expr: v("r") },
            },
          },
        }).status
      ).toBe("unknown");

      // 9. Round-3 Risk 1: invalid `steer.kind`, invalid `WpIneq.op`, `result`/undeclared vars in `pre`,
      // and wire `holeObligations` preserving `modifies`!
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: [],
          pre: [],
          post: [],
          program: { tag: "steer", kind: "ok" as "wait" },
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["x"],
          pre: [{ lhs: v("x"), op: "!=" as "=", rhs: lit(0) }],
          post: [],
          program: { tag: "ret", expr: lit(0) },
        }).status
      ).toBe("unknown");
      expect(
        verifyEffectWp({
          domain: "int",
          stateVars: ["x"],
          pre: [eq(v("result"), lit(val))],
          post: [eq(v("result"), lit(val))],
          program: { tag: "ret", expr: lit(0) },
        }).status
      ).toBe("unknown");
      const wireHole = createKernel().eval([
        "prove",
        {
          kind: ["quote", "wp"],
          domain: ["quote", "int"],
          stateVars: ["quote", ["x"]],
          pre: [
            "quote",
            [{ lhs: { terms: { x: 1 } }, op: ">=", rhs: { const: 0 } }],
          ],
          post: [
            "quote",
            [{ lhs: { terms: { result: 1 } }, op: ">=", rhs: { const: 0 } }],
          ],
          program: [
            "quote",
            {
              tag: "specHole",
              id: "hWire",
              modifies: ["x"],
              pre: [{ lhs: { terms: { x: 1 } }, op: ">=", rhs: { const: 0 } }],
              post: [
                { lhs: { terms: { result: 1 } }, op: ">=", rhs: { const: 0 } },
              ],
              bind: "r",
              body: { tag: "ret", expr: { terms: { r: 1 } } },
            },
          ],
        },
      ]);
      expect(wireHole.tag).toBe("ok");
      if (wireHole.tag === "ok" && isDataVal(wireHole.value)) {
        const js = valToJson(wireHole.value) as {
          readonly holes: readonly {
            readonly modifies: readonly string[];
          }[];
        };
        expect(js.holes[0]?.modifies).toEqual(["x"]);
      }

      // 10. Round-4 Risk 1: wire `prove wp` / `prove refine` MUST reject unknown keys and missing `post`!
      const typoWp = createKernel().eval([
        "prove",
        {
          kind: ["quote", "wp"],
          domain: ["quote", "int"],
          stateVars: ["quote", ["x"]],
          pre: ["quote", []],
          posts: [
            "quote",
            [{ lhs: { terms: { result: 1 } }, op: "=", rhs: { const: val } }],
          ],
          program: ["quote", { tag: "ret", expr: { const: 0 } }],
        },
      ]);
      expect(typoWp.tag).toBe("err");
      const missingPostWp = createKernel().eval([
        "prove",
        {
          kind: ["quote", "wp"],
          domain: ["quote", "int"],
          stateVars: ["quote", ["x"]],
          pre: ["quote", []],
          program: ["quote", { tag: "ret", expr: { const: 0 } }],
        },
      ]);
      expect(missingPostWp.tag).toBe("err");
      const typoRefine = createKernel().eval([
        "prove",
        {
          kind: ["quote", "refine"],
          domain: ["quote", "int"],
          stateVars: ["quote", []],
          pre: ["quote", []],
          equiv: false,
          progA: ["quote", { tag: "ret", expr: { const: 0 } }],
          progB: ["quote", { tag: "ret", expr: { const: 0 } }],
        },
      ]);
      expect(typoRefine.tag).toBe("err");

      // 11. Round-6 Blocker 2 & Risk 3: distinct specHoles with colliding id/stateVar prefixes MUST NOT share symbolic vars,
      // and unsatisfiable specHole.post under domain:"int" MUST fail fast as unknown!
      const collidingHoles = verifyEffectWp({
        domain: "int",
        post: [eq(v("result"), lit(val))],
        pre: [eq(v("1"), lit(0))],
        program: {
          bind: "r0",
          body: {
            bind: "r",
            body: { expr: v("r"), tag: "ret" },
            id: "h_0",
            post: [],
            pre: [],
            tag: "specHole",
          },
          id: "h",
          modifies: ["1"],
          post: [eq(v("1"), lit(val))],
          pre: [],
          tag: "specHole",
        },
        stateVars: ["1"],
      });
      expect(collidingHoles.status).toBe("counterexample");

      const unsatHolePost = verifyEffectWp({
        domain: "int",
        post: [eq(v("result"), lit(val))],
        pre: [],
        program: {
          bind: "r",
          body: { error: "unreachable-if-vacuous", tag: "raise" },
          id: "hUnsat",
          post: [eq(v("result", 2), lit(1))],
          pre: [],
          tag: "specHole",
        },
        stateVars: [],
      });
      expect(unsatHolePost.status).toBe("unknown");

      // 12. Round-7 Risk 1: specHole.post contradicting reachable path assumptions on unmodified state
      // MUST fail fast as unknown, while (a) modifying the var or (b) sitting on an unreachable branch works!
      const contraHolePost = verifyEffectWp({
        domain: "int",
        post: [eq(v("result"), lit(val))],
        pre: [{ lhs: lit(10), op: "<=", rhs: v("x") }],
        program: {
          bind: "r",
          body: { error: "vacuous-if-unchecked", tag: "raise" },
          id: "hContra",
          modifies: [],
          post: [eq(v("x"), lit(0))],
          pre: [],
          tag: "specHole",
        },
        stateVars: ["x"],
      });
      expect(contraHolePost.status).toBe("unknown");

      const modHolePost = verifyEffectWp({
        domain: "int",
        post: [eq(v("x"), lit(0))],
        pre: [{ lhs: lit(10), op: "<=", rhs: v("x") }],
        program: {
          bind: "r",
          body: { expr: v("x"), tag: "ret" },
          id: "hMod",
          modifies: ["x"],
          post: [eq(v("x"), lit(0))],
          pre: [],
          tag: "specHole",
        },
        stateVars: ["x"],
      });
      expect(modHolePost.status).toBe("incomplete");

      const deadBranchHole = verifyEffectWp({
        domain: "int",
        post: [eq(v("result"), lit(val))],
        pre: [{ lhs: lit(10), op: "<=", rhs: v("x") }],
        program: {
          cond: { lhs: v("x"), op: "<", rhs: lit(0) },
          elseBranch: { expr: lit(val), tag: "ret" },
          tag: "if",
          thenBranch: {
            bind: "r",
            body: { expr: v("r"), tag: "ret" },
            id: "hDead",
            modifies: [],
            post: [eq(v("x"), lit(0))],
            pre: [],
            tag: "specHole",
          },
        },
        stateVars: ["x"],
      });
      expect(deadBranchHole.status).toBe("incomplete");
    },
    { arbitrary: { runs: 15 } }
  );
});
