/**
 * Unified 9-Primitive De Bruijn Proof Kernel (`checkProof`, `verifyProof`)
 * & Primitive 9 (`combine`: `combineAnd`, `combineCases`, `dpllT`).
 *
 * ZERO solver heuristics live here. Rejects `vacuous` proofs, typed `hole` claims,
 * and every invalid certificate across all 9 canonical primitives.
 */
import type { WfsCert } from "./datalog-ir.ts";
import {
  type CongCert,
  checkCongCert,
  checkCongConflictCert,
  type FTerm,
} from "./euf-chase.ts";
import {
  type Clause,
  type CNF,
  checkFarkasSplitCert,
  checkFinInvariant,
  checkFinKInduction,
  checkFinRanking,
  checkFinRefinement,
  checkRupCert,
  checkSosCert,
  checkWfsCert,
  type FarkasSplitCert,
  type FinSys,
  type LinIneq,
  type Lit,
  type LogicWorld,
  negLit,
  normalizeLinIneq,
  type Poly,
  type RupStep,
  type SosTerm,
} from "./proof-checkers.ts";
import { BEL_T, BEL_U, type Bel, type Val } from "./value.ts";

export * from "./proof-checkers.ts";

export type TheoryAtom =
  | { readonly tag: "lin"; readonly ineq: LinIneq }
  | { readonly tag: "eq"; readonly lhs: FTerm; readonly rhs: FTerm };

export interface TheoryLemmaProof {
  readonly clause: Clause;
  readonly proof:
    | {
        readonly tag: "farkasSplit";
        readonly cert: FarkasSplitCert;
        readonly domain: "real" | "int";
      }
    | {
        readonly tag: "congEq";
        readonly cert: CongCert;
        readonly negLitIdx: number;
      }
    | {
        readonly tag: "congConflict";
        readonly cert: CongCert;
        readonly c1: Val;
        readonly c2: Val;
      };
}

export type ProofClaim =
  | {
      readonly tag: "deriv";
      readonly world: LogicWorld;
      readonly target: string;
    }
  | { readonly tag: "rupUnsat"; readonly cnf: CNF }
  | {
      readonly tag: "linUnsat";
      readonly sys: readonly LinIneq[];
      readonly domain: "real" | "int";
    }
  | {
      readonly tag: "eufEq";
      readonly eqs: readonly (readonly [FTerm, FTerm])[];
      readonly lhs: FTerm;
      readonly rhs: FTerm;
    }
  | {
      readonly tag: "eufUnsat";
      readonly eqs: readonly (readonly [FTerm, FTerm])[];
    }
  | { readonly tag: "polyNonneg"; readonly poly: Poly }
  | {
      readonly tag: "invSafe";
      readonly sys: FinSys;
      readonly prop: ReadonlySet<string>;
    }
  | {
      readonly tag: "kIndSafe";
      readonly sys: FinSys;
      readonly prop: ReadonlySet<string>;
      readonly k: number;
    }
  | {
      readonly tag: "rankLive";
      readonly sys: FinSys;
      readonly goal: ReadonlySet<string>;
      readonly act: ReadonlyMap<string, ReadonlySet<string>>;
    }
  | { readonly tag: "refines"; readonly conc: FinSys; readonly abs: FinSys }
  | {
      readonly tag: "dpllTUnsat";
      readonly cnf: CNF;
      readonly atoms: ReadonlyMap<number, TheoryAtom>;
      readonly domain: "real" | "int";
    }
  | {
      readonly tag: "conj";
      readonly left: ProofClaim;
      readonly right: ProofClaim;
    }
  | {
      readonly tag: "cases";
      readonly onFalse: ProofClaim;
      readonly onTrue: ProofClaim;
    }
  | { readonly tag: "hole"; readonly name: string };

export type ProofCert =
  | { readonly tag: "vacuous" }
  | { readonly tag: "deriv"; readonly cert: WfsCert }
  | { readonly tag: "rup"; readonly steps: readonly RupStep[] }
  | { readonly tag: "farkasSplit"; readonly cert: FarkasSplitCert }
  | { readonly tag: "cong"; readonly cert: CongCert }
  | {
      readonly tag: "congConflict";
      readonly cert: CongCert;
      readonly c1: Val;
      readonly c2: Val;
    }
  | { readonly tag: "sos"; readonly terms: readonly SosTerm[] }
  | { readonly tag: "inv"; readonly inv: ReadonlySet<string> }
  | { readonly tag: "kInd"; readonly k: number }
  | {
      readonly tag: "ranking";
      readonly inv: ReadonlySet<string>;
      readonly rank: ReadonlyMap<string, bigint>;
    }
  | { readonly tag: "refine"; readonly map: ReadonlyMap<string, string> }
  | {
      readonly tag: "dpllT";
      readonly lemmas: readonly TheoryLemmaProof[];
      readonly rupSteps: readonly RupStep[];
    }
  | {
      readonly tag: "combineAnd";
      readonly left: ProofCert;
      readonly right: ProofCert;
    }
  | {
      readonly tag: "combineCases";
      readonly onFalse: ProofCert;
      readonly onTrue: ProofCert;
    };

