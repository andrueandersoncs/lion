import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { verifyWfsWorld } from "../datalog-verify.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  canonicalSortedJson,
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
  decodeWire,
  defaultEnv,
  encodeWire,
  evalComp,
  evaluate,
  type FinSys,
  fits,
  ftApp,
  ftConst,
  isRigidConstant,
  KernelState,
  loadDatabase,
  makeEqAtom,
  makeHostFn,
  makeIntLinAtom,
  objGet,
  ok,
  outOfFuel,
  PURE_RULE_INTERFACE,
  parseWire,
  prollyRoot,
  RULE_SAFE_INTERFACE,
  rat,
  ratFromNumber,
  saveDatabase,
  schemaIncludes,
  schemaToJson,
  sharedVarTerm,
  solveSmt,
  solveSOS,
  stringifyWire,
  tickFuel,
  V_FALSE,
  V_TRUE,
  vAdt,
  vArr,
  valEq,
  valFromJson,
  valToJson,
  vBel,
  vHole,
  vObj,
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

  it.prop(
    "Migration Audit B1–B5 & W1/W4/W5: multi-goal query guards, nested-hole fits, __proto__ safety, fail-closed makeHostFn, iterative HOFs, wildcards, when/bind snapshots, nested non-rigid",
    { n: intRange(1, 20) },
    ({ n }) => {
      // B1a: Multi-goal query on inconsistent BEL_C DB returns []
      const kInc = createKernel();
      const incOut = kInc.eval([
        "begin",
        ["fact", "p", 1],
        ["fact", "q", 2],
        ["rule", "boom", ["=", 1, 2], ["p", 1]],
        ["query", ["p", "?x"], ["when", true]],
      ]);
      expect(kInc.state.db.evaluateWFS().inconsistent).toBe(true);
      expect(incOut).toEqual({ tag: "ok", value: vArr([]) });

      // B2: Nested hole inside obj/arr/adt fits no schema -> schemaIncludes stays sound
      const objWithHole = vObj([["a", vHole("_")]]);
      const openObjSchema = { tag: "obj" as const, fields: [] };
      const optAnySchema = {
        tag: "obj" as const,
        fields: [],
        optionalFields: [["a", { tag: "any" as const }] as const],
      };
      expect(schemaIncludes(openObjSchema, optAnySchema)).toBe(true);
      expect(fits(objWithHole, openObjSchema)).toBe(false);
      expect(fits(objWithHole, optAnySchema)).toBe(false);
      expect(fits(objWithHole, { tag: "any" })).toBe(false);
      expect(fits(objWithHole, { tag: "not", inner: { tag: "int" } })).toBe(
        false
      );
      expect(fits(vArr([vHole("x")]), { tag: "any" })).toBe(false);
      expect(fits(vAdt("Box", [vHole("x")]), { tag: "any" })).toBe(false);

      // B3: "__proto__" key survives encodeWire/decodeWire/stringifyWire/parseWire/valToJson/schemaToJson without prototype pollution
      const protoVal = vObj([
        ["__proto__", vObj([["admin", V_TRUE]])],
        ["n", vRat(rat(BigInt(n)))],
      ]);
      const wireObj = encodeWire(protoVal) as Record<string, unknown>;
      expect(Object.hasOwn(wireObj, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(wireObj)).toBe(Object.prototype);
      expect(({} as Record<string, unknown>).admin).toBeUndefined();
      expect(valEq(decodeWire(wireObj), protoVal)).toBe(true);
      expect(valEq(parseWire(stringifyWire(protoVal)), protoVal)).toBe(true);
      expect(valEq(valFromJson(valToJson(protoVal)), protoVal)).toBe(true);
      expect(canonicalSortedJson(wireObj)).toContain('"__proto__"');
      const protoSchemaJson = schemaToJson({
        tag: "obj",
        fields: [["__proto__", { tag: "bool" }]],
      }) as readonly unknown[];
      expect(
        Object.hasOwn(
          protoSchemaJson[1] as Record<string, unknown>,
          "__proto__"
        )
      ).toBe(true);

      // B4: makeHostFn fails closed inside Datalog rules, catches thrown JS errors, and isolates "pure" host fns
      let spyCalls = 0;
      const kHost = createKernel({
        bindings: {
          spy: makeHostFn("spy", () => {
            spyCalls += 1;
            return ok(V_TRUE);
          }),
          boom: makeHostFn("boom", () => {
            throw new Error("host-kaboom");
          }),
          pureCheck: makeHostFn(
            "pureCheck",
            (args, st) => {
              // Pure host fn receives an isolated KernelState without live host DB facts.
              const hasSecret = st.db.truthOf("secret", [vRat(rat(BigInt(n)))]);
              const x = args[0];
              return ok(
                x?.tag === "rat" && !hasSecret.lo && x.value.num === BigInt(n)
                  ? V_TRUE
                  : V_FALSE
              );
            },
            "pure"
          ),
        },
      });
      const spyRuleRes = kHost.eval([
        "begin",
        ["fact", "secret", n],
        ["rule", "r_spy", ["hit", "?x"], ["secret", "?x"], ["when", ["spy"]]],
        ["query", ["hit", "?x"]],
      ]);
      expect(spyRuleRes).toEqual({ tag: "blocked", capability: "state" });
      expect(spyCalls).toBe(0);
      expect(kHost.eval(["boom"])).toEqual({
        tag: "err",
        error: "host-kaboom",
      });

      const kPure = createKernel({
        bindings: {
          pureCheck: makeHostFn(
            "pureCheck",
            (args, st) => {
              const hasSecret = st.db.truthOf("secret", [vRat(rat(BigInt(n)))]);
              const x = args[0];
              return ok(
                x?.tag === "rat" && !hasSecret.lo && x.value.num === BigInt(n)
                  ? V_TRUE
                  : V_FALSE
              );
            },
            "pure"
          ),
        },
      });
      const pureRuleRes = kPure.eval([
        "begin",
        ["fact", "secret", n],
        [
          "rule",
          "r_pure",
          ["ok_pure", "?x"],
          ["secret", "?x"],
          ["when", ["pureCheck", "?x"]],
        ],
        ["query", ["ok_pure", "?x"]],
      ]);
      expect(pureRuleRes).toEqual({
        tag: "ok",
        value: vArr([vObj([["?x", vRat(rat(BigInt(n)))]])]),
      });

      // W1: "?_" rejected inside "not"; user variable "?__w0" never collides with "?_"
      const kW1 = createKernel();
      expect(
        kW1.eval([
          "begin",
          ["fact", "pair", n, 99],
          [
            "rule",
            "bad_not_wc",
            ["x", "?a"],
            ["pair", "?a", "?_"],
            ["not", ["pair", "?a", "?_"]],
          ],
        ]).tag
      ).toBe("err");
      const w1Query = kW1.eval([
        "begin",
        ["fact", "pair", n, 99],
        ["query", ["pair", "?__w0", "?_"]],
      ]);
      expect(w1Query).toEqual({
        tag: "ok",
        value: vArr([vObj([["?__w0", vRat(rat(BigInt(n)))]])]),
      });

      // W4: saveDatabase -> loadDatabase preserves `when` and `bind` rules
      const kSnap = createKernel();
      const snapSetup = kSnap.eval([
        "begin",
        ["rel", "num", ["quote", ["int"]]],
        ["fact", "num", n],
        ["fact", "num", n + 10],
        [
          "rule",
          "big_doubled",
          ["big2", "?x", "?d"],
          ["num", "?x"],
          ["when", [">", "?x", n]],
          ["bind", "?d", ["*", "?x", 2]],
        ],
      ]);
      expect(snapSetup.tag).toBe("ok");
      const savedProg = saveDatabase(kSnap.state.db);
      const reloaded = loadDatabase(savedProg);
      expect(reloaded.tag).toBe("ok");
      if (reloaded.tag === "ok") {
        const rows = reloaded.value.query({
          rel: "big2",
          args: [
            { tag: "var", name: "?x" },
            { tag: "var", name: "?d" },
          ],
        });
        expect(rows).toHaveLength(1);
        expect(rows[0]?.get("?d")).toEqual(vRat(rat(BigInt((n + 10) * 2))));
      }

      // W5: Nested unknown/hole inside compound values are NOT rigid constants
      expect(isRigidConstant(vArr([vUnknown(1)]))).toBe(false);
      expect(isRigidConstant(vObj([["k", vUnknown(1)]]))).toBe(false);
      expect(isRigidConstant(vAdt("Box", [vHole("h")]))).toBe(false);
      expect(isRigidConstant(vArr([vRat(rat(BigInt(n)))]))).toBe(true);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "Migration Audit B1b & B5: unconverged multi-goal/not query returns [] and iterative map/filter/fold handle 10,000 elements",
    { offset: intRange(1, 5) },
    ({ offset }) => {
      // B1b: Genuine non-convergence (270-hop alternating negation > 128 alternations) -> query returns []
      const kUnconv = createKernel();
      for (let i = 0; i < 270; i += 1) {
        kUnconv.state.db.assertFact("link", [
          vRat(rat(BigInt(i))),
          vRat(rat(BigInt(i + 1))),
        ]);
      }
      kUnconv.eval([
        "rule",
        "win",
        ["win", "?x"],
        ["link", "?x", "?y"],
        ["not", ["win", "?y"]],
      ]);
      expect(kUnconv.state.db.evaluateWFS().converged).toBe(false);
      expect(kUnconv.eval(["query", ["not", ["absent", offset]]])).toEqual({
        tag: "ok",
        value: vArr([]),
      });

      const size = 10_000;
      const arr = Array.from({ length: size }, (_, i) => i + offset);
      const k = createKernel({ fuelBudget: 500_000 });
      const mapped = k.eval([
        "len",
        ["map", ["fn", ["x"], ["+", "x", 1]], ["quote", arr]],
      ]);
      expect(mapped).toEqual({ tag: "ok", value: vRat(rat(BigInt(size))) });

      const filtered = k.eval([
        "len",
        ["filter", ["fn", ["x"], [">", "x", offset + 5000]], ["quote", arr]],
      ]);
      expect(filtered).toEqual({
        tag: "ok",
        value: vRat(rat(BigInt(size - 5001))),
      });

      const folded = k.eval([
        "fold",
        ["fn", ["acc", "x"], ["+", "acc", "x"]],
        0,
        ["quote", arr],
      ]);
      const expectedSum = (BigInt(size) * BigInt(2 * offset + size - 1)) / 2n;
      expect(folded).toEqual({ tag: "ok", value: vRat(rat(expectedSum)) });

      // Re-audit B1: trampolined handle/perform over 3,000+ steps (tail, non-tail, catch-around-k, linearity)
      const effSize = 3000;
      const effArr = Array.from({ length: effSize }, (_, i) => i + offset);
      const kEff = createKernel({ fuelBudget: 2_000_000 });
      expect(
        kEff.eval([
          "handle",
          [
            "len",
            ["map", ["fn", ["x"], ["perform", "inc", "x"]], ["quote", effArr]],
          ],
          [["inc", "a", "k", ["k", ["+", "a", 1]]]],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(BigInt(effSize))) });
      expect(
        kEff.eval([
          "handle",
          [
            "begin",
            ...Array.from({ length: effSize }, () => ["perform", "cnt", 1]),
            0,
          ],
          [["cnt", "a", "k", ["+", "a", ["k", 0]]]],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(BigInt(effSize))) });
      expect(
        kEff.eval([
          "handle",
          ["begin", ["perform", "op", offset], ["raise", ["quote", "boom"]]],
          [["op", "a", "k", ["catch", ["k", "a"], "e", "e"]]],
        ])
      ).toEqual({ tag: "ok", value: vStr("boom") });
      expect(
        kEff.eval([
          "handle",
          ["perform", "op", offset],
          [["op", "a", "k", ["+", ["k", "a"], ["k", "a"]]]],
        ]).tag
      ).toBe("err");

      // Re-audit B5 & W8: lossless schemaToJson ($rat literal objects), let-captured when/bind snapshots, match decodeWire
      const kSave = createKernel();
      kSave.state.db.declareRelation("weird", [
        { tag: "lit", value: vObj([["$rat", vStr("not-a-rat")]]) },
      ]);
      kSave.state.db.declareRelation("weird2", [
        { tag: "lit", value: vObj([["$rat", vStr("1/2")]]) },
      ]);
      kSave.eval([
        "let",
        [
          ["thresh", offset + 10],
          ["mul", ["fn", ["v"], ["*", "v", 2]]],
        ],
        [
          "begin",
          ["fact", "num", offset + 15],
          [
            "rule",
            "big_cap",
            ["big_cap", "?x", "?d"],
            ["num", "?x"],
            ["when", [">", "?x", "thresh"]],
            ["bind", "?d", ["mul", "?x"]],
          ],
        ],
      ]);
      const reloaded = loadDatabase(saveDatabase(kSave.state.db));
      expect(reloaded.tag).toBe("ok");
      if (reloaded.tag === "ok") {
        expect(reloaded.value.schemas.get("weird")).toEqual([
          { tag: "lit", value: vObj([["$rat", vStr("not-a-rat")]]) },
        ]);
        expect(reloaded.value.schemas.get("weird2")).toEqual([
          { tag: "lit", value: vObj([["$rat", vStr("1/2")]]) },
        ]);
        const capRows = reloaded.value.query({
          rel: "big_cap",
          args: [
            { tag: "var", name: "?x" },
            { tag: "var", name: "?d" },
          ],
        });
        expect(capRows).toHaveLength(1);
        expect(capRows[0]?.get("?d")).toEqual(
          vRat(rat(BigInt((offset + 15) * 2)))
        );
      }
      expect(
        evaluate([
          "match",
          ["quote", { $escaped: { $rat: "1/2" } }],
          [["quote", { $escaped: { $rat: "1/2" } }], true],
          ["_", false],
        ])
      ).toEqual({ tag: "ok", value: V_TRUE });

      // Round-2 re-audit B1 & B2: non-tail catch around k, no sentinel hijack, handle-around-k, escaped k linearity
      expect(
        evaluate([
          "handle",
          ["begin", ["perform", "a", offset], ["raise", ["quote", "boom"]]],
          [["a", "x", "k", ["+", 1, ["catch", ["k", "x"], "e", 41]]]],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(42n)) });
      expect(
        evaluate([
          "handle",
          ["+", 10, ["perform", "a", offset]],
          [
            [
              "a",
              "x",
              "k",
              ["handle", ["k", 5], [["__lion_resume__", "_", "_", 999]]],
            ],
          ],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(15n)) });
      expect(
        evaluate([
          "handle",
          ["begin", ["perform", "a", offset], ["perform", "b", 2]],
          [
            [
              "a",
              "x",
              "k",
              [
                "handle",
                ["k", 10],
                [["b", "y", "k2", ["k2", ["+", "y", 100]]]],
              ],
            ],
          ],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(102n)) });
      expect(
        evaluate([
          "let",
          [
            [
              "escaped",
              [
                "handle",
                ["+", offset, ["perform", "get_k", null]],
                [["get_k", "_", "k", "k"]],
              ],
            ],
          ],
          ["escaped", 40],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(BigInt(40 + offset))) });
      expect(
        evaluate([
          "let",
          [
            [
              "escaped",
              [
                "handle",
                ["+", offset, ["perform", "get_k", null]],
                [["get_k", "_", "k", "k"]],
              ],
            ],
          ],
          ["begin", ["escaped", 40], ["escaped", 40]],
        ]).tag
      ).toBe("err");

      // Round-2 re-audit B3 & B4: obj schema with $rat/$hole keys + shadowed recursive let / adt / perform snapshot round-trip
      const kObjSave = createKernel();
      expect(
        kObjSave.eval([
          "begin",
          [
            "rel",
            "r_obj_rat",
            ["quote", [["obj", { $escaped: { $rat: "str" } }]]],
          ],
          ["fact", "r_obj_rat", ["quote", { $escaped: { $rat: "hello" } }]],
          [
            "rel",
            "r_obj_hole",
            ["quote", [["obj", { $escaped: { $hole: "str" } }]]],
          ],
          ["fact", "r_obj_hole", ["quote", { $escaped: { $hole: "ok" } }]],
          [
            "let",
            [
              ["f", 999],
              ["Box", 999],
              ["ping", 888],
            ],
            [
              "begin",
              ["fact", "n_in", 4],
              [
                "rule",
                "r_fac",
                ["fac", "?x", "?y"],
                ["n_in", "?x"],
                [
                  "bind",
                  "?y",
                  [
                    "let",
                    [
                      [
                        "f",
                        [
                          "fn",
                          ["n"],
                          [
                            "if",
                            ["<=", "n", 1],
                            1,
                            ["*", "n", ["f", ["-", "n", 1]]],
                          ],
                        ],
                      ],
                    ],
                    ["f", "?x"],
                  ],
                ],
              ],
              [
                "rule",
                "r_adt",
                ["boxed", "?x", "?y", "?z"],
                ["n_in", "?x"],
                ["bind", "?y", ["adt", "Box", "?x"]],
                [
                  "bind",
                  "?z",
                  [
                    "handle",
                    ["perform", "ping", "?x"],
                    [["ping", "v", "k", ["k", ["+", "v", 1]]]],
                  ],
                ],
              ],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const rObj = loadDatabase(saveDatabase(kObjSave.state.db));
      expect(rObj.tag).toBe("ok");
      if (rObj.tag === "ok") {
        const facRows = rObj.value.query({
          rel: "fac",
          args: [
            { tag: "var", name: "?x" },
            { tag: "var", name: "?y" },
          ],
        });
        expect(facRows).toHaveLength(1);
        expect(facRows[0]?.get("?y")).toEqual(vRat(rat(24n)));
        const boxRows = rObj.value.query({
          rel: "boxed",
          args: [
            { tag: "var", name: "?x" },
            { tag: "var", name: "?y" },
            { tag: "var", name: "?z" },
          ],
        });
        expect(boxRows).toHaveLength(1);
        expect(boxRows[0]?.get("?y")).toEqual(vAdt("Box", [vRat(rat(4n))]));
        expect(boxRows[0]?.get("?z")).toEqual(vRat(rat(5n)));
      }

      // Round-3 re-audit B3 & W5: bel/* shadowing, prim alias, shadowed special form in inlineLexicalRefs, and external perform one-shot guard
      const kEdgeSave = createKernel();
      expect(
        kEdgeSave.eval([
          "let",
          [
            ["bel/T", "bel/F"],
            ["add", "+"],
            ["x", 10],
            ["adt", ["fn", ["a", "b"], ["+", "a", "b"]]],
          ],
          [
            "begin",
            ["fact", "b_in", ["quote", { $bel: [true, true] }]],
            ["fact", "b_in", "bel/F"],
            ["fact", "v_in", 5],
            [
              "rule",
              "r_bel",
              ["b_out", "?b"],
              ["b_in", "?b"],
              ["when", ["=", "?b", "bel/T"]],
            ],
            [
              "rule",
              "r_prim",
              ["p_out", "?n"],
              ["v_in", "?n"],
              ["when", ["=", ["add", "?n", 1], 6]],
            ],
            [
              "rule",
              "r_shad",
              ["s_out", "?n"],
              ["v_in", "?n"],
              ["when", ["=", ["adt", "x", "?n"], 15]],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const rEdge = loadDatabase(saveDatabase(kEdgeSave.state.db));
      expect(rEdge.tag).toBe("ok");
      if (rEdge.tag === "ok") {
        const bRows = rEdge.value.query({
          rel: "b_out",
          args: [{ tag: "var", name: "?b" }],
        });
        expect(bRows).toHaveLength(1);
        expect(bRows[0]?.get("?b")).toEqual(vBel(BEL_F));
        expect(
          rEdge.value.query({
            rel: "p_out",
            args: [{ tag: "var", name: "?n" }],
          })
        ).toHaveLength(1);
        expect(
          rEdge.value.query({
            rel: "s_out",
            args: [{ tag: "var", name: "?n" }],
          })
        ).toHaveLength(1);
      }

      const extStep = evalComp(
        ["list", 1, ["perform", "ext", 2], 3],
        defaultEnv(),
        new KernelState()
      );
      expect(extStep.tag).toBe("perform");
      if (extStep.tag === "perform") {
        const firstRes = extStep.k(vRat(rat(20n)));
        expect(firstRes).toEqual({
          tag: "done",
          outcome: {
            tag: "ok",
            value: vArr([vRat(rat(1n)), vRat(rat(20n)), vRat(rat(3n))]),
          },
        });
        const secondRes = extStep.k(vRat(rat(99n)));
        expect(secondRes.tag).toBe("done");
        if (secondRes.tag === "done") {
          expect(secondRes.outcome.tag).toBe("err");
        }
        // First returned array must stay unmutated!
        if (firstRes.tag === "done" && firstRes.outcome.tag === "ok") {
          expect(firstRes.outcome.value).toEqual(
            vArr([vRat(rat(1n)), vRat(rat(20n)), vRat(rat(3n))])
          );
        }
      }

      // Round-4 re-audit B1, B2, W1 & W3: hygienic capture hoisting (no inner shadowing capture),
      // shadowed `fn` in `let`, lazy `delay` thunk capture, and O(1) stack pure tail recursion.
      const kHygiene = createKernel();
      expect(
        kHygiene.eval([
          "let",
          [
            ["add", "+"],
            ["a", 10],
            ["f", ["fn", ["z"], ["+", "z", 1]]],
            ["bf", ["fn", ["z"], "bel/T"]],
            ["t", ["delay", ["+", 1, 2]]],
            ["fn", ["fn", ["u", "v"], ["+", "u", "v"]]],
          ],
          [
            "begin",
            ["fact", "n", 5],
            [
              "rule",
              "r_prim_cap",
              ["o_prim", "?y"],
              ["n", "?x"],
              ["bind", "?y", ["let", [["+", "*"]], ["add", "?x", 2]]],
            ],
            [
              "rule",
              "r_fn_cap",
              ["o_fn", "?y"],
              ["n", "?x"],
              ["bind", "?y", ["let", [["+", "*"]], ["f", "?x"]]],
            ],
            [
              "rule",
              "r_bel_cap",
              ["o_bel", "?y"],
              ["n", "?x"],
              ["bind", "?y", ["let", [["bel/T", "bel/F"]], ["bf", "?x"]]],
            ],
            [
              "rule",
              "r_quote_cap",
              ["o_quote", "?y"],
              ["n", "?x"],
              ["bind", "?y", ["let", [["quote", 999]], ["+", "a", "?x"]]],
            ],
            [
              "rule",
              "r_thunk",
              ["o_thunk", "?y"],
              ["n", "?x"],
              ["bind", "?y", ["+", "?x", ["force", "t"]]],
            ],
            [
              "rule",
              "r_shad_fn",
              ["o_sfn", "?y"],
              ["n", "?x"],
              ["bind", "?y", ["let", [["a", ["fn", "a", "?x"]]], "a"]],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const rHyg = loadDatabase(saveDatabase(kHygiene.state.db));
      expect(rHyg.tag).toBe("ok");
      if (rHyg.tag === "ok") {
        const qOne = (rel: string) =>
          rHyg.value
            .query({ rel, args: [{ tag: "var", name: "?y" }] })[0]
            ?.get("?y");
        expect(qOne("o_prim")).toEqual(vRat(rat(7n)));
        expect(qOne("o_fn")).toEqual(vRat(rat(6n)));
        expect(qOne("o_bel")).toEqual(vBel(BEL_T));
        expect(qOne("o_quote")).toEqual(vRat(rat(15n)));
        expect(qOne("o_thunk")).toEqual(vRat(rat(8n)));
        expect(qOne("o_sfn")).toEqual(vRat(rat(15n)));
      }

      // Live evaluator shadowed `fn` inside `let` must NOT overwrite returned closure's recursive name!
      const kShadFn = createKernel();
      expect(
        kShadFn.eval([
          "let",
          [
            ["g", 100],
            ["mk", ["fn", ["k"], ["fn", ["y"], ["+", "g", "y"]]]],
            ["fn", "mk"],
            ["g", ["fn", 10]],
          ],
          ["g", 5],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(105n)) });

      // Pure 5,000-step tail recursion runs in O(1) JS stack without overflowing.
      const kTail = createKernel({ fuelBudget: 500_000 });
      expect(
        kTail.eval([
          "let",
          [
            [
              "loop",
              [
                "fn",
                ["i", "acc"],
                [
                  "if",
                  ["=", "i", 0],
                  "acc",
                  ["loop", ["-", "i", 1], ["+", "acc", 1]],
                ],
              ],
            ],
          ],
          ["loop", 5000, 0],
        ])
      ).toEqual({ tag: "ok", value: vRat(rat(5000n)) });

      // Round-5 re-audit B1 & W3: let-bound lambda named "fn" (non-recursive + recursive) with outer x collision,
      // and captured closures with ?-prefixed lexical parameters/let-binders surviving saveDatabase -> loadDatabase.
      const kFnName = createKernel();
      expect(
        kFnName.eval([
          "let",
          [
            ["x", 100],
            ["f_qparam", ["fn", ["?z"], ["+", "?z", 1]]],
            ["f_qlet", ["fn", ["v"], ["let", [["?z", ["+", "v", 2]]], "?z"]]],
          ],
          [
            "begin",
            ["fact", "in", 5],
            [
              "rule",
              "r_fn_nonrec",
              ["o_fn_nonrec", "?r"],
              ["in", "?a"],
              [
                "bind",
                "?r",
                ["let", [["fn", ["fn", ["x"], ["+", "x", 1]]]], ["fn", "?a"]],
              ],
            ],
            [
              "rule",
              "r_fn_rec",
              ["o_fn_rec", "?r"],
              ["in", "?a"],
              [
                "bind",
                "?r",
                [
                  "let",
                  [
                    [
                      "fn",
                      [
                        "fn",
                        ["x"],
                        [
                          "if",
                          ["=", "x", 0],
                          1,
                          ["*", "x", ["fn", ["-", "x", 1]]],
                        ],
                      ],
                    ],
                  ],
                  ["fn", "?a"],
                ],
              ],
            ],
            [
              "rule",
              "r_qparam",
              ["o_qparam", "?r"],
              ["in", "?a"],
              ["bind", "?r", ["f_qparam", "?a"]],
            ],
            [
              "rule",
              "r_qlet",
              ["o_qlet", "?r"],
              ["in", "?a"],
              ["bind", "?r", ["f_qlet", "?a"]],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const rFnName = loadDatabase(saveDatabase(kFnName.state.db));
      expect(rFnName.tag).toBe("ok");
      if (rFnName.tag === "ok") {
        const qOne = (rel: string) =>
          rFnName.value
            .query({ rel, args: [{ tag: "var", name: "?r" }] })[0]
            ?.get("?r");
        expect(qOne("o_fn_nonrec")).toEqual(vRat(rat(6n)));
        expect(qOne("o_fn_rec")).toEqual(vRat(rat(120n)));
        expect(qOne("o_qparam")).toEqual(vRat(rat(6n)));
        expect(qOne("o_qlet")).toEqual(vRat(rat(7n)));
      }

      // Round-6 re-audit B1 & W1: closures/thunks closing over outer ?-prefixed lexical vars (including ?x and ?__w0),
      // plus malformed 1-element let pair inside rule when/bind must not throw uncaught TypeError.
      const kQCap = createKernel();
      expect(
        kQCap.eval([
          "let",
          [
            ["?x", 100],
            ["?__w0", 200],
            ["?offset", 10],
            ["f_qx", ["fn", ["v"], ["+", "v", "?x"]]],
            ["f_qw", ["fn", ["v"], ["+", "v", "?__w0"]]],
            ["f_qoff", ["fn", ["v"], ["+", "v", "?offset"]]],
            ["t_qoff", ["delay", ["+", "?offset", 1]]],
          ],
          [
            "begin",
            ["fact", "in", 5],
            ["fact", "edge", 5, 2],
            [
              "rule",
              "r_qx",
              ["o_qx", "?r"],
              ["in", "?x"],
              ["bind", "?r", ["f_qx", "?x"]],
            ],
            [
              "rule",
              "r_qw",
              ["o_qw", "?r"],
              ["edge", "?x", "?_"],
              ["bind", "?r", ["f_qw", "?x"]],
            ],
            [
              "rule",
              "r_qoff",
              ["o_qoff", "?r"],
              ["in", "?x"],
              ["bind", "?r", ["f_qoff", "?x"]],
            ],
            [
              "rule",
              "r_tqoff",
              ["o_tqoff", "?r"],
              ["in", "?x"],
              ["bind", "?r", ["+", "?x", ["force", "t_qoff"]]],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const rQCap = loadDatabase(saveDatabase(kQCap.state.db));
      expect(rQCap.tag).toBe("ok");
      if (rQCap.tag === "ok") {
        const qOne = (rel: string) =>
          rQCap.value
            .query({ rel, args: [{ tag: "var", name: "?r" }] })[0]
            ?.get("?r");
        expect(qOne("o_qx")).toEqual(vRat(rat(105n)));
        expect(qOne("o_qw")).toEqual(vRat(rat(205n)));
        expect(qOne("o_qoff")).toEqual(vRat(rat(15n)));
        expect(qOne("o_tqoff")).toEqual(vRat(rat(16n)));
      }
      const badLetRes = createKernel().eval([
        "rule",
        "r_bad_let",
        ["out", 1],
        ["in", 1],
        ["when", ["let", [["a"]], true]],
      ]);
      expect(badLetRes.tag).toBe("ok");

      // Round-7 re-audit B1 & W1: WFS T_P antitonicity (lo ⊆ hi) under non-monotone EGD + exists (Counterexamples 1A & 1B),
      // and malformed 3-element let pair must NOT be silently truncated across saveDatabase -> loadDatabase.
      const kWfs1A = createKernel();
      expect(
        kWfs1A.eval([
          "begin",
          ["fact", "seed", ["quote", "a"]],
          ["fact", "seed", ["quote", "b"]],
          ["rule", "r_p", ["p"], ["not", ["p"]]],
          ["rule", "r_egd", ["=", ["quote", "a"], ["quote", "b"]], ["p"]],
          ["rule", "r_d1", ["d1", "?x"], ["seed", "?x"]],
          [
            "rule",
            "r_child",
            ["exists", ["?c"], ["child", "?x", "?c"]],
            ["d1", "?x"],
          ],
          [
            "rule",
            "r_boom",
            ["p_and_not_p"],
            ["child", ["quote", "b"], "?c"],
            ["not", ["child", ["quote", "b"], "?c"]],
          ],
        ]).tag
      ).toBe("ok");
      const snap1A = kWfs1A.state.db.evaluateWFS();
      expect(snap1A.converged).toBe(true);
      expect([...snap1A.loKeys].filter((k) => !snap1A.hiKeys.has(k))).toEqual(
        []
      );
      expect(kWfs1A.state.db.truthOf("p_and_not_p", [], snap1A)).toEqual(BEL_U);

      const kWfs1B = createKernel();
      expect(
        kWfs1B.eval([
          "begin",
          ["fact", "seed", ["quote", "a"]],
          ["fact", "seed", ["quote", "b"]],
          ["rule", "r_p", ["p"], ["not", ["p"]], ["not", ["lock"]]],
          [
            "rule",
            "r_u",
            ["exists", ["?u"], ["node", "?x", "?u"]],
            ["seed", "?x"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?u1", "?u2"],
            ["p"],
            ["node", ["quote", "a"], "?u1"],
            ["node", ["quote", "b"], "?u2"],
          ],
          ["rule", "r_d1", ["d1", "?u"], ["node", "?x", "?u"]],
          ["rule", "r_d2", ["d2", "?u"], ["d1", "?u"]],
          [
            "rule",
            "r_child",
            ["exists", ["?c"], ["child", "?u", "?c"]],
            ["d2", "?u"],
          ],
          [
            "rule",
            "r_lock",
            ["lock"],
            ["child", "?u", "?c"],
            ["not", ["child", "?u", "?c"]],
          ],
          ["rule", "r_absurd", ["absurd"], ["lock"], ["not", ["lock"]]],
        ]).tag
      ).toBe("ok");
      const snap1B = kWfs1B.state.db.evaluateWFS();
      expect(snap1B.converged).toBe(true);
      expect([...snap1B.loKeys].filter((k) => !snap1B.hiKeys.has(k))).toEqual(
        []
      );
      // With universal untainted Skolem reuse (`skolem_reuse_sound_of_pos_subset`), `lock` and `absurd`
      // (`lock ∧ ¬lock`) evaluate cleanly to exact `BEL_F` (never `BEL_T`).
      expect(kWfs1B.state.db.truthOf("absurd", [], snap1B)).toEqual(BEL_F);

      const kBad3 = createKernel();
      expect(
        kBad3.eval([
          "begin",
          ["fact", "in", 1],
          [
            "rule",
            "r_bad3",
            ["out", 1],
            ["in", 1],
            ["when", ["let", [["a", 1, "extra"]], true]],
          ],
        ]).tag
      ).toBe("ok");
      expect(
        kBad3.state.db.query({
          rel: "out",
          args: [{ tag: "val", value: vRat(rat(1n)) }],
        })
      ).toEqual([]);
      const rBad3 = loadDatabase(saveDatabase(kBad3.state.db));
      expect(rBad3.tag).toBe("ok");
      if (rBad3.tag === "ok") {
        expect(
          rBad3.value.query({
            rel: "out",
            args: [{ tag: "val", value: vRat(rat(1n)) }],
          })
        ).toEqual([]);
      }

      // Round-8 re-audit B1: materializeCongruenceBridges must stay strictly antitone even when
      // a rigid conflict EGD fires only in hi (undecided or transient stratified round 0).
      const kRigidU = createKernel();
      expect(
        kRigidU.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_u", ["u"], ["not", ["u"]]],
          [
            "rule",
            "r_ex",
            ["exists", ["?w"], ["has", "?x", "?w"]],
            ["seed", "?x"],
          ],
          ["rule", "r_egd_ok", ["=", "?w", ["quote", "ok"]], ["has", 1, "?w"]],
          ["rule", "r_egd_conflict", ["=", 1, 2], ["not", ["u"]]],
          [
            "rule",
            "r_contra",
            ["contra"],
            ["has", 1, ["quote", "ok"]],
            ["not", ["has", 1, ["quote", "ok"]]],
          ],
        ]).tag
      ).toBe("ok");
      const snapRigidU = kRigidU.state.db.evaluateWFS();
      expect(snapRigidU.converged).toBe(true);
      expect(snapRigidU.inconsistent).toBe(false);
      expect(
        [...snapRigidU.loKeys].filter((k) => !snapRigidU.hiKeys.has(k))
      ).toEqual([]);
      expect(kRigidU.state.db.truthOf("contra", [], snapRigidU)).toEqual(BEL_F);
      expect(kRigidU.state.db.query({ rel: "contra", args: [] })).toEqual([]);

      const kStratRigid = createKernel();
      expect(
        kStratRigid.eval([
          "begin",
          ["fact", "base"],
          ["fact", "seed", 1],
          ["rule", "r_f", ["f"], ["base"]],
          [
            "rule",
            "r_ex",
            ["exists", ["?w"], ["has", "?x", "?w"]],
            ["seed", "?x"],
          ],
          ["rule", "r_egd_ok", ["=", "?w", ["quote", "ok"]], ["has", 1, "?w"]],
          ["rule", "r_egd_conflict", ["=", 1, 2], ["not", ["f"]]],
        ]).tag
      ).toBe("ok");
      const snapStrat = kStratRigid.state.db.evaluateWFS();
      expect(snapStrat.converged).toBe(true);
      expect(snapStrat.inconsistent).toBe(false);
      expect(
        [...snapStrat.loKeys].filter((k) => !snapStrat.hiKeys.has(k))
      ).toEqual([]);
      const stratCert = kStratRigid.state.db.emitWfsCert("has", [
        vRat(rat(1n)),
        vStr("ok"),
      ]);
      expect(stratCert).toBeDefined();
      const proveStrat = kStratRigid.eval([
        "prove",
        {
          args: ["quote", [1, "ok"]],
          kind: ["quote", "wfs"],
          rel: ["quote", "has"],
        },
      ]);
      expect(proveStrat.tag).toBe("ok");
      if (proveStrat.tag === "ok" && proveStrat.value.tag === "obj") {
        const statusField = proveStrat.value.fields.find(
          ([k]) => k === "status"
        )?.[1];
        expect(statusField).toEqual(vStr("proved"));
      }

      // Round-9 re-audit B1 & N3: typed rel + exists + EGD + not must close congruence bridges
      // so pos/neg/query/truth/why agree (never proving P ∧ ¬P), undecided cross-type EGDs stay BEL_U,
      // and retracted facts in atomTable never leak into congruence bridges.
      const kTypedCong = createKernel();
      expect(
        kTypedCong.eval([
          "begin",
          ["rel", "seed", ["quote", ["str"]]],
          ["rel", "bad", ["quote", ["str"]]],
          ["rel", "p", ["quote", ["any"]]],
          ["fact", "seed", ["quote", "k"]],
          ["fact", "bad", ["quote", "b"]],
          ["rule", "r_ex", ["exists", ["?u"], ["p", "?u"]], ["seed", "?k"]],
          ["rule", "r_egd", ["=", "?u", ["quote", "b"]], ["p", "?u"]],
          [
            "rule",
            "r_p_and_not_p",
            ["contradiction"],
            ["p", "?x"],
            ["bad", "?x"],
            ["not", ["bad", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const snapTyped = kTypedCong.state.db.evaluateWFS();
      expect(snapTyped.converged).toBe(true);
      expect(snapTyped.inconsistent).toBe(false);
      expect(
        kTypedCong.state.db.truthOf("contradiction", [], snapTyped)
      ).toEqual(BEL_F);
      expect(
        kTypedCong.state.db.query({ rel: "contradiction", args: [] }, snapTyped)
      ).toEqual([]);
      const u1Row = kTypedCong.state.db
        .query({ rel: "p", args: [{ tag: "var", name: "?u" }] }, snapTyped)
        .find((m) => m.get("?u")?.tag === "unknown");
      expect(u1Row).toBeDefined();
      const u1Val = u1Row?.get("?u");
      if (u1Val !== undefined) {
        expect(kTypedCong.state.db.truthOf("bad", [u1Val], snapTyped)).toEqual(
          BEL_T
        );
        expect(kTypedCong.state.db.why("bad", [u1Val], snapTyped).kind).toBe(
          "derived"
        );
      }

      const kCrossTypeU = createKernel();
      expect(
        kCrossTypeU.eval([
          "begin",
          ["rel", "bad", ["quote", ["str"]]],
          ["rel", "p", ["quote", ["any"]]],
          ["fact", "p", 1],
          ["fact", "bad", ["quote", "b"]],
          ["rule", "r_u", ["u"], ["not", ["u"]]],
          ["rule", "r_egd", ["=", 1, ["quote", "b"]], ["not", ["u"]]],
          [
            "rule",
            "r_good",
            ["good", "?x"],
            ["p", "?x"],
            ["not", ["bad", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const snapCross = kCrossTypeU.state.db.evaluateWFS();
      expect(
        kCrossTypeU.state.db.truthOf("good", [vRat(rat(1n))], snapCross)
      ).toEqual(BEL_U);

      // Retracted fact in atomTable and hi-only atoms in atomsByKey must not leak into lo congruence bridges.
      const kRetractIso = createKernel();
      expect(
        kRetractIso.eval([
          "begin",
          ["fact", "p", ["quote", "a"]],
          ["fact", "ghost", ["quote", { $unknown: 99 }]],
          ["retract", "ghost", ["quote", { $unknown: 99 }]],
          ["rule", "r_u", ["u"], ["not", ["u"]]],
          [
            "rule",
            "r_hi",
            ["transient", ["quote", { $unknown: 99 }]],
            ["not", ["u"]],
          ],
          ["rule", "r_eq", ["=", ["quote", "a"], "?w"], ["transient", "?w"]],
        ]).tag
      ).toBe("ok");
      const snapRetIso = kRetractIso.state.db.evaluateWFS();
      expect(snapRetIso.inconsistent).toBe(false);
      expect(
        kRetractIso.state.db.truthOf(
          "p",
          [{ tag: "unknown", id: 99 }],
          snapRetIso
        )
      ).toEqual(BEL_U);
      expect(
        kRetractIso.state.db.truthOf("ghost", [vStr("a")], snapRetIso)
      ).toEqual(BEL_F);

      // Round-10 re-audit B1 & W1: fresh existential Skolems must NEVER collide with pre-existing
      // foreign `{ $unknown: N }` literals, and queries over EGD congruence classes must not emit duplicate rows.
      for (const foreignId of [1, 2, Number.MAX_SAFE_INTEGER]) {
        const kFresh = createKernel();
        expect(
          kFresh.eval([
            "begin",
            ["fact", "alice_boss", ["quote", { $unknown: foreignId }]],
            ["fact", "person", ["quote", "bob"]],
            [
              "rule",
              "r_boss",
              ["exists", ["?b"], ["boss", "?p", "?b"]],
              ["person", "?p"],
            ],
            [
              "rule",
              "r_egd",
              ["=", "?b", ["quote", "eve"]],
              ["boss", ["quote", "bob"], "?b"],
            ],
            [
              "rule",
              "r_same",
              ["same_boss"],
              ["alice_boss", "?b"],
              ["boss", ["quote", "bob"], "?b"],
            ],
          ]).tag
        ).toBe("ok");
        const snapFresh = kFresh.state.db.evaluateWFS();
        expect(kFresh.state.db.truthOf("same_boss", [], snapFresh)).toEqual(
          BEL_F
        );
        expect(
          kFresh.state.db.truthOf("alice_boss", [vStr("eve")], snapFresh)
        ).toEqual(BEL_F);
        expect(
          kFresh.state.db.emitWfsCert("alice_boss", [vStr("eve")], snapFresh)
        ).toBeUndefined();
      }
      // Query over congruence-closed EGD class deduplicates identical bindings.
      const qGroundDup = kTypedCong.eval(["query", ["bad", ["quote", "b"]]]);
      expect(qGroundDup.tag).toBe("ok");
      if (qGroundDup.tag === "ok" && qGroundDup.value.tag === "arr") {
        expect(qGroundDup.value.items).toHaveLength(1);
      }
      const qJoinDup = kTypedCong.eval(["query", ["p", "?x"], ["bad", "?x"]]);
      expect(qJoinDup.tag).toBe("ok");
      if (qJoinDup.tag === "ok" && qJoinDup.value.tag === "arr") {
        expect(qJoinDup.value.items).toHaveLength(2);
      }

      // Round-11 re-audit B1 & W1: dynamic bind / when / egdEq / json/decode foreign { $unknown: 1 } isolation,
      // rule-order invariance, json/decode(json/encode(?b)) preservation, and congruence-canonical wildcard dedup.
      const kDynOrder = createKernel();
      expect(
        kDynOrder.eval([
          "begin",
          ["fact", "seed", 1],
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_dyn",
            ["alice_boss", "?x"],
            ["seed", 1],
            ["bind", "?x", ["quote", { $unknown: 1 }]],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "rule",
            "r_same",
            ["same_boss"],
            ["alice_boss", "?b"],
            ["boss", ["quote", "bob"], "?b"],
          ],
        ]).tag
      ).toBe("ok");
      expect(kDynOrder.state.db.truthOf("alice_boss", [vStr("eve")])).toEqual(
        BEL_F
      );
      expect(kDynOrder.state.db.truthOf("same_boss", [])).toEqual(BEL_F);

      const kDynDecode = createKernel();
      expect(
        kDynDecode.eval([
          "begin",
          ["fact", "seed", 1],
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_dyn",
            ["alice_boss", "?x"],
            ["mid", 1],
            [
              "bind",
              "?x",
              [
                "json/decode",
                [
                  "concat",
                  ["quote", '{"'],
                  ["quote", "$unk"],
                  ["quote", 'nown":1}'],
                ],
              ],
            ],
          ],
          ["rule", "r_mid", ["mid", "?x"], ["seed", "?x"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
        ]).tag
      ).toBe("ok");
      // Under Mode-1 3-valued FOL+EGD semantics (StratifiedEgdWfs Section 11), dynamic `json/decode '{"$unknown":1}'`
      // produces a non-rigid foreign unknown distinct from branded DB Skolem `?b`: it NEVER spoofs `?b` to prove
      // `alice_boss("eve")` (`BEL_U` + no WfsCert), and equating `{ $unknown: 1 } = "eve"` resolves cleanly to `BEL_T`.
      expect(kDynDecode.state.db.truthOf("alice_boss", [vStr("eve")])).toEqual(
        BEL_U
      );
      expect(
        kDynDecode.state.db.emitWfsCert("alice_boss", [vStr("eve")])
      ).toBeUndefined();
      expect(
        kDynDecode.eval([
          "rule",
          "r_u_eve",
          ["=", ["quote", { $unknown: 1 }], ["quote", "eve"]],
          ["seed", 1],
        ]).tag
      ).toBe("ok");
      expect(kDynDecode.state.db.truthOf("alice_boss", [vStr("eve")])).toEqual(
        BEL_T
      );

      const kEgdDyn = createKernel();
      expect(
        kEgdDyn.eval([
          "begin",
          ["fact", "seed", 1],
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_egd_dyn",
            ["=", "?u", ["quote", "eve"]],
            ["seed", 1],
            [
              "bind",
              "?u",
              [
                "json/decode",
                [
                  "concat",
                  ["quote", '{"'],
                  ["quote", "$unk"],
                  ["quote", 'nown":1}'],
                ],
              ],
            ],
          ],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
        ]).tag
      ).toBe("ok");
      // Opaque `bind` producing unresolved foreign `{ $unknown: 1 }` in an EGD fails closed (`BEL_U`, never `BEL_T`).
      expect(
        kEgdDyn.state.db.truthOf("boss", [vStr("bob"), vStr("eve")])
      ).toEqual(BEL_U);
      expect(
        kEgdDyn.state.db.emitWfsCert("boss", [vStr("bob"), vStr("eve")])
      ).toBeUndefined();

      const kWhenDyn = createKernel();
      expect(
        kWhenDyn.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_when",
            ["matched_foreign"],
            ["boss", ["quote", "bob"], "?b"],
            [
              "when",
              [
                "=",
                "?b",
                [
                  "json/decode",
                  [
                    "concat",
                    ["quote", '{"'],
                    ["quote", "$unk"],
                    ["quote", 'nown":1}'],
                  ],
                ],
              ],
            ],
          ],
          [
            "rule",
            "r_rt",
            ["rt_ok"],
            ["boss", ["quote", "bob"], "?b"],
            ["when", ["=", "?b", ["json/decode", ["json/encode", "?b"]]]],
          ],
        ]).tag
      ).toBe("ok");
      expect(kWhenDyn.state.db.truthOf("matched_foreign", [])).toEqual(BEL_F);
      // Plain-JSON encoding strips non-forgeable Skolem brand (Leibniz extensionality / fail-closed).
      expect(kWhenDyn.state.db.truthOf("rt_ok", [])).toEqual(BEL_F);

      // Wildcard queries over EGD congruence classes collapse congruent duplicates while keeping distinct bags.
      const qWc1 = kTypedCong.eval(["query", ["bad", "?_"]]);
      expect(qWc1.tag).toBe("ok");
      if (qWc1.tag === "ok" && qWc1.value.tag === "arr") {
        expect(qWc1.value.items).toHaveLength(1);
      }
      const qWc2 = kTypedCong.eval([
        "query",
        ["p", "?_"],
        ["bad", ["quote", "b"]],
      ]);
      expect(qWc2.tag).toBe("ok");
      if (qWc2.tag === "ok" && qWc2.value.tag === "arr") {
        expect(qWc2.value.items).toHaveLength(1);
      }
      const qWc3 = kTypedCong.eval(["query", ["p", "?x"], ["bad", "?_"]]);
      expect(qWc3.tag).toBe("ok");
      if (qWc3.tag === "ok" && qWc3.value.tag === "arr") {
        expect(qWc3.value.items).toHaveLength(2);
      }
      // Non-EGD wildcard bag multiplicity across distinct values is preserved.
      const kBagWc = createKernel();
      expect(
        kBagWc.eval([
          "begin",
          ["fact", "bag", ["quote", "x"]],
          ["fact", "bag", ["quote", "y"]],
          ["query", ["bag", "?_"]],
        ])
      ).toEqual({ tag: "ok", value: vArr([vObj([]), vObj([])]) });

      // Round-12 re-audit B1, B2 & W1: provenance-scoped json/encode->json/decode whitelisting,
      // split cleanly between (a) un-equated Skolem (no EGDs: json/encode(?b) === '{"$unknown":1}' -> hit_nat = BEL_T)
      // and (b) EGD-equated Skolem (?b = "eve": Mode-1 Leibniz extensionality -> hit_nat = BEL_F and target("eve") = BEL_F).
      for (const withEgd of [false, true] as const) {
        const kEncodeBypass = createKernel();
        expect(
          kEncodeBypass.eval([
            "begin",
            ["fact", "person", ["quote", "bob"]],
            [
              "rule",
              "r_boss",
              ["exists", ["?b"], ["boss", "?p", "?b"]],
              ["person", "?p"],
            ],
            [
              "rule",
              "r_nat",
              ["hit_nat"],
              ["boss", ["quote", "bob"], "?b"],
              [
                "when",
                [
                  "=",
                  ["json/decode", ["json/encode", "?b"]],
                  [
                    "json/decode",
                    ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
                  ],
                ],
              ],
            ],
            [
              "rule",
              "r_bind_poison",
              ["target", "?u"],
              ["boss", ["quote", "bob"], "?b"],
              ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
              [
                "bind",
                "?u",
                [
                  "begin",
                  ["json/encode", "?b"],
                  [
                    "json/decode",
                    ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
                  ],
                ],
              ],
            ],
            ...(withEgd
              ? [
                  [
                    "rule",
                    "r_egd",
                    ["=", "?b", ["quote", "eve"]],
                    ["boss", ["quote", "bob"], "?b"],
                  ],
                ]
              : []),
          ]).tag
        ).toBe("ok");
        // With EGDs (`?b = "eve"`), `json/decode '{"$unknown":1}'` is an unresolved non-rigid unknown
        // -> Mode-1 sound `BEL_U` (never `BEL_T`), resolving to `BEL_T` only if explicitly equated to `"eve"`.
        expect(kEncodeBypass.state.db.truthOf("hit_nat", [])).toEqual(
          withEgd ? BEL_U : BEL_T
        );
        expect(kEncodeBypass.state.db.truthOf("target", [vStr("eve")])).toEqual(
          BEL_F
        );
        if (withEgd) {
          expect(
            kEncodeBypass.state.db.emitWfsCert("hit_nat", [])
          ).toBeUndefined();
          expect(
            kEncodeBypass.eval([
              "rule",
              "r_u_eve",
              ["=", ["quote", { $unknown: 1 }], ["quote", "eve"]],
              ["person", ["quote", "bob"]],
            ]).tag
          ).toBe("ok");
          expect(kEncodeBypass.state.db.truthOf("hit_nat", [])).toEqual(BEL_T);
        }
      }

      // B2: read-only truth before addRule / assuming / assertFact + saveDatabase/loadDatabase parity,
      // while intentional pass-back of a queried Skolem still preserves identity.
      const kReadRule = createKernel();
      expect(
        kReadRule.eval([
          "begin",
          ["fact", "seed", ["quote", "a"]],
          ["rule", "r1", ["exists", ["?b"], ["p", "?x", "?b"]], ["seed", "?x"]],
          ["truth", ["unrelated", ["quote", "z"]]],
          [
            "rule",
            "r2",
            ["q", "?x", "?u"],
            ["seed", "?x"],
            [
              "bind",
              "?u",
              [
                "json/decode",
                ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
              ],
            ],
          ],
          [
            "rule",
            "r3",
            ["target", ["quote", "eve"]],
            ["p", "?x", "?u"],
            ["q", "?x", "?u"],
          ],
        ]).tag
      ).toBe("ok");
      expect(kReadRule.state.db.truthOf("target", [vStr("eve")])).toEqual(
        BEL_F
      );

      const kReadAssuming = createKernel();
      expect(
        kReadAssuming.eval([
          "begin",
          ["fact", "seed", ["quote", "a"]],
          ["rule", "r1", ["exists", ["?b"], ["p", "?x", "?b"]], ["seed", "?x"]],
          ["rule", "r3", ["same", "?x"], ["p", "?x", "?u"], ["q", "?x", "?u"]],
          ["truth", ["unrelated", ["quote", "z"]]],
          [
            "assuming",
            [["q", ["quote", "a"], ["quote", { $unknown: 1 }]]],
            ["truth", ["same", ["quote", "a"]]],
          ],
        ])
      ).toEqual({ tag: "ok", value: vBel(BEL_F) });

      expect(
        kReadAssuming.eval([
          "fact",
          "q",
          ["quote", "a"],
          ["quote", { $unknown: 1 }],
        ]).tag
      ).toBe("ok");
      expect(kReadAssuming.state.db.truthOf("same", [vStr("a")])).toEqual(
        BEL_F
      );
      const rReadSaved = loadDatabase(saveDatabase(kReadAssuming.state.db));
      expect(rReadSaved.tag).toBe("ok");
      if (rReadSaved.tag === "ok") {
        expect(rReadSaved.value.truthOf("same", [vStr("a")])).toEqual(BEL_F);
      }

      // Intentional pass-back of queried Skolem preserves identity.
      const kPassBack = createKernel();
      expect(
        kPassBack.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "let",
            [
              ["rows", ["query", ["boss", ["quote", "bob"], "?b"]]],
              ["u", ["get", ["nth", "rows", 0], ["quote", "?b"]]],
            ],
            [
              "begin",
              ["fact", "tagged", "u"],
              ["truth", ["tagged", ["quote", "eve"]]],
            ],
          ],
        ])
      ).toEqual({ tag: "ok", value: vBel(BEL_T) });

      // W1: pure host function returning foreign vUnknown(1) inside `when` does not collide with Skolem u:1.
      const kHostWhen = createKernel({
        bindings: {
          mkForeign: makeHostFn(
            "mkForeign",
            () => ok({ tag: "unknown", id: 1 }),
            "pure"
          ),
        },
      });
      expect(
        kHostWhen.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_host",
            ["hit_host"],
            ["boss", ["quote", "bob"], "?b"],
            ["when", ["=", "?b", ["mkForeign"]]],
          ],
        ]).tag
      ).toBe("ok");
      expect(kHostWhen.state.db.truthOf("hit_host", [])).toEqual(BEL_F);

      // Round-13 re-audit BLOCKER-1, BLOCKER-2, BLOCKER-3 & WARNING-1:
      // Non-forgeable internal Skolem branding structurally isolates EVERY foreign `{ $unknown: 1 }` channel
      // while preserving genuine queried Skolem identity across `when`, `query`, `truth`, `prove wfs`, and `assuming`.

      // BLOCKER-1: Pre-forced `delay` thunk returning foreign `{ $unknown: 1 }` in `when`, `bind` + EGD, and closure.
      const kDelay = createKernel();
      expect(
        kDelay.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "let",
            [
              [
                "t",
                [
                  "delay",
                  [
                    "json/decode",
                    ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
                  ],
                ],
              ],
              ["_", ["force", "t"]],
              ["getT", ["fn", [], ["force", "t"]]],
            ],
            [
              "begin",
              [
                "rule",
                "r_delay_when",
                ["hit_delay_when"],
                ["boss", ["quote", "bob"], "?b"],
                ["when", ["=", "?b", ["force", "t"]]],
              ],
              [
                "rule",
                "r_delay_bind",
                ["target_delay", "?u"],
                ["boss", ["quote", "bob"], "?b"],
                ["bind", "?u", ["getT"]],
              ],
            ],
          ],
        ]).tag
      ).toBe("ok");
      // Under Mode-1 3-valued FOL+EGD semantics, unbranded foreign `{ $unknown: 1 }` is a non-rigid unknown
      // distinct from branded DB Skolem `?b` (`?b = "eve"`): it NEVER spoofs `?b` to prove `hit_delay_when`
      // or `target_delay("eve")` (`BEL_U` + `unproved`), while without EGDs both remain `BEL_F`, and an explicit
      // EGD equating `{ $unknown: 1 } = "eve"` resolves `hit_delay_when` to `BEL_T`.
      expect(kDelay.state.db.truthOf("hit_delay_when", [])).toEqual(BEL_U);
      expect(kDelay.state.db.truthOf("target_delay", [vStr("eve")])).toEqual(
        BEL_U
      );
      for (const spec of [
        {
          args: ["list"],
          kind: ["quote", "wfs"],
          rel: ["quote", "hit_delay_when"],
        },
        {
          args: ["list", ["quote", "eve"]],
          kind: ["quote", "wfs"],
          rel: ["quote", "target_delay"],
        },
      ]) {
        const proveDelay = kDelay.eval(["prove", spec]);
        expect(proveDelay.tag).toBe("ok");
        if (proveDelay.tag === "ok" && proveDelay.value.tag === "obj") {
          expect(objGet(proveDelay.value, "status")).toEqual(vStr("unproved"));
        } else {
          expect.unreachable("expected prove wfs object");
        }
      }
      const kDelayWhenOnly = createKernel();
      expect(
        kDelayWhenOnly.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "let",
            [
              [
                "t",
                [
                  "delay",
                  [
                    "json/decode",
                    ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
                  ],
                ],
              ],
              ["_", ["force", "t"]],
            ],
            [
              "rule",
              "r_delay_when",
              ["hit_delay_when"],
              ["boss", ["quote", "bob"], "?b"],
              ["when", ["=", "?b", ["force", "t"]]],
            ],
          ],
        ]).tag
      ).toBe("ok");
      expect(kDelayWhenOnly.state.db.truthOf("hit_delay_when", [])).toEqual(
        BEL_U
      );
      expect(
        kDelayWhenOnly.state.db.truthOf("boss", [vStr("bob"), vStr("eve")])
      ).toEqual(BEL_T);
      expect(
        kDelayWhenOnly.state.db.truthOf("boss", [vStr("bob"), vUnknown(1)])
      ).toEqual(BEL_F);
      expect(
        kDelayWhenOnly.eval([
          "rule",
          "r_u_eve",
          ["=", ["quote", { $unknown: 1 }], ["quote", "eve"]],
          ["person", ["quote", "bob"]],
        ]).tag
      ).toBe("ok");
      expect(kDelayWhenOnly.state.db.truthOf("hit_delay_when", [])).toEqual(
        BEL_T
      );

      // BLOCKER-2: Direct `query`, `truth`, `why`, `prove wfs`, and multi-goal `query` with foreign `{ $unknown: 1 }`.
      const kDirect = createKernel();
      expect(
        kDirect.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
        ]).tag
      ).toBe("ok");
      expect(
        kDirect.eval([
          "query",
          ["boss", ["quote", "bob"], ["quote", { $unknown: 1 }]],
        ])
      ).toEqual({ tag: "ok", value: vArr([]) });
      expect(
        kDirect.eval([
          "query",
          ["boss", ["quote", "bob"], "?b"],
          ["when", ["=", "?b", ["quote", { $unknown: 1 }]]],
        ])
      ).toEqual({ tag: "ok", value: vArr([]) });
      expect(
        kDirect.eval([
          "query",
          ["boss", ["quote", "bob"], "?b"],
          [
            "when",
            [
              "=",
              "?b",
              [
                "json/decode",
                ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
              ],
            ],
          ],
        ])
      ).toEqual({ tag: "ok", value: vArr([]) });
      expect(
        kDirect.eval([
          "truth",
          ["boss", ["quote", "bob"], ["quote", { $unknown: 1 }]],
        ])
      ).toEqual({ tag: "ok", value: vBel(BEL_F) });
      const whyForeign = kDirect.eval([
        "why",
        ["boss", ["quote", "bob"], ["quote", { $unknown: 1 }]],
      ]);
      expect(whyForeign.tag).toBe("ok");
      if (whyForeign.tag === "ok" && whyForeign.value.tag === "obj") {
        expect(objGet(whyForeign.value, "kind")).toEqual(vStr("absent"));
        expect(objGet(whyForeign.value, "truth")).toEqual(vBel(BEL_F));
      } else {
        expect.unreachable("expected why object");
      }
      const proveForeign = kDirect.eval([
        "prove",
        {
          kind: ["quote", "wfs"],
          rel: ["quote", "boss"],
          args: ["list", ["quote", "bob"], ["quote", { $unknown: 1 }]],
        },
      ]);
      expect(proveForeign.tag).toBe("ok");
      if (proveForeign.tag === "ok" && proveForeign.value.tag === "obj") {
        expect(objGet(proveForeign.value, "status")).toEqual(vStr("unproved"));
      } else {
        expect.unreachable("expected prove wfs object");
      }

      // BLOCKER-3: Pure host function taking `?b` (`mkForeignArg(?b)`) in `when` and `bind` + EGD,
      // AND direct-TS `compute` rule returning `vUnknown(1)` when `?b` is in `st.env`.
      const kArgHost = createKernel({
        bindings: {
          mkForeignArg: makeHostFn(
            "mkForeignArg",
            () => ok({ tag: "unknown", id: 1 }),
            "pure"
          ),
        },
      });
      expect(
        kArgHost.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "rule",
            "r_host_when",
            ["hit_arg_when"],
            ["boss", ["quote", "bob"], "?b"],
            ["when", ["=", "?b", ["mkForeignArg", "?b"]]],
          ],
          [
            "rule",
            "r_host_bind",
            ["target_arg", "?u"],
            ["boss", ["quote", "bob"], "?b"],
            ["bind", "?u", ["mkForeignArg", "?b"]],
          ],
        ]).tag
      ).toBe("ok");
      // Pure host fn & direct-TS compute returning unresolved foreign `vUnknown(1)` under EGDs
      // fail closed (`BEL_U` + no WfsCert) and resolve to `BEL_T` only when explicitly equated to `"eve"`.
      expect(kArgHost.state.db.truthOf("hit_arg_when", [])).toEqual(BEL_U);
      expect(kArgHost.state.db.truthOf("target_arg", [vStr("eve")])).toEqual(
        BEL_U
      );
      expect(kArgHost.state.db.emitWfsCert("hit_arg_when", [])).toBeUndefined();
      expect(
        kArgHost.state.db.emitWfsCert("target_arg", [vStr("eve")])
      ).toBeUndefined();
      kArgHost.state.db.addRule({
        id: "r_ts_compute",
        head: { rel: "target_ts", args: [{ tag: "var", name: "?u" }] },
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
          {
            tag: "compute",
            targetVar: "?u",
            freeVars: ["?b"],
            evalFn: () => ok(vUnknown(1)),
          },
        ],
      });
      expect(kArgHost.state.db.truthOf("target_ts", [vStr("eve")])).toEqual(
        BEL_U
      );
      expect(
        kArgHost.state.db.emitWfsCert("target_ts", [vStr("eve")])
      ).toBeUndefined();
      expect(
        kArgHost.eval([
          "rule",
          "r_u_eve",
          ["=", ["quote", { $unknown: 1 }], ["quote", "eve"]],
          ["person", ["quote", "bob"]],
        ]).tag
      ).toBe("ok");
      expect(kArgHost.state.db.truthOf("hit_arg_when", [])).toEqual(BEL_T);
      expect(kArgHost.state.db.truthOf("target_arg", [vStr("eve")])).toEqual(
        BEL_T
      );
      expect(kArgHost.state.db.truthOf("target_ts", [vStr("eve")])).toEqual(
        BEL_T
      );

      // WARNING-1 + json/encode ambiguity fail-closed & assuming round-trip:
      // Intentional pass-back of queried Skolem `u` into `when`, `query`, `truth`, `prove wfs`, and `assuming` succeeds.
      const kPassWhen = createKernel();
      expect(
        kPassWhen.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "let",
            [
              ["rows", ["query", ["boss", ["quote", "bob"], "?b"]]],
              ["u", ["get", ["nth", "rows", 0], ["quote", "?b"]]],
              ["s", ["json/encode", "u"]],
              [
                "ambig",
                ["json/encode", ["list", "u", ["quote", { $unknown: 1 }]]],
              ],
            ],
            [
              "begin",
              [
                "rule",
                "r_pass_when",
                ["matched_when"],
                ["boss", ["quote", "bob"], "?b"],
                ["when", ["=", "?b", "u"]],
              ],
              [
                "list",
                ["truth", ["matched_when"]],
                ["truth", ["boss", ["quote", "bob"], "u"]],
                ["=", "s", ["quote", '{"$unknown":1}']],
                [
                  "=",
                  ["json/decode", "s"],
                  ["json/decode", ["quote", '{"$unknown":1}']],
                ],
                ["=", "u", ["json/decode", "s"]],
                ["=", "u", ["nth", ["json/decode", "ambig"], 0]],
                [
                  "get",
                  [
                    "prove",
                    {
                      kind: ["quote", "wfs"],
                      rel: ["quote", "boss"],
                      args: ["list", ["quote", "bob"], "u"],
                    },
                  ],
                  ["quote", "status"],
                ],
              ],
            ],
          ],
        ])
      ).toEqual({
        tag: "ok",
        value: vArr([
          vBel(BEL_T),
          vBel(BEL_T),
          V_TRUE,
          V_TRUE,
          V_FALSE,
          V_FALSE,
          vStr("proved"),
        ]),
      });

      // Round-14 re-audit BLOCKER-1: cross-engine Skolem forgery via throwaway DatalogEngine
      // burning targetId-1 dummy Skolems and minting identical ruleId + args is blocked by engine lineage.
      const fakeDb = new DatalogEngine();
      fakeDb.assertFact("person", [vStr("alice")]);
      fakeDb.assertFact("person", [vStr("bob")]);
      fakeDb.addRule({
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
            goal: { rel: "person", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      const forgedSkolem = fakeDb
        .query({
          rel: "boss",
          args: [
            { tag: "val", value: vStr("bob") },
            { tag: "var", name: "?b" },
          ],
        })[0]
        ?.get("?b");
      if (forgedSkolem === undefined) {
        throw new Error("expected forged Skolem");
      }
      const kVictim = createKernel({
        bindings: {
          mkForged: makeHostFn("mkForged", () => ok(forgedSkolem), "pure"),
        },
      });
      expect(
        kVictim.eval([
          "begin",
          ["fact", "person", ["quote", "alice"]],
          ["fact", "person", ["quote", "bob"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "rule",
            "r_pwn_when",
            ["pwned_when"],
            ["boss", ["quote", "bob"], "?b"],
            ["when", ["=", "?b", ["mkForged"]]],
          ],
        ]).tag
      ).toBe("ok");
      // Before opaque `bind`, engine-lineage brand isolation is exact: `boss("bob", forgedSkolem) = BEL_F`,
      // `boss("bob", "eve") = BEL_T`, and `pwned_when = BEL_U` (never `BEL_T`).
      const snapVictimWhen = kVictim.state.db.evaluateWFS();
      expect(snapVictimWhen.converged).toBe(true);
      expect(
        kVictim.state.db.truthOf(
          "boss",
          [vStr("bob"), vStr("eve")],
          snapVictimWhen
        )
      ).toEqual(BEL_T);
      expect(
        kVictim.state.db.truthOf(
          "boss",
          [vStr("bob"), forgedSkolem],
          snapVictimWhen
        )
      ).toEqual(BEL_F);
      expect(
        kVictim.state.db.truthOf("pwned_when", [], snapVictimWhen)
      ).toEqual(BEL_U);
      expect(
        kVictim.state.db.emitWfsCert("pwned_when", [], snapVictimWhen)
      ).toBeUndefined();
      // Adding opaque `bind ?u (mkForged)` returning foreign Skolem fails closed (`BEL_U`, no WfsCert).
      expect(
        kVictim.eval([
          "rule",
          "r_pwn_bind",
          ["pwned_bind", "?u"],
          ["boss", ["quote", "bob"], "?b"],
          ["bind", "?u", ["mkForged"]],
        ]).tag
      ).toBe("ok");
      const snapVictim = kVictim.state.db.evaluateWFS();
      expect(
        kVictim.state.db.truthOf("pwned_bind", [vStr("eve")], snapVictim)
      ).toEqual(BEL_U);
      expect(
        kVictim.state.db.emitWfsCert("pwned_bind", [vStr("eve")], snapVictim)
      ).toBeUndefined();

      // Round-15 re-audit BLOCKER-1: dead negated rule cannot poison loStep via json/encode + atomsByKey,
      // and purely monotone CALM rules are rule-order invariant under json/encode + json/decode.
      const kHiLo = createKernel();
      expect(
        kHiLo.eval([
          "begin",
          ["fact", "person", ["quote", "bob"]],
          ["fact", "blocked_flag"],
          ["fact", "attacker_json", ["quote", '{"$unknown":1}']],
          ["rule", "r_s1", ["s1"], ["person", ["quote", "bob"]]],
          ["rule", "r_s2", ["s2"], ["s1"]],
          [
            "rule",
            "r_boss",
            ["exists", ["?b"], ["boss", "?p", "?b"]],
            ["person", "?p"],
          ],
          [
            "rule",
            "r_egd",
            ["=", "?b", ["quote", "eve"]],
            ["boss", ["quote", "bob"], "?b"],
          ],
          [
            "rule",
            "r_dead_in_lo",
            ["attacker_json", "?s"],
            ["boss", ["quote", "bob"], "?b"],
            ["not", ["blocked_flag"]],
            ["bind", "?s", ["json/encode", "?b"]],
          ],
          [
            "rule",
            "r_decode_base",
            ["stolen", "?u"],
            ["attacker_json", "?s"],
            ["s2"],
            ["bind", "?u", ["json/decode", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const snapHiLo = kHiLo.state.db.evaluateWFS();
      expect(kHiLo.state.db.truthOf("stolen", [vStr("eve")], snapHiLo)).toEqual(
        BEL_U
      );
      expect(
        kHiLo.state.db.emitWfsCert("stolen", [vStr("eve")], snapHiLo)
      ).toBeUndefined();

      // Monotone CALM rule-order invariance: r_enc before r_plain === r_plain before r_enc === BEL_F.
      for (const encFirst of [true, false]) {
        const kCalm = createKernel();
        const rEnc = [
          "rule",
          "r_enc",
          ["msg", "?s"],
          ["boss", ["quote", "bob"], "?b"],
          ["bind", "?s", ["json/encode", "?b"]],
        ];
        const rPlain = [
          "rule",
          "r_plain",
          ["msg", ["quote", '{"$unknown":1}']],
          ["person", ["quote", "bob"]],
        ];
        expect(
          kCalm.eval([
            "begin",
            ["fact", "person", ["quote", "bob"]],
            [
              "rule",
              "r_boss",
              ["exists", ["?b"], ["boss", "?p", "?b"]],
              ["person", "?p"],
            ],
            ...(encFirst ? [rEnc, rPlain] : [rPlain, rEnc]),
            [
              "rule",
              "r_dec",
              ["out", "?u"],
              ["msg", "?s"],
              ["bind", "?u", ["json/decode", "?s"]],
            ],
            [
              "rule",
              "r_same",
              ["same"],
              ["boss", ["quote", "bob"], "?u"],
              ["out", "?u"],
            ],
          ]).tag
        ).toBe("ok");
        expect(kCalm.state.db.truthOf("same", [])).toEqual(BEL_F);
      }

      // Round-15 re-audit BLOCKER-2: speculative `assuming` rule cannot forge a future parent rule,
      // and sibling `clone()` forks adding post-fork rules mint strictly disjoint Skolems.
      const kSpecForge = createKernel();
      expect(
        kSpecForge.eval([
          "let",
          [
            [
              "forged",
              [
                "assuming",
                [["person", ["quote", "bob"]]],
                [
                  "begin",
                  [
                    "rule",
                    "r_boss",
                    ["exists", ["?b"], ["fake_rel", "?p", "?b"]],
                    ["person", "?p"],
                  ],
                  [
                    "get",
                    ["nth", ["query", ["fake_rel", ["quote", "bob"], "?b"]], 0],
                    ["quote", "?b"],
                  ],
                ],
              ],
            ],
          ],
          [
            "begin",
            ["fact", "person", ["quote", "bob"]],
            [
              "rule",
              "r_boss",
              ["exists", ["?b"], ["boss", "?p", "?b"]],
              ["person", "?p"],
            ],
            [
              "rule",
              "r_egd",
              ["=", "?b", ["quote", "eve"]],
              ["boss", ["quote", "bob"], "?b"],
            ],
            ["fact", "alice_boss", "forged"],
            [
              "list",
              ["truth", ["boss", ["quote", "bob"], "forged"]],
              ["truth", ["alice_boss", ["quote", "eve"]]],
              [
                "get",
                [
                  "prove",
                  {
                    kind: ["quote", "wfs"],
                    rel: ["quote", "alice_boss"],
                    args: ["list", ["quote", "eve"]],
                  },
                ],
                ["quote", "status"],
              ],
            ],
          ],
        ])
      ).toEqual({
        tag: "ok",
        value: vArr([vBel(BEL_F), vBel(BEL_F), vStr("unproved")]),
      });

      const baseFork = new DatalogEngine();
      baseFork.assertFact("person", [vStr("bob")]);
      const fork1 = baseFork.clone();
      const fork2 = baseFork.clone();
      fork1.addRule({
        id: "r",
        head: {
          rel: "m1",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?x" },
          ],
        },
        existsVars: ["?x"],
        body: [
          {
            tag: "pos",
            goal: { rel: "person", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      fork2.addRule({
        id: "r",
        head: {
          rel: "m2",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?x" },
          ],
        },
        existsVars: ["?x"],
        body: [
          {
            tag: "pos",
            goal: { rel: "person", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      const uFork1 = fork1
        .query({
          rel: "m1",
          args: [
            { tag: "val", value: vStr("bob") },
            { tag: "var", name: "?x" },
          ],
        })[0]
        ?.get("?x");
      const uFork2 = fork2
        .query({
          rel: "m2",
          args: [
            { tag: "val", value: vStr("bob") },
            { tag: "var", name: "?x" },
          ],
        })[0]
        ?.get("?x");
      expect(uFork1).toBeDefined();
      expect(uFork2).toBeDefined();
      if (uFork1 !== undefined && uFork2 !== undefined) {
        expect(valEq(uFork1, uFork2)).toBe(false);
        expect(fork1.truthOf("m1", [vStr("bob"), uFork2])).toEqual(BEL_F);
      }

      // Round-15 re-audit BLOCKER-3: unescaped `#`/`:` delimiter injection in rule.id / existsVars cannot alias witnesses.
      const dbDelim = new DatalogEngine();
      dbDelim.assertFact("person", [vStr("bob")]);
      dbDelim.addRule({
        id: "r#1:?a",
        head: {
          rel: "r0",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?b" },
          ],
        },
        existsVars: ["?b"],
        body: [
          {
            tag: "pos",
            goal: { rel: "person", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      dbDelim.addRule({
        id: "r",
        head: {
          rel: "r1",
          args: [
            { tag: "var", name: "?p" },
            { tag: "var", name: "?a#0:?b" },
          ],
        },
        existsVars: ["?a#0:?b"],
        body: [
          {
            tag: "pos",
            goal: { rel: "person", args: [{ tag: "var", name: "?p" }] },
          },
        ],
      });
      dbDelim.addRule({
        id: "r_egd",
        egdEq: [
          { tag: "var", name: "?b" },
          { tag: "val", value: vStr("eve") },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "r0",
              args: [
                { tag: "val", value: vStr("bob") },
                { tag: "var", name: "?b" },
              ],
            },
          },
        ],
      });
      const snapDelim = dbDelim.evaluateWFS();
      expect(snapDelim.converged).toBe(true);
      expect(
        dbDelim.truthOf("r0", [vStr("bob"), vStr("eve")], snapDelim)
      ).toEqual(BEL_T);
      expect(
        dbDelim.truthOf("r1", [vStr("bob"), vStr("eve")], snapDelim)
      ).toEqual(BEL_F);
      expect(
        dbDelim.emitWfsCert("r1", [vStr("bob"), vStr("eve")], snapDelim)
      ).toBeUndefined();
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Priority 1 soundness fixes: Skolem depth truncation fails closed, assuming enforces read-db cap, verifyWfsWorld rejects forged groundRules, and Datalog propagates errors/unschedulable/schema/EGD CALM",
    { n: intRange(1, 20) },
    ({ n }) => {
      // Fix #2: Cyclic existential Skolem chase hitting depth 8 NEVER reports converged=true or certifies `not` as BEL_T!
      const cycDb = new DatalogEngine();
      cycDb.assertFact("node", [vRat(rat(BigInt(n)))]);
      cycDb.addRule({
        id: "r_inf_skolem",
        existsVars: ["?next"],
        head: { rel: "node", args: [{ tag: "var", name: "?next" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "node", args: [{ tag: "var", name: "?cur" }] },
          },
        ],
      });
      cycDb.addRule({
        id: "r_safe_via_neg",
        head: { rel: "safe", args: [] },
        body: [{ tag: "neg", goal: { rel: "never_derived", args: [] } }],
      });
      const cycSnap = cycDb.evaluateWFS();
      expect(cycSnap.converged).toBe(false);
      expect(cycDb.truthOf("safe", [], cycSnap)).toEqual(BEL_U);
      expect(cycDb.emitWfsCert("safe", [], cycSnap)).toBeUndefined();

      // Fix #3: `assuming` strictly requires `read-db` capability (blocked under PURE_RULE_INTERFACE and inside `when`).
      const pureState = new KernelState({ caps: PURE_RULE_INTERFACE });
      const blockedAssuming = evaluate(
        ["assuming", [["p", n]], ["+", n, 1]],
        defaultEnv(),
        pureState
      );
      expect(blockedAssuming).toEqual({
        tag: "blocked",
        capability: "read-db",
      });
      const ruleSafeState = new KernelState({ caps: RULE_SAFE_INTERFACE });
      const allowedAssuming = evaluate(
        ["assuming", [["p", n]], ["query", ["p", "?x"]]],
        defaultEnv(),
        ruleSafeState
      );
      expect(allowedAssuming.tag).toBe("ok");
      expect(ruleSafeState.db.truthOf("p", [vRat(rat(BigInt(n)))])).toEqual(
        BEL_F
      );
      // Attempting `assuming` inside a Datalog `when` filter must propagate `blocked("read-db")`!
      const kRuleAssuming = createKernel();
      const ruleAssumingOut = kRuleAssuming.eval([
        "begin",
        ["fact", "item", n],
        [
          "rule",
          "r_sneaky",
          ["bad", "?x"],
          ["item", "?x"],
          ["when", ["assuming", [["p", 1]], true]],
        ],
        ["query", ["bad", "?x"]],
      ]);
      expect(ruleAssumingOut).toEqual({
        tag: "blocked",
        capability: "read-db",
      });

      // Fix #6: `verifyWfsWorld` independently rejects forged baseFacts, false `when`, dropped `negBody`, and unjustified `$egd_cong`!
      const kWfs = createKernel();
      expect(
        kWfs.eval([
          "begin",
          ["fact", "item", n],
          [
            "rule",
            "r_ok",
            ["ok_item", "?x"],
            ["item", "?x"],
            ["when", [">", "?x", 0]],
            ["not", ["blocked_item", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const wfsSnap = kWfs.state.db.evaluateWFS();
      const validCert = kWfs.state.db.emitWfsCert(
        "ok_item",
        [vRat(rat(BigInt(n)))],
        wfsSnap
      );
      expect(validCert).toBeDefined();
      const activeBase = new Set<string>();
      for (const [k, w] of kWfs.state.db.baseFacts) {
        if (w > 0n) {
          activeBase.add(k);
        }
      }
      if (validCert !== undefined) {
        expect(
          verifyWfsWorld(
            kWfs.state.db.rules,
            kWfs.state.db.schemas,
            activeBase,
            kWfs.state.db.valToTerm,
            validCert,
            wfsSnap
          )
        ).toBe(true);
        // 6a: Forged extra base fact rejected
        expect(
          verifyWfsWorld(
            kWfs.state.db.rules,
            kWfs.state.db.schemas,
            activeBase,
            kWfs.state.db.valToTerm,
            { ...validCert, baseFacts: [...validCert.baseFacts, "forged()"] },
            wfsSnap
          )
        ).toBe(false);
        // 6b: Ground rule silently dropping `negBody` rejected
        expect(
          verifyWfsWorld(
            kWfs.state.db.rules,
            kWfs.state.db.schemas,
            activeBase,
            kWfs.state.db.valToTerm,
            {
              ...validCert,
              groundRules: validCert.groundRules.map((gr) => ({
                ...gr,
                negBody: [],
              })),
            },
            wfsSnap
          )
        ).toBe(false);
        // 6c: Forged `$egd_cong` ground rule without any EGD derivation rejected
        expect(
          verifyWfsWorld(
            kWfs.state.db.rules,
            kWfs.state.db.schemas,
            activeBase,
            kWfs.state.db.valToTerm,
            {
              ...validCert,
              groundRules: [
                ...validCert.groundRules,
                {
                  ruleId: "$egd_cong",
                  head: validCert.groundRules[0]?.head ?? "ok_item(1)",
                  posBody: validCert.groundRules[0]?.posBody ?? [],
                  negBody: [],
                },
              ],
            },
            wfsSnap
          )
        ).toBe(false);
      }

      // Fix #7a: `isCalmMonotone()` is false whenever an EGD rule is present (even without negation).
      const egdDb = new DatalogEngine();
      egdDb.addRule({
        id: "r_egd",
        egdEq: [
          { tag: "var", name: "?a" },
          { tag: "var", name: "?b" },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "pair",
              args: [
                { tag: "var", name: "?a" },
                { tag: "var", name: "?b" },
              ],
            },
          },
        ],
      });
      expect(egdDb.isCalmMonotone()).toBe(false);

      // Fix #7b: Runtime error inside `when` propagates error and NEVER flips `not bad` to BEL_T!
      const kErr = createKernel();
      expect(
        kErr.eval([
          "begin",
          ["fact", "item", n],
          [
            "rule",
            "r_bad_div0",
            ["bad", "?x"],
            ["item", "?x"],
            ["when", ["=", ["/", "?x", 0], 1]],
          ],
          [
            "rule",
            "r_safe",
            ["safe", "?x"],
            ["item", "?x"],
            ["not", ["bad", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const errSnap = kErr.state.db.evaluateWFS();
      expect(errSnap.converged).toBe(false);
      expect(errSnap.steering?.tag).toBe("err");
      expect(
        kErr.state.db.truthOf("safe", [vRat(rat(BigInt(n)))], errSnap)
      ).toEqual(BEL_U);
      expect(
        kErr.state.db.emitWfsCert("safe", [vRat(rat(BigInt(n)))], errSnap)
      ).toBeUndefined();

      // Fix #7c: Unschedulable `when` goal referencing unbound variable returns `wait` (never flips `not` to BEL_T!).
      const kUnsched = createKernel();
      expect(
        kUnsched.eval([
          "begin",
          ["fact", "item", n],
          [
            "rule",
            "r_unsched",
            ["bad", "?x"],
            ["item", "?x"],
            ["when", [">", "?never_bound", 0]],
          ],
          [
            "rule",
            "r_safe",
            ["safe", "?x"],
            ["item", "?x"],
            ["not", ["bad", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const unschedSnap = kUnsched.state.db.evaluateWFS();
      expect(unschedSnap.converged).toBe(false);
      expect(unschedSnap.steering?.tag).toBe("wait");
      expect(
        kUnsched.state.db.truthOf("safe", [vRat(rat(BigInt(n)))], unschedSnap)
      ).toEqual(BEL_U);

      // Fix #7d: Rule deriving a head row failing relation schema fails closed (never silently drops under `not`!).
      const kSchema = createKernel();
      expect(
        kSchema.eval([
          "begin",
          ["rel", "bad", ["quote", ["int"]]],
          ["fact", "item", n],
          [
            "rule",
            "r_bad_type",
            ["bad", ["quote", "not-an-int"]],
            ["item", "?x"],
          ],
          [
            "rule",
            "r_safe",
            ["safe", "?x"],
            ["item", "?x"],
            ["not", ["bad", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const schemaSnap = kSchema.state.db.evaluateWFS();
      expect(schemaSnap.converged).toBe(false);
      expect(schemaSnap.steering?.tag).toBe("err");
      expect(
        kSchema.state.db.truthOf("safe", [vRat(rat(BigInt(n)))], schemaSnap)
      ).toEqual(BEL_U);
    },
    { arbitrary: { runs: 10 } }
  );
});
