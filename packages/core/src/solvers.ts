/**
 * UNTRUSTED Lazy DPLL(T) + Nelson-Oppen SMT Solver Coordinator.
 * Combines `solvers-sat.ts` (SAT + LRAT), `solvers-arith.ts` (LRA/LIA Farkas+Split),
 * and `euf-chase.ts` (EUF Congruence Closure) over BOTH real (`LRA`) and integer (`LIA`) domains.
 *
 * Every UNSAT result is packaged into a `ProofCert` (`tag: "dpllT"`) and
 * mechanically verified by `checkProof` in `proof-kernel.ts` BEFORE returning!
 */
import { CongruenceEngine, type FTerm, ftApp } from "./euf-chase.ts";
import {
  type Clause,
  type CNF,
  checkProof,
  type LinIneq,
  type Lit,
  negLit,
  normalizeLinIneq,
  type ProofCert,
  type ProofClaim,
  type TheoryAtom,
  type TheoryLemmaProof,
} from "./proof-kernel.ts";
import {
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
} from "./rational.ts";
import { solveLIA, solveLRA } from "./solvers-arith.ts";
import { solveSat } from "./solvers-sat.ts";

export interface SmtProblem {
  readonly atoms: ReadonlyMap<number, TheoryAtom>;
  readonly cnf: CNF;
  readonly domain: "real" | "int";
  /** Optional Nelson-Oppen shared variables: varName -> linear coordinate index. */
  readonly sharedVars?: ReadonlyMap<string, number>;
}

export type SmtResult =
  | {
      readonly status: "sat";
      readonly boolModel: ReadonlyMap<number, boolean>;
      readonly arithModel: readonly Rational[];
    }
  | {
      readonly status: "unsat";
      readonly cert: ProofCert;
      readonly claim: ProofClaim;
    }
  | { readonly status: "unknown"; readonly reason: string };

/** Constructs a canonical linear `TheoryAtom` (`a·x <= b` or strict `a·x < b`); negation is derived mechanically by `normalizeLinIneq`. */
export const makeIntLinAtom = (
  coeffs: readonly Rational[],
  rhs: Rational,
  strict?: boolean
): TheoryAtom => ({
  tag: "lin",
  ineq: strict ? { coeffs, rhs, strict: true } : { coeffs, rhs },
});

/** Constructs an EUF equality `TheoryAtom` (`lhs = rhs`). */
export const makeEqAtom = (lhs: FTerm, rhs: FTerm): TheoryAtom => ({
  tag: "eq",
  lhs,
  rhs,
});

/** Shared variable `vName` represented as a non-rigid 0-ary uninterpreted symbol term. */
export const sharedVarTerm = (vName: string): FTerm =>
  ftApp(`var:${vName}`, []);

const makeEqLinIneqs = (i: number, j: number): readonly [LinIneq, LinIneq] => {
  if (i === j) {
    return [
      { coeffs: [], rhs: RAT_ZERO },
      { coeffs: [], rhs: RAT_ZERO },
    ];
  }
  const len = Math.max(i, j) + 1;
  const c1: Rational[] = Array.from({ length: len }, () => RAT_ZERO);
  const c2: Rational[] = Array.from({ length: len }, () => RAT_ZERO);
  c1[i] = RAT_ONE;
  c1[j] = RAT_NEG_ONE;
  c2[i] = RAT_NEG_ONE;
  c2[j] = RAT_ONE;
  return [
    { coeffs: c1, rhs: RAT_ZERO },
    { coeffs: c2, rhs: RAT_ZERO },
  ];
};

/**
 * Lazy DPLL(T) with Nelson-Oppen equality sharing for SAT + EUF + LRA/LIA.
 * Soundness guarantee: NEVER returns `unsat` without passing `checkProof`.
 */
