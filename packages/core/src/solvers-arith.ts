/**
 * UNTRUSTED Exact-Rational Arithmetic & Polynomial Solvers:
 *  - `solveLRA`: Exact Q Infinitesimal Dual Simplex (Bland's rule, `QueryAndSolverOpt.lean`)
 *  - `solveLIA`: Branch-and-bound integer dichotomy + GCD cuts emitting `FarkasSplitCert`
 *  - `solveSOS`: Exact Q LDL^T Gram-matrix + quartic parameter search emitting `SosTerm[]`
 */
import {
  checkFarkasSplitCert,
  type FarkasSplitCert,
  type LinIneq,
} from "./proof-kernel.ts";
import {
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAdd,
  ratCeil,
  ratCmp,
  ratDiv,
  ratEq,
  ratFloor,
  ratIsInt,
  ratMul,
  ratNeg,
  ratSub,
} from "./rational.ts";

export { type SosResult, solveSOS } from "./solvers-sos.ts";

/* ── 1. Exact Q Infinitesimal Dual Simplex (LRA) ───────────────────────── */

export type LinResult =
  | { readonly status: "sat"; readonly model: readonly Rational[] }
  | { readonly status: "unsat"; readonly cert: FarkasSplitCert }
  | { readonly status: "unknown"; readonly reason: string };

type Inf = readonly [Rational, Rational]; // [q, k] representing q + k*δ
const INF0: Inf = [RAT_ZERO, RAT_ZERO];
const RAT_TWO = rat(2n);
const infCmp = (a: Inf, b: Inf): number =>
  ratCmp(a[0], b[0]) || ratCmp(a[1], b[1]);
const infAdd = (a: Inf, b: Inf): Inf => [
  ratAdd(a[0], b[0]),
  ratAdd(a[1], b[1]),
];
const infSub = (a: Inf, b: Inf): Inf => [
  ratSub(a[0], b[0]),
  ratSub(a[1], b[1]),
];
const infScale = (c: Rational, a: Inf): Inf => [
  ratMul(c, a[0]),
  ratMul(c, a[1]),
];

const farkasUnsat = (
  sys: readonly LinIneq[],
  weights: readonly Rational[]
): LinResult => {
  const cert: FarkasSplitCert = { tag: "farkas", weights };
  if (!checkFarkasSplitCert(sys, cert, "real")) {
    throw new Error("Internal LRA Farkas verification failure");
  }
  return { status: "unsat", cert };
};

