import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  atomKey,
  DatalogEngine,
  makeDeferredFilter,
  type WfsSnapshot,
} from "../datalog.ts";
import { projectQueryRows, verifyWfsWorld } from "../datalog-cert.ts";
import { createEgdClassIndex, sameCong } from "../datalog-egd.ts";
import { concreteCompoundPeers } from "../datalog-peers.ts";
import {
  createValUnifier,
  resolveRetroactiveCycleReplay,
} from "../datalog-replay.ts";
import { assertEgdValEq, checkRowFitsCong } from "../datalog-schema.ts";
import { computeNegBridges, congAtomKey } from "../datalog-verify.ts";
import { ok, outOfFuel } from "../effect.ts";
import {
  CongruenceEngine,
  type FTerm,
  ftApp,
  ftConst,
  ftermKey,
  ftSkolem,
  skolemDepth,
  valChildren,
} from "../euf-chase.ts";
import {
  BEL_C,
  BEL_F,
  createKernel,
  type JsonExpr,
  loadDatabase,
  saveDatabase,
} from "../index.ts";
import {
  type Clause,
  type CNF,
  checkFarkasSplitCert,
  checkProof,
  checkRupCert,
  checkSosCert,
  checkWfsCert,
  type FinSys,
  type LinIneq,
  type LogicWorld,
  monoKey,
  type Poly,
  type ProofCert,
  type ProofClaim,
  verifyProof,
} from "../proof-kernel.ts";
import {
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  rat,
  ratAdd,
  ratCmp,
  ratMul,
} from "../rational.ts";
import {
  makeEqAtom,
  makeIntLinAtom,
  makeLinIneq,
  sharedVarTerm,
  solveSmt,
} from "../solvers.ts";
import { solveLIA, solveLRA, solveSOS } from "../solvers-arith.ts";
import { solveSat } from "../solvers-sat.ts";
import {
  BEL_T,
  BEL_U,
  type Schema as LionSchema,
  type Val,
  vArr,
  valKey,
  vHole,
  vRat,
  vSkolem,
  vStr,
  vUnknown,
} from "../value.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Layer 2: Primitive 1 (`derivation/wfs`) + Anti-Vacuity", () => {
  it.prop(
    "accepts 2-stratum Datalog WfsCert and rejects forged paradox, vacuous, and typed-hole claims",
    { n: intRange(0, 20) },
    ({ n }) => {
      const db = new DatalogEngine();
      const vn = vRat(rat(BigInt(n)));
      db.assertFact("dom", [vn]);
      db.assertFact("base", [vn]);
      db.addRule({
        id: "r1",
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
        id: "r2",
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
      const wfsCert = db.emitWfsCert("top", [vn], snap);
      expect(wfsCert).toBeDefined();
      if (wfsCert === undefined) {
        return;
      }
      const world: LogicWorld = {
        baseFacts: wfsCert.baseFacts,
        groundRules: wfsCert.groundRules,
        universe: wfsCert.universe,
      };
      const target = atomKey("top", [vn]);
      const claim: ProofClaim = { tag: "deriv", world, target };
      expect(verifyProof({ tag: "deriv", cert: wfsCert }, claim)).toEqual({
        ok: true,
        truth: BEL_T,
      });
      // Vacuous cert and hole claim always rejected
      expect(verifyProof({ tag: "vacuous" }, claim).truth).toEqual(BEL_U);
      expect(
        verifyProof({ tag: "deriv", cert: wfsCert }, { tag: "hole", name: "h" })
          .truth
      ).toEqual(BEL_U);
      // Forged self-negation paradox world `p <- ~p` is rejected for EVERY cert attempt
      const paradoxWorld: LogicWorld = {
        baseFacts: [],
        universe: ["p"],
        groundRules: [
          { ruleId: "paradox", head: "p", posBody: [], negBody: ["p"] },
        ],
      };
      expect(
        checkWfsCert(
          paradoxWorld,
          {
            baseFacts: [],
            universe: ["p"],
            groundRules: paradoxWorld.groundRules,
            rounds: [],
            finalHi: [],
            finalTree: { tag: "ruleApp", ruleIdx: 0, posSub: [] },
          },
          "p"
        )
      ).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );
});

describe("Layer 2: Primitive 2 (`rup`) CDCL SAT + LRAT Verification", () => {
  it.prop(
    "proves pigeonhole/chain UNSAT with verified LRAT RUP certs and finds exact models for SAT",
    { k: intRange(2, 5), flip: Arbitrary.schema(Schema.Boolean) },
    ({ k, flip }) => {
      // Implication chain: x1 => x2 => ... => xk, plus x1 and ¬xk (UNSAT!)
      const unsatCnf: Clause[] = [[{ v: 1, pos: !flip }]];
      for (let i = 1; i < k; i++) {
        unsatCnf.push([
          { v: i, pos: flip },
          { v: i + 1, pos: !flip },
        ]);
      }
      unsatCnf.push([{ v: k, pos: flip }]);
      const res = solveSat(unsatCnf);
      expect(res.status).toBe("unsat");
      if (res.status === "unsat") {
        expect(checkRupCert(unsatCnf, res.steps)).toBe(true);
        expect(
          checkProof(
            { tag: "rup", steps: res.steps },
            { tag: "rupUnsat", cnf: unsatCnf }
          )
        ).toBe(true);
      }
      // Remove final contradiction -> SAT, and returned model satisfies every clause
      const satCnf: CNF = unsatCnf.slice(0, -1);
      const satRes = solveSat(satCnf);
      expect(satRes.status).toBe("sat");
      if (satRes.status === "sat") {
        for (const cl of satCnf) {
          expect(
            cl.some((l) => {
              const mv = satRes.model.get(l.v);
              return mv !== undefined && (l.pos ? mv : !mv);
            })
          ).toBe(true);
        }
        // Forging RUP steps from unsatCnf onto satCnf must fail
        if (res.status === "unsat") {
          expect(checkRupCert(satCnf, res.steps)).toBe(false);
        }
      }
    },
    { arbitrary: { runs: 30 } }
  );
});

describe("Layer 2: Primitive 3 (`farkas/split`) Exact Q LRA & Integer LIA", () => {
  it.prop(
    "proves real UNSAT with Farkas and integer-only UNSAT with dichotomy split, rejecting split on real domain",
    { b: intRange(0, 6) },
    ({ b }) => {
      // System: 2x <= 2b + 1 AND -2x <= -(2b + 1) => 2x = 2b + 1 (SAT in Q at b + 1/2, UNSAT in Z!)
      const odd = 2 * b + 1;
      const sys: readonly LinIneq[] = [
        makeLinIneq([2], odd),
        makeLinIneq([-2], -odd),
      ];
      const lra = solveLRA(sys);
      expect(lra.status).toBe("sat");
      if (lra.status === "sat") {
        const x = lra.model[0] ?? RAT_ZERO;
        expect(ratCmp(ratMul(rat(2n), x), rat(BigInt(odd)))).toBe(0);
      }
      const lia = solveLIA(sys);
      expect(lia.status).toBe("unsat");
      if (lia.status === "unsat") {
        expect(checkFarkasSplitCert(sys, lia.cert, "int")).toBe(true);
        // Crucial soundness check: integer split cert MUST be rejected on real domain!
        expect(checkFarkasSplitCert(sys, lia.cert, "real")).toBe(false);
      }
      // Pure real UNSAT: x <= b AND -x <= -(b + 1) => 0 <= -1
      const realUnsat: readonly LinIneq[] = [
        makeLinIneq([1], b),
        makeLinIneq([-1], -(b + 1)),
      ];
      const lraUnsat = solveLRA(realUnsat);
      expect(lraUnsat.status).toBe("unsat");
      if (lraUnsat.status === "unsat") {
        expect(checkFarkasSplitCert(realUnsat, lraUnsat.cert, "real")).toBe(
          true
        );
        expect(checkFarkasSplitCert(realUnsat, lraUnsat.cert, "int")).toBe(
          true
        );
        // Negative Farkas weights rejected
        expect(
          checkFarkasSplitCert(
            realUnsat,
            { tag: "farkas", weights: [RAT_NEG_ONE, RAT_ONE] },
            "real"
          )
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 30 } }
  );
});

describe("Layer 2: Primitive 5 (`sos`) Exact Q Multivariate & Quartic SOS", () => {
  it.prop(
    "certifies multivariate quadratic (a*x + b*y + c)^2 + d and univariate quartic (x^2 - k)^2 + d",
    {
      a: intRange(-4, 4),
      b: intRange(-4, 4),
      c: intRange(-4, 4),
      d: intRange(0, 6),
      k: intRange(-3, 3),
    },
    ({ a, b, c, d, k }) => {
      // Multivariate quadratic: (a x + b y + c)^2 + d
      const quad = new Map<string, ReturnType<typeof rat>>();
      const setNz = (key: string, val: bigint) => {
        if (val !== 0n) {
          quad.set(key, rat(val));
        }
      };
      setNz("x:2", BigInt(a * a));
      setNz("y:2", BigInt(b * b));
      setNz(
        monoKey(
          new Map([
            ["x", 1],
            ["y", 1],
          ])
        ),
        BigInt(2 * a * b)
      );
      setNz("x:1", BigInt(2 * a * c));
      setNz("y:1", BigInt(2 * b * c));
      setNz("", BigInt(c * c + d));
      const qRes = solveSOS(quad);
      expect(qRes.status).toBe("proved");
      if (qRes.status === "proved") {
        expect(checkSosCert(quad, qRes.terms)).toBe(true);
        expect(
          checkProof(
            { tag: "sos", terms: qRes.terms },
            { tag: "polyNonneg", poly: quad }
          )
        ).toBe(true);
        // Forging negative coefficient rejected
        expect(
          checkSosCert(quad, [
            { coeff: RAT_NEG_ONE, poly: new Map([["", RAT_ONE]]) },
          ])
        ).toBe(false);
      }

      // Univariate quartic: (x^2 - k)^2 + d = x^4 - 2k x^2 + (k^2 + d)
      const quartic: Poly = new Map([
        ["x:4", RAT_ONE],
        ...(k === 0 ? [] : ([["x:2", rat(BigInt(-2 * k))]] as const)),
        ...(k * k + d === 0 ? [] : ([["", rat(BigInt(k * k + d))]] as const)),
      ]);
      const qtRes = solveSOS(quartic);
      expect(qtRes.status).toBe("proved");
      if (qtRes.status === "proved") {
        expect(checkSosCert(quartic, qtRes.terms)).toBe(true);
      }

      // Indefinite quadratic x^2 - y^2 is NEVER proved non-negative
      const indef: Poly = new Map([
        ["x:2", RAT_ONE],
        ["y:2", RAT_NEG_ONE],
      ]);
      expect(solveSOS(indef).status).toBe("unknown");
    },
    { arbitrary: { runs: 30 } }
  );
});

describe("Layer 2: Primitives 6, 7, 8 & 9 (Temporal Non-Vacuity & Nelson-Oppen DPLL(T))", () => {
  it.prop(
    "enforces seriality on invariant, act ⊆ step on ranking, and stuttering on refinement",
    { n: intRange(1, 5) },
    ({ n }) => {
      // Countdown system s_n -> s_{n-1} -> ... -> s_0 -> s_0
      const states = Array.from({ length: n + 1 }, (_, i) => `s${i}`);
      const step = new Map<string, Set<string>>();
      const act = new Map<string, Set<string>>();
      const rank = new Map<string, bigint>();
      for (let i = 0; i <= n; i++) {
        const next = i > 0 ? `s${i - 1}` : "s0";
        step.set(`s${i}`, new Set([next]));
        if (i > 0) {
          act.set(`s${i}`, new Set([next]));
        }
        rank.set(`s${i}`, BigInt(i));
      }
      const sys: FinSys = { states, init: new Set([`s${n}`]), step };
      const all = new Set(states);
      const goal = new Set(["s0"]);
      // Valid invariant + ranking
      expect(
        checkProof({ tag: "inv", inv: all }, { tag: "invSafe", sys, prop: all })
      ).toBe(true);
      expect(
        checkProof(
          { tag: "ranking", inv: all, rank },
          { tag: "rankLive", sys, goal, act }
        )
      ).toBe(true);
      // Deadlocked system (no outgoing edge from s0) MUST fail serial invariant check!
      const deadStep = new Map(step);
      deadStep.set("s0", new Set());
      const deadSys: FinSys = {
        states,
        init: new Set([`s${n}`]),
        step: deadStep,
      };
      expect(
        checkProof(
          { tag: "inv", inv: all },
          { tag: "invSafe", sys: deadSys, prop: all }
        )
      ).toBe(false);
      // Phantom fair action (act jumps s_n -> s_0 directly when n >= 2, not in step!) MUST fail!
      if (n >= 2) {
        const phantomAct = new Map(act);
        phantomAct.set(`s${n}`, new Set(["s0"]));
        expect(
          checkProof(
            { tag: "ranking", inv: all, rank },
            { tag: "rankLive", sys, goal, act: phantomAct }
          )
        ).toBe(false);
      }
      // Stuttering refinement onto 2-state abstract system {busy -> done, done -> done}
      const abs: FinSys = {
        states: ["busy", "done"],
        init: new Set(["busy"]),
        step: new Map([
          ["busy", new Set(["done"])],
          ["done", new Set(["done"])],
        ]),
      };
      const refMap = new Map<string, string>(
        states.map((s) => [s, s === "s0" ? "done" : "busy"])
      );
      expect(
        checkProof(
          { tag: "refine", map: refMap },
          { tag: "refines", conc: sys, abs }
        )
      ).toBe(true);
      // CombineAnd + CombineCases verify compositionally
      const c1: ProofClaim = { tag: "invSafe", sys, prop: all };
      const c2: ProofClaim = { tag: "refines", conc: sys, abs };
      const p1: ProofCert = { tag: "inv", inv: all };
      const p2: ProofCert = { tag: "refine", map: refMap };
      expect(
        checkProof(
          { tag: "combineAnd", left: p1, right: p2 },
          { tag: "conj", left: c1, right: c2 }
        )
      ).toBe(true);
      expect(
        checkProof(
          { tag: "combineCases", onFalse: p1, onTrue: p2 },
          { tag: "cases", onFalse: c1, onTrue: c2 }
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "solves Nelson-Oppen LIA + EUF cross-theory UNSAT (x <= y /\\ y <= x /\\ f(x) != f(y)) with verified DPLL(T) proof",
    { offset: intRange(0, 5) },
    ({ offset }) => {
      // x - y <= 0, y - x <= 0, f(x) != f(y), and x <= offset (ensures non-trivial arith)
      const xTerm = sharedVarTerm("x");
      const yTerm = sharedVarTerm("y");
      const atoms = new Map([
        [1, makeIntLinAtom([RAT_ONE, RAT_NEG_ONE], RAT_ZERO)], // x - y <= 0
        [2, makeIntLinAtom([RAT_NEG_ONE, RAT_ONE], RAT_ZERO)], // y - x <= 0
        [3, makeEqAtom(ftApp("f", [xTerm]), ftApp("f", [yTerm]))], // f(x) = f(y)
        [4, makeIntLinAtom([RAT_ONE, RAT_ZERO], rat(BigInt(offset)))], // x <= offset
      ]);
      const cnf: CNF = [
        [{ v: 1, pos: true }],
        [{ v: 2, pos: true }],
        [{ v: 3, pos: false }], // f(x) != f(y)
        [{ v: 4, pos: true }],
      ];
      const res = solveSmt({
        cnf,
        atoms,
        domain: "int",
        sharedVars: new Map([
          ["x", 0],
          ["y", 1],
        ]),
      });
      expect(res.status).toBe("unsat");
      if (res.status === "unsat") {
        expect(checkProof(res.cert, res.claim)).toBe(true);
      }

      // Dropping y <= x makes x < y possible -> SAT!
      const satRes = solveSmt({
        cnf: [
          [{ v: 1, pos: true }],
          [{ v: 3, pos: false }],
          [{ v: 4, pos: true }],
        ],
        atoms,
        domain: "int",
        sharedVars: new Map([
          ["x", 0],
          ["y", 1],
        ]),
      });
      expect(satRes.status).toBe("sat");
      if (satRes.status === "sat") {
        const xv = satRes.arithModel[0] ?? RAT_ZERO;
        const yv = satRes.arithModel[1] ?? RAT_ZERO;
        // Since f(x) != f(y) requires x != y and x <= y, model must satisfy x < y!
        expect(ratCmp(ratAdd(xv, RAT_ONE), yv) <= 0).toBe(true);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "solveLIA discharges unbounded GCD-infeasible equations (e.g. g*x - g*y = r) in O(1) via verified linSplit",
    {
      g: intRange(2, 9),
      rem: intRange(1, 7),
      k: intRange(-10, 10),
    },
    ({ g, rem, k }) => {
      const r = rem % g === 0 ? 1 : rem % g;
      const rhs = BigInt(k * g + r);
      const bg = BigInt(g);
      // g*x - g*y <= rhs AND -g*x + g*y <= -rhs (i.e. g*(x - y) = k*g + r with 0 < r < g)
      const sys = [
        { coeffs: [rat(bg), rat(-bg)], rhs: rat(rhs) },
        { coeffs: [rat(-bg), rat(bg)], rhs: rat(-rhs) },
      ];
      const res = solveLIA(sys, 32);
      expect(res.status).toBe("unsat");
      if (res.status === "unsat") {
        expect(res.cert.tag).toBe("linSplit");
        expect(checkFarkasSplitCert(sys, res.cert, "int")).toBe(true);
        // Must NEVER be accepted over real domain (x - y = (k*g+r)/g IS real-satisfiable!)
        expect(checkFarkasSplitCert(sys, res.cert, "real")).toBe(false);
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "verifyWfsWorld rejects omitted ground rules / shrunk universe, and semi-naive join keeps canonical posBody order",
    { n: intRange(1, 20) },
    ({ n }) => {
      const db = new DatalogEngine();
      const vn = vRat(rat(BigInt(n)));
      db.assertFact("p", [vn]);
      db.assertFact("q", [vn]);
      db.addRule({
        id: "join_r",
        head: { rel: "r", args: [{ tag: "var", name: "x" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "p", args: [{ tag: "var", name: "x" }] },
          },
          {
            tag: "pos",
            goal: { rel: "q", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      const rKey = atomKey("r", [vn]);
      const pKey = atomKey("p", [vn]);
      const qKey = atomKey("q", [vn]);
      const snap = db.evaluateWFS();
      const joinInstances = [...snap.groundedByKey.values()].filter(
        (g) => g.ruleId === "join_r" && g.head === rKey
      );
      expect(joinInstances.length).toBe(1);
      expect(joinInstances[0]?.posBody).toEqual([pKey, qKey]);

      const cert = db.emitWfsCert("r", [vn], snap);
      expect(cert).toBeDefined();
      if (cert !== undefined) {
        const activeBase = new Set<string>();
        for (const [k, w] of db.baseFacts) {
          if (w > 0n) {
            activeBase.add(k);
          }
        }
        expect(
          verifyWfsWorld(
            db.rules,
            db.schemas,
            activeBase,
            db.valToTerm,
            {
              baseFacts: cert.baseFacts,
              groundRules: cert.groundRules,
              universe: cert.universe,
            },
            snap
          )
        ).toBe(true);
        // Omitting a ground rule MUST be rejected by verifyWfsWorld!
        expect(
          verifyWfsWorld(
            db.rules,
            db.schemas,
            activeBase,
            db.valToTerm,
            {
              baseFacts: cert.baseFacts,
              groundRules: [],
              universe: cert.universe,
            },
            snap
          )
        ).toBe(false);
        // Dropping an active atom from universe MUST be rejected!
        expect(
          verifyWfsWorld(
            db.rules,
            db.schemas,
            activeBase,
            db.valToTerm,
            {
              baseFacts: cert.baseFacts,
              groundRules: cert.groundRules,
              universe: cert.universe.filter((a) => a !== rKey),
            },
            snap
          )
        ).toBe(false);
      }

      // Risk 2: verifyWfsWorld MUST reject a forged regular ground rule omitting its EGD premise!
      const egdDb = new DatalogEngine();
      egdDb.assertFact("trigger", [vn]);
      egdDb.assertFact("a", [vn]);
      egdDb.addRule({
        id: "mk_sk",
        existsVars: ["s"],
        head: {
          rel: "sk",
          args: [
            { tag: "var", name: "x" },
            { tag: "var", name: "s" },
          ],
        },
        body: [
          { tag: "pos", goal: { rel: "a", args: [{ tag: "var", name: "x" }] } },
        ],
      });
      egdDb.addRule({
        id: "eq_rule",
        egdEq: [
          { tag: "var", name: "s" },
          { tag: "var", name: "x" },
        ],
        body: [
          {
            tag: "pos",
            goal: { rel: "trigger", args: [{ tag: "var", name: "x" }] },
          },
          {
            tag: "pos",
            goal: {
              rel: "sk",
              args: [
                { tag: "var", name: "x" },
                { tag: "var", name: "s" },
              ],
            },
          },
        ],
      });
      egdDb.addRule({
        id: "use_eq",
        head: { rel: "ok", args: [{ tag: "var", name: "x" }] },
        body: [
          {
            tag: "pos",
            goal: {
              rel: "sk",
              args: [
                { tag: "var", name: "x" },
                { tag: "var", name: "s" },
              ],
            },
          },
          {
            tag: "eq",
            left: { tag: "var", name: "s" },
            right: { tag: "var", name: "x" },
          },
        ],
      });
      const egdSnap = egdDb.evaluateWFS();
      const egdCert = egdDb.emitWfsCert("ok", [vn], egdSnap);
      expect(egdCert).toBeDefined();
      if (egdCert !== undefined) {
        const egdBase = new Set<string>();
        for (const [k, w] of egdDb.baseFacts) {
          if (w > 0n) {
            egdBase.add(k);
          }
        }
        const trigKey = atomKey("trigger", [vn]);
        const forgedRules = egdCert.groundRules.map((gr) =>
          gr.ruleId === "use_eq"
            ? { ...gr, posBody: gr.posBody.filter((k) => k !== trigKey) }
            : gr
        );
        expect(
          verifyWfsWorld(
            egdDb.rules,
            egdDb.schemas,
            egdBase,
            egdDb.valToTerm,
            {
              baseFacts: egdCert.baseFacts,
              groundRules: forgedRules,
              universe: egdCert.universe,
            },
            egdSnap
          )
        ).toBe(false);
      }

      // Round-3 Risk 3: verifyWfsWorld MUST reject attributing rule r2's Skolem head to rule r1!
      const skDb = new DatalogEngine();
      skDb.assertFact("a", [vn]);
      skDb.addRule({
        id: "r1",
        existsVars: ["z"],
        head: {
          rel: "p",
          args: [
            { tag: "var", name: "x" },
            { tag: "var", name: "z" },
          ],
        },
        body: [
          { tag: "pos", goal: { rel: "a", args: [{ tag: "var", name: "x" }] } },
        ],
      });
      skDb.addRule({
        id: "r2",
        existsVars: ["z"],
        head: {
          rel: "p",
          args: [
            { tag: "var", name: "x" },
            { tag: "var", name: "z" },
          ],
        },
        body: [
          { tag: "pos", goal: { rel: "a", args: [{ tag: "var", name: "x" }] } },
        ],
      });
      const skSnap = skDb.evaluateWFS();
      const pHeads = [...skSnap.loKeys].filter((k) => k.startsWith("p("));
      expect(pHeads.length).toBe(2);
      const r2Atom = skSnap.atomsByKey.get(
        [...skSnap.groundedByKey.values()].find((gr) => gr.ruleId === "r2")
          ?.head ?? ""
      );
      expect(r2Atom).toBeDefined();
      if (r2Atom !== undefined) {
        const skCert = skDb.emitWfsCert("p", r2Atom.args, skSnap);
        expect(skCert).toBeDefined();
        if (skCert !== undefined) {
          const skBase = new Set<string>([atomKey("a", [vn])]);
          const swappedRules = skCert.groundRules.map((gr) =>
            gr.ruleId === "r2" ? { ...gr, ruleId: "r1" } : gr
          );
          expect(
            verifyWfsWorld(
              skDb.rules,
              skDb.schemas,
              skBase,
              skDb.valToTerm,
              {
                baseFacts: skCert.baseFacts,
                groundRules: swappedRules,
                universe: skCert.universe,
              },
              skSnap
            )
          ).toBe(false);
        }
      }

      // Round-3 Risk 4: maxBaseFacts MUST bound negative-weight tombstones in DatalogEngine.assertFact!
      const tombDb = new DatalogEngine();
      tombDb.maxBaseFacts = 2;
      expect(tombDb.assertFact("t", [vRat(rat(BigInt(n)))], -1n).tag).toBe(
        "ok"
      );
      expect(tombDb.assertFact("t", [vRat(rat(BigInt(n + 1)))], -1n).tag).toBe(
        "ok"
      );
      expect(tombDb.assertFact("t", [vRat(rat(BigInt(n + 2)))], -1n).tag).toBe(
        "err"
      );
      expect(tombDb.baseFacts.size).toBe(2);

      // Round-4 Risk 5: cancelling weight to 0n and retractFact evict entries from atomTable
      expect(tombDb.assertFact("t", [vRat(rat(BigInt(n)))], 1n).tag).toBe("ok");
      expect(
        tombDb
          .evaluateWFS()
          .atomsByKey.has(atomKey("t", [vRat(rat(BigInt(n)))]))
      ).toBe(false);
      tombDb.retractFact("t", [vRat(rat(BigInt(n + 1)))]);
      expect(tombDb.evaluateWFS().atomsByKey.size).toBe(0);

      // Round-4 Blocker 1: congruent Skolem reuse records EGD causal premises so verifyWfsWorld passes!
      const congSkDb = new DatalogEngine();
      const v1 = vRat(rat(BigInt(n)));
      const v2 = vRat(rat(BigInt(n + 1)));
      congSkDb.assertFact("seed", [v1]);
      congSkDb.assertFact("seed", [v2]);
      congSkDb.addRule({
        id: "mk",
        existsVars: ["u"],
        head: {
          rel: "has",
          args: [
            { tag: "var", name: "x" },
            { tag: "var", name: "u" },
          ],
        },
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "var", name: "x" }] },
          },
        ],
      });
      congSkDb.addRule({
        id: "egd1",
        egdEq: [
          { tag: "var", name: "u" },
          { tag: "var", name: "v" },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "has",
              args: [
                { tag: "val", value: v1 },
                { tag: "var", name: "u" },
              ],
            },
          },
          {
            tag: "pos",
            goal: {
              rel: "has",
              args: [
                { tag: "val", value: v2 },
                { tag: "var", name: "v" },
              ],
            },
          },
        ],
      });
      congSkDb.addRule({
        id: "r1",
        existsVars: ["z"],
        head: {
          rel: "p",
          args: [
            { tag: "var", name: "u" },
            { tag: "var", name: "z" },
          ],
        },
        body: [
          {
            tag: "pos",
            goal: {
              rel: "has",
              args: [
                { tag: "var", name: "x" },
                { tag: "var", name: "u" },
              ],
            },
          },
        ],
      });
      const congSkSnap = congSkDb.evaluateWFS();
      expect(congSkSnap.converged).toBe(true);
      expect(congSkSnap.inconsistent).toBe(false);
      const congCert = congSkDb.emitWfsCert("seed", [v1], congSkSnap);
      expect(congCert).toBeDefined();
      if (congCert !== undefined) {
        expect(
          verifyWfsWorld(
            congSkDb.rules,
            congSkDb.schemas,
            new Set([atomKey("seed", [v1]), atomKey("seed", [v2])]),
            congSkDb.valToTerm,
            {
              baseFacts: congCert.baseFacts,
              groundRules: congCert.groundRules,
              universe: congCert.universe,
            },
            congSkSnap
          )
        ).toBe(true);
      }

      // Round-5 Blocker 3A: 1-rule FD EGD chain of depth 4 MUST verify in verifyWfsWorld & prove wfs!
      const fdKernel = createKernel();
      const fdRes = fdKernel.eval([
        "begin",
        [
          "fact",
          "link",
          ["quote", { $unknown: 0 }],
          ["quote", { $unknown: 1 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 0 }],
          ["quote", { $unknown: 2 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 1 }],
          ["quote", { $unknown: 3 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 2 }],
          ["quote", { $unknown: 4 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 3 }],
          ["quote", { $unknown: 5 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 4 }],
          ["quote", { $unknown: 6 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 5 }],
          ["quote", { $unknown: 7 }],
        ],
        [
          "fact",
          "link",
          ["quote", { $unknown: 6 }],
          ["quote", { $unknown: 8 }],
        ],
        ["fact", "mark", ["quote", { $unknown: 7 }]],
        [
          "rule",
          "fd",
          ["=", "?y", "?z"],
          ["link", "?x", "?y"],
          ["link", "?x", "?z"],
        ],
        [
          "prove",
          {
            args: ["list", ["quote", { $unknown: 8 }]],
            kind: ["quote", "wfs"],
            rel: ["quote", "mark"],
          },
        ],
      ]);
      expect(fdRes.tag).toBe("ok");
      if (fdRes.tag === "ok" && fdRes.value.tag === "obj") {
        expect(fdRes.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
          { tag: "str", value: "proved" }
        );
      }

      // Round-5 Blocker 3B: existsVars shadowing a body variable MUST verify in verifyWfsWorld & prove wfs!
      const shadowSkKernel = createKernel();
      shadowSkKernel.eval([
        "begin",
        ["fact", "p", n],
        ["rule", "r1", ["exists", ["?x"], ["q", "?x"]], ["p", "?x"]],
      ]);
      const qRows = shadowSkKernel.eval(["query", ["q", "?y"]]);
      expect(qRows.tag).toBe("ok");
      if (
        qRows.tag === "ok" &&
        qRows.value.tag === "arr" &&
        qRows.value.items[0]?.tag === "obj"
      ) {
        const yVal = qRows.value.items[0].fields.find(
          ([fk]) => fk === "?y"
        )?.[1];
        expect(yVal).toBeDefined();
        if (yVal !== undefined) {
          const snap = shadowSkKernel.state.db.evaluateWFS();
          const cert = shadowSkKernel.state.db.emitWfsCert("q", [yVal], snap);
          expect(cert).toBeDefined();
          if (cert !== undefined) {
            expect(
              verifyWfsWorld(
                shadowSkKernel.state.db.rules,
                shadowSkKernel.state.db.schemas,
                new Set([atomKey("p", [vRat(rat(BigInt(n)))])]),
                shadowSkKernel.state.db.valToTerm,
                {
                  baseFacts: cert.baseFacts,
                  groundRules: cert.groundRules,
                  universe: cert.universe,
                },
                snap
              )
            ).toBe(true);
          }
        }
      }

      // Round-6 Blocker 3: negative-weight Z-set tombstone MUST NOT break `prove wfs` / `verifyWfsWorld`!
      const tombProve = createKernel();
      tombProve.state.db.assertFact("ghost", [vRat(rat(BigInt(n)))], -1n);
      tombProve.state.db.assertFact("real", [vRat(rat(BigInt(n)))], 1n);
      const tombRes = tombProve.eval([
        "prove",
        ["quote", { args: [n], kind: "wfs", rel: "real" }],
      ]);
      expect(tombRes.tag).toBe("ok");
      if (tombRes.tag === "ok" && tombRes.value.tag === "obj") {
        expect(
          tombRes.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-7 Blocker 2: `$egd_cong` bridges on typed relations preserve Leibniz extensionality
      // (so `p(?x) ∧ not p(?x)` cannot prove contradiction) AND verify cleanly under `prove wfs`,
      // while forged non-`$egd_cong` ground rules violating the schema are still rejected!
      const schemaEgd = createKernel();
      const label = `alice-${n}`;
      const egdInit = schemaEgd.eval([
        "begin",
        ["rel", "seed", ["quote", ["str"]]],
        ["rel", "p", ["quote", ["str"]]],
        ["fact", "seed", ["quote", "k"]],
        ["fact", "p", ["quote", label]],
        ["rule", "mkSk", ["exists", ["?z"], ["sk", "?z"]], ["seed", "?k"]],
        ["rule", "eqSk", ["=", "?z", ["quote", label]], ["sk", "?z"]],
        ["rule", "noContra", ["contra"], ["p", "?x"], ["not", ["p", "?x"]]],
      ]);
      expect(egdInit.tag).toBe("ok");
      const snapEgd = schemaEgd.state.db.evaluateWFS();
      expect(snapEgd.converged).toBe(true);
      expect(schemaEgd.state.db.truthOf("contra", [], snapEgd)).toEqual(BEL_F);
      const pProve = schemaEgd.eval([
        "prove",
        ["quote", { args: [label], kind: "wfs", rel: "p" }],
      ]);
      expect(pProve.tag).toBe("ok");
      if (pProve.tag === "ok" && pProve.value.tag === "obj") {
        expect(
          pProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }
      // Forged non-`$egd_cong` ground rule targeting `p` with an integer MUST still be rejected by verifyWfsWorld:
      const certEgd = schemaEgd.state.db.emitWfsCert(
        "p",
        [{ tag: "str", value: label }],
        snapEgd
      );
      expect(certEgd).toBeDefined();
      if (certEgd !== undefined) {
        const badKey = atomKey("p", [vRat(rat(BigInt(n)))]);
        const forgedSnap = {
          ...snapEgd,
          atomsByKey: new Map(snapEgd.atomsByKey).set(badKey, {
            args: [vRat(rat(BigInt(n)))],
            rel: "p",
          }),
        };
        expect(
          verifyWfsWorld(
            schemaEgd.state.db.rules,
            schemaEgd.state.db.schemas,
            new Set([
              atomKey("seed", [{ tag: "str", value: "k" }]),
              atomKey("p", [{ tag: "str", value: label }]),
            ]),
            schemaEgd.state.db.valToTerm,
            {
              baseFacts: certEgd.baseFacts,
              groundRules: [
                ...certEgd.groundRules,
                {
                  head: badKey,
                  negBody: [],
                  posBody: [atomKey("p", [{ tag: "str", value: label }])],
                  ruleId: "mkSk",
                },
              ],
              universe: [...certEgd.universe, badKey],
            },
            forgedSnap
          )
        ).toBe(false);
        // Round-8 Blocker 3: forged self-loop `$egd_cong` ground rule (a <- a) MUST also be rejected!
        expect(
          verifyWfsWorld(
            schemaEgd.state.db.rules,
            schemaEgd.state.db.schemas,
            new Set([
              atomKey("seed", [{ tag: "str", value: "k" }]),
              atomKey("p", [{ tag: "str", value: label }]),
            ]),
            schemaEgd.state.db.valToTerm,
            {
              baseFacts: certEgd.baseFacts,
              groundRules: [
                ...certEgd.groundRules,
                {
                  head: atomKey("p", [{ tag: "str", value: label }]),
                  negBody: [],
                  posBody: [atomKey("p", [{ tag: "str", value: label }])],
                  ruleId: "$egd_cong",
                },
              ],
              universe: certEgd.universe,
            },
            snapEgd
          )
        ).toBe(false);
      }

      // Round-8 Blocker 3: S-expression `["rule", "$egd_cong", ...]` MUST be rejected as reserved,
      // and direct TS `db.addRule({ id: "$egd_cong", ... })` MUST NOT poison `prove wfs` across the DB!
      const reservedRuleK = createKernel();
      expect(
        reservedRuleK.eval(["rule", "$egd_cong", ["b", "?x"], ["a", "?x"]]).tag
      ).toBe("err");
      const directRuleK = createKernel();
      directRuleK.eval(["fact", "a", n]);
      directRuleK.state.db.addRule({
        body: [
          {
            goal: { args: [{ name: "?x", tag: "var" }], rel: "a" },
            tag: "pos",
          },
        ],
        head: { args: [{ name: "?x", tag: "var" }], rel: "b" },
        id: "$egd_cong",
      });
      for (const rel of ["a", "b"]) {
        const res = directRuleK.eval([
          "prove",
          ["quote", { args: [n], kind: "wfs", rel }],
        ]);
        expect(res.tag).toBe("ok");
        if (res.tag === "ok" && res.value.tag === "obj") {
          expect(res.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
            { tag: "str", value: "proved" }
          );
        }
      }

      // Round-9 Blocker 3: congruence-aware schema fitting on typed relations (`tc` + rule-order-invariant `copy`),
      // while still rejecting un-equated Skolems, wrong-type-equated Skolems, and rigid ill-typed constants!
      const tcK = createKernel();
      const tcRes = tcK.eval([
        "begin",
        ["rel", "edge", ["quote", ["int", "int"]]],
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "edge", n, n + 1],
        ["fact", "edge", n + 1, n + 2],
        ["fact", "seed", ["quote", "k"]],
        // Declare `copy` BEFORE `eqSk` to verify rule-order invariance!
        ["rule", "copy", ["out", "?s"], ["box", "?s"]],
        ["rule", "mkSk", ["exists", ["?s"], ["box", "?s"]], ["seed", "?k"]],
        ["rule", "eqSk", ["=", "?s", n], ["box", "?s"]],
        [
          "rule",
          "tc",
          ["edge", "?x", "?z"],
          ["edge", "?x", "?y"],
          ["edge", "?y", "?z"],
        ],
        ["query", ["edge", n, n + 2]],
      ]);
      expect(tcRes.tag).toBe("ok");
      if (tcRes.tag === "ok" && tcRes.value.tag === "arr") {
        expect(tcRes.value.items.length).toBe(1);
      }
      for (const claim of [
        { args: [n, n + 2], kind: "wfs", rel: "edge" },
        { args: [n], kind: "wfs", rel: "out" },
      ]) {
        const pr = tcK.eval(["prove", ["quote", claim]]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual({
            tag: "str",
            value: "proved",
          });
        }
      }
      // Un-equated Skolem into typed `int` relation MUST fail schema check:
      const badUnequated = createKernel();
      const badUnequatedRes = badUnequated.eval([
        "begin",
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "seed", ["quote", "k"]],
        ["rule", "mkSk", ["exists", ["?s"], ["box", "?s"]], ["seed", "?k"]],
        ["rule", "bad", ["out", "?s"], ["box", "?s"]],
        ["query", ["out", "?x"]],
      ]);
      expect(badUnequatedRes.tag).toBe("err");
      if (badUnequatedRes.tag === "err") {
        expect(badUnequatedRes.error).toContain("does not fit schema");
      }
      // Skolem equated to WRONG type (`str` into `int`) MUST also fail schema check:
      const badWrongPeer = createKernel();
      const badWrongPeerRes = badWrongPeer.eval([
        "begin",
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "seed", ["quote", "k"]],
        ["rule", "mkSk", ["exists", ["?s"], ["box", "?s"]], ["seed", "?k"]],
        ["rule", "eqStr", ["=", "?s", ["quote", "not-an-int"]], ["box", "?s"]],
        ["rule", "bad", ["out", "?s"], ["box", "?s"]],
        ["query", ["out", "?x"]],
      ]);
      expect(badWrongPeerRes.tag).toBe("err");
      if (badWrongPeerRes.tag === "err") {
        expect(badWrongPeerRes.error).toContain("does not fit schema");
      }

      // Round-10 Blocker 1A & 1B: semi-naive `deltaMap` MUST NOT swallow deferred schema errors on
      // un-equated Skolems OR rigid column mismatches alongside Skolems when unrelated rules advance!
      for (const prog of [
        [
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "seed", n],
          ["rule", "mkOut", ["exists", ["?s"], ["out", "?s"]], ["seed", "?k"]],
          ["rule", "dummyEgd", ["=", "?x", "?x"], ["never", "?x"]],
          ["rule", "step1", ["tick", n], ["seed", n]],
          ["query", ["tick", "?x"]],
        ],
        [
          "begin",
          ["rel", "out", ["quote", ["int", "int"]]],
          ["fact", "seed", n],
          [
            "rule",
            "mkOut",
            ["exists", ["?s"], ["out", "?s", ["quote", "BAD_STR"]]],
            ["seed", "?k"],
          ],
          ["rule", "dummyEgd", ["=", "?x", "?x"], ["never", "?x"]],
          ["rule", "step1", ["tick", n], ["seed", n]],
          ["query", ["tick", "?x"]],
        ],
      ] as const) {
        const res = createKernel().eval(prog);
        expect(res.tag).toBe("err");
        if (res.tag === "err") {
          expect(res.error).toContain("does not fit schema");
        }
      }

      // Round-10 Minor Risk 1: stratified negation + EGD + typed schema converges cleanly and proves WFS!
      const stratEgd = createKernel();
      const stratRes = stratEgd.eval([
        "begin",
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "seed", n],
        ["rule", "mkQ", ["q", n], ["seed", n]],
        ["rule", "mkP", ["p", n], ["not", ["q", n]]],
        ["rule", "mkBox", ["exists", ["?s"], ["box", "?s"]], ["seed", "?k"]],
        ["rule", "eqSk", ["=", "?s", n + 42], ["box", "?s"], ["not", ["p", n]]],
        ["rule", "copy", ["out", "?s"], ["box", "?s"]],
        ["prove", ["quote", { args: [n + 42], kind: "wfs", rel: "out" }]],
      ]);
      expect(stratRes.tag).toBe("ok");
      if (stratRes.tag === "ok" && stratRes.value.tag === "obj") {
        expect(
          stratRes.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-11 Blocker 1A: pure stratified negation excluding untyped bad rows MUST NOT spuriously fail in hi0!
      const stratFilter = createKernel();
      const stratFilterRes = stratFilter.eval([
        "begin",
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "bad_id", 1],
        ["fact", "raw", 1, ["quote", "bad-string"]],
        ["fact", "raw", 2, n + 42],
        ["rule", "mkBad", ["is_bad", "?id"], ["bad_id", "?id"]],
        [
          "rule",
          "copy",
          ["out", "?v"],
          ["raw", "?id", "?v"],
          ["not", ["is_bad", "?id"]],
        ],
        ["query", ["out", "?x"]],
      ]);
      expect(stratFilterRes.tag).toBe("ok");
      if (stratFilterRes.tag === "ok" && stratFilterRes.value.tag === "arr") {
        expect(stratFilterRes.value.items).toEqual([
          {
            fields: [["?x", vRat(rat(BigInt(n + 42)))]],
            tag: "obj",
          },
        ]);
      }
      // Whereas if the bad row is NOT excluded in the converged WFS model, it MUST still fail schema check!
      const stratBad = createKernel().eval([
        "begin",
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "raw", 1, ["quote", "bad-string"]],
        ["rule", "mkBad", ["is_bad", "?id"], ["bad_id", "?id"]],
        [
          "rule",
          "copy",
          ["out", "?v"],
          ["raw", "?id", "?v"],
          ["not", ["is_bad", "?id"]],
        ],
        ["query", ["out", "?x"]],
      ]);
      expect(stratBad.tag).toBe("err");
      if (stratBad.tag === "err") {
        expect(stratBad.error).toContain("does not fit schema");
      }

      // Round-11 Blocker 1B: stratified negation + dead hi0 wrong-type EGD + live eqIntLo1 MUST converge and prove WFS!
      const stratDeadEgd = createKernel();
      const stratDeadRes = stratDeadEgd.eval([
        "begin",
        ["rel", "out", ["quote", ["int"]]],
        ["fact", "seed", n],
        ["rule", "mkQ", ["q", n], ["seed", n]],
        ["rule", "mkP", ["p", n], ["not", ["q", n]]],
        ["rule", "mkBox", ["exists", ["?s"], ["box", "?s"]], ["seed", "?k"]],
        [
          "rule",
          "eqStrHi0",
          ["=", "?s", ["quote", "BAD"]],
          ["box", "?s"],
          ["p", n],
        ],
        [
          "rule",
          "eqIntLo1",
          ["=", "?s", n + 42],
          ["box", "?s"],
          ["not", ["p", n]],
        ],
        ["rule", "mkOut", ["out", "?s"], ["box", "?s"]],
        ["prove", ["quote", { args: [n + 42], kind: "wfs", rel: "out" }]],
      ]);
      expect(stratDeadRes.tag).toBe("ok");
      if (stratDeadRes.tag === "ok" && stratDeadRes.value.tag === "obj") {
        expect(
          stratDeadRes.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-11 Blocker 2: negated schema `["not", "int"]` + Skolem equated to int MUST be rejected
      // (both rule-derived AND base-fact variants), and hole-equated EGD (F2b) MUST NOT leak holes into typed `int`!
      const negSchemaRule = createKernel().eval([
        "begin",
        ["rel", "out", ["quote", [["not", "int"]]]],
        ["fact", "seed", n],
        ["rule", "mkOut", ["exists", ["?s"], ["out", "?s"]], ["seed", "?k"]],
        ["rule", "eqSk", ["=", "?s", n + 42], ["out", "?s"]],
        ["query", ["out", "?x"]],
      ]);
      expect(negSchemaRule.tag).toBe("err");
      if (negSchemaRule.tag === "err") {
        expect(negSchemaRule.error).toContain("does not fit schema");
      }
      const negSchemaBase = createKernel().eval([
        "begin",
        ["rel", "out", ["quote", [["not", "int"]]]],
        ["fact", "out", ["quote", { $unknown: 7 }]],
        ["rule", "eqSk", ["=", "?s", n + 42], ["out", "?s"]],
        ["query", ["out", "?x"]],
      ]);
      expect(negSchemaBase.tag).toBe("err");
      if (negSchemaBase.tag === "err") {
        expect(negSchemaBase.error).toContain("does not fit schema");
      }
      const holeEgdK = createKernel();
      expect(
        holeEgdK.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "out", n + 42],
          ["fact", "box", ["hole", "h"]],
          ["rule", "eqH", ["=", "?x", n + 42], ["box", "?x"]],
          [
            "rule",
            "contra",
            ["contradiction", 1],
            ["out", ["hole", "h"]],
            ["not", ["out", ["hole", "h"]]],
          ],
        ]).tag
      ).toBe("ok");
      const holeEgdSnap = holeEgdK.state.db.evaluateWFS();
      expect(holeEgdSnap.converged).toBe(false);
      expect(holeEgdSnap.steering?.tag).toBe("err");
      if (holeEgdSnap.steering?.tag === "err") {
        expect(holeEgdSnap.steering.error).toContain("does not fit schema");
      }
      expect(
        holeEgdK.eval([
          "prove",
          ["quote", { args: [1], kind: "wfs", rel: "contradiction" }],
        ]).tag
      ).toBe("err");
      // Untyped control: without `rel out`, `out(hole("h"))` is materialized by `$egd_cong`,
      // so `not out(hole("h"))` is blocked and `contradiction(1)` is `BEL_F`!
      const untypedHoleK = createKernel();
      expect(
        untypedHoleK.eval([
          "begin",
          ["fact", "out", n + 42],
          ["fact", "box", ["hole", "h"]],
          ["rule", "eqH", ["=", "?x", n + 42], ["box", "?x"]],
          [
            "rule",
            "contra",
            ["contradiction", 1],
            ["out", ["hole", "h"]],
            ["not", ["out", ["hole", "h"]]],
          ],
        ]).tag
      ).toBe("ok");
      const untypedHoleSnap = untypedHoleK.state.db.evaluateWFS();
      expect(untypedHoleSnap.converged).toBe(true);
      expect(
        untypedHoleK.state.db.truthOf(
          "contradiction",
          [vRat(rat(1n))],
          untypedHoleSnap
        )
      ).toEqual(BEL_F);

      // Round-12 Blocker 1A/1B/1C: `materializeCongruenceBridges` MUST NOT early-return and break `T_P` antitonicity!
      const anti1A = createKernel();
      expect(
        anti1A.eval([
          "begin",
          ["rel", "typed", ["quote", [["not", "int"]]]],
          ["fact", "p", 1],
          ["fact", "q", 1],
          ["fact", "block", 1],
          ["rule", "r_sk1", ["exists", ["?s"], ["typed", "?s"]], ["p", "?x"]],
          [
            "rule",
            "r_dead_egd",
            ["=", "?s", n + 42],
            ["typed", "?s"],
            ["not", ["block", 1]],
          ],
          ["rule", "r_sk2", ["exists", ["?t"], ["other", "?t"]], ["q", "?x"]],
          [
            "rule",
            "r_live_egd",
            ["=", "?t", n + 10],
            ["other", "?t"],
            ["not", ["bad", 1]],
          ],
          ["rule", "r_bad", ["bad", 1], ["not", ["other", n + 10]]],
        ]).tag
      ).toBe("ok");
      const snap1A = anti1A.state.db.evaluateWFS();
      expect(snap1A.converged).toBe(true);
      expect(anti1A.state.db.truthOf("bad", [vRat(rat(1n))], snap1A)).toEqual(
        BEL_U
      );
      expect(
        anti1A.state.db.truthOf("other", [vRat(rat(BigInt(n + 10)))], snap1A)
      ).toEqual(BEL_U);
      const prove1A = anti1A.eval([
        "prove",
        ["quote", { args: [1], kind: "wfs", rel: "bad" }],
      ]);
      expect(prove1A.tag).toBe("ok");
      if (prove1A.tag === "ok" && prove1A.value.tag === "obj") {
        expect(
          prove1A.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "unproved" });
      }
      // 1B & 1C: stratified acyclic + 3-cycle with dead EGD MUST converge cleanly AND prove WFS!
      const anti1C = createKernel();
      expect(
        anti1C.eval([
          "begin",
          ["rel", "typed", ["quote", [["not", "int"]]]],
          ["fact", "p", 1],
          ["fact", "q", 1],
          ["rule", "r_sk1", ["exists", ["?s"], ["typed", "?s"]], ["p", "?x"]],
          [
            "rule",
            "r_dead_egd",
            ["=", "?s", n + 42],
            ["typed", "?s"],
            ["not", ["block", 1]],
          ],
          ["rule", "r_sk2", ["exists", ["?t"], ["other", "?t"]], ["q", "?x"]],
          ["rule", "r_live_egd", ["=", "?t", n + 10], ["other", "?t"]],
          ["rule", "r_nope", ["nope", 1], ["not", ["other", n + 10]]],
          ["rule", "r_block", ["block", 1], ["not", ["nope", 1]]],
        ]).tag
      ).toBe("ok");
      const snap1C = anti1C.state.db.evaluateWFS();
      expect(snap1C.converged).toBe(true);
      expect(
        anti1C.state.db.truthOf("other", [vRat(rat(BigInt(n + 10)))], snap1C)
      ).toEqual(BEL_T);
      expect(anti1C.state.db.truthOf("nope", [vRat(rat(1n))], snap1C)).toEqual(
        BEL_F
      );
      expect(anti1C.state.db.truthOf("block", [vRat(rat(1n))], snap1C)).toEqual(
        BEL_T
      );
      const prove1C = anti1C.eval([
        "prove",
        ["quote", { args: [n + 10], kind: "wfs", rel: "other" }],
      ]);
      expect(prove1C.tag).toBe("ok");
      if (prove1C.tag === "ok" && prove1C.value.tag === "obj") {
        expect(
          prove1C.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-12 Blocker 2A & 2B: `checkRowFitsCong` MUST preserve `T_P` antitonicity in `hi` passes!
      const anti2A = createKernel();
      expect(
        anti2A.eval([
          "begin",
          ["rel", "out", ["quote", [["not", "int"]]]],
          ["fact", "seed", 1],
          ["fact", "block", 1],
          ["rule", "mkBox", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          [
            "rule",
            "deadEgd",
            ["=", "?s", n + 42],
            ["sbox", "?s"],
            ["not", ["block", 1]],
          ],
          ["rule", "mkOut", ["out", "?s"], ["sbox", "?s"], ["not", ["bad", 1]]],
          ["rule", "mkOk", ["out_ok", 1], ["out", "?s"]],
          ["rule", "mkBad", ["bad", 1], ["not", ["out_ok", 1]]],
        ]).tag
      ).toBe("ok");
      const snap2A = anti2A.state.db.evaluateWFS();
      expect(snap2A.converged).toBe(true);
      expect(anti2A.state.db.truthOf("bad", [vRat(rat(1n))], snap2A)).toEqual(
        BEL_U
      );
      expect(
        anti2A.state.db.truthOf("out_ok", [vRat(rat(1n))], snap2A)
      ).toEqual(BEL_U);

      // Round-14 Blocker 2: deriving a hole into a typed relation MUST fail closed identically
      // regardless of rule ordering (`eqH` before `mkOut`, `mkOut` before `eqH`) or unrelated negation!
      for (const prog of [
        [
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "eqH", ["=", "?h", n + 42], ["hbox", "?h"]],
          ["rule", "mkOut", ["out", "?h"], ["hbox", "?h"]],
        ],
        [
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "mkOut", ["out", "?h"], ["hbox", "?h"]],
          ["rule", "eqH", ["=", "?h", n + 42], ["hbox", "?h"]],
        ],
        [
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "mkOut", ["out", "?h"], ["hbox", "?h"]],
          ["rule", "eqH", ["=", "?h", n + 42], ["hbox", "?h"]],
          ["rule", "unrelated", ["u", 1], ["not", ["never", 1]]],
        ],
      ] as const) {
        const kOrd = createKernel();
        expect(kOrd.eval(prog).tag).toBe("ok");
        const sOrd = kOrd.state.db.evaluateWFS();
        expect(sOrd.converged).toBe(false);
        expect(sOrd.steering?.tag).toBe("err");
        if (sOrd.steering?.tag === "err") {
          expect(sOrd.steering.error).toContain("does not fit schema");
        }
      }

      // Round-14 Blocker 3: equated hole on col 0 MUST NOT mask a live `["not", "int"]`
      // peer violation on col 1 — BOTH `["hole", "h"]` and EGD-equal concrete `n + 42` fail closed!
      for (const col0 of [["hole", "h"], n + 42] as const) {
        const kMask = createKernel();
        expect(
          kMask.eval([
            "begin",
            ["rel", "out", ["quote", ["int", ["not", "int"]]]],
            ["fact", "seed", 1],
            ["fact", "hbox", ["hole", "h"]],
            [
              "rule",
              "mkSk",
              ["exists", ["?s"], ["sbox", "?s"]],
              ["seed", "?x"],
            ],
            ["rule", "eqH", ["=", "?h", n + 42], ["hbox", "?h"]],
            ["rule", "eqS", ["=", "?s", n + 99], ["sbox", "?s"]],
            [
              "rule",
              "mkOut",
              ["out", col0, "?s"],
              ["sbox", "?s"],
              ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
            ],
          ]).tag
        ).toBe("ok");
        const sMask = kMask.state.db.evaluateWFS();
        expect(sMask.converged).toBe(false);
        expect(sMask.steering?.tag).toBe("err");
        if (sMask.steering?.tag === "err") {
          expect(sMask.steering.error).toContain("does not fit schema");
        }
      }

      // Round-13 Blocker 1: transient hi0 dead-EGD `$egd_cong` ground rules MUST verify in `verifyWfsWorld` / `prove wfs`,
      // while forged `$egd_cong` rules inserting a violating concrete int into `["not", "int"]` MUST still be rejected!
      const deadCongK = createKernel();
      expect(
        deadCongK.eval([
          "begin",
          ["rel", "out", ["quote", [["not", "int"]]]],
          ["fact", "p", 1],
          ["fact", "q", 1],
          ["rule", "r_sk1", ["exists", ["?s"], ["out", "?s"]], ["p", "?x"]],
          ["rule", "r_sk2", ["exists", ["?t"], ["box", "?t"]], ["q", "?x"]],
          ["rule", "r_eq_sk", ["=", "?s", "?t"], ["out", "?s"], ["box", "?t"]],
          [
            "rule",
            "r_dead_egd",
            ["=", "?s", n + 42],
            ["out", "?s"],
            ["not", ["block", 1]],
          ],
          ["rule", "r_block", ["block", 1], ["p", "?x"]],
        ]).tag
      ).toBe("ok");
      const deadCongSnap = deadCongK.state.db.evaluateWFS();
      expect(deadCongSnap.converged).toBe(true);
      expect(
        deadCongK.state.db.truthOf("p", [vRat(rat(1n))], deadCongSnap)
      ).toEqual(BEL_T);
      expect(
        deadCongK.state.db.truthOf("block", [vRat(rat(1n))], deadCongSnap)
      ).toEqual(BEL_T);
      for (const rel of ["p", "block"] as const) {
        const pr = deadCongK.eval([
          "prove",
          ["quote", { args: [1], kind: "wfs", rel }],
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual({
            tag: "str",
            value: "proved",
          });
        }
      }
      const deadCert = deadCongK.state.db.emitWfsCert(
        "p",
        [vRat(rat(1n))],
        deadCongSnap
      );
      expect(deadCert).toBeDefined();
      const outSkKey = [...deadCongSnap.loKeys].find((k) =>
        k.startsWith("out(")
      );
      expect(outSkKey).toBeDefined();
      if (deadCert !== undefined && outSkKey !== undefined) {
        const blockKey = atomKey("block", [vRat(rat(1n))]);
        expect(
          deadCert.groundRules.some(
            (gr) => gr.ruleId === "$egd_cong" && gr.negBody.includes(blockKey)
          )
        ).toBe(true);
        const badOutKey = atomKey("out", [vRat(rat(BigInt(n + 42)))]);
        const forgedDeadSnap = {
          ...deadCongSnap,
          atomsByKey: new Map(deadCongSnap.atomsByKey).set(badOutKey, {
            args: [vRat(rat(BigInt(n + 42)))],
            rel: "out",
          }),
        };
        expect(
          verifyWfsWorld(
            deadCongK.state.db.rules,
            deadCongK.state.db.schemas,
            new Set([
              atomKey("p", [vRat(rat(1n))]),
              atomKey("q", [vRat(rat(1n))]),
            ]),
            deadCongK.state.db.valToTerm,
            {
              baseFacts: deadCert.baseFacts,
              groundRules: [
                ...deadCert.groundRules,
                {
                  head: badOutKey,
                  negBody: [atomKey("block", [vRat(rat(1n))])],
                  posBody: [outSkKey],
                  ruleId: "$egd_cong",
                },
              ],
              universe: [...deadCert.universe, badOutKey],
            },
            forgedDeadSnap
          )
        ).toBe(false);
      }

      // Multi-column Skolem+EGD order-independence: `mkOut` declared BEFORE `eq1`/`eq2` fails when
      // col 1 is un-equated, and converges + proves WFS cleanly once both Skolems fit `["int", "int"]`!
      const multiSkK = createKernel();
      expect(
        multiSkK.eval([
          "begin",
          ["rel", "out", ["quote", ["int", "int"]]],
          ["fact", "seed", 1],
          [
            "rule",
            "mkOut",
            ["out", "?s1", "?s2"],
            ["b1", "?s1"],
            ["b2", "?s2"],
          ],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", "?x"]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", "?x"]],
          ["rule", "eq1", ["=", "?s1", n + 42], ["b1", "?s1"]],
        ]).tag
      ).toBe("ok");
      const badMultiSnap = multiSkK.state.db.evaluateWFS();
      expect(badMultiSnap.converged).toBe(false);
      expect(badMultiSnap.steering?.tag).toBe("err");
      if (badMultiSnap.steering?.tag === "err") {
        expect(badMultiSnap.steering.error).toContain("does not fit schema");
      }
      expect(
        multiSkK.eval(["rule", "eq2", ["=", "?s2", n + 99], ["b2", "?s2"]]).tag
      ).toBe("ok");
      const goodMultiSnap = multiSkK.state.db.evaluateWFS();
      expect(goodMultiSnap.converged).toBe(true);
      expect(goodMultiSnap.steering).toBeUndefined();
      const multiProve = multiSkK.eval([
        "prove",
        ["quote", { args: [n + 42, n + 99], kind: "wfs", rel: "out" }],
      ]);
      expect(multiProve.tag).toBe("ok");
      if (multiProve.tag === "ok" && multiProve.value.tag === "obj") {
        expect(
          multiProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-15 Blocker 1: `gKey` and `groundRuleSignature` MUST NOT collide under `|` or `,`
      // delimiter injection in ruleIds / relation names! Both pipe and comma exploits must prove valid
      // `BEL_T` atoms AND reject forged `BEL_F` worlds in `verifyWfsWorld`!
      const pipeK = createKernel();
      expect(
        pipeK.eval([
          "begin",
          ["fact", "c"],
          ["fact", "x"],
          ["rule", "r|a()", ["b"], ["c"], ["not", ["d"]]],
          ["rule", "r", ["a"], ["b"], ["not", ["c()|d"]]],
          ["rule", "win", ["fake"], ["x"], ["not", ["a"]]],
        ]).tag
      ).toBe("ok");
      const pipeSnap = pipeK.state.db.evaluateWFS();
      expect(pipeSnap.converged).toBe(true);
      expect(pipeK.state.db.truthOf("a", [], pipeSnap)).toEqual(BEL_T);
      expect(pipeK.state.db.truthOf("fake", [], pipeSnap)).toEqual(BEL_F);
      for (const rel of ["a", "b"] as const) {
        const pr = pipeK.eval([
          "prove",
          ["quote", { args: [], kind: "wfs", rel }],
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual({
            tag: "str",
            value: "proved",
          });
        }
      }
      const pipeCert = pipeK.state.db.emitWfsCert("a", [], pipeSnap);
      expect(pipeCert).toBeDefined();
      if (pipeCert !== undefined) {
        const droppedARule = pipeCert.groundRules.filter(
          (gr) => gr.head !== atomKey("a", [])
        );
        expect(droppedARule.length).toBeLessThan(pipeCert.groundRules.length);
        expect(
          verifyWfsWorld(
            pipeK.state.db.rules,
            pipeK.state.db.schemas,
            new Set([atomKey("c", []), atomKey("x", [])]),
            pipeK.state.db.valToTerm,
            {
              baseFacts: pipeCert.baseFacts,
              groundRules: droppedARule,
              universe: pipeCert.universe,
            },
            pipeSnap
          )
        ).toBe(false);
      }

      const commaK = createKernel();
      expect(
        commaK.eval([
          "begin",
          ["fact", "p"],
          ["fact", "b"],
          ["rule", "r", ["a"], ["p"], ["not", ["b"]], ["not", ["c"]]],
          ["rule", "r", ["a"], ["p"], ["not", ["b(),c"]]],
          ["rule", "win", ["fake"], ["p"], ["not", ["a"]]],
        ]).tag
      ).toBe("ok");
      const commaSnap = commaK.state.db.evaluateWFS();
      expect(commaSnap.converged).toBe(true);
      expect(commaK.state.db.truthOf("a", [], commaSnap)).toEqual(BEL_T);
      expect(commaK.state.db.truthOf("fake", [], commaSnap)).toEqual(BEL_F);
      const commaProve = commaK.eval([
        "prove",
        ["quote", { args: [], kind: "wfs", rel: "a" }],
      ]);
      expect(commaProve.tag).toBe("ok");
      if (commaProve.tag === "ok" && commaProve.value.tag === "obj") {
        expect(
          commaProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }
      const commaCert = commaK.state.db.emitWfsCert("a", [], commaSnap);
      expect(commaCert).toBeDefined();
      if (commaCert !== undefined) {
        const onlyDeadARule = commaCert.groundRules.filter(
          (gr) =>
            !(
              gr.head === atomKey("a", []) &&
              gr.negBody.includes(atomKey("b(),c", []))
            )
        );
        expect(onlyDeadARule.length).toBeLessThan(commaCert.groundRules.length);
        expect(
          verifyWfsWorld(
            commaK.state.db.rules,
            commaK.state.db.schemas,
            new Set([atomKey("p", []), atomKey("b", [])]),
            commaK.state.db.valToTerm,
            {
              baseFacts: commaCert.baseFacts,
              groundRules: onlyDeadARule,
              universe: commaCert.universe,
            },
            commaSnap
          )
        ).toBe(false);
      }

      // Round-15 Blocker 2 & Round-16 Blocker 1: nested Skolems inside `arr`/`obj`/`adt` (with canonical
      // schemas and positive controls without `eqS`!) MUST enforce schema peer violations via `findPeerSchemaViolation`!
      for (const [schemaExpr, bindExpr] of [
        [
          ["arr", ["not", "int"]],
          ["list", "?s"],
        ],
        [["obj", { x: ["not", "int"] }], { x: "?s" }],
        [
          ["adt", "Wrap", ["not", "int"]],
          ["adt", "Wrap", "?s"],
        ],
      ] as const) {
        const compCtrl = createKernel();
        expect(
          compCtrl.eval([
            "begin",
            ["rel", "out", ["quote", [schemaExpr]]],
            ["fact", "seed", 1],
            [
              "rule",
              "mkSk",
              ["exists", ["?s"], ["sbox", "?s"]],
              ["seed", "?x"],
            ],
            [
              "rule",
              "mkOut",
              ["out", "?a"],
              ["sbox", "?s"],
              ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
              ["bind", "?a", bindExpr],
            ],
          ]).tag
        ).toBe("ok");
        const sCtrl = compCtrl.state.db.evaluateWFS();
        expect(sCtrl.converged).toBe(true);
        expect(sCtrl.steering).toBeUndefined();
        expect(
          compCtrl.eval(["rule", "eqS", ["=", "?s", n + 42], ["sbox", "?s"]])
            .tag
        ).toBe("ok");
        const sComp = compCtrl.state.db.evaluateWFS();
        expect(sComp.converged).toBe(false);
        expect(sComp.steering?.tag).toBe("err");
        if (sComp.steering?.tag === "err") {
          expect(sComp.steering.error).toContain("does not fit schema");
        }
      }
      // Partial-Skolem compound `[?s1, ?s2]` with `?s1 = n + 42` (`?s2` unresolved) hits post-fixpoint `findPeerSchemaViolation`:
      const partCtrl = createKernel();
      expect(
        partCtrl.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", ["not", "int"]]]]],
          ["fact", "seed", 1],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", "?x"]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", "?x"]],
          ["rule", "eq1", ["=", "?s1", n + 42], ["b1", "?s1"]],
          [
            "rule",
            "mkOut",
            ["out", "?a"],
            ["b1", "?s1"],
            ["b2", "?s2"],
            ["when", ["not", ["fits?", "?s1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?s2", ["quote", "int"]]]],
            ["bind", "?a", ["list", "?s1", "?s2"]],
          ],
        ]).tag
      ).toBe("ok");
      const sPart = partCtrl.state.db.evaluateWFS();
      expect(sPart.converged).toBe(false);
      expect(sPart.steering?.tag).toBe("err");
      if (sPart.steering?.tag === "err") {
        expect(sPart.steering.error).toContain("does not fit schema");
      }
      // Equated hole leaked inside `["arr", "any"]` MUST fail closed:
      const compHole = createKernel();
      expect(
        compHole.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "any"]]]],
          ["fact", "seed", 1],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          ["rule", "eqH", ["=", "?s", "?h"], ["sbox", "?s"], ["hbox", "?h"]],
          [
            "rule",
            "mkOut",
            ["out", "?a"],
            ["sbox", "?s"],
            ["when", ["fits?", "?s", ["quote", "any"]]],
            ["bind", "?a", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const sCompHole = compHole.state.db.evaluateWFS();
      expect(sCompHole.converged).toBe(false);
      expect(sCompHole.steering?.tag).toBe("err");
      if (sCompHole.steering?.tag === "err") {
        expect(sCompHole.steering.error).toContain("does not fit schema");
      }
      // Multi-hop Skolem peer (`?s1 = [?s2], ?s2 = n + 42`) violating `["not", ["arr", "int"]]` MUST fail closed:
      const multiHop = createKernel();
      expect(
        multiHop.eval([
          "begin",
          ["rel", "out", ["quote", [["not", ["arr", "int"]]]]],
          ["fact", "seed", 1],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", "?x"]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", "?x"]],
          ["rule", "eq2", ["=", "?s2", n + 42], ["b2", "?s2"]],
          [
            "rule",
            "eq1",
            ["=", "?s1", "?a"],
            ["b1", "?s1"],
            ["b2", "?s2"],
            ["when", ["not", ["fits?", "?s2", ["quote", "int"]]]],
            ["bind", "?a", ["list", "?s2"]],
          ],
          ["rule", "mkOut", ["out", "?s1"], ["b1", "?s1"]],
        ]).tag
      ).toBe("ok");
      const sMultiHop = multiHop.state.db.evaluateWFS();
      expect(sMultiHop.converged).toBe(false);
      expect(sMultiHop.steering?.tag).toBe("err");
      // Valid compound Skolem (`["arr", "int"]`, `?s = n + 42`) converges and proves WFS cleanly:
      const compOk = createKernel();
      expect(
        compOk.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 1],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          ["rule", "eqS", ["=", "?s", n + 42], ["sbox", "?s"]],
          [
            "rule",
            "mkOut",
            ["out", "?a"],
            ["sbox", "?s"],
            ["bind", "?a", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const compOkProve = compOk.eval([
        "prove",
        ["quote", { args: [[n + 42]], kind: "wfs", rel: "out" }],
      ]);
      expect(compOkProve.tag).toBe("ok");
      if (compOkProve.tag === "ok" && compOkProve.value.tag === "obj") {
        expect(
          compOkProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-15 Blocker 3: foreign unbranded `{"$unknown": 99}` MUST NOT spoof DB-minted Skolems
      // (neither direct insertion into `["int"]` nor peer validation bypass on equated Skolem)!
      const foreignDirect = createKernel();
      expect(
        foreignDirect.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          ["rule", "eqU", ["=", "?u", n + 42], ["ubox", "?u"]],
          ["rule", "mkOut", ["out", "?u"], ["ubox", "?u"]],
        ]).tag
      ).toBe("ok");
      const sForeignDirect = foreignDirect.state.db.evaluateWFS();
      expect(sForeignDirect.converged).toBe(false);
      expect(sForeignDirect.steering?.tag).toBe("err");
      if (sForeignDirect.steering?.tag === "err") {
        expect(sForeignDirect.steering.error).toContain("does not fit schema");
      }
      const foreignPeer = createKernel();
      expect(
        foreignPeer.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "seed", 1],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          ["rule", "eq1", ["=", "?s", n + 42], ["sbox", "?s"]],
          ["rule", "eq2", ["=", "?s", "?u"], ["sbox", "?s"], ["ubox", "?u"]],
          ["rule", "mkOut", ["out", "?s"], ["sbox", "?s"]],
        ]).tag
      ).toBe("ok");
      const sForeignPeer = foreignPeer.state.db.evaluateWFS();
      expect(sForeignPeer.converged).toBe(false);
      expect(sForeignPeer.steering?.tag).toBe("err");
      if (sForeignPeer.steering?.tag === "err") {
        expect(sForeignPeer.steering.error).toContain("does not fit schema");
      }

      // Round-16 Blocker 2A & Round-17 Blocker 5B: >8-hop Skolem chain to a hole MUST fail closed via
      // `findPeerSchemaViolation` (`"under EGD equivalence"`), NOT via `$egd_cong` hole propagation in `mkOut`!
      const deepChainK = createKernel();
      const deepRules: JsonExpr[] = [
        "begin",
        ["rel", "out", ["quote", ["any"]]],
        ["fact", "seed", 0],
        ["fact", "hbox", ["hole", "h"]],
      ];
      for (let i = 0; i < 10; i++) {
        deepRules.push([
          "rule",
          `mk${i}`,
          ["exists", ["?s"], [`b${i}`, "?s"]],
          ["seed", "?x"],
        ]);
      }
      for (let i = 0; i < 9; i++) {
        deepRules.push([
          "rule",
          `link${i}`,
          ["=", "?a", "?w"],
          [`b${i}`, "?a"],
          [`b${i + 1}`, "?b"],
          [
            "when",
            ["not", ["fits?", "?a", ["quote", ["or", "int", ["arr", "any"]]]]],
          ],
          ["when", ["fits?", "?b", ["quote", "any"]]],
          [
            "when",
            ["not", ["fits?", "?b", ["quote", ["or", "int", ["arr", "any"]]]]],
          ],
          ["bind", "?w", ["list", "?b"]],
        ]);
      }
      deepRules.push(
        ["rule", "eqH", ["=", "?s", "?h"], ["b9", "?s"], ["hbox", "?h"]],
        [
          "rule",
          "mkOut",
          ["out", "?s"],
          ["b0", "?s"],
          ["when", ["fits?", "?s", ["quote", "any"]]],
          [
            "when",
            ["not", ["fits?", "?s", ["quote", ["or", "int", ["arr", "any"]]]]],
          ],
        ]
      );
      expect(deepChainK.eval(deepRules).tag).toBe("ok");
      const sDeep = deepChainK.state.db.evaluateWFS();
      expect(sDeep.converged).toBe(false);
      expect(sDeep.steering?.tag).toBe("err");
      if (sDeep.steering?.tag === "err") {
        expect(sDeep.steering.error).toContain("under EGD equivalence");
      }

      // Round-16 Blocker 2B: cyclic Skolem peer `?s = [?s]` + `?s = n + 42` MUST yield `BEL_C` (inconsistent)!
      const cycK = createKernel();
      expect(
        cycK.eval([
          "begin",
          ["rel", "out", ["quote", [["not", ["arr", ["arr", "int"]]]]]],
          ["fact", "seed", 0],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          ["rule", "eqInt", ["=", "?s", n + 42], ["sbox", "?s"]],
          [
            "rule",
            "eqSelf",
            ["=", "?s", "?a"],
            ["sbox", "?s"],
            [
              "when",
              [
                "not",
                ["fits?", "?s", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            ["bind", "?a", ["list", "?s"]],
          ],
          ["rule", "mkOut", ["out", "?s"], ["sbox", "?s"]],
        ]).tag
      ).toBe("ok");
      const sCyc = cycK.state.db.evaluateWFS();
      expect(sCyc.inconsistent).toBe(true);
      expect(cycK.state.db.truthOf("seed", [vRat(rat(0n))], sCyc)).toEqual(
        BEL_C
      );

      // Round-16 Blocker 3A & 3B: compound EGD `[?s] = ["bad"]` / `[?s] = [hole]` nested in `[[?s]]`
      // MUST fail closed, while valid compound EGD `[?s] = [n + 42]` on `["arr", "int"]` MUST converge & prove!
      const compEgdBad = createKernel();
      expect(
        compEgdBad.eval([
          "begin",
          ["rel", "out", ["quote", [["not", ["arr", ["arr", "str"]]]]]],
          ["fact", "seed", 0],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          [
            "rule",
            "eqComp",
            ["=", "?a", ["quote", ["bad"]]],
            ["sbox", "?s"],
            ["bind", "?a", ["list", "?s"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?outer"],
            ["sbox", "?s"],
            ["bind", "?a", ["list", "?s"]],
            ["bind", "?outer", ["list", "?a"]],
          ],
        ]).tag
      ).toBe("ok");
      const sCompEgdBad = compEgdBad.state.db.evaluateWFS();
      expect(sCompEgdBad.converged).toBe(false);
      expect(sCompEgdBad.steering?.tag).toBe("err");
      const compEgdOk = createKernel();
      expect(
        compEgdOk.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 0],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", "?x"]],
          [
            "rule",
            "eqComp",
            ["=", "?a", ["quote", [n + 42]]],
            ["sbox", "?s"],
            ["bind", "?a", ["list", "?s"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?a"],
            ["sbox", "?s"],
            ["bind", "?a", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const compEgdProve = compEgdOk.eval([
        "prove",
        ["quote", { args: [[n + 42]], kind: "wfs", rel: "out" }],
      ]);
      expect(compEgdProve.tag).toBe("ok");
      if (compEgdProve.tag === "ok" && compEgdProve.value.tag === "obj") {
        expect(
          compEgdProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-16 Blocker 3C: foreign unbranded `{"$unknown": 99}` inside compound `[?u]` MUST NOT bypass
      // schema or hole checks!
      const foreignComp = createKernel();
      expect(
        foreignComp.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", ["not", "str"]]]]],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          ["rule", "eqBad", ["=", "?u", ["quote", "bad"]], ["ubox", "?u"]],
          [
            "rule",
            "mkOut",
            ["out", "?a"],
            ["ubox", "?u"],
            ["when", ["not", ["fits?", "?u", ["quote", "str"]]]],
            ["bind", "?a", ["list", "?u"]],
          ],
        ]).tag
      ).toBe("ok");
      const sForeignComp = foreignComp.state.db.evaluateWFS();
      expect(sForeignComp.converged).toBe(false);
      expect(sForeignComp.steering?.tag).toBe("err");

      // Round-16 Blocker 4: undecided rigid conflict in `hiStep` MUST NOT leak schema-violating atoms
      // into `hi` on a `converged: true` DB, while unconditional `loStep` rigid conflict stays `BEL_C`!
      const hiConflictK = createKernel();
      expect(
        hiConflictK.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "seed", 0],
          ["rule", "ru", ["u"], ["not", ["u"]]],
          ["rule", "c1", ["=", 1, 2], ["seed", 0], ["not", ["u"]]],
          [
            "rule",
            "c2",
            ["=", 1, ["quote", "evil"]],
            ["seed", 0],
            ["not", ["u"]],
          ],
          ["rule", "mkOut", ["out", 1], ["seed", 0], ["not", ["u"]]],
          [
            "rule",
            "mkWin",
            ["win", 1],
            ["seed", 0],
            ["not", ["out", ["quote", "evil"]]],
          ],
        ]).tag
      ).toBe("ok");
      const sHiConf = hiConflictK.state.db.evaluateWFS();
      expect(sHiConf.converged).toBe(false);
      expect(sHiConf.steering?.tag).toBe("err");
      expect(
        sHiConf.hiKeys.has(atomKey("out", [{ tag: "str", value: "evil" }]))
      ).toBe(false);
      const loConflictK = createKernel();
      expect(
        loConflictK.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "out", 1],
          ["rule", "c", ["=", 1, ["quote", "evil"]], ["out", 1]],
        ]).tag
      ).toBe("ok");
      const sLoConf = loConflictK.state.db.evaluateWFS();
      expect(sLoConf.converged).toBe(true);
      expect(sLoConf.inconsistent).toBe(true);
      expect(
        loConflictK.state.db.truthOf("out", [vRat(rat(1n))], sLoConf)
      ).toEqual(BEL_C);

      // Round-17 Blocker 1: undecided `hiStep` rigid conflict MUST NOT mask `findPeerSchemaViolation`
      // (nested equated hole or nested schema violation)!
      const hiMaskHole = createKernel();
      expect(
        hiMaskHole.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "any"]]]],
          ["fact", "seed", 0],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "ru", ["u"], ["not", ["u"]]],
          ["rule", "c1", ["=", 1, 2], ["seed", 0], ["not", ["u"]]],
          ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
          [
            "rule",
            "eqHole",
            ["=", "?s", "?h"],
            ["sbox", "?s"],
            ["hbox", "?h"],
            ["not", ["u"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?a"],
            ["sbox", "?s"],
            ["when", ["fits?", "?s", ["quote", "any"]]],
            ["bind", "?a", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const sHiMaskHole = hiMaskHole.state.db.evaluateWFS();
      expect(sHiMaskHole.converged).toBe(false);
      expect(sHiMaskHole.steering?.tag).toBe("err");
      if (sHiMaskHole.steering?.tag === "err") {
        expect(sHiMaskHole.steering.error).toContain("under EGD equivalence");
      }

      // Round-17 Blocker 2: compound `[?s]`/`{x:?s}`/`Wrap(?s)` equated to incompatible rigid `int`
      // MUST NOT pass `"int"` or `["not", ["arr", "any"]]`!
      for (const [schemaExpr, bindExpr] of [
        ["int", ["list", "?s"]],
        [
          ["not", ["arr", "any"]],
          ["list", "?s"],
        ],
        ["int", { x: "?s" }],
        ["int", ["adt", "Wrap", "?s"]],
      ] as const) {
        const compTag = createKernel();
        expect(
          compTag.eval([
            "begin",
            ["rel", "out", ["quote", [schemaExpr]]],
            ["fact", "seed", 0],
            ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
            [
              "rule",
              "eqComp",
              ["=", "?a", n + 42],
              ["sbox", "?s"],
              ["bind", "?a", bindExpr],
            ],
            [
              "rule",
              "mkOut",
              ["out", "?a"],
              ["sbox", "?s"],
              ["bind", "?a", bindExpr],
            ],
          ]).tag
        ).toBe("ok");
        const sCompTag = compTag.state.db.evaluateWFS();
        expect(sCompTag.inconsistent).toBe(true);
        expect(
          compTag.state.db.truthOf("seed", [vRat(rat(0n))], sCompTag)
        ).toEqual(BEL_C);
      }

      // Round-17 Blocker 3: foreign unbranded `{"$unknown": 99}` inside a compound alongside a DB Skolem
      // (`[?u, ?s]`, `{u: ?u, s: ?s}`, `Pair(?u, ?s)`) MUST NOT pass `["arr"|"obj"|"adt", "int"]` via EGD!
      for (const [schemaExpr, bindExpr] of [
        [
          ["arr", "int"],
          ["list", "?u", "?s"],
        ],
        [["obj", { s: "int", u: "int" }], { s: "?s", u: "?u" }],
        [
          ["adt", "Pair", "int", "int"],
          ["adt", "Pair", "?u", "?s"],
        ],
      ] as const) {
        const mixForeign = createKernel();
        expect(
          mixForeign.eval([
            "begin",
            ["rel", "out", ["quote", [schemaExpr]]],
            ["fact", "seed", 0],
            ["fact", "ubox", ["quote", { $unknown: 99 }]],
            ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
            ["rule", "eqS", ["=", "?s", n + 1], ["sbox", "?s"]],
            ["rule", "eqU", ["=", "?u", n + 2], ["ubox", "?u"]],
            [
              "rule",
              "mkOut",
              ["out", "?a"],
              ["ubox", "?u"],
              ["sbox", "?s"],
              ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
              ["when", ["not", ["fits?", "?u", ["quote", "int"]]]],
              ["bind", "?a", bindExpr],
            ],
          ]).tag
        ).toBe("ok");
        const sMixForeign = mixForeign.state.db.evaluateWFS();
        expect(sMixForeign.converged).toBe(false);
        expect(sMixForeign.steering?.tag).toBe("err");
      }

      // Round-17 Blocker 4: 17 dead EGD peers on `?s` in `out([?s, ?s])` under `["arr", "int"]` MUST NOT
      // hit a cartesian cap and break `T_P` antitonicity (`lo ⊆ hi` and `prove wfs blocked()` succeeds)!
      const fanoutK = createKernel();
      const fanoutRules: JsonExpr[] = [
        "begin",
        ["rel", "out", ["quote", [["arr", "int"]]]],
        ["fact", "seed", 0],
        ["rule", "mkBlocked", ["blocked"], ["seed", 0]],
        ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
        ["rule", "eqInt", ["=", "?s", n + 42], ["sbox", "?s"]],
      ];
      for (let i = 0; i < 17; i++) {
        fanoutRules.push(
          [
            "rule",
            `mkT${i}`,
            ["exists", ["?t"], [`tbox${i}`, "?t"]],
            ["seed", 0],
          ],
          [
            "rule",
            `eqT${i}`,
            ["=", "?s", "?w"],
            ["sbox", "?s"],
            [`tbox${i}`, "?t"],
            ["not", ["blocked"]],
            [
              "when",
              [
                "not",
                ["fits?", "?s", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            ["bind", "?w", ["list", "?t"]],
          ]
        );
      }
      fanoutRules.push(
        [
          "rule",
          "mkOut",
          ["out", "?a"],
          ["sbox", "?s"],
          ["bind", "?a", ["list", "?s", "?s"]],
        ],
        [
          "rule",
          "mkContra",
          ["contra", 1],
          ["sbox", "?s"],
          ["bind", "?a", ["list", "?s", "?s"]],
          ["not", ["out", "?a"]],
        ]
      );
      expect(fanoutK.eval(fanoutRules).tag).toBe("ok");
      const sFanout = fanoutK.state.db.evaluateWFS();
      expect(sFanout.converged).toBe(true);
      expect(
        fanoutK.state.db.truthOf("contra", [vRat(rat(1n))], sFanout)
      ).toEqual(BEL_F);
      const fanoutProve = fanoutK.eval([
        "prove",
        ["quote", { args: [], kind: "wfs", rel: "blocked" }],
      ]);
      expect(fanoutProve.tag).toBe("ok");
      if (fanoutProve.tag === "ok" && fanoutProve.value.tag === "obj") {
        expect(
          fanoutProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-17 Blocker 5A: positive DB with unconditional rigid conflict `1 = "evil"` + typed rule
      // MUST yield `BEL_C` consistently BOTH with AND without unrelated negation!
      for (const extraRule of [
        [],
        [["rule", "unrelated", ["z"], ["not", ["never_exists"]]]],
      ] as const) {
        const posConfK = createKernel();
        expect(
          posConfK.eval([
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "box", 1],
            ["rule", "c", ["=", 1, ["quote", "evil"]], ["box", 1]],
            ["rule", "mk", ["out", "?x"], ["box", "?x"]],
            ...extraRule,
          ]).tag
        ).toBe("ok");
        const sPosConf = posConfK.state.db.evaluateWFS();
        expect(sPosConf.converged).toBe(true);
        expect(sPosConf.inconsistent).toBe(true);
        expect(
          posConfK.state.db.truthOf("out", [vRat(rat(1n))], sPosConf)
        ).toEqual(BEL_C);
      }

      // Round-18 Blocker 1: concrete schema-violating sibling inside a compound (`[?s, "evil"]`,
      // `{ a: ?s, b: "evil" }`, `Pair(?s, "evil")`, `[?s, [1, 2]]`) equated to a same-outer-shape valid
      // peer (direct rule, `$egd_cong` base-fact bridge, non-rigid peer, or cross-Skolem `[?s1, "evil"] = [1, ?s2]`)
      // MUST fail closed, while structurally compatible `[?s1, 1] = [1, ?s2]` converges cleanly!
      for (const [schemaExpr, goodPeer, badBind, okBind] of [
        [
          ["arr", "int"],
          [n + 1, n + 2],
          ["list", "?s", ["quote", "evil"]],
          ["list", "?s", n + 2],
        ],
        [
          ["obj", { a: "int", b: "int" }],
          { a: n + 1, b: n + 2 },
          { a: "?s", b: ["quote", "evil"] },
          { a: "?s", b: n + 2 },
        ],
        [
          ["adt", "Pair", "int", "int"],
          { $adt: "Pair", args: [n + 1, n + 2] },
          ["adt", "Pair", "?s", ["quote", "evil"]],
          ["adt", "Pair", "?s", n + 2],
        ],
        [
          ["arr", "int"],
          [n + 1, n + 2],
          ["list", "?s", ["quote", [1, 2]]],
          ["list", "?s", n + 2],
        ],
      ] as const) {
        // Positive control: structurally compatible sibling (`n + 2`) MUST converge cleanly!
        const compOkCtrl = createKernel();
        expect(
          compOkCtrl.eval([
            "begin",
            ["rel", "out", ["quote", [schemaExpr]]],
            ["fact", "seed", 0],
            ["rule", "mkS", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
            [
              "rule",
              "eqOk",
              ["=", "?ok", ["quote", goodPeer]],
              ["sbox", "?s"],
              ["bind", "?ok", okBind],
            ],
            [
              "rule",
              "mkOut",
              ["out", "?ok"],
              ["sbox", "?s"],
              ["bind", "?ok", okBind],
            ],
          ]).tag
        ).toBe("ok");
        const sOkCtrl = compOkCtrl.state.db.evaluateWFS();
        expect(sOkCtrl.converged).toBe(true);
        expect(sOkCtrl.steering).toBeUndefined();
        // Negative test: concrete mismatched sibling MUST fail closed!
        const compEvil = createKernel();
        expect(
          compEvil.eval([
            "begin",
            ["rel", "out", ["quote", [schemaExpr]]],
            ["fact", "seed", 0],
            ["rule", "mkS", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
            [
              "rule",
              "eqBad",
              ["=", "?bad", ["quote", goodPeer]],
              ["sbox", "?s"],
              ["bind", "?bad", badBind],
            ],
            [
              "rule",
              "mkOut",
              ["out", "?bad"],
              ["sbox", "?s"],
              ["bind", "?bad", badBind],
            ],
          ]).tag
        ).toBe("ok");
        const sEvil = compEvil.state.db.evaluateWFS();
        expect(sEvil.inconsistent).toBe(true);
        expect(
          compEvil.state.db.truthOf("seed", [vRat(rat(0n))], sEvil)
        ).toEqual(BEL_C);
      }
      // Pure `$egd_cong` base-fact bridge `[1, 1] = [?s, "evil"]` MUST yield `BEL_C` (constructor injectivity `1 = "evil"`):
      const baseBridgeEvil = createKernel();
      expect(
        baseBridgeEvil.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "int"]]]],
          ["fact", "out", ["quote", [n + 1, n + 1]]],
          [
            "rule",
            "mkS",
            ["exists", ["?s"], ["sbox", "?s"]],
            ["out", ["quote", [n + 1, n + 1]]],
          ],
          [
            "rule",
            "eq",
            ["=", ["quote", [n + 1, n + 1]], "?bad"],
            ["sbox", "?s"],
            ["bind", "?bad", ["list", "?s", ["quote", "evil"]]],
          ],
        ]).tag
      ).toBe("ok");
      const sBaseBridge = baseBridgeEvil.state.db.evaluateWFS();
      expect(sBaseBridge.inconsistent).toBe(true);
      expect(
        baseBridgeEvil.state.db.emitWfsCert(
          "out",
          [vArr([vRat(rat(BigInt(n + 1))), vRat(rat(BigInt(n + 1)))])],
          sBaseBridge
        )
      ).toBeUndefined();
      // Non-rigid peer drop `[?s1, 1] = [?s2, "evil"]` yields `BEL_C`, AND consistent cross-Skolem `[?s1, "evil"] = [1, ?s2]` fails schema check:
      const nonRigidPeerEvil = createKernel();
      expect(
        nonRigidPeerEvil.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 0],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", 0]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
          ["rule", "eq1", ["=", "?s1", n + 1], ["b1", "?s1"]],
          [
            "rule",
            "eqPair",
            ["=", "?p1", "?p2"],
            ["b1", "?s1"],
            ["b2", "?s2"],
            ["bind", "?p1", ["list", "?s1", n + 1]],
            ["bind", "?p2", ["list", "?s2", ["quote", "evil"]]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?p1"],
            ["b1", "?s1"],
            ["bind", "?p1", ["list", "?s1", n + 1]],
          ],
        ]).tag
      ).toBe("ok");
      const sNonRigidPeer = nonRigidPeerEvil.state.db.evaluateWFS();
      expect(sNonRigidPeer.inconsistent).toBe(true);
      expect(
        nonRigidPeerEvil.state.db.truthOf(
          "seed",
          [vRat(rat(0n))],
          sNonRigidPeer
        )
      ).toEqual(BEL_C);
      const crossSkEvil = createKernel();
      expect(
        crossSkEvil.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", ["not", "str"]]]]],
          ["fact", "seed", 0],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", 0]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
          [
            "rule",
            "eqPair",
            ["=", "?p1", "?p2"],
            ["b1", "?s1"],
            ["b2", "?s2"],
            ["bind", "?p1", ["list", "?s1", ["quote", "evil"]]],
            ["bind", "?p2", ["list", n + 1, "?s2"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?p2"],
            ["b2", "?s2"],
            ["bind", "?p2", ["list", n + 1, "?s2"]],
          ],
        ]).tag
      ).toBe("ok");
      const sCrossSk = crossSkEvil.state.db.evaluateWFS();
      expect(sCrossSk.converged).toBe(false);
      expect(sCrossSk.steering?.tag).toBe("err");

      // Round-18 Blocker 2: semi-naive `deltaMap` MUST preserve rule-body order for `when`/`bind` guards
      // (derived facts match base-fact behavior, and dead WFS rules with empty earlier `pos` never crash)!
      const semiDerived = createKernel();
      const semiDerRes = semiDerived.eval([
        "begin",
        ["fact", "num", n + 1],
        ["fact", "seed", 1],
        ["rule", "mkQBad", ["q", ["quote", "not-a-num"]], ["seed", 1]],
        ["rule", "mkQOk", ["q", n + 1], ["seed", 1]],
        [
          "rule",
          "r",
          ["out", "?x"],
          ["when", ["<", "?x", n + 10]],
          ["num", "?x"],
          ["q", "?x"],
        ],
        ["query", ["out", "?x"]],
      ]);
      expect(semiDerRes.tag).toBe("ok");
      if (semiDerRes.tag === "ok" && semiDerRes.value.tag === "arr") {
        expect(semiDerRes.value.items).toEqual([
          { fields: [["?x", vRat(rat(BigInt(n + 1)))]], tag: "obj" },
        ]);
      }
      const semiDeadWfs = createKernel();
      const semiDeadRes = semiDeadWfs.eval([
        "begin",
        ["fact", "seed", 1],
        ["rule", "mkBlocked", ["blocked"], ["seed", 1]],
        [
          "rule",
          "mkQ",
          ["q", ["quote", "not-a-num"]],
          ["seed", 1],
          ["not", ["blocked"]],
        ],
        [
          "rule",
          "bad",
          ["out", "?x"],
          ["when", ["<", "?y", n + 10]],
          ["p", "?x"],
          ["q", "?y"],
        ],
        ["truth", ["blocked"]],
      ]);
      expect(semiDeadRes.tag).toBe("ok");
      if (semiDeadRes.tag === "ok") {
        expect(semiDeadRes.value).toEqual({ tag: "bel", value: BEL_T });
      }

      // Round-19 Blocker 1: cyclic mutual Skolems (`?s1 = [[?s1]]`, `?s2 = [[?s2]]`, `?s1 = [?s2]`)
      // MUST fail closed via occurs-check with NO stack overflow!
      const cycMutK = createKernel();
      expect(
        cycMutK.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "seed", 0],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", 0]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
          [
            "rule",
            "eq1",
            ["=", "?s1", "?a"],
            ["b1", "?s1"],
            [
              "when",
              [
                "not",
                ["fits?", "?s1", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            ["bind", "?i", ["list", "?s1"]],
            ["bind", "?a", ["list", "?i"]],
          ],
          [
            "rule",
            "eq2",
            ["=", "?s2", "?a"],
            ["b2", "?s2"],
            [
              "when",
              [
                "not",
                ["fits?", "?s2", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            ["bind", "?i", ["list", "?s2"]],
            ["bind", "?a", ["list", "?i"]],
          ],
          [
            "rule",
            "eq12",
            ["=", "?s1", "?a"],
            ["b1", "?s1"],
            ["b2", "?s2"],
            [
              "when",
              [
                "not",
                ["fits?", "?s1", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            [
              "when",
              [
                "not",
                ["fits?", "?s2", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            ["bind", "?a", ["list", "?s2"]],
          ],
          ["rule", "eqInt", ["=", "?s1", n + 42], ["b1", "?s1"]],
          ["rule", "mkOut", ["out", "?s1"], ["b1", "?s1"]],
        ]).tag
      ).toBe("ok");
      const sCycMut = cycMutK.state.db.evaluateWFS();
      expect(sCycMut.inconsistent).toBe(true);
      expect(
        cycMutK.state.db.truthOf("seed", [vRat(rat(0n))], sCycMut)
      ).toEqual(BEL_C);

      // Round-19 Blocker 2: nested `[?s1, ?s1] = [?s2, "evil"]` in `out([[?s1, ?s1]])` MUST yield `BEL_C`,
      // while positive control without `eqPair` converges cleanly!
      const nestDropCtrl = createKernel();
      expect(
        nestDropCtrl.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", ["arr", "int"]]]]],
          ["fact", "seed", 0],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", 0]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
          ["rule", "eq1", ["=", "?s1", n + 1], ["b1", "?s1"]],
          [
            "rule",
            "mkOut",
            ["out", "?w"],
            ["b1", "?s1"],
            ["when", ["not", ["fits?", "?s1", ["quote", "int"]]]],
            ["bind", "?p", ["list", "?s1", "?s1"]],
            ["bind", "?w", ["list", "?p"]],
          ],
        ]).tag
      ).toBe("ok");
      expect(nestDropCtrl.state.db.evaluateWFS().converged).toBe(true);
      expect(
        nestDropCtrl.eval([
          "rule",
          "eqPair",
          ["=", "?p", "?q"],
          ["b1", "?s1"],
          ["b2", "?s2"],
          ["when", ["not", ["fits?", "?s1", ["quote", "int"]]]],
          ["when", ["not", ["fits?", "?s2", ["quote", "int"]]]],
          ["bind", "?p", ["list", "?s1", "?s1"]],
          ["bind", "?q", ["list", "?s2", ["quote", "evil"]]],
        ]).tag
      ).toBe("ok");
      const sNestDrop = nestDropCtrl.state.db.evaluateWFS();
      expect(sNestDrop.inconsistent).toBe(true);
      expect(
        nestDropCtrl.state.db.truthOf("seed", [vRat(rat(0n))], sNestDrop)
      ).toEqual(BEL_C);

      // Round-19 Blocker 3 & Minor Risk 1: single-env Robinson MGU rejects `[?s, n+1] = [n+2, ?s]` (`BEL_C`)
      // and accepts satisfiable flex-flex `[?s1, ?s1] = [n+1, ?s2]`!
      const swapUnsat = createKernel();
      expect(
        swapUnsat.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 0],
          ["rule", "mk1", ["exists", ["?s"], ["b1", "?s"]], ["seed", 0]],
          [
            "rule",
            "eqSwap",
            ["=", "?p", "?q"],
            ["b1", "?s"],
            ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
            ["bind", "?p", ["list", "?s", n + 1]],
            ["bind", "?q", ["list", n + 2, "?s"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?p"],
            ["b1", "?s"],
            ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
            ["bind", "?p", ["list", "?s", n + 1]],
          ],
        ]).tag
      ).toBe("ok");
      const sSwapUnsat = swapUnsat.state.db.evaluateWFS();
      expect(sSwapUnsat.inconsistent).toBe(true);
      expect(
        swapUnsat.state.db.truthOf("seed", [vRat(rat(0n))], sSwapUnsat)
      ).toEqual(BEL_C);
      const flexFlexOk = createKernel();
      expect(
        flexFlexOk.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 0],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", 0]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
          [
            "rule",
            "eqFlex",
            ["=", "?p", "?q"],
            ["b1", "?s1"],
            ["b2", "?s2"],
            ["bind", "?p", ["list", "?s1", "?s1"]],
            ["bind", "?q", ["list", n + 1, "?s2"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?p"],
            ["b1", "?s1"],
            ["bind", "?p", ["list", "?s1", "?s1"]],
          ],
        ]).tag
      ).toBe("ok");
      expect(flexFlexOk.state.db.evaluateWFS().converged).toBe(true);

      // Round-19 Blocker 4: `[?s, n+2] = [?s, {$unknown: 99}]` MUST NOT erase foreign unknown!
      const foreignErase = createKernel();
      expect(
        foreignErase.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", ["arr", "int"]]]]],
          ["fact", "seed", 0],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          ["rule", "mk1", ["exists", ["?s"], ["b1", "?s"]], ["seed", 0]],
          ["rule", "eq1", ["=", "?s", n + 1], ["b1", "?s"]],
          [
            "rule",
            "eqF",
            ["=", "?p", "?q"],
            ["b1", "?s"],
            ["ubox", "?u"],
            ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
            ["bind", "?p", ["list", "?s", n + 2]],
            ["bind", "?q", ["list", "?s", "?u"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?w"],
            ["b1", "?s"],
            ["when", ["not", ["fits?", "?s", ["quote", "int"]]]],
            ["bind", "?p", ["list", "?s", n + 2]],
            ["bind", "?w", ["list", "?p"]],
          ],
        ]).tag
      ).toBe("ok");
      const sForeignErase = foreignErase.state.db.evaluateWFS();
      expect(sForeignErase.converged).toBe(false);
      expect(sForeignErase.steering?.tag).toBe("err");
      if (sForeignErase.steering?.tag === "err") {
        expect(sForeignErase.steering.error).toContain("under EGD equivalence");
      }

      // Round-19 Blocker 5 + structural congruence closure: rigid sub-element EGD peers
      // (`1 = hole`, `1 = {$unknown: 99}` fail schema check; `1 = [?s, "evil"]`, `[1, 1] = [?s, "evil"]`,
      // and `[?s1, 2] = [?s3, "evil"]` on `out([?s1, ?s2])` yield `BEL_C`), while unrelated `2 = hole` converges!
      for (const [kind, prog] of [
        [
          "schema",
          [
            "begin",
            ["rel", "out", ["quote", [["arr", "int"]]]],
            ["fact", "seed", 0],
            ["fact", "hbox", ["hole", "h"]],
            ["rule", "mk1", ["exists", ["?s"], ["b1", "?s"]], ["seed", 0]],
            ["rule", "eqS", ["=", "?s", n + 2], ["b1", "?s"]],
            ["rule", "eqH", ["=", n + 1, "?h"], ["hbox", "?h"]],
            [
              "rule",
              "mkOut",
              ["out", "?p"],
              ["b1", "?s"],
              ["bind", "?p", ["list", "?s", n + 1]],
            ],
          ],
        ],
        [
          "schema",
          [
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "out", n + 1],
            ["fact", "hbox", ["hole", "h"]],
            ["rule", "eqH", ["=", n + 1, "?h"], ["hbox", "?h"]],
          ],
        ],
        [
          "schema",
          [
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "out", n + 1],
            ["fact", "ubox", ["quote", { $unknown: 99 }]],
            ["rule", "eqU", ["=", n + 1, "?u"], ["ubox", "?u"]],
          ],
        ],
        [
          "conflict",
          [
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "out", n + 1],
            ["fact", "seed", 0],
            ["rule", "mk1", ["exists", ["?s"], ["b1", "?s"]], ["seed", 0]],
            [
              "rule",
              "eqE",
              ["=", n + 1, "?p"],
              ["b1", "?s"],
              ["bind", "?p", ["list", "?s", ["quote", "evil"]]],
            ],
          ],
        ],
        [
          "conflict",
          [
            "begin",
            ["rel", "out", ["quote", [["arr", ["arr", "int"]]]]],
            ["fact", "out", ["quote", [[n + 1, n + 1]]]],
            ["fact", "seed", 0],
            ["rule", "mk1", ["exists", ["?s"], ["b1", "?s"]], ["seed", 0]],
            [
              "rule",
              "eqE",
              ["=", ["quote", [n + 1, n + 1]], "?p"],
              ["b1", "?s"],
              ["bind", "?p", ["list", "?s", ["quote", "evil"]]],
            ],
          ],
        ],
        [
          "conflict",
          [
            "begin",
            ["rel", "out", ["quote", [["arr", "int"]]]],
            ["fact", "seed", 0],
            ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", 0]],
            ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
            ["rule", "mk3", ["exists", ["?s3"], ["b3", "?s3"]], ["seed", 0]],
            ["rule", "e1", ["=", "?s1", n + 1], ["b1", "?s1"]],
            ["rule", "e2", ["=", "?s2", n + 2], ["b2", "?s2"]],
            [
              "rule",
              "e3",
              ["=", "?p", "?q"],
              ["b1", "?s1"],
              ["b3", "?s3"],
              ["when", ["not", ["fits?", "?s1", ["quote", "int"]]]],
              ["bind", "?p", ["list", "?s1", n + 2]],
              ["bind", "?q", ["list", "?s3", ["quote", "evil"]]],
            ],
            [
              "rule",
              "mkOut",
              ["out", "?a"],
              ["b1", "?s1"],
              ["b2", "?s2"],
              ["when", ["not", ["fits?", "?s1", ["quote", "int"]]]],
              ["when", ["not", ["fits?", "?s2", ["quote", "int"]]]],
              ["bind", "?a", ["list", "?s1", "?s2"]],
            ],
          ],
        ],
      ] as readonly (readonly ["schema" | "conflict", JsonExpr])[]) {
        const rk = createKernel();
        expect(rk.eval(prog).tag).toBe("ok");
        const sr = rk.state.db.evaluateWFS();
        if (kind === "conflict") {
          expect(sr.inconsistent).toBe(true);
        } else {
          expect(sr.converged).toBe(false);
          expect(sr.steering?.tag).toBe("err");
        }
      }
      const rigidPosCtrl = createKernel();
      expect(
        rigidPosCtrl.eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "out", n + 1],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "eqH", ["=", n + 2, "?h"], ["hbox", "?h"]],
        ]).tag
      ).toBe("ok");
      expect(rigidPosCtrl.state.db.evaluateWFS().converged).toBe(true);

      // Round-19 Blocker 6: `["and", ["arr", "int"], ["arr", "int"]]` AND dead compound peer
      // `[?s, ?s] = [?p, ?p]` with 17 dead `[?t_i]` peers MUST converge with `truth(blocked) === BEL_T`!
      const andFanout = createKernel();
      const andProg: JsonExpr[] = [
        "begin",
        ["rel", "out", ["quote", [["and", ["arr", "int"], ["arr", "int"]]]]],
        ["fact", "seed", 0],
        ["rule", "mkBlocked", ["blocked"], ["seed", 0]],
        ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
        ["rule", "eqInt", ["=", "?s", n + 42], ["sbox", "?s"]],
      ];
      for (let i = 0; i < 17; i++) {
        andProg.push(
          [
            "rule",
            `mkT${i}`,
            ["exists", ["?t"], [`tbox${i}`, "?t"]],
            ["seed", 0],
          ],
          [
            "rule",
            `eqT${i}`,
            ["=", "?s", "?w"],
            ["sbox", "?s"],
            [`tbox${i}`, "?t"],
            ["not", ["blocked"]],
            [
              "when",
              [
                "not",
                ["fits?", "?s", ["quote", ["or", "int", ["arr", "any"]]]],
              ],
            ],
            ["bind", "?w", ["list", "?t"]],
          ]
        );
      }
      andProg.push([
        "rule",
        "mkOut",
        ["out", "?a"],
        ["sbox", "?s"],
        ["bind", "?a", ["list", "?s", "?s"]],
      ]);
      expect(andFanout.eval(andProg).tag).toBe("ok");
      const sAndFanout = andFanout.state.db.evaluateWFS();
      expect(sAndFanout.converged).toBe(true);
      expect(andFanout.state.db.truthOf("blocked", [], sAndFanout)).toEqual(
        BEL_T
      );

      const deadCompFanout = createKernel();
      const deadProg: JsonExpr[] = [
        "begin",
        ["rel", "out", ["quote", [["arr", "int"]]]],
        ["fact", "seed", 0],
        ["rule", "mkBlocked", ["blocked"], ["seed", 0]],
        ["rule", "mkSk", ["exists", ["?s"], ["sbox", "?s"]], ["seed", 0]],
        ["rule", "mkP", ["exists", ["?p"], ["pbox", "?p"]], ["seed", 0]],
      ];
      for (let i = 0; i < 17; i++) {
        deadProg.push(
          [
            "rule",
            `mkT${i}`,
            ["exists", ["?t"], [`tbox${i}`, "?t"]],
            ["seed", 0],
          ],
          [
            "rule",
            `eqT${i}`,
            ["=", "?s", "?w"],
            ["sbox", "?s"],
            [`tbox${i}`, "?t"],
            ["not", ["blocked"]],
            ["bind", "?w", ["list", "?t"]],
          ]
        );
      }
      deadProg.push(
        [
          "rule",
          "eqDead",
          ["=", "?a", "?b"],
          ["sbox", "?s"],
          ["pbox", "?p"],
          ["not", ["blocked"]],
          ["bind", "?a", ["list", "?s", "?s"]],
          ["bind", "?b", ["list", "?p", "?p"]],
        ],
        [
          "rule",
          "mkOut",
          ["out", "?a"],
          ["sbox", "?s"],
          ["not", ["blocked"]],
          ["bind", "?a", ["list", "?s", "?s"]],
        ]
      );
      expect(deadCompFanout.eval(deadProg).tag).toBe("ok");
      const sDeadComp = deadCompFanout.state.db.evaluateWFS();
      expect(sDeadComp.converged).toBe(true);
      expect(deadCompFanout.state.db.truthOf("blocked", [], sDeadComp)).toEqual(
        BEL_T
      );
      const deadCompProve = deadCompFanout.eval([
        "prove",
        ["quote", { args: [], kind: "wfs", rel: "blocked" }],
      ]);
      expect(deadCompProve.tag).toBe("ok");
      if (deadCompProve.tag === "ok" && deadCompProve.value.tag === "obj") {
        expect(
          deadCompProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-20 Blocker 1 & Minor Risk 2: path-compressed `deref` resolves 100-hop chains across
      // 200-wide compounds cleanly, `verifyStrictArg` fails closed on `evNorm === undefined` budget
      // exhaustion, and `createValUnifier` uses first-write-wins `obj` duplicate-key semantics!
      const skTerm = (v: Val) =>
        v.tag === "unknown" ? ftSkolem(`r${v.id}`, []) : ftConst(v);
      const chainSks = Array.from({ length: 100 }, (_, i) =>
        vSkolem(i + 1, `c${i}`)
      );
      const uChain = createValUnifier(skTerm);
      for (let i = 0; i < 99; i++) {
        expect(uChain.unify(chainSks[i] as Val, chainSks[i + 1] as Val)).toBe(
          "ok"
        );
      }
      expect(uChain.unify(chainSks[99] as Val, vRat(rat(BigInt(n + 1))))).toBe(
        "ok"
      );
      const wideRes = uChain.apply(
        vArr(Array.from({ length: 200 }, () => chainSks[0] as Val))
      );
      expect(wideRes?.tag === "arr" && wideRes.items.length === 200).toBe(true);
      const budCong = new CongruenceEngine();
      const bSk = vSkolem(1, "b0");
      budCong.assertEq(skTerm(bSk), ftConst(vRat(rat(BigInt(n + 1)))));
      const hugeEv = vArr(Array.from({ length: 5000 }, () => bSk));
      const hugeBad = vArr(Array.from({ length: 5000 }, () => vStr("evil")));
      budCong.assertEq(ftConst(hugeEv), ftConst(hugeBad));
      expect(
        checkRowFitsCong(
          [bSk],
          [{ tag: "any" }],
          budCong,
          [bSk, vRat(rat(BigInt(n + 1))), hugeEv, hugeBad],
          skTerm,
          true
        )
      ).toBe("fail");
      const dupObj: Val = {
        tag: "obj",
        fields: [
          ["a", vRat(rat(BigInt(n + 1)))],
          ["a", vStr("ignored")],
        ],
      };
      expect(
        createValUnifier(skTerm).unify(dupObj, {
          tag: "obj",
          fields: [["a", vRat(rat(BigInt(n + 1)))]],
        })
      ).toBe("ok");
      expect(
        createValUnifier(skTerm).unify(dupObj, {
          tag: "obj",
          fields: [["a", vStr("ignored")]],
        })
      ).toBe("conflict");

      // Round-20 Blocker 2 & Minor Risk 1: cross-relation, cross-column, guarded, and untyped
      // compound EGD / occurs-check contradictions MUST yield `BEL_C` (never `BEL_T` `WfsCert`),
      // and cross-relation shared-Skolem hole propagation MUST fail closed!
      for (const prog of [
        [
          "begin",
          ["rel", "p", ["quote", [["arr", "int"]]]],
          ["rel", "q", ["quote", [["arr", "any"]]]],
          ["fact", "seed", 1],
          ["rule", "mk", ["exists", ["?sk"], ["has_sk", "?sk"]], ["seed", 1]],
          [
            "rule",
            "mk_p",
            ["p", "?v1"],
            ["has_sk", "?sk"],
            ["bind", "?v1", ["list", "?sk", 1]],
          ],
          [
            "rule",
            "mk_q",
            ["q", "?v2"],
            ["has_sk", "?sk"],
            ["bind", "?v2", ["list", "?sk", 2]],
          ],
          [
            "rule",
            "e1",
            ["=", "?v1", ["quote", [n + 42, 1]]],
            ["has_sk", "?sk"],
            ["bind", "?v1", ["list", "?sk", 1]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v2", ["quote", ["bad", 2]]],
            ["has_sk", "?sk"],
            ["bind", "?v2", ["list", "?sk", 2]],
          ],
        ],
        [
          "begin",
          [
            "rel",
            "r",
            [
              "quote",
              [
                ["arr", "int"],
                ["arr", "any"],
              ],
            ],
          ],
          ["fact", "seed", 1],
          ["rule", "mk", ["exists", ["?sk"], ["has_sk", "?sk"]], ["seed", 1]],
          [
            "rule",
            "mk_r",
            ["r", "?v1", "?v2"],
            ["has_sk", "?sk"],
            ["bind", "?v1", ["list", "?sk", 1]],
            ["bind", "?v2", ["list", "?sk", 2]],
          ],
          [
            "rule",
            "e1",
            ["=", "?v1", ["quote", [n + 42, 1]]],
            ["has_sk", "?sk"],
            ["bind", "?v1", ["list", "?sk", 1]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v2", ["quote", ["bad", 2]]],
            ["has_sk", "?sk"],
            ["bind", "?v2", ["list", "?sk", 2]],
          ],
        ],
        [
          "begin",
          ["rel", "p", ["quote", ["int"]]],
          ["fact", "seed", 1],
          ["rule", "mk", ["exists", ["?sk"], ["has_sk", "?sk"]], ["seed", 1]],
          ["rule", "e1", ["=", "?sk", n + 42], ["has_sk", "?sk"]],
          [
            "rule",
            "e2",
            ["=", "?box", ["quote", ["bad", 1]]],
            ["has_sk", "?sk"],
            ["when", ["not", ["fits?", "?sk", ["quote", "int"]]]],
            ["bind", "?box", ["list", "?sk", 1]],
          ],
          ["rule", "mk_p", ["p", "?sk"], ["has_sk", "?sk"]],
        ],
        [
          "begin",
          ["fact", "seed", 1],
          ["rule", "mk", ["exists", ["?sk"], ["has_sk", "?sk"]], ["seed", 1]],
          [
            "rule",
            "e1",
            ["=", "?a", "?b"],
            ["has_sk", "?sk"],
            ["bind", "?a", ["list", "?sk", n + 1]],
            ["bind", "?b", ["list", "?sk", n + 2]],
          ],
        ],
        [
          "begin",
          ["rel", "out", ["quote", ["any"]]],
          ["fact", "seed", 1],
          ["rule", "mk", ["exists", ["?sk"], ["has_sk", "?sk"]], ["seed", 1]],
          [
            "rule",
            "e1",
            ["=", "?sk", "?a"],
            ["has_sk", "?sk"],
            ["when", ["not", ["fits?", "?sk", ["quote", ["arr", "any"]]]]],
            ["bind", "?a", ["list", "?sk"]],
          ],
          ["rule", "mkOut", ["out", "?sk"], ["has_sk", "?sk"]],
        ],
      ] as JsonExpr[]) {
        const bk = createKernel();
        expect(bk.eval(prog).tag).toBe("ok");
        const bs = bk.state.db.evaluateWFS();
        expect(bs.inconsistent).toBe(true);
        expect(bk.state.db.truthOf("seed", [vRat(rat(1n))], bs)).toEqual(BEL_C);
        expect(
          bk.state.db.emitWfsCert("seed", [vRat(rat(1n))], bs)
        ).toBeUndefined();
      }
      const crossHoleK = createKernel();
      expect(
        crossHoleK.eval([
          "begin",
          ["rel", "p", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 1],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "mk", ["exists", ["?sk"], ["has_sk", "?sk"]], ["seed", 1]],
          [
            "rule",
            "mk_p",
            ["p", "?v1"],
            ["has_sk", "?sk"],
            ["bind", "?v1", ["list", "?sk", 1]],
          ],
          [
            "rule",
            "e1",
            ["=", "?v1", ["quote", [n + 42, 1]]],
            ["has_sk", "?sk"],
            ["bind", "?v1", ["list", "?sk", 1]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v2", "?vh"],
            ["has_sk", "?sk"],
            ["hbox", "?h"],
            ["bind", "?v2", ["list", "?sk", 2]],
            ["bind", "?vh", ["list", "?h", 2]],
          ],
        ]).tag
      ).toBe("ok");
      const sCrossHole = crossHoleK.state.db.evaluateWFS();
      expect(sCrossHole.converged).toBe(false);
      expect(sCrossHole.steering?.tag).toBe("err");

      // Round-20 Blocker 3: Leibniz congruence invariance of `admissibleLoose` across 2-EGD
      // `arr(int)`, `lit`, nested `arr(arr(int))`, and preserved-foreign-unknown classes!
      const leibCong = new CongruenceEngine();
      const leibVals: Val[] = [];
      const lSk1 = vSkolem(1, "l1");
      const lSk2 = vSkolem(2, "l2");
      const lv0 = vArr([lSk1, lSk2]);
      const lv1 = vArr([vRat(rat(BigInt(n + 1))), lSk2]);
      const lv2 = vArr([lSk1, lSk1]);
      expect(assertEgdValEq(leibCong, leibVals, lv0, lv1, skTerm)).toBe(
        "changed"
      );
      expect(assertEgdValEq(leibCong, leibVals, lv0, lv2, skTerm)).toBe(
        "changed"
      );
      for (const cand of [lv0, lv1, lv2]) {
        expect(
          checkRowFitsCong(
            [cand],
            [{ tag: "arr", elem: { tag: "int" } }],
            leibCong,
            leibVals,
            skTerm,
            false
          )
        ).toBe("cong");
      }
      for (const prog of [
        [
          "begin",
          ["rel", "p", ["quote", [["arr", "int"]]]],
          ["fact", "seed", 1],
          ["rule", "mk1", ["exists", ["?sk1"], ["b1", "?sk1"]], ["seed", 1]],
          ["rule", "mk2", ["exists", ["?sk2"], ["b2", "?sk2"]], ["seed", 1]],
          [
            "rule",
            "e1",
            ["=", "?v0", "?v1"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v1", ["list", n + 1, "?sk2"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v0", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v2", ["list", "?sk1", "?sk1"]],
          ],
          [
            "rule",
            "mkP",
            ["p", "?v1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?v1", ["list", n + 1, "?sk2"]],
          ],
        ],
        [
          "begin",
          ["rel", "p", ["quote", [["lit", [n + 1, n + 2]]]]],
          ["fact", "seed", 1],
          ["rule", "mk1", ["exists", ["?sk1"], ["b1", "?sk1"]], ["seed", 1]],
          ["rule", "mk2", ["exists", ["?sk2"], ["b2", "?sk2"]], ["seed", 1]],
          [
            "rule",
            "e1",
            ["=", "?v0", "?v1"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v1", ["list", n + 1, "?sk2"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v0", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v2", ["list", "?sk1", n + 2]],
          ],
          [
            "rule",
            "mkP",
            ["p", "?v1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?v1", ["list", n + 1, "?sk2"]],
          ],
        ],
        [
          "begin",
          ["rel", "p", ["quote", [["arr", ["arr", "int"]]]]],
          ["fact", "seed", 1],
          ["rule", "mk1", ["exists", ["?sk1"], ["b1", "?sk1"]], ["seed", 1]],
          ["rule", "mk2", ["exists", ["?sk2"], ["b2", "?sk2"]], ["seed", 1]],
          [
            "rule",
            "e1",
            ["=", "?v0", "?v1"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?i0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v0", ["list", "?i0"]],
            ["bind", "?i1", ["list", n + 1, "?sk2"]],
            ["bind", "?v1", ["list", "?i1"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v0", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?i0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v0", ["list", "?i0"]],
            ["bind", "?i2", ["list", "?sk1", n + 2]],
            ["bind", "?v2", ["list", "?i2"]],
          ],
          [
            "rule",
            "mkP",
            ["p", "?v1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk2", ["quote", "int"]]]],
            ["bind", "?i1", ["list", n + 1, "?sk2"]],
            ["bind", "?v1", ["list", "?i1"]],
          ],
        ],
      ] as JsonExpr[]) {
        const lk = createKernel();
        expect(lk.eval(prog).tag).toBe("ok");
        const ls = lk.state.db.evaluateWFS();
        expect(ls.converged).toBe(true);
        expect(ls.inconsistent).toBe(false);
        expect(ls.steering).toBeUndefined();
        expect([...ls.loKeys].some((k) => k.startsWith("p("))).toBe(true);
      }
      const foreignPreserved = createKernel();
      expect(
        foreignPreserved.eval([
          "begin",
          ["rel", "p", ["quote", [["lit", [n + 1, { $unknown: 99 }]]]]],
          ["fact", "seed", 1],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          ["rule", "mk", ["exists", ["?sk"], ["b", "?sk"]], ["seed", 1]],
          [
            "rule",
            "e1",
            ["=", "?a", "?b"],
            ["b", "?sk"],
            ["ubox", "?u"],
            ["when", ["not", ["fits?", "?sk", ["quote", "int"]]]],
            ["bind", "?a", ["list", "?sk", "?u"]],
            ["bind", "?b", ["list", n + 1, "?u"]],
          ],
          [
            "rule",
            "mkP",
            ["p", "?b"],
            ["ubox", "?u"],
            ["bind", "?b", ["list", n + 1, "?u"]],
          ],
        ]).tag
      ).toBe("ok");
      const fpProve = foreignPreserved.eval([
        "prove",
        ["quote", { args: [[n + 1, { $unknown: 99 }]], kind: "wfs", rel: "p" }],
      ]);
      expect(fpProve.tag).toBe("ok");
      if (fpProve.tag === "ok" && fpProve.value.tag === "obj") {
        expect(
          fpProve.value.fields.find(([fk]) => fk === "status")?.[1]
        ).toEqual({ tag: "str", value: "proved" });
      }

      // Round-21 Blocker 1: self-referential `["bind", "?x", ["+", "?x", "?y"]]` MUST keep `?x` in
      // `freeVars` (no `stepGoal` memo poisoning certifying false facts, and defers cleanly before `pos`)!
      const bindSelfRef = createKernel();
      expect(
        bindSelfRef.eval([
          "begin",
          ["fact", "p", n + 5, 1],
          ["fact", "p", n + 6, 1],
          [
            "rule",
            "r",
            ["bad", "?x"],
            ["p", "?z", "?y"],
            ["p", "?x", "?y"],
            ["bind", "?x", ["+", "?x", "?y"]],
            ["when", ["<", "?z", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const sBindSelf = bindSelfRef.state.db.evaluateWFS();
      expect(sBindSelf.converged).toBe(true);
      expect(
        bindSelfRef.state.db.truthOf(
          "bad",
          [vRat(rat(BigInt(n + 6)))],
          sBindSelf
        )
      ).toEqual(BEL_F);
      const bindSelfDefer = createKernel();
      expect(
        bindSelfDefer.eval([
          "begin",
          ["fact", "p", n, 0],
          [
            "rule",
            "r",
            ["ok", "?x"],
            ["bind", "?x", ["+", "?x", "?y"]],
            ["p", "?x", "?y"],
          ],
        ]).tag
      ).toBe("ok");
      const sBindDefer = bindSelfDefer.state.db.evaluateWFS();
      expect(sBindDefer.converged).toBe(true);
      expect(
        bindSelfDefer.state.db.truthOf("ok", [vRat(rat(BigInt(n)))], sBindDefer)
      ).toEqual(BEL_T);

      // Round-21 Blocker 2A & 2B: sub-value indexing in `createEgdClassIndex` MUST catch congruent
      // Skolem occurs-check cycles (`BEL_C`) AND congruent Skolem hole peers (`converged: false`)!
      const congCycK = createKernel();
      expect(
        congCycK.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "mk1", ["exists", ["?x1"], ["a", "?x1"]], ["seed", n + 1]],
          ["rule", "mk2", ["exists", ["?x2"], ["b", "?x2"]], ["seed", n + 1]],
          ["rule", "tagA", ["tag", "?x"], ["a", "?x"]],
          ["rule", "tagB", ["tag", "?x"], ["b", "?x"]],
          [
            "rule",
            "mkS",
            ["exists", ["?s"], ["box", "?x", "?s"]],
            ["tag", "?x"],
          ],
          [
            "rule",
            "eqX",
            ["=", "?x1", "?x2"],
            ["a", "?x1"],
            ["b", "?x2"],
            ["box", "?x1", "?_"],
            ["box", "?x2", "?_"],
          ],
          [
            "rule",
            "eqCyc",
            ["=", "?s1", "?w"],
            ["box", "?x1", "?s1"],
            ["box", "?x2", "?s2"],
            [
              "when",
              ["=", ["json/encode", "?s1"], ["quote", '{"$unknown":3}']],
            ],
            [
              "when",
              ["=", ["json/encode", "?s2"], ["quote", '{"$unknown":4}']],
            ],
            ["bind", "?w", ["list", "?s2"]],
          ],
        ]).tag
      ).toBe("ok");
      const sCongCyc = congCycK.state.db.evaluateWFS();
      expect(sCongCyc.inconsistent).toBe(true);
      expect(
        congCycK.state.db.truthOf("seed", [vRat(rat(BigInt(n + 1)))], sCongCyc)
      ).toEqual(BEL_C);

      const congHoleK = createKernel();
      expect(
        congHoleK.eval([
          "begin",
          ["rel", "p", ["quote", [["arr", "int"]]]],
          ["fact", "seed", n + 1],
          ["fact", "hbox", ["hole", "bad"]],
          ["fact", "p", ["quote", [1, n + 2]]],
          ["rule", "mk1", ["exists", ["?x1"], ["a", "?x1"]], ["seed", n + 1]],
          ["rule", "mk2", ["exists", ["?x2"], ["b", "?x2"]], ["seed", n + 1]],
          ["rule", "tagA", ["tag", "?x"], ["a", "?x"]],
          ["rule", "tagB", ["tag", "?x"], ["b", "?x"]],
          [
            "rule",
            "mkS",
            ["exists", ["?s"], ["box", "?x", "?s"]],
            ["tag", "?x"],
          ],
          [
            "rule",
            "eqX",
            ["=", "?x1", "?x2"],
            ["a", "?x1"],
            ["b", "?x2"],
            ["box", "?x1", "?_"],
            ["box", "?x2", "?_"],
          ],
          [
            "rule",
            "eqS1",
            ["=", "?s1", n + 2],
            ["box", "?x1", "?s1"],
            [
              "when",
              ["=", ["json/encode", "?s1"], ["quote", '{"$unknown":3}']],
            ],
          ],
          [
            "rule",
            "eqH",
            ["=", "?pair", "?h"],
            ["box", "?x2", "?s2"],
            ["hbox", "?h"],
            [
              "when",
              ["=", ["json/encode", "?s2"], ["quote", '{"$unknown":4}']],
            ],
            ["bind", "?pair", ["list", 1, "?s2"]],
          ],
        ]).tag
      ).toBe("ok");
      const sCongHole = congHoleK.state.db.evaluateWFS();
      expect(sCongHole.converged).toBe(false);
      expect(sCongHole.steering?.tag).toBe("err");

      // Round-21 Blocker 3A, 3B & Attack 12 + Minor Risk 4: opaque leaves (`{$unknown: 99}`, `hole`)
      // MUST NEVER mask arity conflicts (`[?sk2] = [?sk2, ?sk2]`) or occurs cycles (`?sk1 = [?sk1]`),
      // and `createValUnifier.apply` preserves canonical first-write-wins `obj` fields!
      for (const prog of [
        [
          "begin",
          ["fact", "seed", n + 1],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          [
            "rule",
            "mk1",
            ["exists", ["?sk1"], ["b1", "?sk1"]],
            ["seed", n + 1],
          ],
          [
            "rule",
            "mk2",
            ["exists", ["?sk2"], ["b2", "?sk2"]],
            ["seed", n + 1],
          ],
          [
            "rule",
            "e1",
            ["=", "?a", "?b"],
            ["b1", "?sk1"],
            ["ubox", "?u"],
            ["when", ["not", ["fits?", "?sk1", ["quote", ["arr", "any"]]]]],
            ["when", ["not", ["fits?", "?u", ["quote", ["arr", "any"]]]]],
            ["bind", "?a", ["list", "?sk1"]],
            ["bind", "?b", ["list", "?u"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?sk1", "?v1"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", ["arr", "any"]]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", ["arr", "any"]]]]],
            ["bind", "?v1", ["list", "?sk2"]],
          ],
          [
            "rule",
            "e3",
            ["=", "?sk1", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["when", ["not", ["fits?", "?sk1", ["quote", ["arr", "any"]]]]],
            ["when", ["not", ["fits?", "?sk2", ["quote", ["arr", "any"]]]]],
            ["bind", "?v2", ["list", "?sk2", "?sk2"]],
          ],
        ],
        [
          "begin",
          ["fact", "seed", n + 1],
          ["fact", "hbox", ["hole", "h"]],
          [
            "rule",
            "mk1",
            ["exists", ["?sk1"], ["b1", "?sk1"]],
            ["seed", n + 1],
          ],
          [
            "rule",
            "e1",
            ["=", "?a", "?b"],
            ["b1", "?sk1"],
            ["hbox", "?h"],
            ["when", ["=", ["typeof", "?sk1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?h"], ["quote", "hole"]]],
            ["bind", "?a", ["list", "?sk1"]],
            ["bind", "?b", ["list", "?h"]],
          ],
          [
            "rule",
            "eCyc",
            ["=", "?sk1", "?w"],
            ["b1", "?sk1"],
            ["when", ["=", ["typeof", "?sk1"], ["quote", "unknown"]]],
            ["bind", "?w", ["list", "?sk1"]],
          ],
        ],
        [
          "begin",
          ["fact", "seed", n + 1],
          ["fact", "ubox", ["quote", { $unknown: 99 }]],
          [
            "rule",
            "mk1",
            ["exists", ["?sk1"], ["b1", "?sk1"]],
            ["seed", n + 1],
          ],
          [
            "rule",
            "e1",
            ["=", "?sk1", "?b"],
            ["b1", "?sk1"],
            ["ubox", "?u"],
            ["when", ["=", ["typeof", "?sk1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
            ["bind", "?b", ["list", "?u"]],
          ],
          [
            "rule",
            "eCyc",
            ["=", "?sk1", "?w"],
            ["b1", "?sk1"],
            ["when", ["=", ["typeof", "?sk1"], ["quote", "unknown"]]],
            ["bind", "?w", ["list", "?sk1"]],
          ],
        ],
      ] as JsonExpr[]) {
        const mk = createKernel();
        expect(mk.eval(prog).tag).toBe("ok");
        const ms = mk.state.db.evaluateWFS();
        expect(ms.inconsistent).toBe(true);
        expect(
          mk.state.db.truthOf("seed", [vRat(rat(BigInt(n + 1)))], ms)
        ).toEqual(BEL_C);
      }
      const appliedDup = createValUnifier(skTerm).apply(dupObj);
      expect(appliedDup).toEqual({
        tag: "obj",
        fields: [["a", vRat(rat(BigInt(n + 1)))]],
      });
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "structural compound congruence (arr/adt/obj FD, Skolem reuse, Leibniz proofs, overflow) and stepGoal/verifyWfsWorld hardening",
    { n: intRange(0, 20) },
    ({ n }) => {
      // 1A: Violated compound FD over arr, adt, and obj MUST detect BEL_C and refuse certification:
      for (const [baseKey, bindKey] of [
        [
          ["list", n + 1],
          ["list", "?s"],
        ],
        [
          ["adt", "Box", n + 1],
          ["adt", "Box", "?s"],
        ],
        [{ k: n + 1 }, { k: "?s" }],
      ] as readonly [JsonExpr, JsonExpr][]) {
        const fdBad = createKernel();
        expect(
          fdBad.eval([
            "begin",
            ["fact", "seed", n + 1],
            ["fact", "kv", baseKey, n + 10],
            [
              "rule",
              "mkS",
              ["exists", ["?s"], ["sbox", "?s"]],
              ["seed", n + 1],
            ],
            ["rule", "eqS", ["=", "?s", n + 1], ["sbox", "?s"]],
            [
              "rule",
              "put",
              ["kv", "?k", n + 20],
              ["sbox", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
              ["bind", "?k", bindKey],
            ],
            [
              "rule",
              "fd",
              ["=", "?v1", "?v2"],
              ["kv", "?k", "?v1"],
              ["kv", "?k", "?v2"],
            ],
          ]).tag
        ).toBe("ok");
        const sBad = fdBad.state.db.evaluateWFS();
        expect(sBad.converged).toBe(true);
        expect(sBad.inconsistent).toBe(true);
        expect(
          fdBad.state.db.truthOf("seed", [vRat(rat(BigInt(n + 1)))], sBad)
        ).toEqual(BEL_C);
        expect(
          fdBad.state.db.emitWfsCert("seed", [vRat(rat(BigInt(n + 1)))], sBad)
        ).toBeUndefined();
        const prBad = fdBad.eval([
          "prove",
          ["quote", { args: [n + 1], kind: "wfs", rel: "seed" }],
        ]);
        expect(prBad.tag).toBe("ok");
        if (prBad.tag === "ok" && prBad.value.tag === "obj") {
          expect(prBad.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
            vStr("unproved")
          );
        }
      }

      // 1B: Contradictory Skolem congruence over compound args MUST detect BEL_C:
      const skComp = createKernel();
      expect(
        skComp.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "mkS", ["exists", ["?s"], ["sbox", "?s"]], ["seed", n + 1]],
          ["rule", "eqS", ["=", "?s", n + 1], ["sbox", "?s"]],
          [
            "rule",
            "a1",
            ["arg", "?a"],
            ["sbox", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?a", ["list", "?s"]],
          ],
          [
            "rule",
            "a2",
            ["arg", "?a"],
            ["seed", n + 1],
            ["bind", "?a", ["list", n + 1]],
          ],
          [
            "rule",
            "mkT",
            ["exists", ["?t"], ["out", "?a", "?t"]],
            ["arg", "?a"],
          ],
          [
            "rule",
            "e1",
            ["=", "?t", n + 10],
            ["out", "?a", "?t"],
            ["seed", n + 1],
            ["bind", "?c", ["list", n + 1]],
            ["when", ["=", "?a", "?c"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?t", n + 20],
            ["out", "?a", "?t"],
            ["sbox", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s"]],
            ["when", ["=", "?a", "?c"]],
          ],
        ]).tag
      ).toBe("ok");
      const sSkComp = skComp.state.db.evaluateWFS();
      expect(sSkComp.converged).toBe(true);
      expect(sSkComp.inconsistent).toBe(true);

      // 1C: Leibniz completeness on typed compound row + verified WfsCert:
      const leibK = createKernel();
      expect(
        leibK.eval([
          "begin",
          ["rel", "kv", ["quote", [["arr", "int"], "int"]]],
          ["fact", "seed", n + 1],
          ["rule", "mkS", ["exists", ["?s"], ["sbox", "?s"]], ["seed", n + 1]],
          ["rule", "eqS", ["=", "?s", n + 1], ["sbox", "?s"]],
          [
            "rule",
            "put",
            ["kv", "?k", n + 20],
            ["sbox", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?k", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const sLeib = leibK.state.db.evaluateWFS();
      expect(sLeib.converged).toBe(true);
      expect(sLeib.inconsistent).toBe(false);
      expect(
        leibK.state.db.truthOf(
          "kv",
          [vArr([vRat(rat(BigInt(n + 1)))]), vRat(rat(BigInt(n + 20)))],
          sLeib
        )
      ).toEqual(BEL_T);
      const prLeib = leibK.eval([
        "prove",
        ["quote", { args: [[n + 1], n + 20], kind: "wfs", rel: "kv" }],
      ]);
      expect(prLeib.tag).toBe("ok");
      if (prLeib.tag === "ok" && prLeib.value.tag === "obj") {
        expect(prLeib.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
          vStr("proved")
        );
        const cid = prLeib.value.fields.find(([k]) => k === "certId")?.[1];
        expect(cid?.tag).toBe("str");
        if (cid?.tag === "str") {
          const ver = leibK.eval(["verify", ["quote", cid.value]]);
          expect(ver.tag).toBe("ok");
          if (ver.tag === "ok" && ver.value.tag === "obj") {
            expect(ver.value.fields.find(([k]) => k === "ok")?.[1]).toEqual({
              tag: "bool",
              value: true,
            });
          }
        }
      }

      // 1D: Flex-flex compound FD (`[?s1] = [?s2]`, zero concrete constants) MUST detect BEL_C:
      const flexK = createKernel();
      expect(
        flexK.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "mk1", ["exists", ["?s1"], ["b1", "?s1"]], ["seed", n + 1]],
          ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", n + 1]],
          ["rule", "eq12", ["=", "?s1", "?s2"], ["b1", "?s1"], ["b2", "?s2"]],
          [
            "rule",
            "p1",
            ["kv", "?k", n + 10],
            ["b1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["bind", "?k", ["list", "?s1"]],
          ],
          [
            "rule",
            "p2",
            ["kv", "?k", n + 20],
            ["b2", "?s2"],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?k", ["list", "?s2"]],
          ],
          [
            "rule",
            "fd",
            ["=", "?v1", "?v2"],
            ["kv", "?k", "?v1"],
            ["kv", "?k", "?v2"],
          ],
        ]).tag
      ).toBe("ok");
      const sFlex = flexK.state.db.evaluateWFS();
      expect(sFlex.converged).toBe(true);
      expect(sFlex.inconsistent).toBe(true);

      // 1E: Positive control — non-conflicting compound FD converges cleanly to BEL_T:
      const fdOk = createKernel();
      expect(
        fdOk.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["fact", "kv", ["list", n + 1], n + 10],
          ["rule", "mkS", ["exists", ["?s"], ["sbox", "?s"]], ["seed", n + 1]],
          ["rule", "eqS", ["=", "?s", n + 1], ["sbox", "?s"]],
          [
            "rule",
            "put",
            ["kv", "?k", n + 10],
            ["sbox", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?k", ["list", "?s"]],
          ],
          [
            "rule",
            "fd",
            ["=", "?v1", "?v2"],
            ["kv", "?k", "?v1"],
            ["kv", "?k", "?v2"],
          ],
        ]).tag
      ).toBe("ok");
      const sFdOk = fdOk.state.db.evaluateWFS();
      expect(sFdOk.converged).toBe(true);
      expect(sFdOk.inconsistent).toBe(false);
      expect(
        fdOk.state.db.truthOf(
          "kv",
          [vArr([vRat(rat(BigInt(n + 1)))]), vRat(rat(BigInt(n + 10)))],
          sFdOk
        )
      ).toEqual(BEL_T);

      // 1F: Doubling-DAG concreteCompoundPeers overflow fails closed with err under WFS negation,
      // while purely positive rigid conflicts short-circuit cleanly to BEL_C (inconsistent: true):
      const mkDoublingDagDb = (withUndecidedNeg: boolean): DatalogEngine => {
        const db = new DatalogEngine();
        const baseVal = vRat(rat(BigInt(n + 1)));
        db.assertFact("seed", [baseVal]);
        if (withUndecidedNeg) {
          db.addRule({
            id: "paradox",
            head: { rel: "u", args: [] },
            body: [{ tag: "neg", goal: { rel: "u", args: [] } }],
          });
        }
        for (let i = 0; i < 14; i++) {
          db.assertFact("eq", [
            vUnknown(500 + i),
            vArr([vUnknown(500 + i + 1), vUnknown(500 + i + 1)]),
          ]);
        }
        db.assertFact("eq", [vUnknown(514), baseVal]);
        db.assertFact("box", [vArr([vUnknown(500)])]);
        db.addRule({
          id: "egd",
          egdEq: [
            { tag: "var", name: "?a" },
            { tag: "var", name: "?b" },
          ],
          body: [
            ...(withUndecidedNeg
              ? [{ tag: "pos" as const, goal: { rel: "u", args: [] } }]
              : []),
            {
              tag: "pos",
              goal: {
                rel: "eq",
                args: [
                  { tag: "var", name: "?a" },
                  { tag: "var", name: "?b" },
                ],
              },
            },
          ],
        });
        if (!withUndecidedNeg) {
          db.addRule({
            id: "clash",
            egdEq: [
              { tag: "val", value: baseVal },
              { tag: "val", value: vRat(rat(BigInt(n + 2))) },
            ],
            body: [
              {
                tag: "pos",
                goal: { rel: "seed", args: [{ tag: "val", value: baseVal }] },
              },
            ],
          });
        }
        return db;
      };
      const ovNegDb = mkDoublingDagDb(true);
      const sOvNeg = ovNegDb.evaluateWFS();
      expect(sOvNeg.converged).toBe(false);
      expect(sOvNeg.steering?.tag).toBe("err");
      expect(
        ovNegDb.emitWfsCert("seed", [vRat(rat(BigInt(n + 1)))], sOvNeg)
      ).toBeUndefined();
      const ovPosDb = mkDoublingDagDb(false);
      const sOvPos = ovPosDb.evaluateWFS();
      expect(sOvPos.converged).toBe(true);
      expect(sOvPos.inconsistent).toBe(true);
      // Multi-Skolem positive rigid conflict (7 Skolems = n+1 & n+2) MUST short-circuit to BEL_C cleanly:
      const mkMultiSkolemClash = (): JsonExpr => {
        const stmts: JsonExpr[] = [["fact", "seed", n + 1]];
        const bGoals: JsonExpr[] = [];
        const listArgs: JsonExpr[] = ["list"];
        for (let i = 0; i < 7; i++) {
          const v = `?s${i}`;
          const rel = `sk${i}`;
          stmts.push([
            "rule",
            `mk${i}`,
            ["exists", [v], [rel, v]],
            ["seed", n + 1],
          ]);
          stmts.push(["rule", `eqA${i}`, ["=", v, n + 1], [rel, v]]);
          stmts.push(["rule", `eqB${i}`, ["=", v, n + 2], [rel, v]]);
          bGoals.push(
            [rel, v],
            ["when", ["=", ["typeof", v], ["quote", "unknown"]]]
          );
          listArgs.push(v);
        }
        stmts.push([
          "rule",
          "pack",
          ["tup", "?t"],
          ...bGoals,
          ["bind", "?t", listArgs],
        ]);
        return ["begin", ...stmts];
      };
      const clashPos = createKernel();
      expect(clashPos.eval(mkMultiSkolemClash()).tag).toBe("ok");
      const sClashPos = clashPos.state.db.evaluateWFS();
      expect(sClashPos.converged).toBe(true);
      expect(sClashPos.inconsistent).toBe(true);

      // 2A: Raw TS compute goal with `sourceExpr: undefined` and incomplete `freeVars` MUST NOT poison memo:
      const rawDb = new DatalogEngine();
      rawDb.assertFact("p", [vRat(rat(BigInt(n + 1))), vRat(rat(10n))]);
      rawDb.assertFact("p", [vRat(rat(BigInt(n + 2))), vRat(rat(10n))]);
      rawDb.addRule({
        id: "rawCompute",
        head: { rel: "out", args: [{ tag: "var", name: "?r" }] },
        body: [
          {
            tag: "pos",
            goal: {
              rel: "p",
              args: [
                { tag: "var", name: "?x" },
                { tag: "var", name: "?y" },
              ],
            },
          },
          {
            tag: "compute",
            targetVar: "?r",
            freeVars: ["?y"],
            evalFn: (env) => {
              const xv = env.get("?x");
              const yv = env.get("?y");
              return xv?.tag === "rat" && yv?.tag === "rat"
                ? ok(vRat(ratAdd(xv.value, yv.value)))
                : ok(vRat(rat(0n)));
            },
          },
        ],
      });
      const rawSnap = rawDb.evaluateWFS();
      expect(
        rawDb.truthOf("out", [vRat(rat(BigInt(n + 11)))], rawSnap)
      ).toEqual(BEL_T);
      expect(
        rawDb.truthOf("out", [vRat(rat(BigInt(n + 12)))], rawSnap)
      ).toEqual(BEL_T);

      // 2B: Programmatic TS non-`?` compute target referenced by a later compute MUST partition stepGoal memo keys,
      // while S-expr `["bind", "tmp", ...]` MUST be rejected (canonical `?`-prefixed logic vars only):
      const nonQDb = new DatalogEngine();
      nonQDb.assertFact("p", [vRat(rat(BigInt(n + 1))), vRat(rat(10n))]);
      nonQDb.assertFact("p", [vRat(rat(BigInt(n + 2))), vRat(rat(10n))]);
      nonQDb.addRule({
        body: [
          {
            goal: {
              args: [
                { name: "?x", tag: "var" },
                { name: "?y", tag: "var" },
              ],
              rel: "p",
            },
            tag: "pos",
          },
          {
            evalFn: (env) => {
              const x = env.get("?x");
              return ok(
                vRat(ratAdd(x?.tag === "rat" ? x.value : RAT_ZERO, rat(100n)))
              );
            },
            freeVars: ["?x"],
            tag: "compute",
            targetVar: "tmp",
          },
          {
            evalFn: (env) => {
              const t = env.get("tmp");
              const y = env.get("?y");
              return ok(
                vRat(
                  ratAdd(
                    t?.tag === "rat" ? t.value : RAT_ZERO,
                    y?.tag === "rat" ? y.value : RAT_ZERO
                  )
                )
              );
            },
            freeVars: ["?y"],
            tag: "compute",
            targetVar: "?res",
          },
        ],
        head: { args: [{ name: "?res", tag: "var" }], rel: "out" },
        id: "r",
      });
      const sNonQ = nonQDb.evaluateWFS();
      expect(
        nonQDb.truthOf("out", [vRat(rat(BigInt(n + 111)))], sNonQ)
      ).toEqual(BEL_T);
      expect(
        nonQDb.truthOf("out", [vRat(rat(BigInt(n + 112)))], sNonQ)
      ).toEqual(BEL_T);
      const badBindK = createKernel();
      expect(
        badBindK.eval([
          "rule",
          "r_bad",
          ["out", "?res"],
          ["p", "?x", "?y"],
          ["bind", "tmp", ["+", "?x", 100]],
          ["bind", "?res", ["+", "tmp", "?y"]],
        ]).tag
      ).toBe("err");

      // 2C: `verifyWfsWorld` MUST fail closed when an EGD rule's filter yields a steering outcome:
      const stK = createKernel();
      expect(
        stK.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "mkS", ["exists", ["?s"], ["a", "?s"]], ["seed", n + 1]],
          ["rule", "eqR", ["=", "?s", n + 1], ["a", "?s"]],
        ]).tag
      ).toBe("ok");
      const stDb = stK.state.db;
      const v1 = vRat(rat(BigInt(n + 1)));
      const stSnap = stDb.evaluateWFS();
      const stCert = stDb.emitWfsCert("a", [v1], stSnap);
      expect(stCert).toBeDefined();
      if (stCert !== undefined) {
        const world = {
          baseFacts: stCert.baseFacts,
          groundRules: stCert.groundRules,
          universe: stCert.universe,
        };
        expect(
          verifyWfsWorld(
            stDb.rules,
            stDb.schemas,
            stSnap.baseKeys,
            stDb.valToTerm,
            world,
            stSnap
          )
        ).toBe(true);
        const poisonedRules = [
          ...stDb.rules,
          {
            id: "fuelEgd",
            egdEq: [
              { tag: "var", name: "?x" },
              { tag: "var", name: "?x" },
            ] as const,
            body: [
              {
                tag: "pos" as const,
                goal: { rel: "a", args: [{ tag: "var" as const, name: "?x" }] },
              },
              {
                tag: "filter" as const,
                freeVars: ["?x"],
                evalFn: () => outOfFuel(),
              },
            ],
          },
        ];
        expect(
          verifyWfsWorld(
            poisonedRules,
            stDb.schemas,
            stSnap.baseKeys,
            stDb.valToTerm,
            world,
            stSnap
          )
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "congruence-closed WFS negation, depth-5 chains, foreign unknown schemas, bind congruence, and wildcard/valChildren hygiene",
    { n: intRange(0, 20) },
    ({ n }) => {
      // Blocker 1A: P(?x) & !P(?x) and action-at-a-distance MUST stay BEL_F over arr, adt, and obj while keeping WfsCert valid:
      for (const [factKey, bindKey] of [
        [
          ["list", n + 1],
          ["list", "?s"],
        ],
        [
          ["adt", "Box", n + 1],
          ["adt", "Box", "?s"],
        ],
        [{ k: n + 1 }, { k: "?s" }],
      ] as readonly [JsonExpr, JsonExpr][]) {
        for (const withUndecidedOther of [false, true]) {
          const stmts: JsonExpr[] = [
            ["fact", "seed", n + 1],
            ["fact", "box", factKey],
            ["rule", "mk", ["exists", ["?s"], ["r", "?s"]], ["seed", n + 1]],
            ["rule", "egd", ["=", "?s", n + 1], ["r", "?s"]],
            [
              "rule",
              "contra",
              ["contradiction"],
              ["r", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
              ["bind", "?x", bindKey],
              ["box", "?x"],
              ["not", ["box", "?x"]],
            ],
            [
              "rule",
              "mkSafe",
              ["safe"],
              ["r", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
              ["bind", "?x", bindKey],
              ["not", ["box", "?x"]],
            ],
          ];
          if (withUndecidedOther) {
            stmts.push(["rule", "paradox", ["u"], ["not", ["u"]]]);
            stmts.push([
              "rule",
              "other",
              ["other", "?x"],
              ["u"],
              ["r", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
              ["bind", "?x", bindKey],
            ]);
          }
          const k = createKernel();
          expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
          const s = k.state.db.evaluateWFS();
          expect(s.converged).toBe(true);
          expect(s.inconsistent).toBe(false);
          expect(k.state.db.truthOf("contradiction", [], s)).toEqual(BEL_F);
          expect(k.state.db.truthOf("safe", [], s)).toEqual(BEL_F);
          const prContra = k.eval([
            "prove",
            ["quote", { args: [], kind: "wfs", rel: "contradiction" }],
          ]);
          expect(prContra.tag).toBe("ok");
          if (prContra.tag === "ok" && prContra.value.tag === "obj") {
            expect(
              prContra.value.fields.find(([fk]) => fk === "status")?.[1]
            ).toEqual(vStr("unproved"));
          }
          const prSeed = k.eval([
            "prove",
            ["quote", { args: [n + 1], kind: "wfs", rel: "seed" }],
          ]);
          expect(prSeed.tag).toBe("ok");
          if (prSeed.tag === "ok" && prSeed.value.tag === "obj") {
            expect(
              prSeed.value.fields.find(([fk]) => fk === "status")?.[1]
            ).toEqual(vStr("proved"));
            const cid = prSeed.value.fields.find(
              ([fk]) => fk === "certId"
            )?.[1];
            if (cid?.tag === "str") {
              const ver = k.eval(["verify", ["quote", cid.value]]);
              expect(ver.tag).toBe("ok");
              if (ver.tag === "ok" && ver.value.tag === "obj") {
                expect(
                  ver.value.fields.find(([fk]) => fk === "ok")?.[1]
                ).toEqual({ tag: "bool", value: true });
              }
            }
          }
          // Ad-hoc negated query MUST also block congruent compound atoms:
          const qNeg = k.eval([
            "query",
            ["r", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?x", bindKey],
            ["not", ["box", "?x"]],
          ]);
          expect(qNeg.tag).toBe("ok");
          if (qNeg.tag === "ok" && qNeg.value.tag === "arr") {
            expect(qNeg.value.items.length).toBe(0);
          }
        }
      }

      // Blocker 1B: Partial-Skolem compound `[?a, ?b]` with `?a = n + 1` and `?b` unresolved MUST NOT certify P & !P:
      const partK = createKernel();
      expect(
        partK.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "m1", ["exists", ["?a"], ["r1", "?a"]], ["seed", n + 1]],
          ["rule", "m2", ["exists", ["?b"], ["r2", "?b"]], ["seed", n + 1]],
          ["rule", "e1", ["=", "?a", n + 1], ["r1", "?a"]],
          [
            "rule",
            "mkBox",
            ["box", "?p"],
            ["r1", "?a"],
            ["r2", "?b"],
            ["when", ["=", ["typeof", "?a"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
            ["bind", "?p", ["list", "?a", "?b"]],
          ],
          [
            "rule",
            "contra",
            ["contradiction"],
            ["r2", "?b"],
            ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
            ["bind", "?x", ["list", n + 1, "?b"]],
            ["box", "?x"],
            ["not", ["box", "?x"]],
          ],
        ]).tag
      ).toBe("ok");
      const sPartK = partK.state.db.evaluateWFS();
      expect(sPartK.converged).toBe(true);
      expect(partK.state.db.truthOf("contradiction", [], sPartK)).toEqual(
        BEL_F
      );

      // Blocker 1C: Depth-5 Skolem chain MUST agree across query, truth, why, prove, verify, and not:
      const d5 = createKernel();
      expect(
        d5.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "m1", ["exists", ["?s1"], ["r1", "?s1"]], ["seed", n + 1]],
          ["rule", "m2", ["exists", ["?s2"], ["r2", "?s2"]], ["seed", n + 1]],
          ["rule", "m3", ["exists", ["?s3"], ["r3", "?s3"]], ["seed", n + 1]],
          ["rule", "m4", ["exists", ["?s4"], ["r4", "?s4"]], ["seed", n + 1]],
          ["rule", "m5", ["exists", ["?s5"], ["r5", "?s5"]], ["seed", n + 1]],
          ["rule", "e5", ["=", "?s5", n + 1], ["r5", "?s5"]],
          [
            "rule",
            "e4",
            ["=", "?s4", "?a"],
            ["r4", "?s4"],
            ["r5", "?s5"],
            ["when", ["=", ["typeof", "?s5"], ["quote", "unknown"]]],
            ["bind", "?a", ["list", "?s5"]],
          ],
          [
            "rule",
            "e3",
            ["=", "?s3", "?a"],
            ["r3", "?s3"],
            ["r4", "?s4"],
            ["when", ["=", ["typeof", "?s4"], ["quote", "unknown"]]],
            ["bind", "?a", ["list", "?s4"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?s2", "?a"],
            ["r2", "?s2"],
            ["r3", "?s3"],
            ["when", ["=", ["typeof", "?s3"], ["quote", "unknown"]]],
            ["bind", "?a", ["list", "?s3"]],
          ],
          [
            "rule",
            "e1",
            ["=", "?s1", "?a"],
            ["r1", "?s1"],
            ["r2", "?s2"],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?a", ["list", "?s2"]],
          ],
          [
            "rule",
            "put",
            ["box", "?a"],
            ["r1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["bind", "?a", ["list", "?s1"]],
          ],
          [
            "rule",
            "contra",
            ["contradiction"],
            ["box", ["quote", [[[[[n + 1]]]]]]],
            ["not", ["box", ["quote", [[[[[n + 1]]]]]]]],
          ],
        ]).tag
      ).toBe("ok");
      const sD5 = d5.state.db.evaluateWFS();
      expect(sD5.converged).toBe(true);
      expect(d5.state.db.truthOf("contradiction", [], sD5)).toEqual(BEL_F);
      const qD5 = d5.eval(["query", ["box", ["quote", [[[[[n + 1]]]]]]]]);
      expect(qD5.tag).toBe("ok");
      if (qD5.tag === "ok" && qD5.value.tag === "arr") {
        expect(qD5.value.items.length).toBe(1);
      }
      const deepVal = vArr([
        vArr([vArr([vArr([vArr([vRat(rat(BigInt(n + 1)))])])])]),
      ]);
      expect(d5.state.db.truthOf("box", [deepVal], sD5)).toEqual(BEL_T);
      expect(d5.state.db.why("box", [deepVal], sD5).truth).toEqual(BEL_T);
      const prD5 = d5.eval([
        "prove",
        ["quote", { args: [[[[[[n + 1]]]]]], kind: "wfs", rel: "box" }],
      ]);
      expect(prD5.tag).toBe("ok");
      if (prD5.tag === "ok" && prD5.value.tag === "obj") {
        expect(prD5.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
          vStr("proved")
        );
      }

      // Exponential doubling DAG (`?s_i = [?s_{i+1}, ?s_{i+1}]` x15) MUST fail closed via nodeBudget (no OOM):
      const dagStmts: JsonExpr[] = [["fact", "seed", n + 1]];
      for (let i = 0; i < 15; i++) {
        dagStmts.push([
          "rule",
          `dm${i}`,
          ["exists", [`?d${i}`], [`dr${i}`, `?d${i}`]],
          ["seed", n + 1],
        ]);
      }
      dagStmts.push(["rule", "de14", ["=", "?d14", n + 1], ["dr14", "?d14"]]);
      for (let i = 0; i < 14; i++) {
        dagStmts.push([
          "rule",
          `de${i}`,
          ["=", `?d${i}`, "?p"],
          [`dr${i}`, `?d${i}`],
          [`dr${i + 1}`, `?d${i + 1}`],
          ["when", ["=", ["typeof", `?d${i + 1}`], ["quote", "unknown"]]],
          ["bind", "?p", ["list", `?d${i + 1}`, `?d${i + 1}`]],
        ]);
      }
      dagStmts.push([
        "rule",
        "dput",
        ["box", "?p"],
        ["dr0", "?d0"],
        ["when", ["=", ["typeof", "?d0"], ["quote", "unknown"]]],
        ["bind", "?p", ["list", "?d0"]],
      ]);
      const dagK = createKernel();
      expect(dagK.eval(["begin", ...dagStmts]).tag).toBe("ok");
      const sDag = dagK.state.db.evaluateWFS();
      expect(sDag.converged).toBe(false);
      expect(sDag.steering?.tag).toBe("err");

      // Blocker 2: Non-rigid foreign `vUnknown` under `any`/`arr any` MUST pass, while `int`/`not int`/`arr (not int)` MUST fail closed:
      for (const [schema, fVal, gVal, expectOk] of [
        ["any", { $unknown: 99 }, n + 42, true],
        ["any", { $unknown: 1 }, { $unknown: 2 }, true],
        [["arr", "any"], [{ $unknown: 99 }], [n + 42], true],
        ["int", { $unknown: 99 }, n + 42, false],
        [["not", "int"], { $unknown: 99 }, n + 42, false],
        [["arr", ["not", "int"]], [{ $unknown: 99 }], [n + 42], false],
      ] as readonly [JsonExpr, JsonExpr, JsonExpr, boolean][]) {
        const uk = createKernel();
        expect(
          uk.eval([
            "begin",
            ["rel", "p", ["quote", [schema]]],
            ["fact", "f", ["quote", fVal]],
            ["fact", "g", ["quote", gVal]],
            ["rule", "eq", ["=", "?x", "?y"], ["f", "?x"], ["g", "?y"]],
            ["rule", "rp", ["p", "?x"], ["f", "?x"]],
          ]).tag
        ).toBe("ok");
        const su = uk.state.db.evaluateWFS();
        expect(su.converged).toBe(expectOk);
        if (expectOk) {
          expect(su.steering).toBeUndefined();
        } else {
          expect(su.steering?.tag).toBe("err");
        }
      }

      // Blocker 3: `bind ?x expr` on already-bound `?x` MUST respect EGD congruence (bare Skolem + compound) and prove WFS:
      const b3 = createKernel();
      expect(
        b3.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "mk", ["exists", ["?s"], ["r", "?s"]], ["seed", n + 1]],
          ["rule", "mk2", ["exists", ["?b"], ["r2", "?b"]], ["seed", n + 1]],
          ["rule", "egd", ["=", "?s", n + 42], ["r", "?s"]],
          [
            "rule",
            "hitBare",
            ["out", "?x"],
            ["r", "?x"],
            ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
            ["bind", "?x", ["+", n, 42]],
          ],
          [
            "rule",
            "mkBox",
            ["box", "?c"],
            ["r", "?s"],
            ["r2", "?b"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s", "?b"]],
          ],
          [
            "rule",
            "hitComp",
            ["okComp"],
            ["box", "?c"],
            ["r2", "?b"],
            ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", n + 42, "?b"]],
          ],
        ]).tag
      ).toBe("ok");
      const sB3 = b3.state.db.evaluateWFS();
      expect(
        b3.state.db.truthOf("out", [vRat(rat(BigInt(n + 42)))], sB3)
      ).toEqual(BEL_T);
      expect(b3.state.db.truthOf("okComp", [], sB3)).toEqual(BEL_T);
      const prB3 = b3.eval([
        "prove",
        ["quote", { args: [n + 42], kind: "wfs", rel: "out" }],
      ]);
      expect(prB3.tag).toBe("ok");
      if (prB3.tag === "ok" && prB3.value.tag === "obj") {
        expect(prB3.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
          vStr("proved")
        );
      }

      // Minor Risk 1 (`projectQueryRows` registers unregistered compound wildcards) & Minor Risk 3 (`valChildren` canonical obj):
      const wcK = createKernel();
      expect(
        wcK.eval([
          "begin",
          ["fact", "seed", n + 1],
          ["rule", "mk", ["exists", ["?s"], ["r", "?s"]], ["seed", n + 1]],
          ["rule", "egd", ["=", "?s", n + 1], ["r", "?s"]],
        ]).tag
      ).toBe("ok");
      const wcSnap = wcK.state.db.evaluateWFS();
      const skVal = wcK.state.db
        .query({ rel: "r", args: [{ tag: "var", name: "?x" }] }, wcSnap)
        .map((e) => e.get("?x"))
        .find((v) => v?.tag === "unknown");
      expect(skVal).toBeDefined();
      if (skVal !== undefined) {
        const proj = projectQueryRows(
          [
            new Map([["?__w0", vArr([skVal])]]),
            new Map([["?__w0", vArr([vRat(rat(BigInt(n + 1)))])]]),
          ],
          new Set(["?__w0"]),
          wcSnap,
          wcK.state.db.valToTerm
        );
        expect(proj.tag).toBe("arr");
        if (proj.tag === "arr") {
          expect(proj.items.length).toBe(1);
        }
      }
      expect(
        valChildren({
          tag: "obj",
          fields: [
            ["a", vRat(rat(BigInt(n + 1)))],
            ["a", vRat(rat(BigInt(n + 2)))],
          ],
        })
      ).toEqual([vRat(rat(BigInt(n + 1)))]);
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "no dead-rule action-at-a-distance, undecided-EGD why BEL_U, mixed/shadowed foreign schemas, O(N) arr-any, sameCong, chain-63, and bind ?_ hygiene",
    { n: intRange(0, 15) },
    ({ n }) => {
      // Blocker 1A & Minor Risk 4: Partial-Skolem `[?s1, ?s2]` deterministically derives & proves `hit(1)` regardless of dead unrelated neg rules:
      for (const withDead of [false, true]) {
        const stmts: JsonExpr[] = [
          ["fact", "seed", n + 1],
          ["rule", "mk1", ["exists", ["?s1"], ["r1", "?s1"]], ["seed", n + 1]],
          ["rule", "mk2", ["exists", ["?s2"], ["r2", "?s2"]], ["seed", n + 1]],
          ["rule", "eq1", ["=", "?s1", n + 1], ["r1", "?s1"]],
          [
            "rule",
            "mkP",
            ["p", "?c"],
            ["r1", "?s1"],
            ["r2", "?s2"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s1", "?s2"]],
          ],
          [
            "rule",
            "mkHit",
            ["hit", n + 1],
            ["p", "?c"],
            ["when", ["=", ["nth", "?c", 0], n + 1]],
          ],
        ];
        if (withDead) {
          stmts.push([
            "rule",
            "dead_unrelated",
            ["dead", 1],
            ["r2", "?s2"],
            ["bind", "?q", ["list", n + 1, "?s2"]],
            ["not", ["seed", n + 1]],
            ["not", ["z", "?q"]],
          ]);
        }
        const k = createKernel();
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const s = k.state.db.evaluateWFS();
        expect(
          k.state.db.truthOf("hit", [vRat(rat(BigInt(n + 1)))], s)
        ).toEqual(BEL_T);
        const pr = k.eval([
          "prove",
          ["quote", { args: [n + 1], kind: "wfs", rel: "hit" }],
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
      }

      // Blocker 1B: Dead rule probing `not p([?s3])` under `?s1 = ?s3` MUST NOT flip `hit` (zero action-at-a-distance):
      const unkResults: unknown[] = [];
      for (const withDead of [false, true]) {
        const stmts: JsonExpr[] = [
          ["fact", "seed", n + 1],
          ["rule", "mk1", ["exists", ["?s1"], ["r1", "?s1"]], ["seed", n + 1]],
          ["rule", "mk3", ["exists", ["?s3"], ["r3", "?s3"]], ["seed", n + 1]],
          ["rule", "eq13", ["=", "?s1", "?s3"], ["r1", "?s1"], ["r3", "?s3"]],
          [
            "rule",
            "mkP",
            ["p", "?c"],
            ["r1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s1"]],
          ],
          [
            "rule",
            "mkHit",
            ["hit", 1],
            ["p", "?c"],
            ["r3", "?s3"],
            ["when", ["=", ["typeof", "?s3"], ["quote", "unknown"]]],
            ["when", ["=", "?c", ["list", "?s3"]]],
          ],
        ];
        if (withDead) {
          stmts.push([
            "rule",
            "dead_p",
            ["dead", 1],
            ["r3", "?s3"],
            ["bind", "?q", ["list", "?s3"]],
            ["not", ["seed", n + 1]],
            ["not", ["p", "?q"]],
          ]);
        }
        const k = createKernel();
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const s = k.state.db.evaluateWFS();
        unkResults.push(k.state.db.truthOf("hit", [vRat(rat(1n))], s));
      }
      expect(unkResults[0]).toEqual(unkResults[1]);

      // Blocker 2: `why` under an undecided EGD MUST return `BEL_U` (`kind: "undecided"`), never `BEL_T`:
      for (const derivedVariant of [false, true]) {
        const k = createKernel();
        expect(
          k.eval(
            derivedVariant
              ? [
                  "begin",
                  ["fact", "seed", n + 1],
                  [
                    "rule",
                    "mk1",
                    ["exists", ["?s1"], ["r1", "?s1"]],
                    ["seed", n + 1],
                  ],
                  [
                    "rule",
                    "mk2",
                    ["exists", ["?s2"], ["r2", "?s2"]],
                    ["seed", n + 1],
                  ],
                  [
                    "rule",
                    "mkP",
                    ["p", "?c"],
                    ["r1", "?s1"],
                    ["r2", "?s2"],
                    ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
                    ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
                    ["bind", "?c", ["list", "?s1", "?s2"]],
                  ],
                  ["rule", "u", ["u", 1], ["not", ["u", 1]]],
                  [
                    "rule",
                    "egd_u",
                    ["=", "?s1", n + 1],
                    ["r1", "?s1"],
                    ["u", 1],
                  ],
                ]
              : [
                  "begin",
                  ["fact", "p", ["quote", [{ $unknown: 1 }, { $unknown: 2 }]]],
                  ["rule", "u", ["u", 1], ["not", ["u", 1]]],
                  [
                    "rule",
                    "egd_u",
                    ["=", ["quote", { $unknown: 1 }], n + 1],
                    ["u", 1],
                  ],
                ]
          ).tag
        ).toBe("ok");
        const s = k.state.db.evaluateWFS();
        const targetArg = derivedVariant
          ? vArr([
              vRat(rat(BigInt(n + 1))),
              k.state.db
                .query({ rel: "r2", args: [{ tag: "var", name: "?x" }] }, s)[0]
                ?.get("?x") as Val,
            ])
          : vArr([vRat(rat(BigInt(n + 1))), { id: 2, tag: "unknown" }]);
        expect(k.state.db.truthOf("p", [targetArg], s)).toEqual(BEL_U);
        const w = k.state.db.why("p", [targetArg], s);
        expect(w.truth).toEqual(BEL_U);
        expect(w.kind).toBe("undecided");
      }

      // Blocker 3: Mixed-peer and shadowed nested foreign peers MUST fail schema check without unrelated facts:
      for (const prog of [
        [
          "begin",
          [
            "rel",
            "p",
            ["quote", [["or", ["arr", "int"], ["arr", ["not", "int"]]]]],
          ],
          ["fact", "f", n + 42],
          ["fact", "g", ["quote", { $unknown: 99 }]],
          ["rule", "eq", ["=", "?x", "?y"], ["f", "?x"], ["g", "?y"]],
          ["fact", "p", ["quote", [n + 42, n + 42]]],
        ],
        [
          "begin",
          [
            "rel",
            "p",
            ["quote", [["or", ["arr", "int"], ["lit", { $unknown: 99 }]]]],
          ],
          ["fact", "a", ["quote", [n + 1, n + 2]]],
          ["fact", "b", ["quote", { $unknown: 99 }]],
          ["fact", "c", n + 1],
          ["fact", "d", ["quote", { $unknown: 88 }]],
          ["rule", "e1", ["=", "?x", "?y"], ["a", "?x"], ["b", "?y"]],
          ["rule", "e2", ["=", "?x", "?y"], ["c", "?x"], ["d", "?y"]],
          ["fact", "p", ["quote", [n + 1, n + 2]]],
        ],
        [
          "begin",
          [
            "rel",
            "p",
            [
              "quote",
              [
                [
                  "or",
                  ["arr", ["lit", { $unknown: 99 }]],
                  ["arr", ["lit", { $unknown: 100 }]],
                ],
              ],
            ],
          ],
          ["fact", "f", ["quote", { $unknown: 99 }]],
          ["fact", "g", ["quote", { $unknown: 100 }]],
          ["rule", "eq", ["=", "?x", "?y"], ["f", "?x"], ["g", "?y"]],
          ["fact", "p", ["quote", [{ $unknown: 99 }, { $unknown: 99 }]]],
        ],
      ] as JsonExpr[]) {
        const k = createKernel();
        expect(k.eval(prog).tag).toBe("ok");
        const s = k.state.db.evaluateWFS();
        expect(s.converged).toBe(false);
        expect(s.steering?.tag).toBe("err");
        if (s.steering?.tag === "err") {
          expect(s.steering.error).toContain("under EGD equivalence");
        }
      }

      // Blocker 4: 4 groups of 2 foreign peers under BOTH `any` AND `["arr", "any"]` MUST converge cleanly:
      for (const schema of ["any", ["arr", "any"]] as JsonExpr[]) {
        const stmts: JsonExpr[] = [
          ["rel", "p", ["quote", [schema]]],
          ["fact", "seed", n + 1],
          ["rule", "mku", ["exists", ["?u"], ["ru", "?u"]], ["seed", n + 1]],
        ];
        const tupArgs: JsonExpr[] = ["list"];
        const body: JsonExpr[] = [
          ["ru", "?u"],
          ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
        ];
        for (let i = 0; i < 4; i++) {
          stmts.push([
            "rule",
            `ms${i}`,
            ["exists", [`?s${i}`], [`rs${i}`, `?s${i}`]],
            ["seed", n + 1],
          ]);
          stmts.push([
            "rule",
            `es${i}`,
            ["=", `?s${i}`, n + i + 10],
            [`rs${i}`, `?s${i}`],
          ]);
          stmts.push([
            "rule",
            `ef${i}a`,
            ["=", "?g", ["quote", { $unknown: 100 + i * 2 }]],
            [`rs${i}`, `?s${i}`],
            ["ru", "?u"],
            ["when", ["=", ["typeof", `?s${i}`], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
            ["bind", "?g", ["list", `?s${i}`, "?u", i]],
          ]);
          stmts.push([
            "rule",
            `ef${i}b`,
            ["=", "?g", ["quote", { $unknown: 101 + i * 2 }]],
            [`rs${i}`, `?s${i}`],
            ["ru", "?u"],
            ["when", ["=", ["typeof", `?s${i}`], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
            ["bind", "?g", ["list", `?s${i}`, "?u", i]],
          ]);
          body.push(
            [`rs${i}`, `?s${i}`],
            ["when", ["=", ["typeof", `?s${i}`], ["quote", "unknown"]]],
            ["bind", `?g${i}`, ["list", `?s${i}`, "?u", i]]
          );
          tupArgs.push(`?g${i}`);
        }
        stmts.push([
          "rule",
          "mkp",
          ["p", "?t"],
          ...body,
          ["bind", "?t", tupArgs],
        ]);
        const k = createKernel();
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const s = k.state.db.evaluateWFS();
        expect(s.converged).toBe(true);
        expect(s.steering).toBeUndefined();
      }

      // Minor Risk 1: `sameCong` distinguishes equal-length non-equivalent congruence engines:
      const [c1, c2] = [new CongruenceEngine(), new CongruenceEngine()];
      const [ta, tb, tc, td] = [
        ftConst(vStr(`a${n}`)),
        ftConst(vStr(`b${n}`)),
        ftConst(vStr(`c${n}`)),
        ftConst(vStr(`d${n}`)),
      ];
      c1.assertEq(ftApp("f", [tc]), ftApp("f", [td]));
      c1.assertEq(ftApp("f", [ta]), ftApp("f", [tb]));
      c2.assertEq(ftApp("f", [tc]), ftApp("f", [td]));
      c2.assertEq(ta, tb);
      expect(c1.eqs.length).toBe(c2.eqs.length);
      expect(sameCong(c1, c2)).toBe(false);
      expect(sameCong(c2, c2.clone())).toBe(true);

      // Minor Risk 2: Linear Skolem chain of length 63 converges cleanly via acyclic memoization:
      const c63Stmts: JsonExpr[] = [["fact", "seed", n + 1]];
      for (let i = 0; i < 63; i++) {
        c63Stmts.push([
          "rule",
          `cm${i}`,
          ["exists", [`?c${i}`], [`cr${i}`, `?c${i}`]],
          ["seed", n + 1],
        ]);
      }
      c63Stmts.push(["rule", "ce62", ["=", "?c62", n + 1], ["cr62", "?c62"]]);
      for (let i = 0; i < 62; i++) {
        c63Stmts.push([
          "rule",
          `ce${i}`,
          ["=", `?c${i}`, "?a"],
          [`cr${i}`, `?c${i}`],
          [`cr${i + 1}`, `?c${i + 1}`],
          ["when", ["=", ["typeof", `?c${i + 1}`], ["quote", "unknown"]]],
          ["bind", "?a", ["list", `?c${i + 1}`]],
        ]);
      }
      c63Stmts.push([
        "rule",
        "cput",
        ["box", "?a"],
        ["cr0", "?c0"],
        ["when", ["=", ["typeof", "?c0"], ["quote", "unknown"]]],
        ["bind", "?a", ["list", "?c0"]],
      ]);
      const c63K = createKernel();
      expect(c63K.eval(["begin", ...c63Stmts]).tag).toBe("ok");
      expect(c63K.state.db.evaluateWFS().converged).toBe(true);

      // Minor Risk 3 (`bind ?_` non-collision / no key leak) & Minor Risk 5 (`projectQueryRows` immutability):
      const bwc = createKernel();
      expect(bwc.eval(["fact", "a", n + 1]).tag).toBe("ok");
      const bwcQ = bwc.eval([
        "query",
        ["a", "?x"],
        ["bind", "?_", 10],
        ["bind", "?_", 20],
      ]);
      expect(bwcQ.tag).toBe("ok");
      if (bwcQ.tag === "ok" && bwcQ.value.tag === "arr") {
        expect(bwcQ.value.items.length).toBe(1);
        const row = bwcQ.value.items[0];
        expect(row?.tag).toBe("obj");
        if (row?.tag === "obj") {
          expect(row.fields.map(([fk]) => fk)).toEqual(["?x"]);
        }
      }
      const emptySnap = bwc.state.db.evaluateWFS();
      const proj0 = projectQueryRows(
        [new Map([["?__w0", vRat(rat(BigInt(n + 1)))]])],
        new Set(["?__w0"]),
        emptySnap,
        bwc.state.db.valToTerm
      );
      expect(proj0.tag).toBe("arr");
      expect(emptySnap.cong.eqs.length).toBe(0);
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Round-25 regressions: verifyWfsWorld enforces neg bridges, fixpoint negTargets prove wfs, O(V+E) cyclic DAG, De Morgan >64 foreign schemas, depth-6 pair chain, unresolved/6-unknown Leibniz & monotonicity restart, unmaterialized target prove wfs, and diamond why",
    { n: intRange(1, 20) },
    ({ n }) => {
      const vn = vRat(rat(BigInt(n)));
      // Blocker 1: Forged LogicWorld omitting or tampering with $egd_cong negation bridges MUST fail verifyWfsWorld!
      const b1 = createKernel();
      expect(
        b1.eval([
          "begin",
          ["fact", "a", n],
          ["fact", "p", ["quote", [[n]]]],
          ["rule", "r_sk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
          ["rule", "r_egd", ["=", "?s", n], ["u", "?s"]],
          [
            "rule",
            "r_false",
            ["fake", n],
            ["u", "?s"],
            ["bind", "?w", ["list", ["list", "?s"]]],
            ["not", ["p", "?w"]],
          ],
        ]).tag
      ).toBe("ok");
      const b1Snap = b1.state.db.evaluateWFS();
      expect(b1.state.db.truthOf("fake", [vn], b1Snap)).toEqual(BEL_F);
      const forgedRules = [...b1Snap.groundedByKey.values()];
      const forgedUniv = new Set<string>([
        ...b1Snap.baseKeys,
        ...b1Snap.atomsByKey.keys(),
      ]);
      for (const r of forgedRules) {
        for (const a of [r.head, ...r.posBody, ...r.negBody]) {
          forgedUniv.add(a);
        }
      }
      expect(
        verifyWfsWorld(
          b1.state.db.rules,
          b1.state.db.schemas,
          b1Snap.baseKeys,
          b1.state.db.valToTerm,
          {
            baseFacts: [...b1Snap.baseKeys],
            groundRules: forgedRules,
            universe: [...forgedUniv],
          },
          b1Snap
        )
      ).toBe(false);
      // Genuine BEL_T cert emitted by buildWfsCert MUST pass verifyWfsWorld & checkWfsCert!
      const b1Cert = b1.state.db.emitWfsCert("a", [vn], b1Snap);
      expect(b1Cert).toBeDefined();
      if (b1Cert) {
        expect(
          verifyWfsWorld(
            b1.state.db.rules,
            b1.state.db.schemas,
            b1Snap.baseKeys,
            b1.state.db.valToTerm,
            b1Cert,
            b1Snap
          )
        ).toBe(true);
        expect(checkWfsCert(b1Cert, b1Cert, `a(q:${n})`)).toBe(true);
      }

      // Blocker 2: Fixpoint negTargets allows prove wfs on BEL_T atom gated by chained EGD negation!
      const b2 = createKernel();
      const b2Res = b2.eval([
        "begin",
        ["fact", "a", 0],
        ["fact", "u", n],
        ["fact", "v", n + 8],
        ["fact", "m", ["quote", [[n]]]],
        ["fact", "q", ["quote", [[n + 8]]]],
        ["rule", "r_sk1", ["exists", ["?s"], ["u", "?s"]], ["a", 0]],
        ["rule", "r_sk2", ["exists", ["?t"], ["v", "?t"]], ["a", 0]],
        ["rule", "r_egd1", ["=", "?s", n], ["u", "?s"]],
        [
          "rule",
          "r_egd2",
          ["=", "?t", n + 8],
          ["v", "?t"],
          ["u", "?s"],
          ["when", ["not", ["=", "?s", n]]],
          ["bind", "?w", ["list", ["list", "?s"]]],
          ["not", ["m", "?w"]],
        ],
        [
          "rule",
          "r_probe",
          ["bad", n + 1],
          ["v", "?t"],
          ["bind", "?z", ["list", ["list", "?t"]]],
          ["not", ["q", "?z"]],
        ],
        ["rule", "r_win", ["win", n + 2], ["bad", n + 1]],
        [
          "prove",
          {
            kind: ["quote", "wfs"],
            rel: ["quote", "win"],
            args: ["quote", [n + 2]],
          },
        ],
      ]);
      expect(b2Res.tag).toBe("ok");
      expect(b2Res.tag === "ok" ? b2Res.value.tag : undefined).toBe("obj");
      if (b2Res.tag === "ok" && b2Res.value.tag === "obj") {
        expect(b2Res.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
          vStr("proved")
        );
      }

      // Blocker 3: Cyclic unknown DAG (N = 24) resolves in linear time to inconsistent: true (BEL_C)!
      const b3Db = new DatalogEngine();
      const sk = (i: number) => vUnknown(2 * i + 1);
      const tk = (i: number) => vUnknown(2 * i + 2);
      for (let i = 0; i < 24; i++) {
        b3Db.assertFact("eq", [sk(i), vArr([sk(i + 1), tk(i + 1)])]);
        b3Db.assertFact("eq", [tk(i), vArr([sk(i + 1), tk(i + 1)])]);
      }
      b3Db.assertFact("eq", [sk(24), vArr([sk(24)])]);
      b3Db.assertFact("eq", [tk(24), vArr([tk(24)])]);
      b3Db.addRule({
        id: "egd",
        egdEq: [
          { tag: "var", name: "?a" },
          { tag: "var", name: "?b" },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "eq",
              args: [
                { tag: "var", name: "?a" },
                { tag: "var", name: "?b" },
              ],
            },
          },
        ],
      });
      const b3Snap = b3Db.evaluateWFS();
      expect(b3Snap.converged).toBe(true);
      expect(b3Snap.inconsistent).toBe(true);

      // Blocker 4: >64 foreign-equated array MUST pass not(str) and or(arr(any), int), and MUST fail not(arr(not(int)))!
      const mkForeignArrDb = (col: LionSchema): DatalogEngine => {
        const db = new DatalogEngine();
        db.declareRelation("p", [col]);
        const fv = vUnknown(99);
        db.assertFact("p", [vArr([vn, vn, vn, vn, vn, vn, vn])]);
        db.assertFact("eqsrc", [vn, fv]);
        db.addRule({
          id: "egd",
          egdEq: [
            { tag: "var", name: "?a" },
            { tag: "var", name: "?b" },
          ],
          body: [
            {
              tag: "pos",
              goal: {
                rel: "eqsrc",
                args: [
                  { tag: "var", name: "?a" },
                  { tag: "var", name: "?b" },
                ],
              },
            },
          ],
        });
        return db;
      };
      expect(
        mkForeignArrDb({ tag: "not", inner: { tag: "str" } }).evaluateWFS()
          .converged
      ).toBe(true);
      expect(
        mkForeignArrDb({
          tag: "or",
          left: { tag: "arr", elem: { tag: "any" } },
          right: { tag: "int" },
        }).evaluateWFS().converged
      ).toBe(true);
      expect(
        mkForeignArrDb({
          tag: "not",
          inner: { tag: "arr", elem: { tag: "not", inner: { tag: "int" } } },
        }).evaluateWFS().converged
      ).toBe(false);

      // Blocker 5a (depth-6 pair chain), 5b (s1=[s2] & 6-unknown tuple), Monotonicity restart, & Minor Risk 2 (unmaterialized congruent prove wfs):
      const b5a = new DatalogEngine();
      const s = (i: number) => vUnknown(100 + i);
      const a = (i: number) => vUnknown(200 + i);
      b5a.assertFact("eq", [s(0), vArr([a(0), a(1)])]);
      for (let i = 1; i <= 6; i++) {
        b5a.assertFact("eq", [s(i), vArr([s(i - 1), a(i + 1)])]);
      }
      for (let i = 0; i <= 7; i++) {
        b5a.assertFact("eq", [a(i), vRat(rat(BigInt(n + i)))]);
      }
      b5a.assertFact("r", [s(6)]);
      b5a.addRule({
        id: "egd",
        egdEq: [
          { tag: "var", name: "?x" },
          { tag: "var", name: "?y" },
        ],
        body: [
          {
            tag: "pos",
            goal: {
              rel: "eq",
              args: [
                { tag: "var", name: "?x" },
                { tag: "var", name: "?y" },
              ],
            },
          },
        ],
      });
      const b5aSnap = b5a.evaluateWFS();
      expect(b5aSnap.converged).toBe(true);
      let expectedChain: Val = vArr([
        vRat(rat(BigInt(n))),
        vRat(rat(BigInt(n + 1))),
      ]);
      for (let i = 1; i <= 6; i++) {
        expectedChain = vArr([expectedChain, vRat(rat(BigInt(n + i + 1)))]);
      }
      expect(b5aSnap.loKeys.has(atomKey("r", [expectedChain]))).toBe(true);
      expect(b5a.truthOf("r", [expectedChain], b5aSnap)).toEqual(BEL_T);

      const b5b = createKernel();
      const b5bRes = b5b.eval([
        "begin",
        ["fact", "a", n],
        ["fact", "p", ["quote", [[n]]]],
        ["rule", "u", ["u", 1], ["not", ["u", 1]]],
        ["rule", "mk1", ["exists", ["?s1"], ["u1", "?s1"]], ["a", n]],
        ["rule", "mk2", ["exists", ["?s2"], ["u2", "?s2"]], ["a", n]],
        ["rule", "mk3", ["exists", ["?s3"], ["u3", "?s3"]], ["a", n]],
        ["rule", "mk4", ["exists", ["?s4"], ["u4", "?s4"]], ["a", n]],
        ["rule", "mk5", ["exists", ["?s5"], ["u5", "?s5"]], ["a", n]],
        ["rule", "mk6", ["exists", ["?s6"], ["u6", "?s6"]], ["a", n]],
        ["rule", "e1", ["=", "?s1", n], ["u1", "?s1"]],
        ["rule", "e2", ["=", "?s2", n + 1], ["u", 1], ["u2", "?s2"]],
        [
          "rule",
          "e3",
          ["=", "?s3", "?w"],
          ["u3", "?s3"],
          ["u4", "?s4"],
          ["bind", "?w", ["list", "?s4"]],
        ],
        [
          "rule",
          "mkNest",
          ["rn", "?z"],
          ["u3", "?s3"],
          ["bind", "?z", ["list", "?s3"]],
        ],
        [
          "rule",
          "hitNest",
          ["hitn", 1],
          ["rn", "?w"],
          ["bind", "?in", ["nth", "?w", 0]],
          ["when", ["=", ["typeof", "?in"], ["quote", "arr"]]],
        ],
        [
          "rule",
          "mkTup",
          ["rt", "?t"],
          ["u1", "?s1"],
          ["u2", "?s2"],
          ["u3", "?s3"],
          ["u4", "?s4"],
          ["u5", "?s5"],
          ["u6", "?s6"],
          ["bind", "?t", ["list", "?s1", "?s2", "?s3", "?s4", "?s5", "?s6"]],
        ],
        [
          "rule",
          "hitTup",
          ["hitt", 1],
          ["rt", "?t"],
          ["when", ["=", ["nth", "?t", 0], n]],
        ],
        {
          proveNest: [
            "prove",
            {
              kind: ["quote", "wfs"],
              rel: ["quote", "hitn"],
              args: ["quote", [1]],
            },
          ],
          proveTup: [
            "prove",
            {
              kind: ["quote", "wfs"],
              rel: ["quote", "hitt"],
              args: ["quote", [1]],
            },
          ],
        },
      ]);
      expect(b5bRes.tag).toBe("ok");
      if (b5bRes.tag === "ok" && b5bRes.value.tag === "obj") {
        for (const key of ["proveNest", "proveTup"]) {
          const v = b5bRes.value.fields.find(([k]) => k === key)?.[1];
          expect(v?.tag).toBe("obj");
          if (v?.tag === "obj") {
            expect(v.fields.find(([k]) => k === "status")?.[1]).toEqual(
              vStr("proved")
            );
          }
        }
      }
      // Minor Risk 2: end-to-end Lion `prove wfs` on unmaterialized congruent BEL_T target `p([[s1]])` using real branded Skolem!
      const congProveEndToEnd = b5b.eval([
        "let",
        [
          [
            "s1",
            [
              "get",
              [
                "nth",
                [
                  "query",
                  ["u1", "?s"],
                  ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
                ],
                0,
              ],
              ["quote", "?s"],
            ],
          ],
        ],
        [
          "prove",
          {
            kind: ["quote", "wfs"],
            rel: ["quote", "p"],
            args: ["list", ["list", ["list", "s1"]]],
          },
        ],
      ]);
      expect(congProveEndToEnd.tag).toBe("ok");
      expect(
        congProveEndToEnd.tag === "ok" ? congProveEndToEnd.value.tag : undefined
      ).toBe("obj");
      if (
        congProveEndToEnd.tag === "ok" &&
        congProveEndToEnd.value.tag === "obj"
      ) {
        expect(
          congProveEndToEnd.value.fields.find(([k]) => k === "status")?.[1]
        ).toEqual(vStr("proved"));
      }
      const s1Row = b5b.state.db
        .query({
          rel: "u1",
          args: [{ tag: "var", name: "?s" }],
        })
        .find((env) => env.get("?s")?.tag === "unknown");
      expect(s1Row).toBeDefined();
      const s1Val = s1Row?.get("?s");
      if (s1Val) {
        const snap5b = b5b.state.db.evaluateWFS();
        const tgtArgs = [vArr([vArr([s1Val])])];
        const tgtCert = b5b.state.db.emitWfsCert("p", tgtArgs, snap5b);
        expect(tgtCert).toBeDefined();
        if (tgtCert) {
          expect(
            verifyWfsWorld(
              b5b.state.db.rules,
              b5b.state.db.schemas,
              snap5b.baseKeys,
              b5b.state.db.valToTerm,
              tgtCert,
              snap5b,
              { args: tgtArgs, rel: "p" }
            )
          ).toBe(true);
          expect(
            checkWfsCert(tgtCert, tgtCert, congAtomKey(atomKey("p", tgtArgs)))
          ).toBe(true);
        }
      }

      // Minor Risk 3: Diamond why explanation MUST keep both branches labeled kind: "derived"!
      const dm = createKernel();
      expect(
        dm.eval([
          "begin",
          ["fact", "base", n],
          ["rule", "rMid", ["mid", "?x"], ["base", "?x"]],
          ["rule", "rLeft", ["left", "?x"], ["mid", "?x"]],
          ["rule", "rRight", ["right", "?x"], ["mid", "?x"]],
          ["rule", "rTop", ["top", "?x"], ["left", "?x"], ["right", "?x"]],
        ]).tag
      ).toBe("ok");
      const whyTop = dm.state.db.why("top", [vn]);
      expect(whyTop.kind).toBe("derived");
      if (whyTop.kind === "derived" && whyTop.premises) {
        expect(whyTop.premises.length).toBe(2);
        for (const branch of whyTop.premises) {
          expect(branch.kind).toBe("derived");
          if (branch.kind === "derived" && branch.premises) {
            expect(branch.premises[0]?.kind).toBe("derived");
          }
        }
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Round-26 regressions: buildWfsCert forward-closes hi over groundRules, cyclic repPeer & pre-restart dead boom stay consistent, Skolem=foreign lit(u1) preserves Leibniz symmetry, and congruent why deduplicates premises",
    { n: intRange(1, 20) },
    ({ n }) => {
      const vn = vRat(rat(BigInt(n)));
      // Blocker 1a & 1b: Pure Leibniz rule `q(?w) :- p(?w)` from hi0 MUST be forward-closed in buildWfsCert!
      const b1 = createKernel();
      const b1Res = b1.eval([
        "begin",
        ["fact", "a", n],
        ["fact", "c", n],
        ["fact", "p", ["quote", [n]]],
        ["rule", "r_sk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
        ["rule", "r_egd", ["=", "?s", n], ["u", "?s"]],
        [
          "rule",
          "r_hi0_p",
          ["p", "?w"],
          ["u", "?s"],
          ["bind", "?w", ["list", "?s"]],
          ["not", ["c", n]],
        ],
        ["rule", "r_q", ["q", "?w"], ["p", "?w"]],
        [
          "rule",
          "r_neg",
          ["fake", n],
          ["u", "?s"],
          ["bind", "?w", ["list", "?s"]],
          ["not", ["p", "?w"]],
        ],
        [
          "prove",
          { kind: ["quote", "wfs"], rel: ["quote", "a"], args: ["quote", [n]] },
        ],
      ]);
      expect(b1Res.tag).toBe("ok");
      expect(b1Res.tag === "ok" ? b1Res.value.tag : undefined).toBe("obj");
      if (b1Res.tag === "ok" && b1Res.value.tag === "obj") {
        expect(b1Res.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
          vStr("proved")
        );
      }
      // Blocker 1b: Unmaterialized congruent target `p([s])` without `r_neg`:
      const b1b = createKernel();
      const b1bRes = b1b.eval([
        "begin",
        ["fact", "a", n],
        ["fact", "c", n],
        ["fact", "p", ["quote", [n]]],
        ["rule", "r_sk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
        ["rule", "r_egd", ["=", "?s", n], ["u", "?s"]],
        [
          "rule",
          "r_hi0_p",
          ["p", "?w"],
          ["u", "?s"],
          ["bind", "?w", ["list", "?s"]],
          ["not", ["c", n]],
        ],
        ["rule", "r_q", ["q", "?w"], ["p", "?w"]],
        [
          "let",
          [
            [
              "s1",
              [
                "get",
                [
                  "nth",
                  [
                    "query",
                    ["u", "?s"],
                    ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
                  ],
                  0,
                ],
                ["quote", "?s"],
              ],
            ],
          ],
          [
            "prove",
            {
              kind: ["quote", "wfs"],
              rel: ["quote", "p"],
              args: ["list", ["list", "s1"]],
            },
          ],
        ],
      ]);
      expect(b1bRes.tag).toBe("ok");
      expect(b1bRes.tag === "ok" ? b1bRes.value.tag : undefined).toBe("obj");
      if (b1bRes.tag === "ok" && b1bRes.value.tag === "obj") {
        expect(b1bRes.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
          vStr("proved")
        );
      }

      // Blocker 2A (cyclic repPeer in hi0) & 2B (pass-0 pre-restart dead boom): MUST stay consistent with guard = BEL_T!
      const b2a = createKernel();
      expect(
        b2a.eval([
          "begin",
          ["fact", "a", n],
          ["rule", "u", ["u", 1], ["not", ["u", 1]]],
          ["rule", "mk1", ["exists", ["?s1"], ["u1", "?s1"]], ["a", n]],
          ["rule", "e1", ["=", "?s1", n + 10], ["u1", "?s1"]],
          [
            "rule",
            "e_cyc",
            ["=", "?s1", "?w"],
            ["u", 1],
            ["u1", "?s1"],
            ["bind", "?w", ["list", "?s1"]],
          ],
          [
            "rule",
            "mkRt",
            ["rt", "?w"],
            ["u1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["bind", "?w", ["list", "?s1", 1]],
          ],
          [
            "rule",
            "mkGuard",
            ["guard", n],
            ["rt", "?t"],
            ["when", ["=", ["nth", "?t", 0], n + 10]],
          ],
          ["rule", "boom", ["=", 1, 2], ["a", n], ["not", ["guard", n]]],
        ]).tag
      ).toBe("ok");
      const b2aSnap = b2a.state.db.evaluateWFS();
      expect(b2aSnap.converged).toBe(true);
      expect(b2aSnap.inconsistent).toBe(false);
      expect(b2a.state.db.truthOf("guard", [vn], b2aSnap)).toEqual(BEL_T);

      const b2b = createKernel();
      expect(
        b2b.eval([
          "begin",
          ["fact", "a", n],
          ["rule", "u", ["u", 1], ["not", ["u", 1]]],
          ["rule", "mk1", ["exists", ["?s1"], ["u1", "?s1"]], ["a", n]],
          ["rule", "mk2", ["exists", ["?s2"], ["u2", "?s2"]], ["a", n]],
          ["rule", "e1", ["=", "?s1", n + 10], ["u1", "?s1"]],
          ["rule", "e2", ["=", "?s2", n + 20], ["u", 1], ["u2", "?s2"]],
          [
            "rule",
            "mkRt",
            ["rt", "?w"],
            ["u1", "?s1"],
            ["u2", "?s2"],
            ["bind", "?w", ["list", "?s1", "?s2"]],
          ],
          [
            "rule",
            "mkGuard",
            ["guard", n],
            ["rt", "?t"],
            ["when", ["=", ["nth", "?t", 0], n + 10]],
            ["when", ["=", ["typeof", ["nth", "?t", 1]], ["quote", "unknown"]]],
          ],
          ["rule", "boom", ["=", 1, 2], ["a", n], ["not", ["guard", n]]],
        ]).tag
      ).toBe("ok");
      const b2bSnap = b2b.state.db.evaluateWFS();
      expect(b2bSnap.converged).toBe(true);
      expect(b2bSnap.inconsistent).toBe(false);
      expect(b2b.state.db.truthOf("guard", [vn], b2bSnap)).toEqual(BEL_T);

      // Blocker 3: Skolem = foreign unknown under lit(u1) MUST preserve Leibniz symmetry and converge!
      const b3 = new DatalogEngine();
      const u1 = vUnknown(90 + n);
      b3.declareRelation("p", [{ tag: "lit", value: u1 }]);
      expect(b3.assertFact("p", [u1]).tag).toBe("ok");
      expect(b3.assertFact("seed", [vn]).tag).toBe("ok");
      b3.addRule({
        id: "mk_sk",
        existsVars: ["?s"],
        head: { rel: "sk", args: [{ tag: "var", name: "?s" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "seed", args: [{ tag: "val", value: vn }] },
          },
        ],
      });
      b3.addRule({
        id: "eq_sk",
        egdEq: [
          { tag: "var", name: "?s" },
          { tag: "val", value: u1 },
        ],
        body: [
          {
            tag: "pos",
            goal: { rel: "sk", args: [{ tag: "var", name: "?s" }] },
          },
        ],
      });
      const b3Snap = b3.evaluateWFS();
      expect(b3Snap.converged).toBe(true);
      expect(b3Snap.steering).toBeUndefined();
      const b3Sk = b3
        .query({ rel: "sk", args: [{ tag: "var", name: "?s" }] }, b3Snap)
        .find(
          (e) => e.get("?s")?.tag === "unknown" && !Object.is(e.get("?s"), u1)
        )
        ?.get("?s");
      expect(b3Sk).toBeDefined();
      if (b3Sk) {
        const c3 = new CongruenceEngine();
        const ev3: Val[] = [];
        assertEgdValEq(c3, ev3, b3Sk, u1, b3.valToTerm);
        const litCol: LionSchema = { tag: "lit", value: u1 };
        expect(
          checkRowFitsCong([b3Sk], [litCol], c3, ev3, b3.valToTerm, true)
        ).toBe("cong");
        expect(
          checkRowFitsCong([u1], [litCol], c3, ev3, b3.valToTerm, true)
        ).toBe("ok");
      }

      // Minor Risk 4: Congruent `why` deduplicates premises when loHit is also in snap.egdPos!
      const wDup = createKernel();
      expect(
        wDup.eval([
          "begin",
          ["fact", "a", n],
          ["rule", "mk", ["exists", ["?s"], ["p", "?s"]], ["a", n]],
          ["rule", "eq", ["=", "?s", n], ["p", "?s"]],
        ]).tag
      ).toBe("ok");
      const wSnap = wDup.state.db.evaluateWFS();
      const sVal = wDup.state.db
        .query({ rel: "p", args: [{ tag: "var", name: "?s" }] }, wSnap)
        .find((e) => e.get("?s")?.tag === "unknown")
        ?.get("?s");
      expect(sVal).toBeDefined();
      if (sVal) {
        const whyC = wDup.state.db.why("p", [vArr([sVal])], wSnap);
        // On p(n) vs p(s), query unmaterialized p([[s]]) when p([[n]]) is used as EGD premise:
        expect(whyC.kind).toBe("absent");
      }
      const wDup2 = createKernel();
      expect(
        wDup2.eval([
          "begin",
          ["fact", "a", n],
          ["fact", "p", ["quote", [[n]]]],
          ["rule", "mk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
          ["rule", "eq", ["=", "?s", n], ["u", "?s"], ["p", ["quote", [[n]]]]],
        ]).tag
      ).toBe("ok");
      const wSnap2 = wDup2.state.db.evaluateWFS();
      const sVal2 = wDup2.state.db
        .query({ rel: "u", args: [{ tag: "var", name: "?s" }] }, wSnap2)
        .find((e) => e.get("?s")?.tag === "unknown")
        ?.get("?s");
      expect(sVal2).toBeDefined();
      if (sVal2) {
        const whyUnmat = wDup2.state.db.why(
          "p",
          [vArr([vArr([sVal2])])],
          wSnap2
        );
        expect(whyUnmat.kind).toBe("derived");
        if (whyUnmat.kind === "derived" && whyUnmat.premises) {
          const keys = whyUnmat.premises.map((pr) =>
            atomKey(pr.atom.rel, pr.atom.args)
          );
          expect(new Set(keys).size).toBe(keys.length);
        }
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Round-27 regressions: #cong namespace blocks forged BEL_F q(1) and proves 6-rule paradox targets, multi-value Kahn preserves convergence/antitonicity/constant-invariance/CALM monotonicity, and reflexive sameCong matches empty",
    { n: intRange(1, 20) },
    ({ n }) => {
      const vn = vRat(rat(BigInt(n)));
      // Blocker 1A: Forged un-suffixed $egd_cong or un-rewritten negBody MUST be rejected, and #cong bridge cannot fire r_q!
      const b1a = createKernel();
      expect(
        b1a.eval([
          "begin",
          ["fact", "a", n],
          ["fact", "c", n],
          ["fact", "p", ["quote", [n]]],
          ["rule", "r_sk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
          ["rule", "r_egd", ["=", "?s", n], ["u", "?s"]],
          [
            "rule",
            "r_hi0_p",
            ["p", "?w"],
            ["u", "?s"],
            ["when", ["not", ["=", "?s", n]]],
            ["bind", "?w", ["list", "?s"]],
            ["not", ["c", n]],
          ],
          [
            "rule",
            "r_q",
            ["q", n],
            ["p", "?w"],
            ["when", ["not", ["=", "?w", ["quote", [n]]]]],
          ],
          [
            "rule",
            "r_neg",
            ["fake", n],
            ["u", "?s"],
            ["bind", "?w", ["list", "?s"]],
            ["not", ["p", "?w"]],
          ],
        ]).tag
      ).toBe("ok");
      const s1a = b1a.state.db.evaluateWFS();
      expect(b1a.state.db.truthOf("q", [vn], s1a)).toEqual(BEL_F);
      const rawRules = [...s1a.groundedByKey.values()];
      const req1a = computeNegBridges(
        s1a,
        b1a.state.db.valToTerm,
        rawRules.flatMap((r) => r.negBody)
      );
      const rw1a = (r: (typeof rawRules)[number]) => ({
        ...r,
        negBody: r.negBody.map((nk) =>
          req1a.bridgedNegs.has(nk) ? congAtomKey(nk) : nk
        ),
      });
      const pSkKey = [...s1a.atomsByKey.keys()].find((x) =>
        x.startsWith("p([sk:")
      );
      const uSkKey = [...s1a.atomsByKey.keys()].find((x) =>
        x.startsWith("u(sk:")
      );
      expect(pSkKey).toBeDefined();
      expect(uSkKey).toBeDefined();
      if (pSkKey && uSkKey) {
        const forgedGr = [
          ...rawRules.map(rw1a),
          ...req1a.rulesByKey.values(),
          {
            head: pSkKey,
            negBody: [],
            posBody: [atomKey("p", [vArr([vn])]), uSkKey],
            ruleId: "$egd_cong",
          },
        ];
        const u1a = new Set<string>([
          ...s1a.baseKeys,
          ...s1a.atomsByKey.keys(),
        ]);
        for (const r of forgedGr) {
          for (const a of [r.head, ...r.posBody, ...r.negBody]) {
            u1a.add(a);
          }
        }
        expect(
          verifyWfsWorld(
            b1a.state.db.rules,
            b1a.state.db.schemas,
            s1a.baseKeys,
            b1a.state.db.valToTerm,
            {
              baseFacts: [...s1a.baseKeys],
              groundRules: forgedGr,
              universe: [...u1a],
            },
            s1a,
            { args: [vn], rel: "q" }
          )
        ).toBe(false);
        // Fake #cong suffix on unbridged negation `c(n)#cong` MUST also be rejected!
        const fakeSuffixGr = [
          ...rawRules.map((r) => ({
            ...rw1a(r),
            negBody: r.negBody.map((nk) =>
              nk === `c(q:${n})` ? congAtomKey(nk) : (rw1a(r).negBody[0] ?? nk)
            ),
          })),
          ...req1a.rulesByKey.values(),
        ];
        const u1aFake = new Set<string>([...u1a, congAtomKey(`c(q:${n})`)]);
        expect(
          verifyWfsWorld(
            b1a.state.db.rules,
            b1a.state.db.schemas,
            s1a.baseKeys,
            b1a.state.db.valToTerm,
            {
              baseFacts: [...s1a.baseKeys],
              groundRules: fakeSuffixGr,
              universe: [...u1aFake],
            },
            s1a
          )
        ).toBe(false);
      }

      // Blocker 1B + 6-rule paradox: prove wfs MUST prove a(n), good(n), AND unmaterialized p([s]) with and without r_neg!
      for (const withNeg of [false, true]) {
        const kp = createKernel();
        const stmts: JsonExpr[] = [
          ["fact", "a", n],
          ["fact", "c", n],
          ["fact", "p", ["quote", [n]]],
          ["rule", "r_sk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
          [
            "rule",
            "r_hi0_p",
            ["p", "?w"],
            ["u", "?s"],
            ["when", ["not", ["=", "?s", n]]],
            ["bind", "?w", ["list", "?s"]],
            ["not", ["c", n]],
          ],
          [
            "rule",
            "r_q",
            ["q", n],
            ["p", "?w"],
            ["when", ["not", ["=", "?w", ["quote", [n]]]]],
          ],
          ["rule", "r_good", ["good", n], ["a", n], ["not", ["q", n]]],
          ["rule", "r_egd", ["=", "?s", n], ["u", "?s"], ["good", n]],
        ];
        if (withNeg) {
          stmts.push([
            "rule",
            "r_neg",
            ["fake", n],
            ["u", "?s"],
            ["bind", "?w", ["list", "?s"]],
            ["not", ["p", "?w"]],
          ]);
        }
        expect(kp.eval(["begin", ...stmts]).tag).toBe("ok");
        for (const expr of [
          [
            "prove",
            {
              kind: ["quote", "wfs"],
              rel: ["quote", "a"],
              args: ["quote", [n]],
            },
          ],
          [
            "prove",
            {
              kind: ["quote", "wfs"],
              rel: ["quote", "good"],
              args: ["quote", [n]],
            },
          ],
          [
            "let",
            [
              [
                "s",
                [
                  "get",
                  [
                    "nth",
                    ["query", ["u", "?s"], ["when", ["not", ["=", "?s", n]]]],
                    0,
                  ],
                  ["quote", "?s"],
                ],
              ],
            ],
            [
              "prove",
              {
                kind: ["quote", "wfs"],
                rel: ["quote", "p"],
                args: ["list", ["list", "s"]],
              },
            ],
          ],
        ] as JsonExpr[]) {
          const pr = kp.eval(expr);
          expect(pr.tag).toBe("ok");
          expect(pr.tag === "ok" ? pr.value.tag : undefined).toBe("obj");
          if (pr.tag === "ok" && pr.value.tag === "obj") {
            expect(pr.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
              vStr("proved")
            );
          }
        }
      }

      // Blocker 2A: Conflict-free multi-peer `[u1]` & `[u2]` converges cleanly (no period-2 oscillation)!
      const b2a = createKernel();
      expect(
        b2a.eval([
          "begin",
          ["fact", "a", n],
          ["rule", "u", ["u", 1], ["not", ["u", 1]]],
          ["rule", "sk", ["exists", ["?s"], ["sk", "?s"]], ["a", n]],
          [
            "rule",
            "p_comp",
            ["p", "?c"],
            ["u", 1],
            ["sk", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s", ["quote", { $unknown: 99 }]]],
          ],
          [
            "rule",
            "e_real",
            ["=", "?s", ["quote", [{ $unknown: 2 }]]],
            ["sk", "?s"],
          ],
          [
            "rule",
            "e_flip",
            ["=", "?s", ["quote", [{ $unknown: 1 }]]],
            ["sk", "?s"],
            ["not", ["saved", 1]],
          ],
          [
            "rule",
            "boom",
            ["boom", 1],
            ["p", "?x"],
            [
              "when",
              ["=", "?x", ["quote", [[{ $unknown: 2 }], { $unknown: 99 }]]],
            ],
          ],
          ["rule", "saved", ["saved", 1], ["a", n], ["not", ["boom", 1]]],
        ]).tag
      ).toBe("ok");
      const s2a = b2a.state.db.evaluateWFS();
      expect(s2a.converged).toBe(true);
      expect(s2a.inconsistent).toBe(false);
      expect(b2a.state.db.truthOf("a", [vn], s2a)).toEqual(BEL_T);

      // Blocker 2B: Dead EGD `s = 1` vs real `s = 2` preserves WFS antitonicity & proves base fact `a(n)`!
      const b2b = createKernel();
      const pr2b = b2b.eval([
        "begin",
        ["fact", "a", n],
        ["rule", "u", ["u", 1], ["not", ["u", 1]]],
        ["rule", "dead", ["dead", 1], ["a", n], ["not", ["a", n]]],
        ["rule", "sk", ["exists", ["?s"], ["sk", "?s"]], ["a", n]],
        [
          "rule",
          "p_comp",
          ["p", "?c"],
          ["u", 1],
          ["sk", "?s"],
          ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
          ["bind", "?c", ["list", "?s", ["quote", { $unknown: 99 }]]],
        ],
        ["rule", "e_real", ["=", "?s", n + 2], ["sk", "?s"]],
        ["rule", "e_dead", ["=", "?s", n], ["dead", 1], ["sk", "?s"]],
        [
          "rule",
          "boom",
          ["boom", 1],
          ["p", "?x"],
          ["when", ["=", "?x", ["quote", [n + 2, { $unknown: 99 }]]]],
        ],
        ["rule", "saved", ["saved", 1], ["a", n], ["not", ["boom", 1]]],
        [
          "prove",
          { kind: ["quote", "wfs"], rel: ["quote", "a"], args: ["quote", [n]] },
        ],
      ]);
      expect(pr2b.tag).toBe("ok");
      expect(pr2b.tag === "ok" ? pr2b.value.tag : undefined).toBe("obj");
      if (pr2b.tag === "ok" && pr2b.value.tag === "obj") {
        expect(pr2b.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
          vStr("proved")
        );
      }

      // Blocker 2D: Pure positive CALM monotonicity when adding consistent EGD `s = [u1]` alongside `s = [u2]`!
      for (const addU1 of [false, true]) {
        const kc = createKernel();
        const stmts: JsonExpr[] = [
          ["fact", "a", n],
          ["rule", "sk", ["exists", ["?s"], ["sk", "?s"]], ["a", n]],
          [
            "rule",
            "p_comp",
            ["p", "?c"],
            ["sk", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?c", ["list", "?s", ["quote", { $unknown: 99 }]]],
          ],
          [
            "rule",
            "e2",
            ["=", "?s", ["quote", [{ $unknown: 2 }]]],
            ["sk", "?s"],
          ],
          [
            "rule",
            "obs",
            ["obs", n],
            ["p", "?x"],
            [
              "when",
              ["=", "?x", ["quote", [[{ $unknown: 2 }], { $unknown: 99 }]]],
            ],
          ],
        ];
        if (addU1) {
          stmts.push([
            "rule",
            "e1",
            ["=", "?s", ["quote", [{ $unknown: 1 }]]],
            ["sk", "?s"],
          ]);
        }
        expect(kc.eval(["begin", ...stmts]).tag).toBe("ok");
        expect(kc.state.db.truthOf("obs", [vn])).toEqual(BEL_T);
      }

      // Minor Risk 1: `sameCong` treats reflexive axiom `assertEq(n, n)` as semantically equal to empty congruence!
      const cRefl = new CongruenceEngine();
      cRefl.assertEq(ftConst(vn), ftConst(vn));
      expect(sameCong(cRefl, new CongruenceEngine())).toBe(true);
      expect(sameCong(new CongruenceEngine(), cRefl)).toBe(true);
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Round-28 regressions: $cong_refl is reserved in S-expr rules and safe via direct TS addRule; Tarjan SCC cycle pruning preserves fact-order, rule-order, and dead-rule invariance",
    { n: intRange(1, 20) },
    ({ n }) => {
      // Blocker 1: S-expr ["rule", "$cong_refl", ...] MUST be rejected, while direct TS addRule MUST NOT break prove wfs!
      const kRes = createKernel();
      expect(
        kRes.eval(["rule", "$cong_refl", ["p", "?x"], ["q", "?x"]]).tag
      ).toBe("err");
      const kDirect = createKernel();
      expect(kDirect.eval(["fact", "q", n]).tag).toBe("ok");
      kDirect.state.db.addRule({
        id: "$cong_refl",
        head: { rel: "p", args: [{ tag: "var", name: "?x" }] },
        body: [
          {
            tag: "pos",
            goal: { rel: "q", args: [{ tag: "var", name: "?x" }] },
          },
        ],
      });
      for (const rel of ["q", "p"]) {
        const pr = kDirect.eval([
          "prove",
          { kind: ["quote", "wfs"], rel: ["quote", rel], args: ["quote", [n]] },
        ]);
        expect(pr.tag).toBe("ok");
        expect(pr.tag === "ok" ? pr.value.tag : undefined).toBe("obj");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
      }

      // Blocker 2A: Fact-order invariance on symmetric mixed cyclic+acyclic classes in hiStep!
      const runOrder = (flipFacts: boolean, flipRules: boolean) => {
        const k = createKernel();
        const facts: JsonExpr[] = flipFacts
          ? [
              ["fact", "init", 2],
              ["fact", "init", 1],
              ["fact", "val", 2, n + 20],
              ["fact", "val", 1, n + 10],
              ["fact", "edge", 2, 1],
              ["fact", "edge", 1, 2],
            ]
          : [
              ["fact", "init", 1],
              ["fact", "init", 2],
              ["fact", "val", 1, n + 10],
              ["fact", "val", 2, n + 20],
              ["fact", "edge", 1, 2],
              ["fact", "edge", 2, 1],
            ];
        const eRules: JsonExpr[] = [
          [
            "rule",
            "ec",
            ["=", "?s", "?v"],
            ["val", "?id", "?v"],
            ["mk", "?id", "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["not", ["u", 1]],
          ],
          [
            "rule",
            "cyc",
            ["=", "?s1", "?l2"],
            ["edge", "?i", "?j"],
            ["mk", "?i", "?s1"],
            ["mk", "?j", "?s2"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?l2", ["list", "?s2"]],
            ["not", ["u", 1]],
          ],
        ];
        if (flipRules) {
          eRules.reverse();
        }
        expect(
          k.eval([
            "begin",
            ...facts,
            ["fact", "a", n],
            ["rule", "u", ["u", 1], ["not", ["u", 1]]],
            [
              "rule",
              "mk",
              ["exists", ["?s"], ["mk", "?id", "?s"]],
              ["init", "?id"],
            ],
            ...eRules,
            [
              "rule",
              "p",
              ["p", "?l"],
              ["mk", "?id", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
              ["bind", "?l", ["list", "?s"]],
            ],
            [
              "rule",
              "q1",
              ["q", n],
              ["p", "?x"],
              ["when", ["=", "?x", ["list", ["list", n + 20]]]],
            ],
            ["rule", "win", ["win", n], ["a", n], ["not", ["q", n]]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        const pr = k.eval([
          "prove",
          {
            kind: ["quote", "wfs"],
            rel: ["quote", "win"],
            args: ["quote", [n]],
          },
        ]);
        const vn = vRat(rat(BigInt(n)));
        return {
          q: k.state.db.truthOf("q", [vn], snap),
          status:
            pr.tag === "ok" && pr.value.tag === "obj"
              ? pr.value.fields.find(([fk]) => fk === "status")?.[1]
              : undefined,
          win: k.state.db.truthOf("win", [vn], snap),
        };
      };
      const baseOrd = runOrder(false, false);
      expect(baseOrd).toEqual({ q: BEL_F, status: vStr("proved"), win: BEL_T });
      expect(runOrder(true, false)).toEqual(baseOrd);
      expect(runOrder(false, true)).toEqual(baseOrd);
      expect(runOrder(true, true)).toEqual(baseOrd);

      // Blocker 2B: Dead EGD rule guarded by `not b(n)` (where `b(n) = BEL_T`) MUST NOT leak into final fixpoint!
      const runDead = (withDead: boolean) => {
        const k = createKernel();
        const stmts: JsonExpr[] = [
          ["fact", "a", n],
          ["rule", "u", ["u", 1], ["not", ["u", 1]]],
          ["rule", "r_c", ["c", n], ["a", n], ["not", ["a", n]]],
          ["rule", "r_b", ["b", n], ["a", n], ["not", ["c", n]]],
          ["rule", "mk1", ["exists", ["?s1"], ["mk1", "?s1"]], ["a", n]],
          ["rule", "mk2", ["exists", ["?s2"], ["mk2", "?s2"]], ["a", n]],
          [
            "rule",
            "e1_hi0",
            ["=", "?s1", n + 10],
            ["c", n],
            ["mk1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
          ],
          ...(withDead
            ? ([
                [
                  "rule",
                  "e2_dead",
                  ["=", "?s2", n + 20],
                  ["mk2", "?s2"],
                  ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
                  ["not", ["b", n]],
                ],
              ] as JsonExpr[])
            : []),
          [
            "rule",
            "e1",
            ["=", "?s1", n + 10],
            ["mk1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["not", ["u", 1]],
          ],
          [
            "rule",
            "e2",
            ["=", "?s2", n + 20],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["not", ["u", 1]],
          ],
          [
            "rule",
            "e3",
            ["=", "?s1", "?l2"],
            ["mk1", "?s1"],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?l2", ["list", "?s2"]],
            ["not", ["u", 1]],
          ],
          [
            "rule",
            "e4",
            ["=", "?s2", "?l1"],
            ["mk1", "?s1"],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?l1", ["list", "?s1"]],
            ["not", ["u", 1]],
          ],
          [
            "rule",
            "p1",
            ["p", "?l"],
            ["mk1", "?s1"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["bind", "?l", ["list", "?s1"]],
          ],
          [
            "rule",
            "p2",
            ["p", "?l"],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?l", ["list", "?s2"]],
          ],
          [
            "rule",
            "q20",
            ["q20", n],
            ["p", "?x"],
            ["when", ["=", "?x", ["list", ["list", n + 20]]]],
          ],
          ["rule", "win20", ["win20", n], ["a", n], ["not", ["q20", n]]],
        ];
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        const vn = vRat(rat(BigInt(n)));
        return {
          b: k.state.db.truthOf("b", [vn], snap),
          q20: k.state.db.truthOf("q20", [vn], snap),
          win20: k.state.db.truthOf("win20", [vn], snap),
        };
      };
      const deadOff = runDead(false);
      expect(deadOff).toEqual({ b: BEL_T, q20: BEL_F, win20: BEL_T });
      expect(runDead(true)).toEqual(deadOff);
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Round-29 regressions: assertEgdValEq order-invariance & monotonicity, dead-rule isolation across 4-node SCC cycles, 257-fact/18-strata BEL_U cycles + WfsCert, and verifyWfsWorld $cong_refl/hole defense",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));

      // Blocker 1A: fact-order invariance & positive EGD monotonicity in assertEgdValEq
      const runB1 = (flip: boolean, extraLit: boolean) => {
        const k = createKernel();
        const facts: JsonExpr[] = flip
          ? [
              ["fact", "order", 2],
              ["fact", "order", 1],
            ]
          : [
              ["fact", "order", 1],
              ["fact", "order", 2],
            ];
        const stmts: JsonExpr[] = [
          ...facts,
          ["fact", "seed", n],
          ["rule", "mk1", ["exists", ["?s"], ["k1", "?s"]], ["seed", n]],
          ["rule", "mk2", ["exists", ["?s"], ["k2", "?s"]], ["seed", n]],
          ["rule", "p0", ["p", "?u2"], ["k2", "?u2"]],
          ["rule", "e1", ["=", "?s", n], ["k1", "?s"]],
          [
            "rule",
            "e_wrap",
            ["=", "?u2", "?w"],
            ["order", "?id"],
            ["k1", "?s"],
            ["k2", "?u2"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?u2"], ["quote", "unknown"]]],
            [
              "bind",
              "?w",
              ["if", ["=", "?id", 1], ["list", "?s"], ["quote", [n]]],
            ],
          ],
          [
            "rule",
            "win",
            ["win", n],
            ["p", "?x"],
            ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
            ["when", ["=", ["typeof", ["nth", "?x", 0]], ["quote", "unknown"]]],
          ],
          ...(extraLit
            ? ([
                ["rule", "e_lit", ["=", "?u2", ["quote", [n]]], ["k2", "?u2"]],
              ] as JsonExpr[])
            : []),
        ];
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        const pr = k.eval([
          "prove",
          {
            kind: ["quote", "wfs"],
            rel: ["quote", "win"],
            args: ["quote", [n]],
          },
        ]);
        const status =
          pr.tag === "ok" && pr.value.tag === "obj"
            ? pr.value.fields.find(([f]) => f === "status")?.[1]
            : undefined;
        return {
          pCount: [...snap.loKeys].filter((x) => x.startsWith("p(")).length,
          proved: status?.tag === "str" && status.value === "proved",
          win: k.state.db.truthOf("win", [vn], snap),
        };
      };
      const b1Base = runB1(false, false);
      expect(b1Base).toEqual({ pCount: 3, proved: true, win: BEL_T });
      expect(runB1(true, false)).toEqual(b1Base);
      expect(runB1(true, true)).toEqual(b1Base);

      // Blocker 1B: 6-way rule-order permutation of [u1=u3, u2=[u1], u2=[u3]] + WfsCert
      const perms = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ];
      const b1Perms = perms.map((perm) => {
        const db = new DatalogEngine();
        const [u1, u2, u3] = [
          vUnknown(n * 10 + 1),
          vUnknown(n * 10 + 2),
          vUnknown(n * 10 + 3),
        ];
        db.assertFact("seed", [vn]);
        db.assertFact("p", [u2]);
        const rs = [
          {
            body: [
              {
                goal: {
                  args: [{ tag: "val" as const, value: vn }],
                  rel: "seed",
                },
                tag: "pos" as const,
              },
            ],
            egdEq: [
              { tag: "val" as const, value: u1 },
              { tag: "val" as const, value: u3 },
            ] as const,
            id: "r0",
          },
          {
            body: [
              {
                goal: {
                  args: [{ tag: "val" as const, value: vn }],
                  rel: "seed",
                },
                tag: "pos" as const,
              },
            ],
            egdEq: [
              { tag: "val" as const, value: u2 },
              { tag: "val" as const, value: vArr([u1]) },
            ] as const,
            id: "r1",
          },
          {
            body: [
              {
                goal: {
                  args: [{ tag: "val" as const, value: vn }],
                  rel: "seed",
                },
                tag: "pos" as const,
              },
            ],
            egdEq: [
              { tag: "val" as const, value: u2 },
              { tag: "val" as const, value: vArr([u3]) },
            ] as const,
            id: "r2",
          },
        ];
        for (const i of perm) {
          db.addRule(rs[i] as (typeof rs)[number]);
        }
        const snap = db.evaluateWFS();
        const c1 = db.emitWfsCert("p", [vArr([u1])], snap);
        const c3 = db.emitWfsCert("p", [vArr([u3])], snap);
        expect(c1).toBeDefined();
        expect(c3).toBeDefined();
        if (c1 !== undefined && c3 !== undefined) {
          expect(
            checkWfsCert(c1, c1, atomKey("p", [vArr([u1])])) &&
              verifyWfsWorld(
                db.rules,
                db.schemas,
                snap.baseKeys,
                db.valToTerm,
                c1,
                snap
              )
          ).toBe(true);
          expect(
            checkWfsCert(c3, c3, atomKey("p", [vArr([u3])])) &&
              verifyWfsWorld(
                db.rules,
                db.schemas,
                snap.baseKeys,
                db.valToTerm,
                c3,
                snap
              )
          ).toBe(true);
        }
        return [...snap.loKeys].filter((x) => x.startsWith("p(")).sort();
      });
      for (const rows of b1Perms) {
        expect(rows).toEqual(b1Perms[0]);
        expect(rows.length).toBe(3);
      }

      // Blocker 2A: stratified dead rule `not b(n)` MUST NOT leak into lo_final
      const runB2 = (withDead: boolean) => {
        const k = createKernel();
        const stmts: JsonExpr[] = [
          ["fact", "a", n],
          ["fact", "b", n],
          ["rule", "r_c", ["c", n], ["a", n], ["not", ["a", n]]],
          ["rule", "r_d", ["d", n], ["a", n], ["not", ["c", n]]],
          ["rule", "mk1", ["exists", ["?s1"], ["mk1", "?s1"]], ["a", n]],
          ["rule", "mk2", ["exists", ["?s2"], ["mk2", "?s2"]], ["a", n]],
          ["rule", "mk3", ["exists", ["?s3"], ["mk3", "?s3"]], ["a", n]],
          ["rule", "mk4", ["exists", ["?s4"], ["mk4", "?s4"]], ["a", n]],
          [
            "rule",
            "e_12",
            ["=", "?s1", "?s2"],
            ["mk1", "?s1"],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
          ],
          [
            "rule",
            "mk_p3",
            ["p3", "?v"],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["bind", "?v", ["list", ["list", ["list", "?s2", "?s2"]]]],
          ],
          [
            "rule",
            "e_s4",
            ["=", "?s4", "?pair"],
            ["mk1", "?s1"],
            ["mk2", "?s2"],
            ["mk4", "?s4"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s4"], ["quote", "unknown"]]],
            ["when", ["not", ["=", "?s1", "?s2"]]],
            ["bind", "?pair", ["list", "?s1", "?s2"]],
            ["not", ["d", n]],
          ],
          [
            "rule",
            "e_s3",
            ["=", "?s3", "?w4"],
            ["mk3", "?s3"],
            ["mk4", "?s4"],
            ["when", ["=", ["typeof", "?s3"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s4"], ["quote", "unknown"]]],
            ["bind", "?w4", ["list", "?s4"]],
            ["not", ["d", n]],
          ],
          [
            "rule",
            "q_rule",
            ["q", "?w3"],
            ["mk3", "?s3"],
            ["when", ["=", ["typeof", "?s3"], ["quote", "unknown"]]],
            ["bind", "?w3", ["list", "?s3"]],
            ["not", ["d", n]],
          ],
          [
            "rule",
            "leak3",
            ["leak3", n],
            ["p3", "?x"],
            ["mk1", "?s1"],
            ["mk2", "?s2"],
            ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
            ["when", ["=", ["typeof", "?s2"], ["quote", "unknown"]]],
            ["when", ["not", ["=", "?s1", "?s2"]]],
            ["when", ["=", "?x", ["list", ["list", ["list", "?s1", "?s2"]]]]],
          ],
          ...(withDead
            ? ([
                [
                  "rule",
                  "e_dead",
                  ["=", "?s4", "?w3"],
                  ["mk3", "?s3"],
                  ["mk4", "?s4"],
                  ["when", ["=", ["typeof", "?s3"], ["quote", "unknown"]]],
                  ["when", ["=", ["typeof", "?s4"], ["quote", "unknown"]]],
                  ["bind", "?w3", ["list", "?s3"]],
                  ["not", ["b", n]],
                ],
              ] as JsonExpr[])
            : []),
        ];
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        return {
          leak3: k.state.db.truthOf("leak3", [vn], snap),
          p3Lo: [...snap.loKeys].filter((x) => x.startsWith("p3(")).length,
        };
      };
      expect(runB2(false)).toEqual({ leak3: BEL_F, p3Lo: 2 });
      expect(runB2(true)).toEqual({ leak3: BEL_F, p3Lo: 2 });

      // Blocker 2B: Hardened 4-node shortcut-with-cycle + dead rule + mutually recursive copy rules
      const runHardDead = (withDead: boolean) => {
        const db = new DatalogEngine();
        const [u1, u2, s0, s1, s2, s3] = [1, 2, 3, 4, 5, 6].map((k) =>
          vUnknown(n * 20 + k)
        ) as [Val, Val, Val, Val, Val, Val];
        const posA = {
          goal: { args: [{ tag: "val" as const, value: vn }], rel: "a" },
          tag: "pos" as const,
        };
        const notD = {
          goal: { args: [{ tag: "val" as const, value: vn }], rel: "d" },
          tag: "neg" as const,
        };
        db.assertFact("a", [vn]);
        db.assertFact("b", [vn]);
        db.addRule({
          body: [
            posA,
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "a" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "c" },
          id: "r_c",
        });
        db.addRule({
          body: [
            posA,
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "c" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "d" },
          id: "r_d",
        });
        db.addRule({
          body: [posA],
          egdEq: [
            { tag: "val", value: u1 },
            { tag: "val", value: u2 },
          ],
          id: "e_u",
        });
        db.assertFact("p3", [vArr([vArr([u2]), vArr([vArr([vArr([u2])])])])]);
        db.addRule({
          body: [posA, notD],
          egdEq: [
            { tag: "val", value: s0 },
            { tag: "val", value: vArr([u1]) },
          ],
          id: "es0",
        });
        db.addRule({
          body: [posA, notD],
          egdEq: [
            { tag: "val", value: s1 },
            { tag: "val", value: vArr([s0]) },
          ],
          id: "es1",
        });
        db.addRule({
          body: [posA, notD],
          egdEq: [
            { tag: "val", value: s2 },
            { tag: "val", value: vArr([s1]) },
          ],
          id: "es2",
        });
        db.addRule({
          body: [posA, notD],
          egdEq: [
            { tag: "val", value: s3 },
            { tag: "val", value: vArr([s0, vArr([vArr([vArr([u2])])])]) },
          ],
          id: "es3a",
        });
        db.addRule({
          body: [posA, notD],
          egdEq: [
            { tag: "val", value: s3 },
            { tag: "val", value: vArr([s0, s2]) },
          ],
          id: "es3b",
        });
        db.addRule({
          body: [posA, notD],
          head: { args: [{ tag: "val", value: vArr([s3]) }], rel: "q" },
          id: "rq",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "x", tag: "var" }], rel: "q" },
              tag: "pos",
            },
          ],
          head: { args: [{ name: "x", tag: "var" }], rel: "r1" },
          id: "cp1",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "x", tag: "var" }], rel: "r1" },
              tag: "pos",
            },
          ],
          head: { args: [{ name: "x", tag: "var" }], rel: "r2" },
          id: "cp2",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "x", tag: "var" }], rel: "r2" },
              tag: "pos",
            },
          ],
          head: { args: [{ name: "x", tag: "var" }], rel: "r1" },
          id: "cp3",
        });
        if (withDead) {
          db.addRule({
            body: [
              posA,
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "b" },
                tag: "neg",
              },
            ],
            egdEq: [
              { tag: "val", value: s0 },
              { tag: "val", value: vArr([s3]) },
            ],
            id: "e_dead",
          });
        }
        const snap = db.evaluateWFS();
        return {
          converged: snap.converged,
          p3Hi: [...snap.hiKeys].filter((x) => x.startsWith("p3(")).sort(),
          p3Lo: [...snap.loKeys].filter((x) => x.startsWith("p3(")).sort(),
        };
      };
      const hardOff = runHardDead(false);
      expect(hardOff.converged).toBe(true);
      expect(runHardDead(true)).toEqual(hardOff);

      // Blocker 3A & 3B: 257-fact BEL_U cycle (with & without sB=n) + 18-strata conflict-merge WfsCert
      for (const pureTwoCycle of [false, true]) {
        const db = new DatalogEngine();
        const [sA, sB] = [vUnknown(n * 30 + 1), vUnknown(n * 30 + 2)];
        db.assertFact("seed", [vn]);
        db.assertFact("go_0", [vn]);
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "u" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "seed" },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: sA },
            { tag: "val", value: vArr([sB]) },
          ],
          id: "e1",
        });
        if (!pureTwoCycle) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "seed" },
                tag: "pos",
              },
            ],
            egdEq: [
              { tag: "val", value: sB },
              { tag: "val", value: vn },
            ],
            id: "e2",
          });
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "u" },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: sB },
            { tag: "val", value: vArr([sA]) },
          ],
          id: "e3",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "go_0" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "blk1" },
          id: "blk1",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "blk1" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "go1" },
          id: "go1",
        });
        for (let i = 0; i < 257; i++) {
          db.assertFact("p_arg", [vArr([sA, vRat(rat(BigInt(i)))])]);
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "go1" },
              tag: "pos",
            },
            {
              goal: { args: [{ name: "x", tag: "var" }], rel: "p_arg" },
              tag: "pos",
            },
          ],
          head: {
            args: [{ name: "x", tag: "var" }],
            rel: "p",
          },
          id: "p_all",
        });
        const snap = db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.steering).toBeUndefined();
        expect([...snap.loKeys].every((k) => snap.hiKeys.has(k))).toBe(true);
        expect([...snap.loKeys].filter((k) => k.startsWith("p(")).length).toBe(
          514
        );
      }

      // 18-strata conflict-merge BEL_U + WfsCert verification
      {
        const db = new DatalogEngine();
        const [sA, sB] = [vUnknown(n * 40 + 1), vUnknown(n * 40 + 2)];
        db.assertFact("seed", [vn]);
        db.assertFact("go_0", [vn]);
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "u" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "seed" },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: sA },
            { tag: "val", value: vArr([sB]) },
          ],
          id: "e1",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "seed" },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: sB },
            { tag: "val", value: vn },
          ],
          id: "e2",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "u" },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: sA },
            { tag: "val", value: sB },
          ],
          id: "em",
        });
        for (let s = 1; s <= 18; s++) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: `go_${s - 1}` },
                tag: "neg",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: `blk_${s}` },
            id: `blk_${s}`,
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: `blk_${s}` },
                tag: "neg",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: `go_${s}` },
            id: `go_${s}`,
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: `go_${s}` },
                tag: "pos",
              },
            ],
            head: {
              args: [{ tag: "val", value: vArr([sA, vRat(rat(BigInt(s)))]) }],
              rel: "p",
            },
            id: `p_${s}`,
          });
        }
        const snap = db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect([...snap.loKeys].every((k) => snap.hiKeys.has(k))).toBe(true);
        const tgt = [vArr([vArr([vn]), vRat(rat(18n))])];
        const cert = db.emitWfsCert("p", tgt, snap);
        expect(cert).toBeDefined();
        if (cert !== undefined) {
          expect(checkWfsCert(cert, cert, atomKey("p", tgt))).toBe(true);
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              snap.baseKeys,
              db.valToTerm,
              cert,
              snap
            )
          ).toBe(true);
        }
      }

      // Minor 2: verifyWfsWorld rejects holed targetAtom and extra unreferenced $cong_refl
      {
        const db = new DatalogEngine();
        db.assertFact("a", [vn]);
        const snap = db.evaluateWFS();
        const cert = db.emitWfsCert("a", [vn], snap);
        expect(cert).toBeDefined();
        if (cert !== undefined) {
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              snap.baseKeys,
              db.valToTerm,
              cert,
              snap,
              { args: [vHole("h")], rel: "a" }
            )
          ).toBe(false);
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              snap.baseKeys,
              db.valToTerm,
              {
                ...cert,
                groundRules: [
                  ...cert.groundRules,
                  {
                    head: `${atomKey("a", [vn])}#cong`,
                    negBody: [],
                    posBody: [atomKey("a", [vn])],
                    ruleId: "$cong_refl",
                  },
                ],
                universe: [...cert.universe, `${atomKey("a", [vn])}#cong`],
              },
              snap
            )
          ).toBe(false);
        }
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "Round-30 regressions: cyclic EGD order-invariance, wrapped cyclic termination, SCC-symmetric extraClassSeeds & frozen subtrees, phantom loToHiClass pruning, 25-strata hiPrefixClass, 257-fact sibling slot + WfsCert, and symmetric #cong head rejection",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));

      // Blocker 1: fwd vs rev fact-order on u=[u] vs u=[[u]] (both base and acyclic-$egd_cong gated)
      const runB1 = (rev: boolean) => {
        const db = new DatalogEngine();
        const u = vUnknown(n * 100 + 1);
        const u1 = vArr([u]);
        const u2 = vArr([u1]);
        db.assertFact("p", [u]);
        const pairs: readonly [Val, Val][] = [
          [vArr([vStr("1"), u]), vArr([vStr("1"), u1])],
          [vArr([vStr("2"), u]), vArr([vStr("2"), u2])],
        ];
        for (const [a, b] of rev ? [...pairs].reverse() : pairs) {
          db.assertFact("eqw", [a, b]);
        }
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "eqw",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "egd",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "p" },
              tag: "pos",
            },
            makeDeferredFilter(["?x"], (e) => {
              const x = e.get("?x");
              return ok(
                x !== undefined && x.tag === "arr" && x.items[0]?.tag === "arr"
              );
            }),
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "nested" },
          id: "chk",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "nested" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "win" },
          id: "win",
        });
        const s = db.evaluateWFS();
        return {
          converged: s.converged,
          nested: db.truthOf("nested", [vn], s),
          win: db.truthOf("win", [vn], s),
        };
      };
      const b1Fwd = runB1(false);
      expect(b1Fwd.converged).toBe(true);
      expect(runB1(true)).toEqual(b1Fwd);

      // Blocker 2: wrapped cyclic class ["box", u] through copy rule MUST terminate cleanly
      {
        const db = new DatalogEngine();
        const u = vUnknown(n * 100 + 2);
        db.assertFact("p", [vArr([vStr("box"), u])]);
        db.assertFact("e", [u, vArr([u])]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?w", tag: "var" }], rel: "p" },
              tag: "pos",
            },
          ],
          head: { args: [{ name: "?w", tag: "var" }], rel: "p2" },
          id: "p2",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "egd_cyc",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?w", tag: "var" }], rel: "p2" },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
            {
              evalFn: (e) => {
                const w = e.get("?w");
                if (
                  w !== undefined &&
                  w.tag === "arr" &&
                  w.items.length === 2
                ) {
                  const [h, t] = w.items;
                  if (h !== undefined && t !== undefined) {
                    return ok(vArr([h, vArr([t])]));
                  }
                }
                return ok(vn);
              },
              freeVars: ["?w"],
              tag: "compute",
              targetVar: "?w2",
            },
          ],
          egdEq: [
            { name: "?w", tag: "var" },
            { name: "?w2", tag: "var" },
          ],
          id: "egd_wrap",
        });
        const s = db.evaluateWFS();
        expect(s.converged).toBe(true);
        expect(s.steering).toBeUndefined();
      }

      // Blocker 3: SCC-symmetric extraClassSeeds order-invariance + end-to-end ping-pong termination
      {
        const runSeeds = (flip: boolean) => {
          const db = new DatalogEngine();
          const uA = vUnknown(n * 100 + 10);
          const uB = vUnknown(n * 100 + 11);
          const uC = vUnknown(n * 100 + 12);
          const uD = vUnknown(n * 100 + 13);
          const cong = new CongruenceEngine();
          const egdVals: Val[] = [
            uA,
            vArr([uB]),
            uC,
            vArr([uD]),
            uB,
            uC,
            uD,
            uA,
          ];
          for (let i = 0; i < egdVals.length; i += 2) {
            const lv = egdVals[i];
            const rv = egdVals[i + 1];
            if (lv !== undefined && rv !== undefined) {
              cong.assertEq(db.valToTerm(lv), db.valToTerm(rv));
            }
          }
          const entries: [string, Val][] = [
            [valKey(vArr([uB])), vArr([uB])],
            [valKey(vArr([uD])), vArr([uD])],
          ];
          if (flip) {
            entries.reverse();
          }
          const seeds = new Map(entries);
          const cyc = new Set<string>();
          const active = new Map<string, Val>([
            [valKey(vArr([vStr("tag"), uA])), vArr([vStr("tag"), uA])],
            ...egdVals.map((v): [string, Val] => [valKey(v), v]),
          ]);
          const lens: number[] = [];
          for (let r = 0; r < 4; r++) {
            const cp = concreteCompoundPeers(
              active.values(),
              cong,
              egdVals,
              db.valToTerm,
              seeds,
              cyc
            );
            expect(cp.overflow).toBe(false);
            const added = cp.peers.filter((p) => !active.has(valKey(p)));
            lens.push(added.length);
            for (const p of added) {
              active.set(valKey(p), p);
            }
          }
          return { keys: [...active.keys()].sort(), lens };
        };
        const f3 = runSeeds(false);
        expect(f3.lens).toEqual([1, 0, 0, 0]);
        expect(runSeeds(true)).toEqual(f3);

        const db = new DatalogEngine();
        const uA = vUnknown(n * 100 + 14);
        const uB = vUnknown(n * 100 + 15);
        const uC = vUnknown(n * 100 + 16);
        const uD = vUnknown(n * 100 + 17);
        db.assertFact("w", [vArr([vStr("tag"), uA])]);
        db.assertFact("w2", [vArr([vStr("tag"), uC])]);
        db.assertFact("e_lo", [uA, vArr([uB])]);
        db.assertFact("e_lo", [uC, vArr([uD])]);
        db.assertFact("e_hi", [uB, uC]);
        db.assertFact("e_hi", [uD, uA]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e_lo",
              },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "r_lo",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e_hi",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "r_hi",
        });
        const s = db.evaluateWFS();
        expect(s.converged).toBe(true);
        expect(s.steering).toBeUndefined();
        expect([...s.loKeys].every((k) => s.hiKeys.has(k))).toBe(true);
      }

      // Blocker 4: phantom Pass-0 loToHiClass seeds MUST be pruned before final hi_final
      const runB4 = (preSeed: boolean) => {
        const db = new DatalogEngine();
        const uA = vUnknown(n * 100 + 20);
        const uB = vUnknown(n * 100 + 21);
        const uX = vUnknown(n * 100 + 22);
        const uC = vUnknown(n * 100 + 23);
        db.assertFact("p", [vArr([vStr("p"), uA])]);
        if (preSeed) {
          db.assertFact("p", [vArr([vStr("p"), vArr([uB])])]);
        }
        db.assertFact("e_ab", [uA, vArr([uB])]);
        db.assertFact("e_merge", [uA, uB]);
        db.assertFact("r", [vArr([vStr("r"), uX])]);
        db.assertFact("e_xc", [uX, vArr([uC])]);
        db.assertFact("e_cx", [uC, vArr([uX])]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?a", tag: "var" },
                  { name: "?b", tag: "var" },
                ],
                rel: "e_ab",
              },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { name: "?b", tag: "var" },
          ],
          id: "egd_ab",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?a", tag: "var" },
                  { name: "?b", tag: "var" },
                ],
                rel: "e_merge",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { name: "?b", tag: "var" },
          ],
          id: "egd_m",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?v", tag: "var" }], rel: "p" },
              tag: "pos",
            },
            makeDeferredFilter(["?v"], (e) => {
              const v = e.get("?v");
              return ok(
                v !== undefined && v.tag === "arr" && v.items[1]?.tag === "arr"
              );
            }),
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          head: { args: [], rel: "bad" },
          id: "bad",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?a", tag: "var" },
                  { name: "?b", tag: "var" },
                ],
                rel: "e_xc",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "bad" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { name: "?b", tag: "var" },
          ],
          id: "egd_xc",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?a", tag: "var" },
                  { name: "?b", tag: "var" },
                ],
                rel: "e_cx",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { name: "?b", tag: "var" },
          ],
          id: "egd_cx",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?v", tag: "var" }], rel: "r" },
              tag: "pos",
            },
            makeDeferredFilter(["?v"], (e) => {
              const v = e.get("?v");
              return ok(
                v !== undefined && v.tag === "arr" && v.items[1]?.tag === "arr"
              );
            }),
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "leaked" },
          id: "leak",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "leaked" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "clean" },
          id: "clean",
        });
        const s = db.evaluateWFS();
        return {
          clean: db.truthOf("clean", [vn], s),
          converged: s.converged,
          leaked: db.truthOf("leaked", [vn], s),
        };
      };
      // Under consistent 2-valued world `u = TRUE` (`bad = FALSE`, `not bad = TRUE`),
      // `uX = [uC]` fires acyclically (while `uC = [uX]` is blocked by `u`), so `leaked`
      // holds and `clean` is false; hence both are `BEL_U` (never unsound `clean = BEL_T`),
      // and evaluation stays strictly rule-order invariant (`runB4(false) === runB4(true)`).
      expect(runB4(false)).toEqual({
        clean: BEL_U,
        converged: true,
        leaked: BEL_U,
      });
      expect(runB4(false)).toEqual(runB4(true));

      // Blocker 5: 25-stratum BEL_U cycle opening at stratum 25 converges in 1 restart pass
      {
        const db = new DatalogEngine();
        const strata = 25;
        db.assertFact("s", [vStr("0")]);
        for (let i = 1; i <= strata; i++) {
          db.addRule({
            body: [
              {
                goal: {
                  args: [{ tag: "val", value: vStr(String(i - 1)) }],
                  rel: "s",
                },
                tag: "neg",
              },
            ],
            head: { args: [{ tag: "val", value: vStr(String(i)) }], rel: "b" },
            id: `b_${i}`,
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [{ tag: "val", value: vStr(String(i)) }],
                  rel: "b",
                },
                tag: "neg",
              },
            ],
            head: { args: [{ tag: "val", value: vStr(String(i)) }], rel: "s" },
            id: `s_${i}`,
          });
        }
        const uA = vUnknown(n * 100 + 30);
        const uB = vUnknown(n * 100 + 31);
        db.assertFact("w", [vArr([vStr("tag"), uB])]);
        db.assertFact("e1", [uA, vArr([uB])]);
        db.assertFact("e2", [uB, vArr([uA])]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e1",
              },
              tag: "pos",
            },
            {
              goal: {
                args: [{ tag: "val", value: vStr(String(strata - 1)) }],
                rel: "s",
              },
              tag: "neg",
            },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "egd1",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e2",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "egd2",
        });
        const s = db.evaluateWFS();
        expect(s.converged).toBe(true);
        expect(s.steering).toBeUndefined();
        expect(db.truthOf("s", [vStr(String(strata))], s)).toEqual(BEL_T);
      }

      // Blocker 6: 257-fact sibling slot [[t,[uB]], uA] expands cleanly with WfsCert + Minor 1 #cong symmetry
      {
        const db = new DatalogEngine();
        const uA = vUnknown(n * 100 + 40);
        const uB = vUnknown(n * 100 + 41);
        for (let i = 0; i < 257; i++) {
          db.assertFact("base", [vStr(`r${i}`), vArr([vStr("t"), uA])]);
        }
        db.assertFact("e_lo", [uA, vArr([uB])]);
        db.assertFact("e_hi", [uA, uB]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e_lo",
              },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "egd_lo",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?x", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "e_hi",
              },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?x", tag: "var" },
            { name: "?y", tag: "var" },
          ],
          id: "egd_hi",
        });
        db.addRule({
          body: [
            {
              goal: {
                args: [
                  { name: "?i", tag: "var" },
                  { name: "?x", tag: "var" },
                ],
                rel: "base",
              },
              tag: "pos",
            },
            makeDeferredFilter(["?x"], (e) => {
              const x = e.get("?x");
              return ok(
                x !== undefined && x.tag === "arr" && x.items[1]?.tag === "arr"
              );
            }),
            {
              evalFn: (e) => {
                const x = e.get("?x");
                return ok(x === undefined ? vn : vArr([x, uA]));
              },
              freeVars: ["?x"],
              tag: "compute",
              targetVar: "?w",
            },
          ],
          head: {
            args: [
              { name: "?i", tag: "var" },
              { name: "?w", tag: "var" },
            ],
            rel: "wrap",
          },
          id: "wrap",
        });
        const s = db.evaluateWFS();
        expect(s.converged).toBe(true);
        expect(s.steering).toBeUndefined();
        expect([...s.loKeys].every((k) => s.hiKeys.has(k))).toBe(true);
        expect([...s.loKeys].filter((k) => k.startsWith("wrap(")).length).toBe(
          514
        );
        const tgt: Val[] = [
          vStr("r42"),
          vArr([vArr([vStr("t"), vArr([uB])]), vArr([uB])]),
        ];
        const cert = db.emitWfsCert("wrap", tgt, s);
        expect(cert).toBeDefined();
        if (cert !== undefined) {
          expect(checkWfsCert(cert, cert, atomKey("wrap", tgt))).toBe(true);
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              s.baseKeys,
              db.valToTerm,
              cert,
              s
            )
          ).toBe(true);
        }
      }

      // Minor 1: extra unreferenced `$egd_cong` `#cong` head rejected symmetrically
      {
        const db = new DatalogEngine();
        const u = vUnknown(n * 100 + 50);
        db.assertFact("a", [u]);
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: u }], rel: "a" },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: u },
            { tag: "val", value: vn },
          ],
          id: "e1",
        });
        const s = db.evaluateWFS();
        const cert = db.emitWfsCert("a", [vn], s);
        expect(cert).toBeDefined();
        if (cert !== undefined) {
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              s.baseKeys,
              db.valToTerm,
              {
                ...cert,
                groundRules: [
                  ...cert.groundRules,
                  {
                    head: `${atomKey("a", [vn])}#cong`,
                    negBody: [],
                    posBody: [atomKey("a", [u])],
                    ruleId: "$egd_cong",
                  },
                ],
                universe: [...cert.universe, `${atomKey("a", [vn])}#cong`],
              },
              s
            )
          ).toBe(false);
        }
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Round-31 regressions: buildCycleOracle full-subtree rule-order invariance, unconditional EGD monotonicity + self-consistent retroactive cycle replay, post-loop cyclicSeedProduced order-invariance, and self-defeating BEL_U + bystander sticky pruning",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));
      const v1 = vRat(rat(1n));

      // Blocker 1: compound [[u], 1] absent from egdVals MUST be rule-order invariant
      const runB1 = (flip: boolean) => {
        const db = new DatalogEngine();
        const u = vUnknown(n * 200 + 1);
        const w = vArr([vArr([u]), vn]);
        db.assertFact("seed", [v1]);
        db.assertFact("p", [u]);
        db.assertFact("q", [vArr([u, vn])]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        const rEgd2 = {
          body: [
            {
              goal: { args: [{ tag: "val" as const, value: v1 }], rel: "seed" },
              tag: "pos" as const,
            },
            { goal: { args: [], rel: "u" }, tag: "neg" as const },
          ],
          egdEq: [
            { tag: "val" as const, value: u },
            { tag: "val" as const, value: vArr([u]) },
          ] as readonly [
            { tag: "val"; value: Val },
            { tag: "val"; value: Val },
          ],
          id: "r_egd_2",
        };
        const rEgd3 = {
          body: [
            {
              goal: { args: [{ tag: "val" as const, value: v1 }], rel: "seed" },
              tag: "pos" as const,
            },
            { goal: { args: [], rel: "u" }, tag: "neg" as const },
          ],
          egdEq: [
            { tag: "val" as const, value: vArr([u, vn]) },
            { tag: "val" as const, value: w },
          ] as readonly [
            { tag: "val"; value: Val },
            { tag: "val"; value: Val },
          ],
          id: "r_egd_3",
        };
        for (const r of flip ? [rEgd3, rEgd2] : [rEgd2, rEgd3]) {
          db.addRule(r);
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "q" },
              tag: "pos",
            },
            makeDeferredFilter(["?x"], (e) => {
              const x = e.get("?x");
              return ok(
                x !== undefined && x.tag === "arr" && x.items[0]?.tag === "arr"
              );
            }),
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "hit" },
          id: "hit",
        });
        const s = db.evaluateWFS();
        return {
          converged: s.converged,
          hiCount: s.hiKeys.size,
          hit: db.truthOf("hit", [vn], s),
          inconsistent: s.inconsistent,
          loCount: s.loKeys.size,
        };
      };
      const b1Fwd = runB1(false);
      expect(b1Fwd.converged).toBe(true);
      expect(b1Fwd.inconsistent).toBe(false);
      expect(runB1(true)).toEqual(b1Fwd);

      // Blocker 2: rule-order invariance between r_p_noncyc and r_egd2
      const runB2 = (flip: boolean) => {
        const db = new DatalogEngine();
        const u = vUnknown(n * 200 + 2);
        const w = vUnknown(n * 200 + 3);
        db.assertFact("seed", [v1]);
        db.assertFact("p", [u]);
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: v1 }], rel: "seed" },
              tag: "pos",
            },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          egdEq: [
            { tag: "val", value: u },
            { tag: "val", value: vArr([w]) },
          ],
          id: "r_egd1",
        });
        const rNonCyc = {
          body: [
            {
              goal: { args: [{ tag: "val" as const, value: v1 }], rel: "seed" },
              tag: "pos" as const,
            },
          ],
          head: { args: [{ tag: "val" as const, value: w }], rel: "tag" },
          id: "r_p_noncyc",
        };
        const rEgd2 = {
          body: [
            {
              goal: { args: [{ tag: "val" as const, value: v1 }], rel: "seed" },
              tag: "pos" as const,
            },
            { goal: { args: [], rel: "u" }, tag: "neg" as const },
          ],
          egdEq: [
            { tag: "val" as const, value: w },
            { tag: "val" as const, value: u },
          ] as readonly [
            { tag: "val"; value: Val },
            { tag: "val"; value: Val },
          ],
          id: "r_egd2",
        };
        for (const r of flip ? [rEgd2, rNonCyc] : [rNonCyc, rEgd2]) {
          db.addRule(r);
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "p" },
              tag: "pos",
            },
            makeDeferredFilter(["?x"], (e) => ok(e.get("?x")?.tag === "arr")),
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "hit" },
          id: "hit",
        });
        const s = db.evaluateWFS();
        return {
          converged: s.converged,
          hiCount: s.hiKeys.size,
          hit: db.truthOf("hit", [vn], s),
          inconsistent: s.inconsistent,
          loCount: s.loKeys.size,
        };
      };
      const b2Fwd = runB2(false);
      expect(b2Fwd.converged).toBe(true);
      expect(b2Fwd.inconsistent).toBe(false);
      expect(runB2(true)).toEqual(b2Fwd);

      // Blocker 3: asserting redundant BEL_T base fact b(1) vs 3-hop derivation MUST match
      // for BOTH direct `u2 = [[u2]]` AND hardened retroactive replay `u2 = [u99], u99 = u2 :- b(1)`
      for (const hardened of [false, true] as const) {
        const runB3 = (baseB: boolean) => {
          const db = new DatalogEngine();
          const u2 = vUnknown(n * 200 + 10);
          const u99 = vUnknown(n * 200 + 11);
          db.assertFact("a", [v1]);
          if (baseB) {
            db.assertFact("b", [v1]);
          }
          db.assertFact("p", [u2]);
          db.addRule({
            body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
            head: { args: [], rel: "u" },
            id: "u",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: v1 }], rel: "a" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: v1 }], rel: "m1" },
            id: "r_m1",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: v1 }], rel: "m1" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: v1 }], rel: "m2" },
            id: "r_m2",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: v1 }], rel: "m2" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: v1 }], rel: "b" },
            id: "r_b",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: v1 }], rel: "a" },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
            ],
            egdEq: [
              { tag: "val", value: u2 },
              {
                tag: "val",
                value: hardened ? vArr([u99]) : vArr([vArr([u2])]),
              },
            ],
            id: "r_e1",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: v1 }], rel: "b" },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
            ],
            egdEq: [
              { tag: "val", value: hardened ? u99 : u2 },
              { tag: "val", value: hardened ? u2 : vArr([u2]) },
            ],
            id: "r_e2",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "p" },
                tag: "pos",
              },
              makeDeferredFilter(["?x"], (e) => ok(e.get("?x")?.tag === "arr")),
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "hit" },
            id: "hit",
          });
          const s = db.evaluateWFS();
          return {
            b: db.truthOf("b", [v1], s),
            converged: s.converged,
            hiKeys: [...s.hiKeys].sort(),
            hit: db.truthOf("hit", [vn], s),
            inconsistent: s.inconsistent,
            loKeys: [...s.loKeys].sort(),
          };
        };
        const r3Base = runB3(true);
        const r3Hops = runB3(false);
        expect(r3Base.converged).toBe(true);
        expect(r3Base.inconsistent).toBe(false);
        expect(r3Base.b).toEqual(BEL_T);
        expect(r3Hops).toEqual(r3Base);
      }

      // Self-consistent replay: pure self-triggering cycle in hi MUST NOT ghost-suppress p([u2])
      // (even when egd1 is hi-only so loToHi cannot mask ghost suppression!), AND mixed independent +
      // self-triggering cycles MUST suppress ONLY the independent cycle
      {
        const runSelfTrig = (
          withIndep: boolean,
          baseB: boolean,
          hiOnlyEgd1 = false
        ) => {
          const db = new DatalogEngine();
          const u1 = vUnknown(n * 200 + 20);
          const u2 = vUnknown(n * 200 + 21);
          db.assertFact("p", [u1]);
          db.assertFact("e1", [u1, vArr([u2])]);
          db.addRule({
            body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
            head: { args: [], rel: "u" },
            id: "u",
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e1",
                },
                tag: "pos",
              },
              ...(hiOnlyEgd1
                ? [{ goal: { args: [], rel: "u" }, tag: "neg" as const }]
                : []),
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd1",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vArr([u2]) }], rel: "p" },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
            ],
            egdEq: [
              { tag: "val", value: u2 },
              { tag: "val", value: vArr([u1]) },
            ],
            id: "r_cyc",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vArr([u2]) }], rel: "p" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "hit" },
            id: "hit",
          });
          if (withIndep) {
            const u3 = vUnknown(n * 200 + 22);
            const u4 = vUnknown(n * 200 + 23);
            db.assertFact("a", [v1]);
            if (baseB) {
              db.assertFact("b", [v1]);
            }
            db.assertFact("q", [u3]);
            db.addRule({
              body: [
                {
                  goal: { args: [{ tag: "val", value: v1 }], rel: "a" },
                  tag: "pos",
                },
              ],
              head: { args: [{ tag: "val", value: v1 }], rel: "m1" },
              id: "im1",
            });
            db.addRule({
              body: [
                {
                  goal: { args: [{ tag: "val", value: v1 }], rel: "m1" },
                  tag: "pos",
                },
              ],
              head: { args: [{ tag: "val", value: v1 }], rel: "b" },
              id: "ib",
            });
            db.addRule({
              body: [
                {
                  goal: { args: [{ tag: "val", value: v1 }], rel: "a" },
                  tag: "pos",
                },
                { goal: { args: [], rel: "u" }, tag: "neg" },
              ],
              egdEq: [
                { tag: "val", value: u3 },
                { tag: "val", value: vArr([u4]) },
              ],
              id: "ie1",
            });
            db.addRule({
              body: [
                {
                  goal: { args: [{ tag: "val", value: v1 }], rel: "b" },
                  tag: "pos",
                },
                { goal: { args: [], rel: "u" }, tag: "neg" },
              ],
              egdEq: [
                { tag: "val", value: u4 },
                { tag: "val", value: u3 },
              ],
              id: "ie2",
            });
            db.addRule({
              body: [
                {
                  goal: { args: [{ name: "?x", tag: "var" }], rel: "q" },
                  tag: "pos",
                },
                makeDeferredFilter(["?x"], (e) =>
                  ok(e.get("?x")?.tag === "arr")
                ),
              ],
              head: { args: [{ tag: "val", value: vn }], rel: "qhit" },
              id: "qhit",
            });
          }
          const s = db.evaluateWFS();
          return {
            converged: s.converged,
            db,
            hiEqs: s.hiCong?.eqs.length ?? 0,
            hit: db.truthOf("hit", [vn], s),
            inconsistent: s.inconsistent,
            qhit: db.truthOf("qhit", [vn], s),
            s,
          };
        };
        const pureY = runSelfTrig(false, false);
        expect(pureY.converged).toBe(true);
        expect(pureY.inconsistent).toBe(false);
        expect(pureY.hiEqs).toBe(2);
        expect(pureY.hit).toEqual(BEL_T);
        const yCert = pureY.db.emitWfsCert("hit", [vn], pureY.s);
        expect(yCert).toBeDefined();
        if (yCert !== undefined) {
          expect(checkWfsCert(yCert, yCert, atomKey("hit", [vn]))).toBe(true);
          expect(
            verifyWfsWorld(
              pureY.db.rules,
              pureY.db.schemas,
              pureY.s.baseKeys,
              pureY.db.valToTerm,
              yCert,
              pureY.s
            )
          ).toBe(true);
        }
        const mixBase = runSelfTrig(true, true, true);
        const mixHops = runSelfTrig(true, false, true);
        expect(mixBase.inconsistent).toBe(false);
        expect(mixHops.inconsistent).toBe(false);
        expect(mixBase.hit).toEqual(BEL_U);
        expect(mixHops.hit).toEqual(BEL_U);
        expect(mixHops.hiEqs).toBe(4);
        expect(mixHops.qhit).toEqual(mixBase.qhit);
        expect(mixHops.qhit).toEqual(BEL_F);
        const hiOnlyY = runSelfTrig(false, false, true);
        expect(hiOnlyY.converged).toBe(true);
        expect(hiOnlyY.inconsistent).toBe(false);
        expect(hiOnlyY.hiEqs).toBe(2);
        expect(hiOnlyY.hit).toEqual(BEL_U);
      }

      // Blocker 4: concreteCompoundPeers [v1, v2] vs [v2, v1] AND end-to-end WFS order-invariance
      {
        const uA = vUnknown(n * 200 + 30);
        const uB = vUnknown(n * 200 + 31);
        const uC = vUnknown(n * 200 + 32);
        const db0 = new DatalogEngine();
        const cong = new CongruenceEngine();
        const egdVals: Val[] = [uA, vArr([uB]), uB, vArr([uA]), uC, vn];
        for (let i = 0; i < egdVals.length; i += 2) {
          const lv = egdVals[i];
          const rv = egdVals[i + 1];
          if (lv !== undefined && rv !== undefined) {
            cong.assertEq(db0.valToTerm(lv), db0.valToTerm(rv));
          }
        }
        const seeds = new Map<string, Val>([[valKey(vArr([uB])), vArr([uB])]]);
        const vOne = vArr([uA, uC]);
        const vTwo = vArr([vArr([uB]), vn]);
        const runDirect = (flip: boolean) => {
          const cyc = new Set<string>();
          const r = concreteCompoundPeers(
            flip ? [vTwo, vOne] : [vOne, vTwo],
            cong.clone(),
            egdVals,
            db0.valToTerm,
            seeds,
            cyc
          );
          return {
            cyc: [...cyc].sort(),
            overflow: r.overflow,
            peers: [...new Set(r.peers.map(valKey))].sort(),
          };
        };
        const dFwd = runDirect(false);
        expect(dFwd.overflow).toBe(false);
        expect(runDirect(true)).toEqual(dFwd);

        const runE2e = (flip: boolean) => {
          const db = new DatalogEngine();
          db.assertFact("seed", [v1]);
          db.assertFact("e_ab", [uA, vArr([uB])]);
          db.assertFact("e_ba", [uB, vArr([uA])]);
          db.assertFact("e_cn", [uC, vn]);
          db.assertFact("base", [vArr([vStr("b"), uA])]);
          db.addRule({
            body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
            head: { args: [], rel: "u" },
            id: "u",
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e_ab",
                },
                tag: "pos",
              },
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd_ab",
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e_ba",
                },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd_ba",
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e_cn",
                },
                tag: "pos",
              },
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd_cn",
          });
          const rV1 = {
            body: [
              {
                goal: {
                  args: [{ tag: "val" as const, value: v1 }],
                  rel: "seed",
                },
                tag: "pos" as const,
              },
            ],
            head: { args: [{ tag: "val" as const, value: vOne }], rel: "bag" },
            id: "r_v1",
          };
          const rV2 = {
            body: [
              {
                goal: {
                  args: [{ tag: "val" as const, value: v1 }],
                  rel: "seed",
                },
                tag: "pos" as const,
              },
            ],
            head: { args: [{ tag: "val" as const, value: vTwo }], rel: "bag" },
            id: "r_v2",
          };
          for (const r of flip ? [rV2, rV1] : [rV1, rV2]) {
            db.addRule(r);
          }
          const s = db.evaluateWFS();
          return {
            converged: s.converged,
            hi: [...s.hiKeys].sort(),
            lo: [...s.loKeys].sort(),
          };
        };
        const eFwd = runE2e(false);
        expect(eFwd.converged).toBe(true);
        expect(runE2e(true)).toEqual(eFwd);
      }

      // Blocker 5 + Bystander sticky pruning: self-defeating BEL_U congruence cycle (even & odd parity)
      // converges cleanly with WfsCert, AND an unrelated bystander gated by `not kill` is pruned cleanly
      for (const oddParity of [false, true] as const) {
        for (const sameGate of [false, true] as const) {
          const db = new DatalogEngine();
          const u = vUnknown(n * 200 + 40);
          const v = vUnknown(n * 200 + 41);
          const u2 = vUnknown(n * 200 + 42);
          const v2 = vUnknown(n * 200 + 43);
          db.assertFact("p", [u]);
          db.assertFact("p2", [u2]);
          db.assertFact("e_uv", [u, vArr([v])]);
          db.assertFact("e_vu", [v, vArr([u])]);
          db.assertFact("e_u2v2", [u2, vArr([v2])]);
          db.assertFact("e_v2u2", [v2, vArr([u2])]);
          db.addRule({
            body: [{ goal: { args: [], rel: "u_self" }, tag: "neg" }],
            head: { args: [], rel: "u_self" },
            id: "u_self",
          });
          db.addRule({
            body: [{ goal: { args: [], rel: "u_self" }, tag: "neg" }],
            head: { args: [], rel: "cyc" },
            id: "mk_cyc",
          });
          if (oddParity) {
            db.addRule({
              body: [{ goal: { args: [], rel: "kill" }, tag: "neg" }],
              head: { args: [], rel: "alive" },
              id: "mk_alive",
            });
            db.addRule({
              body: [
                {
                  goal: {
                    args: [
                      { name: "?x", tag: "var" },
                      { name: "?y", tag: "var" },
                    ],
                    rel: "e_uv",
                  },
                  tag: "pos",
                },
                { goal: { args: [], rel: "alive" }, tag: "pos" },
              ],
              egdEq: [
                { name: "?x", tag: "var" },
                { name: "?y", tag: "var" },
              ],
              id: "egd_uv",
            });
          } else {
            db.addRule({
              body: [
                {
                  goal: {
                    args: [
                      { name: "?x", tag: "var" },
                      { name: "?y", tag: "var" },
                    ],
                    rel: "e_uv",
                  },
                  tag: "pos",
                },
                { goal: { args: [], rel: "kill" }, tag: "neg" },
              ],
              egdEq: [
                { name: "?x", tag: "var" },
                { name: "?y", tag: "var" },
              ],
              id: "egd_uv",
            });
          }
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e_vu",
                },
                tag: "pos",
              },
              { goal: { args: [], rel: "cyc" }, tag: "pos" },
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd_vu",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "p" },
                tag: "pos",
              },
              makeDeferredFilter(["?x"], (e) => ok(e.get("?x")?.tag === "arr")),
            ],
            head: { args: [], rel: "kill" },
            id: "mk_kill",
          });
          // Bystander gated by `not kill`:
          // - When `sameGate=true`, both `e_u2v2` and `e_v2u2` share `not kill`, so the pair
          //   is always cyclic in every world where `not kill` holds -> pruned cleanly (`clean=BEL_T`).
          // - When `sameGate=false`, `e_u2v2` (`not kill`) and `e_v2u2` (`cyc`) have independent
          //   negation gates, so the consistent world `kill=F, u_self=T` fires `u2=[v2]` acyclically -> `BEL_U`.
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e_u2v2",
                },
                tag: "pos",
              },
              { goal: { args: [], rel: "kill" }, tag: "neg" },
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd_u2v2",
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" },
                    { name: "?y", tag: "var" },
                  ],
                  rel: "e_v2u2",
                },
                tag: "pos",
              },
              sameGate
                ? { goal: { args: [], rel: "kill" }, tag: "neg" }
                : { goal: { args: [], rel: "cyc" }, tag: "pos" },
            ],
            egdEq: [
              { name: "?x", tag: "var" },
              { name: "?y", tag: "var" },
            ],
            id: "egd_v2u2",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "p2" },
                tag: "pos",
              },
              makeDeferredFilter(["?x"], (e) => ok(e.get("?x")?.tag === "arr")),
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "leaked" },
            id: "mk_leak",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "leaked" },
                tag: "neg",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "clean" },
            id: "mk_clean",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: u }], rel: "p" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "ok" },
            id: "mk_ok",
          });
          const s = db.evaluateWFS();
          expect(s.converged).toBe(true);
          expect(s.steering).toBeUndefined();
          expect([...s.loKeys].every((k) => s.hiKeys.has(k))).toBe(true);
          expect(db.truthOf("ok", [vn], s)).toEqual(BEL_T);
          expect(db.truthOf("kill", [], s)).toEqual(BEL_U);
          expect(db.truthOf("leaked", [vn], s)).toEqual(
            sameGate ? BEL_F : BEL_U
          );
          expect(db.truthOf("clean", [vn], s)).toEqual(
            sameGate ? BEL_T : BEL_U
          );
          const okCert = db.emitWfsCert("ok", [vn], s);
          expect(okCert).toBeDefined();
          if (okCert !== undefined) {
            expect(checkWfsCert(okCert, okCert, atomKey("ok", [vn]))).toBe(
              true
            );
            expect(
              verifyWfsWorld(
                db.rules,
                db.schemas,
                s.baseKeys,
                db.valToTerm,
                okCert,
                s
              )
            ).toBe(true);
          }
        }
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Round-32 regressions: synchronous per-round EGD & iterative retroactive replay rule-order invariance, non-root-freezing acyclic/cyclic sibling expansion, sticky hiPrefixClass pruning, and stratified dead cyclic EGD termination",
    [intRange(1, 50)],
    ([n]) => {
      // Blocker 1a: cascading self-triggering [b] -> downstream non-self-triggering [d] rule-order invariance
      const runB1a = (swap: boolean) => {
        const k = createKernel();
        const rEf: JsonExpr = [
          "rule",
          "egd_ef",
          ["=", ["quote", "e"], ["quote", "f"]],
          ["m", "?x", "?x"],
          ["not", ["u", n]],
        ];
        const rDc: JsonExpr = [
          "rule",
          "egd_dc",
          ["=", ["quote", "d"], ["quote", "c"]],
          ["k", "?x", "?x"],
          ["not", ["u", n]],
        ];
        const rBa: JsonExpr = [
          "rule",
          "egd_ba",
          ["=", ["quote", "b"], ["quote", "a"]],
          ["q", "?v"],
          ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
          ["not", ["u", n]],
        ];
        const res = k.eval([
          "begin",
          ["fact", "q", ["quote", "a"]],
          ["fact", "m", ["quote", "a"], ["quote", "b"]],
          ["fact", "k", ["quote", "e"], ["quote", "f"]],
          ["fact", "ab", ["quote", "a"], ["quote", ["b"]]],
          ["fact", "cd", ["quote", "c"], ["quote", ["d"]]],
          ["rule", "u_undef", ["u", n], ["not", ["u", n]]],
          [
            "rule",
            "egd_ab",
            ["=", "?x", "?y"],
            ["ab", "?x", "?y"],
            ["not", ["u", n]],
          ],
          [
            "rule",
            "egd_cd",
            ["=", "?x", "?y"],
            ["cd", "?x", "?y"],
            ["not", ["u", n]],
          ],
          ...(swap ? [rDc, rEf, rBa] : [rBa, rEf, rDc]),
          [
            "rule",
            "r_c",
            ["r", ["quote", "c"]],
            ["m", "?x", "?x"],
            ["not", ["u", n]],
          ],
          [
            "rule",
            "boom_r",
            ["boom", n],
            ["r", "?v"],
            ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
          ],
          ["rule", "safe_r", ["safe", n], ["not", ["boom", n]]],
          ["list", ["truth", ["boom", n]], ["truth", ["safe", n]]],
        ]);
        expect(res.tag).toBe("ok");
        return res.tag === "ok" && res.value.tag === "arr"
          ? res.value.items.map((x) => (x.tag === "bel" ? x.value : undefined))
          : [];
      };
      const b1aFwd = runB1a(false);
      expect(b1aFwd).toEqual([BEL_F, BEL_T]);
      expect(runB1a(true)).toEqual(b1aFwd);

      // Blocker 1b: pure-positive Skolem rule-order invariance (EGD before vs after exists rule)
      const runB1b = (egdFirst: boolean) => {
        const db = new DatalogEngine();
        const s1 = vUnknown(n * 300 + 1);
        const s2 = vUnknown(n * 300 + 2);
        db.assertFact("p", [s1]);
        db.assertFact("p", [s2]);
        const rEgd = {
          body: [],
          egdEq: [
            { tag: "val" as const, value: s1 },
            { tag: "val" as const, value: s2 },
          ] as readonly [
            { tag: "val"; value: Val },
            { tag: "val"; value: Val },
          ],
          id: "eq",
        };
        const rEx = {
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" as const }], rel: "p" },
              tag: "pos" as const,
            },
          ],
          existsVars: ["?z"],
          head: {
            args: [
              { name: "?x", tag: "var" as const },
              { name: "?z", tag: "var" as const },
            ],
            rel: "r",
          },
          id: "ex",
        };
        for (const r of egdFirst ? [rEgd, rEx] : [rEx, rEgd]) {
          db.addRule(r);
        }
        return db.query({
          args: [
            { name: "?x", tag: "var" },
            { name: "?z", tag: "var" },
          ],
          rel: "r",
        }).length;
      };
      expect(runB1b(true)).toBe(4);
      expect(runB1b(false)).toBe(4);

      // Blocker 2 + hardened 2-cyclic-sibling variant: cyclicSeedProduced MUST NOT freeze
      // acyclic sibling `w -> "done"` OR delayed second cyclic sibling `w -> [w2]`
      for (const cyclicW of [false, true] as const) {
        const k = createKernel();
        const tag = `done-${n}`;
        const wRules: JsonExpr[] = cyclicW
          ? [
              [
                "rule",
                "egd_w1",
                ["=", "?w", "?bw2"],
                ["vars", "?x", "?y", "?w", "?w2"],
                ["step2", n],
                ["bind", "?bw2", ["list", "?w2"]],
              ],
              [
                "rule",
                "egd_w2",
                ["=", "?w2", "?w"],
                ["vars", "?x", "?y", "?w", "?w2"],
                ["step2", n],
                ["not", ["u", n]],
              ],
              [
                "rule",
                "out_r",
                ["out", n],
                ["q", "?v"],
                [
                  "when",
                  [
                    "and",
                    ["=", ["typeof", "?v"], ["quote", "arr"]],
                    ["=", ["typeof", ["nth", "?v", 1]], ["quote", "arr"]],
                  ],
                ],
              ],
            ]
          : [
              [
                "rule",
                "egd_w1",
                ["=", "?w", ["quote", tag]],
                ["vars", "?x", "?y", "?w", "?w2"],
                ["step2", n],
              ],
              [
                "rule",
                "out_r",
                ["out", n],
                ["q", "?v"],
                [
                  "when",
                  [
                    "and",
                    ["=", ["typeof", "?v"], ["quote", "arr"]],
                    ["=", ["nth", "?v", 1], ["quote", tag]],
                  ],
                ],
              ],
            ];
        const res = k.eval([
          "begin",
          ["fact", "seed", n],
          ["fact", "step0", n],
          [
            "rule",
            "mk",
            [
              "exists",
              ["?x", "?y", "?w", "?w2"],
              ["vars", "?x", "?y", "?w", "?w2"],
            ],
            ["seed", n],
          ],
          ["rule", "u", ["u", n], ["not", ["u", n]]],
          [
            "rule",
            "mk_p",
            ["p", "?a"],
            ["vars", "?x", "?y", "?w", "?w2"],
            ["bind", "?a", ["list", "?y", "?w"]],
          ],
          [
            "rule",
            "egd_yx",
            ["=", "?y", "?bx"],
            ["vars", "?x", "?y", "?w", "?w2"],
            ["bind", "?bx", ["list", "?x"]],
          ],
          [
            "rule",
            "egd_xy",
            ["=", "?x", "?y"],
            ["vars", "?x", "?y", "?w", "?w2"],
            ["not", ["u", n]],
          ],
          ["rule", "s1", ["step1", n], ["step0", n]],
          ["rule", "s2", ["step2", n], ["step1", n]],
          [
            "rule",
            "q_r",
            ["q", "?v"],
            ["p", "?v"],
            [
              "when",
              [
                "and",
                ["=", ["typeof", "?v"], ["quote", "arr"]],
                ["=", ["typeof", ["nth", "?v", 0]], ["quote", "arr"]],
                ["=", ["typeof", ["nth", "?v", 1]], ["quote", "unknown"]],
              ],
            ],
            ["not", ["u", n]],
          ],
          ...wRules,
          ["rule", "win_r", ["win", n], ["not", ["out", n]]],
          [
            "list",
            ["truth", ["out", n]],
            ["truth", ["win", n]],
            [
              "prove",
              {
                args: ["list", n],
                kind: ["quote", "wfs"],
                rel: ["quote", "win"],
              },
            ],
          ],
        ]);
        expect(res.tag).toBe("ok");
        if (res.tag === "ok" && res.value.tag === "arr") {
          const [outV, winV, proveV] = res.value.items;
          expect(outV?.tag === "bel" ? outV.value : undefined).toEqual(BEL_U);
          expect(winV?.tag === "bel" ? winV.value : undefined).toEqual(BEL_U);
          expect(
            proveV?.tag === "obj"
              ? proveV.fields.find(([fk]) => fk === "status")?.[1]
              : undefined
          ).toEqual({ tag: "str", value: "unproved" });
        }
      }

      // Blocker 3: 5-rule hiPrefixClass maxIter self-defeating BEL_U program converges cleanly
      {
        const k = createKernel();
        const res = k.eval([
          "begin",
          ["fact", "ok", n],
          ["fact", "p", ["quote", "y"]],
          ["fact", "yx", ["quote", "y"], ["quote", ["x"]]],
          ["fact", "xy", ["quote", "x"], ["quote", "y"]],
          ["rule", "u", ["u", n], ["not", ["u", n]]],
          [
            "rule",
            "egd_yx",
            ["=", "?a", "?b"],
            ["yx", "?a", "?b"],
            ["not", ["u", n]],
          ],
          [
            "rule",
            "egd_xy",
            ["=", "?a", "?b"],
            ["xy", "?a", "?b"],
            ["not", ["d1", n]],
            ["not", ["u", n]],
          ],
          [
            "rule",
            "trig",
            ["trigger", n],
            ["p", "?v"],
            ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
          ],
          ["rule", "d1_r", ["d1", n], ["not", ["trigger", n]]],
          [
            "list",
            ["truth", ["ok", n]],
            ["truth", ["trigger", n]],
            ["truth", ["d1", n]],
            [
              "prove",
              {
                args: ["list", n],
                kind: ["quote", "wfs"],
                rel: ["quote", "ok"],
              },
            ],
          ],
        ]);
        expect(res.tag).toBe("ok");
        if (res.tag === "ok" && res.value.tag === "arr") {
          const [okV, trigV, d1V, proveV] = res.value.items;
          expect(okV?.tag === "bel" ? okV.value : undefined).toEqual(BEL_T);
          expect(trigV?.tag === "bel" ? trigV.value : undefined).toEqual(BEL_U);
          expect(d1V?.tag === "bel" ? d1V.value : undefined).toEqual(BEL_U);
          expect(
            proveV?.tag === "obj"
              ? proveV.fields.find(([fk]) => fk === "status")?.[1]
              : undefined
          ).toEqual({ tag: "str", value: "proved" });
        }
      }

      // Blocker 4: stratified 2-valued AND BEL_U dead cyclic EGD (v="1" + v=[v]) MUST terminate cleanly
      for (const belU of [false, true] as const) {
        const k = createKernel();
        const res = k.eval([
          "begin",
          ["fact", "ok", n],
          ["fact", "seed", n],
          ["rule", "mk", ["exists", ["?v"], ["has_v", "?v"]], ["seed", n]],
          belU
            ? ["rule", "u_self", ["d", n], ["not", ["d", n]]]
            : ["rule", "d_true", ["d", n], ["not", ["e", n]]],
          [
            "rule",
            "mk_vv",
            ["vv", "?v", "?bv"],
            ["has_v", "?v"],
            ["bind", "?bv", ["list", "?v"]],
          ],
          ["rule", "egd_v1", ["=", "?v", ["quote", "1"]], ["has_v", "?v"]],
          [
            "rule",
            "egd_vv",
            ["=", "?a", "?b"],
            ["vv", "?a", "?b"],
            ["not", ["d", n]],
          ],
          ["truth", ["ok", n]],
        ]);
        expect(res.tag).toBe("ok");
        if (res.tag === "ok") {
          expect(res.value).toEqual({ tag: "bel", value: BEL_T });
        }
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Round-33 regressions: symmetric mutual retroactive-cycle replay, concreteCompoundPeers union-find root preservation & dead-rule isolation, BEL_T materialization idempotence alongside Blocker 2, and cross-kind lastPruneByKind convergence",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));

      // Blocker 1: symmetric mutual retroactive-cycle trigger MUST stay rule-order invariant & symmetric
      const runB1 = (swap: boolean) => {
        const uA = n * 400 + 1;
        const uB = n * 400 + 2;
        const r1: JsonExpr = [
          "rule",
          "r1",
          ["exists", ["?s1"], ["s1", "?s1"]],
          ["seed", n],
        ];
        const r2: JsonExpr = [
          "rule",
          "r2",
          ["exists", ["?s2"], ["s2", "?s2"]],
          ["seed", n],
        ];
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["fact", "p", ["quote", { $unknown: uA }]],
            ["fact", "q", ["quote", { $unknown: uB }]],
            ["rule", "u", ["u", n], ["not", ["u", n]]],
            ...(swap ? [r2, r1] : [r1, r2]),
            [
              "rule",
              "ea",
              ["=", ["quote", { $unknown: uA }], "?a"],
              ["s1", "?s1"],
              ["bind", "?a", ["list", "?s1"]],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "eb",
              ["=", ["quote", { $unknown: uB }], "?b"],
              ["s2", "?s2"],
              ["bind", "?b", ["list", "?s2"]],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "trigB",
              ["=", "?s2", "?b"],
              ["p", "?v"],
              ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
              ["s2", "?s2"],
              ["bind", "?b", ["list", "?s2"]],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "trigA",
              ["=", "?s1", "?a"],
              ["q", "?v"],
              ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
              ["s1", "?s1"],
              ["bind", "?a", ["list", "?s1"]],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "obsA",
              ["obsA", n],
              ["p", "?v"],
              ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "obsB",
              ["obsB", n],
              ["q", "?v"],
              ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
            ],
            ["rule", "winA", ["winA", n], ["not", ["obsA", n]]],
            ["rule", "winB", ["winB", n], ["not", ["obsB", n]]],
          ]).tag
        ).toBe("ok");
        const st = (rel: string) => {
          const r = k.eval([
            "prove",
            ["quote", { args: [n], kind: "wfs", rel }],
          ]);
          return r.tag === "ok" && r.value.tag === "obj"
            ? r.value.fields.find(([fk]) => fk === "status")?.[1]
            : undefined;
        };
        const tr = (rel: string) => {
          const r = k.eval(["truth", [rel, n]]);
          return r.tag === "ok" && r.value.tag === "bel"
            ? r.value.value
            : undefined;
        };
        return {
          proveA: st("winA"),
          proveB: st("winB"),
          winA: tr("winA"),
          winB: tr("winB"),
        };
      };
      const b1Fwd = runB1(false);
      expect(b1Fwd).toEqual({
        proveA: { tag: "str", value: "unproved" },
        proveB: { tag: "str", value: "unproved" },
        winA: BEL_U,
        winB: BEL_U,
      });
      expect(runB1(true)).toEqual(b1Fwd);

      // Blocker 2a: direct concreteCompoundPeers MUST preserve union-find roots under extraClassSeeds
      {
        const db0 = new DatalogEngine();
        const [u1, u2, u3] = [
          vUnknown(n * 400 + 10),
          vUnknown(n * 400 + 11),
          vUnknown(n * 400 + 12),
        ];
        const cong = new CongruenceEngine();
        const egdVals: Val[] = [];
        assertEgdValEq(cong, egdVals, u1, vArr([u2]), db0.valToTerm);
        assertEgdValEq(cong, egdVals, u2, u3, db0.valToTerm);
        assertEgdValEq(
          cong,
          egdVals,
          u1,
          vRat(rat(BigInt(n + 99))),
          db0.valToTerm
        );
        const pairU1 = vArr([u1, vn]);
        cong.register(db0.valToTerm(pairU1));
        const arrU3 = vArr([u3]);
        const noSeed = new Set(
          concreteCompoundPeers(
            [pairU1],
            cong.clone(),
            egdVals,
            db0.valToTerm
          ).peers.map(valKey)
        );
        const withSeed = new Set(
          concreteCompoundPeers(
            [pairU1],
            cong.clone(),
            egdVals,
            db0.valToTerm,
            new Map([[valKey(arrU3), arrU3]])
          ).peers.map(valKey)
        );
        expect(noSeed.size).toBeGreaterThanOrEqual(2);
        for (const pk of noSeed) {
          expect(withSeed.has(pk)).toBe(true);
        }
        expect(withSeed.has(valKey(vArr([vArr([u3]), vn])))).toBe(true);
      }

      // Blocker 2b: end-to-end dead-rule isolation with extraClassSeeds root registration
      const runB2b = (withDead: boolean) => {
        const u1 = n * 400 + 20;
        const u2 = n * 400 + 21;
        const u3 = n * 400 + 22;
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["fact", "p", ["quote", [{ $unknown: u1 }, n]]],
            ["rule", "u", ["u", n], ["not", ["u", n]]],
            ["rule", "mk_a", ["a", n], ["seed", n]],
            [
              "rule",
              "e1",
              ["=", ["quote", { $unknown: u1 }], ["quote", [{ $unknown: u2 }]]],
              ["seed", n],
            ],
            [
              "rule",
              "e2",
              ["=", ["quote", { $unknown: u2 }], n + 7],
              ["seed", n],
            ],
            ...(withDead
              ? ([
                  [
                    "rule",
                    "fast_cyc",
                    [
                      "=",
                      ["quote", { $unknown: u2 }],
                      ["quote", [{ $unknown: u2 }, 0]],
                    ],
                    ["not", ["a", n]],
                    ["not", ["u", n]],
                  ],
                ] as JsonExpr[])
              : []),
            [
              "rule",
              "e3",
              [
                "=",
                ["quote", { $unknown: u1 }],
                ["quote", { a: { $unknown: u3 } }],
              ],
              ["not", ["u", n]],
            ],
            ["rule", "mk_step1", ["step1", n], ["not", ["u", n]]],
            [
              "rule",
              "slow_cyc3",
              [
                "=",
                ["quote", { $unknown: u3 }],
                ["quote", { a: { $unknown: u3 } }],
              ],
              ["step1", n],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "obs3",
              ["obs3", n],
              ["p", "?v"],
              ["when", ["=", ["typeof", ["nth", "?v", 0]], ["quote", "obj"]]],
            ],
            ["rule", "win3", ["win3", n], ["not", ["obs3", n]]],
          ]).tag
        ).toBe("ok");
        const s = k.state.db.evaluateWFS();
        return {
          a: k.state.db.truthOf("a", [vn], s),
          obs3: k.state.db.truthOf("obs3", [vn], s),
          win3: k.state.db.truthOf("win3", [vn], s),
        };
      };
      const b2Clean = runB2b(false);
      expect(b2Clean).toEqual({ a: BEL_T, obs3: BEL_F, win3: BEL_T });
      expect(runB2b(true)).toEqual(b2Clean);

      // Blocker 3: BEL_T materialization idempotence (AND coexists with Round-32 Blocker 2 in the same DB!)
      const runB3 = (mat: boolean) => {
        const u1 = n * 400 + 30;
        const u2 = n * 400 + 31;
        const tag = `done-${n}`;
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ...(mat ? ([["fact", "step1", n]] as JsonExpr[]) : []),
            ["fact", "p", ["quote", [{ $unknown: u1 }, n]]],
            ["rule", "u", ["u", n], ["not", ["u", n]]],
            ["rule", "mk_step1", ["step1", n], ["seed", n]],
            [
              "rule",
              "e1",
              ["=", ["quote", { $unknown: u1 }], ["quote", [{ $unknown: u2 }]]],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "slow_cyc",
              [
                "=",
                ["quote", { $unknown: u2 }],
                ["quote", [{ $unknown: u2 }, 0]],
              ],
              ["step1", n],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "obs",
              ["obs", n],
              ["p", "?v"],
              ["when", ["=", ["typeof", ["nth", "?v", 0]], ["quote", "arr"]]],
            ],
            ["rule", "win", ["win", n], ["not", ["obs", n]]],
            // Coexisting Round-32 Blocker 2 ([[x], w] -> [[x], tag]) MUST NOT be blocked by B3 replay!
            [
              "rule",
              "mk",
              ["exists", ["?x", "?y", "?w"], ["vars", "?x", "?y", "?w"]],
              ["seed", n],
            ],
            [
              "rule",
              "mk_pb",
              ["pb", "?a"],
              ["vars", "?x", "?y", "?w"],
              ["bind", "?a", ["list", "?y", "?w"]],
            ],
            [
              "rule",
              "egd_yx",
              ["=", "?y", "?bx"],
              ["vars", "?x", "?y", "?w"],
              ["bind", "?bx", ["list", "?x"]],
            ],
            [
              "rule",
              "egd_xy",
              ["=", "?x", "?y"],
              ["vars", "?x", "?y", "?w"],
              ["not", ["u", n]],
            ],
            ["rule", "s2", ["step2", n], ["step1", n]],
            [
              "rule",
              "egd_w1",
              ["=", "?w", ["quote", tag]],
              ["vars", "?x", "?y", "?w"],
              ["step2", n],
            ],
            [
              "rule",
              "qb_r",
              ["qb", "?v"],
              ["pb", "?v"],
              [
                "when",
                [
                  "and",
                  ["=", ["typeof", "?v"], ["quote", "arr"]],
                  ["=", ["typeof", ["nth", "?v", 0]], ["quote", "arr"]],
                  ["=", ["typeof", ["nth", "?v", 1]], ["quote", "unknown"]],
                ],
              ],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "out_b2",
              ["out_b2", n],
              ["qb", "?v"],
              [
                "when",
                [
                  "and",
                  ["=", ["typeof", "?v"], ["quote", "arr"]],
                  ["=", ["nth", "?v", 1], ["quote", tag]],
                ],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const s = k.state.db.evaluateWFS();
        return {
          obs: k.state.db.truthOf("obs", [vn], s),
          outB2: k.state.db.truthOf("out_b2", [vn], s),
          step1: k.state.db.truthOf("step1", [vn], s),
          win: k.state.db.truthOf("win", [vn], s),
        };
      };
      const b3Base = runB3(false);
      expect(b3Base).toEqual({
        obs: BEL_F,
        outB2: BEL_U,
        step1: BEL_T,
        win: BEL_T,
      });
      expect(runB3(true)).toEqual(b3Base);

      // Blocker 4: cross-kind lastPruneByKind MUST converge cleanly without 64-pass amnesia
      {
        const u1 = n * 400 + 40;
        const u2 = n * 400 + 41;
        const u3 = n * 400 + 42;
        const u4 = n * 400 + 43;
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["fact", "p", ["quote", [{ $unknown: u1 }, n]]],
            ["rule", "u", ["u", n], ["not", ["u", n]]],
            ["rule", "mk_a1", ["a1", n], ["seed", n], ["not", ["bad1", n]]],
            [
              "rule",
              "e1",
              ["=", ["quote", { $unknown: u1 }], ["quote", [{ $unknown: u2 }]]],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "fast_cyc1",
              [
                "=",
                ["quote", { $unknown: u2 }],
                ["quote", [{ $unknown: u2 }, 0]],
              ],
              ["not", ["a1", n]],
              ["not", ["u", n]],
            ],
            ["rule", "mk_step1", ["step1", n], ["not", ["u", n]]],
            [
              "rule",
              "slow_cyc1",
              [
                "=",
                ["quote", { $unknown: u2 }],
                ["quote", [{ $unknown: u2 }, 0]],
              ],
              ["step1", n],
              ["not", ["u", n]],
            ],
            [
              "rule",
              "mk_bad1",
              ["bad1", n],
              ["p", "?v"],
              ["when", ["=", ["typeof", ["nth", "?v", 0]], ["quote", "arr"]]],
            ],
            [
              "rule",
              "mk_q",
              ["q2", ["quote", [{ $unknown: u3 }, n]]],
              ["seed", n],
              ["not", ["bad1", n]],
            ],
            [
              "rule",
              "e3",
              ["=", ["quote", { $unknown: u3 }], ["quote", [{ $unknown: u4 }]]],
              ["seed", n],
              ["not", ["bad1", n]],
            ],
            [
              "rule",
              "e4",
              ["=", ["quote", { $unknown: u4 }], n + 7],
              ["seed", n],
              ["not", ["bad1", n]],
            ],
            [
              "rule",
              "e_cyc2",
              [
                "=",
                ["quote", { $unknown: u4 }],
                ["quote", [{ $unknown: u4 }, 0]],
              ],
              ["not", ["u", n]],
            ],
          ]).tag
        ).toBe("ok");
        const s = k.state.db.evaluateWFS();
        expect(s.converged).toBe(true);
        expect(s.inconsistent).toBe(false);
        expect(s.steering).toBeUndefined();
        expect([...s.loKeys].every((ak) => s.hiKeys.has(ak))).toBe(true);
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Round-34 regressions: leave-one-out OR-gate safe-sink replay, 2-stage cascading retroactive bridges, !viaDirect acyclic sibling rewrite, monotone lo under egdConflict -> BEL_C, and reachable-rule dead/unrelated-neg isolation",
    [intRange(1, 50)],
    ([n]) => {
      const evalTruths = (prog: JsonExpr) => {
        const res = createKernel().eval(prog);
        expect(res.tag).toBe("ok");
        return res.tag === "ok" && res.value.tag === "arr"
          ? res.value.items.map((x) => (x.tag === "bel" ? x.value : undefined))
          : [];
      };

      // Blocker 1: OR-gate {A, B} + pure safe sink C preserves BEL_T materialization idempotence
      const runB1 = (mat: boolean) =>
        evalTruths([
          "begin",
          ["fact", "start", n],
          [
            "rule",
            "mk_sk",
            ["exists", ["?u", "?v", "?x"], ["sk", "?u", "?v", "?x"]],
            ["start", n],
          ],
          ["rule", "ra1", ["a1", n], ["start", n]],
          ["rule", "ra2", ["a2", n], ["a1", n]],
          ["rule", "ra3", ["a3", n], ["a2", n]],
          ["rule", "ra4", ["a4", n], ["a3", n]],
          ["rule", "rb1", ["b1", n], ["start", n]],
          ["rule", "rb2", ["b2", n], ["b1", n]],
          ["rule", "rb3", ["b3", n], ["b2", n]],
          ["rule", "mk_skw", ["exists", ["?w"], ["skw", "?w"]], ["b3", n]],
          ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
          [
            "rule",
            "egd_u",
            ["=", "?u", "?cu"],
            ["sk", "?u", "?v", "?x"],
            ["a4", n],
            ["bind", "?cu", ["list", 1, "?x"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_v",
            ["=", "?v", "?cv"],
            ["sk", "?u", "?v", "?x"],
            ["a4", n],
            ["bind", "?cv", ["list", 2, "?x"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_w",
            ["=", "?w", "?cw"],
            ["sk", "?u", "?v", "?x"],
            ["skw", "?w"],
            ["bind", "?cw", ["list", 3, "?x"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "mk_p",
            ["p", "?u"],
            ["sk", "?u", "?v", "?x"],
            ["a4", n],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "mk_q",
            ["q", "?v"],
            ["sk", "?u", "?v", "?x"],
            ["a4", n],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "mk_sink",
            ["sink", "?w"],
            ["skw", "?w"],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_c1",
            ["=", "?x", "?u"],
            ["sk", "?u", "?v", "?x"],
            ["p", "?z"],
            ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_c2",
            ["=", "?x", "?u"],
            ["sk", "?u", "?v", "?x"],
            ["q", "?z"],
            ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "obs",
            ["has_arr", n],
            ["sink", "?z"],
            ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
          ],
          ["rule", "guard", ["guard", n], ["not", ["has_arr", n]]],
          ...(mat ? ([["fact", "a4", n]] as JsonExpr[]) : []),
          [
            "list",
            ["truth", ["a4", n]],
            ["truth", ["has_arr", n]],
            ["truth", ["guard", n]],
          ],
        ]);
      expect(runB1(false)).toEqual([BEL_T, BEL_F, BEL_T]);
      expect(runB1(true)).toEqual([BEL_T, BEL_F, BEL_T]);

      // Blocker 2: 2-stage cascading retroactive bridges converge to materialized BEL_T result
      const runB2 = (mat: boolean) =>
        evalTruths([
          "begin",
          ["fact", "start", n],
          [
            "rule",
            "mk_sk",
            ["exists", ["?u", "?x"], ["sk", "?u", "?x"]],
            ["start", n],
          ],
          ["rule", "rb1", ["b1", n], ["start", n]],
          ["rule", "rb2", ["b2", n], ["b1", n]],
          ["rule", "rb3", ["b3", n], ["b2", n]],
          ["rule", "rs1", ["s1", n], ["start", n]],
          ["rule", "rs2", ["s2", n], ["s1", n]],
          ["rule", "rs3", ["s3", n], ["s2", n]],
          ["rule", "rs4", ["s4", n], ["s3", n]],
          ["rule", "rs5", ["s5", n], ["s4", n]],
          ["rule", "mk_skw", ["exists", ["?w"], ["skw", "?w"]], ["b3", n]],
          ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
          [
            "rule",
            "egd_u",
            ["=", "?u", "?cu"],
            ["sk", "?u", "?x"],
            ["bind", "?cu", ["list", 1, "?x"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "mk_p",
            ["p", "?u"],
            ["sk", "?u", "?x"],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_fast",
            ["=", "?x", "?u"],
            ["sk", "?u", "?x"],
            ["p", "?z"],
            ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_w",
            ["=", "?w", "?cw"],
            ["sk", "?u", "?x"],
            ["skw", "?w"],
            ["bind", "?cw", ["list", 2, "?x"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "mk_sink",
            ["sink", "?w"],
            ["skw", "?w"],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_slow",
            ["=", "?x", "?u"],
            ["sk", "?u", "?x"],
            ["s5", n],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "obs",
            ["has_arr", n],
            ["sink", "?z"],
            ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
          ],
          ["rule", "guard", ["guard", n], ["not", ["has_arr", n]]],
          ...(mat ? ([["fact", "s5", n]] as JsonExpr[]) : []),
          [
            "list",
            ["truth", ["s5", n]],
            ["truth", ["has_arr", n]],
            ["truth", ["guard", n]],
          ],
        ]);
      expect(runB2(false)).toEqual([BEL_T, BEL_F, BEL_T]);
      expect(runB2(true)).toEqual([BEL_T, BEL_F, BEL_T]);

      // Blocker 3: acyclic sibling rewrite z -> 99 inside cyclic [[1, x], z] stays invariant
      const runB3 = (mat: boolean) =>
        evalTruths([
          "begin",
          ["fact", "start", n],
          [
            "rule",
            "mk_sk",
            ["exists", ["?u", "?x", "?z"], ["sk", "?u", "?x", "?z"]],
            ["start", n],
          ],
          ["rule", "rs1", ["s1", n], ["start", n]],
          ["rule", "rs2", ["s2", n], ["s1", n]],
          ["rule", "rs3", ["s3", n], ["s2", n]],
          ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
          [
            "rule",
            "egd_u",
            ["=", "?u", "?cu"],
            ["sk", "?u", "?x", "?z"],
            ["bind", "?cu", ["list", 1, "?x"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_z",
            ["=", "?z", n + 99],
            ["sk", "?u", "?x", "?z"],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "mk_q",
            ["q", "?pair"],
            ["sk", "?u", "?x", "?z"],
            ["when", ["not", ["fits?", "?z", ["quote", "int"]]]],
            ["when", ["not", ["fits?", "?x", ["quote", ["arr", "any"]]]]],
            ["bind", "?pair", ["list", ["list", 1, "?x"], "?z"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "egd_slow",
            ["=", "?x", "?cx"],
            ["sk", "?u", "?x", "?z"],
            ["s3", n],
            ["bind", "?cx", ["list", 2, "?u"]],
            ["not", ["blocked"]],
          ],
          [
            "rule",
            "obs_99",
            ["has_99", n],
            ["q", "?pair"],
            ["when", ["=", ["nth", "?pair", 1], n + 99]],
          ],
          ["rule", "guard", ["guard", n], ["not", ["has_99", n]]],
          ...(mat ? ([["fact", "s3", n]] as JsonExpr[]) : []),
          [
            "list",
            ["truth", ["s3", n]],
            ["truth", ["has_99", n]],
            ["truth", ["guard", n]],
          ],
        ]);
      expect(runB3(false)).toEqual([BEL_T, BEL_U, BEL_U]);
      expect(runB3(true)).toEqual([BEL_T, BEL_U, BEL_U]);

      // Blocker 4: lo shrinkage under egdConflict MUST return BEL_C, not err
      {
        const res = createKernel().eval([
          "begin",
          ["fact", "start", n],
          [
            "rule",
            "mk_sk",
            ["exists", ["?u", "?x"], ["sk", "?u", "?x"]],
            ["start", n],
          ],
          [
            "rule",
            "egd_u",
            ["=", "?u", "?cu"],
            ["sk", "?u", "?x"],
            ["bind", "?cu", ["list", 1, "?x"]],
          ],
          ["rule", "mk_p", ["p", "?u"], ["sk", "?u", "?x"]],
          [
            "rule",
            "obs_arr",
            ["has_arr", n],
            ["p", "?z"],
            ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
          ],
          ["rule", "mk_blk", ["blk"], ["not", ["has_arr", n]]],
          [
            "rule",
            "egd_cyc",
            ["=", "?x", "?u"],
            ["sk", "?u", "?x"],
            ["not", ["blk"]],
          ],
          ["truth", ["start", n]],
        ]);
        expect(res).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_C } });
      }

      // Blocker 5a & 5b: dead-rule AND live unrelated-negation isolation + stratified non-conflict control
      {
        const dead: JsonExpr = [
          "rule",
          "dead_neg",
          ["dead_out", n],
          ["never_rel", n],
          ["not", ["never_rel", n]],
        ];
        const live: JsonExpr = [
          "rule",
          "live_neg",
          ["live_out", n],
          ["seed", n],
          ["not", ["never_rel", n]],
        ];
        for (const extra of [undefined, dead, live] as const) {
          const r5a = createKernel().eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "r0", ["exists", ["?s0"], ["r", "?s0"]], ["seed", n]],
            [
              "rule",
              "step",
              ["exists", ["?y"], ["next", "?x", "?y"]],
              ["r", "?x"],
            ],
            ["rule", "prop", ["r", "?y"], ["next", "?x", "?y"]],
            ["rule", "collapse", ["=", "?x", "?y"], ["next", "?x", "?y"]],
            ["rule", "done", ["ok", n], ["r", "?x"]],
            ...(extra ? [extra] : []),
            ["truth", ["ok", n]],
          ]);
          expect(r5a).toEqual({
            tag: "ok",
            value: { tag: "bel", value: BEL_T },
          });
          const r5b = createKernel().eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "bad_egd", ["=", 1, 2], ["seed", n]],
            ["rule", "r0", ["exists", ["?s"], ["loop", "?s"]], ["seed", n]],
            ["rule", "r1", ["exists", ["?t"], ["loop", "?t"]], ["loop", "?s"]],
            ...(extra ? [extra] : []),
            ["truth", ["seed", n]],
          ]);
          expect(r5b).toEqual({
            tag: "ok",
            value: { tag: "bel", value: BEL_C },
          });
        }
        // Control: stratified dead conflict `p :- not q`, `1 = 2 :- p` (where `q` is BEL_T) MUST stay consistent!
        const rCtrl = createKernel().eval([
          "begin",
          ["fact", "seed", n],
          ["rule", "mk_q", ["q", n], ["seed", n]],
          ["rule", "mk_p", ["p", n], ["not", ["q", n]]],
          ["rule", "dead_conflict", ["=", 1, 2], ["p", n]],
          ["truth", ["seed", n]],
        ]);
        expect(rCtrl).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_T },
        });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Round-35 regressions: cross-stage isSound acyclic Leibniz & prove wfs, 2-of-3 / AND-of-ORs / delayed cross-key OR-gate / 8-stage cascade replay, #cong neg-bridge schema verifyWfsWorld, disjoint live negative EGD & = symmetry, and minimal-depth inventSkolem / dead-EGD schema isolation",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));
      const proveStatus = (
        res: ReturnType<ReturnType<typeof createKernel>["eval"]>
      ): string | undefined =>
        res.tag === "ok" && res.value.tag === "obj"
          ? (() => {
              const st = res.value.fields.find(([k]) => k === "status")?.[1];
              return st?.tag === "str" ? st.value : undefined;
            })()
          : undefined;

      // Blocker 1: non-monotone confirmed fallback must never suppress an acyclic bridge or falsely prove guard
      {
        const runB1 = (mat: boolean) => {
          const k = createKernel({ fuelBudget: 5_000_000 });
          k.eval([
            "begin",
            ["fact", "start", n],
            ...(mat ? [["fact", "h3", n]] : []),
            ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
            [
              "rule",
              "mk_sk",
              [
                "exists",
                ["?x", "?y", "?u", "?v", "?w"],
                ["sk", "?x", "?y", "?u", "?v", "?w"],
              ],
              ["start", n],
            ],
            ["rule", "h1", ["h1", n], ["start", n]],
            ["rule", "h2", ["h2", n], ["h1", n]],
            ["rule", "h3", ["h3", n], ["h2", n]],
            [
              "rule",
              "egd_u",
              ["=", "?u", "?cu"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["bind", "?cu", ["list", 1, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_v",
              ["=", "?v", "?cv"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["bind", "?cv", ["list", 2, "?y"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_pc",
              ["pc", "?u"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_pr",
              ["pr", "?v"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "cyc1_self",
              ["=", "?x", "?u"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["pc", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "cyc2_self",
              ["=", "?y", "?v"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["pr", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_w",
              ["=", "?w", "?cw"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["h3", n],
              ["bind", "?cw", ["list", 3, "?y"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_pw",
              ["pw", "?w"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["h3", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "cyc1_via_w",
              ["=", "?x", "?u"],
              ["sk", "?x", "?y", "?u", "?v", "?w"],
              ["pw", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "saw_pc",
              ["saw_pc", n],
              ["pc", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            ["rule", "guard", ["guard", n], ["not", ["saw_pc", n]]],
          ]);
          const s = k.state.db.evaluateWFS();
          const skKey = [...s.loKeys].find((ak) => ak.startsWith("sk("));
          const skArgs =
            skKey === undefined ? undefined : s.atomsByKey.get(skKey)?.args;
          const [x, u] = [skArgs?.[0], skArgs?.[2]];
          return {
            guard: k.state.db.truthOf("guard", [vn], s),
            proved: proveStatus(
              k.eval([
                "prove",
                ["quote", { kind: "wfs", rel: "guard", args: [n] }],
              ])
            ),
            xEqU:
              x !== undefined &&
              u !== undefined &&
              (s.hiCong?.areEqual(
                k.state.db.valToTerm(x),
                k.state.db.valToTerm(u)
              ) ??
                false),
          };
        };
        const [unmat, mat] = [runB1(false), runB1(true)];
        expect(unmat).toEqual({ guard: BEL_U, proved: "unproved", xEqU: true });
        expect(mat).toEqual(unmat);
      }

      // Blocker 2A: 2-of-3 threshold gate + safe sink & AND-of-ORs + safe sink + delayed cross-key OR-gate
      {
        const run2of3 = (mat: boolean) => {
          const k = createKernel({ fuelBudget: 10_000_000 });
          k.eval([
            "begin",
            ["fact", "start", n],
            ...(mat ? [["fact", "a4", n]] : []),
            [
              "rule",
              "mk_sk",
              [
                "exists",
                ["?u", "?v", "?t", "?x"],
                ["sk", "?u", "?v", "?t", "?x"],
              ],
              ["start", n],
            ],
            ["rule", "ra1", ["a1", n], ["start", n]],
            ["rule", "ra2", ["a2", n], ["a1", n]],
            ["rule", "ra3", ["a3", n], ["a2", n]],
            ["rule", "ra4", ["a4", n], ["a3", n]],
            ["rule", "rb1", ["b1", n], ["start", n]],
            ["rule", "rb2", ["b2", n], ["b1", n]],
            ["rule", "rb3", ["b3", n], ["b2", n]],
            ["rule", "mk_skw", ["exists", ["?w"], ["skw", "?w"]], ["b3", n]],
            ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
            [
              "rule",
              "egd_u",
              ["=", "?u", "?cu"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["a4", n],
              ["bind", "?cu", ["list", 1, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_v",
              ["=", "?v", "?cv"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["a4", n],
              ["bind", "?cv", ["list", 2, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_t",
              ["=", "?t", "?ct"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["a4", n],
              ["bind", "?ct", ["list", 4, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_w",
              ["=", "?w", "?cw"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["skw", "?w"],
              ["bind", "?cw", ["list", 3, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_p",
              ["p", "?u"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_q",
              ["q", "?v"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_r",
              ["r", "?t"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_sink",
              ["sink", "?w"],
              ["skw", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_c1",
              ["=", "?x", "?u"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["p", "?z1"],
              ["q", "?z2"],
              ["when", ["fits?", "?z1", ["quote", ["arr", "any"]]]],
              ["when", ["fits?", "?z2", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_c2",
              ["=", "?x", "?u"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["q", "?z1"],
              ["r", "?z2"],
              ["when", ["fits?", "?z1", ["quote", ["arr", "any"]]]],
              ["when", ["fits?", "?z2", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_c3",
              ["=", "?x", "?u"],
              ["sk", "?u", "?v", "?t", "?x"],
              ["p", "?z1"],
              ["r", "?z2"],
              ["when", ["fits?", "?z1", ["quote", ["arr", "any"]]]],
              ["when", ["fits?", "?z2", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "obs",
              ["has_arr", n],
              ["sink", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            ["rule", "guard", ["guard", n], ["not", ["has_arr", n]]],
          ]);
          const s = k.state.db.evaluateWFS();
          return [
            k.state.db.truthOf("a4", [vn], s),
            k.state.db.truthOf("has_arr", [vn], s),
            k.state.db.truthOf("guard", [vn], s),
          ];
        };
        expect(run2of3(false)).toEqual([BEL_T, BEL_F, BEL_T]);
        expect(run2of3(true)).toEqual([BEL_T, BEL_F, BEL_T]);

        const runAndOr = (mat: boolean) => {
          const k = createKernel({ fuelBudget: 10_000_000 });
          k.eval([
            "begin",
            ["fact", "start", n],
            ...(mat ? [["fact", "a4", n]] : []),
            [
              "rule",
              "mk_sk",
              [
                "exists",
                ["?a1", "?a2", "?b1", "?b2", "?x"],
                ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ],
              ["start", n],
            ],
            ["rule", "ra1", ["a1", n], ["start", n]],
            ["rule", "ra2", ["a2", n], ["a1", n]],
            ["rule", "ra3", ["a3", n], ["a2", n]],
            ["rule", "ra4", ["a4", n], ["a3", n]],
            ["rule", "rb1", ["b1", n], ["start", n]],
            ["rule", "rb2", ["b2", n], ["b1", n]],
            ["rule", "rb3", ["b3", n], ["b2", n]],
            ["rule", "mk_skw", ["exists", ["?w"], ["skw", "?w"]], ["b3", n]],
            ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
            [
              "rule",
              "ea1",
              ["=", "?a1", "?c"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["bind", "?c", ["list", 1, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "ea2",
              ["=", "?a2", "?c"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["bind", "?c", ["list", 2, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "eb1",
              ["=", "?b1", "?c"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["bind", "?c", ["list", 3, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "eb2",
              ["=", "?b2", "?c"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["bind", "?c", ["list", 4, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "ew",
              ["=", "?w", "?c"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["skw", "?w"],
              ["bind", "?c", ["list", 5, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "pa1",
              ["pa1", "?a1"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "pa2",
              ["pa2", "?a2"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "pb1",
              ["pb1", "?b1"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "pb2",
              ["pb2", "?b2"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["a4", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mk_sink",
              ["sink", "?w"],
              ["skw", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "orA1",
              ["orA", n],
              ["pa1", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "orA2",
              ["orA", n],
              ["pa2", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "orB1",
              ["orB", n],
              ["pb1", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "orB2",
              ["orB", n],
              ["pb2", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "egd_c",
              ["=", "?x", "?a1"],
              ["sk", "?a1", "?a2", "?b1", "?b2", "?x"],
              ["orA", n],
              ["orB", n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "obs",
              ["has_arr", n],
              ["sink", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            ["rule", "guard", ["guard", n], ["not", ["has_arr", n]]],
          ]);
          const s = k.state.db.evaluateWFS();
          return [
            k.state.db.truthOf("a4", [vn], s),
            k.state.db.truthOf("has_arr", [vn], s),
            k.state.db.truthOf("guard", [vn], s),
          ];
        };
        expect(runAndOr(false)).toEqual([BEL_T, BEL_F, BEL_T]);
        expect(runAndOr(true)).toEqual([BEL_T, BEL_F, BEL_T]);

        // Delayed cross-key OR-gate (`x = u` vs `x = [1, x]`) keeps both triggers symmetric and suppresses sink
        const runCrossKey = (mat: boolean) => {
          const k = createKernel();
          k.eval([
            "begin",
            ["fact", "start", n],
            ...(mat ? [["fact", "d2", n]] : []),
            ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
            [
              "rule",
              "mk_sk",
              [
                "exists",
                ["?x", "?u", "?v", "?w"],
                ["sk", "?x", "?u", "?v", "?w"],
              ],
              ["start", n],
            ],
            ["rule", "d1", ["d1", n], ["start", n]],
            ["rule", "d2", ["d2", n], ["d1", n]],
            [
              "rule",
              "eu",
              ["=", "?u", "?c"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["bind", "?c", ["list", 1, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "ev",
              ["=", "?v", "?c"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["bind", "?c", ["list", 2, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "ew",
              ["=", "?w", "?c"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["bind", "?c", ["list", 3, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mp",
              ["p", "?u"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "mq",
              ["q", "?v"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "ms",
              ["s", "?w"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "c1",
              ["=", "?x", "?u"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["p", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "c2",
              ["=", "?x", "?cu"],
              ["sk", "?x", "?u", "?v", "?w"],
              ["d2", n],
              ["bind", "?cu", ["list", 1, "?x"]],
              ["q", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "obs_p",
              ["saw_p", n],
              ["p", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            [
              "rule",
              "obs_q",
              ["saw_q", n],
              ["q", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            [
              "rule",
              "obs_s",
              ["saw_s", n],
              ["s", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
          ]);
          const s = k.state.db.evaluateWFS();
          return [
            k.state.db.truthOf("saw_p", [vn], s),
            k.state.db.truthOf("saw_q", [vn], s),
            k.state.db.truthOf("saw_s", [vn], s),
          ];
        };
        expect(runCrossKey(false)).toEqual([BEL_U, BEL_U, BEL_F]);
        expect(runCrossKey(true)).toEqual([BEL_U, BEL_U, BEL_F]);

        // Blocker 2B: 8-stage cascade no longer truncates at stage < 8
        const runStage8 = (mat: boolean) => {
          const S = 8;
          const k = createKernel({ fuelBudget: 50_000_000 });
          const evs = [
            "?x",
            ...Array.from({ length: S }, (_, i) => `?u${i}`),
            "?w",
          ];
          const maxH = 2 * S + 4;
          const prog: JsonExpr[] = [
            "begin",
            ["fact", "start", n],
            ["rule", "cyc_blk", ["blocked"], ["not", ["blocked"]]],
            ["rule", "mk_sk", ["exists", evs, ["sk", ...evs]], ["start", n]],
            ["rule", "rh1", ["h1", n], ["start", n]],
          ];
          for (let h = 2; h <= maxH; h++) {
            prog.push(["rule", `rh${h}`, [`h${h}`, n], [`h${h - 1}`, n]]);
          }
          for (let i = 0; i < S; i++) {
            const g = i === 0 ? [] : [[`h${2 * i}`, n]];
            prog.push([
              "rule",
              `eu${i}`,
              ["=", `?u${i}`, "?cu"],
              ["sk", ...evs],
              ...g,
              ["bind", "?cu", ["list", i + 1, "?x"]],
              ["not", ["blocked"]],
            ]);
            prog.push([
              "rule",
              `mp${i}`,
              [`p${i}`, `?u${i}`],
              ["sk", ...evs],
              ...g,
              ["not", ["blocked"]],
            ]);
            prog.push([
              "rule",
              `ef${i}`,
              ["=", "?x", "?u0"],
              ["sk", ...evs],
              [`p${i}`, "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
              ["not", ["blocked"]],
            ]);
          }
          prog.push(
            [
              "rule",
              "ew",
              ["=", "?w", "?cw"],
              ["sk", ...evs],
              [`h${2 * S}`, n],
              ["bind", "?cw", ["list", 999, "?x"]],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "ms",
              ["sink", "?w"],
              ["sk", ...evs],
              [`h${2 * S}`, n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "eslow",
              ["=", "?x", "?u0"],
              ["sk", ...evs],
              [`h${maxH}`, n],
              ["not", ["blocked"]],
            ],
            [
              "rule",
              "obs",
              ["has_arr", n],
              ["sink", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            ["rule", "guard", ["guard", n], ["not", ["has_arr", n]]],
            ...(mat ? [["fact", `h${maxH}`, n]] : [])
          );
          k.eval(prog);
          const s = k.state.db.evaluateWFS();
          return [
            k.state.db.truthOf(`h${maxH}`, [vn], s),
            k.state.db.truthOf("has_arr", [vn], s),
            k.state.db.truthOf("guard", [vn], s),
          ];
        };
        expect(runStage8(false)).toEqual([BEL_T, BEL_F, BEL_T]);
        expect(runStage8(true)).toEqual([BEL_T, BEL_F, BEL_T]);
      }

      // Blocker 3: #cong neg-bridge from transient hi0 dead EGD is not rejected by positive relation schema
      {
        const k = createKernel();
        k.eval([
          "begin",
          ["rel", "out", ["quote", [["not", "int"]]]],
          ["fact", "p", n],
          ["fact", "seed", n],
          ["rule", "r_sk", ["exists", ["?s"], ["out", "?s"]], ["p", "?x"]],
          [
            "rule",
            "r_dead",
            ["=", "?s", n + 41],
            ["out", "?s"],
            ["not", ["block", n]],
          ],
          ["rule", "r_blk", ["block", n], ["seed", n]],
          ["rule", "r_win", ["win", n], ["seed", n], ["not", ["out", n + 41]]],
        ]);
        const s = k.state.db.evaluateWFS();
        expect(k.state.db.truthOf("win", [vn], s)).toEqual(BEL_T);
        const cert = k.state.db.emitWfsCert("win", [vn], s);
        expect(cert).toBeDefined();
        if (cert !== undefined) {
          expect(checkWfsCert(cert, cert, atomKey("win", [vn]))).toBe(true);
          expect(
            verifyWfsWorld(
              k.state.db.rules,
              k.state.db.schemas,
              s.baseKeys,
              k.state.db.valToTerm,
              cert,
              s,
              { args: [vn], rel: "win" }
            )
          ).toBe(true);
        }
        expect(
          proveStatus(
            k.eval(["prove", ["quote", { kind: "wfs", rel: "win", args: [n] }]])
          )
        ).toBe("proved");
      }

      // Blocker 4: disjoint live negative EGD isolation on r5a/r5b + `= 1 2` vs `= 2 1` symmetry
      {
        const disjoint = [
          ["fact", "other", n + 900],
          [
            "rule",
            "u_egd",
            ["=", ["quote", { $unknown: n + 700 }], n + 800],
            ["other", n + 900],
            ["not", ["never", n + 900]],
          ],
        ];
        const r5a = createKernel().eval([
          "begin",
          ["fact", "seed", n],
          ["rule", "r0", ["exists", ["?s0"], ["r", "?s0"]], ["seed", n]],
          [
            "rule",
            "step",
            ["exists", ["?y"], ["next", "?x", "?y"]],
            ["r", "?x"],
          ],
          ["rule", "prop", ["r", "?y"], ["next", "?x", "?y"]],
          ["rule", "collapse", ["=", "?x", "?y"], ["next", "?x", "?y"]],
          ["rule", "done", ["ok", n], ["r", "?x"]],
          ...disjoint,
          ["truth", ["ok", n]],
        ]);
        expect(r5a).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_T } });
        const r5b = createKernel().eval([
          "begin",
          ["fact", "seed", n],
          ["rule", "bad_egd", ["=", 1, 2], ["seed", n]],
          ["rule", "r0", ["exists", ["?s"], ["loop", "?s"]], ["seed", n]],
          ["rule", "r1", ["exists", ["?t"], ["loop", "?t"]], ["loop", "?s"]],
          ...disjoint,
          ["truth", ["seed", n]],
        ]);
        expect(r5b).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_C } });
        for (const [posEq, negEq] of [
          [
            ["=", 2, 1],
            ["=", 1, 2],
          ],
          [
            ["=", 1, 2],
            ["=", 2, 1],
          ],
        ] as const) {
          const sym = createKernel().eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "rn", negEq, ["seed", n], ["not", ["never", n]]],
            ["rule", "rp", posEq, ["seed", n]],
            ["rule", "r0", ["exists", ["?s"], ["loop", "?s"]], ["seed", n]],
            ["rule", "r1", ["exists", ["?t"], ["loop", "?t"]], ["loop", "?s"]],
            ["truth", ["seed", n]],
          ]);
          expect(sym).toEqual({
            tag: "ok",
            value: { tag: "bel", value: BEL_C },
          });
        }
      }
      for (const rev of [false, true]) {
        const rDeep = [
          "rule",
          "rDeep",
          ["exists", ["?s"], ["p", "?s"]],
          ["seed", n],
        ];
        const rConst = ["rule", "rConst", ["p", n + 40], ["seed", n]];
        const res = createKernel().eval([
          "begin",
          ["fact", "seed", n],
          ...(rev ? [rDeep, rConst] : [rConst, rDeep]),
          ["rule", "eq", ["=", "?x", n + 40], ["p", "?x"]],
          ["rule", "h0", ["exists", ["?z"], ["c0", "?z"]], ["p", "?x"]],
          ["rule", "h1", ["exists", ["?z"], ["c1", "?z"]], ["c0", "?x"]],
          ["rule", "h2", ["exists", ["?z"], ["c2", "?z"]], ["c1", "?x"]],
          ["rule", "h3", ["exists", ["?z"], ["c3", "?z"]], ["c2", "?x"]],
          ["rule", "h4", ["exists", ["?z"], ["c4", "?z"]], ["c3", "?x"]],
          ["rule", "h5", ["exists", ["?z"], ["c5", "?z"]], ["c4", "?x"]],
          ["rule", "h6", ["exists", ["?z"], ["c6", "?z"]], ["c5", "?x"]],
          ["rule", "h7", ["exists", ["?z"], ["c7", "?z"]], ["c6", "?x"]],
          ["rule", "done", ["done", n], ["c7", "?x"]],
          ["truth", ["done", n]],
        ]);
        expect(res).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_T } });
      }
      for (const extra of [
        undefined,
        ["rule", "dead_egd", ["=", 1, 2], ["never_rel", n]],
        ["rule", "u_neg", ["u_out", n], ["seed", n], ["not", ["never_rel", n]]],
      ]) {
        const res = createKernel().eval([
          "begin",
          ["rel", "out", ["quote", ["int"]]],
          ["fact", "seed", n],
          ["rule", "bad_row", ["out", ["quote", "not_int"]], ["seed", n]],
          ["rule", "r0", ["exists", ["?s"], ["loop", "?s"]], ["seed", n]],
          ["rule", "r1", ["exists", ["?t"], ["loop", "?t"]], ["loop", "?s"]],
          ...(extra ? [extra] : []),
          ["truth", ["seed", n]],
        ]);
        expect(res.tag).toBe("err");
        if (res.tag === "err") {
          expect(res.error).toContain("does not fit schema");
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-36 regressions: $egd_cong untainted promotion & semi-naive deltaMap propagation, recursive non-mutating inventSkolem + frozen matchCong, exact semantic leave-m-out replay (2-of-3/injective/1-hop/congruent-join/C1), and D1 forged target#cong schema check",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));
      // Blocker 1a: Disjoint live negative EGD MUST NOT poison $egd_cong or diverge mTainted Skolem rules; WfsCert verifies cleanly.
      for (const withNegEgd of [false, true]) {
        const k = createKernel();
        const stmts: JsonExpr[] = [
          ["fact", "seed", n],
          ["rule", "mk1", ["exists", ["?s"], ["a", "?s"]], ["seed", n]],
          ["rule", "eq1", ["=", "?s", n], ["a", "?s"]],
          [
            "rule",
            "mk2",
            ["exists", ["?t"], ["b", "?t"]],
            ["a", n],
            ["not", ["never", n]],
          ],
          ["rule", "eq2", ["=", "?t", n], ["b", "?t"], ["not", ["never", n]]],
          [
            "rule",
            "loop_b",
            ["exists", ["?u"], ["b", "?u"]],
            ["b", "?t"],
            ["not", ["never", n]],
          ],
          ...(withNegEgd
            ? ([
                ["fact", "x", n],
                ["rule", "mkz", ["exists", ["?z"], ["z", "?z"]], ["x", n]],
                [
                  "rule",
                  "eq_neg",
                  ["=", "?z", n + 100],
                  ["z", "?z"],
                  ["not", ["never", n]],
                ],
              ] as JsonExpr[])
            : []),
        ];
        expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("a", [vn], snap)).toEqual(BEL_T);
        const cert = k.state.db.emitWfsCert("a", [vn], snap);
        expect(cert).toBeDefined();
        if (cert !== undefined) {
          expect(
            checkWfsCert(cert, cert, atomKey("a", [vn])) &&
              verifyWfsWorld(
                k.state.db.rules,
                k.state.db.schemas,
                snap.baseKeys,
                k.state.db.valToTerm,
                cert,
                snap,
                { args: [vn], rel: "a" }
              )
          ).toBe(true);
        }
      }

      // Blocker 1b: Tainted rule deriving a(n) before untainted $egd_cong a(s1)->a(n) MUST promote a(n) out of negTainted.
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["fact", "blk", n],
            ["rule", "r_dead", ["a", n], ["seed", n], ["not", ["blk", n]]],
            ["rule", "mk1", ["exists", ["?s"], ["a", "?s"]], ["seed", n]],
            ["rule", "eq1", ["=", "?s", n], ["a", "?s"]],
            ["rule", "mkz", ["exists", ["?z"], ["z", "?z"]], ["seed", n]],
            [
              "rule",
              "eq_dead",
              ["=", "?z", n + 200],
              ["z", "?z"],
              ["not", ["blk", n]],
            ],
            ["rule", "chain", ["exists", ["?t"], ["b", "?t"]], ["a", n]],
            ["rule", "eq_b", ["=", "?t", n], ["b", "?t"]],
            ["rule", "loop_b", ["exists", ["?u"], ["b", "?u"]], ["b", "?t"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("a", [vn], snap)).toEqual(BEL_T);
      }

      // Blocker 1c: Semi-naive deltaMap MUST propagate untainted promotion symmetrically across rule order.
      for (const swap of [false, true]) {
        const k = createKernel();
        const rTainted: JsonExpr = [
          "rule",
          "rt",
          ["mid", n],
          ["seed", n],
          ["not", ["never", n]],
        ];
        const rClean: JsonExpr = ["rule", "rc", ["mid", n], ["delay", n]];
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "d0", ["delay", n], ["seed", n]],
            ...(swap ? [rClean, rTainted] : [rTainted, rClean]),
            ["rule", "mkq", ["exists", ["?s"], ["q", "?s"]], ["mid", n]],
            ["rule", "eqq", ["=", "?s", n], ["q", "?s"]],
            ["rule", "loopq", ["exists", ["?t"], ["q", "?t"]], ["q", "?s"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("q", [vn], snap)).toEqual(BEL_T);
      }

      // Blocker 2: inventSkolem recursive non-mutating ftApp canonicalization + frozen matchCong across depths & rule order.
      for (const depth2 of [2, 7]) {
        for (const swap of [false, true]) {
          const k = createKernel();
          const stmts: JsonExpr[] = [
            ["fact", "seed", n],
            ["rule", "mk0", ["exists", ["?s"], ["d0", "?s"]], ["seed", n]],
          ];
          for (let d = 1; d <= depth2; d++) {
            stmts.push([
              "rule",
              `mk${d}`,
              ["exists", ["?s"], [`d${d}`, "?s"]],
              [`d${d - 1}`, "?x"],
            ]);
          }
          const rA: JsonExpr = [
            "rule",
            "out_a",
            ["exists", ["?w"], ["out", "?w"]],
            ["p", "?x"],
          ];
          const rB: JsonExpr = [
            "rule",
            "p_deep",
            ["p", "?v"],
            [`d${depth2}`, "?s"],
            ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ["bind", "?v", ["list", "?s"]],
          ];
          stmts.push(
            ["rule", "p_const", ["p", ["quote", [n]]], ["seed", n]],
            [
              "rule",
              "eq_d",
              ["=", "?s", n],
              [`d${depth2}`, "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ],
            ...(swap ? [rB, rA] : [rA, rB]),
            ["rule", "hit", ["hit", n], ["out", "?w"]]
          );
          expect(k.eval(["begin", ...stmts]).tag).toBe("ok");
          const snap = k.state.db.evaluateWFS();
          expect(snap.converged).toBe(true);
          expect(k.state.db.truthOf("hit", [vn], snap)).toEqual(BEL_T);
          expect(
            [...snap.loKeys].filter((x) => x.startsWith("out(")).length
          ).toBe(1);
        }
      }

      // Blockers 3a, 3b, 4, 6: Exact semantic leave-m-out peels 2-of-3 + sink D under injective, rem-supported, 1-hop baseCong, and congruent-join side EGDs.
      for (const variant of ["clean", "b3a", "b3b", "b4", "b6"] as const) {
        const k = createKernel();
        const extra: JsonExpr[] =
          variant === "b3a"
            ? [
                ["rule", "mkX", ["exists", ["?s"], ["sx", "?s"]], ["sink", n]],
                ["rule", "mkY", ["exists", ["?s"], ["sy", "?s"]], ["sink", n]],
                [
                  "rule",
                  "inj",
                  ["=", "?lx", "?ly"],
                  ["sx", "?x"],
                  ["sy", "?y"],
                  ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
                  ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
                  ["bind", "?lx", ["list", "?x"]],
                  ["bind", "?ly", ["list", "?y"]],
                ],
              ]
            : variant === "b3b"
              ? [
                  [
                    "rule",
                    "mkU",
                    ["exists", ["?s"], ["mU", "?s"]],
                    ["sink", n],
                  ],
                  [
                    "rule",
                    "mkX",
                    ["exists", ["?s"], ["mX", "?s"]],
                    ["sink", n],
                  ],
                  [
                    "rule",
                    "eqUX",
                    ["=", "?u", "?x"],
                    ["gotA", n],
                    ["mU", "?u"],
                    ["mX", "?x"],
                    ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
                    ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
                  ],
                  [
                    "rule",
                    "eqU2",
                    ["=", "?lu", "?l2"],
                    ["gotB", n],
                    ["mU", "?u"],
                    ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
                    ["bind", "?lu", ["list", "?u"]],
                    ["bind", "?l2", ["list", n + 222]],
                  ],
                ]
              : variant === "b4"
                ? [
                    [
                      "rule",
                      "mkU",
                      ["exists", ["?s"], ["mU", "?s"]],
                      ["sink", n],
                    ],
                    [
                      "rule",
                      "mkX",
                      ["exists", ["?s"], ["mX", "?s"]],
                      ["sink", n],
                    ],
                    [
                      "rule",
                      "e1h",
                      ["=", "?u", "?lx"],
                      ["mU", "?u"],
                      ["mX", "?x"],
                      ["when", ["=", ["typeof", "?u"], ["quote", "unknown"]]],
                      ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
                      ["bind", "?lx", ["list", "?x"]],
                    ],
                    [
                      "rule",
                      "e2h",
                      ["=", "?x", n],
                      ["mX", "?x"],
                      ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
                    ],
                  ]
                : variant === "b6"
                  ? [
                      [
                        "rule",
                        "mkZ",
                        ["exists", ["?s"], ["mZ", "?s"]],
                        ["sink", n],
                      ],
                      [
                        "rule",
                        "eZ",
                        ["=", "?z", n + 777],
                        ["hasArrD", n],
                        ["mZ", "?z"],
                        ["when", ["=", ["typeof", "?z"], ["quote", "unknown"]]],
                      ],
                      ["rule", "cj", ["cj", n], ["mZ", n + 777], ["mZ", "?z"]],
                    ]
                  : [];
        expect(
          k.eval([
            "begin",
            ["fact", "p", 1],
            ["fact", "p", 2],
            ["fact", "p", 3],
            ["fact", "sink", n],
            ["rule", "u", ["u", n], ["sink", n], ["not", ["u", n]]],
            ["rule", "mkS", ["exists", ["?s"], ["mS", "?s"]], ["sink", n]],
            ["rule", "mkD", ["exists", ["?s"], ["mD", "?s"]], ["sink", n]],
            ["rule", "mkA", ["exists", ["?s"], ["a", "?i", "?s"]], ["p", "?i"]],
            ["rule", "mkB", ["exists", ["?s"], ["b", "?i", "?s"]], ["p", "?i"]],
            [
              "rule",
              "eAB",
              ["=", "?x", "?w"],
              ["u", n],
              ["a", "?i", "?x"],
              ["b", "?i", "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?y"]],
            ],
            [
              "rule",
              "eD1",
              ["=", "?x", "?w"],
              ["u", n],
              ["mD", "?x"],
              ["mS", "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?y"]],
            ],
            [
              "rule",
              "gotA",
              ["gotA", n],
              ["a", 1, "?x"],
              ["a", 2, "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "gotB",
              ["gotB", n],
              ["a", 2, "?x"],
              ["a", 3, "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "gotC",
              ["gotC", n],
              ["a", 1, "?x"],
              ["a", 3, "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "arr"]]],
            ],
            ["rule", "go1", ["go", n], ["gotA", n]],
            ["rule", "go2", ["go", n], ["gotB", n]],
            ["rule", "go3", ["go", n], ["gotC", n]],
            [
              "rule",
              "cycP",
              ["=", "?y", "?w"],
              ["go", n],
              ["a", "?i", "?x"],
              ["b", "?i", "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?x"]],
            ],
            [
              "rule",
              "cycD",
              ["=", "?y", "?w"],
              ["go", n],
              ["mD", "?x"],
              ["mS", "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?x"]],
            ],
            [
              "rule",
              "hasArrD",
              ["hasArrD", n],
              ["mD", "?x"],
              ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "guard",
              ["guard", n],
              ["sink", n],
              ["not", ["hasArrD", n]],
            ],
            ...extra,
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("hasArrD", [vn], snap)).toEqual(BEL_F);
        expect(k.state.db.truthOf("guard", [vn], snap)).toEqual(BEL_T);
      }

      // Blocker 5 (C1): Delayed compound EGD `[x] = [y]` in Round 4 MUST remain symmetric with Round 3 `x = y`.
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "s", n],
            ["rule", "u", ["u", n], ["s", n], ["not", ["u", n]]],
            ["rule", "mkA1", ["exists", ["?x"], ["a1", "?x"]], ["s", n]],
            ["rule", "mkA2", ["exists", ["?x"], ["a2", "?x"]], ["s", n]],
            ["rule", "mkB1", ["exists", ["?x"], ["b1", "?x"]], ["s", n]],
            ["rule", "mkB2", ["exists", ["?x"], ["b2", "?x"]], ["s", n]],
            ["rule", "mkX", ["exists", ["?x"], ["x", "?x"]], ["s", n]],
            ["rule", "mkY", ["exists", ["?x"], ["y", "?x"]], ["s", n]],
            [
              "rule",
              "eA",
              ["=", "?a", "?w"],
              ["u", n],
              ["a1", "?a"],
              ["a2", "?b"],
              ["when", ["=", ["typeof", "?a"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?b"]],
            ],
            [
              "rule",
              "eB",
              ["=", "?a", "?w"],
              ["u", n],
              ["b1", "?a"],
              ["b2", "?b"],
              ["when", ["=", ["typeof", "?a"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?b"]],
            ],
            [
              "rule",
              "hitA",
              ["hitA", n],
              ["a1", "?v"],
              ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "hitB",
              ["hitB", n],
              ["b1", "?v"],
              ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
            ],
            ["rule", "dA", ["dA", n], ["hitA", n]],
            ["rule", "dB", ["dB", n], ["hitB", n]],
            ["rule", "dB2", ["dB2", n], ["dB", n]],
            [
              "rule",
              "eXY",
              ["=", "?x", "?y"],
              ["dA", n],
              ["x", "?x"],
              ["y", "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
            ],
            [
              "rule",
              "eLXY",
              ["=", "?lx", "?ly"],
              ["dB2", n],
              ["x", "?x"],
              ["y", "?y"],
              ["when", ["=", ["typeof", "?x"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?y"], ["quote", "unknown"]]],
              ["bind", "?lx", ["list", "?x"]],
              ["bind", "?ly", ["list", "?y"]],
            ],
            ["rule", "goA", ["go", n], ["hitA", n]],
            ["rule", "goB", ["go", n], ["hitB", n]],
            [
              "rule",
              "cA",
              ["=", "?b", "?w"],
              ["go", n],
              ["a1", "?a"],
              ["a2", "?b"],
              ["when", ["=", ["typeof", "?a"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?a"]],
            ],
            [
              "rule",
              "cB",
              ["=", "?b", "?w"],
              ["go", n],
              ["b1", "?a"],
              ["b2", "?b"],
              ["when", ["=", ["typeof", "?a"], ["quote", "unknown"]]],
              ["when", ["=", ["typeof", "?b"], ["quote", "unknown"]]],
              ["bind", "?w", ["list", "?a"]],
            ],
            ["rule", "safeA", ["safeA", n], ["s", n], ["not", ["hitA", n]]],
            ["rule", "safeB", ["safeB", n], ["s", n], ["not", ["hitB", n]]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        const sa = k.state.db.truthOf("safeA", [vn], snap);
        const sb = k.state.db.truthOf("safeB", [vn], snap);
        expect(sa).toEqual(BEL_U);
        expect(sb).toEqual(BEL_U);
      }

      // Minor 1 (D1): Standalone verifyWfsWorld MUST reject a forged schema-violating targetRawKey#cong rule.
      {
        const k2 = createKernel();
        const uBad = vUnknown(n * 1000 + 999);
        k2.state.db.schemas.set("p", [
          { inner: { tag: "lit", value: uBad }, tag: "not" },
        ]);
        k2.state.db.assertFact("p", [vn]);
        k2.state.db.assertFact("z", [vn]);
        k2.state.db.assertFact("src", [vn]);
        k2.state.db.assertFact("u", [uBad]);
        expect(
          k2.eval([
            "rule",
            "eqDead",
            ["=", "?x", "?u"],
            ["p", "?x"],
            ["u", "?u"],
            ["not", ["z", n]],
          ]).tag
        ).toBe("ok");
        const s2 = k2.state.db.evaluateWFS();
        const c2 = k2.state.db.emitWfsCert("src", [vn], s2);
        expect(s2.converged).toBe(true);
        expect(c2).toBeDefined();
        if (c2 !== undefined) {
          const forgedKey = atomKey("p", [uBad]);
          const forgedW = {
            ...c2,
            groundRules: [
              ...c2.groundRules,
              {
                head: congAtomKey(forgedKey),
                negBody: [atomKey("z", [vn])],
                posBody: [atomKey("p", [vn]), atomKey("u", [uBad])],
                ruleId: "$egd_cong",
              },
            ],
            universe: [...c2.universe, congAtomKey(forgedKey)],
          };
          expect(
            verifyWfsWorld(
              k2.state.db.rules,
              k2.state.db.schemas,
              s2.baseKeys,
              k2.state.db.valToTerm,
              forgedW,
              s2,
              { args: [uBad], rel: "p" }
            )
          ).toBe(false);
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-37 regressions: headless tainted EGD isUntaintedVal & usePosPrem isolation, frozen per-round Skolem rule-order invariance, and untainted posOpt congruence match promotion + prove wfs",
    [intRange(1, 50)],
    ([n]) => {
      // Blocker 1: Headless tainted EGD injecting [sk1, sk2] when s.negTainted is empty MUST NOT poison BEL_U into BEL_C.
      for (const withDeadDummy of [false, true]) {
        const res = createKernel().eval([
          "begin",
          ["fact", "base", n],
          ["fact", "p", ["quote", [n, n + 1]]],
          ["rule", "r_ex1", ["exists", ["?z"], ["ex1", "?z"]], ["base", n]],
          ["rule", "r_ex2", ["exists", ["?z"], ["ex2", "?z"]], ["base", n]],
          ["rule", "egd1", ["=", "?z", n], ["ex1", "?z"]],
          ["rule", "egd2", ["=", "?z", n + 1], ["ex2", "?z"]],
          [
            "rule",
            "egd_tainted",
            ["=", "?pair", ["quote", [n, n + 1]]],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["bind", "?pair", ["list", "?a", "?b"]],
            ["not", ["u", n]],
          ],
          ["rule", "r_s1", ["s1", n], ["base", n]],
          ["rule", "r_s2", ["s2", n], ["s1", n]],
          ["rule", "r_d", ["d", n], ["s2", n], ["not", ["u", n]]],
          ["rule", "r_u", ["u", n], ["d", n]],
          [
            "rule",
            "boom",
            ["=", n + 10, n + 20],
            ["p", "?x"],
            ["when", ["not", ["=", "?x", ["quote", [n, n + 1]]]]],
          ],
          ...(withDeadDummy
            ? ([
                ["rule", "dummy_taint", ["dummy", n], ["not", ["u", n]]],
              ] as JsonExpr[])
            : []),
          ["truth", ["u", n]],
        ]);
        expect(res).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_U } });
      }
      // Blocker 1b: Dead headless tainted EGD MUST NOT emit negBody=[] $egd_cong breaking prove wfs on downstream BEL_T/BEL_F!
      {
        const pr = createKernel().eval([
          "begin",
          ["fact", "base", n],
          ["fact", "u", n],
          ["fact", "p", ["quote", [n, n + 1]]],
          ["rule", "r_ex1", ["exists", ["?z"], ["ex1", "?z"]], ["base", n]],
          ["rule", "r_ex2", ["exists", ["?z"], ["ex2", "?z"]], ["base", n]],
          ["rule", "egd1", ["=", "?z", n], ["ex1", "?z"]],
          ["rule", "egd2", ["=", "?z", n + 1], ["ex2", "?z"]],
          [
            "rule",
            "egd_tainted",
            ["=", "?pair", ["quote", [n, n + 1]]],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["bind", "?pair", ["list", "?a", "?b"]],
            ["not", ["u", n]],
          ],
          [
            "rule",
            "leak",
            ["leak", n],
            ["p", "?x"],
            ["when", ["not", ["=", "?x", ["quote", [n, n + 1]]]]],
          ],
          ["rule", "ok_res", ["ok_res", n], ["base", n], ["not", ["leak", n]]],
          [
            "prove",
            {
              args: ["quote", [n]],
              kind: ["quote", "wfs"],
              rel: ["quote", "ok_res"],
            },
          ],
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
      }

      // Blocker 2: Frozen per-round Skolem lookup MUST preserve exact rule-order invariance on [r_p1, r_p2] vs [r_p2, r_p1].
      const runB2 = (p1First: boolean) => {
        const rP1: JsonExpr = [
          "rule",
          "r_p1",
          ["p", "?a"],
          ["ex1", "?a"],
          ["s1", n],
          ["not", ["absent", n]],
        ];
        const rP2: JsonExpr = [
          "rule",
          "r_p2",
          ["p", "?b"],
          ["ex2", "?b"],
          ["s1", n],
        ];
        return createKernel().eval([
          "begin",
          ["fact", "base", n],
          ["rule", "r_ex1", ["exists", ["?z"], ["ex1", "?z"]], ["base", n]],
          ["rule", "r_ex2", ["exists", ["?z"], ["ex2", "?z"]], ["base", n]],
          ["rule", "r_s1", ["s1", n], ["base", n]],
          [
            "rule",
            "r_egd",
            ["=", "?a", "?b"],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["not", ["absent", n]],
          ],
          ...(p1First ? [rP1, rP2] : [rP2, rP1]),
          ["rule", "r_ex", ["exists", ["?y"], ["q", "?x", "?y"]], ["p", "?x"]],
          [
            "rule",
            "r_diff",
            ["two_skolems", n],
            ["q", "?x", "?y"],
            ["q", "?x", "?z"],
            ["when", ["not", ["=", "?y", "?z"]]],
          ],
          [
            "list",
            ["truth", ["two_skolems", n]],
            ["len", ["query", ["q", "?x", "?y"]]],
          ],
        ]);
      };
      const b2A = runB2(true);
      const b2B = runB2(false);
      expect(b2A.tag).toBe("ok");
      expect(b2A).toEqual(b2B);

      // Blocker 3: Delayed untainted EGD MUST promote congruence matches (= / pos / compute) out of negTainted symmetrically & prove wfs.
      for (const delayPosEgd of [false, true]) {
        const res = createKernel().eval([
          "begin",
          ["fact", "base", n],
          ["fact", "chain", n],
          ["rule", "r_ex1", ["exists", ["?z"], ["ex1", "?z"]], ["base", n]],
          ["rule", "r_ex2", ["exists", ["?z"], ["ex2", "?z"]], ["base", n]],
          ["rule", "r_u", ["u", n], ["base", n], ["not", ["u", n]]],
          [
            "rule",
            "egd_tainted",
            ["=", "?a", "?b"],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["not", ["u", n]],
          ],
          ...(delayPosEgd
            ? ([
                ["rule", "r_s1", ["s1", n], ["base", n]],
                ["rule", "r_s2", ["s2", n], ["s1", n]],
                [
                  "rule",
                  "egd_pos",
                  ["=", "?a", "?b"],
                  ["ex1", "?a"],
                  ["ex2", "?b"],
                  ["s2", n],
                ],
              ] as JsonExpr[])
            : ([
                [
                  "rule",
                  "egd_pos",
                  ["=", "?a", "?b"],
                  ["ex1", "?a"],
                  ["ex2", "?b"],
                ],
              ] as JsonExpr[])),
          [
            "rule",
            "r_win",
            ["win", n],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["when", ["not", ["=", "?a", "?b"]]],
            ["=", "?a", "?b"],
          ],
          ["rule", "r_boom", ["=", n + 1, n + 2], ["win", n]],
          [
            "rule",
            "r_inf",
            ["exists", ["?y"], ["chain", "?y"]],
            ["chain", "?x"],
            ["not", ["u", n]],
          ],
          ["truth", ["win", n]],
        ]);
        expect(res).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_C } });
      }
      {
        const pr = createKernel().eval([
          "begin",
          ["fact", "base", n],
          ["rule", "r_ex1", ["exists", ["?z"], ["ex1", "?z"]], ["base", n]],
          ["rule", "r_ex2", ["exists", ["?z"], ["ex2", "?z"]], ["base", n]],
          ["rule", "r_u", ["u", n], ["base", n], ["not", ["u", n]]],
          [
            "rule",
            "egd_tainted",
            ["=", "?a", "?b"],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["not", ["u", n]],
          ],
          ["rule", "r_s1", ["s1", n], ["base", n]],
          ["rule", "r_s2", ["s2", n], ["s1", n]],
          [
            "rule",
            "egd_pos",
            ["=", "?a", "?b"],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["s2", n],
          ],
          [
            "rule",
            "r_win",
            ["win", n],
            ["ex1", "?a"],
            ["ex2", "?b"],
            ["when", ["not", ["=", "?a", "?b"]]],
            ["=", "?a", "?b"],
          ],
          [
            "prove",
            {
              args: ["quote", [n]],
              kind: ["quote", "wfs"],
              rel: ["quote", "win"],
            },
          ],
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([k]) => k === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-38 regressions: resolveRetroactiveCycleReplay propagates outOfFuel steering & fails closed on probeBudget exhaustion, and CongruenceEngine.register(t, false) auto-flushes pendingCongruence",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));
      // Blocker 1: Uncatchable outOfFuel inside resolveRetroactiveCycleReplay MUST propagate (never swallowed as ok(BEL_T)).
      {
        const prog: JsonExpr = [
          "begin",
          ["fact", "a", n],
          ["fact", "p", ["quote", { $unknown: n * 10 + 1 }]],
          ["rule", "b", ["b", n], ["a", n]],
          ["rule", "u", ["u", n], ["not", ["b", n]]],
          ["rule", "st1", ["step1", n], ["a", n]],
          ["rule", "st2", ["step2", n], ["step1", n]],
          ["rule", "st3", ["step3", n], ["step2", n]],
          [
            "rule",
            "e1",
            [
              "=",
              ["quote", { $unknown: n * 10 + 1 }],
              ["quote", [{ $unknown: n * 10 + 2 }]],
            ],
            ["step1", n],
            ["u", n],
          ],
          [
            "rule",
            "e2",
            [
              "=",
              ["quote", { $unknown: n * 10 + 2 }],
              ["quote", [{ $unknown: n * 10 + 1 }]],
            ],
            ["step3", n],
            ["u", n],
          ],
          [
            "rule",
            "chk",
            ["chk", n],
            ["step3", n],
            ["u", n],
            [
              "when",
              ["=", ["+", 1, ["+", 1, ["+", 1, ["+", 1, ["+", 1, 1]]]]], 6],
            ],
          ],
          ["truth", ["b", n]],
        ];
        const kf = createKernel();
        kf.state.fuel.remaining = 85;
        expect(kf.eval(prog).tag).toBe("outOfFuel");
        expect(createKernel().eval(prog)).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_T },
        });
      }

      // Blocker 2: Exhausting probeBudget=256 in leave-m-out replay MUST fail closed (converged: false, steering: err), never silent fallback.
      {
        const runB2 = (bystanders: number) => {
          const k = createKernel();
          k.state.fuel.remaining = 50_000_000;
          const base = n * 1000;
          const exprs: JsonExpr[] = [
            ["fact", "seed", n],
            ["rule", "u", ["u", n], ["not", ["u", n]]],
            ["fact", "pa1", ["quote", { $unknown: base + 1 }]],
            ["fact", "pa2", ["quote", { $unknown: base + 2 }]],
            ["fact", "pb1", ["quote", { $unknown: base + 3 }]],
            ["fact", "pb2", ["quote", { $unknown: base + 4 }]],
            ["rule", "st1", ["st1", n], ["seed", n]],
            [
              "rule",
              "ea1",
              [
                "=",
                ["quote", { $unknown: base + 1 }],
                ["quote", [{ $unknown: base + 100 }, 1]],
              ],
              ["u", n],
            ],
            [
              "rule",
              "ea2",
              [
                "=",
                ["quote", { $unknown: base + 2 }],
                ["quote", [{ $unknown: base + 100 }, 2]],
              ],
              ["u", n],
            ],
            [
              "rule",
              "eb1",
              [
                "=",
                ["quote", { $unknown: base + 3 }],
                ["quote", [{ $unknown: base + 100 }, 3]],
              ],
              ["u", n],
            ],
            [
              "rule",
              "eb2",
              [
                "=",
                ["quote", { $unknown: base + 4 }],
                ["quote", [{ $unknown: base + 100 }, 4]],
              ],
              ["u", n],
            ],
            [
              "rule",
              "g1",
              ["gate", n],
              ["st1", n],
              ["pa1", "?a"],
              ["when", ["=", ["typeof", "?a"], ["quote", "arr"]]],
              ["pa2", "?b"],
              ["when", ["=", ["typeof", "?b"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "g2",
              ["gate", n],
              ["st1", n],
              ["pb1", "?a"],
              ["when", ["=", ["typeof", "?a"], ["quote", "arr"]]],
              ["pb2", "?b"],
              ["when", ["=", ["typeof", "?b"], ["quote", "arr"]]],
            ],
            [
              "rule",
              "ecyc",
              [
                "=",
                ["quote", { $unknown: base + 100 }],
                ["quote", [{ $unknown: base + 100 }]],
              ],
              ["gate", n],
              ["u", n],
            ],
          ];
          for (let i = 0; i < bystanders; i++) {
            exprs.push([
              "fact",
              `x${i}`,
              ["quote", { $unknown: base + 200 + i }],
            ]);
            exprs.push([
              "rule",
              `ex${i}`,
              [
                "=",
                ["quote", { $unknown: base + 200 + i }],
                ["quote", [{ $unknown: base + 100 }, 100 + i]],
              ],
              ["u", n],
            ]);
          }
          exprs.push([
            "rule",
            "hit",
            ["hit", n],
            ["x0", "?v"],
            ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
          ]);
          expect(k.eval(["begin", ...exprs]).tag).toBe("ok");
          const s = k.state.db.evaluateWFS();
          return {
            converged: s.converged,
            hit: k.state.db.truthOf("hit", [vn], s),
            steering: s.steering,
          };
        };
        const r10 = runB2(10);
        expect(r10.converged).toBe(true);
        expect(r10.steering).toBeUndefined();
        expect(r10.hit).toEqual(BEL_F);
        const r20 = runB2(20);
        expect(r20.converged).toBe(false);
        expect(r20.steering?.tag).toBe("err");
        expect(r20.hit).toEqual(BEL_U);
      }

      // Blocker 3: CongruenceEngine.register(t, false) MUST auto-flush pendingCongruence on areEqual, explain, find, register(t, true), and clone().
      {
        const [a, b] = [ftConst(vn), ftConst(vRat(rat(BigInt(n + 1))))];
        const [fa, fb] = [ftApp("f", [a]), ftApp("f", [b])];
        const mkDirty = () => {
          const c = new CongruenceEngine();
          c.assertEq(a, b);
          const ka = c.register(fa, false);
          const kb = c.register(fb, false);
          return { c, ka, kb };
        };
        const { c: c1 } = mkDirty();
        expect(c1.areEqual(fa, fb)).toBe(true);
        const { c: c2 } = mkDirty();
        expect(c2.explain(fa, fb)?.tag).toBe("congApp");
        const { c: c3, ka, kb } = mkDirty();
        expect(c3.find(ka)).toBe(c3.find(kb));
        const { c: c4 } = mkDirty();
        const c4Clone = c4.clone();
        c4.register(fa, true);
        expect(c4.areEqual(fa, fb)).toBe(true);
        expect(c4Clone.areEqual(fa, fb)).toBe(true);
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-39 regressions: tainted-origin $egd_cong witness, fail-closed non-convergent replay probe, closed sink-SCC observer-isolated replay, and polynomial inventSkolem canonicalization",
    [intRange(1, 50)],
    ([n]) => {
      const vn = vRat(rat(BigInt(n)));
      const base = n * 400 + 20_000;

      // Blocker 1: tainted-origin `altVal` (direct arg AND `peersBySrc` peer) MUST attach its
      // witnessing tainted atom to `$egd_cong` `posKeys` so dead rules do not break `prove wfs`.
      for (const withDeadRule of [false, true]) {
        const k = createKernel();
        const [u1, u2, u3] = [base + 1, base + 2, base + 3];
        const res = k.eval([
          "begin",
          ["fact", "start", n],
          ["fact", "p", ["list", ["quote", { $unknown: u1 }]]],
          ["fact", "p2", ["list", ["quote", { $unknown: u1 }], n + 99]],
          [
            "fact",
            "eq",
            ["quote", { $unknown: u1 }],
            ["quote", { $unknown: u2 }],
          ],
          ["fact", "eq", ["quote", { $unknown: u3 }], n + 99],
          ["rule", "r_egd", ["=", "?x", "?y"], ["eq", "?x", "?y"]],
          ["rule", "r_dead", ["dead", n], ["start", n], ["not", ["never", n]]],
          ...(withDeadRule
            ? ([
                [
                  "rule",
                  "r_t",
                  ["t", ["list", ["quote", { $unknown: u2 }]]],
                  ["start", n],
                  ["not", ["dead", n]],
                ],
                [
                  "rule",
                  "r_t2",
                  [
                    "t2",
                    [
                      "list",
                      ["quote", { $unknown: u2 }],
                      ["quote", { $unknown: u3 }],
                    ],
                  ],
                  ["start", n],
                  ["not", ["dead", n]],
                ],
              ] as JsonExpr[])
            : []),
          [
            "rule",
            "r_boom",
            ["boom", n],
            ["p", "?x"],
            ["when", ["=", ["nth", "?x", 0], ["quote", { $unknown: u2 }]]],
          ],
          [
            "rule",
            "r_boom2",
            ["boom", n],
            ["p2", "?x"],
            ["when", ["=", ["nth", "?x", 0], ["quote", { $unknown: u2 }]]],
          ],
          ["rule", "r_safe", ["safe", n], ["start", n], ["not", ["boom", n]]],
          [
            "list",
            ["truth", ["boom", n]],
            ["truth", ["safe", n]],
            [
              "prove",
              {
                args: ["list", n],
                kind: ["quote", "wfs"],
                rel: ["quote", "safe"],
              },
            ],
          ],
        ]);
        expect(res.tag).toBe("ok");
        if (res.tag === "ok" && res.value.tag === "arr") {
          expect(res.value.items[0]).toEqual({ tag: "bel", value: BEL_F });
          expect(res.value.items[1]).toEqual({ tag: "bel", value: BEL_T });
          const pr = res.value.items[2];
          expect(pr?.tag).toBe("obj");
          if (pr?.tag === "obj") {
            expect(pr.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
              vStr("proved")
            );
            expect(pr.fields.find(([fk]) => fk === "truth")?.[1]).toEqual({
              tag: "bel",
              value: BEL_T,
            });
          }
        }
      }

      // Blocker 2: `resolveRetroactiveCycleReplay` MUST fail closed immediately when ANY probe
      // fails to converge (e.g., Skolem depth overflow), never swallowing `nonConv` into `BEL_T`.
      for (const withDepth9 of [false, true]) {
        const db = new DatalogEngine();
        const [ua, xa, ub, xb, uc, xc] = [
          vUnknown(base + 10),
          vUnknown(base + 11),
          vUnknown(base + 12),
          vUnknown(base + 13),
          vUnknown(base + 14),
          vUnknown(base + 15),
        ] as const;
        const [A, B, C] = [vArr([xa]), vArr([xb]), vArr([xc])];
        db.assertFact("start", [vn]);
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "start" },
              tag: "pos",
            },
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "u" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "u" },
          id: "r_u",
        });
        db.assertFact("qa", [ua]);
        db.assertFact("qb", [ub]);
        db.assertFact("qc", [uc]);
        for (const [id, lhs, rhs] of [
          ["ea", ua, A],
          ["eb", ub, B],
          ["ec", uc, C],
        ] as const) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "start" },
                tag: "pos",
              },
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "u" },
                tag: "neg",
              },
            ],
            egdEq: [
              { tag: "val", value: lhs },
              { tag: "val", value: rhs },
            ],
            id,
          });
        }
        for (const [hr, qr] of [
          ["has_a", "qa"],
          ["has_b", "qb"],
          ["has_c", "qc"],
        ] as const) {
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: qr },
                tag: "pos",
              },
              {
                evalFn: (e) => ok(e.get("?x")?.tag === "arr"),
                freeVars: ["?x"],
                tag: "filter",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: hr },
            id: hr,
          });
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "has_b" },
              tag: "pos",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "ct" },
          id: "ct_b",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "has_a" },
              tag: "pos",
            },
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "has_c" },
              tag: "pos",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "ct" },
          id: "ct_ac",
        });
        if (withDepth9) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "has_a" },
                tag: "pos",
              },
            ],
            existsVars: ["?s"],
            head: { args: [{ name: "?s", tag: "var" }], rel: "sk0" },
            id: "s0_gen",
          });
          for (const hr of ["has_b", "has_c"] as const) {
            db.addRule({
              body: [
                {
                  goal: { args: [{ name: "?s", tag: "var" }], rel: "sk0" },
                  tag: "pos",
                },
                {
                  goal: { args: [{ tag: "val", value: vn }], rel: hr },
                  tag: "pos",
                },
              ],
              egdEq: [
                { name: "?s", tag: "var" },
                { tag: "val", value: vn },
              ],
              id: `s0_eq_${hr}`,
            });
          }
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?s", tag: "var" }], rel: "sk0" },
                tag: "pos",
              },
            ],
            head: { args: [{ name: "?s", tag: "var" }], rel: "dsk0" },
            id: "dsk0",
          });
          let prevRel = "dsk0";
          for (let i = 1; i <= 8; i++) {
            const curRel = `sk${i}`;
            db.addRule({
              body: [
                {
                  goal: { args: [{ name: "?x", tag: "var" }], rel: prevRel },
                  tag: "pos",
                },
              ],
              existsVars: ["?s"],
              head: { args: [{ name: "?s", tag: "var" }], rel: curRel },
              id: `gen_${i}`,
            });
            prevRel = curRel;
          }
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "sk8" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "ct" },
            id: "ct_sk8",
          });
        } else {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "has_a" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: vn }], rel: "ct" },
            id: "ct_a",
          });
        }
        for (const [id, x, arr] of [
          ["cyc_a", xa, A],
          ["cyc_b", xb, B],
          ["cyc_c", xc, C],
        ] as const) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "ct" },
                tag: "pos",
              },
            ],
            egdEq: [
              { tag: "val", value: x },
              { tag: "val", value: arr },
            ],
            id,
          });
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "start" },
              tag: "pos",
            },
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "has_a" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "safe" },
          id: "r_safe",
        });
        const snap = db.evaluateWFS();
        expect(snap.converged).toBe(!withDepth9);
        expect(db.truthOf("has_a", [vn], snap)).toEqual(BEL_U);
        expect(db.truthOf("safe", [vn], snap)).toEqual(BEL_U);
        expect(db.emitWfsCert("safe", [vn], snap)).toBeUndefined();
      }

      // Blocker 3: Pure downstream observers (`withLiveC` & `withDeadC`) MUST NOT lock in an
      // upstream retroactive bridge `A` or break `checkWfsCert` / `verifyWfsWorld`.
      for (const mode of ["noC", "withLiveC", "withDeadC"] as const) {
        const db = new DatalogEngine();
        const [ua, xa, ub, xb, uc, xc] = [
          vUnknown(base + 20),
          vUnknown(base + 21),
          vUnknown(base + 22),
          vUnknown(base + 23),
          vUnknown(base + 24),
          vUnknown(base + 25),
        ] as const;
        const [A, B, C] = [vArr([xa]), vArr([xb]), vArr([xc])];
        db.assertFact("start", [vn]);
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "start" },
              tag: "pos",
            },
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "u" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "u" },
          id: "r_u",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "start" },
              tag: "pos",
            },
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "never" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "dead" },
          id: "r_dead",
        });
        db.assertFact("qa", [ua]);
        db.assertFact("qb", [ub]);
        for (const [id, lhs, rhs] of [
          ["egd_a", ua, A],
          ["egd_b", ub, B],
        ] as const) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "start" },
                tag: "pos",
              },
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "u" },
                tag: "neg",
              },
            ],
            egdEq: [
              { tag: "val", value: lhs },
              { tag: "val", value: rhs },
            ],
            id,
          });
        }
        if (mode !== "noC") {
          if (mode === "withLiveC") {
            db.assertFact("qc", [uc]);
          } else {
            db.addRule({
              body: [
                {
                  goal: { args: [{ tag: "val", value: vn }], rel: "start" },
                  tag: "pos",
                },
                {
                  goal: { args: [{ tag: "val", value: vn }], rel: "dead" },
                  tag: "neg",
                },
              ],
              head: { args: [{ tag: "val", value: uc }], rel: "qc" },
              id: "r_qc",
            });
          }
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "start" },
                tag: "pos",
              },
              {
                goal: { args: [{ tag: "val", value: vn }], rel: "u" },
                tag: "neg",
              },
            ],
            egdEq: [
              { tag: "val", value: uc },
              { tag: "val", value: C },
            ],
            id: "egd_c",
          });
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "qb" },
              tag: "pos",
            },
            {
              evalFn: (e) => ok(e.get("?x")?.tag === "arr"),
              freeVars: ["?x"],
              tag: "filter",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "trig1" },
          id: "r_trig1",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "qa" },
              tag: "pos",
            },
            {
              evalFn: (e) => ok(e.get("?x")?.tag === "arr"),
              freeVars: ["?x"],
              tag: "filter",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "trig2" },
          id: "r_trig2",
        });
        for (const [id, trig, x, arr] of [
          ["egd_cyc_a", "trig1", xa, A],
          ["egd_cyc_b", "trig1", xb, B],
          ["egd_cyc_c", "trig2", xc, C],
        ] as const) {
          db.addRule({
            body: [
              {
                goal: { args: [{ tag: "val", value: vn }], rel: trig },
                tag: "pos",
              },
            ],
            egdEq: [
              { tag: "val", value: x },
              { tag: "val", value: arr },
            ],
            id,
          });
        }
        db.addRule({
          body: [
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "start" },
              tag: "pos",
            },
            {
              goal: { args: [{ tag: "val", value: vn }], rel: "trig2" },
              tag: "neg",
            },
          ],
          head: { args: [{ tag: "val", value: vn }], rel: "safe" },
          id: "r_safe",
        });
        const snap = db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(db.truthOf("trig2", [vn], snap)).toEqual(BEL_F);
        expect(db.truthOf("safe", [vn], snap)).toEqual(BEL_T);
        expect(snap.hiKeys.has(atomKey("qa", [A]))).toBe(false);
        const cert = db.emitWfsCert("safe", [vn], snap);
        expect(cert).toBeDefined();
        if (cert) {
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              snap.baseKeys,
              db.valToTerm,
              cert,
              snap,
              { args: [vn], rel: "safe" }
            )
          ).toBe(true);
          expect(checkWfsCert(cert, cert, atomKey("safe", [vn]))).toBe(true);
        }
      }

      // Blocker 3 (coupled downstream subgraph & OR/2-of-3 symmetry isolation via closed sink-SCC peeling):
      {
        const runDnf = (dnfs: readonly (readonly (readonly number[])[])[]) => {
          const vals = dnfs.map((_, i) => vArr([vUnknown(base + 100 + i)]));
          const keys = vals.map(valKey);
          const toT = (
            v: Val
          ): ReturnType<typeof ftConst> | ReturnType<typeof ftApp> =>
            v.tag === "arr" ? ftApp("@arr", v.items.map(toT)) : ftConst(v);
          const evalSt = (sup: (v: Val) => boolean) => {
            const supK = new Set(keys.filter((_, i) => sup(vals[i] as Val)));
            const cycK = new Set(
              keys.filter((_, i) =>
                (dnfs[i] ?? []).some((cl) =>
                  cl.every((j) => !supK.has(keys[j] as string))
                )
              )
            );
            const cong = new CongruenceEngine();
            const egdVals: Val[] = [];
            for (let i = 0; i < vals.length; i++) {
              if (cycK.has(keys[i] as string)) {
                const u = vUnknown(base + 100 + i);
                cong.assertEq(ftConst(u), ftApp("@arr", [ftConst(u)]));
                egdVals.push(u, vals[i] as Val);
              }
            }
            return {
              cong,
              cyc: {
                hasCycles: cycK.size > 0,
                valReachesCycle: (v: Val) => cycK.has(valKey(v)),
              },
              egdVals,
              supK,
            };
          };
          const init = evalSt(() => false);
          let finalSup = new Set<string>();
          resolveRetroactiveCycleReplay(
            {
              atoms: new Map(),
              bridged: new Map(keys.map((k, i) => [k, vals[i] as Val])),
              cong: init.cong,
              derived: new Set(),
              egdNeg: new Set(),
              egdPos: new Set(),
              egdValKeys: new Set(),
              egdVals: init.egdVals,
              grounded: new Map(),
              negTainted: new Set(),
              posState: undefined,
              proofs: new Map(),
            },
            toT,
            (oracle, _mode, out) => {
              const st = evalSt(oracle);
              out.bridged = new Map(
                keys
                  .filter((k) => !st.supK.has(k))
                  .map((k) => [k, vals[keys.indexOf(k)] as Val])
              );
              out.cyc = st.cyc;
              out.commit = () => {
                finalSup = st.supK;
              };
              return { converged: true, egdConflict: "ok" as const };
            }
          );
          return { finalSup, keys };
        };
        const cases: readonly {
          readonly baseDnfs: readonly (readonly (readonly number[])[])[];
          readonly obsDnfs: readonly (readonly (readonly number[])[])[];
        }[] = [
          // 3-node symmetric OR + observer of A:
          {
            baseDnfs: [
              [[0], [1]],
              [[0], [1]],
            ],
            obsDnfs: [[[0]]],
          },
          // 2-of-3 + dual observers:
          {
            baseDnfs: [
              [
                [0, 1],
                [1, 2],
                [0, 2],
              ],
              [
                [0, 1],
                [1, 2],
                [0, 2],
              ],
              [
                [0, 1],
                [1, 2],
                [0, 2],
              ],
            ],
            obsDnfs: [[[0]], [[1]]],
          },
          // Coupled downstream subgraph with self-loop `6 -> {4, 6}`:
          {
            baseDnfs: [
              [[5, 0], [2]],
              [[4, 2, 3]],
              [[1]],
              [[4, 0]],
              [[2]],
              [[0]],
            ],
            obsDnfs: [
              [[4], [6]],
              [
                [5, 4],
                [2, 1, 0],
              ],
            ],
          },
        ];
        for (const tc of cases) {
          const r0 = runDnf(tc.baseDnfs);
          const r1 = runDnf([...tc.baseDnfs, ...tc.obsDnfs]);
          const origSet = new Set(r0.keys);
          expect([...r1.finalSup].filter((k) => origSet.has(k)).sort()).toEqual(
            [...r0.finalSup].sort()
          );
        }
      }

      // Risk 1: `CongruenceEngine.inventSkolem` canonicalization stays polynomial & key-bounded
      // on cyclic binary EGDs (n = 25) and binary Skolem DAGs (n = 16).
      {
        const cCyc = new CongruenceEngine();
        const us = Array.from({ length: 25 }, (_, i) =>
          ftConst(vUnknown(base + 300 + i))
        );
        for (let i = 0; i < us.length; i++) {
          const next = us[(i + 1) % us.length] as ReturnType<typeof ftConst>;
          cCyc.assertEq(
            us[i] as ReturnType<typeof ftConst>,
            ftApp("@arr", [next, next])
          );
        }
        const skCyc = cCyc.inventSkolem("r_cyc", [
          us[0] as ReturnType<typeof ftConst>,
        ]);
        expect(skCyc).toBeDefined();
        if (skCyc) {
          expect(ftermKey(skCyc).length).toBeLessThanOrEqual(2048);
        }

        const cDag = new CongruenceEngine();
        const sks = Array.from({ length: 17 }, (_, i) =>
          cDag.inventSkolem(
            `r_d${i}`,
            [ftConst(vRat(rat(BigInt(n + i))))],
            8,
            false
          )
        );
        cDag.assertEq(
          sks[16] as ReturnType<typeof ftSkolem>,
          ftApp("@arr", [ftConst(vn), ftConst(vn)])
        );
        for (let i = 15; i >= 0; i--) {
          const ch = sks[i + 1] as ReturnType<typeof ftSkolem>;
          cDag.assertEq(
            sks[i] as ReturnType<typeof ftSkolem>,
            ftApp("@arr", [ch, ch])
          );
        }
        const skTop = cDag.inventSkolem("r_top", [
          sks[0] as ReturnType<typeof ftSkolem>,
        ]);
        expect(skTop).toBeDefined();
        if (skTop) {
          expect(ftermKey(skTop).length).toBeLessThanOrEqual(2048);
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-40 regressions: hiPrefix-only bridge suppression preserves real tainted EGDs & BEL_T proofs; self-loop exemption & exact jpAlive/sink-SCC-first peeling preserve order & decoy invariance; inventSkolem canon is congruence/order-invariant",
    [intRange(1, 50)],
    ([n]) => {
      // Blocker 1 + Risk 2: hiPrefix-only `$egd_cong` rules MUST NOT leak into `groundedByKey`
      // and break `checkWfsCert`/`verifyWfsWorld`/`prove wfs`, while simultaneous real tainted
      // EGDs in iter=0 MUST keep their ground rules!
      const runB1 = (withDummyEgd: boolean, withRealTaintedEgd: boolean) => {
        const k = createKernel();
        const db = k.state.db;
        db.assertFact("seed1", [vRat(rat(BigInt(n)))]);
        db.assertFact("seed2", [vRat(rat(BigInt(n + 100)))]);
        db.assertFact("base", []);
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "seed1" },
              tag: "pos",
            },
          ],
          existsVars: ["?u"],
          head: { args: [{ name: "?u", tag: "var" }], rel: "has_u1" },
          id: "mk_u1",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "seed2" },
              tag: "pos",
            },
          ],
          existsVars: ["?u"],
          head: { args: [{ name: "?u", tag: "var" }], rel: "has_u2" },
          id: "mk_u2",
        });
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u_cyc",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?u1", tag: "var" }], rel: "has_u1" },
              tag: "pos",
            },
            {
              goal: { args: [{ name: "?u2", tag: "var" }], rel: "has_u2" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?u1", tag: "var" },
            { name: "?u2", tag: "var" },
          ],
          id: "egd_eq",
        });
        db.addRule({
          body: [
            { goal: { args: [], rel: "base" }, tag: "neg" },
            { goal: { args: [], rel: "u" }, tag: "neg" },
          ],
          head: { args: [], rel: "cyc_d1" },
          id: "c1",
        });
        db.addRule({
          body: [{ goal: { args: [], rel: "cyc_d1" }, tag: "pos" }],
          head: { args: [], rel: "cyc_d2" },
          id: "c2",
        });
        const isSkId =
          (vName: string, id: number) => (e: ReadonlyMap<string, Val>) => {
            const v = e.get(vName);
            return ok(v?.tag === "unknown" && v.id === id);
          };
        const wrapVar = (vName: string) => (e: ReadonlyMap<string, Val>) =>
          ok(vArr([e.get(vName) as Val]));
        db.addRule({
          body: [
            { goal: { args: [], rel: "cyc_d2" }, tag: "pos" },
            {
              goal: { args: [{ name: "?u1", tag: "var" }], rel: "has_u1" },
              tag: "pos",
            },
            { evalFn: isSkId("?u1", 1), freeVars: ["?u1"], tag: "filter" },
            {
              evalFn: wrapVar("?u1"),
              freeVars: ["?u1"],
              tag: "compute",
              targetVar: "?a",
            },
          ],
          egdEq: [
            { name: "?u1", tag: "var" },
            { name: "?a", tag: "var" },
          ],
          id: "egd_cyc0",
        });
        db.addRule({
          body: [{ goal: { args: [], rel: "base" }, tag: "neg" }],
          head: { args: [], rel: "gone" },
          id: "r_gone",
        });
        db.addRule({
          body: [{ goal: { args: [], rel: "gone" }, tag: "neg" }],
          head: { args: [], rel: "kill_t" },
          id: "r_kt",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?u1", tag: "var" }], rel: "has_u1" },
              tag: "pos",
            },
            { evalFn: isSkId("?u1", 1), freeVars: ["?u1"], tag: "filter" },
            {
              evalFn: wrapVar("?u1"),
              freeVars: ["?u1"],
              tag: "compute",
              targetVar: "?a",
            },
          ],
          head: { args: [{ name: "?a", tag: "var" }], rel: "p" },
          id: "mk_p",
        });
        db.addRule({
          body: [{ goal: { args: [], rel: "kill_t" }, tag: "neg" }],
          head: { args: [], rel: "delay1" },
          id: "d1",
        });
        for (let i = 1; i <= 3; i++) {
          db.addRule({
            body: [{ goal: { args: [], rel: `delay${i}` }, tag: "pos" }],
            head: { args: [], rel: `delay${i + 1}` },
            id: `d${i + 1}`,
          });
        }
        db.addRule({
          body: [
            { goal: { args: [], rel: "delay4" }, tag: "pos" },
            {
              goal: { args: [{ name: "?u2", tag: "var" }], rel: "has_u2" },
              tag: "pos",
            },
            { evalFn: isSkId("?u2", 2), freeVars: ["?u2"], tag: "filter" },
            {
              evalFn: wrapVar("?u2"),
              freeVars: ["?u2"],
              tag: "compute",
              targetVar: "?a",
            },
          ],
          head: { args: [{ name: "?a", tag: "var" }], rel: "t" },
          id: "mk_t",
        });
        db.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "p" },
              tag: "pos",
            },
            {
              evalFn: (e) => {
                const x = e.get("?x");
                return ok(
                  x?.tag === "arr" &&
                    x.items.length === 1 &&
                    x.items[0]?.tag === "unknown" &&
                    x.items[0].id === 2
                );
              },
              freeVars: ["?x"],
              tag: "filter",
            },
          ],
          head: { args: [], rel: "obs" },
          id: "r_obs",
        });
        db.addRule({
          body: [{ goal: { args: [], rel: "obs" }, tag: "neg" }],
          head: { args: [], rel: "win" },
          id: "r_win",
        });
        if (withDummyEgd) {
          db.assertFact("dseed", [vRat(rat(BigInt(n + 200)))]);
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "dseed" },
                tag: "pos",
              },
            ],
            existsVars: ["?u"],
            head: { args: [{ name: "?u", tag: "var" }], rel: "hd1" },
            id: "mk_d1",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?u", tag: "var" }], rel: "hd1" },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
            ],
            egdEq: [
              { name: "?u", tag: "var" },
              { tag: "val", value: vRat(rat(BigInt(n + 77))) },
            ],
            id: "egd_dum",
          });
        }
        if (withRealTaintedEgd) {
          db.assertFact("qseed", [vRat(rat(BigInt(n + 300)))]);
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "qseed" },
                tag: "pos",
              },
            ],
            existsVars: ["?u"],
            head: { args: [{ name: "?u", tag: "var" }], rel: "hq" },
            id: "mk_q1",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?u", tag: "var" }], rel: "hq" },
                tag: "pos",
              },
              { goal: { args: [], rel: "base" }, tag: "neg" },
            ],
            egdEq: [
              { name: "?u", tag: "var" },
              { tag: "val", value: vRat(rat(BigInt(n + 99))) },
            ],
            id: "egd_real",
          });
          db.addRule({
            body: [
              {
                goal: {
                  args: [{ tag: "val", value: vRat(rat(BigInt(n + 99))) }],
                  rel: "hq",
                },
                tag: "neg",
              },
            ],
            head: { args: [], rel: "bad_lo" },
            id: "r_bad",
          });
        }
        const snap = db.evaluateWFS();
        expect(db.truthOf("win", [], snap)).toEqual(BEL_T);
        expect(snap.hiKeys.has("obs()")).toBe(false);
        const cert = db.emitWfsCert("win", [], snap);
        expect(cert).toBeDefined();
        if (cert) {
          expect(cert.finalHi.includes("obs()")).toBe(false);
          expect(checkWfsCert(cert, cert, "win()")).toBe(true);
          expect(
            verifyWfsWorld(
              db.rules,
              db.schemas,
              snap.baseKeys,
              db.valToTerm,
              cert,
              snap,
              { args: [], rel: "win" }
            )
          ).toBe(true);
        }
        if (withRealTaintedEgd) {
          expect(
            [...snap.groundedByKey.values()].some(
              (gr) => gr.ruleId === "$egd_cong" && gr.head.includes(`${n + 99}`)
            )
          ).toBe(true);
        }
        const pr = k.eval([
          "prove",
          {
            args: ["quote", []],
            kind: ["quote", "wfs"],
            rel: ["quote", "win"],
          },
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
      };
      runB1(false, false);
      runB1(true, false);
      runB1(false, true);

      // Blocker 2: Self-path observer `cycA = !bA || (!bB && !bC)` with `B <-> C` MUST NOT
      // flip `sawA`/`win` under a 4-hop delay (`delayPA = false` vs `true`).
      const runDelay = (delayPA: boolean) => {
        const db = new DatalogEngine();
        for (let i = 1; i <= 6; i++) {
          db.assertFact(`seed${i}`, [vRat(rat(BigInt(n + i)))]);
        }
        const mkSk = (s: string, r: string) =>
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: s },
                tag: "pos",
              },
            ],
            existsVars: ["?u"],
            head: { args: [{ name: "?u", tag: "var" }], rel: r },
            id: `mk_${r}`,
          });
        mkSk("seed1", "uA");
        mkSk("seed2", "wA");
        mkSk("seed3", "uB");
        mkSk("seed4", "wB");
        mkSk("seed5", "uC");
        mkSk("seed6", "wC");
        db.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u_cyc",
        });
        const isNested = (e: ReadonlyMap<string, Val>) => {
          const v = e.get("?x");
          return ok(
            v?.tag === "arr" &&
              v.items.length === 1 &&
              v.items[0]?.tag === "arr"
          );
        };
        const isSk =
          (vName: string, id: number) => (e: ReadonlyMap<string, Val>) => {
            const v = e.get(vName);
            return ok(v?.tag === "unknown" && v.id === id);
          };
        db.assertFact("go0", []);
        for (let i = 0; i < 4; i++) {
          db.addRule({
            body: [{ goal: { args: [], rel: `go${i}` }, tag: "pos" }],
            head: { args: [], rel: `go${i + 1}` },
            id: `hop${i}`,
          });
        }
        const setup = (
          t: string,
          uR: string,
          wR: string,
          uI: number,
          wI: number,
          g?: string
        ) => {
          db.addRule({
            body: [
              ...(g
                ? [{ goal: { args: [], rel: g }, tag: "pos" as const }]
                : []),
              {
                goal: { args: [{ name: "?u", tag: "var" }], rel: uR },
                tag: "pos",
              },
              { evalFn: isSk("?u", uI), freeVars: ["?u"], tag: "filter" },
              {
                evalFn: (e) => ok(vArr([e.get("?u") as Val])),
                freeVars: ["?u"],
                tag: "compute",
                targetVar: "?a",
              },
            ],
            head: { args: [{ name: "?a", tag: "var" }], rel: `p${t}` },
            id: `p_${t}`,
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?u", tag: "var" }], rel: uR },
                tag: "pos",
              },
              {
                goal: { args: [{ name: "?w", tag: "var" }], rel: wR },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
              { evalFn: isSk("?u", uI), freeVars: ["?u"], tag: "filter" },
              { evalFn: isSk("?w", wI), freeVars: ["?w"], tag: "filter" },
              {
                evalFn: (e) => ok(vArr([e.get("?w") as Val])),
                freeVars: ["?w"],
                tag: "compute",
                targetVar: "?b",
              },
            ],
            egdEq: [
              { name: "?u", tag: "var" },
              { name: "?b", tag: "var" },
            ],
            id: `ef_${t}`,
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: `p${t}` },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
              { evalFn: isNested, freeVars: ["?x"], tag: "filter" },
            ],
            head: { args: [], rel: `saw${t}` },
            id: `ob_${t}`,
          });
        };
        setup("A", "uA", "wA", 1, 2, delayPA ? "go4" : "go0");
        setup("B", "uB", "wB", 3, 4);
        setup("C", "uC", "wC", 5, 6);
        const back = (
          id: string,
          uR: string,
          wR: string,
          uI: number,
          wI: number,
          gs: string[]
        ) =>
          db.addRule({
            body: [
              ...gs.map((g) => ({
                goal: { args: [], rel: g },
                tag: "pos" as const,
              })),
              {
                goal: { args: [{ name: "?u", tag: "var" }], rel: uR },
                tag: "pos",
              },
              {
                goal: { args: [{ name: "?w", tag: "var" }], rel: wR },
                tag: "pos",
              },
              { goal: { args: [], rel: "u" }, tag: "neg" },
              { evalFn: isSk("?u", uI), freeVars: ["?u"], tag: "filter" },
              { evalFn: isSk("?w", wI), freeVars: ["?w"], tag: "filter" },
              {
                evalFn: (e) => ok(vArr([e.get("?u") as Val])),
                freeVars: ["?u"],
                tag: "compute",
                targetVar: "?a",
              },
            ],
            egdEq: [
              { name: "?w", tag: "var" },
              { name: "?a", tag: "var" },
            ],
            id,
          });
        back("bC", "uB", "wB", 3, 4, ["sawC"]);
        back("cB", "uC", "wC", 5, 6, ["sawB"]);
        back("aBC", "uA", "wA", 1, 2, ["sawB", "sawC"]);
        back("aA", "uA", "wA", 1, 2, ["sawA"]);
        db.addRule({
          body: [{ goal: { args: [], rel: "sawA" }, tag: "neg" }],
          head: { args: [], rel: "win" },
          id: "w",
        });
        const snap = db.evaluateWFS();
        return {
          sawA: db.truthOf("sawA", [], snap),
          win: db.truthOf("win", [], snap),
        };
      };
      expect(runDelay(false)).toEqual({ sawA: BEL_F, win: BEL_T });
      expect(runDelay(true)).toEqual({ sawA: BEL_F, win: BEL_T });

      // Blocker 3 + coupled baseSup/sink-SCC/self-dependent downstream probes:
      {
        const toT = (
          v: Val
        ): ReturnType<typeof ftConst> | ReturnType<typeof ftApp> =>
          v.tag === "arr"
            ? ftApp(`arr:${v.items.length}`, v.items.map(toT))
            : ftConst(v);
        const runGraph = (
          names: readonly string[],
          evalAlive: (b: Record<string, boolean>) => Record<string, boolean>
        ) => {
          const vals = Object.fromEntries(
            names.map((nm) => [nm, vStr(`${nm}_${n}`)])
          );
          const keys = Object.fromEntries(
            names.map((nm) => [nm, valKey(vals[nm] as Val)])
          );
          const vX = vals.X as Val;
          const kX = keys.X as string;
          const c0 = new CongruenceEngine();
          c0.assertEq(toT(vX), toT(vArr([vX])));
          let blocked: string[] = [];
          const res = resolveRetroactiveCycleReplay(
            {
              atoms: new Map(),
              bridged: new Map([[kX, vX]]),
              cong: c0,
              derived: new Set(),
              egdNeg: new Set(),
              egdPos: new Set(),
              egdValKeys: new Set(),
              egdVals: [vX, vArr([vX])],
              grounded: new Map(),
              negTainted: new Set(),
              posState: undefined,
              proofs: new Map(),
            },
            toT,
            (oracle, _mode, pOut) => {
              const b = Object.fromEntries(
                names.map((nm) => [nm, oracle(vals[nm] as Val)])
              );
              const al = evalAlive(b);
              const alive = new Set(
                names.filter((nm) => al[nm]).map((nm) => keys[nm] as string)
              );
              const br = new Map<string, Val>([[kX, vX]]);
              if (b.X) {
                for (const nm of names) {
                  br.set(keys[nm] as string, vals[nm] as Val);
                }
              }
              pOut.bridged = br;
              pOut.cyc = {
                hasCycles: alive.size > 0,
                valReachesCycle: (v) => alive.has(valKey(v)),
              };
              pOut.commit = () => {
                blocked = names.filter((nm) => b[nm]);
              };
              return { converged: true, egdConflict: "ok" as const };
            }
          );
          expect(res.overflow).toBeUndefined();
          return blocked;
        };
        // Blocker 3 without & with self-killing decoy D:
        expect(
          runGraph(["X", "A", "B", "C"], (b) => ({
            A: Boolean(b.X),
            B: Boolean(b.X && !b.C),
            C: Boolean(b.X),
            X: !(b.A && b.B),
          }))
        ).toEqual(["X", "A", "C"]);
        expect(
          runGraph(["X", "A", "B", "C", "D"], (b) => ({
            A: Boolean(b.X && !b.D),
            B: Boolean(b.X && !b.C),
            C: Boolean(b.X && !b.D),
            D: Boolean(b.X && !b.D),
            X: !(b.A && b.B),
          }))
        ).toEqual(["X", "A", "C"]);
        // Coupled sink SCC + baseSup (P2C & P2H) & safePool restore (Atk1) & self-dependent downstream (t24):
        expect(
          runGraph(["X", "A", "B", "C", "D"], (b) => ({
            A: Boolean(b.X && !b.C),
            B: Boolean(b.X),
            C: Boolean(b.X && !b.D),
            D: Boolean(b.X && !b.C),
            X: !(b.A && b.B),
          }))
        ).toEqual(["X"]);
        expect(
          runGraph(["X", "A", "C", "D"], (b) => ({
            A: Boolean(b.X),
            C: Boolean(b.X && !b.D),
            D: Boolean(b.X && !b.C),
            X: !(b.A && b.C),
          }))
        ).toEqual(["X", "A"]);
        expect(
          runGraph(["X", "A", "B", "C"], (b) => ({
            A: Boolean(b.X),
            B: Boolean(b.X && !b.A),
            C: Boolean(b.X),
            X: !(b.A && b.C),
          }))
        ).toEqual(["X", "B"]);
        expect(
          runGraph(["X", "N0", "N1", "N2", "N3", "D"], (b) => ({
            D: Boolean(b.X && !b.D),
            N0: Boolean(b.X && !b.D && !b.N1 && !(b.N3 && b.N2)),
            N1: Boolean(b.X && !b.D),
            N2: Boolean(b.X && !(b.N2 && b.N3) && !(b.N1 && b.N2)),
            N3: Boolean(b.X && !b.D),
            X: true,
          }))
        ).toEqual(["X", "N1", "N3"]);
      }

      // Blocker 4 + Risk 1: `inventSkolem` congruence invariance, order invariance,
      // large-key symmetry, registered & unregistered `ftSkolem` relaxation, and >64-class chain.
      {
        const a1 = ftSkolem("r0", [ftConst(vRat(rat(BigInt(n))))]);
        const a2 = ftConst(vStr(`${n}_${"x".repeat(40)}`));
        const sib = ftSkolem("r1", [ftConst(vRat(rat(BigInt(n + 1))))]);
        const c = new CongruenceEngine();
        c.assertEq(a1, a2);
        c.register(sib);
        const [t1, t2] = [ftApp("arr:2", [a1, sib]), ftApp("arr:2", [a2, sib])];
        const defer: ReturnType<typeof ftSkolem>[] = [];
        const k1 = c.inventSkolem("R2", [t1], 8, true, defer);
        const k2 = c.inventSkolem("R2", [t2], 8, true, defer);
        expect(k1 && k2 && ftermKey(k1) === ftermKey(k2)).toBe(true);
        const o1 = c.clone().inventSkolem("R2", [t1]);
        const o2 = c.clone().inventSkolem("R2", [t2]);
        expect(o1 && o2 && ftermKey(o1) === ftermKey(o2)).toBe(true);

        const cm = new CongruenceEngine();
        const big = ftConst(vStr(`${n}_${"z".repeat(1100)}`));
        cm.assertEq(a1, big);
        const dm: ReturnType<typeof ftSkolem>[] = [];
        const m1 = cm.inventSkolem(
          "R",
          [ftApp("arr:2", [a1, a1])],
          8,
          true,
          dm
        );
        const m2 = cm.inventSkolem(
          "R",
          [ftApp("arr:2", [big, big])],
          8,
          true,
          dm
        );
        expect(m1 && m2 && ftermKey(m1) === ftermKey(m2)).toBe(true);

        const cs = new CongruenceEngine();
        const s2 = ftSkolem("r0", [ftConst(vRat(rat(BigInt(n + 2))))]);
        cs.assertEq(a1, s2);
        const ds: ReturnType<typeof ftSkolem>[] = [];
        const u1 = cs.inventSkolem("R", [ftSkolem("r1", [a1])], 8, true, ds);
        const u2 = cs.inventSkolem("R", [ftSkolem("r1", [s2])], 8, true, ds);
        expect(u1 && u2 && ftermKey(u1) === ftermKey(u2)).toBe(true);

        // Registered `ftSkolem` relaxes depth from 2 -> 1 in Jacobi loop:
        const cr = new CongruenceEngine();
        const cVal = ftConst(vRat(rat(BigInt(n))));
        const rs1 = ftSkolem("r1", [a1]);
        const rs2 = ftSkolem("r1", [cVal]);
        cr.register(rs1);
        cr.assertEq(a1, cVal);
        const dr: ReturnType<typeof ftSkolem>[] = [];
        const rk1 = cr.inventSkolem("R", [rs1], 2, true, dr);
        const rk2 = cr.inventSkolem("R", [rs2], 2, true, dr);
        expect(rk1 && rk2 && ftermKey(rk1) === ftermKey(rk2)).toBe(true);

        // Risk 1: >64-class deep chain (70 levels) fully relaxes depth to 0:
        const cDeep = new CongruenceEngine();
        const nodes: ReturnType<typeof ftSkolem>[] = [];
        for (let i = 0; i < 70; i++) {
          nodes.push(ftSkolem(`ch_${i}`, [ftConst(vRat(rat(BigInt(n + i))))]));
        }
        cDeep.assertEq(nodes[0] as ReturnType<typeof ftSkolem>, cVal);
        for (let i = 1; i < 70; i++) {
          cDeep.assertEq(
            nodes[i] as ReturnType<typeof ftSkolem>,
            ftApp("w", [nodes[i - 1] as ReturnType<typeof ftSkolem>])
          );
        }
        const deepSk = cDeep.inventSkolem(
          "R_deep",
          [nodes[69] as ReturnType<typeof ftSkolem>],
          1,
          true
        );
        expect(deepSk).toBeDefined();
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-41 regressions: dead/undecided tainted rigid conflicts preserve inventSkolem reuse & BEL_T proofs; node-bounded Jacobi canonicalization matches unregistered large-literal depth; non-? bind targets defer & shadow lexical let",
    [intRange(1, 50)],
    ([n]) => {
      // Blocker 1A: Full S-expr dead `(not (b))` rigid conflict + existential Skolem MUST converge & prove `b`.
      {
        const k = createKernel();
        const res = k.eval([
          "begin",
          ["fact", "b"],
          ["fact", "seed", n],
          ["fact", "seed", ["quote", "a"]],
          ["rule", "r_sk", ["exists", ["?s"], ["p", "?s"]], ["seed", "?x"]],
          [
            "rule",
            "dead_conflict",
            ["=", "?x", n],
            ["seed", "?x"],
            ["not", ["b"]],
          ],
          ["rule", "dead_eq_sk", ["=", "?s", n], ["p", "?s"], ["not", ["b"]]],
          [
            "prove",
            {
              args: ["quote", []],
              kind: ["quote", "wfs"],
              rel: ["quote", "b"],
            },
          ],
        ]);
        expect(res.tag).toBe("ok");
        if (res.tag === "ok" && res.value.tag === "obj") {
          expect(res.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("b", [], snap)).toEqual(BEL_T);
        expect(
          k.state.db.truthOf("seed", [vRat(rat(BigInt(n)))], snap)
        ).toEqual(BEL_T);
      }

      // Blocker 1B: Disjoint dead conflict `"x"="y"` & undecided `u :- not u` conflict with 2 existentials stay fast & BEL_T.
      {
        const vn = vRat(rat(BigInt(n)));
        const db1 = new DatalogEngine();
        db1.assertFact("b", []);
        db1.assertFact("seed", [vn]);
        db1.addRule({
          body: [
            {
              goal: { args: [{ name: "?x", tag: "var" }], rel: "seed" },
              tag: "pos",
            },
          ],
          existsVars: ["?s"],
          head: { args: [{ name: "?s", tag: "var" }], rel: "p" },
          id: "r_sk",
        });
        db1.addRule({
          body: [{ goal: { args: [], rel: "b" }, tag: "neg" }],
          egdEq: [
            { tag: "val", value: vStr("x") },
            { tag: "val", value: vStr("y") },
          ],
          id: "dead_unrelated_conflict",
        });
        db1.addRule({
          body: [
            {
              goal: { args: [{ name: "?s", tag: "var" }], rel: "p" },
              tag: "pos",
            },
            { goal: { args: [], rel: "b" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?s", tag: "var" },
            { tag: "val", value: vn },
          ],
          id: "dead_eq_sk",
        });
        const s1 = db1.evaluateWFS();
        expect(s1.converged).toBe(true);
        expect(db1.truthOf("b", [], s1)).toEqual(BEL_T);
        expect(db1.truthOf("seed", [vn], s1)).toEqual(BEL_T);

        const db2 = new DatalogEngine();
        db2.assertFact("ok", []);
        db2.assertFact("seed", [vn]);
        db2.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          head: { args: [], rel: "u" },
          id: "u",
        });
        for (const [id, rel] of [
          ["r_sk1", "p"],
          ["r_sk2", "q"],
        ] as const) {
          db2.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "seed" },
                tag: "pos",
              },
            ],
            existsVars: ["?s"],
            head: { args: [{ name: "?s", tag: "var" }], rel },
            id,
          });
          db2.addRule({
            body: [
              { goal: { args: [{ name: "?s", tag: "var" }], rel }, tag: "pos" },
              { goal: { args: [], rel: "u" }, tag: "neg" },
            ],
            egdEq: [
              { name: "?s", tag: "var" },
              { tag: "val", value: vn },
            ],
            id: `undec_eq_${rel}`,
          });
        }
        db2.addRule({
          body: [{ goal: { args: [], rel: "u" }, tag: "neg" }],
          egdEq: [
            { tag: "val", value: vStr("x") },
            { tag: "val", value: vStr("y") },
          ],
          id: "undec_conflict",
        });
        const s2 = db2.evaluateWFS();
        expect(s2.converged).toBe(true);
        expect(s2.groundedByKey.size).toBeLessThan(64);
        expect(db2.truthOf("ok", [], s2)).toEqual(BEL_T);
        const c2 = db2.emitWfsCert("ok", [], s2);
        expect(c2 !== undefined && checkWfsCert(c2, c2, "ok()")).toBe(true);
      }

      // Risk 1: Registered vs unregistered large-literal compound terms relax symmetrically to depth 0 at maxDepth=1.
      {
        const a1 = ftSkolem("r0", [ftConst(vRat(rat(BigInt(n))))]);
        const big = ftConst(vStr(`${n}_${"z".repeat(1100)}`));
        const t1 = ftApp("arr:2", [a1, a1]);
        const t2 = ftApp("arr:2", [big, big]);
        const cu = new CongruenceEngine();
        cu.assertEq(a1, big);
        const cr1 = cu.clone();
        cr1.register(t1);
        const cr2 = cu.clone();
        cr2.register(t2);
        const ks = [
          cu.clone().inventSkolem("R", [t1], 1),
          cu.clone().inventSkolem("R", [t2], 1),
          cr1.clone().inventSkolem("R", [t1], 1),
          cr1.clone().inventSkolem("R", [t2], 1),
          cr2.clone().inventSkolem("R", [t1], 1),
          cr2.clone().inventSkolem("R", [t2], 1),
        ];
        expect(ks.every((x) => x !== undefined)).toBe(true);
        expect(
          new Set(ks.map((x) => ftermKey(x as ReturnType<typeof ftSkolem>)))
            .size
        ).toBe(1);
      }

      // Round-42 Blockers 1-4: S-expr `bind` enforces canonical `?`-prefixed target variables in
      // BOTH `rule` and `query` (preventing lexical/builtin/special-form/snapshot collisions),
      // while `?`-prefixed `bind` targets defer cleanly across `rule`, `query`, and `saveDatabase`/`loadDatabase`.
      {
        for (const badName of ["tmp", "y", "list", "fn", "let", "quote"]) {
          const kr = createKernel();
          expect(
            kr.eval([
              "rule",
              "rb",
              ["out", "?x"],
              ["a", "?x"],
              ["bind", badName, ["+", "?x", 1]],
            ]).tag
          ).toBe("err");
          const kq = createKernel();
          expect(kq.eval(["fact", "a", n]).tag).toBe("ok");
          expect(
            kq.eval(["query", ["a", "?x"], ["bind", badName, ["+", "?x", 1]]])
              .tag
          ).toBe("err");
        }
        const kq = createKernel();
        const qr = kq.eval([
          "begin",
          ["fact", "a", n, 20],
          [
            "query",
            ["a", "?x", "?y"],
            ["when", [">", "?tmp", 15]],
            ["bind", "?z", ["*", "?tmp", 2]],
            ["bind", "?tmp", ["+", "?x", "?y"]],
          ],
        ]);
        expect(qr.tag).toBe("ok");
        const kSnap = createKernel();
        expect(
          kSnap.eval([
            "let",
            [["k", 10]],
            [
              "begin",
              ["fact", "p", n],
              [
                "rule",
                "r1",
                ["out", "?z"],
                ["p", "?x"],
                ["when", [">", "?tmp", 0]],
                ["bind", "?z", ["+", "?tmp", "k"]],
                ["bind", "?tmp", ["*", "?x", 2]],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const reloaded = loadDatabase(saveDatabase(kSnap.state.db));
        expect(reloaded.tag).toBe("ok");
        if (reloaded.tag === "ok") {
          const rs = reloaded.value.evaluateWFS();
          expect(rs.converged).toBe(true);
          expect(
            reloaded.value.truthOf("out", [vRat(rat(BigInt(n * 2 + 10)))], rs)
          ).toEqual(BEL_T);
        }
      }

      // Round-42 Blocker 5: `inventSkolem` bounded `bestMap` + `smallMap` + `canonSmall` fallback
      // guarantees congruence, registration, and positive Datalog+- monotonicity across small & >CAP compounds.
      {
        const mkArr = (len: number) =>
          ftApp(
            `arr:${len}`,
            Array.from({ length: len }, () => ftConst(vRat(rat(0n))))
          );
        const a1 = ftSkolem("r0", [ftConst(vRat(rat(BigInt(n))))]);
        const checkAll6 = (
          setup: (
            c: CongruenceEngine
          ) => readonly [ReturnType<typeof ftApp>, ReturnType<typeof ftApp>],
          maxD: number,
          expectDefined: boolean
        ) => {
          const cu = new CongruenceEngine();
          const [t1, t2] = setup(cu);
          const cr1 = cu.clone();
          cr1.register(t1);
          const cr2 = cu.clone();
          cr2.register(t2);
          const ks = [
            cu.clone().inventSkolem("R", [t1], maxD),
            cu.clone().inventSkolem("R", [t2], maxD),
            cr1.clone().inventSkolem("R", [t1], maxD),
            cr1.clone().inventSkolem("R", [t2], maxD),
            cr2.clone().inventSkolem("R", [t1], maxD),
            cr2.clone().inventSkolem("R", [t2], maxD),
          ];
          expect(ks.every((x) => (x !== undefined) === expectDefined)).toBe(
            true
          );
          expect(new Set(ks.map((x) => (x ? ftermKey(x) : "UNDEF"))).size).toBe(
            1
          );
        };
        checkAll6(
          (c) => {
            const arr = mkArr(128);
            c.assertEq(a1, arr);
            return [ftApp("arr:1", [a1]), ftApp("arr:1", [arr])] as const;
          },
          1,
          true
        );
        checkAll6(
          (c) => {
            const arr = mkArr(150);
            c.assertEq(a1, arr);
            return [
              ftApp("arr:2", [a1, a1]),
              ftApp("arr:2", [arr, arr]),
            ] as const;
          },
          2,
          true
        );
        checkAll6(
          (c) => {
            const arr = mkArr(300);
            c.assertEq(a1, arr);
            return [ftApp("arr:1", [a1]), ftApp("arr:1", [arr])] as const;
          },
          2,
          true
        );
        checkAll6(
          (c) => {
            const cLong = ftConst(vStr(`${n}_${"z".repeat(40)}`));
            c.assertEq(a1, cLong);
            const tail = Array.from({ length: 199 }, () =>
              ftConst(vRat(rat(0n)))
            );
            return [
              ftApp("arr:200", [a1, ...tail]),
              ftApp("arr:200", [cLong, ...tail]),
            ] as const;
          },
          1,
          true
        );

        // End-to-end purely positive Datalog+- monotonicity (exact decoupled effDepth derives BEL_T identically for len=128 and len=300 with/without tag):
        for (const [len, expected] of [
          [128, BEL_T],
          [300, BEL_T],
        ] as const) {
          const jsArr = Array.from({ length: len }, () => 0);
          const runPos = (addTag: boolean) => {
            const k = createKernel();
            expect(
              k.eval([
                "begin",
                ["fact", "start", n],
                [
                  "rule",
                  "s1",
                  ["exists", ["?y"], ["d1", "?y"]],
                  ["start", "?x"],
                ],
                ["rule", "s2", ["exists", ["?y"], ["d2", "?y"]], ["d1", "?x"]],
                ["rule", "s3", ["exists", ["?y"], ["d3", "?y"]], ["d2", "?x"]],
                ["rule", "s4", ["exists", ["?y"], ["d4", "?y"]], ["d3", "?x"]],
                ["rule", "s5", ["exists", ["?y"], ["d5", "?y"]], ["d4", "?x"]],
                ["rule", "s6", ["exists", ["?y"], ["d6", "?y"]], ["d5", "?x"]],
                ["rule", "s7", ["exists", ["?y"], ["d7", "?y"]], ["d6", "?x"]],
                [
                  "rule",
                  "wrap",
                  ["w", "?a"],
                  ["d7", "?x"],
                  ["bind", "?a", ["list", "?x"]],
                ],
                ["rule", "dly1", ["w1", "?x"], ["d7", "?x"]],
                ["rule", "eq7", ["=", "?x", ["quote", jsArr]], ["w1", "?x"]],
                ["rule", "dly2", ["w2", "?a"], ["w", "?a"]],
                ["rule", "dly3", ["w3", "?a"], ["w2", "?a"]],
                ["rule", "s8", ["exists", ["?y"], ["d8", "?y"]], ["w3", "?a"]],
                ["rule", "s9", ["exists", ["?y"], ["d9", "?y"]], ["d8", "?y"]],
                ["rule", "ok9", ["ok"], ["d9", "?y"]],
                ...(addTag
                  ? ([
                      [
                        "rule",
                        "tr",
                        ["exists", ["?k"], ["tag", "?k", "?a"]],
                        ["start", "?s"],
                        ["w", "?a"],
                      ],
                      ["rule", "teq", ["=", "?k", "?a"], ["tag", "?k", "?a"]],
                    ] as JsonExpr[])
                  : []),
              ]).tag
            ).toBe("ok");
            return k.state.db.truthOf("ok", [], k.state.db.evaluateWFS());
          };
          expect(runPos(false)).toEqual(expected);
          expect(runPos(true)).toEqual(expected);
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-43 regressions: exact decoupled effDepth + KBO inventSkolem preserves positive monotonicity, stratified dead-EGD & undecided-EGD soundness, and 3-tier Pareto invariance; createEgdClassIndex flushes deferred merges; non-string bind targets rejected",
    [intRange(1, 50)],
    ([n]) => {
      const verifyProved = (
        k: ReturnType<typeof createKernel>,
        rel: string,
        args: JsonExpr[] = []
      ) => {
        const pr = k.eval(["prove", ["quote", { args, kind: "wfs", rel }]]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          const cid = pr.value.fields.find(([f]) => f === "certId")?.[1];
          expect(cid?.tag).toBe("str");
          if (cid?.tag === "str") {
            const vr = k.eval(["verify", ["quote", cid.value]]);
            expect(vr.tag).toBe("ok");
            if (vr.tag === "ok" && vr.value.tag === "obj") {
              expect(vr.value.fields.find(([f]) => f === "ok")?.[1]).toEqual({
                tag: "bool",
                value: true,
              });
            }
          }
        }
      };

      // Blocker 1A: [arr100, arr100] (>192 nodes, depth 0) + d8 = arr100 (with/without trigger)
      // must keep positive monotonicity and support a full 7-step existential chain from ok:
      for (const withTrigger of [false, true]) {
        const arr100 = Array.from({ length: 100 }, (_, i) => i + n);
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ...Array.from(
              { length: 8 },
              (_, i) =>
                [
                  "rule",
                  `r_d${i + 1}`,
                  ["exists", ["?y"], [`d${i + 1}`, "?y"]],
                  [i === 0 ? "seed" : `d${i}`, "?x"],
                ] as JsonExpr
            ),
            ["fact", "big", ["quote", arr100]],
            ["fact", "pair_big", ["quote", [arr100, arr100]]],
            ...(withTrigger ? ([["fact", "trigger", 1]] as JsonExpr[]) : []),
            [
              "rule",
              "r_eq",
              ["=", "?x", "?y"],
              ["trigger", 1],
              ["d8", "?x"],
              ["big", "?y"],
            ],
            ["rule", "r_p1", ["p1", "?p"], ["pair_big", "?p"]],
            ...Array.from(
              { length: 10 },
              (_, i) =>
                [
                  "rule",
                  `r_p${i + 2}`,
                  [`p${i + 2}`, "?p"],
                  [`p${i + 1}`, "?p"],
                ] as JsonExpr
            ),
            ["rule", "r_ok", ["exists", ["?z"], ["ok", "?z"]], ["p11", "?p"]],
            ...Array.from(
              { length: 7 },
              (_, i) =>
                [
                  "rule",
                  `r_okc${i + 1}`,
                  ["exists", ["?y"], [`okc${i + 1}`, "?y"]],
                  [i === 0 ? "ok" : `okc${i}`, "?x"],
                ] as JsonExpr
            ),
            ["rule", "r_has7", ["has_ok7"], ["okc7", "?z"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("has_ok7", [], snap)).toEqual(BEL_T);
        verifyProved(k, "has_ok7");
      }

      // Blocker 1B: Stratified dead-EGD DB with 193-elem depth-0 array + d8 must NOT collapse base stop("now") to BEL_U:
      {
        const bigArr = Array.from({ length: 193 }, (_, i) => i + n);
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ...Array.from(
              { length: 8 },
              (_, i) =>
                [
                  "rule",
                  `r_d${i + 1}`,
                  ["exists", ["?y"], [`d${i + 1}`, "?y"]],
                  [i === 0 ? "seed" : `d${i}`, "?x"],
                ] as JsonExpr
            ),
            ["fact", "big", ["quote", bigArr]],
            ["fact", "stop", ["quote", "now"]],
            [
              "rule",
              "r_eq_dead",
              ["=", "?x", "?y"],
              ["d8", "?x"],
              ["big", "?y"],
              ["not", ["stop", ["quote", "now"]]],
            ],
            ["rule", "r_w1", ["w1", "?b"], ["big", "?b"]],
            ...Array.from(
              { length: 10 },
              (_, i) =>
                [
                  "rule",
                  `r_w${i + 2}`,
                  [`w${i + 2}`, "?b"],
                  [`w${i + 1}`, "?b"],
                ] as JsonExpr
            ),
            [
              "rule",
              "r_next",
              ["exists", ["?z"], ["next", "?z"]],
              ["w11", "?b"],
            ],
            ["rule", "r_has", ["has_next"], ["next", "?z"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("stop", [vStr("now")], snap)).toEqual(BEL_T);
        expect(k.state.db.truthOf("has_next", [], snap)).toEqual(BEL_T);
        verifyProved(k, "stop", ["now"]);
        verifyProved(k, "has_next");
      }

      // Undecided EGD delayed Skolem: loKeys <= hiKeys and BEL_T downstream chain + prove/verify:
      {
        const bigArr = Array.from({ length: 193 }, (_, i) => i + n);
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ...Array.from(
              { length: 8 },
              (_, i) =>
                [
                  "rule",
                  `r_d${i + 1}`,
                  ["exists", ["?y"], [`d${i + 1}`, "?y"]],
                  [i === 0 ? "seed" : `d${i}`, "?x"],
                ] as JsonExpr
            ),
            ["fact", "big", ["quote", bigArr]],
            ["rule", "r_u", ["u"], ["not", ["u"]]],
            [
              "rule",
              "r_eq_u",
              ["=", "?x", "?y"],
              ["u"],
              ["d8", "?x"],
              ["big", "?y"],
            ],
            ["rule", "r_w1", ["w1", "?b"], ["big", "?b"]],
            ...Array.from(
              { length: 10 },
              (_, i) =>
                [
                  "rule",
                  `r_w${i + 2}`,
                  [`w${i + 2}`, "?b"],
                  [`w${i + 1}`, "?b"],
                ] as JsonExpr
            ),
            [
              "rule",
              "r_next",
              ["exists", ["?z"], ["next", "?z"]],
              ["w11", "?b"],
            ],
            ...Array.from(
              { length: 7 },
              (_, i) =>
                [
                  "rule",
                  `r_ch${i + 1}`,
                  ["exists", ["?y"], [`ch${i + 1}`, "?y"]],
                  [i === 0 ? "next" : `ch${i}`, "?x"],
                ] as JsonExpr
            ),
            ["rule", "r_seen7", ["seen7"], ["ch7", "?z"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect([...snap.loKeys].every((fk) => snap.hiKeys.has(fk))).toBe(true);
        expect(k.state.db.truthOf("u", [], snap)).toEqual(BEL_U);
        expect(k.state.db.truthOf("seen7", [], snap)).toEqual(BEL_T);
        verifyProved(k, "seen7");
      }

      // Blocker 2: 3-tier Pareto frontier bigA (d0, 101n) = medB (d1, 52n) = smallC (d2, 3n) + k1..k7
      // must be invariant to unrelated other([medB, medB]) registration:
      for (const withUnrelatedMedPair of [false, true]) {
        const bigA = Array.from({ length: 100 }, (_, i) => i + n);
        const arr50 = Array.from({ length: 50 }, (_, i) => i + n);
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "a", ["quote", bigA]],
            ["fact", "s50", ["quote", arr50]],
            ["rule", "r_med", ["exists", ["?m"], ["med", "?m"]], ["s50", "?x"]],
            ["fact", "c0", n],
            ["rule", "r_c1", ["exists", ["?y"], ["c1", "?y"]], ["c0", "?x"]],
            [
              "rule",
              "r_small",
              ["exists", ["?z"], ["small", "?z"]],
              ["c1", "?x"],
            ],
            ["rule", "r_eq1", ["=", "?x", "?y"], ["a", "?x"], ["med", "?y"]],
            [
              "rule",
              "r_eq2",
              ["=", "?x", "?y"],
              ["med", "?x"],
              ["small", "?y"],
            ],
            [
              "rule",
              "r_pair_a",
              ["pair_a", "?p"],
              ["a", "?x"],
              ["bind", "?p", ["list", "?x", "?x"]],
            ],
            ...(withUnrelatedMedPair
              ? ([
                  [
                    "rule",
                    "r_other",
                    ["other", "?p"],
                    ["med", "?m"],
                    ["bind", "?p", ["list", "?m", "?m"]],
                  ],
                ] as JsonExpr[])
              : []),
            [
              "rule",
              "r_k1",
              ["exists", ["?z"], ["k1", "?z"]],
              ["pair_a", "?p"],
            ],
            ...Array.from(
              { length: 6 },
              (_, i) =>
                [
                  "rule",
                  `r_k${i + 2}`,
                  ["exists", ["?z"], [`k${i + 2}`, "?z"]],
                  [`k${i + 1}`, "?x"],
                ] as JsonExpr
            ),
            ["rule", "r_ok", ["ok"], ["k7", "?x"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(k.state.db.truthOf("ok", [], snap)).toEqual(BEL_T);
        verifyProved(k, "ok");
      }

      // Risk 3: createEgdClassIndex.ensure() flushes deferred register(t, false) congruence merges:
      {
        const cong = new CongruenceEngine();
        const va = vRat(rat(BigInt(n)));
        const vb = vRat(rat(BigInt(n + 1)));
        const pa = vArr([va]);
        const pb = vArr([vb]);
        const toTerm = (v: Val): FTerm =>
          v.tag === "arr"
            ? ftApp(`arr:${v.items.length}`, v.items.map(toTerm))
            : ftConst(v);
        cong.assertEq(toTerm(va), toTerm(vb));
        const idx = createEgdClassIndex(cong, [pa, pb], toTerm);
        expect(idx.nonTrivialVals().length).toBe(4);
        expect(idx.get(pa).rep).toBe(idx.get(pb).rep);
      }

      // Risk 4: non-string bind targets (e.g., numeric 123) cleanly return an err Outcome:
      {
        const k = createKernel();
        expect(k.eval(["fact", "p", n]).tag).toBe("ok");
        const badRule = k.eval([
          "rule",
          "r_bad",
          ["q", "?x"],
          ["p", "?x"],
          ["bind", 123, ["+", "?x", 1]],
        ] as unknown as JsonExpr);
        expect(badRule.tag).toBe("err");
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-44 regressions: prefix-scoped loVal/loClass seeds & loDiff-before-hiDiff eliminate singlePrune 2K+3 thrashing, finalHi leaks, 256-seed cap failures, and undecided-EGD spurious hiVal proof breaks",
    [intRange(1, 50)],
    ([n]) => {
      const verifyProved = (
        k: ReturnType<typeof createKernel>,
        rel: string,
        args: JsonExpr[] = []
      ) => {
        const pr = k.eval(["prove", ["quote", { args, kind: "wfs", rel }]]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          const cid = pr.value.fields.find(([f]) => f === "certId")?.[1];
          expect(cid?.tag).toBe("str");
          if (cid?.tag === "str") {
            const vr = k.eval(["verify", ["quote", cid.value]]);
            expect(vr.tag).toBe("ok");
            if (vr.tag === "ok" && vr.value.tag === "obj") {
              expect(vr.value.fields.find(([f]) => f === "ok")?.[1]).toEqual({
                tag: "bool",
                value: true,
              });
            }
          }
        }
      };

      // Blocker 1A: stratified EGD + downstream existential Skolem at N=1 (exact lo===hi, zero finalHi leak),
      // N=30 (truth/query/prove/verify), and N=257 (no 256-seed wall):
      const mkStratBase = (count: number): JsonExpr[] => [
        ...Array.from(
          { length: count },
          (_, i) => ["fact", "trigger", n + i] as JsonExpr
        ),
        ["fact", "flag", 999],
        ["rule", "r_ok", ["ok", "?x"], ["flag", "?x"]],
        [
          "rule",
          "r_block",
          ["block", "?x"],
          ["flag", "?x"],
          ["not", ["ok", "?x"]],
        ],
        [
          "rule",
          "r_sk1",
          ["exists", ["?e"], ["s1", "?x", "?e"]],
          ["trigger", "?x"],
        ],
        [
          "rule",
          "r_egd",
          ["=", "?e", "?x"],
          ["s1", "?x", "?e"],
          ["not", ["block", 999]],
        ],
        [
          "rule",
          "r_hop",
          ["hop", "?e"],
          ["s1", "?x", "?e"],
          ["not", ["bad", "?x"]],
        ],
      ];
      for (const count of [1, 30, 257]) {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ...mkStratBase(count),
            ["rule", "r_sk2", ["exists", ["?y"], ["s2", "?y"]], ["hop", "?e"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.steering).toBeUndefined();
        expect(snap.loKeys.size).toBe(snap.hiKeys.size);
        expect(k.eval(["truth", ["trigger", n]]).tag).toBe("ok");
        if (count <= 30) {
          expect(k.eval(["query", ["trigger", "?x"]]).tag).toBe("ok");
          verifyProved(k, "trigger", [n]);
        }
      }

      // Blocker 1B: 7-step existential chain at N=5 (35 seeds > old 30-seed singlePrune wall):
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ...mkStratBase(5),
            ...Array.from(
              { length: 7 },
              (_, i) =>
                [
                  "rule",
                  `r_c${i + 1}`,
                  ["exists", ["?y"], [`c${i + 1}`, "?y"]],
                  [i === 0 ? "hop" : `c${i}`, "?e"],
                ] as JsonExpr
            ),
            ["rule", "r_done", ["done"], ["c7", "?y"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.loKeys.size).toBe(snap.hiKeys.size);
        expect(k.state.db.truthOf("done", [], snap)).toEqual(BEL_T);
        verifyProved(k, "done");
      }

      // Blocker 1C: bind rule at N=30 stays well within default kernel fuel (no outOfFuel):
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ...mkStratBase(30),
            ["rule", "r_sk2", ["exists", ["?y"], ["s2", "?y"]], ["hop", "?e"]],
            [
              "rule",
              "r_w",
              ["w", "?a"],
              ["s2", "?y"],
              ["bind", "?a", ["list", "?y"]],
            ],
          ]).tag
        ).toBe("ok");
        const tr = k.eval(["truth", ["trigger", n]]);
        expect(tr.tag).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.steering).toBeUndefined();
        expect(snap.loKeys.size).toBe(snap.hiKeys.size);
      }

      // Blocker 1D: 3-stratum delayed EGD (b1..b3) converges with zero leaked finalHi seeds:
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ...Array.from(
              { length: 10 },
              (_, i) => ["fact", "trigger", n + i] as JsonExpr
            ),
            ["fact", "flag", 999],
            ["rule", "r_s0", ["s0", "?x"], ["flag", "?x"]],
            [
              "rule",
              "r_b1",
              ["b1", "?x"],
              ["flag", "?x"],
              ["not", ["s0", "?x"]],
            ],
            [
              "rule",
              "r_b2",
              ["b2", "?x"],
              ["flag", "?x"],
              ["not", ["b1", "?x"]],
            ],
            [
              "rule",
              "r_b3",
              ["b3", "?x"],
              ["flag", "?x"],
              ["not", ["b2", "?x"]],
            ],
            [
              "rule",
              "r_sk1",
              ["exists", ["?e"], ["s1", "?x", "?e"]],
              ["trigger", "?x"],
            ],
            [
              "rule",
              "r_egd",
              ["=", "?e", "?x"],
              ["s1", "?x", "?e"],
              ["not", ["b3", 999]],
            ],
            [
              "rule",
              "r_hop",
              ["hop", "?e"],
              ["s1", "?x", "?e"],
              ["not", ["bad", "?x"]],
            ],
            ["rule", "r_sk2", ["exists", ["?y"], ["s2", "?y"]], ["hop", "?e"]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.loKeys.size).toBe(snap.hiKeys.size);
      }

      // Blocker 1E: Undecided EGD + downstream negation (loDiff-before-hiDiff prevents spurious hiVal pollution
      // that previously broke checkWfsCert/prove on both goal and win) + reversed rule-order invariance:
      {
        const rules: JsonExpr[] = [
          ["rule", "r_s0", ["s0", "?x"], ["flag", "?x"]],
          ["rule", "r_b1", ["b1", "?x"], ["flag", "?x"], ["not", ["s0", "?x"]]],
          [
            "rule",
            "r_sk1",
            ["exists", ["?e"], ["sk1", "?x", "?e"]],
            ["trig", "?x"],
          ],
          ["rule", "r_u", ["u"], ["not", ["u"]]],
          ["rule", "r_egd", ["=", "?e", "?x"], ["sk1", "?x", "?e"], ["u"]],
          [
            "rule",
            "r_hop",
            ["hop", "?e"],
            ["sk1", "?x", "?e"],
            ["not", ["bad", "?x"]],
          ],
          ["rule", "r_c1", ["exists", ["?y"], ["c1", "?y"]], ["hop", "?e"]],
          [
            "rule",
            "r_kill",
            ["kill", "?y"],
            ["c1", "?y"],
            ["not", ["b1", 999]],
          ],
          ["rule", "r_bad2", ["bad2"], ["c1", "?y"], ["not", ["kill", "?y"]]],
          ["rule", "r_win", ["win"], ["not", ["bad2"]]],
          ["rule", "r_goal", ["goal"], ["c1", "?y"]],
        ];
        const facts: JsonExpr[] = [
          ["fact", "flag", 999],
          ["fact", "trig", n],
          ["fact", "trig", n + 1],
        ];
        const k1 = createKernel();
        expect(k1.eval(["begin", ...facts, ...rules]).tag).toBe("ok");
        const w1 = k1.state.db.evaluateWFS();
        expect(w1.converged).toBe(true);
        expect([...w1.loKeys].every((fk) => w1.hiKeys.has(fk))).toBe(true);
        expect(k1.state.db.truthOf("goal", [], w1)).toEqual(BEL_T);
        expect(k1.state.db.truthOf("win", [], w1)).toEqual(BEL_T);
        verifyProved(k1, "goal");
        verifyProved(k1, "win");

        const k2 = createKernel();
        expect(k2.eval(["begin", ...facts, ...[...rules].reverse()]).tag).toBe(
          "ok"
        );
        const w2 = k2.state.db.evaluateWFS();
        expect(w2.converged).toBe(true);
        expect(k2.state.db.truthOf("goal", [], w2)).toEqual(BEL_T);
        expect(k2.state.db.truthOf("win", [], w2)).toEqual(BEL_T);
        verifyProved(k2, "goal");
        verifyProved(k2, "win");
      }

      // Blocker 1F: Dead cyclic EGD + transient lo_0 acyclic normal forms [sk3_i] in loClass
      // must converge cleanly at N=1 & N=30 with zero finalHi leaks and zero outOfFuel thrashing:
      for (const count of [1, 30]) {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ...mkStratBase(count),
            ["rule", "r_sk2", ["exists", ["?y"], ["s2", "?y"]], ["hop", "?e"]],
            [
              "rule",
              "r_sk3",
              ["exists", ["?u"], ["s3", "?y", "?u"]],
              ["s2", "?y"],
            ],
            [
              "rule",
              "r_egd_u",
              ["=", "?u", "?arr"],
              ["s3", "?y", "?u"],
              ["bind", "?arr", ["list", "?y"]],
            ],
            [
              "rule",
              "r_egd_dead_cyc",
              ["=", "?y", "?u"],
              ["s3", "?y", "?u"],
              ["not", ["ok", 999]],
            ],
            ["rule", "r_p", ["p", "?u"], ["s3", "?y", "?u"]],
            [
              "rule",
              "r_arr",
              ["is_arr", "?z"],
              ["p", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.steering).toBeUndefined();
        expect(snap.loKeys.size).toBe(snap.hiKeys.size);
      }
    },
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "Round-45 regressions: in-step loSuppress + hiDiff-before-shrunk + prefix-only skipGround enforce lo_k <= lo_{k+1}, fix Blocker 1/2 2-cycle soundness & stratified crashes, Liar paradoxes, transient conflicting EGDs, and B1/B2 recovery proofs",
    { n: intRange(1, 50) },
    ({ n }) => {
      const q = (v: number) => vRat(rat(BigInt(v)));
      const assertMono = (snap: WfsSnapshot): void => {
        expect(snap.converged).toBe(true);
        expect(snap.inconsistent).toBe(false);
        expect(snap.steering).toBeUndefined();
        for (let i = 0; i < snap.rounds.length; i++) {
          const cur = snap.rounds[i];
          const next = snap.rounds[i + 1];
          if (cur === undefined) {
            continue;
          }
          for (const ak of cur.lo) {
            expect(cur.hi.has(ak)).toBe(true);
            if (next !== undefined) {
              expect(next.lo.has(ak)).toBe(true);
            }
          }
          if (next !== undefined) {
            for (const ak of next.hi) {
              expect(cur.hi.has(ak)).toBe(true);
            }
          }
        }
      };
      const assertProve = (
        k: ReturnType<typeof createKernel>,
        rel: string,
        args: readonly number[],
        want: "proved" | "unproved"
      ): void => {
        const pr = k.eval([
          "prove",
          ["quote", { args: [...args], kind: "wfs", rel }],
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          const st = pr.value.fields.find(([fk]) => fk === "status")?.[1];
          expect(st).toEqual({ tag: "str", value: want });
          if (want === "proved") {
            const cid = pr.value.fields.find(([fk]) => fk === "certId")?.[1];
            expect(cid?.tag).toBe("str");
            if (cid?.tag === "str") {
              const vr = k.eval(["verify", ["quote", cid.value]]);
              expect(vr.tag).toBe("ok");
              if (vr.tag === "ok" && vr.value.tag === "obj") {
                expect(
                  vr.value.fields.find(([fk]) => fk === "ok")?.[1]
                ).toEqual({ tag: "bool", value: true });
              }
            }
          }
        }
      };
      const b1Core = (
        omitNotK: boolean,
        useFits = false,
        kRules: readonly JsonExpr[] = [
          ["rule", "rk", ["k"], ["not", ["base", n]]],
        ]
      ): JsonExpr[] => [
        ["fact", "base", n],
        ...kRules,
        ["rule", "mk_x", ["exists", ["?x"], ["xr", "?x"]], ["base", n]],
        ["rule", "mk_y", ["exists", ["?y"], ["yr", "?y"]], ["base", n]],
        [
          "rule",
          "e_xy",
          ["=", "?x", "?ay"],
          ["xr", "?x"],
          ["yr", "?y"],
          ["bind", "?ay", ["list", "?y"]],
        ],
        [
          "rule",
          "e_y1",
          ["=", "?y", n],
          ["yr", "?y"],
          ...(omitNotK ? [] : [["not", ["k"]]]),
        ],
        [
          "rule",
          "mk_p",
          ["p", "?ax"],
          ["xr", "?x"],
          [
            "bind",
            "?ax",
            ["match", "?x", [["list", "_"], 0], ["_", ["list", "?x"]]],
          ],
        ],
        ...(useFits
          ? ([
              [
                "rule",
                "rc1",
                ["cls", 1],
                ["p", "?z"],
                ["when", ["fits?", "?z", ["quote", ["arr", ["arr", "int"]]]]],
              ],
              [
                "rule",
                "rc2",
                ["cls", 2],
                ["p", "?z"],
                ["when", ["fits?", "?z", ["quote", ["arr", ["arr", "any"]]]]],
                [
                  "when",
                  ["not", ["fits?", "?z", ["quote", ["arr", ["arr", "int"]]]]],
                ],
              ],
            ] as JsonExpr[])
          : ([
              [
                "rule",
                "r_cls",
                ["cls", "?t"],
                ["p", "?z"],
                [
                  "bind",
                  "?t",
                  [
                    "match",
                    "?z",
                    [["list", ["list", n]], 1],
                    [["list", ["list", "_"]], 2],
                    ["_", 0],
                  ],
                ],
              ],
            ] as JsonExpr[])),
      ];
      const b2Core = (
        omitNotK: boolean,
        kRules: readonly JsonExpr[] = [
          ["rule", "rk", ["k"], ["not", ["base", n]]],
        ]
      ): JsonExpr[] => [
        ["fact", "base", n],
        ["fact", "trigger", n + 40],
        ...kRules,
        [
          "rule",
          "r_sk1",
          ["exists", ["?e"], ["s1", "?x", "?e"]],
          ["trigger", "?x"],
        ],
        [
          "rule",
          "r_egd",
          ["=", "?e", "?x"],
          ["s1", "?x", "?e"],
          ...(omitNotK ? [] : [["not", ["k"]]]),
        ],
        [
          "rule",
          "r_hop1",
          ["hop", "?e"],
          ["s1", "?x", "?e"],
          ["not", ["absent", 1]],
        ],
        [
          "rule",
          "r_hop2",
          ["hop", "?x"],
          ["s1", "?x", "?e"],
          ["not", ["absent", 1]],
        ],
        [
          "rule",
          "r_sk2",
          ["exists", ["?y"], ["s2", "?v", "?y"]],
          ["hop", "?v"],
        ],
        [
          "rule",
          "r_diff",
          ["diff"],
          ["s2", "?a", "?y1"],
          ["s2", "?b", "?y2"],
          ["when", ["not", ["=", "?y1", "?y2"]]],
        ],
      ];

      // Blocker 1 (bind+match & when+fits?) + Blocker 2 (inventSkolem reuse):
      // 2-cycle MUST match omitNotK ref (blocker=BEL_U, leak=BEL_U, prove(leak)=unproved),
      // and stratified win MUST converge & prove + verify cleanly!
      for (const useFits of [false, true] as const) {
        for (const omitNotK of [false, true] as const) {
          const k2c = createKernel();
          expect(
            k2c.eval([
              "begin",
              ...b1Core(omitNotK, useFits),
              [
                "rule",
                "r_blk",
                ["blocker"],
                ["not", ["cls", 2]],
                ["not", ["leak"]],
              ],
              ["rule", "r_leak", ["leak"], ["not", ["blocker"]]],
            ]).tag
          ).toBe("ok");
          const s2c = k2c.state.db.evaluateWFS();
          assertMono(s2c);
          expect(k2c.state.db.truthOf("cls", [q(1)], s2c)).toEqual(BEL_T);
          expect(k2c.state.db.truthOf("cls", [q(2)], s2c)).toEqual(BEL_F);
          expect(k2c.state.db.truthOf("blocker", [], s2c)).toEqual(BEL_U);
          expect(k2c.state.db.truthOf("leak", [], s2c)).toEqual(BEL_U);
          assertProve(k2c, "cls", [1], "proved");
          assertProve(k2c, "leak", [], "unproved");

          const kSt = createKernel();
          expect(
            kSt.eval([
              "begin",
              ...b1Core(omitNotK, useFits),
              ["rule", "r_win", ["win"], ["not", ["cls", 2]]],
            ]).tag
          ).toBe("ok");
          const sSt = kSt.state.db.evaluateWFS();
          assertMono(sSt);
          expect(kSt.state.db.truthOf("cls", [q(2)], sSt)).toEqual(BEL_F);
          expect(kSt.state.db.truthOf("win", [], sSt)).toEqual(BEL_T);
          assertProve(kSt, "win", [], "proved");
        }
      }
      for (const omitNotK of [false, true] as const) {
        const k2c = createKernel();
        expect(
          k2c.eval([
            "begin",
            ...b2Core(omitNotK),
            [
              "rule",
              "r_blk",
              ["blocker"],
              ["not", ["diff"]],
              ["not", ["leak"]],
            ],
            ["rule", "r_leak", ["leak"], ["not", ["blocker"]]],
          ]).tag
        ).toBe("ok");
        const s2c = k2c.state.db.evaluateWFS();
        assertMono(s2c);
        expect(k2c.state.db.truthOf("diff", [], s2c)).toEqual(BEL_F);
        expect(k2c.state.db.truthOf("blocker", [], s2c)).toEqual(BEL_U);
        expect(k2c.state.db.truthOf("leak", [], s2c)).toEqual(BEL_U);
        assertProve(k2c, "leak", [], "unproved");

        const kSt = createKernel();
        expect(
          kSt.eval([
            "begin",
            ...b2Core(omitNotK),
            ["rule", "r_win", ["win"], ["not", ["diff"]]],
          ]).tag
        ).toBe("ok");
        const sSt = kSt.state.db.evaluateWFS();
        assertMono(sSt);
        expect(kSt.state.db.truthOf("diff", [], sSt)).toEqual(BEL_F);
        expect(kSt.state.db.truthOf("win", [], sSt)).toEqual(BEL_T);
        assertProve(kSt, "win", [], "proved");
      }

      // Evil #1 (alternative derivation), Evil #3 (3-stratum B1), Attack 3 (2-shrink stratified),
      // Evil #5 / #5b (suppressed + live + transient conflicting EGDs), and Evil #7c (direct EGD):
      {
        const kAlt = createKernel();
        expect(
          kAlt.eval([
            "begin",
            ...b1Core(false),
            ["rule", "rg1", ["good", 1], ["cls", "?t"]],
            ["rule", "r_win", ["win"], ["not", ["cls", 2]]],
            ["rule", "mks1", ["exists", ["?s1"], ["q", "?s1"]], ["base", n]],
            ["rule", "mks2", ["exists", ["?s2"], ["r", "?s2"]], ["base", n]],
            ["rule", "e_sup", ["=", "?s1", n + 20], ["q", "?s1"], ["cls", 2]],
            ["rule", "e_live", ["=", "?s2", n + 40], ["r", "?s2"], ["base", n]],
            ["rule", "e_boom", ["=", 1, 2], ["cls", 2]],
          ]).tag
        ).toBe("ok");
        const sAlt = kAlt.state.db.evaluateWFS();
        assertMono(sAlt);
        expect(kAlt.state.db.truthOf("q", [q(n + 20)], sAlt)).toEqual(BEL_F);
        expect(kAlt.state.db.truthOf("r", [q(n + 40)], sAlt)).toEqual(BEL_T);
        assertProve(kAlt, "good", [1], "proved");
        assertProve(kAlt, "win", [], "proved");
        assertProve(kAlt, "r", [n + 40], "proved");

        const k3 = createKernel();
        expect(
          k3.eval([
            "begin",
            ...b1Core(false, false, [
              ["rule", "rm", ["m"], ["not", ["base", n]]],
              ["rule", "rb1", ["b1"], ["not", ["m"]]],
              ["rule", "rk", ["k"], ["not", ["b1"]]],
            ]),
            [
              "rule",
              "r_blk",
              ["blocker"],
              ["not", ["cls", 2]],
              ["not", ["leak"]],
            ],
            ["rule", "r_leak", ["leak"], ["not", ["blocker"]]],
            ["rule", "r_win", ["win"], ["not", ["cls", 2]]],
          ]).tag
        ).toBe("ok");
        const s3 = k3.state.db.evaluateWFS();
        assertMono(s3);
        expect(k3.state.db.truthOf("blocker", [], s3)).toEqual(BEL_U);
        expect(k3.state.db.truthOf("leak", [], s3)).toEqual(BEL_U);
        assertProve(k3, "win", [], "proved");

        const kA3 = createKernel();
        expect(
          kA3.eval([
            "begin",
            ...b1Core(false, false, [
              ["rule", "rp", ["pp"], ["not", ["base", n]]],
              ["rule", "rm", ["m"], ["not", ["pp"]]],
              ["rule", "rk", ["k"], ["not", ["cls", 2]], ["not", ["m"]]],
            ]),
            ["rule", "r_win", ["win"], ["not", ["cls", 2]]],
          ]).tag
        ).toBe("ok");
        const sA3 = kA3.state.db.evaluateWFS();
        assertMono(sA3);
        expect(kA3.state.db.truthOf("m", [], sA3)).toEqual(BEL_T);
        expect(kA3.state.db.truthOf("k", [], sA3)).toEqual(BEL_F);
        assertProve(kA3, "win", [], "proved");

        const kDir = createKernel();
        expect(
          kDir.eval([
            "begin",
            ["fact", "base", n],
            ["rule", "rk", ["k"], ["not", ["base", n]]],
            ["rule", "mk_x", ["exists", ["?x"], ["xr", "?x"]], ["base", n]],
            ["rule", "mk_y", ["exists", ["?y"], ["yr", "?y"]], ["base", n]],
            [
              "rule",
              "e_xy",
              ["=", "?x", "?ay"],
              ["xr", "?x"],
              ["yr", "?y"],
              ["bind", "?ay", ["list", "?y"]],
            ],
            ["rule", "e_y1", ["=", "?y", n], ["yr", "?y"], ["not", ["k"]]],
            [
              "rule",
              "mk_p",
              ["p", "?ax"],
              ["xr", "?x"],
              [
                "bind",
                "?ax",
                ["match", "?x", [["list", "_"], 0], ["_", ["list", "?x"]]],
              ],
            ],
            ["rule", "mks", ["exists", ["?s"], ["bs", "?s"]], ["base", n]],
            [
              "rule",
              "mkq",
              ["q", "?w"],
              ["bs", "?s"],
              ["bind", "?w", ["list", "?s"]],
            ],
            [
              "rule",
              "egd_dir",
              ["=", "?s", n + 10],
              ["bs", "?s"],
              ["p", "?z"],
              [
                "bind",
                "?t",
                [
                  "match",
                  "?z",
                  [["list", ["list", n]], 1],
                  [["list", ["list", "_"]], 2],
                  ["_", 0],
                ],
              ],
              ["when", ["=", "?t", 2]],
            ],
            [
              "rule",
              "r_blk",
              ["blocker"],
              ["not", ["q", ["quote", [n + 10]]]],
              ["not", ["leak"]],
            ],
            ["rule", "r_leak", ["leak"], ["not", ["blocker"]]],
          ]).tag
        ).toBe("ok");
        const sDir = kDir.state.db.evaluateWFS();
        assertMono(sDir);
        expect(kDir.state.db.truthOf("blocker", [], sDir)).toEqual(BEL_U);
        expect(kDir.state.db.truthOf("leak", [], sDir)).toEqual(BEL_U);
      }

      // Evil #4 / #4b: Oscillating non-monotone Liar paradoxes across depths 0 & 1 for both B1 and B2
      // MUST fail closed cleanly (converged: false, steering err — never converging with INF-suppressed
      // atoms that break L* = T_P(H*)!), keeping k, cls(2)/diff, and delayed leak BEL_U with no bogus proof!
      for (const isB2 of [false, true] as const) {
        for (const delay of [false, true] as const) {
          const tgt: JsonExpr = isB2 ? ["diff"] : ["cls", 2];
          const delayRules: JsonExpr[] = delay
            ? [
                ["rule", "rdm", ["dm"], ["not", ["base", n]]],
                ["rule", "rmid", ["mid"], ["not", ["dm"]]],
                ["rule", "r_leak", ["leak"], ["mid"], ["not", tgt]],
              ]
            : [["rule", "r_leak", ["leak"], ["base", n], ["not", tgt]]];
          const kL = createKernel();
          expect(
            kL.eval([
              "begin",
              ...(isB2
                ? b2Core(false, [["rule", "rk", ["k"], ["not", tgt]]])
                : b1Core(false, false, [["rule", "rk", ["k"], ["not", tgt]]])),
              ...delayRules,
              ["rule", "r_by", ["bystander", n], ["base", n]],
            ]).tag
          ).toBe("ok");
          const sL = kL.state.db.evaluateWFS();
          expect(sL.converged).toBe(false);
          expect(sL.steering?.tag).toBe("err");
          expect(kL.state.db.truthOf("k", [], sL)).toEqual(BEL_U);
          expect(
            isB2
              ? kL.state.db.truthOf("diff", [], sL)
              : kL.state.db.truthOf("cls", [q(2)], sL)
          ).toEqual(BEL_U);
          expect(kL.state.db.truthOf("leak", [], sL)).toEqual(BEL_U);
          expect(
            kL.eval([
              "prove",
              ["quote", { args: [], kind: "wfs", rel: "leak" }],
            ]).tag
          ).toBe("err");
        }
      }

      // Evil #6: Stratified recovery for both B1 and B2 (cls(2)/diff shrinks at iter 1,
      // then recovers as BEL_T once k = BEL_T blocks y/e EGD) MUST prove & verify cleanly!
      for (const isB2 of [false, true] as const) {
        const c2 = n + 100;
        const stage1: JsonExpr[] = [
          ["rule", "rj", ["j"], ["not", ["base", n]]],
          ["rule", "mk_x1", ["exists", ["?x1"], ["xr1", "?x1"]], ["base", n]],
          ["rule", "mk_z", ["exists", ["?z"], ["zr", "?z"]], ["base", n]],
          [
            "rule",
            "e_xz",
            ["=", "?x1", "?az"],
            ["xr1", "?x1"],
            ["zr", "?z"],
            ["bind", "?az", ["list", "?z"]],
          ],
          ["rule", "e_z1", ["=", "?z", c2], ["zr", "?z"], ["not", ["j"]]],
          [
            "rule",
            "mk_p1",
            ["p1", "?ax"],
            ["xr1", "?x1"],
            [
              "bind",
              "?ax",
              ["match", "?x1", [["list", "_"], 0], ["_", ["list", "?x1"]]],
            ],
          ],
          [
            "rule",
            "r_bad",
            ["bad", "?t"],
            ["p1", "?w"],
            [
              "bind",
              "?t",
              [
                "match",
                "?w",
                [["list", ["list", c2]], 1],
                [["list", ["list", "_"]], 2],
                ["_", 0],
              ],
            ],
          ],
          ["rule", "rk", ["k"], ["not", ["bad", 2]]],
        ];
        const kR = createKernel();
        expect(
          kR.eval([
            "begin",
            ...(isB2 ? b2Core(false, stage1) : b1Core(false, false, stage1)),
            ["rule", "r_by", ["bystander", n], ["base", n]],
          ]).tag
        ).toBe("ok");
        const sR = kR.state.db.evaluateWFS();
        assertMono(sR);
        expect(kR.state.db.truthOf("bad", [q(2)], sR)).toEqual(BEL_F);
        expect(kR.state.db.truthOf("k", [], sR)).toEqual(BEL_T);
        expect(
          isB2
            ? kR.state.db.truthOf("diff", [], sR)
            : kR.state.db.truthOf("cls", [q(2)], sR)
        ).toEqual(BEL_T);
        assertProve(kR, "bystander", [n], "proved");
        assertProve(kR, "k", [], "proved");
        assertProve(kR, isB2 ? "diff" : "cls", isB2 ? [] : [2], "proved");
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-46 regressions: finite loSuppress guarantees L*=T_P(H*) by failing closed on oscillating Liars; schema-embedded DB Skolems resolve symmetrically; concrete expandVal enforces node budgets; depth-first KBO preserves skolemDepth<=maxDepth",
    { n: intRange(1, 50) },
    ({ n }) => {
      const q = (v: number) => vRat(rat(BigInt(v)));

      // Blocker 1: Oscillating existential-reuse Liar paradox MUST fail closed (converged: false)
      // rather than silently suppressing tautological `has_p(s0)` / `safe_check(1)` under `converged: true`!
      {
        const k1 = createKernel();
        expect(
          k1.eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "mk0", ["exists", ["?s0"], ["a", "?s0"]], ["seed", n]],
            ["rule", "a1", ["a", n], ["seed", n]],
            ["rule", "step", ["a2", "?x"], ["a", "?x"]],
            [
              "rule",
              "mk1",
              ["exists", ["?s1"], ["p", "?x", "?s1"]],
              ["a2", "?x"],
              ["not", ["never", 1]],
            ],
            ["rule", "has_p", ["has_p", "?x"], ["p", "?x", "?s"]],
            [
              "rule",
              "missing",
              ["missing", 1],
              ["a2", "?x"],
              ["not", ["has_p", "?x"]],
            ],
            ["rule", "safe_check", ["safe_check", 1], ["not", ["missing", 1]]],
            [
              "rule",
              "two_p",
              ["two_p", 1],
              ["p", "?x1", "?s1"],
              ["p", "?x2", "?s2"],
              ["when", ["not", ["=", "?s1", "?s2"]]],
            ],
            ["rule", "block_egd", ["block_egd", 1], ["not", ["two_p", 1]]],
            [
              "rule",
              "e1",
              ["=", "?s0", n],
              ["a", "?s0"],
              ["when", ["=", ["typeof", "?s0"], ["quote", "unknown"]]],
              ["not", ["block_egd", 1]],
            ],
          ]).tag
        ).toBe("ok");
        const s1 = k1.state.db.evaluateWFS();
        expect(s1.converged).toBe(false);
        expect(s1.steering?.tag).toBe("err");
        expect(
          k1.eval([
            "prove",
            ["quote", { args: [1], kind: "wfs", rel: "safe_check" }],
          ]).tag
        ).toBe("err");
      }

      // Blocker 2: DB Skolems embedded inside relation schemas (`not(lit(s1))`, `lit(s1)`, `enum`,
      // compounds, foreign/hole mixes) MUST resolve symmetrically under EGDs in both WFS and prove!
      {
        const mkSkDb = () => {
          const db = new DatalogEngine();
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "seed" },
                tag: "pos",
              },
            ],
            existsVars: ["?s1"],
            head: { args: [{ name: "?s1", tag: "var" }], rel: "sk1" },
            id: "mk1",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "seed" },
                tag: "pos",
              },
            ],
            existsVars: ["?s2"],
            head: { args: [{ name: "?s2", tag: "var" }], rel: "sk2" },
            id: "mk2",
          });
          db.addRule({
            body: [
              {
                goal: { args: [{ name: "?x", tag: "var" }], rel: "seed" },
                tag: "pos",
              },
            ],
            existsVars: ["?s3"],
            head: { args: [{ name: "?s3", tag: "var" }], rel: "sk3" },
            id: "mk3",
          });
          expect(db.assertFact("seed", [q(n)]).tag).toBe("ok");
          const s0 = db.evaluateWFS();
          const getSk = (rel: string) =>
            [...s0.atomsByKey.values()].find((a) => a.rel === rel)
              ?.args[0] as Val;
          return { db, s1: getSk("sk1"), s2: getSk("sk2"), s3: getSk("sk3") };
        };

        // Part 1: not(lit(s1)) + fact(p, n+1) + s1 = n+1 fails closed & never emits cert for p(n+1) or p(s1)
        const b2a = mkSkDb();
        b2a.db.declareRelation("p", [
          { inner: { tag: "lit", value: b2a.s1 }, tag: "not" },
        ]);
        expect(b2a.db.assertFact("p", [q(n + 1)]).tag).toBe("ok");
        b2a.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: q(n + 1) },
          ],
          id: "e1",
        });
        const sa = b2a.db.evaluateWFS();
        expect(sa.converged).toBe(false);
        expect(sa.steering?.tag).toBe("err");
        expect(b2a.db.emitWfsCert("p", [q(n + 1)], sa)).toBeUndefined();
        expect(b2a.db.emitWfsCert("p", [b2a.s1], sa)).toBeUndefined();

        // Part 2: Symmetric s1 = s2 with not(lit(s2)) + p(s1) AND swapped not(lit(s1)) + p(s2)
        for (const swap of [false, true] as const) {
          const b2b = mkSkDb();
          const [schSk, factSk] = swap ? [b2b.s1, b2b.s2] : [b2b.s2, b2b.s1];
          b2b.db.declareRelation("p", [
            { inner: { tag: "lit", value: schSk }, tag: "not" },
          ]);
          expect(b2b.db.assertFact("p", [factSk]).tag).toBe("ok");
          b2b.db.addRule({
            body: [
              {
                goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
                tag: "pos",
              },
              {
                goal: { args: [{ name: "?b", tag: "var" }], rel: "sk2" },
                tag: "pos",
              },
            ],
            egdEq: [
              { name: "?a", tag: "var" },
              { name: "?b", tag: "var" },
            ],
            id: "eq12",
          });
          const sb = b2b.db.evaluateWFS();
          expect(sb.converged).toBe(false);
          expect(sb.steering?.tag).toBe("err");
        }

        // Part 3 (positive control): lit(s1) + fact(p, s1) + s1 = n+1 converges and proves p(n+1)
        const b2c = mkSkDb();
        b2c.db.declareRelation("p", [{ tag: "lit", value: b2c.s1 }]);
        expect(b2c.db.assertFact("p", [b2c.s1]).tag).toBe("ok");
        b2c.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: q(n + 1) },
          ],
          id: "e1",
        });
        const sc = b2c.db.evaluateWFS();
        expect(sc.converged).toBe(true);
        expect(sc.inconsistent).toBe(false);
        expect(b2c.db.truthOf("p", [q(n + 1)], sc)).toEqual(BEL_T);
        const certC = b2c.db.emitWfsCert("p", [q(n + 1)], sc);
        expect(certC).toBeDefined();
        if (certC !== undefined) {
          const worldC: LogicWorld = {
            baseFacts: certC.baseFacts,
            groundRules: certC.groundRules,
            universe: certC.universe,
          };
          expect(
            verifyWfsWorld(
              b2c.db.rules,
              b2c.db.schemas,
              sc.baseKeys,
              b2c.db.valToTerm,
              worldC,
              sc,
              { args: [q(n + 1)], rel: "p" }
            )
          ).toBe(true);
          expect(
            verifyProof(
              { cert: certC, tag: "deriv" },
              {
                tag: "deriv",
                target: atomKey("p", [q(n + 1)]),
                world: worldC,
              }
            ).ok
          ).toBe(true);
        }

        // Part 4 (transitive compound): s1 = [s2], s2 = n+2, s3 = [n+2], not(lit(s1)) + fact(p, s3) fails closed
        const b2d = mkSkDb();
        b2d.db.declareRelation("p", [
          { inner: { tag: "lit", value: b2d.s1 }, tag: "not" },
        ]);
        expect(b2d.db.assertFact("p", [b2d.s3]).tag).toBe("ok");
        b2d.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: vArr([b2d.s2]) },
          ],
          id: "e1",
        });
        b2d.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?b", tag: "var" }], rel: "sk2" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?b", tag: "var" },
            { tag: "val", value: q(n + 2) },
          ],
          id: "e2",
        });
        b2d.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?c", tag: "var" }], rel: "sk3" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?c", tag: "var" },
            { tag: "val", value: vArr([q(n + 2)]) },
          ],
          id: "e3",
        });
        const sd = b2d.db.evaluateWFS();
        expect(sd.converged).toBe(false);
        expect(sd.steering?.tag).toBe("err");

        // Part 5: enum, mixed foreign [s1, u77], hole, and distinct concrete positive control
        const b2e = mkSkDb();
        const u77 = vUnknown(77);
        b2e.db.declareRelation("p", [
          { inner: { tag: "enum", values: [b2e.s1, q(n + 99)] }, tag: "not" },
        ]);
        expect(b2e.db.assertFact("p", [q(n + 1)]).tag).toBe("ok");
        b2e.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: q(n + 1) },
          ],
          id: "e1",
        });
        expect(b2e.db.evaluateWFS().converged).toBe(false);

        const b2f = mkSkDb();
        b2f.db.declareRelation("p", [
          { inner: { tag: "lit", value: vArr([b2f.s1, u77]) }, tag: "not" },
        ]);
        expect(b2f.db.assertFact("p", [vArr([q(n + 1), u77])]).tag).toBe("ok");
        b2f.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: q(n + 1) },
          ],
          id: "e1",
        });
        expect(b2f.db.evaluateWFS().converged).toBe(false);

        const b2g = mkSkDb();
        b2g.db.declareRelation("p", [
          { inner: { tag: "lit", value: b2g.s1 }, tag: "not" },
        ]);
        expect(b2g.db.assertFact("p", [q(n + 3)]).tag).toBe("ok");
        b2g.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: q(n + 1) },
          ],
          id: "e1",
        });
        const sg = b2g.db.evaluateWFS();
        expect(sg.converged).toBe(true);
        expect(b2g.db.truthOf("p", [q(n + 3)], sg)).toEqual(BEL_T);

        const b2h = mkSkDb();
        b2h.db.declareRelation("p", [
          { inner: { tag: "lit", value: b2h.s1 }, tag: "not" },
        ]);
        expect(b2h.db.assertFact("p", [q(n + 1)]).tag).toBe("ok");
        b2h.db.addRule({
          body: [
            {
              goal: { args: [{ name: "?a", tag: "var" }], rel: "sk1" },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { tag: "val", value: vHole("h") },
          ],
          id: "e1",
        });
        expect(b2h.db.evaluateWFS().converged).toBe(false);
      }

      // Blocker 3: 600-element concrete array + 5-rule 4-way EGD DAG MUST fail closed on
      // `MAX_NORM_NODES`/`MAX_TOTAL_NORM_NODES` rather than materializing a 150k-node Val!
      {
        const k3 = createKernel();
        const bigArr = Array.from({ length: 600 }, (_, i) => i + n);
        expect(
          k3.eval([
            "begin",
            ["fact", "base", 1],
            ["rule", "mk0", ["exists", ["?s"], ["s0", "?s"]], ["base", 1]],
            ["rule", "e0", ["=", "?s", ["quote", bigArr]], ["s0", "?s"]],
            ["rule", "mk1", ["exists", ["?s"], ["s1", "?s"]], ["base", 1]],
            [
              "rule",
              "e1",
              ["=", "?s", "?a"],
              ["s1", "?s"],
              ["s0", "?p"],
              ["when", ["not", ["fits?", "?p", ["quote", ["arr", "any"]]]]],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk2", ["exists", ["?s"], ["s2", "?s"]], ["base", 1]],
            [
              "rule",
              "e2",
              ["=", "?s", "?a"],
              ["s2", "?s"],
              ["s1", "?p"],
              ["when", ["not", ["fits?", "?p", ["quote", ["arr", "any"]]]]],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk3", ["exists", ["?s"], ["s3", "?s"]], ["base", 1]],
            [
              "rule",
              "e3",
              ["=", "?s", "?a"],
              ["s3", "?s"],
              ["s2", "?p"],
              ["when", ["not", ["fits?", "?p", ["quote", ["arr", "any"]]]]],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk4", ["exists", ["?s"], ["s4", "?s"]], ["base", 1]],
            [
              "rule",
              "e4",
              ["=", "?s", "?a"],
              ["s4", "?s"],
              ["s3", "?p"],
              ["when", ["not", ["fits?", "?p", ["quote", ["arr", "any"]]]]],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk5", ["exists", ["?s"], ["s5", "?s"]], ["base", 1]],
            [
              "rule",
              "e5",
              ["=", "?s", "?a"],
              ["s5", "?s"],
              ["s4", "?p"],
              ["when", ["not", ["fits?", "?p", ["quote", ["arr", "any"]]]]],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "out_r", ["out", "?s"], ["s5", "?s"]],
          ]).tag
        ).toBe("ok");
        const s3 = k3.state.db.evaluateWFS();
        expect(s3.converged).toBe(false);
        expect(s3.steering?.tag).toBe("err");
        if (s3.steering?.tag === "err") {
          expect(s3.steering.error).toContain(
            "Congruence bridge expansion exceeded limit"
          );
        }
      }

      // Blocker 4: Depth-first KBO guarantees `skolemDepth(inventSkolem(...)) <= maxDepth` directly,
      // in end-to-end Datalog chases equating Skolems to large concrete arrays, and on 20-step exponential DAGs!
      {
        const c = new CongruenceEngine();
        let t: FTerm = ftConst(q(n));
        for (let i = 0; i < 8; i++) {
          t = ftSkolem(`r${i}`, [t]);
        }
        const big = ftApp(
          "arr:15",
          Array.from({ length: 15 }, (_, i) => ftConst(q(i + n)))
        );
        c.assertEq(t, big);
        const res = c.inventSkolem("r8", [t], 8, true);
        expect(res).toBeDefined();
        if (res !== undefined) {
          expect(skolemDepth(res)).toBeLessThanOrEqual(8);
          expect(skolemDepth(res)).toBe(1);
        }

        // End-to-end 3-rule Datalog chase equating each Skolem to a 31-element array
        const k4 = createKernel();
        const arr31 = Array.from({ length: 31 }, (_, i) => i + n);
        expect(
          k4.eval([
            "begin",
            ["fact", "p", n],
            ["rule", "r1", ["exists", ["?y"], ["p", "?y"]], ["p", "?x"]],
            [
              "rule",
              "e_big",
              ["=", "?x", ["quote", arr31]],
              ["p", "?x"],
              [
                "when",
                [
                  "not",
                  ["fits?", "?x", ["quote", ["or", "int", ["arr", "any"]]]],
                ],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const s4 = k4.state.db.evaluateWFS();
        let maxD = 0;
        for (const a of s4.atomsByKey.values()) {
          for (const v of a.args) {
            maxD = Math.max(maxD, skolemDepth(k4.state.db.valToTerm(v)));
          }
        }
        expect(maxD).toBeLessThanOrEqual(8);

        // 10-step & 20-step exponential DAGs: x_i = [x_{i-1}, x_{i-1}] = sk_i stay bounded & fast
        for (const steps of [10, 20] as const) {
          const ce = new CongruenceEngine();
          let cur: FTerm = ftConst(q(n));
          for (let i = 0; i < steps; i++) {
            const pair = ftApp("arr:2", [cur, cur]);
            const sk = ftSkolem(`dag${i}`, [cur]);
            ce.assertEq(sk, pair);
            cur = sk;
          }
          const dagRes = ce.inventSkolem("dag_end", [cur], 8, true);
          if (steps === 10) {
            expect(dagRes).toBeDefined();
          }
          if (dagRes !== undefined) {
            expect(skolemDepth(dagRes)).toBeLessThanOrEqual(8);
          }
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Round-47 regressions: per-compound strict-child cycle oracle + consistent EGD slices eliminate false BEL_T WfsCerts & stratified BEL_C collapses, fail closed on double-chordal cross-negation cycles, reject foreign vUnknown=vHole schema violations, and flush createEgdClassIndex.get on first call",
    [intRange(1, 50)],
    ([n]) => {
      const truthVal = (
        k: ReturnType<typeof createKernel>,
        rel: string,
        args: JsonExpr[] = []
      ) => {
        const r = k.eval(["truth", [rel, ...args]]);
        expect(r.tag).toBe("ok");
        return r.tag === "ok" && r.value.tag === "bel" ? r.value.value : null;
      };
      const proveStatus = (
        k: ReturnType<typeof createKernel>,
        rel: string,
        args: JsonExpr[] = []
      ) => {
        const r = k.eval(["prove", ["quote", { args, kind: "wfs", rel }]]);
        expect(r.tag).toBe("ok");
        const obj = r.tag === "ok" && r.value.tag === "obj" ? r.value : null;
        const st = obj?.fields.find(([f]) => f === "status")?.[1];
        const cid = obj?.fields.find(([f]) => f === "certId")?.[1];
        let verified = false;
        if (cid?.tag === "str") {
          const vr = k.eval(["verify", ["quote", cid.value]]);
          expect(vr.tag).toBe("ok");
          if (vr.tag === "ok" && vr.value.tag === "obj") {
            const okF = vr.value.fields.find(([f]) => f === "ok")?.[1];
            verified = okF?.tag === "bool" && okF.value;
          }
        }
        return { status: st?.tag === "str" ? st.value : null, verified };
      };

      // Repro 1: Ground compound `[n]` in a cyclic Skolem class (`?s = [n] :- not(u1)`, `?s = [?s] :- not(u2)`)
      // MUST NOT be suppressed -> `bad :- not(ok)` is `BEL_U`, never false `BEL_T` WfsCert!
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_u1", ["u1"], ["not", ["u1"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u2"]]],
            ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["seed", 1]],
            [
              "rule",
              "r_eq",
              ["=", "?s", ["quote", [n]]],
              ["a", "?s"],
              ["not", ["u1"]],
            ],
            [
              "rule",
              "r_cyc",
              ["=", "?s", "?w"],
              ["a", "?s"],
              ["not", ["u2"]],
              ["bind", "?w", ["list", "?s"]],
            ],
            ["rule", "r_ok", ["ok"], ["a", ["quote", [n]]]],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k, "a", [["quote", [n]]])).toEqual(BEL_U);
        expect(truthVal(k, "ok")).toEqual(BEL_U);
        expect(truthVal(k, "bad")).toEqual(BEL_U);
        expect(proveStatus(k, "bad").status).toBe("unproved");
      }

      // Repro 2: Purely stratified (`?s = [n]` positive, `?s = [?s] :- not(ok)` dead) MUST converge to `ok = BEL_T` proved+verified, never `BEL_C`!
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["seed", 1]],
            ["rule", "r_eq", ["=", "?s", ["quote", [n]]], ["a", "?s"]],
            ["rule", "r_ok", ["ok"], ["a", ["quote", [n]]]],
            [
              "rule",
              "r_dead_cyc",
              ["=", "?s", "?w"],
              ["a", "?s"],
              ["not", ["ok"]],
              ["bind", "?w", ["list", "?s"]],
            ],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k, "a", [["quote", [n]]])).toEqual(BEL_T);
        expect(truthVal(k, "ok")).toEqual(BEL_T);
        expect(proveStatus(k, "ok")).toEqual({
          status: "proved",
          verified: true,
        });
      }

      // Repro 3: ADT `Box(n)` + `Wrap(?s)` + `match` (zero `when`) MUST stay `BEL_U`, never false `BEL_T`!
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_u1", ["u1"], ["not", ["u1"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u2"]]],
            ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["seed", 1]],
            [
              "rule",
              "r_eq",
              ["=", "?s", "?b"],
              ["a", "?s"],
              ["not", ["u1"]],
              ["bind", "?b", ["adt", "Box", n]],
            ],
            [
              "rule",
              "r_cyc",
              ["=", "?s", "?w"],
              ["a", "?s"],
              ["not", ["u2"]],
              ["bind", "?w", ["adt", "Wrap", "?s"]],
            ],
            [
              "rule",
              "r_ok",
              ["ok", "?x"],
              ["a", "?v"],
              [
                "bind",
                "?x",
                ["match", "?v", [["adt", "Box", "y"], "y"], ["_", 0]],
              ],
              ["=", "?x", n],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["ok", n]]],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k, "ok", [n])).toEqual(BEL_U);
        expect(truthVal(k, "bad")).toEqual(BEL_U);
        expect(proveStatus(k, "bad").status).toBe("unproved");
      }

      // Repro 4: Non-ground acyclic `[?s2]` with `?s2 = n` alongside `?s1 = [?s1]` MUST stay `BEL_U`!
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_u1", ["u1"], ["not", ["u1"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u2"]]],
            [
              "rule",
              "r_sk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["seed", 1],
            ],
            ["rule", "r_a", ["a", "?s1"], ["pair", "?s1", "?s2"]],
            ["rule", "r_s2", ["=", "?s2", n], ["pair", "?s1", "?s2"]],
            [
              "rule",
              "r_eq",
              ["=", "?s1", "?w2"],
              ["pair", "?s1", "?s2"],
              ["not", ["u1"]],
              ["bind", "?w2", ["list", "?s2"]],
            ],
            [
              "rule",
              "r_cyc",
              ["=", "?s1", "?w1"],
              ["pair", "?s1", "?s2"],
              ["not", ["u2"]],
              ["bind", "?w1", ["list", "?s1"]],
            ],
            ["rule", "r_ok", ["ok"], ["a", ["quote", [n]]]],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k, "ok")).toEqual(BEL_U);
        expect(truthVal(k, "bad")).toEqual(BEL_U);
        expect(proveStatus(k, "bad").status).toBe("unproved");
      }

      // Repro 5 & 3-Stratum Repro 5: Positive or stratified `?s1 = [?s2]` + dead `?s2 = [?s1] :- not(ok)` -> `ok = BEL_T` proved+verified!
      for (const stratified of [false, true] as const) {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", 1],
            [
              "rule",
              "r_sk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["seed", 1],
            ],
            ["rule", "r_a", ["a", "?s1"], ["pair", "?s1", "?s2"]],
            [
              "rule",
              "r_e1",
              ["=", "?s1", "?w2"],
              ["pair", "?s1", "?s2"],
              ...(stratified ? ([["not", ["absent"]]] as JsonExpr[]) : []),
              ["bind", "?w2", ["list", "?s2"]],
            ],
            [
              "rule",
              "r_ok",
              ["ok"],
              ["a", "?x"],
              ["when", ["fits?", "?x", ["quote", ["arr", "any"]]]],
            ],
            [
              "rule",
              "r_e2",
              ["=", "?s2", "?w1"],
              ["pair", "?s1", "?s2"],
              ["not", ["ok"]],
              ["bind", "?w1", ["list", "?s1"]],
            ],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k, "ok")).toEqual(BEL_T);
        expect(proveStatus(k, "ok")).toEqual({
          status: "proved",
          verified: true,
        });
      }

      // Repro 5-EVIL (direct + 1-hop delayed + direct-match): cross-negation 2-cycle `u1`/`u2` keeps `bad = BEL_U` & bystander `by(n) = BEL_T` proved+verified!
      for (const mode of ["direct", "delayed", "directMatch"] as const) {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "r_by", ["by", "?x"], ["seed", "?x"]],
            ["rule", "r_u1", ["u1"], ["not", ["u1"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u2"]]],
            [
              "rule",
              "r_sk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["seed", n],
            ],
            ["rule", "r_a", ["a", "?s1"], ["pair", "?s1", "?s2"]],
            ...(mode === "delayed"
              ? ([
                  ["rule", "r_d1", ["d1"], ["seed", n]],
                  ["rule", "r_d2", ["d2"], ["d1"]],
                ] as JsonExpr[])
              : []),
            [
              "rule",
              "r_e1",
              ["=", "?s1", "?w2"],
              ["pair", "?s1", "?s2"],
              ["not", ["u1"]],
              ["bind", "?w2", ["list", "?s2"]],
            ],
            [
              "rule",
              "r_e2",
              ["=", "?s2", "?w1"],
              ["pair", "?s1", "?s2"],
              ["not", ["u2"]],
              ...(mode === "delayed" ? ([["d2"]] as JsonExpr[]) : []),
              ["bind", "?w1", ["list", "?s1"]],
            ],
            mode === "directMatch"
              ? [
                  "rule",
                  "r_ok",
                  ["ok"],
                  ["pair", "?s1", "?s2"],
                  ["bind", "?w", ["list", "?s2"]],
                  ["a", "?w"],
                ]
              : [
                  "rule",
                  "r_ok",
                  ["ok"],
                  ["a", "?x"],
                  ["when", ["fits?", "?x", ["quote", ["arr", "any"]]]],
                ],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k, "ok")).toEqual(BEL_U);
        expect(truthVal(k, "bad")).toEqual(BEL_U);
        expect(proveStatus(k, "bad").status).toBe("unproved");
        expect(proveStatus(k, "by", [n])).toEqual({
          status: "proved",
          verified: true,
        });
      }

      // 3-Way chordless cross-negation cycle (`u1, u2, u3` with depth-2 check) -> `bad = BEL_U`;
      // Double-chordal 3-way (`u1, u2, u3, u4`) -> fails closed (`converged: false`, never false `BEL_T`)!
      {
        const k3 = createKernel();
        expect(
          k3.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_u1", ["u1"], ["not", ["u1"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u2"]]],
            ["rule", "r_u3", ["u3"], ["not", ["u3"]]],
            [
              "rule",
              "r_sk",
              ["exists", ["?s1", "?s2", "?s3"], ["t", "?s1", "?s2", "?s3"]],
              ["seed", 1],
            ],
            ["rule", "r_a", ["a", "?s1"], ["t", "?s1", "?s2", "?s3"]],
            [
              "rule",
              "r_e1",
              ["=", "?s1", "?w2"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u1"]],
              ["bind", "?w2", ["list", "?s2"]],
            ],
            [
              "rule",
              "r_e2",
              ["=", "?s2", "?w3"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u2"]],
              ["bind", "?w3", ["list", "?s3"]],
            ],
            [
              "rule",
              "r_e3",
              ["=", "?s3", "?w1"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u3"]],
              ["bind", "?w1", ["list", "?s1"]],
            ],
            [
              "rule",
              "r_ok",
              ["ok"],
              ["a", "?x"],
              ["when", ["fits?", "?x", ["quote", ["arr", ["arr", "any"]]]]],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ]).tag
        ).toBe("ok");
        expect(truthVal(k3, "ok")).toEqual(BEL_U);
        expect(truthVal(k3, "bad")).toEqual(BEL_U);
        expect(proveStatus(k3, "bad").status).toBe("unproved");

        const k4 = createKernel();
        expect(
          k4.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_u1", ["u1"], ["not", ["u1"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u2"]]],
            ["rule", "r_u3", ["u3"], ["not", ["u3"]]],
            ["rule", "r_u4", ["u4"], ["not", ["u4"]]],
            [
              "rule",
              "r_sk",
              ["exists", ["?s1", "?s2", "?s3"], ["t", "?s1", "?s2", "?s3"]],
              ["seed", 1],
            ],
            ["rule", "r_a", ["a", "?s1"], ["t", "?s1", "?s2", "?s3"]],
            [
              "rule",
              "r_e1",
              ["=", "?s1", "?w2"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u1"]],
              ["bind", "?w2", ["list", "?s2"]],
            ],
            [
              "rule",
              "r_e2",
              ["=", "?s2", "?w3"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u2"]],
              ["bind", "?w3", ["list", "?s3"]],
            ],
            [
              "rule",
              "r_e3",
              ["=", "?s3", "?w1"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u3"]],
              ["bind", "?w1", ["list", "?s1"]],
            ],
            [
              "rule",
              "r_e4",
              ["=", "?s3", "?w2"],
              ["t", "?s1", "?s2", "?s3"],
              ["not", ["u4"]],
              ["bind", "?w2", ["list", "?s2"]],
            ],
            [
              "rule",
              "r_ok",
              ["ok"],
              ["a", "?x"],
              ["when", ["fits?", "?x", ["quote", ["arr", ["arr", "any"]]]]],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ]).tag
        ).toBe("ok");
        const s4 = k4.state.db.evaluateWFS();
        expect(s4.converged).toBe(false);
        expect(s4.steering?.tag).toBe("err");
        expect(k4.state.db.truthOf("bad", [], s4)).toEqual(BEL_U);
        expect(k4.state.db.emitWfsCert("bad", [], s4)).toBeUndefined();
      }

      // Risk 1: Foreign `vUnknown` inside column schema `not(lit(u1))` equated to `vHole` MUST fail strict schema verification symmetrically with DB Skolems!
      {
        const db = new DatalogEngine();
        const u1 = vUnknown(900 + n);
        db.declareRelation("p", [
          { inner: { tag: "lit", value: u1 }, tag: "not" },
        ]);
        db.assertFact("p", [vRat(rat(BigInt(n + 5)))]);
        db.assertFact("seed", [vRat(rat(1n))]);
        db.addRule({
          body: [
            {
              goal: {
                args: [{ tag: "val", value: vRat(rat(1n)) }],
                rel: "seed",
              },
              tag: "pos",
            },
          ],
          egdEq: [
            { tag: "val", value: u1 },
            { tag: "val", value: vHole(`h_${n}`) },
          ],
          id: "r_hole",
        });
        const snap = db.evaluateWFS();
        expect(snap.converged).toBe(false);
        expect(snap.steering?.tag).toBe("err");
      }

      // Risk 2: `createEgdClassIndex.get(v)` MUST flush pending congruence merges BEFORE rep lookup on the very first call!
      {
        const cong = new CongruenceEngine();
        const a = vStr(`a_${n}`);
        const b = vStr(`b_${n}`);
        const toT = (v: Val): FTerm =>
          v.tag === "arr"
            ? ftApp(`arr:${v.items.length}`, v.items.map(toT))
            : ftConst(v);
        cong.assertEq(toT(a), toT(b));
        const idx = createEgdClassIndex(cong, [vArr([b])], toT);
        expect(idx.get(vArr([a])).bucket?.size).toBe(1);
        expect(idx.get(vArr([a])).bucket?.size).toBe(1);
      }

      // Slice cap & multi-negation coverage: 16 decoys on same cyclic Skolem fail closed (A1);
      // 16 disconnected decoy Skolems never pollute cyclic slices (A2);
      // 2-neg edge + 2 chords fails closed (B1); 2-neg edge + 1 chord converges cleanly (B2)
      {
        const mkDecoys = (sameSk: boolean) =>
          Array.from({ length: 16 }, (_, i) => {
            const u = `u${String(i).padStart(2, "0")}`;
            return sameSk
              ? [
                  ["rule", `l_${u}`, [u], ["not", [u]]],
                  [
                    "rule",
                    `d_${u}`,
                    ["=", "?s1", 100 + n + i],
                    ["pair", "?s1", "?s2"],
                    ["not", [u]],
                  ],
                ]
              : [
                  ["rule", `l_${u}`, [u], ["not", [u]]],
                  [
                    "rule",
                    `r_${u}`,
                    ["exists", ["?d"], [`dec_${i}`, "?d"]],
                    ["seed", 1],
                  ],
                  [
                    "rule",
                    `d_${u}`,
                    ["=", "?d", 100 + n + i],
                    [`dec_${i}`, "?d"],
                    ["not", [u]],
                  ],
                ];
          }).flat();
        const mkBase = (extra: readonly unknown[]) =>
          [
            "begin",
            ["fact", "seed", 1],
            [
              "rule",
              "r1",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["seed", 1],
            ],
            ["rule", "r1a", ["a", "?s1"], ["pair", "?s1", "?s2"]],
            ...extra,
            [
              "rule",
              "r_ok",
              ["ok"],
              ["a", "?x"],
              ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ] as unknown as JsonExpr;
        const cyc1617 = [
          ["rule", "l_u16", ["u16"], ["not", ["u16"]]],
          ["rule", "l_u17", ["u17"], ["not", ["u17"]]],
          [
            "rule",
            "e1",
            ["=", "?s1", "?p"],
            ["pair", "?s1", "?s2"],
            ["bind", "?p", ["list", "?s2"]],
            ["not", ["u16"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?s2", "?w"],
            ["pair", "?s1", "?s2"],
            ["bind", "?w", ["list", "?s1"]],
            ["not", ["u17"]],
          ],
        ];
        // A1: 16 decoys on same cyclic Skolem -> fail closed, never emit false WfsCert
        const kA1 = createKernel();
        expect(kA1.eval(mkBase([...mkDecoys(true), ...cyc1617])).tag).toBe(
          "ok"
        );
        const sA1 = kA1.state.db.evaluateWFS();
        expect(sA1.converged).toBe(false);
        expect(sA1.steering?.tag).toBe("err");
        expect(kA1.state.db.emitWfsCert("bad", [], sA1)).toBeUndefined();
        // A2: 16 disconnected decoy Skolems -> exact ok=BEL_U, bad=BEL_U, unproved
        const kA2 = createKernel();
        expect(kA2.eval(mkBase([...mkDecoys(false), ...cyc1617])).tag).toBe(
          "ok"
        );
        const sA2 = kA2.state.db.evaluateWFS();
        expect(sA2.converged).toBe(true);
        expect(kA2.state.db.truthOf("ok", [], sA2)).toEqual(BEL_U);
        expect(kA2.state.db.truthOf("bad", [], sA2)).toEqual(BEL_U);
        expect(kA2.state.db.emitWfsCert("bad", [], sA2)).toBeUndefined();
        // B1/B2: 2-negation edge (not u1, not u2) with 2 chords (fails closed) vs 1 chord (exact)
        for (const twoChords of [true, false]) {
          const kB = createKernel();
          const bRules = [
            ["rule", "l1", ["u1"], ["not", ["u1"]]],
            ["rule", "l2", ["u2"], ["not", ["u2"]]],
            ["rule", "l3", ["u3"], ["not", ["u3"]]],
            ...(twoChords ? [["rule", "l4", ["u4"], ["not", ["u4"]]]] : []),
            [
              "rule",
              "e1",
              ["=", "?s1", "?p"],
              ["pair", "?s1", "?s2"],
              ["bind", "?p", ["list", "?s2"]],
              ["not", ["u1"]],
              ["not", ["u2"]],
            ],
            [
              "rule",
              "e2",
              ["=", "?s2", "?w"],
              ["pair", "?s1", "?s2"],
              ["bind", "?w", ["list", "?s1"]],
              ["not", ["u3"]],
            ],
            ...(twoChords
              ? [
                  [
                    "rule",
                    "e3",
                    ["=", "?s2", "?w"],
                    ["pair", "?s1", "?s2"],
                    ["bind", "?w", ["list", "?s1"]],
                    ["not", ["u4"]],
                  ],
                ]
              : []),
          ];
          expect(kB.eval(mkBase(bRules)).tag).toBe("ok");
          const sB = kB.state.db.evaluateWFS();
          expect(sB.converged).toBe(!twoChords);
          expect(kB.state.db.truthOf("ok", [], sB)).toEqual(BEL_U);
          expect(kB.state.db.truthOf("bad", [], sB)).toEqual(BEL_U);
          expect(kB.state.db.emitWfsCert("bad", [], sB)).toBeUndefined();
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );
});