export const solveSmt = (problem: SmtProblem, maxRounds = 128): SmtResult => {
  const baseCnf: Clause[] = [...problem.cnf];
  const atoms = new Map<number, TheoryAtom>(problem.atoms);
  let nextAuxVar = 1;
  for (const cl of baseCnf) {
    for (const l of cl) {
      if (l.v >= nextAuxVar) {
        nextAuxVar = l.v + 1;
      }
    }
  }
  for (const k of atoms.keys()) {
    if (k >= nextAuxVar) {
      nextAuxVar = k + 1;
    }
  }

  // Nelson-Oppen arrangement bridge for shared variables over BOTH `real` and `int`:
  // x_i = x_j <=> (x_i - x_j <= 0) /\ (x_j - x_i <= 0)
  const sharedEntries = [...(problem.sharedVars?.entries() ?? [])];
  if (sharedEntries.length >= 2) {
    const bridgeVarsNeeded =
      ((sharedEntries.length * (sharedEntries.length - 1)) / 2) * 3;
    if (
      !Number.isSafeInteger(nextAuxVar) ||
      nextAuxVar + bridgeVarsNeeded > Number.MAX_SAFE_INTEGER
    ) {
      return {
        status: "unknown",
        reason:
          "SMT variable IDs exceed safe integer range for Nelson-Oppen bridge",
      };
    }
    for (let a = 0; a < sharedEntries.length; a++) {
      for (let b = a + 1; b < sharedEntries.length; b++) {
        const [na, ia] = sharedEntries[a] as [string, number];
        const [nb, ib] = sharedEntries[b] as [string, number];
        const eqVar = nextAuxVar++;
        const leVar = nextAuxVar++;
        const geVar = nextAuxVar++;
        const [leIneq, geIneq] = makeEqLinIneqs(ia, ib);
        atoms.set(eqVar, makeEqAtom(sharedVarTerm(na), sharedVarTerm(nb)));
        atoms.set(leVar, makeIntLinAtom(leIneq.coeffs, leIneq.rhs));
        atoms.set(geVar, makeIntLinAtom(geIneq.coeffs, geIneq.rhs));
        baseCnf.push([
          { v: eqVar, pos: false },
          { v: leVar, pos: true },
        ]);
        baseCnf.push([
          { v: eqVar, pos: false },
          { v: geVar, pos: true },
        ]);
        baseCnf.push([
          { v: eqVar, pos: true },
          { v: leVar, pos: false },
          { v: geVar, pos: false },
        ]);
      }
    }
  }

  const workingCnf: Clause[] = [...baseCnf];
  const lemmas: TheoryLemmaProof[] = [];

  for (let round = 0; round < maxRounds; round++) {
    const sat = solveSat(workingCnf);
    if (sat.status === "unsat") {
      const cert: ProofCert = { tag: "dpllT", lemmas, rupSteps: sat.steps };
      const claim: ProofClaim = {
        tag: "dpllTUnsat",
        cnf: baseCnf,
        atoms,
        domain: problem.domain,
      };
      if (!checkProof(cert, claim)) {
        throw new Error("Internal DPLL(T) De Bruijn verification failure");
      }
      return { status: "unsat", cert, claim };
    }

    const model = sat.model;

    // 1. Check EUF theory consistency under current Boolean assignment
    const cong = new CongruenceEngine();
    const posEqLits: Lit[] = [];
    const negEqLits: { lit: Lit; lhs: FTerm; rhs: FTerm }[] = [];
    for (const [v, atom] of atoms) {
      if (atom.tag !== "eq") {
        continue;
      }
      const val = model.get(v);
      if (val === undefined) {
        continue;
      }
      if (val) {
        posEqLits.push({ v, pos: true });
        cong.assertEq(atom.lhs, atom.rhs);
      } else {
        negEqLits.push({
          lit: { v, pos: false },
          lhs: atom.lhs,
          rhs: atom.rhs,
        });
      }
    }

    const rigid = cong.findRigidConflict();
    if (rigid !== undefined) {
      const clause: Clause = posEqLits.map(negLit);
      lemmas.push({
        clause,
        proof: {
          tag: "congConflict",
          cert: rigid.cert,
          c1: rigid.c1,
          c2: rigid.c2,
        },
      });
      workingCnf.push(clause);
      continue;
    }

    let eufBlocked = false;
    for (const neq of negEqLits) {
      if (cong.areEqual(neq.lhs, neq.rhs)) {
        const cert = cong.explain(neq.lhs, neq.rhs);
        if (cert !== undefined) {
          const allActive: Lit[] = [...posEqLits, neq.lit];
          const clause: Clause = allActive.map(negLit);
          lemmas.push({
            clause,
            proof: { tag: "congEq", cert, negLitIdx: allActive.length - 1 },
          });
          workingCnf.push(clause);
          eufBlocked = true;
          break;
        }
      }
    }
    if (eufBlocked) {
      continue;
    }

    // 2. Check Linear Arithmetic (LRA / LIA) consistency using canonical domain negation
    const linLits: Lit[] = [];
    const linSys: LinIneq[] = [];
    for (const [v, atom] of atoms) {
      if (atom.tag !== "lin") {
        continue;
      }
      const val = model.get(v);
      if (val === undefined) {
        continue;
      }
      linLits.push({ v, pos: val });
      linSys.push(normalizeLinIneq(atom.ineq, problem.domain, !val));
    }

    if (linSys.length === 0) {
      return { status: "sat", boolModel: model, arithModel: [] };
    }
    const arith =
      problem.domain === "int" ? solveLIA(linSys) : solveLRA(linSys);
    if (arith.status === "sat") {
      return { status: "sat", boolModel: model, arithModel: arith.model };
    }
    if (arith.status === "unknown") {
      return { status: "unknown", reason: arith.reason };
    }

    const clause: Clause = linLits.map(negLit);
    lemmas.push({
      clause,
      proof: {
        tag: "farkasSplit",
        cert: arith.cert,
        domain: problem.domain,
      },
    });
    workingCnf.push(clause);
  }
  return {
    status: "unknown",
    reason: `DPLL(T) exceeded max rounds (${maxRounds})`,
  };
};

/** Helper to construct a linear inequality `a·x <= b` from integer coefficients. */
export const makeLinIneq = (
  coeffs: readonly number[],
  rhs: number,
  strict?: boolean
): LinIneq => ({
  coeffs: coeffs.map((c) => rat(BigInt(c))),
  rhs: rat(BigInt(rhs)),
  ...(strict ? { strict: true } : {}),
});