export const solveLRA = (
  sys: readonly LinIneq[],
  maxPivots = 10_000
): LinResult => {
  const m = sys.length;
  if (m === 0) {
    return { status: "sat", model: [] };
  }
  const n = sys.reduce((mx, q) => Math.max(mx, q.coeffs.length), 0);
  const total = n + m;
  const tab: Map<number, Rational>[] = [];
  const basic: number[] = [];
  const upper: (Inf | undefined)[] = Array.from({ length: total });
  const val: Inf[] = Array.from({ length: total }, () => INF0);

  for (let i = 0; i < m; i++) {
    const q = sys[i] as LinIneq;
    const row = new Map<number, Rational>();
    for (let j = 0; j < q.coeffs.length; j++) {
      const c = q.coeffs[j] as Rational;
      if (!ratEq(c, RAT_ZERO)) {
        row.set(j, c);
      }
    }
    const u: Inf = [q.rhs, q.strict ? RAT_NEG_ONE : RAT_ZERO];
    if (row.size === 0 && infCmp(INF0, u) > 0) {
      return farkasUnsat(
        sys,
        Array.from({ length: m }, (_, j) => (j === i ? RAT_ONE : RAT_ZERO))
      );
    }
    tab.push(row);
    basic.push(n + i);
    upper[n + i] = u;
  }

  for (let pivots = 0; pivots <= maxPivots; pivots++) {
    let [leaveRow, leaveVar] = [-1, total];
    for (let r = 0; r < m; r++) {
      const bv = basic[r] as number;
      const u = upper[bv];
      if (u !== undefined && infCmp(val[bv] as Inf, u) > 0 && bv < leaveVar) {
        [leaveRow, leaveVar] = [r, bv];
      }
    }
    if (leaveRow === -1) {
      let delta = RAT_ONE;
      const hasK = val.slice(0, n).some((v) => !ratEq(v[1], RAT_ZERO));
      if (hasK) {
        for (let i = 0; i < m; i++) {
          const [lhs, rhs] = [val[n + i] as Inf, upper[n + i] as Inf];
          if (ratCmp(lhs[0], rhs[0]) < 0 && ratCmp(rhs[1], lhs[1]) < 0) {
            const cand = ratDiv(
              ratSub(rhs[0], lhs[0]),
              ratMul(RAT_TWO, ratSub(lhs[1], rhs[1]))
            );
            if (ratCmp(cand, delta) < 0) {
              delta = cand;
            }
          }
        }
      }
      return {
        status: "sat",
        model: Array.from({ length: n }, (_, j) => {
          const [q, k] = val[j] as Inf;
          return hasK && !ratEq(k, RAT_ZERO) ? ratAdd(q, ratMul(k, delta)) : q;
        }),
      };
    }

    const lRow = tab[leaveRow] as Map<number, Rational>;
    let [enterVar, pivotCoeff]: [number, Rational | undefined] = [
      total,
      undefined,
    ];
    for (const [c, a] of lRow) {
      if (c >= enterVar) {
        continue;
      }
      const cmp = ratCmp(a, RAT_ZERO);
      const uC = upper[c];
      if (
        cmp > 0 ||
        (cmp < 0 && (uC === undefined || infCmp(val[c] as Inf, uC) < 0))
      ) {
        [enterVar, pivotCoeff] = [c, a];
      }
    }
    if (pivotCoeff === undefined) {
      const weights: Rational[] = Array.from({ length: m }, () => RAT_ZERO);
      weights[leaveVar - n] = RAT_ONE;
      for (const [c, a] of lRow) {
        weights[c - n] = ratNeg(a);
      }
      return farkasUnsat(sys, weights);
    }
    if (pivots === maxPivots) {
      break;
    }

    const bound = upper[leaveVar] as Inf;
    const invP = ratDiv(RAT_ONE, pivotCoeff);
    const dE = infScale(invP, infSub(bound, val[leaveVar] as Inf));
    val[enterVar] = infAdd(val[enterVar] as Inf, dE);
    val[leaveVar] = bound;
    const newRow = new Map<number, Rational>([[leaveVar, invP]]);
    for (const [c, a] of lRow) {
      if (c !== enterVar) {
        newRow.set(c, ratNeg(ratMul(a, invP)));
      }
    }
    tab[leaveRow] = newRow;
    for (let r = 0; r < m; r++) {
      const rMap =
        r === leaveRow ? undefined : (tab[r] as Map<number, Rational>);
      const f = rMap?.get(enterVar);
      if (f === undefined || rMap === undefined) {
        continue;
      }
      const bv = basic[r] as number;
      val[bv] = infAdd(val[bv] as Inf, infScale(f, dE));
      rMap.delete(enterVar);
      for (const [c, nc] of newRow) {
        const upd = ratAdd(rMap.get(c) ?? RAT_ZERO, ratMul(f, nc));
        ratEq(upd, RAT_ZERO) ? rMap.delete(c) : rMap.set(c, upd);
      }
    }
    basic[leaveRow] = enterVar;
  }
  return {
    status: "unknown",
    reason: `Dual Simplex pivot budget (${maxPivots}) reached`,
  };
};

/* ── 2. Exact Linear Integer Arithmetic (LIA) Branch-and-Bound + GCD Cuts ─ */

const unitIneq = (varIdx: number, coeff: Rational, rhs: Rational): LinIneq => {
  const coeffs: Rational[] = Array.from({ length: varIdx + 1 }, () => RAT_ZERO);
  coeffs[varIdx] = coeff;
  return { coeffs, rhs };
};

const bigGcd = (a: bigint, b: bigint): bigint => {
  let [x, y] = [a < 0n ? -a : a, b < 0n ? -b : b];
  while (y !== 0n) {
    [x, y] = [y, x % y];
  }
  return x;
};