const checkTheoryLemma = (
  lemma: TheoryLemmaProof,
  atoms: ReadonlyMap<number, TheoryAtom>,
  domain: "real" | "int"
): boolean => {
  if (lemma.clause.length === 0) {
    return false;
  }
  const negLits = lemma.clause.map(negLit);
  switch (lemma.proof.tag) {
    case "farkasSplit": {
      if (lemma.proof.domain !== domain) {
        return false;
      }
      const sys: LinIneq[] = [];
      for (const l of negLits) {
        const a = atoms.get(l.v);
        if (a === undefined || a.tag !== "lin") {
          return false;
        }
        sys.push(normalizeLinIneq(a.ineq, domain, !l.pos));
      }
      return checkFarkasSplitCert(sys, lemma.proof.cert, domain);
    }
    case "congConflict": {
      const eqs: (readonly [FTerm, FTerm])[] = [];
      for (const l of negLits) {
        const a = atoms.get(l.v);
        if (a === undefined || a.tag !== "eq" || !l.pos) {
          return false;
        }
        eqs.push([a.lhs, a.rhs]);
      }
      return checkCongConflictCert(
        eqs,
        lemma.proof.cert,
        lemma.proof.c1,
        lemma.proof.c2
      );
    }
    case "congEq": {
      const targetLit = negLits[lemma.proof.negLitIdx];
      if (targetLit === undefined || targetLit.pos) {
        return false;
      }
      const targetAtom = atoms.get(targetLit.v);
      if (targetAtom === undefined || targetAtom.tag !== "eq") {
        return false;
      }
      const eqs: (readonly [FTerm, FTerm])[] = [];
      for (let i = 0; i < negLits.length; i++) {
        if (i === lemma.proof.negLitIdx) {
          continue;
        }
        const l = negLits[i] as Lit;
        const a = atoms.get(l.v);
        if (a === undefined || a.tag !== "eq" || !l.pos) {
          return false;
        }
        eqs.push([a.lhs, a.rhs]);
      }
      return checkCongCert(
        eqs,
        lemma.proof.cert,
        targetAtom.lhs,
        targetAtom.rhs
      );
    }
    default: {
      const _exhaustive: never = lemma.proof;
      return _exhaustive;
    }
  }
};

export interface ProofVerdict {
  readonly ok: boolean;
  readonly reason?: string;
  readonly truth: Bel;
}

export const checkProof = (cert: ProofCert, claim: ProofClaim): boolean => {
  if (cert.tag === "vacuous" || claim.tag === "hole") {
    return false;
  }
  switch (claim.tag) {
    case "deriv":
      return (
        cert.tag === "deriv" &&
        checkWfsCert(claim.world, cert.cert, claim.target)
      );
    case "rupUnsat":
      return cert.tag === "rup" && checkRupCert(claim.cnf, cert.steps);
    case "linUnsat":
      return (
        cert.tag === "farkasSplit" &&
        checkFarkasSplitCert(claim.sys, cert.cert, claim.domain)
      );
    case "eufEq":
      return (
        cert.tag === "cong" &&
        checkCongCert(claim.eqs, cert.cert, claim.lhs, claim.rhs)
      );
    case "eufUnsat":
      return (
        cert.tag === "congConflict" &&
        claim.eqs.length > 0 &&
        checkCongConflictCert(claim.eqs, cert.cert, cert.c1, cert.c2)
      );
    case "polyNonneg":
      return cert.tag === "sos" && checkSosCert(claim.poly, cert.terms);
    case "invSafe":
      return (
        cert.tag === "inv" && checkFinInvariant(claim.sys, cert.inv, claim.prop)
      );
    case "kIndSafe":
      return (
        cert.tag === "kInd" &&
        cert.k === claim.k &&
        checkFinKInduction(claim.sys, claim.prop, cert.k)
      );
    case "rankLive":
      return (
        cert.tag === "ranking" &&
        checkFinRanking(claim.sys, cert.inv, claim.goal, claim.act, cert.rank)
      );
    case "refines":
      return (
        cert.tag === "refine" &&
        checkFinRefinement(claim.conc, claim.abs, cert.map)
      );
    case "dpllTUnsat": {
      if (cert.tag !== "dpllT" || claim.cnf.length === 0) {
        return false;
      }
      const augmented: Clause[] = [...claim.cnf];
      for (const lemma of cert.lemmas) {
        if (!checkTheoryLemma(lemma, claim.atoms, claim.domain)) {
          return false;
        }
        augmented.push(lemma.clause);
      }
      return checkRupCert(augmented, cert.rupSteps);
    }
    case "conj":
      return (
        cert.tag === "combineAnd" &&
        checkProof(cert.left, claim.left) &&
        checkProof(cert.right, claim.right)
      );
    case "cases":
      return (
        cert.tag === "combineCases" &&
        checkProof(cert.onFalse, claim.onFalse) &&
        checkProof(cert.onTrue, claim.onTrue)
      );
    default: {
      const _exhaustive: never = claim;
      return _exhaustive;
    }
  }
};

export const verifyProof = (
  cert: ProofCert,
  claim: ProofClaim
): ProofVerdict => {
  if (claim.tag === "hole") {
    return {
      ok: false,
      truth: BEL_U,
      reason: `Typed hole "${claim.name}" cannot be certified`,
    };
  }
  if (checkProof(cert, claim)) {
    return { ok: true, truth: BEL_T };
  }
  return {
    ok: false,
    truth: BEL_U,
    reason: `De Bruijn kernel rejected "${cert.tag}" certificate for "${claim.tag}" claim`,
  };
};
