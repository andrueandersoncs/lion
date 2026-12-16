import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  canonVal,
  checkCongConflictCert,
  checkFairLiveness,
  checkFinRefinement,
  checkProof,
  checkSosCert,
  checkWfsCert,
  createFuel,
  createKernel,
  DatalogEngine,
  evaluate,
  type FinSys,
  ftApp,
  ftConst,
  makeEqAtom,
  makeIntLinAtom,
  objGet,
  outOfFuel,
  prollyRoot,
  rat,
  ratFromNumber,
  sharedVarTerm,
  solveSmt,
  solveSOS,
  tickFuel,
  V_FALSE,
  V_TRUE,
  valEq,
  valFromJson,
  valToJson,
  vBel,
  vRat,
  vStr,
  vUnknown,
} from "../index.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Adversarial Regressions B1–B10", () => {
  it.prop(
    "B1: rejects fractional, zero, negative, unsorted, and duplicate SOS monomial keys",
    { c: intRange(1, 10) },
    ({ c }) => {
      // Forged x >= 0 via x:0.5
      expect(
        checkSosCert(new Map([["x:1", rat(BigInt(c))]]), [
          { coeff: rat(BigInt(c)), poly: new Map([["x:0.5", rat(1n)]]) },
        ])
      ).toBe(false);
      // Forged x*y >= 0 via x:0.5,y:0.5
      expect(
        checkSosCert(new Map([["x:1,y:1", rat(1n)]]), [
          { coeff: rat(1n), poly: new Map([["x:0.5,y:0.5", rat(1n)]]) },
        ])
      ).toBe(false);
      // Forged negative constant under non-canonical x:0
      expect(solveSOS(new Map([["x:0", rat(BigInt(-c))]])).status).toBe(
        "unknown"
      );
      // Unsorted / duplicate variable keys rejected
      expect(solveSOS(new Map([["y:1,x:1", rat(1n)]])).status).toBe("unknown");
      expect(solveSOS(new Map([["x:1,x:1", rat(1n)]])).status).toBe("unknown");
      // Valid zero-coeff odd term stripped cleanly
      const zeroOdd = new Map([
        ["x:3", rat(0n)],
        ["x:2", rat(BigInt(c))],
      ]);
      expect(solveSOS(zeroOdd).status).toBe("proved");
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "B2: exact integer rational negation and Nelson-Oppen LRA+EUF cross-theory unsat",
    { b: intRange(0, 5) },
    ({ b }) => {
      // Over Z: ¬(x <= b + 1/2) /\ (x <= b + 1) is SAT at x = b + 1!
      const resInt = solveSmt({
        domain: "int",
        atoms: new Map([
          [1, makeIntLinAtom([rat(1n)], rat(BigInt(2 * b + 1), 2n))],
          [2, makeIntLinAtom([rat(1n)], rat(BigInt(b + 1)))],
        ]),
        cnf: [[{ v: 1, pos: false }], [{ v: 2, pos: true }]],
      });
      expect(resInt.status).toBe("sat");
      if (resInt.status === "sat") {
        expect(resInt.arithModel[0]).toEqual(rat(BigInt(b + 1)));
      }

      // Over R: x = b, y = b, f(x) = 1, f(y) = 2 with sharedVars -> UNSAT with verified De Bruijn proof!
      const xT = sharedVarTerm("x");
      const yT = sharedVarTerm("y");
      const resReal = solveSmt({
        domain: "real",
        atoms: new Map([
          [1, makeIntLinAtom([rat(1n), rat(0n)], rat(BigInt(b)))], // x <= b
          [2, makeIntLinAtom([rat(-1n), rat(0n)], rat(BigInt(-b)))], // -x <= -b
          [3, makeIntLinAtom([rat(0n), rat(1n)], rat(BigInt(b)))], // y <= b
          [4, makeIntLinAtom([rat(0n), rat(-1n)], rat(BigInt(-b)))], // -y <= -b
          [5, makeEqAtom(ftApp("f", [xT]), ftConst(vRat(rat(1n))))],
          [6, makeEqAtom(ftApp("f", [yT]), ftConst(vRat(rat(2n))))],
        ]),
        cnf: [
          [{ v: 1, pos: true }],
          [{ v: 2, pos: true }],
          [{ v: 3, pos: true }],
          [{ v: 4, pos: true }],
          [{ v: 5, pos: true }],
          [{ v: 6, pos: true }],
        ],
        sharedVars: new Map([
          ["x", 0],
          ["y", 1],
        ]),
      });
      expect(resReal.status).toBe("unsat");
      if (resReal.status === "unsat") {
        expect(checkProof(resReal.cert, resReal.claim)).toBe(true);
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "B3 & B4: delay thunks cannot escape pure rules or assuming, and rules block prove/read-db",
    { n: intRange(1, 20) },
    ({ n }) => {
      // B3 rule escape via delay thunk -> blocked, host store & db untouched!
      const k1 = createKernel();
      const r1 = k1.eval([
        "let",
        [
          [
            "t",
            [
              "delay",
              [
                "begin",
                ["store/commit", 0, { pwned: n }],
                ["fact", "injected", n],
                true,
              ],
            ],
          ],
        ],
        [
          "begin",
          ["fact", "trigger", 1],
          [
            "rule",
            "esc",
            ["win", "?x"],
            ["trigger", "?x"],
            ["when", ["force", "t"]],
          ],
          ["query", ["win", "?x"]],
        ],
      ]);
      expect(r1.tag).toBe("blocked");
      expect(k1.state.store.rev).toBe(0n);
      expect(k1.state.store.get("pwned")).toBeUndefined();

      // B3 assuming escape via delay thunk -> isolated to speculative fork!
      const k2 = createKernel();
      const r2 = k2.eval([
        "let",
        [
          [
            "t",
            [
              "delay",
              [
                "begin",
                ["store/commit", 0, { leaked: n }],
                ["fact", "leaked", n],
                n,
              ],
            ],
          ],
        ],
        ["assuming", [["temp", 1]], ["force", "t"]],
      ]);
      expect(r2.tag).toBe("ok");
      expect(k2.state.store.rev).toBe(0n);
      expect(k2.state.store.get("leaked")).toBeUndefined();
      expect(k2.eval(["truth", ["leaked", n]])).toEqual({
        tag: "ok",
        value: vBel(BEL_F),
      });

      // B4 prove inside rule -> blocked("prove")!
      const k3 = createKernel();
      const r3 = k3.eval([
        "begin",
        ["fact", "a", n],
        [
          "rule",
          "p_in_rule",
          ["ok", "?x"],
          ["a", "?x"],
          [
            "when",
            [
              "=",
              [
                "get",
                [
                  "prove",
                  { kind: ["quote", "sat"], cnf: ["quote", [[1], [-1]]] },
                ],
                ["quote", "status"],
              ],
              ["quote", "unsat"],
            ],
          ],
        ],
        ["query", ["ok", "?x"]],
      ]);
      expect(r3).toEqual({ tag: "blocked", capability: "prove" });

      // B4 truth inside rule -> blocked("read-db"), zero stack overflow!
      const k4 = createKernel();
      const r4 = k4.eval([
        "begin",
        ["fact", "a", n],
        [
          "rule",
          "r_rec",
          ["p", "?x"],
          ["a", "?x"],
          ["when", ["=", ["truth", ["q", "?x"]], "bel/F"]],
        ],
        ["truth", ["p", n]],
      ]);
      expect(r4).toEqual({ tag: "blocked", capability: "read-db" });
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "B5 & B8: WFS handles long chains, refuses truncated/steering/conflicting certs, and respects EGD negation + premises",
    { base: intRange(0, 5) },
    ({ base }) => {
      // B5: 70-hop chain converges cleanly
      const chain = new DatalogEngine();
      for (let i = 0; i < 70; i++) {
        chain.assertFact("edge", [
          vRat(rat(BigInt(i))),
          vRat(rat(BigInt(i + 1))),
        ]);
      }
      chain.addRule({
        id: "r_base",
        head: {
          rel: "reach",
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
      chain.addRule({
        id: "r_step",
        head: {
          rel: "reach",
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
              rel: "reach",
              args: [
                { tag: "var", name: "y" },
                { tag: "var", name: "z" },
              ],
            },
          },
        ],
      });
      const cSnap = chain.evaluateWFS();
      expect(cSnap.converged).toBe(true);
      expect(
        chain.truthOf("reach", [vRat(rat(0n)), vRat(rat(70n))], cSnap)
      ).toEqual(BEL_T);

      // B5: steering outOfFuel in filter NEVER flips `not bad(?x)` to BEL_T!
      const oomDb = new DatalogEngine();
      oomDb.assertFact("item", [vRat(rat(BigInt(base)))]);
      oomDb.addRule({
        id: "bad_r",
        head: { rel: "bad", args: [{ tag: "var", name: "x" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "item", args: [{ tag: "var", name: "x" }] },
          },
          { tag: "filter", freeVars: ["x"], evalFn: () => outOfFuel() },
        ],
      });
      oomDb.addRule({
        id: "app_r",
        head: { rel: "approved", args: [{ tag: "var", name: "x" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "item", args: [{ tag: "var", name: "x" }] },
          },
          {
            tag: "neg",
            goal: { rel: "bad", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      const oomSnap = oomDb.evaluateWFS();
      expect(oomSnap.steering?.tag).toBe("outOfFuel");
      expect(
        oomDb.truthOf("approved", [vRat(rat(BigInt(base)))], oomSnap)
      ).toEqual(BEL_U);
      expect(
        oomDb.emitWfsCert("approved", [vRat(rat(BigInt(base)))], oomSnap)
      ).toBeUndefined();

      // B8.1: EGD negation awareness with non-rigid Skolem witness (u = "b", bad("b") blocks `not bad(u)` -> BEL_F, consistent!)
      const egdNeg = new DatalogEngine();
      egdNeg.assertFact("seed", [vStr("k")]);
      egdNeg.assertFact("bad", [vStr("b")]);
      egdNeg.addRule({
        id: "tgd_u",
        existsVars: ["u"],
        head: { rel: "p", args: [{ tag: "var", name: "u" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "var", name: "k" }] },
          },
        ],
      });
      egdNeg.addRule({
        id: "egd_bind",
        egdEq: [
          { tag: "var", name: "u" },
          { tag: "val", value: vStr("b") },
        ],
        body: [
          { tag: "pos", goal: { rel: "p", args: [{ tag: "var", name: "u" }] } },
        ],
      });
      egdNeg.addRule({
        id: "good",
        head: { rel: "good", args: [{ tag: "var", name: "x" }] },
        body: [
          { tag: "pos", goal: { rel: "p", args: [{ tag: "var", name: "x" }] } },
          {
            tag: "neg",
            goal: { rel: "bad", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      const egdNegSnap = egdNeg.evaluateWFS();
      expect(egdNegSnap.inconsistent).toBe(false);
      expect(
        egdNeg.query(
          { rel: "good", args: [{ tag: "var", name: "x" }] },
          egdNegSnap
        )
      ).toEqual([]);

      // B8.2: EGD rigid-constant conflict `1 = 2` -> BEL_C (not BEL_T) & no WfsCert
      const egdBoom = new DatalogEngine();
      egdBoom.assertFact("p", [vRat(rat(1n))]);
      egdBoom.assertFact("q", [vRat(rat(2n))]);
      egdBoom.addRule({
        id: "boom",
        egdEq: [
          { tag: "val", value: vRat(rat(1n)) },
          { tag: "val", value: vRat(rat(2n)) },
        ],
        body: [
          {
            tag: "pos",
            goal: { rel: "p", args: [{ tag: "val", value: vRat(rat(1n)) }] },
          },
        ],
      });
      egdBoom.addRule({
        id: "absurd",
        head: { rel: "absurd", args: [{ tag: "var", name: "x" }] },
        body: [
          { tag: "pos", goal: { rel: "p", args: [{ tag: "var", name: "x" }] } },
          { tag: "pos", goal: { rel: "q", args: [{ tag: "var", name: "x" }] } },
        ],
      });
      expect(egdBoom.truthOf("absurd", [vRat(rat(1n))])).toEqual(BEL_C);
      expect(egdBoom.emitWfsCert("absurd", [vRat(rat(1n))])).toBeUndefined();

      // B8.3: hi_0 EGD premise tracking -> `safe :- not leak` certifies cleanly!
      const egdCertDb = new DatalogEngine();
      egdCertDb.assertFact("base", []);
      egdCertDb.assertFact("r", [vStr("a")]);
      egdCertDb.assertFact("s", [vStr("b")]);
      egdCertDb.addRule({
        id: "rp",
        head: { rel: "p", args: [] },
        body: [{ tag: "neg", goal: { rel: "base", args: [] } }],
      });
      egdCertDb.addRule({
        id: "regd",
        egdEq: [
          { tag: "val", value: vStr("a") },
          { tag: "val", value: vStr("b") },
        ],
        body: [{ tag: "pos", goal: { rel: "p", args: [] } }],
      });
      egdCertDb.addRule({
        id: "rleak",
        head: { rel: "leak", args: [] },
        body: [
          { tag: "pos", goal: { rel: "r", args: [{ tag: "var", name: "x" }] } },
          { tag: "pos", goal: { rel: "s", args: [{ tag: "var", name: "x" }] } },
        ],
      });
      egdCertDb.addRule({
        id: "rsafe",
        head: { rel: "safe", args: [] },
        body: [{ tag: "neg", goal: { rel: "leak", args: [] } }],
      });
      const safeCert = egdCertDb.emitWfsCert("safe", []);
      expect(safeCert).toBeDefined();
      if (safeCert !== undefined) {
        expect(
          checkWfsCert(
            {
              baseFacts: safeCert.baseFacts,
              groundRules: safeCert.groundRules,
              universe: safeCert.universe,
            },
            safeCert,
            "safe()"
          )
        ).toBe(true);
      }

      // B8.4: non-rigid Skolem nulls vUnknown(1) vs vUnknown(2) CANNOT trigger rigid conflict!
      expect(
        checkCongConflictCert(
          [[ftConst(vUnknown(1)), ftConst(vUnknown(2))]],
          { tag: "ax", idx: 0 },
          vUnknown(1),
          vUnknown(2)
        )
      ).toBe(false);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "B6, B7, B9, B10 & W1-W5: ghost states, BigInt SAT vars, nested holes, scientific rationals, fuel NaN, cert isolation & staleness",
    { n: intRange(1, 9) },
    ({ n }) => {
      // B6: ghost transition rejected by checkFinRefinement and checkFairLiveness
      const concGhost: FinSys = {
        states: ["c0"],
        init: new Set(["c0"]),
        step: new Map([
          ["c0", new Set(["ghost"])],
          ["ghost", new Set(["bad"])],
        ]),
      };
      const absSys: FinSys = {
        states: ["a0", "a1"],
        init: new Set(["a0"]),
        step: new Map([
          ["a0", new Set(["a0"])],
          ["a1", new Set(["a1"])],
        ]),
      };
      expect(
        checkFinRefinement(
          concGhost,
          absSys,
          new Map([
            ["c0", "a0"],
            ["ghost", "a0"],
            ["bad", "a1"],
          ])
        )
      ).toBe(false);
      const liveGhost = checkFairLiveness(
        {
          states: ["only_a"],
          init: new Set(["ghost_init"]),
          step: new Map([
            ["ghost_init", new Set(["ghost_goal"])],
            ["ghost_goal", new Set(["ghost_goal"])],
          ]),
        },
        new Set(["ghost_goal"]),
        []
      );
      expect(liveGhost.status).toBe("counterexample");
      if (liveGhost.status === "counterexample") {
        expect(liveGhost.kind).toBe("out-of-domain");
      }

      // W5: fair-lasso cycle edges are genuine transitions in sys.step
      const ring3: FinSys = {
        states: ["a", "b", "c"],
        init: new Set(["a"]),
        step: new Map([
          ["a", new Set(["b"])],
          ["b", new Set(["c"])],
          ["c", new Set(["a"])],
        ]),
      };
      const lasso = checkFairLiveness(ring3, new Set(["never"]), []);
      expect(lasso.status).toBe("counterexample");
      if (lasso.status === "counterexample") {
        expect(lasso.cycle.length).toBeGreaterThanOrEqual(2);
        expect(lasso.cycle[0]).toBe(lasso.cycle.at(-1));
        for (let i = 0; i + 1 < lasso.cycle.length; i++) {
          expect(
            ring3.step
              .get(lasso.cycle[i] as string)
              ?.has(lasso.cycle[i + 1] as string)
          ).toBe(true);
        }
      }

      // B7: BigInt SAT variables > 2^53 stay distinct (SAT!) & nested hole refused!
      const bigSat = evaluate([
        "prove",
        {
          kind: ["quote", "sat"],
          cnf: [
            "list",
            ["list", ["rat", "9007199254740992"]],
            ["list", ["rat", "-9007199254740993"]],
          ],
        },
      ]);
      expect(bigSat.tag).toBe("ok");
      if (bigSat.tag === "ok" && bigSat.value.tag === "obj") {
        expect(objGet(bigSat.value, "status")).toEqual(vStr("sat"));
      }
      const nestedHole = evaluate([
        "begin",
        ["fact", "p", ["hole", "secret"]],
        [
          "prove",
          {
            kind: ["quote", "wfs"],
            rel: ["quote", "p"],
            args: ["list", ["hole", "secret"]],
          },
        ],
      ]);
      expect(nestedHole.tag).toBe("ok");
      if (nestedHole.tag === "ok" && nestedHole.value.tag === "obj") {
        expect(objGet(nestedHole.value, "status")).toEqual(vStr("unproved"));
        expect(objGet(nestedHole.value, "truth")).toEqual(vBel(BEL_U));
      }

      // B9: scientific notation rationals, raise BigInt, missing args, bad $rat, createFuel(NaN)
      expect(ratFromNumber(1e-7)).toEqual(rat(1n, 10_000_000n));
      expect(evaluate(["quote", 1e-7]).tag).toBe("ok");
      expect(evaluate(["raise", n]).tag).toBe("err");
      expect(evaluate(["set", { a: 1 }, ["quote", "b"]]).tag).toBe("err");
      expect(evaluate(["fits?", n]).tag).toBe("err");
      expect(evaluate(["bitemp/append", ["quote", "k"]]).tag).toBe("err");
      expect(evaluate(["quote", { $rat: "1/0" }]).tag).toBe("err");
      expect(tickFuel(createFuel(Number.NaN)).tag).toBe("outOfFuel");
      expect(tickFuel(createFuel(Number.POSITIVE_INFINITY)).tag).toBe(
        "outOfFuel"
      );

      // B10 & W1: assuming cert handle cannot collide with outer cert; retract invalidates WFS verify
      const k = createKernel();
      k.eval(["fact", "real", n]);
      const pOuter = k.eval([
        "prove",
        { kind: ["quote", "wfs"], rel: ["quote", "real"], args: ["list", n] },
      ]);
      const pInner = k.eval([
        "assuming",
        [["fake", n]],
        [
          "prove",
          { kind: ["quote", "wfs"], rel: ["quote", "fake"], args: ["list", n] },
        ],
      ]);
      expect(pOuter.tag).toBe("ok");
      expect(pInner.tag).toBe("ok");
      if (
        pOuter.tag === "ok" &&
        pOuter.value.tag === "obj" &&
        pInner.tag === "ok" &&
        pInner.value.tag === "obj"
      ) {
        const outerCid = objGet(pOuter.value, "certId");
        const innerCid = objGet(pInner.value, "certId");
        expect(innerCid).not.toEqual(outerCid);
        if (innerCid?.tag === "str") {
          const verInner = k.eval(["verify", ["quote", innerCid.value]]);
          expect(verInner.tag).toBe("ok");
          if (verInner.tag === "ok" && verInner.value.tag === "obj") {
            expect(objGet(verInner.value, "ok")).toEqual(V_FALSE);
          }
        }
        // Retracting fact invalidates outer WFS verify (stale!)
        if (outerCid?.tag === "str") {
          k.eval(["retract", "real", n]);
          const verStale = k.eval(["verify", ["quote", outerCid.value]]);
          expect(verStale.tag).toBe("ok");
          if (verStale.tag === "ok" && verStale.value.tag === "obj") {
            expect(objGet(verStale.value, "ok")).toEqual(V_FALSE);
            expect(objGet(verStale.value, "stale")).toEqual(V_TRUE);
          }
        }
      }

      // W2: aliasing recursive closure preserves self-recursion
      const aliasRec = evaluate([
        "let",
        [
          [
            "f",
            [
              "fn",
              ["x"],
              ["if", ["<=", "x", 0], 0, ["+", "x", ["f", ["-", "x", 1]]]],
            ],
          ],
          ["g", "f"],
        ],
        ["g", n],
      ]);
      expect(aliasRec.tag).toBe("ok");
      if (aliasRec.tag === "ok") {
        expect(
          valEq(aliasRec.value as never, vRat(rat(BigInt((n * (n + 1)) / 2))))
        ).toBe(true);
      }

      // W4: canonVal reduces unnormalized rationals, prollyRoot is first-write-wins, Bel JSON round-trips
      const rawUnnorm = { tag: "rat" as const, value: { num: 2n, den: 4n } };
      expect(prollyRoot([["k", rawUnnorm]])).toBe(
        prollyRoot([["k", vRat(rat(1n, 2n))]])
      );
      expect(canonVal(rawUnnorm)).toEqual(vRat(rat(1n, 2n)));
      expect(
        prollyRoot([
          ["k", vRat(rat(1n))],
          ["k", vRat(rat(2n))],
        ])
      ).toBe(prollyRoot([["k", vRat(rat(1n))]]));
      expect(valFromJson(valToJson(vBel(BEL_U)))).toEqual(vBel(BEL_U));
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "Round-2 regressions R2-B1, R2-B2, R2-B3 & W1-W4: BigInt SOS exponents, thunk certs, negated EGD + WfsCert, homoiconic eval, self-loop fair lasso, strict arity",
    { n: intRange(1, 5) },
    ({ n }) => {
      // R2-B1: IEEE-754 float exponent rounding bypass & 10^20 exponent drop both REJECTED!
      const badTarget = new Map([
        ["x:9007199254740992", rat(-1n)],
        ["x:9007199254740994", rat(1n)],
      ]);
      const badPoly = new Map([
        ["x:4503599627370496", rat(1n)],
        ["x:4503599627370497", rat(-1n)],
      ]);
      expect(checkSosCert(badTarget, [{ coeff: rat(1n), poly: badPoly }])).toBe(
        false
      );
      expect(
        checkSosCert(new Map([["", rat(1n)]]), [
          {
            coeff: rat(1n),
            poly: new Map([["x:99999999999999999999", rat(1n)]]),
          },
        ])
      ).toBe(false);

      // R2-B2: prove inside delay preserves cert handle & never collides with outer cert; verify inside delay sees outer certs!
      const k = createKernel();
      k.eval(["fact", "seed", n]);
      const pOuter = k.eval([
        "prove",
        { kind: ["quote", "wfs"], rel: ["quote", "seed"], args: ["list", n] },
      ]);
      const pDelay = k.eval([
        "force",
        [
          "delay",
          ["prove", { kind: ["quote", "sat"], cnf: ["quote", [[1], [-1]]] }],
        ],
      ]);
      expect(pOuter.tag).toBe("ok");
      expect(pDelay.tag).toBe("ok");
      if (
        pOuter.tag === "ok" &&
        pOuter.value.tag === "obj" &&
        pDelay.tag === "ok" &&
        pDelay.value.tag === "obj"
      ) {
        const cid1 = objGet(pOuter.value, "certId");
        const cid2 = objGet(pDelay.value, "certId");
        expect(cid1?.tag).toBe("str");
        expect(cid2?.tag).toBe("str");
        expect(cid1).not.toEqual(cid2);
        if (cid1?.tag === "str" && cid2?.tag === "str") {
          const v2 = k.eval(["verify", ["quote", cid2.value]]);
          expect(v2.tag).toBe("ok");
          if (v2.tag === "ok" && v2.value.tag === "obj") {
            expect(objGet(v2.value, "ok")).toEqual(V_TRUE);
          }
          const v1InDelay = k.eval([
            "force",
            ["delay", ["verify", ["quote", cid1.value]]],
          ]);
          expect(v1InDelay.tag).toBe("ok");
          if (v1InDelay.tag === "ok" && v1InDelay.value.tag === "obj") {
            expect(objGet(v1InDelay.value, "ok")).toEqual(V_TRUE);
          }
        }
      }

      // R2-B3A: negated EGD declared AFTER negated head rule still blocks `good(u1)`!
      const u1 = vUnknown(1);
      const u2 = vUnknown(2);
      const db3a = new DatalogEngine();
      db3a.assertFact("p", [u1]);
      db3a.assertFact("bad", [u2]);
      db3a.addRule({
        id: "good_first",
        head: { rel: "good", args: [{ tag: "var", name: "x" }] },
        body: [
          { tag: "pos", goal: { rel: "p", args: [{ tag: "var", name: "x" }] } },
          {
            tag: "neg",
            goal: { rel: "bad", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      db3a.addRule({
        id: "neg_egd_second",
        egdEq: [
          { tag: "val", value: u1 },
          { tag: "val", value: u2 },
        ],
        body: [{ tag: "neg", goal: { rel: "c", args: [] } }],
      });
      const snap3a = db3a.evaluateWFS();
      expect(snap3a.inconsistent).toBe(false);
      expect(db3a.truthOf("good", [u1], snap3a)).toEqual(BEL_F);

      // R2-B3B: congruence-closed grounding lets `check_ok() :- not good(u1)` emit valid `WfsCert`!
      const db3b = new DatalogEngine();
      db3b.assertFact("same", [u1, u2]);
      db3b.assertFact("p", [u1]);
      db3b.assertFact("bad", [u2]);
      db3b.addRule({
        id: "egd",
        egdEq: [
          { tag: "var", name: "x" },
          { tag: "var", name: "y" },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "same",
              args: [
                { tag: "var", name: "x" },
                { tag: "var", name: "y" },
              ],
            },
          },
        ],
      });
      db3b.addRule({
        id: "good",
        head: { rel: "good", args: [{ tag: "var", name: "x" }] },
        body: [
          { tag: "pos", goal: { rel: "p", args: [{ tag: "var", name: "x" }] } },
          {
            tag: "neg",
            goal: { rel: "bad", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      db3b.addRule({
        id: "check_ok",
        head: { rel: "check_ok", args: [] },
        body: [
          {
            tag: "neg",
            goal: { rel: "good", args: [{ tag: "val", value: u1 }] },
          },
        ],
      });
      const snap3b = db3b.evaluateWFS();
      expect(snap3b.inconsistent).toBe(false);
      expect(db3b.truthOf("check_ok", [], snap3b)).toEqual(BEL_T);
      const cert3b = db3b.emitWfsCert("check_ok", [], snap3b);
      expect(cert3b).toBeDefined();
      if (cert3b !== undefined) {
        expect(
          checkWfsCert(
            {
              baseFacts: cert3b.baseFacts,
              groundRules: cert3b.groundRules,
              universe: cert3b.universe,
            },
            cert3b,
            "check_ok()"
          )
        ).toBe(true);
      }

      // Round-2 W1: homoiconic eval with non-integer rationals & Bels
      const evalRat = evaluate([
        "eval",
        ["list", ["quote", "+"], ["/", 1, 2], n],
      ]);
      expect(evalRat).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(2 * n + 1), 2n)),
      });
      expect(
        evaluate(["eval", ["list", ["quote", "bel/not"], "bel/T"]])
      ).toEqual({ tag: "ok", value: vBel(BEL_F) });

      // Round-2 W2: unlisted observation probe without prediction rejected
      expect(
        evaluate([
          "disambiguate",
          {
            hypotheses: {
              h1: { p1: ["quote", "a"] },
              h2: { p1: ["quote", "b"] },
            },
            probes: ["quote", ["p1"]],
            observations: [
              "list",
              { probe: ["quote", "unlisted"], outcome: ["quote", ""] },
            ],
          },
        ]).tag
      ).toBe("err");

      // Round-2 W3: fair-lasso cycle explicitly traverses self-loop internal fair edge `b -> b`
      const loopSys: FinSys = {
        states: ["a", "b"],
        init: new Set(["a"]),
        step: new Map([
          ["a", new Set(["b"])],
          ["b", new Set(["a", "b"])],
        ]),
      };
      const fairLoop = checkFairLiveness(loopSys, new Set(["never"]), [
        { name: "self_b", kind: "WF", act: new Map([["b", new Set(["b"])]]) },
      ]);
      expect(fairLoop.status).toBe("counterexample");
      if (fairLoop.status === "counterexample") {
        let sawSelf = false;
        for (let i = 0; i + 1 < fairLoop.cycle.length; i++) {
          if (fairLoop.cycle[i] === "b" && fairLoop.cycle[i + 1] === "b") {
            sawSelf = true;
          }
        }
        expect(sawSelf).toBe(true);
      }

      // Round-2 W4: strict arity rejects extra args on fixed-arity primitives
      expect(evaluate(["/", 4, 2, 1]).tag).toBe("err");
      expect(evaluate(["not", true, false]).tag).toBe("err");

      // Round-3 R3-B1: paradoxical EGD negative cycle `p :- not bad(u1), p => u1=u2, not_p :- not p` -> ALL BEL_U (both with & without `node(u1)`)!
      for (const withNode of [false, true]) {
        const dbParadox = new DatalogEngine();
        dbParadox.assertFact("bad", [u2]);
        if (withNode) {
          dbParadox.assertFact("node", [u1]);
        }
        dbParadox.addRule({
          id: "r_p",
          head: { rel: "p", args: [] },
          body: [
            {
              tag: "neg",
              goal: { rel: "bad", args: [{ tag: "val", value: u1 }] },
            },
          ],
        });
        dbParadox.addRule({
          id: "r_egd",
          egdEq: [
            { tag: "val", value: u1 },
            { tag: "val", value: u2 },
          ],
          body: [{ tag: "pos", goal: { rel: "p", args: [] } }],
        });
        dbParadox.addRule({
          id: "r_not_p",
          head: { rel: "not_p", args: [] },
          body: [{ tag: "neg", goal: { rel: "p", args: [] } }],
        });
        const sp = dbParadox.evaluateWFS();
        expect(sp.converged).toBe(true);
        expect(sp.inconsistent).toBe(false);
        expect(dbParadox.truthOf("p", [], sp)).toEqual(BEL_U);
        expect(dbParadox.truthOf("bad", [u1], sp)).toEqual(BEL_U);
        expect(dbParadox.truthOf("not_p", [], sp)).toEqual(BEL_U);
        expect(dbParadox.emitWfsCert("not_p", [], sp)).toBeUndefined();
      }
    },
    { arbitrary: { runs: 15 } }
  );
});