const dotModel = (cs: readonly bigint[], m: readonly Rational[]): Rational =>
  cs.reduce(
    (s, ci, i) =>
      ci === 0n ? s : ratAdd(s, ratMul(rat(ci), m[i] ?? RAT_ZERO)),
    RAT_ZERO
  );

const findGcdCut = (
  curSys: readonly LinIneq[],
  model: readonly Rational[],
  usedCuts: ReadonlySet<string>
): { bound: bigint; coeffs: bigint[]; key: string } | undefined => {
  for (const ineq of curSys) {
    const lcm = ineq.coeffs.reduce(
      (l, c) => (l / (bigGcd(l, c.den) || 1n)) * c.den,
      1n
    );
    const intC = ineq.coeffs.map((c) => (c.num * lcm) / c.den);
    const g = intC.reduce(
      (acc, a) =>
        a === 0n ? acc : acc === 0n ? (a < 0n ? -a : a) : bigGcd(acc, a),
      0n
    );
    if (g === 0n) {
      continue;
    }
    const coeffs = intC.map((a) => a / g);
    const rhsDiv = ratDiv(ratMul(ineq.rhs, rat(lcm)), rat(g));
    const bound = ineq.strict ? ratCeil(rhsDiv) - 1n : ratFloor(rhsDiv);
    const key = `${coeffs.join(",")}<=${bound}`;
    if (
      ratCmp(rhsDiv, rat(bound)) > 0 &&
      ratCmp(dotModel(coeffs, model), rat(bound)) > 0 &&
      !usedCuts.has(key)
    ) {
      return { bound, coeffs, key };
    }
  }
  return undefined;
};

export const solveLIA = (
  sys: readonly LinIneq[],
  maxNodes = 256
): LinResult => {
  let nodes = 0;
  const search = (
    curSys: readonly LinIneq[],
    usedCuts: ReadonlySet<string>
  ): LinResult => {
    if (nodes >= maxNodes) {
      return {
        status: "unknown",
        reason: `LIA branch-and-bound node budget (${maxNodes}) reached`,
      };
    }
    nodes += 1;
    const lra = solveLRA(curSys);
    const fracIdx =
      lra.status === "sat" ? lra.model.findIndex((v) => !ratIsInt(v)) : -1;
    if (lra.status !== "sat" || fracIdx === -1) {
      return lra;
    }
    const split = (
      le: LinIneq,
      ge: LinIneq,
      used: ReadonlySet<string>,
      mk: (l: FarkasSplitCert, r: FarkasSplitCert) => FarkasSplitCert
    ): LinResult => {
      const left = search([le, ...curSys], used);
      if (left.status !== "unsat") {
        return left;
      }
      const right = search([ge, ...curSys], used);
      return right.status === "unsat"
        ? { status: "unsat", cert: mk(left.cert, right.cert) }
        : right;
    };
    const cut = findGcdCut(curSys, lra.model, usedCuts);
    if (cut !== undefined) {
      return split(
        { coeffs: cut.coeffs.map((c) => rat(c)), rhs: rat(cut.bound) },
        { coeffs: cut.coeffs.map((c) => rat(-c)), rhs: rat(-(cut.bound + 1n)) },
        new Set(usedCuts).add(cut.key),
        (left, right) => ({
          bound: cut.bound,
          coeffs: cut.coeffs,
          left,
          right,
          tag: "linSplit",
        })
      );
    }
    const k = ratFloor(lra.model[fracIdx] as Rational);
    return split(
      unitIneq(fracIdx, RAT_ONE, rat(k)),
      unitIneq(fracIdx, RAT_NEG_ONE, rat(-(k + 1n))),
      usedCuts,
      (left, right) => ({
        bound: k,
        left,
        right,
        tag: "split",
        varIdx: fracIdx,
      })
    );
  };
  const res = search(sys, new Set());
  if (res.status === "unsat" && !checkFarkasSplitCert(sys, res.cert, "int")) {
    throw new Error("Internal LIA split verification failure");
  }
  return res;
};
