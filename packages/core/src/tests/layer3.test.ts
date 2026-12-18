import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { checkProof, type FinSys, type ProofClaim } from "../proof-kernel.ts";
import { RAT_NEG_ONE, RAT_ONE, RAT_ZERO, rat } from "../rational.ts";
import { makeIntLinAtom } from "../solvers.ts";
import {
  checkFairLiveness,
  checkKInduction,
  checkRefinement,
  checkSafety,
  checkSymbolicSafety,
  checkSymmetrySafety,
  findDistinguishingProbe,
  type Hypothesis,
  type Observation,
} from "../temporal.ts";
import { V_NULL, vAdt, vArr, vRat } from "../value.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Layer 3: Explicit & Symbolic Safety", () => {
  it.prop(
    "proves serial safe finite systems with De Bruijn inv cert and finds shortest counterexamples/deadlocks",
    { n: intRange(1, 6), badAt: intRange(0, 6) },
    ({ n, badAt }) => {
      const states = Array.from({ length: n + 1 }, (_, i) => `s${i}`);
      const step = new Map<string, Set<string>>();
      for (let i = 0; i <= n; i++) {
        step.set(`s${i}`, new Set([i > 0 ? `s${i - 1}` : "s0"]));
      }
      const sys: FinSys = { states, init: new Set([`s${n}`]), step };
      const all = new Set(states);
      const safeRes = checkSafety(sys, all);
      expect(safeRes.status).toBe("safe");
      if (safeRes.status === "safe") {
        expect(
          checkProof(safeRes.cert, { tag: "invSafe", sys, prop: all })
        ).toBe(true);
      }
      // Removing a reachable state from prop triggers exact shortest trace of length (n - bad + 1)
      const targetBad = Math.min(badAt, n);
      const prop = new Set(states.filter((s) => s !== `s${targetBad}`));
      const cx = checkSafety(sys, prop);
      expect(cx.status).toBe("counterexample");
      if (cx.status === "counterexample") {
        expect(cx.kind).toBe("unsafe");
        expect(cx.trace.length).toBe(n - targetBad + 1);
        expect(cx.trace.at(-1)).toBe(`s${targetBad}`);
      }
      // Deadlock at s0 triggers deadlock counterexample
      const deadStep = new Map(step);
      deadStep.set("s0", new Set());
      const deadRes = checkSafety(
        { states, init: new Set([`s${n}`]), step: deadStep },
        all
      );
      expect(deadRes.status).toBe("counterexample");
      if (deadRes.status === "counterexample") {
        expect(deadRes.kind).toBe("deadlock");
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "proves infinite-state integer safety inductively via DPLL(T) and rejects non-inductive steps",
    { initMin: intRange(0, 10), delta: intRange(1, 5) },
    ({ initMin, delta }) => {
      // Variables: x = col 0, x' = col 1
      // Init: x >= initMin (-x <= -initMin)
      // Inv:  x >= 0 (-x <= 0)
      // Step: x' >= x + delta (x - x' <= -delta)
      // Prop: x >= 0 (-x <= 0)
      const aInit = makeIntLinAtom(
        [RAT_NEG_ONE, RAT_ZERO],
        rat(BigInt(-initMin))
      );
      const aInv = makeIntLinAtom([RAT_NEG_ONE, RAT_ZERO], RAT_ZERO);
      const aInvNext = makeIntLinAtom([RAT_ZERO, RAT_NEG_ONE], RAT_ZERO);
      const aStep = makeIntLinAtom([RAT_ONE, RAT_NEG_ONE], rat(BigInt(-delta)));

      const proved = checkSymbolicSafety({
        nonVacuousInit: {
          cnf: [[{ v: 1, pos: true }]],
          atoms: new Map([[1, aInit]]),
          domain: "int",
        },
        initiation: {
          cnf: [[{ v: 1, pos: true }], [{ v: 2, pos: false }]],
          atoms: new Map([
            [1, aInit],
            [2, aInv],
          ]),
          domain: "int",
        },
        consecution: {
          cnf: [
            [{ v: 1, pos: true }],
            [{ v: 2, pos: true }],
            [{ v: 3, pos: false }],
          ],
          atoms: new Map([
            [1, aInv],
            [2, aStep],
            [3, aInvNext],
          ]),
          domain: "int",
        },
        property: {
          cnf: [[{ v: 1, pos: true }], [{ v: 2, pos: false }]],
          atoms: new Map([
            [1, aInv],
            [2, aInv],
          ]),
          domain: "int",
        },
      });
      expect(proved.status).toBe("proved");
      if (proved.status === "proved") {
        expect(checkProof(proved.cert, proved.claim)).toBe(true);
      }

      // Bad step: x' <= x - 1 allows x >= 0 to drop below 0 -> consecution fails!
      const aBadStep = makeIntLinAtom([RAT_NEG_ONE, RAT_ONE], RAT_NEG_ONE);
      const failed = checkSymbolicSafety({
        nonVacuousInit: {
          cnf: [[{ v: 1, pos: true }]],
          atoms: new Map([[1, aInit]]),
          domain: "int",
        },
        initiation: {
          cnf: [[{ v: 1, pos: true }], [{ v: 2, pos: false }]],
          atoms: new Map([
            [1, aInit],
            [2, aInv],
          ]),
          domain: "int",
        },
        consecution: {
          cnf: [
            [{ v: 1, pos: true }],
            [{ v: 2, pos: true }],
            [{ v: 3, pos: false }],
          ],
          atoms: new Map([
            [1, aInv],
            [2, aBadStep],
            [3, aInvNext],
          ]),
          domain: "int",
        },
        property: {
          cnf: [[{ v: 1, pos: true }], [{ v: 2, pos: false }]],
          atoms: new Map([
            [1, aInv],
            [2, aInv],
          ]),
          domain: "int",
        },
      });
      expect(failed.status).toBe("failed");
      if (failed.status === "failed") {
        expect(failed.stage).toBe("consecution");
      }
    },
    { arbitrary: { runs: 20 } }
  );
});

describe("Layer 3: Fairness (WF vs SF), Ranking Certs, Refinement & Safety-Only Symmetry", () => {
  it.prop(
    "separates WF from SF on the toggle system and certifies WF countdown with De Bruijn ranking",
    { n: intRange(1, 5) },
    ({ n }) => {
      // Toggle system: a <-> b, a -> done, done -> done. Action act = { a -> done }.
      const toggle: FinSys = {
        states: ["a", "b", "done"],
        init: new Set(["a"]),
        step: new Map([
          ["a", new Set(["b", "done"])],
          ["b", new Set(["a"])],
          ["done", new Set(["done"])],
        ]),
      };
      const act = new Map([["a", new Set(["done"])]]);
      const goal = new Set(["done"]);
      // WF(act) is NOT sufficient because act is disabled at b -> fair-lasso counterexample!
      const wfRes = checkFairLiveness(toggle, goal, [
        { name: "finish", kind: "WF", act },
      ]);
      expect(wfRes.status).toBe("counterexample");
      if (wfRes.status === "counterexample") {
        expect(wfRes.kind).toBe("fair-lasso");
        expect(wfRes.cycle.includes("a") && wfRes.cycle.includes("b")).toBe(
          true
        );
      }
      // SF(act) IS sufficient because a is visited infinitely often -> live!
      const sfRes = checkFairLiveness(toggle, goal, [
        { name: "finish", kind: "SF", act },
      ]);
      expect(sfRes.status).toBe("live");
      // Phantom action (b -> done not in step) is rejected!
      const phantom = checkFairLiveness(toggle, goal, [
        {
          name: "phantom",
          kind: "WF",
          act: new Map([["b", new Set(["done"])]]),
        },
      ]);
      expect(phantom.status).toBe("counterexample");
      if (phantom.status === "counterexample") {
        expect(phantom.kind).toBe("phantom-action");
      }

      // Countdown with stutter + WF(dec) -> verified De Bruijn ranking cert!
      const states = Array.from({ length: n + 1 }, (_, i) => `c${i}`);
      const step = new Map<string, Set<string>>();
      const decAct = new Map<string, Set<string>>();
      for (let i = 0; i <= n; i++) {
        if (i === 0) {
          step.set("c0", new Set(["c0"]));
        } else {
          step.set(`c${i}`, new Set([`c${i}`, `c${i - 1}`])); // allows stuttering!
          decAct.set(`c${i}`, new Set([`c${i - 1}`]));
        }
      }
      const countdown: FinSys = { states, init: new Set([`c${n}`]), step };
      const cGoal = new Set(["c0"]);
      const liveRes = checkFairLiveness(countdown, cGoal, [
        { name: "dec", kind: "WF", act: decAct },
      ]);
      expect(liveRes.status).toBe("live");
      if (liveRes.status === "live") {
        expect(liveRes.verifiedRanking).toBe(true);
        expect(liveRes.cert).toBeDefined();
        const claim: ProofClaim = {
          tag: "rankLive",
          sys: countdown,
          goal: cGoal,
          act: decAct,
        };
        expect(
          liveRes.cert !== undefined && checkProof(liveRes.cert, claim)
        ).toBe(true);
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "enforces safety-only scalarset symmetry (rejecting liveness) and stuttering refinement",
    { k: intRange(2, 6) },
    ({ k }) => {
      // Symmetric ring p_0 -> p_1 -> ... -> p_{k-1} -> p_0, plus p_i -> done, done -> done
      const procs = Array.from({ length: k }, (_, i) => `p${i}`);
      const states = [...procs, "done"];
      const step = new Map<string, Set<string>>();
      for (let i = 0; i < k; i++) {
        step.set(`p${i}`, new Set([`p${(i + 1) % k}`, "done"]));
      }
      step.set("done", new Set(["done"]));
      const sys: FinSys = { states, init: new Set(["p0"]), step };
      const canon = (s: string) => (s === "done" ? "done" : "active");

      // Safety via symmetry succeeds with quotientSize === 2 and lifts valid De Bruijn inv cert
      const safe = checkSymmetrySafety(sys, canon, {
        kind: "safety",
        prop: new Set(states),
      });
      expect(safe.status).toBe("safe");
      if (safe.status === "safe") {
        expect(safe.quotientSize).toBe(2);
        expect(
          checkProof(safe.cert, { tag: "invSafe", sys, prop: new Set(states) })
        ).toBe(true);
      }
      // Liveness via symmetry is HARD-REJECTED!
      const live = checkSymmetrySafety(sys, canon, {
        kind: "liveness",
        goal: new Set(["done"]),
      });
      expect(live.status).toBe("rejected");

      // Stuttering refinement onto 2-state abstract system { active -> done, done -> done }
      const abs: FinSys = {
        states: ["active", "done"],
        init: new Set(["active"]),
        step: new Map([
          ["active", new Set(["done"])],
          ["done", new Set(["done"])],
        ]),
      };
      const refMap = new Map(states.map((s) => [s, canon(s)]));
      const refRes = checkRefinement(sys, abs, refMap);
      expect(refRes.status).toBe("refines");
      if (refRes.status === "refines") {
        expect(
          checkProof(refRes.cert, { tag: "refines", conc: sys, abs })
        ).toBe(true);
      }

      // Non-idempotent canonicalizer AND spurious non-equivariant quotient counterexamples MUST be rejected!
      const nonIdem = (s: string) =>
        s === "p0" ? "p1" : s === "p1" ? "done" : "done";
      expect(
        checkSymmetrySafety(sys, nonIdem, {
          kind: "safety",
          prop: new Set(states),
        }).status
      ).toBe("rejected");

      const spuriousSys: FinSys = {
        states: ["a", "b", "bad"],
        init: new Set(["a"]),
        step: new Map([
          ["a", new Set(["a"])],
          ["b", new Set(["bad"])],
          ["bad", new Set(["bad"])],
        ]),
      };
      const mergeAB = (s: string) => (s === "bad" ? "bad" : "ab");
      expect(
        checkSymmetrySafety(spuriousSys, mergeAB, {
          kind: "safety",
          prop: new Set(["a", "b"]),
        }).status
      ).toBe("rejected");

      // k-induction: ghost -> bad is not 1-inductive on {s0, ghost} but IS 2-inductive
      const kSys: FinSys = {
        states: ["s0", "ghost", "bad"],
        init: new Set(["s0"]),
        step: new Map([
          ["s0", new Set(["s0"])],
          ["ghost", new Set(["bad"])],
          ["bad", new Set(["bad"])],
        ]),
      };
      const kProp = new Set(["s0", "ghost"]);
      expect(checkKInduction(kSys, kProp, 1).status).toBe("counterexample");
      const k2 = checkKInduction(kSys, kProp, 2);
      expect(k2.status).toBe("safe");
      if (k2.status === "safe") {
        expect(
          checkProof(k2.cert, { tag: "kIndSafe", sys: kSys, prop: kProp, k: 2 })
        ).toBe(true);
        expect(
          checkProof(
            { tag: "kInd", k: 1 },
            { tag: "kIndSafe", sys: kSys, prop: kProp, k: 1 }
          )
        ).toBe(false);
      }
    },
    { arbitrary: { runs: 20 } }
  );
});

describe("Layer 3: Decision #10 Active Disambiguation", () => {
  it.prop(
    "resolves any hidden hypothesis among distinct binary bitvectors via minimax distinguishing probes",
    {
      bits: Arbitrary.schema(
        Schema.Array(
          Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }))
        ).check(Schema.isMinLength(2), Schema.isMaxLength(6))
      ),
      secretIdx: intRange(0, 5),
    },
    ({ bits, secretIdx }) => {
      const unique = [...new Set(bits)];
      if (unique.length < 2) {
        return;
      }
      const probes = [0, 1, 2, 3];
      const hypotheses: Hypothesis<number, number>[] = unique.map((mask) => ({
        id: `h_${mask}`,
        predict: (bit) => (mask >> bit) & 1,
      }));
      const target = hypotheses[secretIdx % hypotheses.length] as Hypothesis<
        number,
        number
      >;
      const obs: Observation<number, number>[] = [];

      let steps = 0;
      let prevCount = hypotheses.length;
      while (steps <= probes.length) {
        const res = findDistinguishingProbe(hypotheses, probes, obs);
        if (res.status === "resolved") {
          expect(res.winner.id).toBe(target.id);
          return;
        }
        expect(res.status).toBe("probe");
        if (res.status === "probe") {
          expect(res.worstCaseRemaining).toBeLessThan(prevCount);
          const outcome = target.predict(res.probe);
          obs.push({ probe: res.probe, outcome });
          prevCount = hypotheses.filter((h) =>
            obs.every((o) => h.predict(o.probe) === o.outcome)
          ).length;
        }
        steps += 1;
      }
      throw new Error(
        "Active disambiguation failed to resolve distinct hypotheses"
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "uses structural equality for non-primitive object/array outcomes in findDistinguishingProbe",
    { v1: intRange(1, 50), v2: intRange(51, 100) },
    ({ v1, v2 }) => {
      const hyps: Hypothesis<string, { readonly nested: readonly number[] }>[] =
        [
          {
            id: "h1",
            predict: (p) =>
              p === "same" ? { nested: [v1, 0] } : { nested: [v1] },
          },
          {
            id: "h2",
            predict: (p) =>
              p === "same" ? { nested: [v1, 0] } : { nested: [v2] },
          },
        ];
      const res = findDistinguishingProbe(
        hyps,
        ["same", "diff"],
        [{ probe: "same", outcome: { nested: [v1, 0] } }]
      );
      expect(res.status).toBe("probe");
      if (res.status === "probe") {
        expect(res.probe).toBe("diff");
        expect(res.worstCaseRemaining).toBe(1);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "does not collide or crash on plain JS objects mimicking Val tags (`{ tag: 'null', secret }` or `{ tag: 'arr', data }`)",
    { a: intRange(1, 50), b: intRange(51, 100) },
    ({ a, b }) => {
      const spoofNull: Hypothesis<
        string,
        { readonly secret: number; readonly tag: string }
      >[] = [
        { id: "h1", predict: () => ({ secret: a, tag: "null" }) },
        { id: "h2", predict: () => ({ secret: b, tag: "null" }) },
      ];
      const r1 = findDistinguishingProbe(spoofNull, ["p"], []);
      expect(r1.status).toBe("probe");
      if (r1.status === "probe") {
        expect(r1.probe).toBe("p");
        expect(r1.worstCaseRemaining).toBe(1);
      }

      const spoofArr: Hypothesis<
        string,
        { readonly data: number; readonly tag: string }
      >[] = [
        { id: "h1", predict: () => ({ data: a, tag: "arr" }) },
        { id: "h2", predict: () => ({ data: b, tag: "arr" }) },
      ];
      const r2 = findDistinguishingProbe(spoofArr, ["p"], []);
      expect(r2.status).toBe("probe");
      if (r2.status === "probe") {
        expect(r2.probe).toBe("p");
        expect(r2.worstCaseRemaining).toBe(1);
      }

      // Round-2 Blocker 4: spoofed `{ tag: "hole", id }` (not `label`), NaN vs null, BigInt, and cyclic objects!
      const spoofHole = findDistinguishingProbe(
        [
          { id: "h1", predict: () => ({ id: `A${a}`, tag: "hole" }) },
          { id: "h2", predict: () => ({ id: `B${b}`, tag: "hole" }) },
        ],
        ["p"],
        []
      );
      expect(spoofHole.status).toBe("probe");

      const nanVsNull = findDistinguishingProbe<
        string,
        { readonly a: number | null }
      >(
        [
          { id: "h1", predict: () => ({ a: Number.NaN }) },
          { id: "h2", predict: () => ({ a: null }) },
        ],
        ["p"],
        []
      );
      expect(nanVsNull.status).toBe("probe");

      const bigIntObj = findDistinguishingProbe(
        [
          { id: "h1", predict: () => ({ n: BigInt(a) }) },
          { id: "h2", predict: () => ({ n: BigInt(b) }) },
        ],
        ["p"],
        []
      );
      expect(bigIntObj.status).toBe("probe");

      const cyc1: Record<string, unknown> = { label: a };
      cyc1.self = cyc1;
      const cyc2: Record<string, unknown> = { label: b };
      cyc2.self = cyc2;
      const cycRes = findDistinguishingProbe(
        [
          { id: "h1", predict: () => cyc1 },
          { id: "h2", predict: () => cyc2 },
        ],
        ["p"],
        []
      );
      expect(cycRes.status).toBe("probe");

      // Round-3 Blocker 2: sparse arrays in `isCanonVal` MUST NOT crash or collide with empty `Val`s,
      // and non-cyclic DAG reference sharing MUST preserve structural equality!
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => ({ fields: new Array(1), tag: "obj" }) },
            { id: "h2", predict: () => V_NULL },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => ({ items: new Array(1), tag: "arr" }) },
            { id: "h2", predict: () => vArr([]) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            {
              id: "h1",
              predict: () => ({ args: new Array(1), ctor: "C", tag: "adt" }),
            },
            { id: "h2", predict: () => vAdt("C", []) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");

      const shared = { a };
      const dagRes = findDistinguishingProbe(
        [
          { id: "h_shared", predict: () => [shared, shared] },
          { id: "h_fresh", predict: () => [{ a }, { a }] },
        ],
        ["p"],
        [{ outcome: [{ a }, { a }], probe: "p" }]
      );
      expect(dagRes.status).toBe("indistinguishable");

      // Round-3 Risk 2: built-ins (`Date`, `RegExp`, `Map`, `Set`, `Error`), distinct `Symbol`, and unreduced `rat`
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => new Map([["k", a]]) },
            { id: "h2", predict: () => ({}) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => new Date(a * 1000) },
            { id: "h2", predict: () => new Date(b * 1000) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => Symbol(`x${a}`) },
            { id: "h2", predict: () => Symbol(`x${a}`) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            {
              id: "h1",
              predict: () => ({ tag: "rat", value: { den: 4n, num: 2n } }),
            },
            { id: "h2", predict: () => vRat(rat(1n, 2n)) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");

      // Round-4 Risk 2: raw ArrayBuffer distinguishes cleanly and deep Val DAGs run in O(depth) via memoization
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => new ArrayBuffer(4) },
            { id: "h2", predict: () => new ArrayBuffer(8) },
            { id: "h3", predict: () => ({}) },
          ],
          ["p"],
          []
        ).status
      ).toBe("probe");
      let dagA: unknown = vRat(rat(BigInt(a)));
      let dagB: unknown = vRat(rat(BigInt(b)));
      let dagA2: unknown = vRat(rat(BigInt(a)));
      for (let d = 0; d < 64; d++) {
        dagA = vArr([
          dagA as ReturnType<typeof vRat>,
          dagA as ReturnType<typeof vRat>,
        ]);
        dagA2 = vArr([
          dagA2 as ReturnType<typeof vRat>,
          dagA2 as ReturnType<typeof vRat>,
        ]);
        dagB = vArr([
          dagB as ReturnType<typeof vRat>,
          dagB as ReturnType<typeof vRat>,
        ]);
      }
      expect(
        findDistinguishingProbe<string, unknown>(
          [
            { id: "h1", predict: () => dagA },
            { id: "h2", predict: () => dagB },
          ],
          ["p"],
          [{ outcome: dagA2, probe: "p" }]
        ).status
      ).toBe("resolved");
    },
    { arbitrary: { runs: 20 } }
  );
});
