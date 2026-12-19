import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { atomKey, DatalogEngine } from "../datalog.ts";
import { verifyWfsWorld } from "../datalog-cert.ts";
import { assertEgdValEq, checkRowFitsCong } from "../datalog-schema.ts";
import {
  CongruenceEngine,
  createValUnifier,
  ftApp,
  ftConst,
  ftSkolem,
} from "../euf-chase.ts";
import { BEL_C, BEL_F, createKernel, type JsonExpr } from "../index.ts";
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
import { BEL_T, BEL_U, type Val, vArr, vRat, vSkolem, vStr } from "../value.ts";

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
          expect(sComp.steering.error).toContain("under EGD equivalence");
        }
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
});
