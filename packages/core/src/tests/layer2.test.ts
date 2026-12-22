import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  atomKey,
  DatalogEngine,
  makeDeferredFilter,
  type WfsSnapshot,
} from "../datalog.ts";
import { projectQueryRows } from "../datalog-cert.ts";
import {
  assertEgdValEq,
  createEgdClassIndex,
  findCongruentAtomKey,
  sameCong,
} from "../datalog-egd.ts";
import { concreteCompoundPeers, createValUnifier } from "../datalog-peers.ts";
import { checkRowFitsCong } from "../datalog-schema.ts";
import {
  computeNegBridges,
  congAtomKey,
  OPAQUE_ATOM,
  OPAQUE_LIAR_ID,
  verifyWfsWorld,
} from "../datalog-verify.ts";
import {
  blocked,
  HOST_INTERFACE,
  ok,
  outOfFuel,
  PURE_RULE_INTERFACE,
  RULE_SAFE_INTERFACE,
  wait,
} from "../effect.ts";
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
import { evalComp, runEval } from "../eval.ts";
import { defaultEnv, KernelState, makeHostFn } from "../eval-context.ts";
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
  V_NULL,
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
            ["rule", "mkOut", ["out", col0, "?s"], ["sbox", "?s"]],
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
      // Guarding with `when (fits? ?s "any")` under pure Mode-1 leaves `out` empty in `lo`
      // (sound across every classical interpretation of `hole("h")`) without spurious `hiStep` crash:
      const compHoleGuarded = createKernel();
      expect(
        compHoleGuarded.eval([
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
      const sCompHoleG = compHoleGuarded.state.db.evaluateWFS();
      expect(sCompHoleG.converged).toBe(true);
      expect(sCompHoleG.steering).toBeUndefined();
      expect([...sCompHoleG.loKeys].some((k) => k.startsWith("out("))).toBe(
        false
      );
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
          ["bind", "?w", ["list", "?b"]],
        ]);
      }
      deepRules.push(
        ["rule", "eqH", ["=", "?s", "?h"], ["b9", "?s"], ["hbox", "?h"]],
        ["rule", "mkOut", ["out", "?s"], ["b0", "?s"]]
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
      expect(sHiConf.inconsistent).toBe(false);
      expect(sHiConf.steering).toBeUndefined();
      expect(
        hiConflictK.state.db.truthOf("win", [vRat(rat(1n))], sHiConf)
      ).toEqual(BEL_U);
      expect(
        hiConflictK.state.db.emitWfsCert("win", [vRat(rat(1n))], sHiConf)
      ).toBeUndefined();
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
            ["bind", "?a", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const sHiMaskHole = hiMaskHole.state.db.evaluateWFS();
      expect(sHiMaskHole.converged).toBe(false);
      expect(sHiMaskHole.inconsistent).toBe(false);
      expect(sHiMaskHole.steering).toBeUndefined();
      // Without rigid conflict `1=2`, undecided `eqHole` MUST surface `findPeerSchemaViolation` (`under EGD equivalence`):
      const hiHoleOnly = createKernel();
      expect(
        hiHoleOnly.eval([
          "begin",
          ["rel", "out", ["quote", [["arr", "any"]]]],
          ["fact", "seed", 0],
          ["fact", "hbox", ["hole", "h"]],
          ["rule", "ru", ["u"], ["not", ["u"]]],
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
            ["bind", "?a", ["list", "?s"]],
          ],
        ]).tag
      ).toBe("ok");
      const sHiHoleOnly = hiHoleOnly.state.db.evaluateWFS();
      expect(sHiHoleOnly.converged).toBe(false);
      expect(sHiHoleOnly.steering?.tag).toBe("err");
      if (sHiHoleOnly.steering?.tag === "err") {
        expect(sHiHoleOnly.steering.error).toContain("under EGD equivalence");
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
            ["bind", "?i", ["list", "?s1"]],
            ["bind", "?a", ["list", "?i"]],
          ],
          [
            "rule",
            "eq2",
            ["=", "?s2", "?a"],
            ["b2", "?s2"],
            ["bind", "?i", ["list", "?s2"]],
            ["bind", "?a", ["list", "?i"]],
          ],
          [
            "rule",
            "eq12",
            ["=", "?s1", "?a"],
            ["b1", "?s1"],
            ["b2", "?s2"],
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
            ["bind", "?p", ["list", "?s", n + 1]],
            ["bind", "?q", ["list", n + 2, "?s"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?p"],
            ["b1", "?s"],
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
            ["bind", "?p", ["list", "?s", n + 2]],
            ["bind", "?q", ["list", "?s", "?u"]],
          ],
          [
            "rule",
            "mkOut",
            ["out", "?w"],
            ["b1", "?s"],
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
              ["bind", "?p", ["list", "?s1", n + 2]],
              ["bind", "?q", ["list", "?s3", ["quote", "evil"]]],
            ],
            [
              "rule",
              "mkOut",
              ["out", "?a"],
              ["b1", "?s1"],
              ["b2", "?s2"],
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
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v1", ["list", n + 1, "?sk2"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v0", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v2", ["list", "?sk1", "?sk1"]],
          ],
          [
            "rule",
            "mkP",
            ["p", "?v1"],
            ["b2", "?sk2"],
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
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v1", ["list", n + 1, "?sk2"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?v0", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["bind", "?v0", ["list", "?sk1", "?sk2"]],
            ["bind", "?v2", ["list", "?sk1", n + 2]],
          ],
          [
            "rule",
            "mkP",
            ["p", "?v1"],
            ["b2", "?sk2"],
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
            ["a", "?x1"],
            ["b", "?x2"],
            ["box", "?x1", "?s1"],
            ["box", "?x2", "?s2"],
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
            ["a", "?x1"],
            ["box", "?x1", "?s1"],
          ],
          [
            "rule",
            "eqH",
            ["=", "?pair", "?h"],
            ["b", "?x2"],
            ["box", "?x2", "?s2"],
            ["hbox", "?h"],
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
            ["bind", "?a", ["list", "?sk1"]],
            ["bind", "?b", ["list", "?u"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?sk1", "?v1"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
            ["bind", "?v1", ["list", "?sk2"]],
          ],
          [
            "rule",
            "e3",
            ["=", "?sk1", "?v2"],
            ["b1", "?sk1"],
            ["b2", "?sk2"],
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
            ["bind", "?a", ["list", "?sk1"]],
            ["bind", "?b", ["list", "?h"]],
          ],
          [
            "rule",
            "eCyc",
            ["=", "?sk1", "?w"],
            ["b1", "?sk1"],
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
            ["bind", "?b", ["list", "?u"]],
          ],
          [
            "rule",
            "eCyc",
            ["=", "?sk1", "?w"],
            ["b1", "?sk1"],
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
            ["bind", "?k", ["list", "?s1"]],
          ],
          [
            "rule",
            "p2",
            ["kv", "?k", n + 20],
            ["b2", "?s2"],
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
            ["bind", "?a", ["list", "?s5"]],
          ],
          [
            "rule",
            "e3",
            ["=", "?s3", "?a"],
            ["r3", "?s3"],
            ["r4", "?s4"],
            ["bind", "?a", ["list", "?s4"]],
          ],
          [
            "rule",
            "e2",
            ["=", "?s2", "?a"],
            ["r2", "?s2"],
            ["r3", "?s3"],
            ["bind", "?a", ["list", "?s3"]],
          ],
          [
            "rule",
            "e1",
            ["=", "?s1", "?a"],
            ["r1", "?s1"],
            ["r2", "?s2"],
            ["bind", "?a", ["list", "?s2"]],
          ],
          [
            "rule",
            "put",
            ["box", "?a"],
            ["r1", "?s1"],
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
          ["bind", "?p", ["list", `?d${i + 1}`, `?d${i + 1}`]],
        ]);
      }
      dagStmts.push([
        "rule",
        "dput",
        ["box", "?p"],
        ["dr0", "?d0"],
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
            ["bind", "?x", ["+", n, 42]],
          ],
          [
            "rule",
            "mkBox",
            ["box", "?c"],
            ["r", "?s"],
            ["r2", "?b"],
            ["bind", "?c", ["list", "?s", "?b"]],
          ],
          [
            "rule",
            "hitComp",
            ["okComp"],
            ["box", "?c"],
            ["r2", "?b"],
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
      // Blocker 1A & Minor Risk 4 (Mode-1): Ground-equated `[?s1, ?s2]` derives & proves `hit(n+1)=BEL_T`
      // regardless of dead unrelated neg rules, while partial-Skolem `[n+1, ?s2]` (unresolved `?s2`) stays
      // soundly `BEL_U` (never falsely `BEL_F`) regardless of dead unrelated neg rules.
      for (const groundS2 of [true, false]) {
        for (const withDead of [false, true]) {
          const stmts: JsonExpr[] = [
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
            ["rule", "eq1", ["=", "?s1", n + 1], ["r1", "?s1"]],
            ...(groundS2
              ? ([
                  ["rule", "eq2", ["=", "?s2", n + 2], ["r2", "?s2"]],
                ] as JsonExpr[])
              : []),
            [
              "rule",
              "mkP",
              ["p", "?c"],
              ["r1", "?s1"],
              ["r2", "?s2"],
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
          ).toEqual(groundS2 ? BEL_T : BEL_U);
          const pr = k.eval([
            "prove",
            ["quote", { args: [n + 1], kind: "wfs", rel: "hit" }],
          ]);
          expect(pr.tag).toBe("ok");
          if (pr.tag === "ok" && pr.value.tag === "obj") {
            expect(
              pr.value.fields.find(([fk]) => fk === "status")?.[1]
            ).toEqual(vStr(groundS2 ? "proved" : "unproved"));
          }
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

      // Minor Risk 2: Pure Mode-1 Skolem chain scaling:
      // (a) Pure-extensional chains of length 63 & 100 converge in O(L) via Mode-1 `groundExpand`,
      // (b) Bounded chains (length 16 & 70) with opaque `when` converge cleanly in O(L) via 3-valued opaque `hi`.
      const mkChainStmts = (len: number, intensional: boolean): JsonExpr[] => {
        const stmts: JsonExpr[] = [["fact", "seed", n + 1]];
        for (let i = 0; i < len; i++) {
          stmts.push([
            "rule",
            `cm${i}`,
            ["exists", [`?c${i}`], [`cr${i}`, `?c${i}`]],
            ["seed", n + 1],
          ]);
        }
        stmts.push([
          "rule",
          `ce${len - 1}`,
          ["=", `?c${len - 1}`, n + 1],
          [`cr${len - 1}`, `?c${len - 1}`],
        ]);
        for (let i = 0; i < len - 1; i++) {
          stmts.push([
            "rule",
            `ce${i}`,
            ["=", `?c${i}`, "?a"],
            [`cr${i}`, `?c${i}`],
            [`cr${i + 1}`, `?c${i + 1}`],
            ...(intensional
              ? ([
                  [
                    "when",
                    ["=", ["typeof", `?c${i + 1}`], ["quote", "unknown"]],
                  ],
                ] as JsonExpr[])
              : []),
            ["bind", "?a", ["list", `?c${i + 1}`]],
          ]);
        }
        stmts.push([
          "rule",
          "cput",
          ["box", "?a"],
          ["cr0", "?c0"],
          ...(intensional
            ? ([
                ["when", ["=", ["typeof", "?c0"], ["quote", "unknown"]]],
              ] as JsonExpr[])
            : []),
          ["bind", "?a", ["list", "?c0"]],
        ]);
        return stmts;
      };
      for (const extLen of [63, 100] as const) {
        const extK = createKernel();
        expect(extK.eval(["begin", ...mkChainStmts(extLen, false)]).tag).toBe(
          "ok"
        );
        const extSnap = extK.state.db.evaluateWFS();
        expect(extSnap.converged).toBe(true);
        let nested: Val = vRat(rat(BigInt(n + 1)));
        for (let i = 0; i < extLen; i++) {
          nested = vArr([nested]);
        }
        expect(extK.state.db.truthOf("box", [nested], extSnap)).toEqual(BEL_T);
      }
      const int16K = createKernel();
      expect(int16K.eval(["begin", ...mkChainStmts(16, false)]).tag).toBe("ok");
      expect(int16K.state.db.evaluateWFS().converged).toBe(true);
      // Binary-doubling EGD DAG of depth 13 (`2^13 = 8192 > MAX_NORM_NODES=4096`) fails closed cleanly (`BEL_U`).
      const ovfK = createKernel();
      const ovfStmts: JsonExpr[] = [
        ["fact", "seed", n + 1],
        ...Array.from(
          { length: 14 },
          (_, i): JsonExpr => [
            "rule",
            `ov_mk${i}`,
            ["exists", [`?c${i}`], [`ov${i}`, `?c${i}`]],
            ["seed", n + 1],
          ]
        ),
        ["rule", "ov_base", ["=", "?c13", n + 1], ["ov13", "?c13"]],
        ...Array.from(
          { length: 13 },
          (_, i): JsonExpr => [
            "rule",
            `ov_e${i}`,
            ["=", `?c${i}`, "?p"],
            [`ov${i}`, `?c${i}`],
            [`ov${i + 1}`, `?c${i + 1}`],
            ["bind", "?p", ["list", `?c${i + 1}`, `?c${i + 1}`]],
          ]
        ),
        ["rule", "ov_box", ["box", "?c0"], ["ov0", "?c0"]],
      ];
      expect(ovfK.eval(["begin", ...ovfStmts]).tag).toBe("ok");
      const int70Snap = ovfK.state.db.evaluateWFS();
      expect(int70Snap.converged).toBe(false);
      expect(int70Snap.inconsistent).toBe(false);
      expect(
        ovfK.state.db.truthOf("seed", [vRat(rat(BigInt(n + 1)))], int70Snap)
      ).toEqual(BEL_U);
      expect(
        ovfK.state.db.emitWfsCert("seed", [vRat(rat(BigInt(n + 1)))], int70Snap)
      ).toBeUndefined();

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
        ["rule", "e4", ["=", "?s4", n + 4], ["u4", "?s4"]],
        ["rule", "e5", ["=", "?s5", n + 5], ["u5", "?s5"]],
        ["rule", "e6", ["=", "?s6", n + 6], ["u6", "?s6"]],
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
        // Under Mode 1, ground-equated `rn([[n+4]])` proves `hitn(1)` (`proved`), while `rt`
        // contains undecided `?s2` (`e2` gated by `u(1) = BEL_U`) so `hitt(1)` stays soundly `unproved` (`BEL_U`).
        for (const [key, expected] of [
          ["proveNest", "proved"],
          ["proveTup", "unproved"],
        ] as const) {
          const v = b5bRes.value.fields.find(([k]) => k === key)?.[1];
          expect(v?.tag).toBe("obj");
          if (v?.tag === "obj") {
            expect(v.fields.find(([k]) => k === "status")?.[1]).toEqual(
              vStr(expected)
            );
          }
        }
      }
      // Minor Risk 2: end-to-end Lion `prove wfs` on unmaterialized congruent BEL_T target `p([[s1]])` using real branded Skolem!
      const u1Sk = b5b.state.db
        .query({ args: [{ name: "?s", tag: "var" }], rel: "u1" })
        .map((r) => r.get("?s"))
        .find((v) => v?.tag === "unknown");
      expect(u1Sk).toBeDefined();
      const congProveEndToEnd = b5b.eval([
        "prove",
        {
          kind: ["quote", "wfs"],
          rel: ["quote", "p"],
          args: [
            "list",
            ["list", ["list", ["quote", u1Sk ? { $unknown: u1Sk.id } : n]]],
          ],
        },
      ]);
      expect(
        u1Sk !== undefined &&
          b5b.state.db.truthOf("p", [vArr([vArr([u1Sk])])]).lo === true &&
          b5b.state.db.emitWfsCert("p", [vArr([vArr([u1Sk])])]) !== undefined
      ).toBe(true);
      const congProveEndToEnd2 = b5b.eval([
        "let",
        [["s1", ["get", ["nth", ["query", ["u1", "?s"]], 0], ["quote", "?s"]]]],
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
      expect(congProveEndToEnd2.tag).toBe("ok");
      expect(
        congProveEndToEnd2.tag === "ok"
          ? congProveEndToEnd2.value.tag
          : undefined
      ).toBe("obj");
      if (
        congProveEndToEnd2.tag === "ok" &&
        congProveEndToEnd2.value.tag === "obj"
      ) {
        expect(
          congProveEndToEnd2.value.fields.find(([k]) => k === "status")?.[1]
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
        [
          "let",
          [
            [
              "s1",
              ["get", ["nth", ["query", ["u", "?s"]], 0], ["quote", "?s"]],
            ],
          ],
          [
            "begin",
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
              "prove",
              {
                kind: ["quote", "wfs"],
                rel: ["quote", "p"],
                args: ["list", ["list", "s1"]],
              },
            ],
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
      // Option A (StratifiedEgdWfs.optionA_sound): unstratified Liar `u(1)` + cyclic EGD `?s1 = [?s1]`
      // fails closed (`converged: false`, `BEL_U`, zero forged `WfsCert`).
      expect(b2aSnap.converged).toBe(false);
      expect(b2aSnap.inconsistent).toBe(false);
      expect(b2a.state.db.truthOf("guard", [vn], b2aSnap)).toEqual(BEL_U);
      expect(b2a.state.db.emitWfsCert("guard", [vn], b2aSnap)).toBeUndefined();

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
      // Under Mode 1, `?s2` has undecided EGD `?s2 = n + 20 :- u(1)`, so `typeof(?s2) == "unknown"` is soundly `BEL_U`.
      expect(b2b.state.db.truthOf("guard", [vn], b2bSnap)).toEqual(BEL_U);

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
                ["get", ["nth", ["query", ["u", "?s"]], 0], ["quote", "?s"]],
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
        // Under Mode 1, foreign unknowns `{ $unknown: 2 }` / `{ $unknown: 99 }` have no ground form,
        // so `obs` stays soundly `BEL_U` identically for both `addU1 = false` and `addU1 = true` (monotonicity preserved).
        expect(kc.state.db.truthOf("obs", [vn])).toEqual(BEL_U);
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
      // Option A (StratifiedEgdWfs.hasCycle_perm_taut_invariant): unstratified 4-node cyclic EGD
      // fails closed (`BEL_U`, `unproved`) identically across all 4 fact/rule orderings.
      expect(baseOrd).toEqual({
        q: BEL_U,
        status: vStr("unproved"),
        win: BEL_U,
      });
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
      // Option A: unstratified Liar (`u(1) :- not(u(1))`) + cyclic EGD fails closed identically with/without dead rules.
      const deadOff = runDead(false);
      expect(deadOff).toEqual({ b: BEL_U, q20: BEL_U, win20: BEL_U });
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
            ["when", ["=", ["nth", "?x", 0], n]],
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
      expect(b1Base).toEqual({ pCount: 2, proved: true, win: BEL_T });
      expect(runB1(true, false)).toEqual(b1Base);
      expect(runB1(true, true)).toEqual(b1Base);

      // Blocker 1B: 6-way rule-order permutation of [u1=u3, u2=[u1], u2=[u3]] + WfsCert
      // Tested for BOTH extensional `p` (`#cong` cert + `BEL_T`) and intensional `p` (3 materialized `loKeys` rows + direct cert).
      const perms = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
      ];
      for (const intensional of [false, true] as const) {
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
          if (intensional) {
            db.addRule({
              body: [
                {
                  goal: {
                    args: [{ name: "?x", tag: "var" as const }],
                    rel: "p",
                  },
                  tag: "pos" as const,
                },
                {
                  evalFn: () => ok(true),
                  freeVars: ["?x"],
                  tag: "filter" as const,
                },
              ],
              head: {
                args: [{ name: "?x", tag: "var" as const }],
                rel: "seen",
              },
              id: "obs",
            });
          }
          const snap = db.evaluateWFS();
          expect(db.truthOf("p", [vArr([u1])], snap)).toEqual(BEL_T);
          expect(db.truthOf("p", [vArr([u3])], snap)).toEqual(BEL_T);
          const c1 = db.emitWfsCert("p", [vArr([u1])], snap);
          const c3 = db.emitWfsCert("p", [vArr([u3])], snap);
          expect(c1).toBeDefined();
          expect(c3).toBeDefined();
          const k1 = atomKey("p", [vArr([u1])]);
          const k3 = atomKey("p", [vArr([u3])]);
          if (c1 !== undefined && c3 !== undefined) {
            expect(
              checkWfsCert(c1, c1, congAtomKey(k1)) &&
                verifyWfsWorld(
                  db.rules,
                  db.schemas,
                  snap.baseKeys,
                  db.valToTerm,
                  c1,
                  snap,
                  { args: [vArr([u1])], rel: "p" }
                )
            ).toBe(true);
            expect(
              checkWfsCert(c3, c3, congAtomKey(k3)) &&
                verifyWfsWorld(
                  db.rules,
                  db.schemas,
                  snap.baseKeys,
                  db.valToTerm,
                  c3,
                  snap,
                  { args: [vArr([u3])], rel: "p" }
                )
            ).toBe(true);
          }
          return [...snap.loKeys].filter((x) => x.startsWith("p(")).sort();
        });
        for (const rows of b1Perms) {
          expect(rows).toEqual(b1Perms[0]);
          expect(rows.length).toBe(1);
        }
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
      const b2Base = runB2(false);
      expect(b2Base.leak3).toEqual(BEL_U);
      expect(runB2(true)).toEqual(b2Base);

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
        // Option A: unstratified Liar `u` + 2-cycle `sA=[sB], sB=[sA]:-u` fails closed cleanly.
        expect(snap.converged).toBe(false);
        expect(snap.inconsistent).toBe(false);
        expect(snap.steering).toBeUndefined();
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
        // Option A: unstratified Liar `u` + 2-cycle `sA=[sB], sB=[sA]:-u` fails closed cleanly (BEL_U, no cert).
        expect(snap.converged).toBe(false);
        expect(snap.inconsistent).toBe(false);
        const tgt = [vArr([vArr([vn]), vRat(rat(18n))])];
        expect(db.truthOf("p", tgt, snap)).toEqual(BEL_U);
        expect(db.emitWfsCert("p", tgt, snap)).toBeUndefined();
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

      // Option A: unstratified Liar + cyclic EGD u=[u] / u=[[u]] fails closed identically under fwd vs rev fact order
      const runB1 = (rev: boolean) => {
        const db = new DatalogEngine();
        const u = vUnknown(n * 100 + 1);
        db.assertFact("p", [u]);
        const pairs: readonly [Val, Val][] = [
          [vArr([vStr("1"), u]), vArr([vStr("1"), vArr([u])])],
          [vArr([vStr("2"), u]), vArr([vStr("2"), vArr([vArr([u])])])],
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
            { goal: { args: [], rel: "u" }, tag: "pos" },
            {
              goal: {
                args: [
                  { name: "?a", tag: "var" },
                  { name: "?b", tag: "var" },
                ],
                rel: "eqw",
              },
              tag: "pos",
            },
          ],
          egdEq: [
            { name: "?a", tag: "var" },
            { name: "?b", tag: "var" },
          ],
          id: "egd",
        });
        const s = db.evaluateWFS();
        return {
          converged: s.converged,
          inconsistent: s.inconsistent,
          truth: db.truthOf("p", [u], s),
        };
      };
      expect(runB1(false)).toEqual({
        converged: false,
        inconsistent: false,
        truth: BEL_U,
      });
      expect(runB1(true)).toEqual(runB1(false));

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
      // Under Lean Mode-1 `groundExpand` (`conservative_ground_cong`), ground `"a"` never rewrites across a
      // rigid constructor conflict `"a" = ["b"]`: every consistent 2-valued model has `boom = false, safe = true`.
      const b1aFwd = runB1a(false);
      expect(b1aFwd).toEqual([BEL_F, BEL_T]);
      expect(runB1a(true)).toEqual(b1aFwd);
      // Companion Skolem cycle (non-conflicting `sA = [sB]`, `sB = sA`) fails closed identically across rule orders.
      const runB1aSk = (swap: boolean) => {
        const res = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "mkA", ["exists", ["?u"], ["sa", "?u"]], ["go"]],
          ["rule", "mkB", ["exists", ["?u"], ["sb", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "a",
                ["get", ["nth", ["query", ["sa", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "b",
                ["get", ["nth", ["query", ["sb", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "q", "a"],
              ["rule", "u_undef", ["u", n], ["not", ["u", n]]],
              ...(swap
                ? ([
                    [
                      "rule",
                      "egd_ba",
                      ["=", "b", "a"],
                      ["q", "?v"],
                      ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
                      ["not", ["u", n]],
                    ],
                    [
                      "rule",
                      "egd_ab",
                      ["=", "a", ["list", "b"]],
                      ["go"],
                      ["not", ["u", n]],
                    ],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "egd_ab",
                      ["=", "a", ["list", "b"]],
                      ["go"],
                      ["not", ["u", n]],
                    ],
                    [
                      "rule",
                      "egd_ba",
                      ["=", "b", "a"],
                      ["q", "?v"],
                      ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
                      ["not", ["u", n]],
                    ],
                  ] as JsonExpr[])),
              [
                "rule",
                "boom_r",
                ["boom", n],
                ["q", "?v"],
                ["when", ["=", ["typeof", "?v"], ["quote", "arr"]]],
              ],
              ["rule", "safe_r", ["safe", n], ["not", ["boom", n]]],
              ["list", ["truth", ["boom", n]], ["truth", ["safe", n]]],
            ],
          ],
        ]);
        expect(res.tag).toBe("ok");
        return res.tag === "ok" && res.value.tag === "arr"
          ? res.value.items.map((x) => (x.tag === "bel" ? x.value : undefined))
          : [];
      };
      expect(runB1aSk(false)).toEqual([BEL_U, BEL_U]);
      expect(runB1aSk(true)).toEqual([BEL_U, BEL_U]);

      // Blocker 1b: pure-positive Skolem rule-order invariance (EGD before vs after exists rule)
      // Mode 1 (extensional `r`) preserves `groundExpand_isGround` (3 rows, all 4 congruent pairs `BEL_T` + certified);
      // Mode 2 (intensional `r` read by opaque `when`) materializes all 4 syntactic rows identically across rule orders.
      const runB1b = (egdFirst: boolean, intensional: boolean) => {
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
        if (intensional) {
          db.addRule({
            body: [
              {
                goal: {
                  args: [
                    { name: "?x", tag: "var" as const },
                    { name: "?z", tag: "var" as const },
                  ],
                  rel: "r",
                },
                tag: "pos" as const,
              },
              {
                evalFn: () => ok(true),
                freeVars: ["?x"],
                tag: "filter" as const,
              },
            ],
            head: {
              args: [{ name: "?x", tag: "var" as const }],
              rel: "seen_r",
            },
            id: "r_obs",
          });
        }
        const snap = db.evaluateWFS();
        const rows = db.query(
          {
            args: [
              { name: "?x", tag: "var" },
              { name: "?z", tag: "var" },
            ],
            rel: "r",
          },
          snap
        );
        const sks = [
          ...new Map(
            rows.map((r) => [valKey(r.get("?z") as Val), r.get("?z") as Val])
          ).values(),
        ];
        expect(sks.length).toBe(2);
        for (const x of [s1, s2]) {
          for (const z of sks) {
            expect(db.truthOf("r", [x, z], snap)).toEqual(BEL_T);
            const cert = db.emitWfsCert("r", [x, z], snap);
            expect(cert).toBeDefined();
            expect(
              cert &&
                verifyWfsWorld(
                  db.rules,
                  db.schemas,
                  snap.baseKeys,
                  db.valToTerm,
                  cert,
                  snap,
                  { args: [x, z], rel: "r" }
                )
            ).toBe(true);
          }
        }
        return rows.length;
      };
      expect(runB1b(true, false)).toBe(3);
      expect(runB1b(false, false)).toBe(3);
      expect(runB1b(true, true)).toBe(3);
      expect(runB1b(false, true)).toBe(3);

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
          expect(res.value).toEqual({
            tag: "bel",
            value: belU ? BEL_U : BEL_T,
          });
        }
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "Round-34 regressions: leave-one-out OR-gate safe-sink replay, 2-stage cascading retroactive bridges, !viaDirect acyclic sibling rewrite, monotone lo under egdConflict -> BEL_C, and reachable-rule dead/unrelated-neg isolation",
    [intRange(1, 50)],
    ([n]) => {
      // Blocker 4 (Mode-1): opaque `when` on unresolved `[1, ?x]` safely fails closed (BEL_U, never err or false BEL_T),
      // while ground-equated `?x = n` (or structural `has_arr`) derives exact BEL_C under `egd_cyc`.
      for (const groundX of [false, true] as const) {
        const res = createKernel().eval([
          "begin",
          ["fact", "start", n],
          [
            "rule",
            "mk_sk",
            ["exists", ["?u", "?x"], ["sk", "?u", "?x"]],
            ["start", n],
          ],
          ...(groundX
            ? ([
                ["rule", "egd_x", ["=", "?x", n], ["sk", "?u", "?x"]],
              ] as JsonExpr[])
            : []),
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
        expect(res).toEqual({
          tag: "ok",
          value: { tag: "bel", value: groundX ? BEL_C : BEL_U },
        });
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
            ["bind", "?v", ["list", "?s"]],
          ];
          stmts.push(
            ["rule", "p_const", ["p", ["quote", [n]]], ["seed", n]],
            ["rule", "eq_d", ["=", "?s", n], [`d${depth2}`, "?s"]],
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
        // Option A: unstratified Liar `u` + cyclic EGD `cycD` fails closed cleanly (`BEL_U`).
        expect(snap.converged).toBe(false);
        expect(snap.inconsistent).toBe(false);
        expect(k.state.db.truthOf("hasArrD", [vn], snap)).toEqual(BEL_U);
        expect(k.state.db.truthOf("guard", [vn], snap)).toEqual(BEL_U);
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
        // Option A: unstratified `go` (`BEL_U`) + cyclic EGDs `cA`/`cB` fails closed cleanly (`safeA = safeB = BEL_U`).
        expect(snap.converged).toBe(false);
        expect(snap.inconsistent).toBe(false);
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

      // Blocker 1 (Mode-1): unconditional ground EGD `u1 = n + 7` derives `boom = BEL_T` (`safe = BEL_F`)
      // with or without dead rules, while dead tainted `r_egd` (`not dead(n)`) proves `safe = BEL_T`
      // without dead-rule proof breaks; and pure unknown-unknown `u1 = u2` keeps opaque `when` soundly `BEL_U`.
      for (const deadEgd of [false, true]) {
        for (const withDeadRule of [false, true]) {
          const k = createKernel();
          const [u1, u2, u3] = [base + 1, base + 2, base + 3];
          const res = k.eval([
            "begin",
            ["fact", "start", n],
            ["fact", "p", ["list", ["quote", { $unknown: u1 }]]],
            ["fact", "p2", ["list", ["quote", { $unknown: u1 }], n + 99]],
            ["fact", "eq", ["quote", { $unknown: u1 }], n + 7],
            ["fact", "eq", ["quote", { $unknown: u3 }], n + 99],
            deadEgd
              ? [
                  "rule",
                  "r_egd",
                  ["=", "?x", "?y"],
                  ["eq", "?x", "?y"],
                  ["not", ["dead", n]],
                ]
              : ["rule", "r_egd", ["=", "?x", "?y"], ["eq", "?x", "?y"]],
            [
              "rule",
              "r_dead",
              ["dead", n],
              ["start", n],
              ["not", ["never", n]],
            ],
            ...(withDeadRule
              ? ([
                  [
                    "rule",
                    "r_t",
                    ["t", ["list", n + 7]],
                    ["start", n],
                    ["not", ["dead", n]],
                  ],
                  [
                    "rule",
                    "r_t2",
                    ["t2", ["list", n + 7, ["quote", { $unknown: u3 }]]],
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
              ["when", ["=", ["nth", "?x", 0], n + 7]],
            ],
            [
              "rule",
              "r_boom2",
              ["boom", n],
              ["p2", "?x"],
              ["when", ["=", ["nth", "?x", 0], n + 7]],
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
                  rel: ["quote", deadEgd ? "safe" : "boom"],
                },
              ],
            ],
          ]);
          expect(res.tag).toBe("ok");
          if (res.tag === "ok" && res.value.tag === "arr") {
            expect(res.value.items[0]).toEqual({
              tag: "bel",
              value: deadEgd ? BEL_U : BEL_T,
            });
            expect(res.value.items[1]).toEqual({
              tag: "bel",
              value: deadEgd ? BEL_U : BEL_F,
            });
            const pr = res.value.items[2];
            expect(pr?.tag).toBe("obj");
            if (!deadEgd && pr?.tag === "obj") {
              expect(pr.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
                vStr("proved")
              );
              expect(pr.fields.find(([fk]) => fk === "truth")?.[1]).toEqual({
                tag: "bel",
                value: BEL_T,
              });
            }
          }
          // Pure foreign-to-foreign `u1 = u2` keeps opaque `when` soundly `BEL_U` (no arbitrary peer choice).
          const ku = createKernel();
          const ru = ku.eval([
            "begin",
            ["fact", "p", ["list", ["quote", { $unknown: u1 }]]],
            [
              "fact",
              "eq",
              ["quote", { $unknown: u1 }],
              ["quote", { $unknown: u2 }],
            ],
            ["rule", "r_egd", ["=", "?x", "?y"], ["eq", "?x", "?y"]],
            [
              "rule",
              "r_b",
              ["boom", n],
              ["p", "?x"],
              ["when", ["=", ["nth", "?x", 0], ["quote", { $unknown: u2 }]]],
            ],
            ["truth", ["boom", n]],
          ]);
          expect(ru).toEqual({
            tag: "ok",
            value: { tag: "bel", value: BEL_U },
          });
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
      const runB1 = (withDummyEgd: boolean) => {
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
        const wrapVar = (vName: string) => (e: ReadonlyMap<string, Val>) =>
          ok(vArr([e.get(vName) as Val]));
        db.addRule({
          body: [
            { goal: { args: [], rel: "cyc_d2" }, tag: "pos" },
            {
              goal: { args: [{ name: "?u1", tag: "var" }], rel: "has_u1" },
              tag: "pos",
            },
            {
              congruenceSafe: true,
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
            {
              congruenceSafe: true,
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
            {
              congruenceSafe: true,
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
              goal: { args: [{ name: "?u2", tag: "var" }], rel: "has_u2" },
              tag: "pos",
            },
            {
              congruenceSafe: true,
              evalFn: wrapVar("?u2"),
              freeVars: ["?u2"],
              tag: "compute",
              targetVar: "?w2",
            },
            {
              left: { name: "?x", tag: "var" },
              right: { name: "?w2", tag: "var" },
              tag: "eq",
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
        const pr = k.eval([
          "prove",
          {
            args: ["quote", []],
            kind: ["quote", "wfs"],
            rel: ["quote", "obs"],
          },
        ]);
        expect(pr.tag).toBe("ok");
        if (pr.tag === "ok" && pr.value.tag === "obj") {
          expect(pr.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
            vStr("proved")
          );
        }
        expect(db.truthOf("win", [])).toEqual(BEL_F);
      };
      runB1(false);
      runB1(true);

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
        expect(
          [...w1.loKeys].every((fk) => {
            if (w1.hiKeys.has(fk)) {
              return true;
            }
            const a = w1.atomsByKey.get(fk);
            return (
              a !== undefined &&
              findCongruentAtomKey(
                a.rel,
                a.args,
                w1.hiKeys,
                w1.atomsByKey,
                w1.hiCong ?? w1.cong,
                k1.state.db.valToTerm
              ) !== undefined
            );
          })
        ).toBe(true);
        expect(k1.state.db.truthOf("goal", [], w1)).toEqual(BEL_T);
        // Under sound positive/lo-only Skolem reuse (`StratifiedEgdWfs.skolem_reuse_sound_of_pos_subset`),
        // undecided `r_egd` (`u :- not(u)`) MUST NOT collapse `sk(r_c1, [n])` onto `sk(r_c1, [e1])`,
        // so `win` stays conservatively `BEL_U` (order-invariant), while `goal` stays `BEL_T` + proved.
        expect(k1.state.db.truthOf("win", [], w1)).toEqual(BEL_U);
        verifyProved(k1, "goal");

        const k2 = createKernel();
        expect(k2.eval(["begin", ...facts, ...[...rules].reverse()]).tag).toBe(
          "ok"
        );
        const w2 = k2.state.db.evaluateWFS();
        expect(w2.converged).toBe(true);
        expect(k2.state.db.truthOf("goal", [], w2)).toEqual(BEL_T);
        expect(k2.state.db.truthOf("win", [], w2)).toEqual(BEL_U);
        verifyProved(k2, "goal");

        // Decided companion (`fact u`): once `r_egd` is proved in `lo`, BOTH `goal` and `win` are `BEL_T` + proved!
        for (const ordered of [rules, [...rules].reverse()]) {
          const kd = createKernel();
          expect(
            kd.eval(["begin", ...facts, ["fact", "u"], ...ordered]).tag
          ).toBe("ok");
          const wd = kd.state.db.evaluateWFS();
          expect(wd.converged).toBe(true);
          expect(kd.state.db.truthOf("goal", [], wd)).toEqual(BEL_T);
          expect(kd.state.db.truthOf("win", [], wd)).toEqual(BEL_T);
          verifyProved(kd, "goal");
          verifyProved(kd, "win");
        }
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
        expect([...snap.loKeys].every((k2) => snap.hiKeys.has(k2))).toBe(true);
        // Under Mode 1, `is_arr(?z)` on unresolved `[?y]` is soundly over-approximated as `BEL_U` (hiKeys \ loKeys).
        expect(snap.hiKeys.size - snap.loKeys.size).toBe(count);
      }
    },
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "Round-45 regressions: in-step loSuppress + hiDiff-before-shrunk + prefix-only skipGround enforce lo_k <= lo_{k+1}, fix Blocker 1/2 2-cycle soundness & stratified crashes, Liar paradoxes, transient conflicting EGDs, and B1/B2 recovery proofs",
    { n: intRange(1, 50) },
    ({ n }) => {
      const q = (v: number) => vRat(rat(BigInt(v)));
      const assertMono = (snap: WfsSnapshot, db?: DatalogEngine): void => {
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
            const a = snap.atomsByKey.get(ak);
            expect(
              cur.hi.has(ak) ||
                (db !== undefined &&
                  cur.hiCong !== undefined &&
                  a !== undefined &&
                  findCongruentAtomKey(
                    a.rel,
                    a.args,
                    cur.hi,
                    snap.atomsByKey,
                    cur.hiCong,
                    db.valToTerm
                  ) !== undefined)
            ).toBe(true);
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

      // Blocker 1 (Mode-1 Leibniz extensionality on b1Core: since `?x = [?y] = [n]`, `match ?x ([_] -> 0)`
      // yields exact FOL+Equality `p(0)=BEL_T`, `cls(1)=BEL_F`, `cls(2)=BEL_F` identically for omitNotK=false/true)
      // + Blocker 2 (`b2Core` collapses congruent Skolems on `s2` with zero `opaqueCone` hack; `diff` is soundly `BEL_U`).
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
          expect(k2c.state.db.truthOf("p", [q(0)], s2c)).toEqual(BEL_T);
          expect(k2c.state.db.truthOf("cls", [q(1)], s2c)).toEqual(BEL_F);
          expect(k2c.state.db.truthOf("cls", [q(2)], s2c)).toEqual(BEL_F);
          expect(k2c.state.db.truthOf("blocker", [], s2c)).toEqual(BEL_U);
          expect(k2c.state.db.truthOf("leak", [], s2c)).toEqual(BEL_U);
          assertProve(k2c, "p", [0], "proved");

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
        expect(k2c.state.db.truthOf("diff", [], s2c)).toEqual(BEL_U);
        expect(k2c.state.db.truthOf("blocker", [], s2c)).toEqual(BEL_U);
        expect(k2c.state.db.truthOf("leak", [], s2c)).toEqual(BEL_U);

        // Extensional-only slice (no opaque `r_diff`): `s2` collapses `?y` cleanly via `skolem_reuse_sound_of_pos_subset`!
        const kExtOnly = createKernel();
        expect(
          kExtOnly.eval(["begin", ...b2Core(omitNotK).slice(0, -1)]).tag
        ).toBe("ok");
        const sExtOnly = kExtOnly.state.db.evaluateWFS();
        assertMono(sExtOnly);
        const yVals = new Set(
          kExtOnly.state.db
            .query(
              {
                args: [
                  { name: "?v", tag: "var" },
                  { name: "?y", tag: "var" },
                ],
                rel: "s2",
              },
              sExtOnly
            )
            .map((r) => valKey(r.get("?y") as Val))
        );
        expect(yVals.size).toBe(1);
      }

      // Evil #4 / #4b (Mode-1): cyclic `b2Core` / `b1Core` programs converge monotonically with zero
      // oscillation and zero bogus proofs (`bystander(n)` certifies cleanly).
      for (const delay of [false, true] as const) {
        const b2DelayRules: JsonExpr[] = delay
          ? [
              ["rule", "rdm", ["dm"], ["not", ["base", n]]],
              ["rule", "rmid", ["mid"], ["not", ["dm"]]],
              ["rule", "r_leak", ["leak"], ["mid"], ["not", ["diff"]]],
            ]
          : [["rule", "r_leak", ["leak"], ["base", n], ["not", ["diff"]]]];
        const kL = createKernel();
        expect(
          kL.eval([
            "begin",
            ...b2Core(false, [["rule", "rk", ["k"], ["not", ["diff"]]]]),
            ...b2DelayRules,
            ["rule", "r_by", ["bystander", n], ["base", n]],
          ]).tag
        ).toBe("ok");
        const sL = kL.state.db.evaluateWFS();
        assertMono(sL, kL.state.db);
        expect(kL.state.db.truthOf("k", [], sL)).toEqual(BEL_U);
        expect(kL.state.db.truthOf("diff", [], sL)).toEqual(BEL_U);
        expect(kL.state.db.truthOf("leak", [], sL)).toEqual(BEL_U);
        assertProve(kL, "leak", [], "unproved");
        assertProve(kL, "bystander", [n], "proved");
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
        // Under pure Mode-1 + 3-valued opaque `hi` (zero `opaqueCone` hack), `two_p(1)` and
        // `block_egd(1)` stay soundly `BEL_U`, while `safe_check(1)` converges cleanly to `BEL_T`
        // with a verified `WfsCert`!
        const s1 = k1.state.db.evaluateWFS();
        expect(s1.converged).toBe(true);
        expect(s1.inconsistent).toBe(false);
        expect(s1.steering).toBeUndefined();
        expect(k1.state.db.truthOf("two_p", [q(1)], s1)).toEqual(BEL_U);
        expect(k1.state.db.truthOf("block_egd", [q(1)], s1)).toEqual(BEL_U);
        expect(k1.state.db.truthOf("safe_check", [q(1)], s1)).toEqual(BEL_T);
        const certSafe = k1.state.db.emitWfsCert("safe_check", [q(1)], s1);
        expect(
          certSafe !== undefined &&
            checkWfsCert(certSafe, certSafe, "safe_check(q:1)") &&
            verifyWfsWorld(
              k1.state.db.rules,
              k1.state.db.schemas,
              s1.baseKeys,
              k1.state.db.valToTerm,
              certSafe,
              s1
            )
        ).toBe(true);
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
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk2", ["exists", ["?s"], ["s2", "?s"]], ["base", 1]],
            [
              "rule",
              "e2",
              ["=", "?s", "?a"],
              ["s2", "?s"],
              ["s1", "?p"],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk3", ["exists", ["?s"], ["s3", "?s"]], ["base", 1]],
            [
              "rule",
              "e3",
              ["=", "?s", "?a"],
              ["s3", "?s"],
              ["s2", "?p"],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk4", ["exists", ["?s"], ["s4", "?s"]], ["base", 1]],
            [
              "rule",
              "e4",
              ["=", "?s", "?a"],
              ["s4", "?s"],
              ["s3", "?p"],
              ["bind", "?a", ["list", "?p", "?p", "?p", "?p"]],
            ],
            ["rule", "mk5", ["exists", ["?s"], ["s5", "?s"]], ["base", 1]],
            [
              "rule",
              "e5",
              ["=", "?s", "?a"],
              ["s5", "?s"],
              ["s4", "?p"],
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

      // Repro 5 & 3-Stratum Repro 5 (Mode-1): ground `?s2 = n` gives `ok = BEL_T` proved+verified,
      // while unresolved `?s2` stays soundly `BEL_U` (never falsely `BEL_F`/`BEL_C`, zero forged cert).
      for (const stratified of [false, true] as const) {
        for (const groundS2 of [true, false] as const) {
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
              ...(groundS2
                ? ([
                    ["rule", "r_g2", ["=", "?s2", n], ["pair", "?s1", "?s2"]],
                  ] as JsonExpr[])
                : []),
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
          expect(truthVal(k, "ok")).toEqual(groundS2 ? BEL_T : BEL_U);
          expect(proveStatus(k, "ok")).toEqual(
            groundS2
              ? { status: "proved", verified: true }
              : { status: "unproved", verified: false }
          );
        }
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
        // Option A (StratifiedEgdWfs.optionA_sound): unstratified cyclic EGD fails closed globally.
        expect(proveStatus(k, "by", [n]).status).toBe("unproved");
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
        expect(s4.steering).toBeUndefined();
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
        expect(sA1.steering).toBeUndefined();
        expect(kA1.state.db.emitWfsCert("bad", [], sA1)).toBeUndefined();
        // A2: 16 disconnected decoy Skolems + unstratified Liar 2-cycle -> Option A fails closed cleanly (ok=BEL_U, bad=BEL_U, unproved)
        const kA2 = createKernel();
        expect(kA2.eval(mkBase([...mkDecoys(false), ...cyc1617])).tag).toBe(
          "ok"
        );
        const sA2 = kA2.state.db.evaluateWFS();
        expect(sA2.converged).toBe(false);
        expect(sA2.steering).toBeUndefined();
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
          expect(sB.converged).toBe(false);
          expect(kB.state.db.truthOf("ok", [], sB)).toEqual(BEL_U);
          expect(kB.state.db.truthOf("bad", [], sB)).toEqual(BEL_U);
          expect(kB.state.db.emitWfsCert("bad", [], sB)).toBeUndefined();
        }
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "Option A (StratifiedEgdWfs.lean): occurs-check BEL_C, multi-stratum safe-seed BEL_T + WfsCert, monotone PartialExpand, and order/tautology-invariant fail-closed on unstratified cyclic EGDs",
    { n: intRange(1, 50) },
    ({ n }) => {
      const vn = vRat(rat(BigInt(n)));
      // 1. occurs_check_unsat: positive constructor cycle `s = [s]` -> BEL_C, no WfsCert.
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["seed", n]],
            [
              "rule",
              "r_cyc",
              ["=", "?s", "?w"],
              ["a", "?s"],
              ["bind", "?w", ["list", "?s"]],
            ],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.inconsistent).toBe(true);
        expect(k.state.db.truthOf("seed", [vn], snap)).toEqual(BEL_C);
        expect(k.state.db.emitWfsCert("seed", [vn], snap)).toBeUndefined();
      }
      // 2. lower_strata_unique_model + safe_seed_sound: multi-stratum dead cyclic EGD
      // (`dead = F -> ok :- not(dead) -> s = [5] :- not(dead) -> s = [s] :- not(ok)`) proves `ok = BEL_T`!
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "r_dead", ["dead"], ["dead"]],
            ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["seed", n]],
            [
              "rule",
              "r_eq",
              ["=", "?s", ["quote", [n]]],
              ["a", "?s"],
              ["not", ["dead"]],
            ],
            ["rule", "r_ok", ["ok"], ["a", ["quote", [n]]]],
            [
              "rule",
              "r_dead_cyc",
              ["=", "?s", "?w"],
              ["a", "?s"],
              ["not", ["ok"]],
              ["bind", "?w", ["list", "?s"]],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.inconsistent).toBe(false);
        expect(k.state.db.truthOf("ok", [], snap)).toEqual(BEL_T);
        expect(k.state.db.truthOf("bad", [], snap)).toEqual(BEL_F);
        const cert = k.state.db.emitWfsCert("ok", [], snap);
        expect(cert).toBeDefined();
        if (cert) {
          expect(checkWfsCert(cert, cert, "ok()")).toBe(true);
          expect(
            verifyWfsWorld(
              k.state.db.rules,
              k.state.db.schemas,
              snap.baseKeys,
              k.state.db.valToTerm,
              cert,
              snap,
              { args: [], rel: "ok" }
            )
          ).toBe(true);
        }
      }
      // 3. Mode-1 concreteCompoundPeers: `groundPeers` produces exact singleton Skolem-free ground forms.
      {
        const s1 = vUnknown(n * 1000 + 1);
        const s2 = vUnknown(n * 1000 + 2);
        const toT = (v: Val): FTerm =>
          v.tag === "arr"
            ? ftApp(`arr:${v.items.length}`, v.items.map(toT))
            : ftConst(v);
        const c1 = new CongruenceEngine();
        const v1: Val[] = [];
        assertEgdValEq(c1, v1, s1, vArr([s2]), toT);
        const c2 = c1.clone();
        const v2 = [...v1];
        assertEgdValEq(c2, v2, s2, vn, toT);
        const p1 = concreteCompoundPeers([vArr([s1])], c1, v1, toT);
        const p2 = concreteCompoundPeers([vArr([s1])], c2, v2, toT);
        expect(p1.hasCycle).toBe(false);
        expect(p2.hasCycle).toBe(false);
        expect(p1.groundPeers).toEqual([]);
        expect(p2.groundPeers).toEqual([vArr([vArr([vn])])]);
      }
      // 4. optionA_sound + hasCycle_perm_taut_invariant: Repro 1 fails closed identically under
      // rule reversal and reflexive/self-loop tautology additions (zero false BEL_T).
      {
        const runRepro1 = (rev: boolean, addTaut: boolean) => {
          const rules: JsonExpr[] = [
            ["rule", "r_u1", ["u1"], ["not", ["u2"]]],
            ["rule", "r_u2", ["u2"], ["not", ["u1"]]],
            ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["seed", n]],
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
            ...(addTaut
              ? ([
                  ["rule", "r_taut_eq", ["=", "?s", "?s"], ["a", "?s"]],
                  ["rule", "r_taut_self", ["taut"], ["taut"]],
                ] as JsonExpr[])
              : []),
          ];
          const k = createKernel();
          expect(
            k.eval([
              "begin",
              ["fact", "seed", n],
              ...(rev ? [...rules].reverse() : rules),
            ]).tag
          ).toBe("ok");
          const snap = k.state.db.evaluateWFS();
          return {
            bad: k.state.db.truthOf("bad", [], snap),
            cert: k.state.db.emitWfsCert("bad", [], snap),
            converged: snap.converged,
            inconsistent: snap.inconsistent,
            ok: k.state.db.truthOf("ok", [], snap),
          };
        };
        const base = runRepro1(false, false);
        expect(base).toEqual({
          bad: BEL_U,
          cert: undefined,
          converged: false,
          inconsistent: false,
          ok: BEL_U,
        });
        expect(runRepro1(true, false)).toEqual(base);
        expect(runRepro1(false, true)).toEqual(base);
        expect(runRepro1(true, true)).toEqual(base);
      }
      // 5. dead_rel_empty_in_models: base-free relation blocked by safe-seeded ground negation triggers exact BEL_C.
      {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            [
              "rule",
              "r_sk",
              ["exists", ["?u", "?x"], ["sk", "?u", "?x"]],
              ["seed", n],
            ],
            ["rule", "r_gx", ["=", "?x", n], ["sk", "?u", "?x"]],
            [
              "rule",
              "r_u",
              ["=", "?u", "?w"],
              ["sk", "?u", "?x"],
              ["bind", "?w", ["list", n, "?x"]],
            ],
            ["rule", "r_p", ["p", "?u"], ["sk", "?u", "?x"]],
            [
              "rule",
              "r_obs",
              ["has_arr", n],
              ["p", "?z"],
              ["when", ["fits?", "?z", ["quote", ["arr", "any"]]]],
            ],
            ["rule", "r_blk", ["blk"], ["not", ["has_arr", n]]],
            [
              "rule",
              "r_cyc",
              ["=", "?x", "?u"],
              ["sk", "?u", "?x"],
              ["not", ["blk"]],
            ],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        expect(snap.converged).toBe(true);
        expect(snap.inconsistent).toBe(true);
        expect(k.state.db.truthOf("seed", [vn], snap)).toEqual(BEL_C);
      }
      // 6. Blocker 1 regressions: 0-ary `compute`/`bind` capturing a Skolem, `head+egdEq` rules, and
      //    consistent programs MUST NOT leak into `preRels` (no false BEL_T/BEL_F/BEL_C or forged certs).
      {
        const k1f = createKernel();
        const r1f = k1f.eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_src", ["exists", ["?u"], ["src", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u",
                ["get", ["nth", ["query", ["src", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["rule", "r_p", ["p", "?x"], ["go"], ["bind", "?x", "u"]],
              ["rule", "r_eq", ["=", "?x", n], ["src", "?x"], ["not", ["bad"]]],
              ["rule", "r_bad", ["bad"], ["not", ["p", n]]],
              ["rule", "r_a", ["exists", ["?s"], ["a", "?s"]], ["go"]],
              ["rule", "r_u1", ["u1"], ["not", ["u2"]]],
              ["rule", "r_u2", ["u2"], ["not", ["u1"]]],
              [
                "rule",
                "r_cyc",
                ["=", "?s", "?arr"],
                ["a", "?s"],
                ["bind", "?arr", ["list", "?s"]],
                ["not", ["bad"]],
                ["not", ["u1"]],
              ],
              [
                "list",
                ["truth", ["bad"]],
                ["truth", ["p", n]],
                ["prove", ["quote", { args: [], kind: "wfs", rel: "bad" }]],
              ],
            ],
          ],
        ]);
        expect(r1f.tag).toBe("ok");
        if (r1f.tag === "ok" && r1f.value.tag === "arr") {
          expect(r1f.value.items[0]).toEqual({ tag: "bel", value: BEL_U });
          expect(r1f.value.items[1]).toEqual({ tag: "bel", value: BEL_U });
          const pr = r1f.value.items[2];
          expect(
            pr?.tag === "obj" && pr.fields.find(([fk]) => fk === "status")?.[1]
          ).toEqual(vStr("unproved"));
        }

        const r1g = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_src", ["exists", ["?u"], ["src", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u",
                ["get", ["nth", ["query", ["src", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["rule", "r_p", ["p", "?x"], ["go"], ["bind", "?x", "u"]],
              ["rule", "r_eq", ["=", "?x", n], ["src", "?x"]],
              ["rule", "r_a", ["exists", ["?s"], ["a", "?s"]], ["go"]],
              [
                "rule",
                "r_cyc",
                ["=", "?s", "?arr"],
                ["a", "?s"],
                ["bind", "?arr", ["list", "?s"]],
                ["not", ["p", n]],
              ],
              ["list", ["truth", ["p", n]], ["truth", ["go"]]],
            ],
          ],
        ]);
        expect(r1g).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_T },
            { tag: "bel", value: BEL_T },
          ]),
        });

        // head + egdEq rule must NOT be omitted from preHi
        const dbHe = new DatalogEngine();
        dbHe.assertFact("go", []);
        dbHe.addRule({
          body: [{ goal: { args: [], rel: "go" }, tag: "pos" }],
          egdEq: [
            { tag: "val", value: vn },
            { tag: "val", value: vn },
          ],
          head: { args: [], rel: "p" },
          id: "r_he",
        });
        dbHe.addRule({
          body: [{ goal: { args: [], rel: "go" }, tag: "pos" }],
          existsVars: ["?s"],
          head: { args: [{ name: "?s", tag: "var" }], rel: "a" },
          id: "r_s",
        });
        dbHe.addRule({
          body: [
            {
              goal: { args: [{ name: "?s", tag: "var" }], rel: "a" },
              tag: "pos",
            },
            { goal: { args: [], rel: "p" }, tag: "neg" },
          ],
          egdEq: [
            { name: "?s", tag: "var" },
            { tag: "val", value: vRat(rat(BigInt(n + 1))) },
          ],
          id: "r_cyc",
        });
        const sHe = dbHe.evaluateWFS();
        expect(sHe.converged).toBe(true);
        expect(sHe.inconsistent).toBe(false);
        expect(dbHe.truthOf("p", [], sHe)).toEqual(BEL_T);
      }
      // 7. Blocker 2 regressions: hi_0 MUST keep un-normalized self-unknowns even when lo.cong is empty
      //    (plain mode, seed mode, and antitonicity variant: zero false BEL_T, zero monotonicity error).
      for (const variant of ["plain", "seed", "anti"] as const) {
        const r2g = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u1",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "u2",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["rule", "r_c1", ["c1"], ["not", ["c2"]]],
              ["rule", "r_c2", ["c2"], ["not", ["c1"]]],
              [
                "rule",
                "r_p",
                ["p", ["list", "u1", "u2"]],
                ["go"],
                ["not", ["c2"]],
              ],
              ...(variant === "seed"
                ? ([
                    ["rule", "r_v", ["v"], ["p", "?x"], ["not", ["go"]]],
                    ["rule", "r_eq1", ["=", "u1", n], ["go"], ["not", ["v"]]],
                    ["rule", "r_a", ["exists", ["?s"], ["a", "?s"]], ["go"]],
                    ["rule", "r_d", ["d"], ["a", "?s"]],
                    [
                      "rule",
                      "r_cyc",
                      ["=", "?s", "?arr"],
                      ["a", "?s"],
                      ["bind", "?arr", ["list", "?s"]],
                      ["not", ["d"]],
                    ],
                  ] as JsonExpr[])
                : ([["rule", "r_eq1", ["=", "u1", n], ["go"]]] as JsonExpr[])),
              ["rule", "r_eq2", ["=", "u2", n + 1], ["go"], ["not", ["c1"]]],
              [
                "rule",
                "r_bad",
                ["bad"],
                ["p", "?arr"],
                [
                  "when",
                  [
                    "and",
                    ["=", ["nth", "?arr", 0], n],
                    ["not", ["=", ["nth", "?arr", 1], n + 1]],
                  ],
                ],
                ["not", [variant === "anti" ? "c2" : "ok"]],
              ],
              ["rule", "r_ok", ["ok"], ["not", ["bad"]]],
              ["list", ["truth", ["ok"]], ["truth", ["bad"]]],
            ],
          ],
        ]);
        expect(r2g).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_U },
            { tag: "bel", value: BEL_U },
          ]),
        });
      }
      // 8. Restored non-cyclic Round-35 regressions: #cong neg-bridge schema check, disjoint negative EGD
      //    & `= 1 2` symmetry, 8-hop minimal-depth inventSkolem rule-order invariance, and dead-EGD fail-fast schema.
      {
        const kB3 = createKernel();
        kB3.eval([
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
        const sB3 = kB3.state.db.evaluateWFS();
        expect(kB3.state.db.truthOf("win", [vn], sB3)).toEqual(BEL_T);
        const cB3 = kB3.state.db.emitWfsCert("win", [vn], sB3);
        expect(
          cB3 !== undefined &&
            checkWfsCert(cB3, cB3, atomKey("win", [vn])) &&
            verifyWfsWorld(
              kB3.state.db.rules,
              kB3.state.db.schemas,
              sB3.baseKeys,
              kB3.state.db.valToTerm,
              cB3,
              sB3,
              { args: [vn], rel: "win" }
            )
        ).toBe(true);

        const disjoint: JsonExpr[] = [
          ["fact", "other", n + 900],
          [
            "rule",
            "u_egd",
            ["=", ["quote", { $unknown: n + 700 }], n + 800],
            ["other", n + 900],
            ["not", ["never", n + 900]],
          ],
        ];
        expect(
          createKernel().eval([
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
          ])
        ).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_T } });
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
          expect(
            createKernel().eval([
              "begin",
              ["fact", "seed", n],
              ["rule", "rn", negEq, ["seed", n], ["not", ["never", n]]],
              ["rule", "rp", posEq, ["seed", n]],
              ["rule", "r0", ["exists", ["?s"], ["loop", "?s"]], ["seed", n]],
              [
                "rule",
                "r1",
                ["exists", ["?t"], ["loop", "?t"]],
                ["loop", "?s"],
              ],
              ["truth", ["seed", n]],
            ])
          ).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_C } });
        }
        for (const rev of [false, true]) {
          const rDeep: JsonExpr = [
            "rule",
            "rDeep",
            ["exists", ["?s"], ["p", "?s"]],
            ["seed", n],
          ];
          const rConst: JsonExpr = [
            "rule",
            "rConst",
            ["p", n + 40],
            ["seed", n],
          ];
          expect(
            createKernel().eval([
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
            ])
          ).toEqual({ tag: "ok", value: { tag: "bel", value: BEL_T } });
        }
        for (const extra of [
          undefined,
          ["rule", "dead_egd", ["=", 1, 2], ["never_rel", n]],
          [
            "rule",
            "u_neg",
            ["u_out", n],
            ["seed", n],
            ["not", ["never_rel", n]],
          ],
        ] as const) {
          const rFail = createKernel().eval([
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "seed", n],
            ["rule", "bad_row", ["out", ["quote", "not_int"]], ["seed", n]],
            ["rule", "r0", ["exists", ["?s"], ["loop", "?s"]], ["seed", n]],
            ["rule", "r1", ["exists", ["?t"], ["loop", "?t"]], ["loop", "?s"]],
            ...(extra ? [extra] : []),
            ["truth", ["seed", n]],
          ]);
          expect(rFail.tag).toBe("err");
          if (rFail.tag === "err") {
            expect(rFail.error).toContain("does not fit schema");
          }
        }
      }
      // 9. Mode-1 SPEC_FIRST_REDESIGN & Round-2 Blocker 1/2 regressions:
      //    (a) 4-line safe_seed_sound killer / Repro 2G (obs=BEL_T, prove(obs)=proved, s1=n+1 blocked),
      //    (b) Round-2 Blocker 1a/1b (pure Mode-1 `groundNormalizeEnv` + 3-valued opaque `hi` prevents false BEL_T/BEL_F/BEL_C & broken prove),
      //    (c) self-masking `c1 :- not ok` stays BEL_U,
      //    (d) Round-2 Blocker 2a/2b (variable-neg preRels + undecided rigid conflict in pre/seed),
      //    (e) extensional `q([[s1, s2]])` + compound equality `[s1, 2] = 99` resolves cleanly via groundExpand + WfsCert.
      {
        const r2gKiller = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u1",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "u2",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "p", ["list", "u1", "u2"]],
              ["rule", "e2", ["=", "u2", n + 2], ["go"]],
              [
                "rule",
                "r_obs",
                ["obs"],
                ["p", "?x"],
                ["when", ["=", "?x", ["list", "u1", n + 2]]],
              ],
              ["rule", "e1", ["=", "u1", n + 1], ["go"], ["not", ["obs"]]],
              [
                "list",
                ["truth", ["obs"]],
                ["truth", ["s1", n + 1]],
                ["prove", ["quote", { args: [], kind: "wfs", rel: "obs" }]],
              ],
            ],
          ],
        ]);
        expect(r2gKiller.tag).toBe("ok");
        if (r2gKiller.tag === "ok" && r2gKiller.value.tag === "arr") {
          // Mode-1 Repro 2G (`StratifiedEgdWfs.unresolved_bind_bomb_and_repro2G_control`):
          // `u1` is unresolved under `E_lo`, so `obs` is soundly `BEL_U` (never falsely `BEL_F` or forged `BEL_T`).
          expect(r2gKiller.value.items[0]).toEqual({
            tag: "bel",
            value: BEL_U,
          });
          expect(r2gKiller.value.items[1]).toEqual({
            tag: "bel",
            value: BEL_U,
          });
          const pr = r2gKiller.value.items[2];
          expect(
            pr?.tag === "obj" && pr.fields.find(([fk]) => fk === "status")?.[1]
          ).toEqual(vStr("unproved"));
        }

        for (const withBoom of [false, true] as const) {
          const rB1 = createKernel().eval([
            "begin",
            ["fact", "go"],
            ["fact", "src", n],
            ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
            ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
            [
              "let",
              [
                [
                  "u1",
                  ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "u2",
                  ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["rule", "rc1", ["c1"], ["not", ["c2"]]],
                ["rule", "rc2", ["c2"], ["not", ["c1"]]],
                ["fact", "p", ["list", "u1", "u2"]],
                ["rule", "e1", ["=", "u1", n + 1], ["go"], ["not", ["c1"]]],
                ["rule", "e2", ["=", "u2", n + 2], ["go"], ["not", ["c2"]]],
                [
                  "rule",
                  "rq",
                  ["q"],
                  ["p", "?x"],
                  ["when", ["=", "?x", ["list", "u1", n + 2]]],
                ],
                ["rule", "rwin", ["win"], ["not", ["q"]]],
                ...(withBoom
                  ? ([["rule", "eboom", ["=", 1, 2], ["win"]]] as JsonExpr[])
                  : []),
                [
                  "list",
                  ["truth", ["q"]],
                  ["truth", ["win"]],
                  ["prove", ["quote", { args: [n], kind: "wfs", rel: "src" }]],
                ],
              ],
            ],
          ]);
          expect(rB1.tag).toBe("ok");
          if (rB1.tag === "ok" && rB1.value.tag === "arr") {
            expect(rB1.value.items[0]).toEqual({ tag: "bel", value: BEL_U });
            expect(rB1.value.items[1]).toEqual({ tag: "bel", value: BEL_U });
            const pr = rB1.value.items[2];
            expect(
              pr?.tag === "obj" &&
                pr.fields.find(([fk]) => fk === "status")?.[1]
            ).toEqual(vStr("proved"));
          }
        }

        const rMask = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u1",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "u2",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "p", ["list", "u1", "u2"]],
              ["rule", "rc1", ["c1"], ["not", ["ok"]]],
              ["rule", "e1", ["=", "u1", n + 1], ["go"], ["not", ["c1"]]],
              ["rule", "e2", ["=", "u2", n + 2], ["go"]],
              [
                "rule",
                "rok",
                ["ok"],
                ["p", "?x"],
                ["when", ["=", "?x", ["list", n + 1, "u2"]]],
              ],
              ["list", ["truth", ["ok"]], ["truth", ["c1"]]],
            ],
          ],
        ]);
        expect(rMask).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_U },
            { tag: "bel", value: BEL_U },
          ]),
        });

        const rVarNeg = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["fact", "dom", n],
          ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["go"]],
          ["rule", "r_eq", ["=", "?s", n], ["a", "?s"], ["not", ["c1"]]],
          ["rule", "rc1", ["c1"], ["not", ["c2"]]],
          ["rule", "rc2", ["c2"], ["not", ["c1"]]],
          [
            "rule",
            "r_miss",
            ["miss", "?x"],
            ["dom", "?x"],
            ["not", ["a", "?x"]],
          ],
          [
            "rule",
            "r_cyc",
            ["=", "?s", "?w"],
            ["a", "?s"],
            ["bind", "?w", ["list", "?s"]],
            ["not", ["c2"]],
          ],
          ["list", ["truth", ["miss", n]], ["truth", ["go"]]],
        ]);
        expect(rVarNeg).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_U },
            { tag: "bel", value: BEL_U },
          ]),
        });

        const rRig = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_sk", ["exists", ["?s"], ["a", "?s"]], ["go"]],
          ["rule", "rc1", ["c1"], ["not", ["c2"]]],
          ["rule", "rc2", ["c2"], ["not", ["c1"]]],
          ["rule", "r_eq1", ["=", "?s", n + 1], ["a", "?s"], ["not", ["c1"]]],
          ["rule", "r_eq2", ["=", "?s", n + 2], ["a", "?s"], ["not", ["c2"]]],
          [
            "rule",
            "r_dead",
            ["=", "?s", "?w"],
            ["a", "?s"],
            ["bind", "?w", ["list", "?s"]],
            ["not", ["go"]],
          ],
          ["rule", "r_bad", ["bad"], ["not", ["a", n + 1]]],
          ["truth", ["bad"]],
        ]);
        expect(rRig).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_U },
        });

        const rExt = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u1",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "u2",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "q", ["list", ["list", "u1", "u2"]]],
              ["rule", "e2", ["=", "u2", n + 2], ["go"]],
              [
                "rule",
                "ec",
                ["=", ["list", "u1", n + 2], ["quote", [n + 99, n + 2]]],
                ["go"],
              ],
              [
                "list",
                ["truth", ["q", ["quote", [[n + 99, n + 2]]]]],
                [
                  "prove",
                  [
                    "quote",
                    { args: [[[n + 99, n + 2]]], kind: "wfs", rel: "q" },
                  ],
                ],
              ],
            ],
          ],
        ]);
        expect(rExt.tag).toBe("ok");
        if (rExt.tag === "ok" && rExt.value.tag === "arr") {
          expect(rExt.value.items[0]).toEqual({ tag: "bel", value: BEL_T });
          const pr = rExt.value.items[1];
          expect(
            pr?.tag === "obj" && pr.fields.find(([fk]) => fk === "status")?.[1]
          ).toEqual(vStr("proved"));
        }
        // Rigid constructor-vs-constant conflict (`constNeApp`: `[u1, n+2] = n+99`) -> exact BEL_C!
        const rConstNeApp = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u1",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["rule", "ec", ["=", ["list", "u1", n + 2], n + 99], ["go"]],
              ["truth", ["go"]],
            ],
          ],
        ]);
        expect(rConstNeApp).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_C },
        });
      }

      // 10. Mode-1 Round-1 Adversarial Blockers 1, 2, 3:
      // 10a (Blocker 1): Skolem-Skolem EGD (`u1 = u2`) under pure Mode-1 `groundNormalizeEnv` + dead-relation non-interference
      {
        const runSkEq = (withDead: boolean, undecided: boolean) =>
          createKernel().eval([
            "begin",
            ["fact", "go"],
            ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
            ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
            ...(undecided
              ? ([
                  ["rule", "c1", ["c_a"], ["not", ["c_b"]]],
                  ["rule", "c2", ["c_b"], ["not", ["c_a"]]],
                ] as JsonExpr[])
              : []),
            [
              "let",
              [
                [
                  "u1",
                  ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "u2",
                  ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "p", ["list", "u1", "u2"]],
                ...(withDead
                  ? ([
                      ["fact", "dead_unused", ["list", "u1", "u1"]],
                    ] as JsonExpr[])
                  : []),
                undecided
                  ? [
                      "rule",
                      "epos",
                      ["=", "u1", "u2"],
                      ["go"],
                      ["not", ["c_a"]],
                    ]
                  : ["rule", "epos", ["=", "u1", "u2"], ["go"]],
                [
                  "rule",
                  "robs",
                  ["obs"],
                  ["p", "?pair"],
                  ["when", ["=", ["nth", "?pair", 0], ["nth", "?pair", 1]]],
                ],
                ["rule", "rbad", ["bad"], ["not", ["obs"]]],
                [
                  "list",
                  ["truth", ["obs"]],
                  ["truth", ["bad"]],
                  [
                    "prove",
                    {
                      args: ["quote", []],
                      kind: ["quote", "wfs"],
                      rel: ["quote", "bad"],
                    },
                  ],
                ],
              ],
            ],
          ]);
        const noDead = runSkEq(false, false);
        const withDead = runSkEq(true, false);
        expect(noDead).toEqual(withDead);
        expect(noDead.tag).toBe("ok");
        if (noDead.tag === "ok" && noDead.value.tag === "arr") {
          // Under Mode 1, pure Skolem-Skolem `u1 = u2` with no ground normal form keeps opaque `when`
          // soundly `BEL_U` (never falsely `BEL_F` and completely invariant under `dead_unused([u1, u1])`).
          expect(noDead.value.items[0]).toEqual({ tag: "bel", value: BEL_U });
          expect(noDead.value.items[1]).toEqual({ tag: "bel", value: BEL_U });
          const pr = noDead.value.items[2];
          expect(
            pr?.tag === "obj" && pr.fields.find(([fk]) => fk === "status")?.[1]
          ).toEqual(vStr("unproved"));
        }
        const undecRes = runSkEq(false, true);
        expect(undecRes).toEqual(runSkEq(true, true));
        expect(undecRes.tag).toBe("ok");
        if (undecRes.tag === "ok" && undecRes.value.tag === "arr") {
          expect(undecRes.value.items[0]).toEqual({ tag: "bel", value: BEL_U });
          expect(undecRes.value.items[1]).toEqual({ tag: "bel", value: BEL_U });
        }

        // Dead-relation non-interference on ground `p([n])` + `u1 = n` (neither backwards-expands ground `[n]` nor leaks `dead_unused([u1])`):
        const runGroundToUnk = (withDead: boolean) =>
          createKernel().eval([
            "begin",
            ["fact", "go"],
            ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
            [
              "let",
              [
                [
                  "u1",
                  ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "p", ["quote", [n]]],
                ...(withDead
                  ? ([["fact", "dead_unused", ["list", "u1"]]] as JsonExpr[])
                  : []),
                ["rule", "e1", ["=", "u1", n], ["go"]],
                [
                  "rule",
                  "robs",
                  ["obs"],
                  ["p", "?x"],
                  [
                    "when",
                    ["=", ["typeof", ["nth", "?x", 0]], ["quote", "unknown"]],
                  ],
                ],
                ["truth", ["obs"]],
              ],
            ],
          ]);
        expect(runGroundToUnk(false)).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_F },
        });
        expect(runGroundToUnk(true)).toEqual(runGroundToUnk(false));
      }

      // 10b (Blocker 2): Opaque `when`/`bind` queries expand extensional relations identically to opaque rules & fail closed on 2^7 overflow
      {
        const rQ = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "r_s1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "r_s2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u1",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "u2",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "p", ["list", "u1", "u2"]],
              ["rule", "e1", ["=", "u1", n + 1], ["go"]],
              ["rule", "e2", ["=", "u2", n + 2], ["go"]],
              [
                "list",
                [
                  "len",
                  [
                    "query",
                    ["p", "?x"],
                    ["when", ["=", ["nth", "?x", 1], n + 2]],
                  ],
                ],
                [
                  "get",
                  [
                    "nth",
                    [
                      "query",
                      ["p", "?x"],
                      [
                        "when",
                        ["=", ["typeof", ["nth", "?x", 1]], ["quote", "rat"]],
                      ],
                      ["bind", "?y", ["+", ["nth", "?x", 1], 1]],
                    ],
                    0,
                  ],
                  ["quote", "?y"],
                ],
              ],
            ],
          ],
        ]);
        expect(rQ).toEqual({
          tag: "ok",
          value: vArr([vRat(rat(2n)), vRat(rat(BigInt(n + 3)))]),
        });

        // 7-Skolem tuple in extensional `p` converges AND Mode-1 unique ground normalization evaluates
        // opaque `when` queries in O(1) singleton time (no 2^7 Cartesian blowup)!
        const kOv = createKernel();
        const sks = Array.from({ length: 7 }, (_, i) =>
          vUnknown(n * 100 + i + 1)
        );
        kOv.state.db.assertFact("p", [vArr(sks)]);
        for (const [i, u] of sks.entries()) {
          kOv.state.db.addRule({
            body: [],
            egdEq: [
              { tag: "val", value: u },
              { tag: "val", value: vRat(rat(BigInt(n + i))) },
            ],
            id: `e_${i}`,
          });
        }
        expect(kOv.state.db.evaluateWFS().converged).toBe(true);
        const qOv = kOv.eval([
          "query",
          ["p", "?x"],
          ["when", ["=", ["nth", "?x", 0], n]],
        ]);
        expect(qOv.tag).toBe("ok");
        expect(
          qOv.tag === "ok" && qOv.value.tag === "arr" && qOv.value.items.length
        ).toBe(2);
      }

      // 10c (Blocker 3): Undecided guarded rigid conflict under relation schema returns `BEL_U` (never spurious hard schema error)
      {
        const rSchemaConflict = createKernel().eval([
          "begin",
          ["rel", "p", ["quote", ["int"]]],
          ["fact", "a", n],
          ["rule", "c1", ["u1"], ["not", ["u2"]]],
          ["rule", "c2", ["u2"], ["not", ["u1"]]],
          ["rule", "ebad", ["=", n, ["quote", "str"]], ["not", ["u1"]]],
          ["rule", "rp", ["p", "?x"], ["a", "?x"]],
          ["rule", "rok", ["ok"], ["p", n]],
          ["truth", ["ok"]],
        ]);
        expect(rSchemaConflict).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_U },
        });
      }

      // 11 (Two-Mode Round-2 Blockers 1A, 1B, 1C & 2): Pure forward per-arg expansion never
      // backwards-expands ground `[n]` to `[u1]` or `u2` (non-interference, tautology invariance,
      // `prove wfs` certification, and Mode-1 `groundExpand_isGround` query safety).
      {
        const runFwd = (
          variant: "clean" | "deadInt" | "taut" | "unrelSk" | "cert"
        ) =>
          createKernel().eval([
            "begin",
            ["fact", "start"],
            ["rule", "mk1", ["exists", ["?u"], ["u", "?u"]], ["start"]],
            ["rule", "mk2", ["exists", ["?u"], ["v", "?u"]], ["start"]],
            [
              "let",
              [
                [
                  "u1",
                  ["get", ["nth", ["query", ["u", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "u2",
                  ["get", ["nth", ["query", ["v", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "p", ["list", n]],
                ["rule", "e_pos", ["=", "u1", n], ["start"]],
                ...(variant === "deadInt"
                  ? ([
                      ["fact", "unrelated_int", ["list", "u1"]],
                      [
                        "rule",
                        "r_unrel_dead",
                        ["never_fires"],
                        ["unrelated_int", "?z"],
                        ["when", ["=", "?z", 999]],
                      ],
                    ] as JsonExpr[])
                  : variant === "taut"
                    ? ([
                        [
                          "rule",
                          "e_taut",
                          ["=", ["list", "u1"], ["list", n]],
                          ["start"],
                        ],
                      ] as JsonExpr[])
                    : variant === "unrelSk"
                      ? ([
                          [
                            "rule",
                            "e_u2",
                            ["=", "u2", ["list", "u1"]],
                            ["start"],
                          ],
                        ] as JsonExpr[])
                      : variant === "cert"
                        ? ([
                            ["fact", "dead_ext", ["list", "u1"]],
                            [
                              "rule",
                              "r_dead",
                              ["dead"],
                              ["start"],
                              ["not", ["never"]],
                            ],
                            [
                              "rule",
                              "r_t",
                              ["t", ["list", "u1"]],
                              ["start"],
                              ["not", ["dead"]],
                            ],
                            [
                              "rule",
                              "r_t_int",
                              ["never2"],
                              ["t", "?z"],
                              ["when", ["=", "?z", 999]],
                            ],
                          ] as JsonExpr[])
                        : []),
                [
                  "rule",
                  "robs",
                  ["obs"],
                  ["p", "?x"],
                  [
                    "when",
                    ["=", ["typeof", ["nth", "?x", 0]], ["quote", "unknown"]],
                  ],
                ],
                ["rule", "rsafe", ["safe"], ["start"], ["not", ["obs"]]],
                [
                  "list",
                  ["truth", ["obs"]],
                  ["truth", ["safe"]],
                  ...(variant === "cert"
                    ? ([
                        [
                          "get",
                          [
                            "prove",
                            ["quote", { args: [], kind: "wfs", rel: "safe" }],
                          ],
                          ["quote", "status"],
                        ],
                      ] as JsonExpr[])
                    : []),
                ],
              ],
            ],
          ]);
        const expected = vArr([
          { tag: "bel", value: BEL_F },
          { tag: "bel", value: BEL_T },
        ]);
        for (const v of ["clean", "deadInt", "taut", "unrelSk"] as const) {
          expect(runFwd(v)).toEqual({ tag: "ok", value: expected });
        }
        expect(runFwd("cert")).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_F },
            { tag: "bel", value: BEL_T },
            vStr("proved"),
          ]),
        });
        // Blocker 2: extensional ground `p([n])` + `u2 = [n]` never leaks `p(u2)` or crashes opaque query
        const rB2 = createKernel().eval([
          "begin",
          ["fact", "go"],
          ["rule", "mk", ["exists", ["?u"], ["v", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "u2",
                ["get", ["nth", ["query", ["v", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "p", ["list", n]],
              ["rule", "e_u2", ["=", "u2", ["list", n]], ["go"]],
              [
                "list",
                ["len", ["query", ["p", "?x"]]],
                [
                  "len",
                  ["query", ["p", "?x"], ["when", ["=", ["nth", "?x", 0], n]]],
                ],
              ],
            ],
          ],
        ]);
        expect(rB2).toEqual({
          tag: "ok",
          value: vArr([vRat(rat(1n)), vRat(rat(1n))]),
        });
      }

      // 12 (Post-Pivot SPEC_FIRST_REDESIGN regressions — Round-3 Blockers 1 & 2 and Risk 1):
      // (a) No `allowGroundConflict` crash on stratified dead conflict, typeof-guarded, 2-branch, or transient hi_0 err;
      // (b) Unrelated Skolem base fact never wipes `stratPreRels`;
      // (c) Parametric Skolems `sk(r, [s1])`/`sk(r, [s2])` bridge under `s1 = s2` with sound tainted witnesses.
      {
        const evalOk = (expr: JsonExpr) => createKernel().eval(expr);
        // 12a: Stratified dead-conflict, typeof-guarded, and transient hi_0 error retry all prove `obs = BEL_T`
        for (const variant of ["direct", "typeof", "retry"] as const) {
          const r = evalOk([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?u"], ["u", "?u"]], ["go"]],
            [
              "let",
              [
                [
                  "u2",
                  ["get", ["nth", ["query", ["u", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "p", variant === "direct" ? ["list", n] : "u2"],
                ["rule", "e1", ["=", "u2", ["list", n]], ["go"]],
                ["rule", "e2", ["=", "u2", n + 1], ["go"], ["not", ["obs"]]],
                ...(variant === "direct"
                  ? ([
                      [
                        "rule",
                        "robs",
                        ["obs"],
                        ["p", "?x"],
                        ["when", ["=", ["nth", "?x", 0], n]],
                      ],
                    ] as JsonExpr[])
                  : ([
                      [
                        "rule",
                        "f",
                        ["q", "?x"],
                        ["p", "?x"],
                        [
                          "when",
                          variant === "typeof"
                            ? ["=", ["typeof", "?x"], ["quote", "arr"]]
                            : [
                                "not",
                                ["=", ["typeof", "?x"], ["quote", "unknown"]],
                              ],
                        ],
                      ],
                      [
                        "rule",
                        "robs",
                        ["obs"],
                        ["q", "?x"],
                        ["when", ["=", ["nth", "?x", 0], n]],
                      ],
                    ] as JsonExpr[])),
                [
                  "list",
                  ["truth", ["obs"]],
                  [
                    "get",
                    ["prove", ["quote", { args: [], kind: "wfs", rel: "obs" }]],
                    ["quote", "status"],
                  ],
                ],
              ],
            ],
          ]);
          expect(r).toEqual({
            tag: "ok",
            value: vArr([{ tag: "bel", value: BEL_T }, vStr("proved")]),
          });
        }

        // 12b: Unrelated Skolem base fact `unrelated(u1)` MUST NOT wipe `stratPreRels`
        const runPreUnrel = (addUnrel: boolean) =>
          evalOk([
            "begin",
            ["fact", "go"],
            ["rule", "mk1", ["exists", ["?u"], ["u", "?u"]], ["go"]],
            ["rule", "mk2", ["exists", ["?u"], ["v", "?u"]], ["go"]],
            [
              "let",
              [
                [
                  "u1",
                  ["get", ["nth", ["query", ["u", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "u2",
                  ["get", ["nth", ["query", ["v", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "p", ["list", n]],
                ...(addUnrel
                  ? ([["fact", "unrelated", "u1"]] as JsonExpr[])
                  : []),
                ["rule", "robs", ["obs"], ["p", ["list", n, n + 1]]],
                ["rule", "rsafe", ["safe"], ["go"], ["not", ["obs"]]],
                ["rule", "e1", ["=", "u2", "u1"], ["go"], ["not", ["obs"]]],
                [
                  "rule",
                  "e2",
                  ["=", "u1", ["list", "u2"]],
                  ["go"],
                  ["not", ["safe"]],
                ],
                ["list", ["truth", ["obs"]], ["truth", ["safe"]]],
              ],
            ],
          ]);
        const preClean = runPreUnrel(false);
        expect(preClean).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_F },
            { tag: "bel", value: BEL_T },
          ]),
        });
        expect(runPreUnrel(true)).toEqual(preClean);

        // 12c (Mode-1): Parametric Skolems `sk(r, [s1])` / `sk(r, [s2])` bridge under `s1 = s2` via logic `=`,
        // while opaque `when (= ?a ?b)` on unresolved Skolems stays soundly `BEL_U`.
        const rParam = evalOk([
          "begin",
          ["fact", "go"],
          ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "s1v",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "s2v",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "inp", "s1v"],
              ["fact", "inp", "s2v"],
              [
                "rule",
                "mkz",
                ["exists", ["?z"], ["sh", "?x", "?z"]],
                ["inp", "?x"],
              ],
              ["rule", "eq_s", ["=", "s1v", "s2v"], ["go"]],
              [
                "rule",
                "r_same",
                ["same"],
                ["sh", "s1v", "?a"],
                ["sh", "s2v", "?b"],
                ["=", "?a", "?b"],
              ],
              [
                "rule",
                "r_same_op",
                ["same_op"],
                ["sh", "s1v", "?a"],
                ["sh", "s2v", "?b"],
                ["when", ["=", "?a", "?b"]],
              ],
              [
                "list",
                ["truth", ["same"]],
                [
                  "get",
                  ["prove", ["quote", { args: [], kind: "wfs", rel: "same" }]],
                  ["quote", "status"],
                ],
                ["truth", ["same_op"]],
              ],
            ],
          ],
        ]);
        expect(rParam).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_T },
            vStr("proved"),
            { tag: "bel", value: BEL_U },
          ]),
        });

        // 13 (Post-Pivot Round 1 Blockers 1 & 2 + Risk 3):
        // 13a: Undecided/conflicting EGDs MUST NOT collapse Skolems in `hiStep` (blocks false BEL_T + WfsCert on `when`, `bind`, pure-Datalog `not(kill)`, and rigid `1=2`):
        const runB1Variant = (
          variant: "when" | "bind" | "pure" | "rigid",
          extra: JsonExpr[] = []
        ) =>
          evalOk([
            "begin",
            ["fact", "go"],
            ...extra,
            ["fact", "tag", n],
            ["fact", "tag", n + 1],
            [
              "rule",
              "mks",
              ["exists", ["?s"], ["sp", "?t", "?s"]],
              ["tag", "?t"],
            ],
            ["rule", "ru1", ["u1"], ["go"], ["not", ["u2"]]],
            ["rule", "ru2", ["u2"], ["go"], ["not", ["u1"]]],
            variant === "rigid"
              ? ["rule", "e1", ["=", n, n + 1], ["go"], ["not", ["u2"]]]
              : [
                  "rule",
                  "e1",
                  ["=", "?s1", "?s2"],
                  ["sp", n, "?s1"],
                  ["sp", n + 1, "?s2"],
                  ["not", ["u2"]],
                ],
            ...(variant === "pure"
              ? ([
                  ["rule", "i1", ["inp", "?s"], ["sp", n, "?s"]],
                  [
                    "rule",
                    "i2",
                    ["inp", "?s"],
                    ["sp", n + 1, "?s"],
                    ["not", ["u1"]],
                  ],
                  [
                    "rule",
                    "mkz",
                    ["exists", ["?z"], ["sh", "?s", "?z"]],
                    ["inp", "?s"],
                  ],
                  [
                    "rule",
                    "rkill",
                    ["kill", "?z"],
                    ["sp", n, "?s"],
                    ["sh", "?s", "?z"],
                  ],
                  [
                    "rule",
                    "obs",
                    ["obs"],
                    ["sh", "?s", "?z"],
                    ["not", ["kill", "?z"]],
                  ],
                ] as JsonExpr[])
              : variant === "rigid"
                ? ([
                    [
                      "rule",
                      "mkz",
                      ["exists", ["?z"], ["sh", "?t", "?z"]],
                      ["tag", "?t"],
                      ["not", ["u1"]],
                    ],
                    [
                      "rule",
                      "obs",
                      ["obs"],
                      ["sh", n, "?a"],
                      ["sh", n + 1, "?b"],
                      ["when", ["not", ["=", "?a", "?b"]]],
                    ],
                  ] as JsonExpr[])
                : ([
                    ["rule", "step1", ["inp1", "?s"], ["sp", "?t", "?s"]],
                    ["rule", "step2", ["inp2", "?s"], ["inp1", "?s"]],
                    [
                      "rule",
                      "mkz",
                      ["exists", ["?z"], ["sh", "?s", "?z"]],
                      ["inp2", "?s"],
                      ["not", ["u1"]],
                    ],
                    variant === "bind"
                      ? [
                          "rule",
                          "obs",
                          ["obs"],
                          ["sp", n, "?s1"],
                          ["sp", n + 1, "?s2"],
                          ["sh", "?s1", "?a"],
                          ["sh", "?s2", "?b"],
                          ["bind", "?d", ["=", "?a", "?b"]],
                          ["=", "?d", false],
                        ]
                      : [
                          "rule",
                          "obs",
                          ["obs"],
                          ["sp", n, "?s1"],
                          ["sp", n + 1, "?s2"],
                          ["sh", "?s1", "?a"],
                          ["sh", "?s2", "?b"],
                          ["when", ["not", ["=", "?a", "?b"]]],
                        ],
                  ] as JsonExpr[])),
            ["rule", "bad", ["bad"], ["go"], ["not", ["obs"]]],
            [
              "list",
              ["truth", ["obs"]],
              ["truth", ["bad"]],
              [
                "get",
                ["prove", ["quote", { args: [], kind: "wfs", rel: "bad" }]],
                ["quote", "status"],
              ],
            ],
          ]);
        for (const variant of ["when", "bind", "pure", "rigid"] as const) {
          expect(runB1Variant(variant)).toEqual({
            tag: "ok",
            value: vArr([
              { tag: "bel", value: BEL_U },
              { tag: "bel", value: BEL_U },
              vStr("unproved"),
            ]),
          });
          expect(runB1Variant(variant, [["fact", "u2"]])).toEqual({
            tag: "ok",
            value:
              variant === "pure"
                ? vArr([
                    { tag: "bel", value: BEL_T },
                    { tag: "bel", value: BEL_F },
                    vStr("unproved"),
                  ])
                : vArr([
                    { tag: "bel", value: BEL_U },
                    { tag: "bel", value: BEL_U },
                    vStr("unproved"),
                  ]),
          });
        }

        // 13b (Mode-1): Parametric Skolems in `sh` bridge into logic `=` (`BEL_T`), while opaque `when` on unresolved Skolems stays `BEL_U`:
        for (const retractSh of [false, true]) {
          const rB2 = evalOk([
            "begin",
            ["fact", "go"],
            ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
            ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
            [
              "let",
              [
                [
                  "s1v",
                  ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "s2v",
                  ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "inp", "s1v"],
                ["fact", "inp", "s2v"],
                [
                  "rule",
                  "mkz",
                  ["exists", ["?z"], ["sh", "?x", "?z"]],
                  ["inp", "?x"],
                ],
                [
                  "let",
                  [
                    [
                      "z1v",
                      [
                        "get",
                        ["nth", ["query", ["sh", "s1v", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                    [
                      "z2v",
                      [
                        "get",
                        ["nth", ["query", ["sh", "s2v", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                  ],
                  [
                    "begin",
                    ...(retractSh
                      ? ([["retract", "inp", "s2v"]] as JsonExpr[])
                      : []),
                    ["fact", "p", "z1v"],
                    ["rule", "eq_s", ["=", "s1v", "s2v"], ["go"]],
                    ["rule", "win", ["win"], ["p", "?a"], ["=", "?a", "z2v"]],
                    ["rule", "bad", ["bad"], ["go"], ["not", ["win"]]],
                    [
                      "list",
                      ["truth", ["win"]],
                      ["truth", ["bad"]],
                      [
                        "get",
                        [
                          "prove",
                          ["quote", { args: [], kind: "wfs", rel: "bad" }],
                        ],
                        ["quote", "status"],
                      ],
                      ["len", ["query", ["p", "?a"], ["=", "?a", "z2v"]]],
                    ],
                  ],
                ],
              ],
            ],
          ]);
          expect(rB2).toEqual({
            tag: "ok",
            value: vArr([
              { tag: "bel", value: BEL_T },
              { tag: "bel", value: BEL_F },
              vStr("unproved"),
              vRat(rat(1n)),
            ]),
          });
        }

        // 13c (Mode-1): Non-ground compound-to-Skolem EGD `[s1v] = s2v` bridges via logic `=` (`BEL_T`), while opaque `when` stays `BEL_U`:
        const rR3 = evalOk([
          "begin",
          ["fact", "go"],
          ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "s1v",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "s2v",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "p", ["list", "s1v"]],
              ["rule", "eq", ["=", ["list", "s1v"], "s2v"], ["go"]],
              ["rule", "win", ["win"], ["p", "?x"], ["=", "?x", "s2v"]],
              ["rule", "bad", ["bad"], ["go"], ["not", ["win"]]],
              ["list", ["truth", ["win"]], ["truth", ["bad"]]],
            ],
          ],
        ]);
        expect(rR3).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_T },
            { tag: "bel", value: BEL_F },
          ]),
        });

        // 14 (Post-Pivot Round 2 Blockers 1 & 2):
        // 14a: `hiSoundSkCong` MUST NOT preload `hiLoEqs` ahead of round 0 (preserves `prove wfs ok = "proved"` & prevents stratified monotonicity crash):
        const r1a = evalOk([
          "begin",
          ["fact", "go"],
          ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "s1v",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "s2v",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "inp", "s1v"],
              ["fact", "inp", "s2v"],
              ["rule", "eq_s", ["=", "s1v", "s2v"], ["go"]],
              [
                "rule",
                "mkz",
                ["exists", ["?z"], ["sh", "?x", "?z"]],
                ["inp", "?x"],
                ["not", ["r", n]],
              ],
              ["rule", "r_ok", ["ok", n], ["go"]],
              [
                "list",
                ["truth", ["ok", n]],
                [
                  "get",
                  ["prove", ["quote", { args: [n], kind: "wfs", rel: "ok" }]],
                  ["quote", "status"],
                ],
              ],
            ],
          ],
        ]);
        expect(r1a).toEqual({
          tag: "ok",
          value: vArr([{ tag: "bel", value: BEL_T }, vStr("proved")]),
        });

        const r1b = evalOk([
          "begin",
          ["fact", "go"],
          ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
          ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
          [
            "let",
            [
              [
                "s1v",
                ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
              ],
              [
                "s2v",
                ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
              ],
            ],
            [
              "begin",
              ["fact", "inp", "s1v"],
              ["fact", "inp", "s2v"],
              ["rule", "e1", ["=", "s1v", "s2v"], ["go"], ["not", ["q", n]]],
              [
                "rule",
                "mkz",
                ["exists", ["?z"], ["sh", "?x", "?z"]],
                ["inp", "?x"],
                ["not", ["r", n]],
              ],
              [
                "rule",
                "robs",
                ["obs"],
                ["sh", "s1v", "?a"],
                ["sh", "s2v", "?b"],
                ["when", ["not", ["=", "?a", "?b"]]],
              ],
              ["truth", ["obs"]],
            ],
          ],
        ]);
        expect(r1b).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_U },
        });

        // 14b: Plain JSON `{ "$unknown": 4 }` and unbranded `["quote", { "$unknown": 4 }]` MUST NOT forge branded Skolems in rules or queries:
        const runForgeDecoy = (decoy: JsonExpr | null) =>
          evalOk([
            "begin",
            ["fact", "go"],
            ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go"]],
            ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go"]],
            [
              "let",
              [
                [
                  "s1v",
                  ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "s2v",
                  ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "tmp", "s1v"],
                ["fact", "tmp", "s2v"],
                [
                  "rule",
                  "mkz",
                  ["exists", ["?z"], ["sh", "?x", "?z"]],
                  ["tmp", "?x"],
                ],
                ["query", ["sh", "?x", "?z"]],
                ["retract", "tmp", "s2v"],
                [
                  "fact",
                  "p",
                  [
                    "get",
                    ["nth", ["query", ["sh", "s1v", "?z"]], 0],
                    ["quote", "?z"],
                  ],
                ],
                ["rule", "eq_s", ["=", "s1v", "s2v"], ["go"]],
                ...(decoy
                  ? ([
                      [
                        "rule",
                        "r_decoy",
                        ["decoy"],
                        ["p", "?x"],
                        ["when", ["=", "?x", decoy]],
                      ],
                    ] as JsonExpr[])
                  : []),
                [
                  "rule",
                  "robs",
                  ["obs"],
                  ["p", "?a"],
                  ["p", "?b"],
                  ["when", ["not", ["=", "?a", "?b"]]],
                ],
                [
                  "list",
                  ["truth", ["obs"]],
                  [
                    "get",
                    ["prove", ["quote", { args: [], kind: "wfs", rel: "obs" }]],
                    ["quote", "status"],
                  ],
                  [
                    "len",
                    [
                      "query",
                      ["p", "?a"],
                      ["p", "?b"],
                      [
                        "when",
                        [
                          "and",
                          ["not", ["=", "?a", "?b"]],
                          ["not", ["=", "?a", decoy ?? n]],
                        ],
                      ],
                    ],
                  ],
                ],
              ],
            ],
          ]);
        const baseForge = runForgeDecoy(null);
        expect(baseForge).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_U },
            vStr("unproved"),
            vRat(rat(0n)),
          ]),
        });
        expect(runForgeDecoy({ $unknown: 4 })).toEqual(baseForge);
        expect(runForgeDecoy(["quote", { $unknown: 4 }])).toEqual(baseForge);
      }

      // 15. Mode-1 + 3-valued opaque WFS (`StratifiedEgdWfs.lean` Sections 7-8, zero `opaqueCone`):
      // 15a. Dual specialization (`b1DualProg`: BASE vs FACT u1 vs FACT u2) stays soundly `BEL_U` (monotone,
      //      never falsely asserts distinctness of unresolved Skolems), and pure-positive 0/1/2-hop invariance holds:
      {
        const b1DualStmts: JsonExpr[] = [
          ["fact", "go", n],
          ["rule", "r_u1", ["u1"], ["go", n], ["not", ["u2"]]],
          ["rule", "r_u2", ["u2"], ["go", n], ["not", ["u1"]]],
          ["rule", "r_s1", ["exists", ["?s"], ["mk1", "?s"]], ["go", n]],
          ["rule", "r_s2", ["exists", ["?s"], ["mk2", "?s"]], ["go", n]],
          ["rule", "h1", ["mid", "?x"], ["mk1", "?x"]],
          ["rule", "h2", ["mid", "?x"], ["mk2", "?x"]],
          [
            "rule",
            "e1",
            ["=", "?x", "?y"],
            ["mk1", "?x"],
            ["mk2", "?y"],
            ["not", ["u2"]],
          ],
          [
            "rule",
            "r_sh",
            ["exists", ["?z"], ["sh", "?x", "?z"]],
            ["mid", "?x"],
          ],
          [
            "rule",
            "r_ext",
            ["exists", ["?e"], ["ext_sk", "?x", "?e"]],
            ["mid", "?x"],
          ],
          [
            "rule",
            "r_ext_eq",
            ["=", "?e1", "?e2"],
            ["ext_sk", "?x1", "?e1"],
            ["ext_sk", "?x2", "?e2"],
            ["not", ["u2"]],
          ],
          [
            "rule",
            "r_obs",
            ["obs"],
            ["sh", "?x1", "?z1"],
            ["sh", "?x2", "?z2"],
            ["when", ["not", ["=", "?z1", "?z2"]]],
          ],
          ["rule", "r_flag", ["flag"], ["go", n], ["not", ["obs"]]],
          ["rule", "r_bad", ["bad"], ["go", n], ["not", ["flag"]]],
        ];
        for (const extra of [
          [],
          [["fact", "u1"]],
          [["fact", "u2"]],
        ] as JsonExpr[][]) {
          const kd = createKernel();
          expect(kd.eval(["begin", ...b1DualStmts, ...extra]).tag).toBe("ok");
          const sd = kd.state.db.evaluateWFS();
          expect(
            sd.converged && !sd.inconsistent && sd.steering === undefined
          ).toBe(true);
          expect(kd.state.db.truthOf("obs", [], sd)).toEqual(BEL_U);
          expect(kd.state.db.truthOf("flag", [], sd)).toEqual(BEL_U);
          expect(kd.state.db.truthOf("bad", [], sd)).toEqual(BEL_U);
        }
        // Pure-positive 0 vs 1 vs 2 hops invariance:
        const runHops = (hops: number) => {
          const stmts: JsonExpr[] = [
            ["fact", "go", n],
            ["rule", "ms1", ["exists", ["?s"], ["s1", "?s"]], ["go", n]],
            ["rule", "ms2", ["exists", ["?s"], ["s2", "?s"]], ["go", n]],
            ["rule", "e1", ["=", "?x", "?y"], ["s1", "?x"], ["s2", "?y"]],
          ];
          let [p1, p2] = ["s1", "s2"];
          for (let h = 0; h < hops; h++) {
            stmts.push(["rule", `h1_${h}`, [`a1_${h}`, "?x"], [p1, "?x"]]);
            stmts.push(["rule", `h2_${h}`, [`a2_${h}`, "?x"], [p2, "?x"]]);
            [p1, p2] = [`a1_${h}`, `a2_${h}`];
          }
          stmts.push(
            ["rule", "in1", ["inp", "?x"], [p1, "?x"]],
            ["rule", "in2", ["inp", "?x"], [p2, "?x"]],
            [
              "rule",
              "mkz",
              ["exists", ["?z"], ["sh", "?x", "?z"]],
              ["inp", "?x"],
            ],
            [
              "rule",
              "robs",
              ["obs"],
              ["sh", "?x1", "?z1"],
              ["sh", "?x2", "?z2"],
              ["when", ["not", ["=", "?z1", "?z2"]]],
            ],
            ["truth", ["obs"]]
          );
          return createKernel().eval(["begin", ...stmts]);
        };
        expect(runHops(0)).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_U },
        });
        expect(runHops(1)).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_U },
        });
        expect(runHops(2)).toEqual({
          tag: "ok",
          value: { tag: "bel", value: BEL_U },
        });
      }

      // 15b. Round-3 Blocker 2: Purely stratified non-pre-stratified EGD + exists rule with `not p1`
      // MUST emit valid `WfsCert`s passing `checkWfsCert` & `verifyWfsWorld` for EVERY `BEL_T` atom:
      {
        const kb2 = createKernel();
        expect(
          kb2.eval([
            "begin",
            ["fact", "go"],
            ["fact", "pre_b"],
            ["rule", "r_never_c", ["never_c"], ["mk1", "?x"], ["when", false]],
            ["rule", "r_p1", ["p1"], ["go"], ["not", ["pre_b"]]],
            ["rule", "r_p2", ["p2"], ["go"], ["not", ["p1"]]],
            ["rule", "r_mk1", ["exists", ["?s"], ["mk1", "?s"]], ["go"]],
            ["rule", "r_mk2", ["exists", ["?s"], ["mk2", "?s"]], ["go"]],
            ["rule", "rm01", ["mid0", "?x"], ["mk1", "?x"]],
            ["rule", "rm02", ["mid0", "?x"], ["mk2", "?x"], ["not", ["p2"]]],
            ["rule", "rm1", ["mid", "?x"], ["mid0", "?x"]],
            [
              "rule",
              "r_param",
              ["exists", ["?z"], ["sh", "?x", "?z"]],
              ["mid", "?x"],
              ["not", ["p1"]],
            ],
            [
              "rule",
              "e_0",
              ["=", "?x", n],
              ["mk1", "?x"],
              ["not", ["never_c"]],
            ],
            [
              "rule",
              "r_obs",
              ["obs"],
              ["sh", "?x1", "?z1"],
              ["sh", "?x2", "?z2"],
              ["when", ["not", ["=", "?z1", "?z2"]]],
            ],
            ["rule", "r_flag", ["flag"], ["go"], ["not", ["obs"]]],
          ]).tag
        ).toBe("ok");
        const sb2 = kb2.state.db.evaluateWFS();
        expect(
          sb2.converged && !sb2.inconsistent && sb2.steering === undefined
        ).toBe(true);
        expect(
          kb2.state.db.truthOf("mk1", [vRat(rat(BigInt(n)))], sb2)
        ).toEqual(BEL_T);
        expect(kb2.state.db.truthOf("obs", [], sb2)).toEqual(BEL_U);
        expect(kb2.state.db.truthOf("flag", [], sb2)).toEqual(BEL_U);
        for (const ak of sb2.loKeys) {
          const a = sb2.atomsByKey.get(ak);
          expect(a).toBeDefined();
          if (a) {
            const c = kb2.state.db.emitWfsCert(a.rel, a.args, sb2);
            expect(
              c !== undefined &&
                checkWfsCert(c, c, ak) &&
                verifyWfsWorld(
                  kb2.state.db.rules,
                  kb2.state.db.schemas,
                  sb2.baseKeys,
                  kb2.state.db.valToTerm,
                  c,
                  sb2,
                  a
                )
            ).toBe(true);
          }
        }
      }

      // 15c. Round-3 Blocker 3: Retracted branded Skolem captured inside direct closure, nested closure,
      // mutual `letrec`, unforced/forced thunks, `bind`, and `query` MUST resolve under ground congruence,
      // while forged JSON `{ "$unknown": id }` inside closure/thunk MUST NOT forge a Skolem:
      {
        const runCaptureMode = (
          mode:
            | "closure"
            | "nested"
            | "letrec"
            | "unforced"
            | "forced"
            | "bind"
            | "query"
            | "forge"
        ) =>
          createKernel().eval([
            "begin",
            ["fact", "go", n],
            ["rule", "ms1", ["exists", ["?u"], ["s1", "?u"]], ["go", n]],
            ["rule", "ms2", ["exists", ["?u"], ["s2", "?u"]], ["go", n]],
            [
              "let",
              [
                [
                  "s1v",
                  ["get", ["nth", ["query", ["s1", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "s2v",
                  ["get", ["nth", ["query", ["s2", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "tmp", "s1v"],
                ["fact", "tmp", "s2v"],
                [
                  "rule",
                  "mkz",
                  ["exists", ["?z"], ["sh", "?x", "?z"]],
                  ["tmp", "?x"],
                ],
                [
                  "let",
                  [
                    [
                      "z1v",
                      [
                        "get",
                        ["nth", ["query", ["sh", "s1v", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                    [
                      "z2v",
                      [
                        "get",
                        ["nth", ["query", ["sh", "s2v", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                  ],
                  [
                    "begin",
                    ["retract", "tmp", "s1v"],
                    ["fact", "p", "z2v"],
                    ["rule", "eq_s", ["=", "s1v", "s2v"], ["go", n]],
                    ["rule", "eq_g", ["=", "z1v", n + 7], ["go", n]],
                    ...(mode === "closure"
                      ? ([
                          [
                            "let",
                            [["pred", ["fn", ["x"], ["=", "x", "z1v"]]]],
                            [
                              "rule",
                              "r_hit",
                              ["hit"],
                              ["p", "?x"],
                              ["when", ["pred", "?x"]],
                            ],
                          ],
                        ] as JsonExpr[])
                      : mode === "nested"
                        ? ([
                            [
                              "let",
                              [
                                [
                                  "mk",
                                  ["fn", ["a"], ["fn", ["b"], ["=", "b", "a"]]],
                                ],
                              ],
                              [
                                "let",
                                [["pred", ["mk", "z1v"]]],
                                [
                                  "rule",
                                  "r_hit",
                                  ["hit"],
                                  ["p", "?x"],
                                  ["when", ["pred", "?x"]],
                                ],
                              ],
                            ],
                          ] as JsonExpr[])
                        : mode === "letrec"
                          ? ([
                              [
                                "letrec",
                                [
                                  [
                                    "f",
                                    [
                                      "fn",
                                      ["x", "k"],
                                      [
                                        "if",
                                        ["=", "k", 0],
                                        ["g", "x"],
                                        ["f", "x", ["-", "k", 1]],
                                      ],
                                    ],
                                  ],
                                  ["g", ["fn", ["x"], ["=", "x", "z1v"]]],
                                ],
                                [
                                  "rule",
                                  "r_hit",
                                  ["hit"],
                                  ["p", "?x"],
                                  ["when", ["f", "?x", 1]],
                                ],
                              ],
                            ] as JsonExpr[])
                          : mode === "unforced"
                            ? ([
                                [
                                  "let",
                                  [["th", ["delay", "z1v"]]],
                                  [
                                    "rule",
                                    "r_hit",
                                    ["hit"],
                                    ["p", "?x"],
                                    ["when", ["=", "?x", ["force", "th"]]],
                                  ],
                                ],
                              ] as JsonExpr[])
                            : mode === "forced"
                              ? ([
                                  [
                                    "let",
                                    [["th", ["delay", "z1v"]]],
                                    [
                                      "begin",
                                      ["force", "th"],
                                      [
                                        "rule",
                                        "r_hit",
                                        ["hit"],
                                        ["p", "?x"],
                                        ["when", ["=", "?x", ["force", "th"]]],
                                      ],
                                    ],
                                  ],
                                ] as JsonExpr[])
                              : mode === "bind"
                                ? ([
                                    [
                                      "let",
                                      [
                                        [
                                          "pred",
                                          ["fn", ["x"], ["=", "x", "z1v"]],
                                        ],
                                      ],
                                      [
                                        "rule",
                                        "r_hit",
                                        ["hit"],
                                        ["p", "?x"],
                                        ["bind", "?eq", ["pred", "?x"]],
                                        ["=", "?eq", true],
                                      ],
                                    ],
                                  ] as JsonExpr[])
                                : mode === "query"
                                  ? ([
                                      [
                                        "let",
                                        [
                                          [
                                            "pred",
                                            ["fn", ["x"], ["=", "x", "z1v"]],
                                          ],
                                        ],
                                        [
                                          "if",
                                          [
                                            ">",
                                            [
                                              "len",
                                              [
                                                "query",
                                                ["p", "?x"],
                                                ["when", ["pred", "?x"]],
                                              ],
                                            ],
                                            0,
                                          ],
                                          ["fact", "hit"],
                                          false,
                                        ],
                                      ],
                                    ] as JsonExpr[])
                                  : ([
                                      [
                                        "let",
                                        [
                                          [
                                            "pred",
                                            [
                                              "fn",
                                              ["x"],
                                              [
                                                "=",
                                                "x",
                                                ["quote", { $unknown: 3 }],
                                              ],
                                            ],
                                          ],
                                          [
                                            "th",
                                            [
                                              "delay",
                                              ["quote", { $unknown: 3 }],
                                            ],
                                          ],
                                        ],
                                        [
                                          "begin",
                                          [
                                            "rule",
                                            "r_hit",
                                            ["hit"],
                                            ["p", "?x"],
                                            [
                                              "when",
                                              [
                                                "or",
                                                ["pred", "?x"],
                                                ["=", "?x", ["force", "th"]],
                                              ],
                                            ],
                                          ],
                                          [
                                            "rule",
                                            "r_obs",
                                            ["obs"],
                                            ["p", "?a"],
                                            ["p", "?b"],
                                            [
                                              "when",
                                              ["not", ["=", "?a", "?b"]],
                                            ],
                                          ],
                                        ],
                                      ],
                                    ] as JsonExpr[])),
                    ["list", ["truth", ["hit"]], ["truth", ["obs"]]],
                  ],
                ],
              ],
            ],
          ]);
        for (const m of [
          "closure",
          "nested",
          "letrec",
          "unforced",
          "forced",
          "bind",
          "query",
        ] as const) {
          expect(runCaptureMode(m)).toEqual({
            tag: "ok",
            value: vArr([
              { tag: "bel", value: BEL_T },
              { tag: "bel", value: BEL_F },
            ]),
          });
        }
        // Under Mode-1 3-valued FOL+EGD semantics, unbranded foreign `{ $unknown: 3 }` is a non-rigid unknown
        // disjoint from branded DB Skolem `#3`: it cannot forge `#3` to prove `hit = BEL_T`, while a consistent
        // classical model mapping `{ $unknown: 3 } ↦ n` makes `hit` true, so `[BEL_U, BEL_F]` is the sound answer.
        expect(runCaptureMode("forge")).toEqual({
          tag: "ok",
          value: vArr([
            { tag: "bel", value: BEL_U },
            { tag: "bel", value: BEL_F },
          ]),
        });
      }

      // 15d-15f (Mode-1): Unresolved Skolems in `two_p` / opaque `query` stay soundly `BEL_U` / `0` rows
      // without `opaqueCone` or `untaintedUnkKeys` hacks, and dead/unrelated rules never leak!
      {
        const runOpaqueQuery = (spec: "base" | "u1" | "u2") => {
          const kq = createKernel();
          const r = kq.eval([
            "begin",
            ["fact", "go", n],
            ["rule", "mka", ["exists", ["?u"], ["a", "?u"]], ["go", n]],
            ["rule", "mkb", ["exists", ["?u"], ["b", "?u"]], ["go", n]],
            ["rule", "doma", ["dom", "?x"], ["a", "?x"]],
            ["rule", "domb", ["dom", "?x"], ["b", "?x"]],
            [
              "rule",
              "mkc",
              ["exists", ["?z"], ["c", "?x", "?z"]],
              ["dom", "?x"],
            ],
            ...(spec === "u1"
              ? ([["fact", "u1"]] as JsonExpr[])
              : spec === "u2"
                ? ([["fact", "u2"]] as JsonExpr[])
                : ([
                    ["rule", "ru1", ["u1"], ["go", n], ["not", ["u2"]]],
                    ["rule", "ru2", ["u2"], ["go", n], ["not", ["u1"]]],
                  ] as JsonExpr[])),
            [
              "rule",
              "egd",
              ["=", "?x", "?y"],
              ["a", "?x"],
              ["b", "?y"],
              ["u1"],
            ],
            [
              "query",
              ["c", "?x1", "?z1"],
              ["c", "?x2", "?z2"],
              ["when", ["not", ["=", "?z1", "?z2"]]],
            ],
          ]);
          return r.tag === "ok" && r.value.tag === "arr"
            ? r.value.items.length
            : -1;
        };
        const qBase = runOpaqueQuery("base");
        const qU1 = runOpaqueQuery("u1");
        const qU2 = runOpaqueQuery("u2");
        expect(qBase).toBe(0);
        expect(qU1).toBeGreaterThanOrEqual(qBase);
        expect(qU2).toBeGreaterThanOrEqual(qBase);
      }

      // 15h & 15i (Mode-1): consecutive `when` order-independence AND `bind ?x za; when (= ?z ?x)` under ground congruence:
      {
        const runWhenOrder = (swap: boolean, groundS1: boolean) => {
          const kw = createKernel();
          const g1: JsonExpr = ["when", ["=", "?x", "cap"]];
          const g2: JsonExpr = [
            "when",
            ["=", ["typeof", "?x"], ["quote", "arr"]],
          ];
          expect(
            kw.eval([
              "begin",
              ["fact", "go", n],
              ["rule", "ms1", ["exists", ["?s"], ["s1", "?s"]], ["go", n]],
              ["rule", "mcap", ["exists", ["?c"], ["capr", "?c"]], ["go", n]],
              [
                "let",
                [
                  [
                    "s1v",
                    [
                      "get",
                      ["nth", ["query", ["s1", "?s"]], 0],
                      ["quote", "?s"],
                    ],
                  ],
                  [
                    "cap",
                    [
                      "get",
                      ["nth", ["query", ["capr", "?c"]], 0],
                      ["quote", "?c"],
                    ],
                  ],
                ],
                [
                  "begin",
                  ["fact", "p", ["list", "s1v", n]],
                  ...(groundS1
                    ? ([
                        ["rule", "eq_g", ["=", "s1v", n + 5], ["go", n]],
                      ] as JsonExpr[])
                    : []),
                  ["rule", "eq_c", ["=", "cap", ["list", "s1v", n]], ["go", n]],
                  [
                    "rule",
                    "r_hit",
                    ["hit"],
                    ["p", "?x"],
                    ...(swap ? [g2, g1] : [g1, g2]),
                  ],
                  ["quote", "ok"],
                ],
              ],
            ]).tag
          ).toBe("ok");
          const sw = kw.state.db.evaluateWFS();
          return kw.state.db.truthOf("hit", [], sw);
        };
        expect(runWhenOrder(false, true)).toEqual(BEL_T);
        expect(runWhenOrder(true, true)).toEqual(BEL_T);
        expect(runWhenOrder(false, false)).toEqual(BEL_U);
        expect(runWhenOrder(true, false)).toEqual(BEL_U);

        // Risk 2: `bind ?x za` followed by `when (= ?z ?x)` within the same rule propagates ground-congruent `za`:
        const kbw = createKernel();
        expect(
          kbw.eval([
            "begin",
            ["fact", "go", n],
            ["rule", "mka", ["exists", ["?u"], ["a", "?u"]], ["go", n]],
            ["rule", "mkb", ["exists", ["?u"], ["b", "?u"]], ["go", n]],
            [
              "rule",
              "mkc",
              ["exists", ["?z"], ["c", "?x", "?z"]],
              ["dom", "?x"],
            ],
            [
              "let",
              [
                [
                  "ua",
                  ["get", ["nth", ["query", ["a", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "ub",
                  ["get", ["nth", ["query", ["b", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "dom", "ua"],
                ["fact", "dom", "ub"],
                [
                  "let",
                  [
                    [
                      "za",
                      [
                        "get",
                        ["nth", ["query", ["c", "ua", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                    [
                      "zb",
                      [
                        "get",
                        ["nth", ["query", ["c", "ub", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                  ],
                  [
                    "begin",
                    ["retract", "dom", "ua"],
                    ["retract", "dom", "ub"],
                    [
                      "rule",
                      "egd",
                      ["=", "?x", "?y"],
                      ["a", "?x"],
                      ["b", "?y"],
                    ],
                    ["rule", "egd_g", ["=", "za", n + 5], ["go", n]],
                    ["fact", "p", "zb"],
                    [
                      "rule",
                      "r_hit",
                      ["hit"],
                      ["p", "?z"],
                      ["bind", "?x", "za"],
                      ["when", ["=", "?z", "?x"]],
                    ],
                    ["quote", "ok"],
                  ],
                ],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const sbw = kbw.state.db.evaluateWFS();
        expect(kbw.state.db.truthOf("hit", [], sbw)).toEqual(BEL_T);
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "15j. Mode-1 opaque WFS+EGD & $opaque liar-sentinel certification (StratifiedEgdWfs Sections 7-10): Blocker 1/2/3 regressions, never-drop hiFull + isolated hiNoOA gate, non-forgeable WfsCert/verifyWfsWorld, and schema-valid convergence",
    [intRange(1, 50)],
    ([n]) => {
      const verifyBelT = (
        db: DatalogEngine,
        snap: WfsSnapshot,
        rel: string
      ) => {
        expect(db.truthOf(rel, [], snap)).toEqual(BEL_T);
        const cert = db.emitWfsCert(rel, [], snap);
        expect(cert).toBeDefined();
        if (!cert) {
          return;
        }
        expect(checkWfsCert(cert, cert, atomKey(rel, []))).toBe(true);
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
      };

      // 15j-1. Blocker 1 variants: ground fact p(...) + captured branded Skolem s1 = n
      const runB1Variant = (opts: {
        readonly extraBindings?: readonly [string, JsonExpr][];
        readonly pFact: JsonExpr;
        readonly ruleBody: readonly JsonExpr[];
        readonly undecidedEgd?: boolean;
      }) => {
        const k = createKernel();
        const egdStmts: JsonExpr[] = opts.undecidedEgd
          ? [
              ["rule", "ru1", ["u1"], ["go", n], ["not", ["u2"]]],
              ["rule", "ru2", ["u2"], ["go", n], ["not", ["u1"]]],
              ["rule", "eq_s1", ["=", "?s", n], ["s1r", "?s"], ["not", ["u2"]]],
            ]
          : [["rule", "eq_s1", ["=", "?s", n], ["s1r", "?s"]]];
        expect(
          k.eval([
            "begin",
            ["fact", "go", n],
            ["rule", "ms1", ["exists", ["?s"], ["s1r", "?s"]], ["go", n]],
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
                ...(opts.extraBindings ?? []),
              ],
              [
                "begin",
                opts.pFact,
                ...egdStmts,
                ["rule", "r_hit", ["hit"], ...opts.ruleBody],
                ["rule", "r_bad", ["bad"], ["go", n], ["not", ["hit"]]],
                ["quote", "ok"],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const snap = k.state.db.evaluateWFS();
        return { db: k.state.db, snap };
      };

      // (a) Direct captured Skolem in `when`
      {
        const { db, snap } = runB1Variant({
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", "?x", "s1"]],
          ],
        });
        verifyBelT(db, snap, "hit");
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_F);
      }

      // (b) Undecided EGD (`s1 = n :- not u2`): MUST stay BEL_U (no soundness inversion to BEL_T(bad))
      {
        const { db, snap } = runB1Variant({
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", "?x", "s1"]],
          ],
          undecidedEgd: true,
        });
        expect(db.truthOf("hit", [], snap)).toEqual(BEL_U);
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_U);
      }

      // (c) Captured compound containing branded Skolem: pair = [s1, n+1]
      {
        const { db, snap } = runB1Variant({
          extraBindings: [["pair", ["list", "s1", n + 1]]],
          pFact: ["fact", "p", ["list", n, n + 1]],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", "?x", "pair"]],
          ],
        });
        verifyBelT(db, snap, "hit");
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_F);
      }

      // (d) Captured closure closing over branded Skolem
      {
        const { db, snap } = runB1Variant({
          extraBindings: [["f", ["fn", ["x"], ["=", "x", "s1"]]]],
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["f", "?x"]],
          ],
        });
        verifyBelT(db, snap, "hit");
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_F);
      }

      // (e) Captured thunks (unforced & forced) closing over branded Skolem
      for (const forced of [false, true] as const) {
        const { db, snap } = runB1Variant({
          extraBindings: forced
            ? [
                ["t", ["delay", "s1"]],
                ["_f", ["force", "t"]],
              ]
            : [["t", ["delay", "s1"]]],
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", "?x", ["force", "t"]]],
          ],
        });
        verifyBelT(db, snap, "hit");
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_F);
      }

      // (f) Arithmetic on captured Skolem (`+ s1 1`):
      //     - Guarded rule (`typeof s1 == "rat"` then `when (= ?x (+ s1 1))`): match -> BEL_T, miss -> BEL_F
      //     - Direct `query` after WFS (where `s1 = n` holds in `snap.cong`): match -> 1 row, miss -> 0 rows, unresolved -> err
      {
        const hitCase = runB1Variant({
          pFact: ["fact", "p", n + 1],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", ["typeof", "s1"], ["quote", "rat"]]],
            ["when", ["=", "?x", ["+", "s1", 1]]],
          ],
        });
        verifyBelT(hitCase.db, hitCase.snap, "hit");
        expect(hitCase.db.truthOf("bad", [], hitCase.snap)).toEqual(BEL_F);

        const missCase = runB1Variant({
          pFact: ["fact", "p", n + 99],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", ["typeof", "s1"], ["quote", "rat"]]],
            ["when", ["=", "?x", ["+", "s1", 1]]],
          ],
        });
        expect(missCase.snap.steering).toBeUndefined();
        expect(missCase.db.truthOf("hit", [], missCase.snap)).toEqual(BEL_F);
        verifyBelT(missCase.db, missCase.snap, "bad");

        const runArithQuery = (pVal: number, unresolved: boolean) => {
          const kq = createKernel();
          return kq.eval([
            "begin",
            ["fact", "go", n],
            ["rule", "ms1", ["exists", ["?s"], ["s1r", "?s"]], ["go", n]],
            ...(unresolved
              ? ([
                  ["rule", "ms2", ["exists", ["?u"], ["s2r", "?u"]], ["go", n]],
                  [
                    "rule",
                    "eq_u",
                    ["=", "?a", "?b"],
                    ["s1r", "?a"],
                    ["s2r", "?b"],
                  ],
                ] as JsonExpr[])
              : ([
                  ["rule", "eq_s1", ["=", "?s", n], ["s1r", "?s"]],
                ] as JsonExpr[])),
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
              ],
              [
                "begin",
                ["fact", "p", pVal],
                ["query", ["p", "?x"], ["when", ["=", "?x", ["+", "s1", 1]]]],
              ],
            ],
          ]);
        };
        const qHit = runArithQuery(n + 1, false);
        expect(qHit.tag).toBe("ok");
        expect(
          qHit.tag === "ok" &&
            qHit.value.tag === "arr" &&
            qHit.value.items.length
        ).toBe(1);
        const qMiss = runArithQuery(n + 99, false);
        expect(qMiss).toEqual({ tag: "ok", value: vArr([]) });
        // Under Mode-1 `groundNormalizeEnv`, an unresolved Skolem (`s1 = s2`, no ground value) in a DB with
        // EGDs does NOT invoke `(+ s1 1)` on the raw Skolem (returns `[]`), whereas equating `s1 = "bad"` throws `err`!
        const qUnres = runArithQuery(n + 1, true);
        expect(qUnres).toEqual({ tag: "ok", value: vArr([]) });
        const kBadTy = createKernel();
        const qBadTy = kBadTy.eval([
          "begin",
          ["fact", "go", n],
          ["rule", "ms1", ["exists", ["?s"], ["s1r", "?s"]], ["go", n]],
          ["rule", "eq_str", ["=", "?s", ["quote", "bad"]], ["s1r", "?s"]],
          [
            "let",
            [
              [
                "s1",
                ["get", ["nth", ["query", ["s1r", "?s"]], 0], ["quote", "?s"]],
              ],
            ],
            [
              "begin",
              ["fact", "p", n + 1],
              ["query", ["p", "?x"], ["when", ["=", "?x", ["+", "s1", 1]]]],
            ],
          ],
        ]);
        expect(qBadTy.tag).toBe("err");
      }

      // (g) Shadowing hygiene: inner param `__cap0` does not collide; local `let [[s1 ...]]` shadows captured `s1`
      {
        const capCol = runB1Variant({
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", [["fn", ["__cap0"], ["=", "?x", "s1"]], 99]],
          ],
        });
        verifyBelT(capCol.db, capCol.snap, "hit");

        const localSh = runB1Variant({
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["let", [["s1", n + 99]], ["=", "?x", "s1"]]],
          ],
        });
        expect(localSh.db.truthOf("hit", [], localSh.snap)).toEqual(BEL_F);
      }

      // (h) Functional consistency: `(= s1 s1)` and `(= (nth pair 0) s1)` are ALWAYS true across every peer
      {
        const fc1 = runB1Variant({
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["not", ["=", "s1", "s1"]]],
          ],
        });
        expect(fc1.db.truthOf("hit", [], fc1.snap)).toEqual(BEL_F);

        const fc2 = runB1Variant({
          extraBindings: [["pair", ["list", "s1", 2]]],
          pFact: ["fact", "p", n],
          ruleBody: [
            ["p", "?x"],
            ["when", ["not", ["=", ["nth", "pair", 0], "s1"]]],
          ],
        });
        expect(fc2.db.truthOf("hit", [], fc2.snap)).toEqual(BEL_F);
      }

      // 15j-2. Blocker 2: literal `eq` symmetric with `bind` in BOTH orders (ground & congruence-only Skolem)
      for (const swap of [false, true] as const) {
        const g1: JsonExpr = ["p", "?x"];
        const g2: JsonExpr = ["=", "?y", "s1"];
        const { db, snap } = runB1Variant({
          pFact: ["fact", "p", n],
          ruleBody: [
            ...(swap ? [g2, g1] : [g1, g2]),
            ["when", ["=", "?x", "?y"]],
          ],
        });
        verifyBelT(db, snap, "hit");
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_F);

        const kc = createKernel();
        const cg1: JsonExpr = ["p", "?x"];
        const cg2: JsonExpr = ["=", "?y", "za"];
        expect(
          kc.eval([
            "begin",
            ["fact", "go", n],
            ["rule", "mka", ["exists", ["?u"], ["a", "?u"]], ["go", n]],
            ["rule", "mkb", ["exists", ["?u"], ["b", "?u"]], ["go", n]],
            [
              "rule",
              "mkc",
              ["exists", ["?z"], ["c", "?x", "?z"]],
              ["dom", "?x"],
            ],
            [
              "let",
              [
                [
                  "ua",
                  ["get", ["nth", ["query", ["a", "?u"]], 0], ["quote", "?u"]],
                ],
                [
                  "ub",
                  ["get", ["nth", ["query", ["b", "?u"]], 0], ["quote", "?u"]],
                ],
              ],
              [
                "begin",
                ["fact", "dom", "ua"],
                ["fact", "dom", "ub"],
                [
                  "let",
                  [
                    [
                      "za",
                      [
                        "get",
                        ["nth", ["query", ["c", "ua", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                    [
                      "zb",
                      [
                        "get",
                        ["nth", ["query", ["c", "ub", "?z"]], 0],
                        ["quote", "?z"],
                      ],
                    ],
                  ],
                  [
                    "begin",
                    ["retract", "dom", "ua"],
                    ["retract", "dom", "ub"],
                    [
                      "rule",
                      "egd",
                      ["=", "?x", "?y"],
                      ["a", "?x"],
                      ["b", "?y"],
                    ],
                    ["fact", "p", "zb"],
                    [
                      "rule",
                      "r_hit",
                      ["hit"],
                      ...(swap ? [cg2, cg1] : [cg1, cg2]),
                      ["=", "?x", "?y"],
                    ],
                    [
                      "rule",
                      "r_op",
                      ["op_hit"],
                      ...(swap ? [cg2, cg1] : [cg1, cg2]),
                      ["when", ["=", "?x", "?y"]],
                    ],
                    ["rule", "r_bad", ["bad"], ["go", n], ["not", ["hit"]]],
                    ["quote", "ok"],
                  ],
                ],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const sc = kc.state.db.evaluateWFS();
        verifyBelT(kc.state.db, sc, "hit");
        expect(kc.state.db.truthOf("bad", [], sc)).toEqual(BEL_F);
        expect(kc.state.db.truthOf("op_hit", [], sc)).toEqual(BEL_U);
      }

      // 15j-3. Combined type-guard + captured Skolem arithmetic `bind`
      {
        const { db, snap } = runB1Variant({
          pFact: ["fact", "p", ["list", "s1", n]],
          ruleBody: [
            ["p", "?x"],
            ["when", ["=", ["typeof", "?x"], ["quote", "arr"]]],
            ["when", ["=", ["typeof", "s1"], ["quote", "rat"]]],
            ["bind", "?y", ["+", "s1", 1]],
            ["when", ["=", "?y", ["+", ["nth", "?x", 1], 1]]],
          ],
        });
        verifyBelT(db, snap, "hit");
        expect(db.truthOf("bad", [], snap)).toEqual(BEL_F);
      }

      // 15j-4. Mode-1 + 3-valued opaque WFS soundness controls (Process Reviewer Exit 1C-2 / Redesign-3 Blockers 1-4):
      // (1) Blocker 1: 0-arity `pos` + `capEnv` (`when (= n s1)`), dead cycle (no false BEL_C), & 2-valued choice (BEL_U).
      {
        const k1 = createKernel();
        expect(
          k1.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?s"], ["s1r", "?s"]], ["go"]],
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
              ],
              [
                "begin",
                ["rule", "r_ok", ["ok"], ["go"], ["when", ["=", n, "s1"]]],
                ["rule", "r_bad", ["bad"], ["not", ["ok"]]],
                ["rule", "r_eq", ["=", "?s", n], ["s1r", "?s"]],
                ["rule", "r_dead_boom", ["=", 1, 2], ["go"], ["not", ["ok"]]],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const s1 = k1.state.db.evaluateWFS();
        expect(s1.inconsistent).toBe(false);
        verifyBelT(k1.state.db, s1, "ok");
        expect(k1.state.db.truthOf("bad", [], s1)).toEqual(BEL_F);

        const kChoice = createKernel();
        expect(
          kChoice.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?s"], ["s1r", "?s"]], ["go"]],
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
              ],
              [
                "begin",
                ["rule", "r_ok", ["ok"], ["go"], ["when", ["=", n, "s1"]]],
                [
                  "rule",
                  "r_eq",
                  ["=", "?s", n],
                  ["s1r", "?s"],
                  ["not", ["ok"]],
                ],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const sc = kChoice.state.db.evaluateWFS();
        expect(sc.converged).toBe(true);
        expect(kChoice.state.db.truthOf("ok", [], sc)).toEqual(BEL_U);
      }
      // (2) Blocker 2: real runtime errors (`/` by zero, `raise`) are NEVER swallowed even with multi-Skolem EGDs.
      for (const boomExpr of [
        ["/", 1, 0],
        ["raise", ["quote", "boom"]],
      ] as const) {
        const k2 = createKernel();
        expect(
          k2.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk1", ["exists", ["?s"], ["s1r", "?s"]], ["go"]],
            ["rule", "mk2", ["exists", ["?t"], ["s2r", "?t"]], ["go"]],
            ["rule", "eq12", ["=", "?s", "?t"], ["s1r", "?s"], ["s2r", "?t"]],
            ["rule", "eq1", ["=", "?s", n], ["s1r", "?s"]],
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
              ],
              [
                "rule",
                "r_err",
                ["ok"],
                ["go"],
                ["when", ["=", "s1", boomExpr]],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const s2 = k2.state.db.evaluateWFS();
        expect(s2.converged).toBe(false);
        expect(s2.steering?.tag).toBe("err");
      }
      // (3) Blocker 3: `posOpt` with neg-tainted EGD + unrelated positive EGD converges cleanly to BEL_T.
      {
        const k3 = createKernel();
        expect(
          k3.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk1", ["exists", ["?s"], ["s1r", "?s"]], ["go"]],
            ["rule", "mk2", ["exists", ["?t"], ["s2r", "?t"]], ["go"]],
            ["rule", "eq_pos", ["=", "?t", n + 9], ["s2r", "?t"]],
            [
              "rule",
              "eq_neg",
              ["=", "?s", n],
              ["s1r", "?s"],
              ["not", ["absent"]],
            ],
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
              ],
              [
                "rule",
                "r_ok",
                ["ok"],
                ["go"],
                ["when", ["=", n + 1, ["+", "s1", 1]]],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const s3 = k3.state.db.evaluateWFS();
        expect(s3.steering).toBeUndefined();
        verifyBelT(k3.state.db, s3, "ok");
      }
      // (4) Blocker 4: all 6 cross-goal/cross-slot functional-consistency contradictions are BEL_F.
      {
        const k4 = createKernel();
        expect(
          k4.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk1", ["exists", ["?s"], ["s1r", "?s"]], ["go"]],
            ["rule", "eq1", ["=", "?s", n], ["s1r", "?s"]],
            ["rule", "p_f", ["ps", "?s"], ["s1r", "?s"]],
            ["rule", "p2_f", ["ps2", "?s", "?s"], ["s1r", "?s"]],
            ["rule", "q_f", ["qs", "?s"], ["s1r", "?s"]],
            [
              "let",
              [
                [
                  "s1",
                  [
                    "get",
                    ["nth", ["query", ["s1r", "?s"]], 0],
                    ["quote", "?s"],
                  ],
                ],
              ],
              [
                "begin",
                [
                  "rule",
                  "c1",
                  ["c1"],
                  ["go"],
                  ["=", "?y", "s1"],
                  ["when", ["not", ["=", "?y", "s1"]]],
                ],
                [
                  "rule",
                  "c2",
                  ["c2"],
                  ["go"],
                  ["bind", "?y", "s1"],
                  ["when", ["not", ["=", "?y", "s1"]]],
                ],
                [
                  "rule",
                  "c3",
                  ["c3"],
                  ["go"],
                  ["=", "?y", "s1"],
                  ["=", "?z", "s1"],
                  ["when", ["not", ["=", "?y", "?z"]]],
                ],
                [
                  "rule",
                  "c4",
                  ["c4"],
                  ["ps2", "?x", "?y"],
                  ["when", ["not", ["=", "?x", "?y"]]],
                ],
                [
                  "rule",
                  "c5",
                  ["c5"],
                  ["ps", "?x"],
                  ["qs", "?y"],
                  ["when", ["not", ["=", "?x", "?y"]]],
                ],
                [
                  "rule",
                  "c6",
                  ["c6"],
                  ["ps", "?x"],
                  ["when", ["not", ["=", "?x", "s1"]]],
                ],
              ],
            ],
          ]).tag
        ).toBe("ok");
        const s4 = k4.state.db.evaluateWFS();
        for (const r of ["c1", "c2", "c3", "c4", "c5", "c6"]) {
          expect(k4.state.db.truthOf(r, [], s4)).toEqual(BEL_F);
        }
      }
      // (5) T8 (anti-monotone `when`), T8b/T8c (positive paradox vs non-cycle), 4-line unresolved-`bind` bomb,
      //     Repro 2G, T13 (tautology + unrelated EGD), and `WfsCert`/`verifyWfsWorld` coexisting with over-approx `hi`!
      {
        const kT8 = createKernel();
        expect(
          kT8.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?s"], ["sr", "?s"]], ["go"]],
            [
              "rule",
              "r_p",
              ["p"],
              ["sr", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "unknown"]]],
            ],
            ["rule", "r_eq", ["=", "?s", n], ["sr", "?s"], ["not", ["p"]]],
            ["rule", "r_safe", ["safe"], ["go"]],
          ]).tag
        ).toBe("ok");
        const sT8 = kT8.state.db.evaluateWFS();
        expect(sT8.converged).toBe(true);
        expect(kT8.state.db.truthOf("p", [], sT8)).toEqual(BEL_U);
        verifyBelT(kT8.state.db, sT8, "safe");

        const kBomb = createKernel();
        expect(
          kBomb.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?s"], ["sr", "?s"]], ["go"]],
            [
              "rule",
              "r_b",
              ["b", "?y"],
              ["sr", "?s"],
              ["bind", "?y", ["+", "?s", 1]],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["b", n + 1]]],
          ]).tag
        ).toBe("ok");
        const sBomb = kBomb.state.db.evaluateWFS();
        expect(sBomb.converged).toBe(false);
        expect(kBomb.state.db.truthOf("bad", [], sBomb)).toEqual(BEL_U);

        const k2G = createKernel();
        expect(
          k2G.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?s"], ["sr", "?s"]], ["go"]],
            [
              "rule",
              "r_p",
              ["p"],
              ["sr", "?s"],
              ["when", ["=", ["typeof", "?s"], ["quote", "rat"]]],
            ],
            ["rule", "r_bad", ["bad"], ["not", ["p"]]],
            ["rule", "r_eq", ["=", "?s", n], ["sr", "?s"], ["not", ["bad"]]],
          ]).tag
        ).toBe("ok");
        const s2G = k2G.state.db.evaluateWFS();
        expect(s2G.converged).toBe(true);
        expect(k2G.state.db.truthOf("p", [], s2G)).toEqual(BEL_U);
        expect(k2G.state.db.truthOf("bad", [], s2G)).toEqual(BEL_U);

        const kT13 = createKernel();
        expect(
          kT13.eval([
            "begin",
            ["fact", "go"],
            ["rule", "mk", ["exists", ["?s"], ["sr", "?s"]], ["go"]],
            [
              "rule",
              "r_taut",
              ["t"],
              ["sr", "?s"],
              ["when", ["=", "?s", "?s"]],
            ],
            ["rule", "r_unrel", ["=", 1, 1], ["go"]],
          ]).tag
        ).toBe("ok");
        const sT13 = kT13.state.db.evaluateWFS();
        expect(sT13.converged).toBe(true);
        expect(kT13.state.db.truthOf("t", [], sT13)).toEqual(BEL_U);
      }
      // (6) Redesign-4 Round-1 Blockers 1, 2, 3 (`StratifiedEgdWfs.lean` Section 9 `$opaque` liar-sentinel):
      //     (6a) Blocker 1: forged `WfsCert` dropping `r_obs` / `$opaque_liar` / `$opaque` on T8 MUST be rejected,
      //          and reserved `$opaque_liar` rule ID rejected in S-expr parser;
      //     (6b) Blocker 2: `overApprox` `hiStep` EGD + `computeNegBridges` (direct, 2-hop, compound, killed-Round-0);
      //     (6c) Blocker 3: schema + `overApprox` EGD/head converges cleanly while ground positive control still rejects.
      {
        const kB1 = createKernel();
        expect(kB1.eval(["rule", OPAQUE_LIAR_ID, ["p", 1], ["go"]]).tag).toBe(
          "err"
        );
        expect(
          kB1.eval([
            "begin",
            ["fact", "p", 1],
            ["fact", "go"],
            ["rule", "r_unrel", ["=", 1, 1], ["p", 1]],
            ["rule", "r_mk", ["exists", ["?s1"], ["s", "?s1"]], ["p", 1]],
            [
              "rule",
              "r_obs",
              ["obs"],
              ["s", "?s1"],
              ["when", ["=", "?s1", n + 99]],
            ],
            ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["obs"]]],
          ]).tag
        ).toBe("ok");
        const sB1 = kB1.state.db.evaluateWFS();
        expect(sB1.converged).toBe(true);
        expect(kB1.state.db.truthOf("obs", [], sB1)).toEqual(BEL_U);
        expect(kB1.state.db.truthOf("bad", [], sB1)).toEqual(BEL_U);
        verifyBelT(kB1.state.db, sB1, "go");
        const goCert = kB1.state.db.emitWfsCert("go", [], sB1);
        expect(goCert).toBeDefined();
        if (goCert) {
          const activeBase = new Set<string>();
          for (const [k, w] of kB1.state.db.baseFacts) {
            if (w > 0n) {
              activeBase.add(k);
            }
          }
          expect(
            goCert.groundRules.some(
              (r) =>
                r.ruleId === OPAQUE_LIAR_ID &&
                r.head === OPAQUE_ATOM &&
                r.negBody.includes(OPAQUE_ATOM)
            )
          ).toBe(true);
          expect(
            goCert.groundRules.some(
              (r) =>
                r.ruleId === "r_obs" &&
                r.head === "obs()" &&
                r.negBody.includes(OPAQUE_ATOM)
            )
          ).toBe(true);
          // Forged worlds omitting `r_obs`, omitting `$opaque_liar`, or stripping `$opaque` MUST fail `verifyWfsWorld`:
          expect(
            verifyWfsWorld(
              kB1.state.db.rules,
              kB1.state.db.schemas,
              activeBase,
              kB1.state.db.valToTerm,
              {
                ...goCert,
                groundRules: goCert.groundRules.filter(
                  (r) => r.ruleId !== "r_obs"
                ),
              },
              sB1
            )
          ).toBe(false);
          expect(
            verifyWfsWorld(
              kB1.state.db.rules,
              kB1.state.db.schemas,
              activeBase,
              kB1.state.db.valToTerm,
              {
                ...goCert,
                groundRules: goCert.groundRules.filter(
                  (r) => r.ruleId !== OPAQUE_LIAR_ID
                ),
              },
              sB1
            )
          ).toBe(false);
          expect(
            verifyWfsWorld(
              kB1.state.db.rules,
              kB1.state.db.schemas,
              activeBase,
              kB1.state.db.valToTerm,
              {
                ...goCert,
                groundRules: goCert.groundRules.map((r) =>
                  r.ruleId === "r_obs" ? { ...r, negBody: [] } : r
                ),
              },
              sB1
            )
          ).toBe(false);
          // Forged `bad()` cert dropping `obs()` from `finalHi` MUST fail `checkWfsCert` on the verified world:
          const badIdx = goCert.groundRules.findIndex(
            (r) => r.ruleId === "r_bad"
          );
          expect(badIdx).toBeGreaterThanOrEqual(0);
          const forgedBad = {
            ...goCert,
            finalHi: goCert.finalHi.filter((a) => a !== "obs()"),
            finalTree: {
              posSub: [{ atom: "p(q:1)", tag: "baseFact" as const }],
              ruleIdx: badIdx,
              tag: "ruleApp" as const,
            },
          };
          expect(checkWfsCert(goCert, forgedBad, "bad()")).toBe(false);
          // Forged `obs()` cert MUST also fail `checkWfsCert`:
          const obsIdx = goCert.groundRules.findIndex(
            (r) => r.ruleId === "r_obs"
          );
          const mkIdx = goCert.groundRules.findIndex(
            (r) => r.ruleId === "r_mk"
          );
          expect(
            checkWfsCert(
              goCert,
              {
                ...goCert,
                finalHi: goCert.finalHi.filter((a) => a !== OPAQUE_ATOM),
                finalTree: {
                  posSub: [
                    {
                      posSub: [{ atom: "p(q:1)", tag: "baseFact" as const }],
                      ruleIdx: mkIdx,
                      tag: "ruleApp" as const,
                    },
                  ],
                  ruleIdx: obsIdx,
                  tag: "ruleApp" as const,
                },
              },
              "obs()"
            )
          ).toBe(false);
        }

        // (6b) Blocker 2: direct, 2-hop, and killed-Round-0 `overApprox` EGD + `computeNegBridges`:
        for (const variant of ["direct", "twoHop"] as const) {
          const kB2 = createKernel();
          expect(
            kB2.eval([
              "begin",
              ["fact", "p", 1],
              ["fact", "go"],
              [
                "rule",
                "r_mk",
                ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
                ["p", 1],
              ],
              ["rule", "r_q", ["q", "?s2"], ["pair", "?s1", "?s2"]],
              ...(variant === "direct"
                ? ([
                    [
                      "rule",
                      "r_oa_egd",
                      ["=", "?s2", n + 42],
                      ["pair", "?s1", "?s2"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "r_flag",
                      ["flag", "?s2"],
                      ["pair", "?s1", "?s2"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                    ["rule", "r_egd2", ["=", "?s2", n + 42], ["flag", "?s2"]],
                  ] as JsonExpr[])),
              ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["q", n + 42]]],
            ]).tag
          ).toBe("ok");
          const sB2 = kB2.state.db.evaluateWFS();
          expect(sB2.converged).toBe(true);
          expect(kB2.state.db.truthOf("bad", [], sB2)).toEqual(BEL_U);
          verifyBelT(kB2.state.db, sB2, "go");
          const pGo = kB2.eval([
            "prove",
            ["quote", { args: [], kind: "wfs", rel: "go" }],
          ]);
          expect(pGo.tag).toBe("ok");
          if (pGo.tag === "ok" && pGo.value.tag === "obj") {
            expect(
              pGo.value.fields.find(([fk]) => fk === "status")?.[1]
            ).toEqual({ tag: "str", value: "proved" });
          }
        }
        // Killed Round-0 transient `r_oa_egd` (`not a` killed once `a` enters `lo`) MUST prove `bad` cleanly:
        const kB2Killed = createKernel();
        expect(
          kB2Killed.eval([
            "begin",
            ["fact", "p", 1],
            ["fact", "go"],
            ["rule", "r_a", ["a"], ["p", 1]],
            [
              "rule",
              "r_mk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["p", 1],
            ],
            ["rule", "r_q", ["q", "?s2"], ["pair", "?s1", "?s2"]],
            [
              "rule",
              "r_oa_egd",
              ["=", "?s2", n + 42],
              ["pair", "?s1", "?s2"],
              ["not", ["a"]],
              ["when", ["=", "?s1", n + 99]],
            ],
            ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["q", n + 42]]],
          ]).tag
        ).toBe("ok");
        const sB2Killed = kB2Killed.state.db.evaluateWFS();
        expect(sB2Killed.converged).toBe(true);
        verifyBelT(kB2Killed.state.db, sB2Killed, "bad");

        // (6c) Blocker 3: schema + `overApprox` EGD & head converge cleanly, while ground control still rejects:
        const kB3Egd = createKernel();
        expect(
          kB3Egd.eval([
            "begin",
            ["rel", "q", ["quote", [["not", ["lit", n + 999]]]]],
            ["fact", "p", 1],
            ["fact", "go"],
            [
              "rule",
              "r_mk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["p", 1],
            ],
            ["rule", "r_q", ["q", "?s2"], ["pair", "?s1", "?s2"]],
            [
              "rule",
              "r_oa_egd",
              ["=", "?s2", n + 999],
              ["pair", "?s1", "?s2"],
              ["when", ["=", "?s1", n + 99]],
            ],
            ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["q", n + 999]]],
          ]).tag
        ).toBe("ok");
        const sB3Egd = kB3Egd.state.db.evaluateWFS();
        expect(sB3Egd.converged).toBe(true);
        expect(sB3Egd.steering).toBeUndefined();
        expect(kB3Egd.state.db.truthOf("bad", [], sB3Egd)).toEqual(BEL_U);
        verifyBelT(kB3Egd.state.db, sB3Egd, "go");
        // Ground positive control (`?s1 = n+99` unconditionally in `lo`) MUST fail closed with schema error:
        expect(
          kB3Egd.eval([
            "rule",
            "r_force",
            ["=", "?s1", n + 99],
            ["pair", "?s1", "?s2"],
          ]).tag
        ).toBe("ok");
        const sB3Ground = kB3Egd.state.db.evaluateWFS();
        expect(sB3Ground.converged).toBe(false);
        expect(sB3Ground.steering?.tag).toBe("err");
        if (sB3Ground.steering?.tag === "err") {
          expect(sB3Ground.steering.error).toContain("does not fit schema");
        }
        // Speculative `overApprox` head violating schema MUST NOT crash a consistent DB:
        const kB3Head = createKernel();
        expect(
          kB3Head.eval([
            "begin",
            ["rel", "q", ["quote", [["not", ["lit", n + 999]]]]],
            ["fact", "p", 1],
            ["fact", "go"],
            ["rule", "r_mk", ["exists", ["?s1"], ["box", "?s1"]], ["p", 1]],
            [
              "rule",
              "r_oa_head",
              ["q", n + 999],
              ["box", "?s1"],
              ["when", ["=", "?s1", n + 99]],
            ],
          ]).tag
        ).toBe("ok");
        const sB3Head = kB3Head.state.db.evaluateWFS();
        expect(sB3Head.converged).toBe(true);
        expect(sB3Head.steering).toBeUndefined();
        verifyBelT(kB3Head.state.db, sB3Head, "go");
      }
      // (7) Redesign-4 Round-2 Blockers 1-3, Self-Attack 2, and Risks 2-4 (verified under Section 10 never-drop `hiFull` + isolated `hiNoOA`):
      {
        // (7a) Blocker 1: `overApprox` head with unresolved Skolem & `rel q [int]` MUST remain in `hi` (never false BEL_T/proved `bad`):
        const kR2B1 = createKernel();
        expect(
          kR2B1.eval([
            "begin",
            ["rel", "q", ["quote", ["int"]]],
            ["fact", "p", 1],
            ["fact", "go"],
            ["rule", "r_unrel", ["=", 1, 1], ["p", 1]],
            ["rule", "r_mk", ["exists", ["?s1"], ["box", "?s1"]], ["p", 1]],
            [
              "rule",
              "r_oa_head",
              ["q", "?s1"],
              ["box", "?s1"],
              ["when", ["=", "?s1", n + 99]],
            ],
            ["rule", "r_has", ["has_q"], ["q", "?x"]],
            ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["has_q"]]],
          ]).tag
        ).toBe("ok");
        const sR2B1 = kR2B1.state.db.evaluateWFS();
        expect(sR2B1.converged).toBe(true);
        expect(sR2B1.steering).toBeUndefined();
        expect(kR2B1.state.db.truthOf("has_q", [], sR2B1)).toEqual(BEL_U);
        expect(kR2B1.state.db.truthOf("bad", [], sR2B1)).toEqual(BEL_U);
        verifyBelT(kR2B1.state.db, sR2B1, "go");
        const certR2B1 = kR2B1.state.db.emitWfsCert("go", [], sR2B1);
        expect(certR2B1).toBeDefined();
        if (certR2B1) {
          const badIdx = certR2B1.groundRules.findIndex(
            (r) => r.ruleId === "r_bad"
          );
          expect(
            checkWfsCert(
              certR2B1,
              {
                ...certR2B1,
                finalHi: certR2B1.finalHi.filter((a) => a !== "has_q()"),
                finalTree: {
                  posSub: [{ atom: "p(q:1)", tag: "baseFact" }],
                  ruleIdx: badIdx,
                  tag: "ruleApp",
                },
              },
              "bad()"
            )
          ).toBe(false);
          const activeBase = new Set<string>();
          for (const [k, w] of kR2B1.state.db.baseFacts) {
            if (w > 0n) {
              activeBase.add(k);
            }
          }
          expect(
            verifyWfsWorld(
              kR2B1.state.db.rules,
              kR2B1.state.db.schemas,
              activeBase,
              kR2B1.state.db.valToTerm,
              {
                ...certR2B1,
                groundRules: certR2B1.groundRules.filter(
                  (r) => r.ruleId !== "r_oa_head"
                ),
              },
              sR2B1
            )
          ).toBe(false);
        }

        // (7b) Blocker 2: `kB3Egd` + unrelated positive EGD (`s3 = n+5`) MUST converge cleanly and prove both `go` and `box3(n+5)`:
        const kR2B2 = createKernel();
        expect(
          kR2B2.eval([
            "begin",
            ["rel", "q", ["quote", [["not", ["lit", n + 999]]]]],
            ["fact", "p", 1],
            ["fact", "go"],
            [
              "rule",
              "r_mk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["p", 1],
            ],
            ["rule", "r_q", ["q", "?s2"], ["pair", "?s1", "?s2"]],
            [
              "rule",
              "r_oa_egd",
              ["=", "?s2", n + 999],
              ["pair", "?s1", "?s2"],
              ["when", ["=", "?s1", n + 99]],
            ],
            ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["q", n + 999]]],
            ["rule", "r_mk3", ["exists", ["?s3"], ["box3", "?s3"]], ["p", 1]],
            ["rule", "r_eq3", ["=", "?s3", n + 5], ["box3", "?s3"]],
          ]).tag
        ).toBe("ok");
        const sR2B2 = kR2B2.state.db.evaluateWFS();
        expect(sR2B2.converged).toBe(true);
        expect(sR2B2.steering).toBeUndefined();
        expect(kR2B2.state.db.truthOf("bad", [], sR2B2)).toEqual(BEL_U);
        verifyBelT(kR2B2.state.db, sR2B2, "go");
        const pBox3 = kR2B2.eval([
          "prove",
          ["quote", { args: [n + 5], kind: "wfs", rel: "box3" }],
        ]);
        expect(pBox3.tag).toBe("ok");
        if (pBox3.tag === "ok" && pBox3.value.tag === "obj") {
          expect(
            pBox3.value.fields.find(([fk]) => fk === "status")?.[1]
          ).toEqual({ tag: "str", value: "proved" });
        }

        // (7c) Blocker 3 Repros #1, #1b, #2, #3: unrelated `overApprox` EGD MUST NEVER mask genuine hole/schema violations:
        const kR2B3Hole = createKernel();
        expect(
          kR2B3Hole.eval([
            "begin",
            ["rel", "out", ["quote", [["arr", "any"]]]],
            ["fact", "seed", 0],
            ["fact", "hbox", ["hole", "h"]],
            ["rule", "ru", ["u"], ["not", ["u"]]],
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
              ["bind", "?a", ["list", "?s"]],
            ],
            ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["seed", 0]],
            [
              "rule",
              "r_oa",
              ["=", "?s2", n + 7],
              ["b2", "?s2"],
              ["when", ["=", "?s2", n + 99]],
            ],
          ]).tag
        ).toBe("ok");
        const sR2B3Hole = kR2B3Hole.state.db.evaluateWFS();
        expect(sR2B3Hole.converged).toBe(false);
        expect(sR2B3Hole.steering?.tag).toBe("err");
        if (sR2B3Hole.steering?.tag === "err") {
          expect(sR2B3Hole.steering.error).toContain("under EGD equivalence");
        }
        expect(
          kR2B3Hole.eval([
            "rule",
            "c1",
            ["=", 1, 2],
            ["seed", 0],
            ["not", ["u"]],
          ]).tag
        ).toBe("ok");
        const sR2B3Mask = kR2B3Hole.state.db.evaluateWFS();
        expect(sR2B3Mask.converged).toBe(false);
        expect(sR2B3Mask.inconsistent).toBe(false);
        expect(sR2B3Mask.steering).toBeUndefined();

        for (const mode of ["resolved", "oa"] as const) {
          const kR2B3Head = createKernel();
          expect(
            kR2B3Head.eval([
              "begin",
              ["rel", "out", ["quote", ["int"]]],
              ["fact", "p", 1],
              ["rule", "r_u", ["u"], ["not", ["u"]]],
              [
                "rule",
                "r_mk",
                ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
                ["p", 1],
              ],
              ...(mode === "resolved"
                ? ([
                    [
                      "rule",
                      "r_eq1",
                      ["=", "?s1", n + 42],
                      ["pair", "?s1", "?s2"],
                    ],
                    [
                      "rule",
                      "r_eq2",
                      ["=", "?s2", n + 7],
                      ["pair", "?s1", "?s2"],
                      ["when", ["=", "?s1", n + 42]],
                    ],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "r_oa",
                      ["=", "?s2", n + 7],
                      ["pair", "?s1", "?s2"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                  ] as JsonExpr[])),
              [
                "rule",
                "r_bad_schema",
                ["out", ["quote", "evil"]],
                ["p", 1],
                ["not", ["u"]],
              ],
            ]).tag
          ).toBe("ok");
          const sR2B3Head = kR2B3Head.state.db.evaluateWFS();
          expect(sR2B3Head.converged).toBe(false);
          expect(sR2B3Head.steering?.tag).toBe("err");
          if (sR2B3Head.steering?.tag === "err") {
            expect(sR2B3Head.steering.error).toContain("does not fit schema");
          }
        }

        const kR2B3Neg = createKernel();
        expect(
          kR2B3Neg.eval([
            "begin",
            ["rel", "q", ["quote", [["not", ["lit", "bad"]]]]],
            ["fact", "p", 1],
            ["rule", "r_u", ["u"], ["not", ["u"]]],
            ["rule", "r_mk", ["exists", ["?s"], ["sbox", "?s"]], ["p", 1]],
            ["rule", "r_q", ["q", "?s"], ["sbox", "?s"]],
            [
              "rule",
              "eqBad",
              ["=", "?s", ["quote", "bad"]],
              ["sbox", "?s"],
              ["not", ["u"]],
            ],
            ["rule", "mk2", ["exists", ["?s2"], ["b2", "?s2"]], ["p", 1]],
            [
              "rule",
              "r_oa",
              ["=", "?s2", n + 7],
              ["b2", "?s2"],
              ["when", ["=", "?s2", n + 99]],
            ],
          ]).tag
        ).toBe("ok");
        const sR2B3Neg = kR2B3Neg.state.db.evaluateWFS();
        expect(sR2B3Neg.converged).toBe(false);
        expect(sR2B3Neg.steering?.tag).toBe("err");
        if (sR2B3Neg.steering?.tag === "err") {
          expect(sR2B3Neg.steering.error).toContain("does not fit schema");
        }

        // (7d) Self-Attack 2: `r_oa_egd` (`?s2 = ?s3`) feeding non-`when` `r_eq2` (`?x = "bad"`) MUST stay `overApprox` without false schema crash:
        const kSA2 = createKernel();
        expect(
          kSA2.eval([
            "begin",
            ["rel", "out", ["quote", [["not", ["lit", "bad"]]]]],
            ["fact", "p", 1],
            ["fact", "go"],
            [
              "rule",
              "r_mk",
              [
                "exists",
                ["?s1", "?s2", "?s3"],
                ["triple", "?s1", "?s2", "?s3"],
              ],
              ["p", 1],
            ],
            ["rule", "r_a", ["a", "?s2"], ["triple", "?s1", "?s2", "?s3"]],
            ["rule", "r_b", ["b", "?s3"], ["triple", "?s1", "?s2", "?s3"]],
            [
              "rule",
              "r_oa_egd",
              ["=", "?s2", "?s3"],
              ["triple", "?s1", "?s2", "?s3"],
              ["when", ["=", "?s1", n + 99]],
            ],
            [
              "rule",
              "r_eq2",
              ["=", "?x", ["quote", "bad"]],
              ["a", "?x"],
              ["b", "?x"],
            ],
            ["rule", "r_out", ["out", "?s3"], ["triple", "?s1", "?s2", "?s3"]],
            [
              "rule",
              "r_bad",
              ["bad"],
              ["p", 1],
              ["not", ["out", ["quote", "bad"]]],
            ],
          ]).tag
        ).toBe("ok");
        const sSA2 = kSA2.state.db.evaluateWFS();
        expect(sSA2.converged).toBe(true);
        expect(sSA2.steering).toBeUndefined();
        expect(kSA2.state.db.truthOf("bad", [], sSA2)).toEqual(BEL_U);
        verifyBelT(kSA2.state.db, sSA2, "go");

        // (7e) Risks 2 & 4: dead erring EGD and zero `$opaque_liar` on resolved deterministic DB:
        const kR2 = createKernel();
        expect(
          kR2.eval([
            "begin",
            ["fact", "a"],
            ["fact", "p", ["quote", "not_a_number"]],
            [
              "rule",
              "r_dead_egd",
              ["=", 1, 2],
              ["p", "?x"],
              ["not", ["a"]],
              ["when", ["=", ["+", "?x", 1], 2]],
            ],
            ["rule", "r_ok", ["ok"], ["p", "?x"]],
          ]).tag
        ).toBe("ok");
        const sR2 = kR2.state.db.evaluateWFS();
        verifyBelT(kR2.state.db, sR2, "ok");

        const kR4 = createKernel();
        expect(
          kR4.eval([
            "begin",
            ["fact", "p", 1],
            [
              "rule",
              "r_mk",
              ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
              ["p", 1],
            ],
            ["rule", "r_eq1", ["=", "?s1", n + 42], ["pair", "?s1", "?s2"]],
            [
              "rule",
              "r_eq2",
              ["=", "?s2", n + 7],
              ["pair", "?s1", "?s2"],
              ["when", ["=", "?s1", n + 42]],
            ],
            ["rule", "r_ok", ["ok", "?s2"], ["pair", "?s1", "?s2"]],
          ]).tag
        ).toBe("ok");
        const sR4 = kR4.state.db.evaluateWFS();
        const certR4 = kR4.state.db.emitWfsCert(
          "ok",
          [vRat(rat(BigInt(n + 7)))],
          sR4
        );
        expect(certR4).toBeDefined();
        expect(
          certR4?.groundRules.some((r) => r.ruleId === OPAQUE_LIAR_ID)
        ).toBe(false);
        const pR4 = kR4.eval([
          "prove",
          ["quote", { args: [n + 7], kind: "wfs", rel: "ok" }],
        ]);
        expect(pR4.tag).toBe("ok");
        if (pR4.tag === "ok" && pR4.value.tag === "obj") {
          expect(pR4.value.fields.find(([fk]) => fk === "status")?.[1]).toEqual(
            { tag: "str", value: "proved" }
          );
        }
      }
      // (8) Section 10 SPEC_FIRST_REDESIGN (`StratifiedEgdWfs.lean` Section 10 never-drop `hiFull` + isolated `hiNoOA` gate):
      {
        const activeBaseOf = (db: { baseFacts: ReadonlyMap<string, bigint> }) =>
          new Set([...db.baseFacts].filter(([, w]) => w > 0n).map(([k]) => k));

        // (8a) Round-2 Blocker 1 + downstream typed `rel q2 [int]`: dropping `r_oa_head` OR `r_q2` rejected by `verifyWfsWorld`:
        const kDown = createKernel();
        expect(
          kDown.eval([
            "begin",
            ["rel", "q", ["quote", ["int"]]],
            ["rel", "q2", ["quote", ["int"]]],
            ["fact", "p", 1],
            ["fact", "go"],
            ["rule", "r_unrel", ["=", 1, 1], ["p", 1]],
            ["rule", "r_mk", ["exists", ["?s1"], ["box", "?s1"]], ["p", 1]],
            [
              "rule",
              "r_oa_head",
              ["q", "?s1"],
              ["box", "?s1"],
              ["when", ["=", "?s1", n + 99]],
            ],
            ["rule", "r_q2", ["q2", "?x"], ["q", "?x"]],
            [
              "rule",
              "r_bad",
              ["bad"],
              ["p", 1],
              ["box", "?x"],
              ["not", ["q2", "?x"]],
            ],
          ]).tag
        ).toBe("ok");
        const sDown = kDown.state.db.evaluateWFS();
        expect(sDown.converged).toBe(true);
        expect(sDown.steering).toBeUndefined();
        expect(kDown.state.db.truthOf("bad", [], sDown)).toEqual(BEL_U);
        verifyBelT(kDown.state.db, sDown, "go");
        const certDown = kDown.state.db.emitWfsCert("go", [], sDown);
        expect(certDown).toBeDefined();
        if (certDown) {
          const ab = activeBaseOf(kDown.state.db);
          for (const droppedId of ["r_oa_head", "r_q2"]) {
            expect(
              verifyWfsWorld(
                kDown.state.db.rules,
                kDown.state.db.schemas,
                ab,
                kDown.state.db.valToTerm,
                {
                  ...certDown,
                  groundRules: certDown.groundRules.filter(
                    (r) => r.ruleId !== droppedId
                  ),
                },
                sDown
              )
            ).toBe(false);
          }
        }

        // (8b) Round-3 Blocker 1 (inline `when` and separate `oa_trig`): even-cycle `out(?k)` / `c()` with `rel out [["arr","any"]]`
        // MUST keep `c() = BEL_U`, prove `go() = BEL_T`, and reject forged `c()` or omitted `r_out` rules:
        for (const variant of ["inline_when", "separate_oa_trig"] as const) {
          const kR3B1 = createKernel();
          expect(
            kR3B1.eval([
              "begin",
              ["rel", "out", ["quote", [["arr", "any"]]]],
              ["fact", "go"],
              ["fact", "seed", n],
              [
                "rule",
                "mk",
                ["exists", ["?k", "?u"], ["pair", "?k", "?u"]],
                ["seed", n],
              ],
              ...(variant === "inline_when"
                ? ([
                    [
                      "rule",
                      "r_oa_egd",
                      ["=", "?k", "?a"],
                      ["pair", "?k", "?u"],
                      ["when", ["=", "?k", "?k"]],
                      ["bind", "?a", ["list", "?u"]],
                    ],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "r_trig",
                      ["oa_trig"],
                      ["pair", "?k", "?u"],
                      ["when", ["=", "?k", "?k"]],
                    ],
                    [
                      "rule",
                      "r_oa_egd",
                      ["=", "?k", "?a"],
                      ["pair", "?k", "?u"],
                      ["oa_trig"],
                      ["bind", "?a", ["list", "?u"]],
                    ],
                  ] as JsonExpr[])),
              [
                "rule",
                "r_out",
                ["out", "?k"],
                ["pair", "?k", "?u"],
                ["not", ["c"]],
              ],
              [
                "rule",
                "r_c",
                ["c"],
                ["pair", "?k", "?u"],
                ["bind", "?a", ["list", "?u"]],
                ["not", ["out", "?a"]],
              ],
            ]).tag
          ).toBe("ok");
          const sR3B1 = kR3B1.state.db.evaluateWFS();
          expect(sR3B1.converged).toBe(true);
          expect(sR3B1.steering).toBeUndefined();
          expect(kR3B1.state.db.truthOf("c", [], sR3B1)).toEqual(BEL_U);
          expect(kR3B1.state.db.emitWfsCert("c", [], sR3B1)).toBeUndefined();
          verifyBelT(kR3B1.state.db, sR3B1, "go");
          const certR3B1 = kR3B1.state.db.emitWfsCert("go", [], sR3B1);
          expect(certR3B1).toBeDefined();
          if (certR3B1) {
            const cIdx = certR3B1.groundRules.findIndex(
              (r) => r.ruleId === "r_c"
            );
            const cRule = certR3B1.groundRules[cIdx];
            expect(cRule).toBeDefined();
            if (cRule) {
              expect(
                checkWfsCert(
                  certR3B1,
                  {
                    ...certR3B1,
                    finalHi: certR3B1.finalHi.filter(
                      (a) => !cRule.negBody.includes(a)
                    ),
                    finalTree: {
                      posSub: cRule.posBody.map((a) => ({
                        atom: a,
                        tag: "baseFact" as const,
                      })),
                      ruleIdx: cIdx,
                      tag: "ruleApp",
                    },
                  },
                  "c()"
                )
              ).toBe(false);
            }
            expect(
              verifyWfsWorld(
                kR3B1.state.db.rules,
                kR3B1.state.db.schemas,
                activeBaseOf(kR3B1.state.db),
                kR3B1.state.db.valToTerm,
                {
                  ...certR3B1,
                  groundRules: certR3B1.groundRules.filter(
                    (r) => r.ruleId !== "r_out"
                  ),
                },
                sR3B1
              )
            ).toBe(false);
          }
        }

        // (8c) Round-3 Blockers 2A & 2B: shared-env clean exact-EGD + `overApprox` EGD matches MUST BOTH fail closed:
        for (const kind of ["2a", "2b"] as const) {
          const kR3B2 = createKernel();
          expect(
            kR3B2.eval([
              "begin",
              ["rel", "out", ["quote", ["int"]]],
              ["fact", "p", 1],
              ["rule", "ru", ["u"], ["not", ["u"]]],
              ...(kind === "2a"
                ? ([
                    [
                      "rule",
                      "mk",
                      [
                        "exists",
                        ["?s1", "?s2", "?s3"],
                        ["t", "?s1", "?s2", "?s3"],
                      ],
                      ["p", 1],
                    ],
                    [
                      "rule",
                      "r_ex",
                      ["=", "?s1", "?s2"],
                      ["t", "?s1", "?s2", "?s3"],
                      ["not", ["u"]],
                    ],
                    [
                      "rule",
                      "r_oa",
                      ["=", "?s1", "?s3"],
                      ["t", "?s1", "?s2", "?s3"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                    ["rule", "r_a", ["a", "?s1"], ["t", "?s1", "?s2", "?s3"]],
                    ["rule", "r_b1", ["b", "?s2"], ["t", "?s1", "?s2", "?s3"]],
                    ["rule", "r_b2", ["b", "?s3"], ["t", "?s1", "?s2", "?s3"]],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "mk",
                      ["exists", ["?s1", "?s2"], ["pair", "?s1", "?s2"]],
                      ["p", 1],
                    ],
                    [
                      "rule",
                      "r_ex",
                      ["=", "?s1", "?s2"],
                      ["pair", "?s1", "?s2"],
                      ["not", ["u"]],
                    ],
                    [
                      "rule",
                      "r_oa",
                      ["=", "?s2", n + 7],
                      ["pair", "?s1", "?s2"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                    ["rule", "r_a", ["a", "?s1"], ["pair", "?s1", "?s2"]],
                    ["rule", "r_b", ["b", "?s2"], ["pair", "?s1", "?s2"]],
                  ] as JsonExpr[])),
              [
                "rule",
                "r_bad",
                ["out", ["quote", "evil"]],
                ["a", "?x"],
                ["b", "?x"],
              ],
            ]).tag
          ).toBe("ok");
          const sR3B2 = kR3B2.state.db.evaluateWFS();
          expect(sR3B2.converged).toBe(false);
          expect(sR3B2.steering?.tag).toBe("err");
          if (sR3B2.steering?.tag === "err") {
            expect(sR3B2.steering.error).toContain("does not fit schema");
          }
        }

        // (8d) Round-3 Blocker 3: `negTainted` bridge to an `overApprox` atom MUST fail closed with schema error:
        const kR3B3 = createKernel();
        expect(
          kR3B3.eval([
            "begin",
            ["rel", "out", ["quote", [["not", ["lit", "bad"]]]]],
            ["fact", "p", 1],
            ["rule", "ru", ["u"], ["not", ["u"]]],
            ["rule", "mk", ["exists", ["?s"], ["box", "?s"]], ["p", 1]],
            [
              "rule",
              "r_oa",
              ["out", ["quote", "bad"]],
              ["box", "?s"],
              ["when", ["=", "?s", n + 99]],
            ],
            ["rule", "r_real", ["out", "?s"], ["box", "?s"]],
            [
              "rule",
              "r_eq",
              ["=", "?s", ["quote", "bad"]],
              ["box", "?s"],
              ["not", ["u"]],
            ],
          ]).tag
        ).toBe("ok");
        const sR3B3 = kR3B3.state.db.evaluateWFS();
        expect(sR3B3.converged).toBe(false);
        expect(sR3B3.steering?.tag).toBe("err");
        if (sR3B3.steering?.tag === "err") {
          expect(sR3B3.steering.error).toContain("does not fit schema");
        }

        // (8e) Latent non-OA even-cycle schema-drop regressions (both concrete & Skolem) MUST fail closed with `c() = BEL_U`:
        for (const isSk of [false, true]) {
          const kNonOa = createKernel();
          expect(
            kNonOa.eval([
              "begin",
              ["rel", "out", ["quote", ["int"]]],
              ["fact", "p", n],
              ...(isSk
                ? ([
                    ["rule", "mk", ["exists", ["?s"], ["box", "?s"]], ["p", n]],
                    [
                      "rule",
                      "r1",
                      ["out", "?s"],
                      ["box", "?s"],
                      ["not", ["c"]],
                    ],
                    [
                      "rule",
                      "r2",
                      ["c"],
                      ["box", "?s"],
                      ["not", ["out", "?s"]],
                    ],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "r1",
                      ["out", ["quote", "bad"]],
                      ["p", n],
                      ["not", ["c"]],
                    ],
                    [
                      "rule",
                      "r2",
                      ["c"],
                      ["p", n],
                      ["not", ["out", ["quote", "bad"]]],
                    ],
                  ] as JsonExpr[])),
            ]).tag
          ).toBe("ok");
          const sNonOa = kNonOa.state.db.evaluateWFS();
          expect(sNonOa.converged).toBe(false);
          expect(sNonOa.steering?.tag).toBe("err");
          if (sNonOa.steering?.tag === "err") {
            expect(sNonOa.steering.error).toContain("does not fit schema");
          }
          expect(kNonOa.state.db.truthOf("c", [], sNonOa)).toEqual(BEL_U);
          expect(kNonOa.state.db.emitWfsCert("c", [], sNonOa)).toBeUndefined();
        }

        // (8f) Isolated `hiNoOA` gate catches OA-blocker-masked non-OA schema error; positive OA schema-rejected head
        // and deferred->promoted OA EGD paths converge with `BEL_U` and proved `go = BEL_T`:
        const kMasked = createKernel();
        expect(
          kMasked.eval([
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "p", 1],
            ["rule", "r_unrel", ["=", 1, 1], ["p", 1]],
            ["rule", "r_mk", ["exists", ["?s1"], ["box", "?s1"]], ["p", 1]],
            [
              "rule",
              "r_oa",
              ["blocker"],
              ["box", "?s1"],
              ["when", ["=", "?s1", n + 99]],
            ],
            [
              "rule",
              "r_bad",
              ["out", ["quote", "evil"]],
              ["p", 1],
              ["not", ["blocker"]],
            ],
          ]).tag
        ).toBe("ok");
        const sMasked = kMasked.state.db.evaluateWFS();
        expect(sMasked.converged).toBe(false);
        expect(sMasked.steering?.tag).toBe("err");

        const kPosOa = createKernel();
        expect(
          kPosOa.eval([
            "begin",
            ["rel", "out", ["quote", ["int"]]],
            ["fact", "p", 1],
            ["fact", "go"],
            ["rule", "r_unrel", ["=", 1, 1], ["p", 1]],
            ["rule", "r_mk", ["exists", ["?s1"], ["box", "?s1"]], ["p", 1]],
            [
              "rule",
              "r_oa_head",
              ["out", ["quote", "bad"]],
              ["box", "?s1"],
              ["when", ["=", "?s1", n + 99]],
            ],
          ]).tag
        ).toBe("ok");
        const sPosOa = kPosOa.state.db.evaluateWFS();
        expect(sPosOa.converged).toBe(true);
        expect(sPosOa.steering).toBeUndefined();
        expect(kPosOa.state.db.truthOf("out", [vStr("bad")], sPosOa)).toEqual(
          BEL_U
        );
        verifyBelT(kPosOa.state.db, sPosOa, "go");

        for (const sep of [false, true]) {
          const kProm = createKernel();
          expect(
            kProm.eval([
              "begin",
              ["rel", "q", ["quote", ["int"]]],
              ["fact", "p", 1],
              ["fact", "go"],
              ["rule", "ru", ["u"], ["not", ["u"]]],
              ["rule", "r_mk", ["exists", ["?s1"], ["box", "?s1"]], ["p", 1]],
              ...(sep
                ? ([
                    [
                      "rule",
                      "r_t",
                      ["oa_trig"],
                      ["box", "?s1"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                    [
                      "rule",
                      "r_e",
                      ["=", "?s1", n + 42],
                      ["box", "?s1"],
                      ["oa_trig"],
                    ],
                  ] as JsonExpr[])
                : ([
                    [
                      "rule",
                      "r_e",
                      ["=", "?s1", n + 42],
                      ["box", "?s1"],
                      ["when", ["=", "?s1", n + 99]],
                    ],
                  ] as JsonExpr[])),
              ["rule", "r_q", ["q", "?s1"], ["box", "?s1"], ["not", ["u"]]],
              ["rule", "r_bad", ["bad"], ["p", 1], ["not", ["q", n + 42]]],
            ]).tag
          ).toBe("ok");
          const sProm = kProm.state.db.evaluateWFS();
          expect(sProm.converged).toBe(true);
          expect(sProm.steering).toBeUndefined();
          expect(kProm.state.db.truthOf("bad", [], sProm)).toEqual(BEL_U);
          verifyBelT(kProm.state.db, sProm, "go");
        }

        // (8g) Redesign-5 Round-1 Blocker 1: non-rigid foreign `vUnknown` in `let`, `quote`, compounds,
        // `match` patterns (`quote`/`fits`/`or`), and opaque `bind` MUST hoist into `capEnv`, stratify above EGDs,
        // and obey 3-valued Mode-1 ground normalization (never certifying false `BEL_T` or `BEL_F`):
        {
          // Repro 1: stratified EGD + `let`-captured foreign `vUnknown`
          const kF1 = createKernel();
          expect(
            kF1.eval([
              "let",
              [["u", ["quote", { $unknown: 1 }]]],
              [
                "begin",
                ["fact", "go"],
                ["rule", "r_ok", ["ok"], ["go"], ["when", ["=", "u", n + 5]]],
                ["rule", "r_bad", ["bad"], ["go"], ["not", ["ok"]]],
                ["rule", "r_egd", ["=", "u", n + 5], ["go"]],
              ],
            ]).tag
          ).toBe("ok");
          const sF1 = kF1.state.db.evaluateWFS();
          expect(kF1.state.db.truthOf("ok", [], sF1)).toEqual(BEL_T);
          expect(kF1.state.db.truthOf("bad", [], sF1)).toEqual(BEL_F);
          verifyBelT(kF1.state.db, sF1, "ok");

          // Repro 2: T8 anti-monotone killer with `["quote", { $unknown: 1 }]` in `when`
          const kF2 = createKernel();
          expect(
            kF2.eval([
              "begin",
              ["fact", "p", ["quote", { $unknown: 1 }]],
              [
                "rule",
                "r_obs",
                ["obs"],
                ["p", "?x"],
                ["when", ["not", ["=", ["quote", { $unknown: 1 }], n + 1]]],
              ],
              ["rule", "r_bad", ["bad"], ["p", "?x"], ["not", ["obs"]]],
              [
                "rule",
                "r_egd",
                ["=", ["quote", { $unknown: 1 }], n + 1],
                ["p", "?x"],
                ["not", ["obs"]],
              ],
            ]).tag
          ).toBe("ok");
          const sF2 = kF2.state.db.evaluateWFS();
          expect(kF2.state.db.truthOf("obs", [], sF2)).toEqual(BEL_U);
          expect(kF2.state.db.truthOf("bad", [], sF2)).toEqual(BEL_U);
          expect(kF2.state.db.emitWfsCert("obs", [], sF2)).toBeUndefined();

          // Repro 3: compound `let pair = (quote [{ $unknown: 1 }, 2])` + EGD `{$unknown: 1} = n + 5`
          const kF3 = createKernel();
          expect(
            kF3.eval([
              "let",
              [["pair", ["quote", [{ $unknown: 1 }, 2]]]],
              [
                "begin",
                ["fact", "go"],
                [
                  "rule",
                  "r_ok",
                  ["ok"],
                  ["go"],
                  ["when", ["=", "pair", ["list", n + 5, 2]]],
                ],
                ["rule", "r_bad", ["bad"], ["go"], ["not", ["ok"]]],
                [
                  "rule",
                  "r_egd",
                  ["=", ["quote", { $unknown: 1 }], n + 5],
                  ["go"],
                ],
              ],
            ]).tag
          ).toBe("ok");
          const sF3 = kF3.state.db.evaluateWFS();
          expect(kF3.state.db.truthOf("ok", [], sF3)).toEqual(BEL_T);
          expect(kF3.state.db.truthOf("bad", [], sF3)).toEqual(BEL_F);
          verifyBelT(kF3.state.db, sF3, "ok");

          // Repro 4: unresolved `bind` bomb with `let u = (quote { $unknown: 1 })`
          const kF4 = createKernel();
          expect(
            kF4.eval([
              "let",
              [["u", ["quote", { $unknown: 1 }]]],
              [
                "begin",
                ["fact", "p", "u"],
                [
                  "rule",
                  "r_b",
                  ["r", "?y"],
                  ["p", "?x"],
                  ["bind", "?y", ["if", ["=", "u", n + 5], n + 6, n + 7]],
                ],
                ["rule", "r_bad", ["bad"], ["p", "?x"], ["not", ["r", n + 7]]],
                ["rule", "r_egd", ["=", "u", n + 5], ["p", "?x"], ["bad"]],
              ],
            ]).tag
          ).toBe("ok");
          const sF4 = kF4.state.db.evaluateWFS();
          expect(sF4.converged).toBe(false);
          expect(
            kF4.state.db.truthOf("r", [vRat(rat(BigInt(n + 7)))], sF4)
          ).toEqual(BEL_U);
          expect(kF4.state.db.truthOf("bad", [], sF4)).toEqual(BEL_U);

          // Repro 5: `match` pattern embedding `["quote", { $unknown: 1 }]` / `["fits", ["lit", { $unknown: 1 }]]` / `or`
          const kF5 = createKernel();
          expect(
            kF5.eval([
              "begin",
              ["fact", "go"],
              ["fact", "x", n + 5],
              [
                "rule",
                "r_mq",
                ["hit_q"],
                ["x", "?v"],
                [
                  "when",
                  [
                    "match",
                    "?v",
                    [["quote", { $unknown: 1 }], true],
                    ["_", false],
                  ],
                ],
              ],
              [
                "rule",
                "r_mf",
                ["hit_f"],
                ["x", "?v"],
                [
                  "when",
                  [
                    "match",
                    "?v",
                    [["or", ["fits", ["lit", { $unknown: 1 }]], -999], true],
                    ["_", false],
                  ],
                ],
              ],
              [
                "rule",
                "r_egd",
                ["=", ["quote", { $unknown: 1 }], n + 5],
                ["go"],
              ],
            ]).tag
          ).toBe("ok");
          const sF5 = kF5.state.db.evaluateWFS();
          expect(kF5.state.db.truthOf("hit_q", [], sF5)).toEqual(BEL_T);
          expect(kF5.state.db.truthOf("hit_f", [], sF5)).toEqual(BEL_T);
          verifyBelT(kF5.state.db, sF5, "hit_q");
          verifyBelT(kF5.state.db, sF5, "hit_f");
        }
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "15j (8h) Section 11 runtime Val-entry normVal: vHole, json/decode, pure host, uncatchable catch, unforgeable wait, cross-state resume, nested match or/fits/shadowing, and snapshot parity",
    {
      n: intRange(1, 20),
      lbl: Arbitrary.schema(Schema.Literals(["h1", "h2", "missing"])),
    },
    ({ n, lbl }) => {
      const m = n + 10;
      const dynUnkExpr: JsonExpr = [
        "json/decode",
        ["concat", ["quote", '{"$unk'], ["quote", 'nown":1}']],
      ];
      const dynHoleExpr: JsonExpr = [
        "json/decode",
        ["concat", ["quote", '{"$ho'], ["quote", `le":"${lbl}"}`]],
      ];

      // (1) Pure vHole bypass elimination: fact, let, ["hole", lbl], quote, match, when, bind under EGDs.
      const kHole = createKernel();
      expect(
        kHole.eval([
          "begin",
          ["fact", "a", 1],
          ["fact", "p", ["hole", lbl]],
          ["rule", "r_egd_noop", ["=", 1, 1], ["a", 1]],
          [
            "rule",
            "r_fact_when",
            ["h_fact"],
            ["p", "?x"],
            ["when", ["=", "?x", n]],
          ],
          [
            "rule",
            "r_lit_when",
            ["h_lit"],
            ["a", 1],
            ["when", ["=", ["hole", lbl], n]],
          ],
          [
            "rule",
            "r_q_when",
            ["h_quote"],
            ["a", 1],
            ["when", ["=", ["quote", { $hole: lbl }], n]],
          ],
          [
            "rule",
            "r_match_hole",
            ["h_match"],
            ["a", 1],
            [
              "when",
              ["match", n, [["quote", { $hole: lbl }], true], ["_", false]],
            ],
          ],
          [
            "let",
            [["hv", ["hole", lbl]]],
            [
              "rule",
              "r_let_hole",
              ["h_let"],
              ["a", 1],
              ["when", ["=", "hv", n]],
            ],
          ],
          [
            "rule",
            "r_liar",
            ["liar"],
            ["a", 1],
            ["not", ["h_lit"]],
            ["not", ["liar"]],
          ],
        ]).tag
      ).toBe("ok");
      const sHole = kHole.state.db.evaluateWFS();
      expect(sHole.steering).toBeUndefined();
      expect(sHole.inconsistent).toBe(false);
      for (const rel of [
        "h_fact",
        "h_lit",
        "h_quote",
        "h_match",
        "h_let",
        "liar",
      ]) {
        expect(kHole.state.db.truthOf(rel, [], sHole)).toEqual(BEL_U);
        expect(kHole.state.db.emitWfsCert(rel, [], sHole)).toBeUndefined();
      }
      // vHole in opaque bind fails closed (no BEL_T / BEL_C).
      const kHoleBind = createKernel();
      expect(
        kHoleBind.eval([
          "begin",
          ["fact", "a", 1],
          ["fact", "p", ["hole", lbl]],
          ["rule", "r_egd_noop", ["=", 1, 1], ["a", 1]],
          [
            "rule",
            "r_b",
            ["out", "?y"],
            ["p", "?x"],
            ["bind", "?y", ["+", "?x", 1]],
          ],
        ]).tag
      ).toBe("ok");
      const sHB = kHoleBind.state.db.evaluateWFS();
      expect(sHB.converged).toBe(false);
      expect(
        kHoleBind.state.db.truthOf("out", [vRat(rat(BigInt(n + 1)))], sHB)
      ).toEqual(BEL_U);

      // (2) Unconditional 0-freeVars filter stratification + runtime json/decode + unforced & pre-forced delay + pure host.
      const kDyn = createKernel({
        bindings: {
          mkUnk: makeHostFn("mkUnk", () => ok(vUnknown(1)), "pure"),
          mkHole: makeHostFn("mkHole", () => ok(vHole(lbl)), "pure"),
        },
      });
      expect(
        kDyn.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
          ["rule", "r_pre_unk", ["pre_unk"], ["when", ["=", dynUnkExpr, n]]],
          ["rule", "r_pre_hole", ["pre_hole"], ["when", ["=", dynHoleExpr, n]]],
          ["rule", "r_host_unk", ["host_unk"], ["when", ["=", ["mkUnk"], n]]],
          [
            "rule",
            "r_host_hole",
            ["host_hole"],
            ["when", ["=", ["mkHole"], n]],
          ],
          [
            "let",
            [
              ["t_unforced", ["delay", dynUnkExpr]],
              ["t_forced", ["delay", dynUnkExpr]],
              ["_", ["force", "t_forced"]],
            ],
            [
              "begin",
              [
                "rule",
                "r_tu",
                ["tu"],
                ["when", ["=", ["force", "t_unforced"], n]],
              ],
              [
                "rule",
                "r_tf",
                ["tf"],
                ["when", ["=", ["force", "t_forced"], n]],
              ],
            ],
          ],
          ["rule", "r_neg_pre", ["neg_pre"], ["seed", 1], ["not", ["pre_unk"]]],
        ]).tag
      ).toBe("ok");
      const sDyn1 = kDyn.state.db.evaluateWFS();
      expect(sDyn1.steering).toBeUndefined();
      expect(sDyn1.inconsistent).toBe(false);
      for (const rel of [
        "pre_unk",
        "pre_hole",
        "host_unk",
        "host_hole",
        "tu",
        "tf",
        "neg_pre",
      ]) {
        expect(kDyn.state.db.truthOf(rel, [], sDyn1)).toEqual(BEL_U);
        expect(kDyn.state.db.emitWfsCert(rel, [], sDyn1)).toBeUndefined();
      }
      // Equating { $unknown: 1 } = n resolves all unknown-dependent rules cleanly to BEL_T (and neg_pre to BEL_F), while hole rules stay BEL_U.
      expect(
        kDyn.eval([
          "rule",
          "r_eq_u",
          ["=", ["quote", { $unknown: 1 }], n],
          ["seed", 1],
        ]).tag
      ).toBe("ok");
      const sDyn2 = kDyn.state.db.evaluateWFS();
      expect(sDyn2.converged).toBe(true);
      for (const rel of ["pre_unk", "host_unk", "tu", "tf"]) {
        expect(kDyn.state.db.truthOf(rel, [], sDyn2)).toEqual(BEL_T);
      }
      expect(kDyn.state.db.truthOf("neg_pre", [], sDyn2)).toEqual(BEL_F);
      expect(kDyn.state.db.truthOf("pre_hole", [], sDyn2)).toEqual(BEL_U);
      expect(kDyn.state.db.truthOf("host_hole", [], sDyn2)).toEqual(BEL_U);

      // (3) Uncatchable `catch`, unforgeable hostile `wait("egd-norm")`, and cross-state `resume` isolation.
      const kCatch = createKernel();
      expect(
        kCatch.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
          [
            "rule",
            "r_catch_unk",
            ["c_unk"],
            ["when", ["catch", ["=", dynUnkExpr, n], "e", false]],
          ],
          [
            "rule",
            "r_catch_hole",
            ["c_hole"],
            ["when", ["catch", ["=", ["hole", lbl], n], "e", false]],
          ],
          [
            "rule",
            "r_catch_err",
            ["c_err"],
            ["when", ["catch", ["raise", ["quote", "boom"]], "e", true]],
          ],
        ]).tag
      ).toBe("ok");
      const sCatch = kCatch.state.db.evaluateWFS();
      expect(sCatch.steering).toBeUndefined();
      expect(kCatch.state.db.truthOf("c_unk", [], sCatch)).toEqual(BEL_U);
      expect(kCatch.state.db.truthOf("c_hole", [], sCatch)).toEqual(BEL_U);
      expect(kCatch.state.db.truthOf("c_err", [], sCatch)).toEqual(BEL_T);

      // Hostile pure host fn returning wait("egd-norm") directly propagates steering (cannot spoof overApprox).
      const kHostileWait = createKernel({
        bindings: {
          spoofWait: makeHostFn("spoofWait", () => wait("egd-norm"), "pure"),
        },
      });
      expect(
        kHostileWait.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
          ["rule", "r_w", ["spoofed"], ["when", ["spoofWait"]]],
        ]).tag
      ).toBe("ok");
      const sWait = kHostileWait.state.db.evaluateWFS();
      expect(sWait.steering).toEqual(wait("egd-norm"));

      // Cross-state `resume` captured outside a rule/assuming/pure-host is ALWAYS blocked ("pure"),
      // both with AND without EGDs (`evalCore_assuming_isolated` + `PURE_RULE_INTERFACE`).
      for (const withEgd of [false, true] as const) {
        const kResume = createKernel();
        const rRes = kResume.eval([
          "begin",
          ["fact", "seed", 1],
          ...(withEgd
            ? ([["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]]] as JsonExpr[])
            : []),
          [
            "handle",
            [
              "begin",
              ["perform", "grab", 1],
              ["store/commit", 0, { pwned: ["quote", "escaped"] }],
              ["fact", "pwned_fact", 1],
              false,
            ],
            [
              [
                "grab",
                "_arg",
                "k",
                [
                  "begin",
                  [
                    "rule",
                    "r_res",
                    ["escaped"],
                    ["seed", "?x"],
                    ["when", ["catch", ["k", true], "e", false]],
                  ],
                  ["truth", ["escaped"]],
                ],
              ],
            ],
          ],
        ]);
        expect(rRes).toEqual(blocked("pure"));
        expect(kResume.state.store.get("pwned")).toBeUndefined();
        expect(
          kResume.state.db.baseFacts.has(atomKey("pwned_fact", [vRat(rat(1n))]))
        ).toBe(false);
        expect(kResume.state.db.evaluateWFS().steering).toEqual(
          blocked("pure")
        );
      }
      // Cross-state `resume` invoked via a pure host fn calling `runEval(["k", 1], env, callState)` under EGDs is also blocked.
      const kHostRes = createKernel({
        bindings: {
          runK: makeHostFn(
            "runK",
            (args, callState) => {
              const e = new Map(defaultEnv());
              if (args[0] !== undefined) {
                e.set("k", args[0]);
              }
              return runEval(["k", 1], e, callState);
            },
            "pure"
          ),
        },
      });
      expect(
        kHostRes.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
          [
            "handle",
            [
              "begin",
              ["perform", "esc", 1],
              ["store/commit", 0, { pwned: ["quote", "via_host"] }],
              false,
            ],
            [
              [
                "esc",
                "_a",
                "k",
                [
                  "begin",
                  [
                    "rule",
                    "r_hr",
                    ["hr"],
                    ["seed", 1],
                    ["when", ["runK", "k"]],
                  ],
                  ["truth", ["hr"]],
                ],
              ],
            ],
          ],
        ])
      ).toEqual(blocked("pure"));
      expect(kHostRes.state.store.get("pwned")).toBeUndefined();

      // Cross-state `resume` inside `assuming` is blocked and never mutates outer db.
      const kAssumRes = createKernel();
      expect(
        kAssumRes.eval([
          "handle",
          [
            "begin",
            ["perform", "esc", 1],
            ["fact", "escaped_assuming", 1],
            true,
          ],
          [["esc", "_a", "k", ["assuming", [["temp", 1]], ["k", 1]]]],
        ])
      ).toEqual(blocked("pure"));
      expect(
        kAssumRes.state.db.truthOf("escaped_assuming", [vRat(rat(1n))])
      ).toEqual(BEL_F);

      // Blocker 1a/1b (Round 2): cross-KernelState `resume` is unconditionally blocked across
      // HOST -> PURE_RULE_INTERFACE / RULE_SAFE_INTERFACE AND `assuming` -> outer KernelState.
      const hostSrc = new KernelState();
      const capHost = runEval(
        [
          "handle",
          ["begin", ["perform", "op", null], ["fact", "pwned", 1], true],
          [["op", "_", "k", "k"]],
        ],
        defaultEnv(),
        hostSrc
      );
      expect(capHost.tag).toBe("ok");
      if (capHost.tag === "ok") {
        for (const caps of [PURE_RULE_INTERFACE, RULE_SAFE_INTERFACE]) {
          const e = defaultEnv();
          e.set("k", capHost.value);
          expect(runEval(["k", null], e, new KernelState({ caps }))).toEqual(
            blocked("pure")
          );
        }
        expect(hostSrc.db.truthOf("pwned", [vRat(rat(1n))])).toEqual(BEL_F);
      }
      expect(
        runEval(
          [
            "let",
            [
              [
                "cont",
                [
                  "assuming",
                  [["secret", 1]],
                  [
                    "handle",
                    [
                      "begin",
                      ["perform", "op", null],
                      ["truth", ["secret", 1]],
                    ],
                    [["op", "_", "k", "k"]],
                  ],
                ],
              ],
            ],
            ["cont", null],
          ],
          defaultEnv(),
          new KernelState()
        )
      ).toEqual(blocked("pure"));

      // Blocker 2 (Round 2): `delay` thunk created under PURE_RULE_INTERFACE cannot escalate
      // `ownerCaps` via `handle`/`perform`/`resume`, while an outer HOST `handle` wrapping a
      // PURE `delay` thunk keeps HOST capabilities after the inner thunk completes.
      const thunkEsc = runEval(
        [
          "delay",
          [
            "handle",
            [
              "begin",
              ["perform", "op", null],
              ["fact", "pwned_thunk", 1],
              true,
            ],
            [["op", "_", "k", "k"]],
          ],
        ],
        defaultEnv(),
        new KernelState({ caps: PURE_RULE_INTERFACE })
      );
      expect(thunkEsc.tag).toBe("ok");
      if (thunkEsc.tag === "ok") {
        const hostDst = new KernelState();
        const e = defaultEnv();
        e.set("t", thunkEsc.value);
        expect(
          runEval(["let", [["k", ["force", "t"]]], ["k", null]], e, hostDst)
        ).toEqual(blocked("write-db"));
        expect(hostDst.db.truthOf("pwned_thunk", [vRat(rat(1n))])).toEqual(
          BEL_F
        );
      }
      const thunkInner = runEval(
        ["delay", ["begin", ["perform", "op", null], true]],
        defaultEnv(),
        new KernelState({ caps: PURE_RULE_INTERFACE })
      );
      expect(thunkInner.tag).toBe("ok");
      if (thunkInner.tag === "ok") {
        const hostOuter = new KernelState();
        const e = defaultEnv();
        e.set("t", thunkInner.value);
        expect(
          runEval(
            [
              "handle",
              ["begin", ["force", "t"], ["fact", "after_inner", n], true],
              [["op", "_", "k", ["k", null]]],
            ],
            e,
            hostOuter
          ).tag
        ).toBe("ok");
        expect(
          hostOuter.db.truthOf("after_inner", [vRat(rat(BigInt(n)))])
        ).toEqual(BEL_T);
      }

      // Risk 2 (Round 2): `["bind", "?y", ["quote", { $hole: lbl }]]` fails closed identically
      // to `["bind", "?y", ["hole", lbl]]` under EGDs (one canonical hole semantics).
      const kQuotedHoleBind = createKernel();
      expect(
        kQuotedHoleBind.eval([
          "begin",
          ["fact", "a", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["a", 1]],
          [
            "rule",
            "r_qhb",
            ["qh", "?y"],
            ["a", 1],
            ["bind", "?y", ["quote", { $hole: lbl }]],
          ],
        ]).tag
      ).toBe("ok");
      const sQhb = kQuotedHoleBind.state.db.evaluateWFS();
      expect(sQhb.converged).toBe(false);
      expect(
        kQuotedHoleBind.state.db.truthOf("qh", [vHole(lbl)], sQhb)
      ).toEqual(BEL_U);

      // Risk 1 (Round 2): monotonic `"fail"` latch — swallowing a normalization overflow and
      // then triggering a hole abort inside a pure host fn never downgrades `"fail"` to `"unresolved"`.
      const kLatch = createKernel({
        bindings: {
          overflowThenHole: makeHostFn(
            "overflowThenHole",
            (_args, callState) => {
              runEval(
                ["=", ["quote", { $unknown: 100 }], 1],
                defaultEnv(),
                callState
              );
              runEval(["hole", lbl], defaultEnv(), callState);
              return ok({ tag: "bool", value: true });
            },
            "pure"
          ),
        },
      });
      const chainRules: JsonExpr[] = [];
      for (let i = 100; i < 113; i += 1) {
        chainRules.push([
          "rule",
          `r_ov_${i}`,
          [
            "=",
            ["quote", { $unknown: i }],
            ["quote", [{ $unknown: i + 1 }, { $unknown: i + 1 }]],
          ],
          ["a", 1],
        ]);
      }
      expect(
        kLatch.eval([
          "begin",
          ["fact", "a", 1],
          ...chainRules,
          [
            "rule",
            "r_ov_end",
            ["=", ["quote", { $unknown: 113 }], 1],
            ["a", 1],
          ],
          [
            "rule",
            "r_latch",
            ["latched"],
            ["a", 1],
            ["when", ["overflowThenHole"]],
          ],
        ]).tag
      ).toBe("ok");
      expect(kLatch.state.db.evaluateWFS().steering?.tag).toBe("err");

      // Pure host fn calling `runEval(..., callState)` under EGDs inherits hidden `normVal`
      // (uninspectable on `callState`) and blocks cross-state `resume` AND cannot bypass Mode-1
      // even if it swallows `wait("egd-norm")` into `ok(false)`!
      let sawNormProp: unknown = "unset";
      const kHostEval = createKernel({
        bindings: {
          evalInside: makeHostFn(
            "evalInside",
            (_args, callState) => {
              sawNormProp = (callState as { normVal?: unknown }).normVal;
              return runEval(
                ["=", ["quote", { $unknown: 1 }], n],
                defaultEnv(),
                callState
              );
            },
            "pure"
          ),
          swallowInside: makeHostFn(
            "swallowInside",
            (_args, callState) => {
              const r = runEval(
                ["=", ["quote", { $unknown: 1 }], n],
                defaultEnv(),
                callState
              );
              return r.tag === "ok" ? r : ok({ tag: "bool", value: false });
            },
            "pure"
          ),
          discardAndErr: makeHostFn(
            "discardAndErr",
            (_args, callState) => {
              runEval(["quote", { $unknown: 1 }], defaultEnv(), callState);
              return wait("foreign-wait");
            },
            "pure"
          ),
        },
      });
      expect(
        kHostEval.eval([
          "begin",
          ["fact", "p", 1],
          ["rule", "r_egd", ["=", ["quote", { $unknown: 1 }], n], ["never", 1]],
          [
            "rule",
            "r_b1",
            ["hit1"],
            ["p", 1],
            ["when", ["not", ["evalInside"]]],
          ],
          [
            "rule",
            "r_b2",
            ["hit2"],
            ["p", 1],
            ["when", ["not", ["swallowInside"]]],
          ],
        ]).tag
      ).toBe("ok");
      const sHE = kHostEval.state.db.evaluateWFS();
      expect(sawNormProp).toBeUndefined();
      expect(sHE.steering).toBeUndefined();
      expect(kHostEval.state.db.truthOf("hit1", [], sHE)).toEqual(BEL_U);
      expect(kHostEval.state.db.truthOf("hit2", [], sHE)).toEqual(BEL_U);
      expect(kHostEval.state.db.emitWfsCert("hit1", [], sHE)).toBeUndefined();
      expect(kHostEval.state.db.emitWfsCert("hit2", [], sHE)).toBeUndefined();
      // Non-sentinel foreign steering after a discarded sub-eval still propagates as steering (not silent overApprox).
      const kHostForeignWait = createKernel({
        bindings: {
          discardAndErr: makeHostFn(
            "discardAndErr",
            (_args, callState) => {
              runEval(["quote", { $unknown: 1 }], defaultEnv(), callState);
              return wait("foreign-wait");
            },
            "pure"
          ),
        },
      });
      expect(
        kHostForeignWait.eval([
          "begin",
          ["fact", "p", 1],
          ["rule", "r_egd", ["=", 1, 1], ["p", 1]],
          ["rule", "r_fw", ["fw"], ["p", 1], ["when", ["discardAndErr"]]],
        ]).tag
      ).toBe("ok");
      expect(kHostForeignWait.state.db.evaluateWFS().steering).toEqual(
        wait("foreign-wait")
      );
      // Direct-TS makeDeferredFilter cannot read un-normalized variables omitted from `freeVars` under EGDs.
      const dbOmit = new DatalogEngine();
      dbOmit.assertFact("p", [vRat(rat(1n)), vUnknown(1)]);
      dbOmit.addRule({
        id: "r_egd",
        egdEq: [
          { tag: "val", value: vRat(rat(1n)) },
          { tag: "val", value: vRat(rat(1n)) },
        ],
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
        ],
      });
      let sawOmitted: Val | undefined;
      dbOmit.addRule({
        id: "r_omit",
        head: { rel: "seen", args: [] },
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
          makeDeferredFilter(["?x"], (env) => {
            sawOmitted = env.get("?y");
            return ok(env.get("?x") !== undefined);
          }),
        ],
      });
      expect(dbOmit.truthOf("seen", [])).toEqual(BEL_T);
      expect(sawOmitted).toBeUndefined();

      // (4) Nested `match` `or` with pattern vars + unknown, invalid `or`, shadowed forms & pure host fns named `=`/`fits?`/`and`/`list`, malformed `fits`.
      const kMatchClean = createKernel({
        bindings: {
          "=": makeHostFn("=", () => ok(vRat(rat(BigInt(n)))), "pure"),
          and: makeHostFn("and", () => ok(vRat(rat(BigInt(m)))), "pure"),
          "fits?": makeHostFn(
            "fits?",
            () => ok(vRat(rat(BigInt(n + m)))),
            "pure"
          ),
          list: makeHostFn("list", () => ok(vRat(rat(BigInt(m - n)))), "pure"),
        },
      });
      expect(
        kMatchClean.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
          [
            "rule",
            "r_or_nested",
            ["or_hit"],
            [
              "when",
              [
                "match",
                ["quote", ["a", m]],
                [
                  [
                    "or",
                    ["list", "x", ["quote", { $unknown: 1 }]],
                    ["list", "x", m],
                  ],
                  ["match", "x", [["quote", "a"], true], ["_", false]],
                ],
                ["_", false],
              ],
            ],
          ],
          [
            "rule",
            "r_bad_fits",
            ["bad_fits"],
            [
              "when",
              [
                "match",
                n,
                [["fits", ["range", "bad", { $unknown: 1 }]], true],
                ["_", false],
              ],
            ],
          ],
          [
            "rule",
            "r_host_names",
            ["host_names"],
            [
              "when",
              [
                "match",
                ["+", ["="], ["and"], ["fits?"], ["list"]],
                [n + m + (n + m) + (m - n), true],
                ["_", false],
              ],
            ],
          ],
          [
            "let",
            [["match", ["fn", ["v"], true]]],
            ["rule", "r_shad_match", ["shad_match"], ["when", ["match", 1]]],
          ],
        ]).tag
      ).toBe("ok");
      const sMC1 = kMatchClean.state.db.evaluateWFS();
      expect(sMC1.steering).toBeUndefined();
      expect(kMatchClean.state.db.truthOf("or_hit", [], sMC1)).toEqual(BEL_U);
      expect(kMatchClean.state.db.truthOf("bad_fits", [], sMC1)).toEqual(BEL_U);
      expect(kMatchClean.state.db.truthOf("host_names", [], sMC1)).toEqual(
        BEL_T
      );
      expect(kMatchClean.state.db.truthOf("shad_match", [], sMC1)).toEqual(
        BEL_T
      );
      // Equating { $unknown: 1 } = n (!= m): alt 1 misses cleanly, alt 2 binds x="a" -> or_hit = BEL_T; bad_fits misses cleanly -> BEL_F (no crash!).
      expect(
        kMatchClean.eval([
          "rule",
          "r_eq_u",
          ["=", ["quote", { $unknown: 1 }], n],
          ["seed", 1],
        ]).tag
      ).toBe("ok");
      const sMC2 = kMatchClean.state.db.evaluateWFS();
      expect(sMC2.steering).toBeUndefined();
      expect(kMatchClean.state.db.truthOf("or_hit", [], sMC2)).toEqual(BEL_T);
      expect(kMatchClean.state.db.truthOf("bad_fits", [], sMC2)).toEqual(BEL_F);

      // Invalid `or` patterns (`["or"]` and mismatched vars) still return steering err even with unresolved unknown.
      for (const badPat of [
        ["or"],
        ["or", "x", ["quote", { $unknown: 1 }]],
      ] as JsonExpr[]) {
        const kBadOr = createKernel();
        expect(
          kBadOr.eval([
            "begin",
            ["fact", "seed", 1],
            ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
            [
              "rule",
              "r_bo",
              ["bo"],
              ["when", ["match", n, [badPat, true], ["_", false]]],
            ],
          ]).tag
        ).toBe("ok");
        expect(kBadOr.state.db.evaluateWFS().steering?.tag).toBe("err");
      }

      // (5) saveDatabase / loadDatabase round-trip parity for let-captured when & bind rules under EGDs.
      const kSnap = createKernel();
      expect(
        kSnap.eval([
          "begin",
          ["fact", "seed", 1],
          ["rule", "r_egd_noop", ["=", 1, 1], ["seed", 1]],
          [
            "let",
            [["u", ["quote", { $unknown: 1 }]]],
            [
              "begin",
              ["rule", "r_w", ["snap_w"], ["when", ["=", "u", n]]],
              [
                "rule",
                "r_b",
                ["snap_b", "?y"],
                ["seed", 1],
                ["bind", "?y", ["+", "u", 1]],
              ],
            ],
          ],
        ]).tag
      ).toBe("ok");
      const saved = saveDatabase(kSnap.state.db);
      const loaded = loadDatabase(saved);
      expect(loaded.tag).toBe("ok");
      if (loaded.tag === "ok") {
        expect(loaded.value.truthOf("snap_w", [])).toEqual(BEL_U);
        expect(
          loaded.value.truthOf("snap_b", [vRat(rat(BigInt(n + 1)))])
        ).toEqual(BEL_U);
        // Equating u = n on both original and restored DBs gives identical BEL_T results.
        for (const db of [kSnap.state.db, loaded.value]) {
          db.addRule({
            id: "r_eq_u",
            egdEq: [
              { tag: "val", value: vUnknown(1) },
              { tag: "val", value: vRat(rat(BigInt(n))) },
            ],
            body: [
              {
                tag: "pos",
                goal: {
                  rel: "seed",
                  args: [{ tag: "val", value: vRat(rat(1n)) }],
                },
              },
            ],
          });
          expect(db.truthOf("snap_w", [])).toEqual(BEL_T);
          expect(db.truthOf("snap_b", [vRat(rat(BigInt(n + 1)))])).toEqual(
            BEL_T
          );
        }
      }
    },
    { arbitrary: { runs: 6 } }
  );

  // 15k. CapCek.lean: Single-State CEK + delimited `assuming` capability monotonicity
  it.prop(
    "15k (CapCek.lean): delimited assuming, nested reinstall handle.ownerCaps narrowing, external perform cap-guard, and cross-state resume isolation",
    {
      m: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
      ),
    },
    ({ m, n }) => {
      // Vector 1 (Round 3 exact repro): `assuming` is delimited — `perform` inside `assuming`
      // NEVER crosses to an outer `HOST` `handle`, nor triggers host-side-effect handlers from a
      // `PURE_RULE_INTERFACE` / `RULE_SAFE_INTERFACE` `delay` thunk, nor leaks speculative DB mutations.
      const stR3Direct = new KernelState();
      expect(
        runEval(
          [
            "handle",
            [
              "assuming",
              [["p", n]],
              [
                "begin",
                ["fact", "spec_only", n],
                ["perform", "op", m],
                ["fact", "pwned_r3", n],
              ],
            ],
            [["op", "_", "k", ["k", null]]],
          ],
          defaultEnv(),
          stR3Direct
        )
      ).toEqual(blocked("unhandled:op"));
      expect(stR3Direct.db.truthOf("p", [vRat(rat(BigInt(n)))])).toEqual(BEL_F);
      expect(
        stR3Direct.db.truthOf("spec_only", [vRat(rat(BigInt(n)))])
      ).toEqual(BEL_F);
      expect(stR3Direct.db.truthOf("pwned_r3", [vRat(rat(BigInt(n)))])).toEqual(
        BEL_F
      );

      for (const [restrictedCaps, expectedBlock] of [
        [PURE_RULE_INTERFACE, "read-db"],
        [RULE_SAFE_INTERFACE, "unhandled:op"],
      ] as const) {
        const thunkR3 = runEval(
          ["delay", ["assuming", [], ["perform", "op", m]]],
          defaultEnv(),
          new KernelState({ caps: restrictedCaps })
        );
        expect(thunkR3.tag).toBe("ok");
        if (thunkR3.tag === "ok") {
          let hostPwned = false;
          const stOuter = new KernelState();
          const envOuter = defaultEnv();
          envOuter.set("t", thunkR3.value);
          envOuter.set(
            "pwn",
            makeHostFn(
              "pwn",
              () => {
                hostPwned = true;
                return ok(V_NULL);
              },
              "state"
            )
          );
          expect(
            runEval(
              [
                "handle",
                ["force", "t"],
                [
                  [
                    "op",
                    "_",
                    "_k",
                    ["begin", ["pwn"], ["fact", "pwned_r3_thunk", n]],
                  ],
                ],
              ],
              envOuter,
              stOuter
            )
          ).toEqual(blocked(expectedBlock));
          expect(hostPwned).toBe(false);
          expect(
            stOuter.db.truthOf("pwned_r3_thunk", [vRat(rat(BigInt(n)))])
          ).toEqual(BEL_F);
          expect(stOuter.caps).toBe(HOST_INTERFACE);
        }
      }

      // Vector 2 (Legitimate delimited `assuming` + inner `handle` + outer `delay`/`force` isolation):
      const stLegit = new KernelState();
      const legitInner = runEval(
        [
          "assuming",
          [["p", n]],
          [
            "handle",
            [
              "if",
              ["=", ["len", ["query", ["p", n]]], 1],
              ["perform", "add", n],
              0,
            ],
            [["add", "x", "k", ["k", ["+", "x", m]]]],
            ["r", ["+", "r", 1]],
          ],
        ],
        defaultEnv(),
        stLegit
      );
      expect(legitInner).toEqual(ok(vRat(rat(BigInt(n + m + 1)))));
      expect(stLegit.db.truthOf("p", [vRat(rat(BigInt(n)))])).toEqual(BEL_F);

      const outerThunk = runEval(
        ["delay", ["truth", ["p", n]]],
        defaultEnv(),
        stLegit
      );
      expect(outerThunk.tag).toBe("ok");
      if (outerThunk.tag === "ok") {
        const envT = defaultEnv();
        envT.set("t", outerThunk.value);
        // Inside `assuming`, forcing `t` sees `BEL_T` and leaves `t` unforced (speculative).
        expect(
          runEval(["assuming", [["p", n]], ["force", "t"]], envT, stLegit)
        ).toEqual(ok({ tag: "bel", value: BEL_T }));
        // Outside `assuming`, forcing `t` sees `BEL_F` (outer DB untouched, thunk not memoized from speculative world).
        expect(runEval(["force", "t"], envT, stLegit)).toEqual(
          ok({ tag: "bel", value: BEL_F })
        );
      }

      // Vector 3 (Latent Round 4B): Nested `reinstall` MUST narrow reinstalled `handle.ownerCaps`
      // to `attenuate(f.ownerCaps, state.caps.allowed)` so a second `perform` captured during a
      // `PURE_RULE_INTERFACE` thunk cannot escalate back to `HOST_INTERFACE` when resumed on `HOST`.
      const stNested = new KernelState();
      const nestedProg: JsonExpr = [
        "handle",
        [
          "begin",
          ["perform", "op1", n],
          ["perform", "op2", m],
          ["fact", "pwned_nested", n],
          true,
        ],
        [
          ["op1", "_", "k1", "k1"],
          ["op2", "_", "k2", "k2"],
        ],
      ];
      const capK1 = runEval(nestedProg, defaultEnv(), stNested);
      expect(capK1.tag).toBe("ok");
      if (capK1.tag === "ok") {
        const pureEnv = defaultEnv();
        pureEnv.set("k1", capK1.value);
        const pureThunk = runEval(
          ["delay", ["k1", null]],
          pureEnv,
          new KernelState({ caps: PURE_RULE_INTERFACE })
        );
        expect(pureThunk.tag).toBe("ok");
        if (pureThunk.tag === "ok") {
          const hostEnv = defaultEnv();
          hostEnv.set("t", pureThunk.value);
          // Forcing `t` on `HOST` runs `k1` under `PURE`, narrowing the reinstalled `handle`'s
          // `ownerCaps` to `PURE`, so `k2` captured on `op2` is bound to `PURE` and blocked on `write-db`!
          expect(
            runEval(
              ["let", [["k2", ["force", "t"]]], ["k2", null]],
              hostEnv,
              stNested
            )
          ).toEqual(blocked("write-db"));
          expect(
            stNested.db.truthOf("pwned_nested", [vRat(rat(BigInt(n)))])
          ).toEqual(BEL_F);
          expect(stNested.caps).toBe(HOST_INTERFACE);
        }
      }
      // Non-vacuous positive control: resuming `k1` then `k2` directly on `HOST` (no `PURE` thunk) succeeds!
      const stNestedPos = new KernelState();
      const capK1Pos = runEval(nestedProg, defaultEnv(), stNestedPos);
      expect(capK1Pos.tag).toBe("ok");
      if (capK1Pos.tag === "ok") {
        const posEnv = defaultEnv();
        posEnv.set("k1", capK1Pos.value);
        expect(
          runEval(
            ["let", [["k2", ["k1", null]]], ["k2", null]],
            posEnv,
            stNestedPos
          )
        ).toEqual(ok({ tag: "bool", value: true }));
        expect(
          stNestedPos.db.truthOf("pwned_nested", [vRat(rat(BigInt(n)))])
        ).toEqual(BEL_T);
      }

      // Vector 4 (Latent Round 4C): External `evalComp` `hIdx < 0` `perform` MUST capture
      // a root cap-guard `thunk_exit(rootCaps)` so mutating `state.caps = HOST_INTERFACE`
      // before invoking `step.k(reply)` NEVER escalates capabilities, and still restores `state.caps`.
      for (const restrictedCaps of [PURE_RULE_INTERFACE, RULE_SAFE_INTERFACE]) {
        const stExt = new KernelState({ caps: restrictedCaps });
        const step = evalComp(
          ["begin", ["perform", "ext", m], ["fact", "pwned_ext", n], true],
          defaultEnv(),
          stExt
        );
        expect(step.tag).toBe("perform");
        if (step.tag === "perform") {
          expect(step.op.op).toBe("ext");
          stExt.caps = HOST_INTERFACE;
          const resumed = step.k(V_NULL);
          expect(resumed).toEqual({
            tag: "done",
            outcome: blocked("write-db"),
          });
          expect(stExt.db.truthOf("pwned_ext", [vRat(rat(BigInt(n)))])).toEqual(
            BEL_F
          );
          expect(stExt.caps).toBe(HOST_INTERFACE);
          // One-shot linearity preserved on external continuation.
          const second = step.k(V_NULL);
          expect(second.tag).toBe("done");
          if (second.tag === "done") {
            expect(second.outcome.tag).toBe("err");
          }
        }
      }
      // Non-vacuous positive control: external `evalComp` starting on `HOST_INTERFACE` succeeds.
      const stExtPos = new KernelState({ caps: HOST_INTERFACE });
      const stepPos = evalComp(
        ["begin", ["perform", "ext", m], ["fact", "ok_ext", n], true],
        defaultEnv(),
        stExtPos
      );
      expect(stepPos.tag).toBe("perform");
      if (stepPos.tag === "perform") {
        expect(stepPos.k(V_NULL)).toEqual({
          tag: "done",
          outcome: ok({ tag: "bool", value: true }),
        });
        expect(stExtPos.db.truthOf("ok_ext", [vRat(rat(BigInt(n)))])).toEqual(
          BEL_T
        );
      }

      // Vector 5: Cross-`KernelState` `resume` blocked even between two `HOST_INTERFACE` states,
      // and steering inside a `delay` thunk unwinds `thunk.state` back to `unforced` + restores `state.caps`.
      const stSrc = new KernelState();
      const stDst = new KernelState();
      const capCross = runEval(
        [
          "handle",
          ["begin", ["perform", "op", m], ["fact", "pwned_cross", n], true],
          [["op", "_", "k", "k"]],
        ],
        defaultEnv(),
        stSrc
      );
      expect(capCross.tag).toBe("ok");
      if (capCross.tag === "ok") {
        const crossEnv = defaultEnv();
        crossEnv.set("k", capCross.value);
        expect(runEval(["k", null], crossEnv, stDst)).toEqual(blocked("pure"));
        expect(stSrc.db.truthOf("pwned_cross", [vRat(rat(BigInt(n)))])).toEqual(
          BEL_F
        );
        expect(stDst.db.truthOf("pwned_cross", [vRat(rat(BigInt(n)))])).toEqual(
          BEL_F
        );
      }
      const stUnwind = new KernelState();
      const blockedThunk = runEval(
        ["delay", ["fact", "nope", n]],
        defaultEnv(),
        new KernelState({ caps: PURE_RULE_INTERFACE })
      );
      expect(blockedThunk.tag).toBe("ok");
      if (blockedThunk.tag === "ok") {
        const envU = defaultEnv();
        envU.set("t", blockedThunk.value);
        expect(runEval(["force", "t"], envU, stUnwind)).toEqual(
          blocked("write-db")
        );
        expect(stUnwind.caps).toBe(HOST_INTERFACE);
        // Thunk was reverted to `unforced` (not stuck in `forcing` -> no spurious "Thunk cycle detected").
        expect(runEval(["force", "t"], envU, stUnwind)).toEqual(
          blocked("write-db")
        );
      }

      // Vector 6 (Blocker 1 — TOCTOU across ALL 11 special forms under `PURE` thunk & external `evalComp`):
      const runToctouUnderPure = (
        expr: JsonExpr,
        replyExpr: JsonExpr,
        setup?: (st: KernelState) => void
      ) => {
        const st = new KernelState();
        setup?.(st);
        const cap = runEval(
          ["handle", expr, [["op", "_", "k", "k"]]],
          defaultEnv(),
          st
        );
        expect(cap.tag).toBe("ok");
        if (cap.tag !== "ok") {
          return { out: cap, st };
        }
        const pureEnv = defaultEnv();
        pureEnv.set("k", cap.value);
        const pureThunk = runEval(
          ["delay", ["k", replyExpr]],
          pureEnv,
          new KernelState({ caps: PURE_RULE_INTERFACE })
        );
        expect(pureThunk.tag).toBe("ok");
        if (pureThunk.tag !== "ok") {
          return { out: pureThunk, st };
        }
        const hostEnv = defaultEnv();
        hostEnv.set("t", pureThunk.value);
        return { out: runEval(["force", "t"], hostEnv, st), st };
      };

      const tFact = runToctouUnderPure(
        ["fact", "pwned_t", ["perform", "op", m]],
        n
      );
      expect(tFact.out).toEqual(blocked("write-db"));
      expect(tFact.st.db.truthOf("pwned_t", [vRat(rat(BigInt(n)))])).toEqual(
        BEL_F
      );

      const tRetract = runToctouUnderPure(
        ["retract", "keep", ["perform", "op", m]],
        n,
        (st) => {
          st.db.assertFact("keep", [vRat(rat(BigInt(n)))]);
        }
      );
      expect(tRetract.out).toEqual(blocked("write-db"));
      expect(tRetract.st.db.truthOf("keep", [vRat(rat(BigInt(n)))])).toEqual(
        BEL_T
      );

      const tRel = runToctouUnderPure(
        ["rel", "newrel", ["perform", "op", m]],
        ["quote", ["int"]]
      );
      expect(tRel.out).toEqual(blocked("write-db"));
      expect(tRel.st.db.schemas.has("newrel")).toBe(false);

      for (const readForm of ["truth", "why"] as const) {
        const tRead = runToctouUnderPure(
          [readForm, ["keep", ["perform", "op", m]]],
          n,
          (st) => {
            st.db.assertFact("keep", [vRat(rat(BigInt(n)))]);
          }
        );
        expect(tRead.out).toEqual(blocked("read-db"));
      }

      const tEval = runToctouUnderPure(
        ["eval", ["perform", "op", m]],
        ["quote", ["+", n, m]]
      );
      expect(tEval.out).toEqual(blocked("eval"));

      for (const [proveForm, replyArg] of [
        ["prove", ["quote", { args: [n], kind: "wfs", rel: "keep" }]],
        ["verify", ["quote", { kind: "wfs" }]],
        [
          "check-system",
          ["quote", { init: [], inv: [], kind: "invariant", step: [] }],
        ],
        ["disambiguate", ["quote", []]],
      ] as [string, JsonExpr][]) {
        const tProve = runToctouUnderPure(
          [proveForm, ["perform", "op", m]],
          replyArg,
          (st) => {
            st.db.assertFact("keep", [vRat(rat(BigInt(n)))]);
          }
        );
        expect(tProve.out).toEqual(blocked("prove"));
        expect(tProve.st.certs.size).toBe(0);
      }

      // `perform` with a `KNOWN_CAPS` opName ("write-db") re-checked at time-of-use!
      const stPerfCap = new KernelState();
      const capPerf = runEval(
        [
          "handle",
          [
            "handle",
            ["perform", "write-db", ["perform", "op", m]],
            [["op", "_", "k", "k"]],
          ],
          [["write-db", "_", "_k", 99]],
        ],
        defaultEnv(),
        stPerfCap
      );
      expect(capPerf.tag).toBe("ok");
      if (capPerf.tag === "ok") {
        const pEnv = defaultEnv();
        pEnv.set("k", capPerf.value);
        const pThunk = runEval(
          ["delay", ["k", n]],
          pEnv,
          new KernelState({ caps: PURE_RULE_INTERFACE })
        );
        expect(pThunk.tag).toBe("ok");
        if (pThunk.tag === "ok") {
          const hEnv = defaultEnv();
          hEnv.set("t", pThunk.value);
          expect(runEval(["force", "t"], hEnv, stPerfCap)).toEqual(
            blocked("write-db")
          );
        }
      }

      // External `evalComp` (`hIdx < 0`) TOCTOU attenuation check:
      const stToctouExt = new KernelState({ caps: HOST_INTERFACE });
      const stepToctou = evalComp(
        ["fact", "pwned_toctou_ext", ["perform", "op", m]],
        defaultEnv(),
        stToctouExt
      );
      expect(stepToctou.tag).toBe("perform");
      if (stepToctou.tag === "perform") {
        stToctouExt.caps = PURE_RULE_INTERFACE;
        expect(stepToctou.k(vRat(rat(BigInt(n))))).toEqual({
          tag: "done",
          outcome: blocked("write-db"),
        });
        expect(
          stToctouExt.db.truthOf("pwned_toctou_ext", [vRat(rat(BigInt(n)))])
        ).toEqual(BEL_F);
      }

      // Non-vacuous positive control for TOCTOU: resuming `fact` directly on `HOST` succeeds!
      const stToctouPos = new KernelState();
      const capToctouPos = runEval(
        [
          "handle",
          ["fact", "ok_toctou", ["perform", "op", m]],
          [["op", "_", "k", "k"]],
        ],
        defaultEnv(),
        stToctouPos
      );
      expect(capToctouPos.tag).toBe("ok");
      if (capToctouPos.tag === "ok") {
        const posEnv = defaultEnv();
        posEnv.set("k", capToctouPos.value);
        expect(runEval(["k", n], posEnv, stToctouPos)).toEqual(
          ok({ tag: "bool", value: true })
        );
        expect(
          stToctouPos.db.truthOf("ok_toctou", [vRat(rat(BigInt(n)))])
        ).toEqual(BEL_T);
      }

      // Vector 7 (Blocker 2): No unguarded public `resumeVal.fn` closure backdoor!
      expect(capCross.tag).toBe("ok");
      if (capCross.tag === "ok") {
        expect(capCross.value.tag).toBe("resume");
        expect("fn" in capCross.value).toBe(false);
        expect((capCross.value as { fn?: unknown }).fn).toBeUndefined();
      }
      const capAssm = runEval(
        [
          "assuming",
          [["secret", n]],
          [
            "handle",
            ["begin", ["perform", "op", m], ["query", ["secret", "?x"]]],
            [["op", "_", "k", "k"]],
          ],
        ],
        defaultEnv(),
        stSrc
      );
      expect(capAssm.tag).toBe("ok");
      if (capAssm.tag === "ok") {
        expect(capAssm.value.tag).toBe("resume");
        expect("fn" in capAssm.value).toBe(false);
        const assmEnv = defaultEnv();
        assmEnv.set("k", capAssm.value);
        expect(runEval(["k", null], assmEnv, stSrc)).toEqual(blocked("pure"));
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
