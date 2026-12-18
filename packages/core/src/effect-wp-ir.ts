/**
 * Canonical IR, exact-Q linear expression algebra, and De Bruijn Farkas/LIA
 * verification-condition discharger for Lion's 5-outcome Effect WP engine
 * (1:1 with `.lion/proofs/kernel-v2/EffectWP.lean`).
 */
import {
  type LinIneq,
  type ProofCert,
  type ProofClaim,
  verifyProof,
} from "./proof-kernel.ts";
import {
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  ratAdd,
  ratMul,
  ratNeg,
} from "./rational.ts";
import { solveLIA, solveLRA } from "./solvers-arith.ts";

export type WpDomain = "real" | "int";
export type WpMode = "must" | "partial";
export type WpCmpOp = "<=" | "<" | ">=" | ">" | "=";

export interface WpExpr {
  readonly const?: Rational;
  readonly terms?: Readonly<Record<string, Rational>>;
}

export interface WpIneq {
  readonly lhs: WpExpr;
  readonly op: WpCmpOp;
  readonly rhs: WpExpr;
}

export type WpStmt =
  | { readonly tag: "ret"; readonly expr: WpExpr }
  | {
      readonly tag: "let";
      readonly name: string;
      readonly expr: WpExpr;
      readonly body: WpStmt;
    }
  | {
      readonly tag: "get";
      readonly stateVar: string;
      readonly bind: string;
      readonly body: WpStmt;
    }
  | {
      readonly tag: "put";
      readonly stateVar: string;
      readonly expr: WpExpr;
      readonly body: WpStmt;
    }
  | {
      readonly tag: "assuming";
      readonly stateVar: string;
      readonly expr: WpExpr;
      readonly bind: string;
      readonly body: WpStmt;
      readonly cont: WpStmt;
    }
  | {
      readonly tag: "seq";
      readonly first: WpStmt;
      readonly bind: string;
      readonly cont: WpStmt;
    }
  | {
      readonly tag: "if";
      readonly cond: WpIneq;
      readonly thenBranch: WpStmt;
      readonly elseBranch: WpStmt;
    }
  | { readonly tag: "raise"; readonly error: string }
  | { readonly tag: "catch"; readonly body: WpStmt; readonly handler: WpStmt }
  | { readonly tag: "steer"; readonly kind: "wait" | "outOfFuel" | "blocked" }
  | {
      readonly tag: "recCall";
      readonly arg: WpExpr;
      readonly bind: string;
      readonly body: WpStmt;
    }
  | {
      readonly tag: "specHole";
      readonly id: string;
      readonly modifies?: readonly string[];
      readonly pre: readonly WpIneq[];
      readonly post: readonly WpIneq[];
      readonly bind: string;
      readonly body: WpStmt;
    };

export interface WpSpec {
  readonly domain: WpDomain;
  readonly inputVar?: string;
  readonly mode?: WpMode;
  readonly post: readonly WpIneq[];
  readonly pre: readonly WpIneq[];
  readonly program: WpStmt;
  readonly ranking?: WpExpr;
  readonly stateVars: readonly string[];
}

export interface HoleObligation {
  readonly forwardAssumptions: readonly WpIneq[];
  readonly id: string;
  readonly modifies?: readonly string[];
  readonly promisedPost: readonly WpIneq[];
  readonly requiredPre: readonly WpIneq[];
}

export type WpVerifyResult =
  | {
      readonly cert: ProofCert;
      readonly claim: ProofClaim;
      readonly isExecutable: true;
      readonly mode: WpMode;
      readonly status: "proved";
      readonly vcCount: number;
      readonly witness: Readonly<Record<string, Rational>>;
    }
  | {
      readonly holeObligations: readonly HoleObligation[];
      readonly isExecutable: false;
      readonly mode: WpMode;
      readonly status: "incomplete";
      readonly vcCount: number;
    }
  | {
      readonly counterexample: Readonly<Record<string, Rational>>;
      readonly failedVc: string;
      readonly reason: string;
      readonly status: "counterexample";
    }
  | { readonly reason: string; readonly status: "vacuous" }
  | { readonly reason: string; readonly status: "unknown" };

export interface WpRefineSpec {
  readonly domain: WpDomain;
  readonly equivalence?: boolean;
  readonly mode?: WpMode;
  readonly pre: readonly WpIneq[];
  readonly progA: WpStmt;
  readonly progB: WpStmt;
  readonly stateVars: readonly string[];
}

export type WpRefineResult =
  | {
      readonly cert: ProofCert;
      readonly claim: ProofClaim;
      readonly equivalence: boolean;
      readonly status: "proved";
      readonly vcCount: number;
      readonly witness: Readonly<Record<string, Rational>>;
    }
  | {
      readonly counterexample: Readonly<Record<string, Rational>>;
      readonly failedVc: string;
      readonly reason: string;
      readonly status: "counterexample";
    }
  | { readonly reason: string; readonly status: "vacuous" }
  | { readonly reason: string; readonly status: "unknown" };

export interface NormExpr {
  readonly c: Rational;
  readonly terms: ReadonlyMap<string, Rational>;
}

export interface SymIneq {
  readonly expr: NormExpr;
  readonly strict: boolean;
}

export interface VcItem {
  readonly assumptions: readonly SymIneq[];
  readonly goal: SymIneq | "false";
  readonly label: string;
}

export const ZERO_NORM: NormExpr = { c: RAT_ZERO, terms: new Map() };

export const normExpr = (e: WpExpr): NormExpr => {
  const terms = new Map<string, Rational>();
  if (e.terms !== undefined) {
    for (const [k, v] of Object.entries(e.terms)) {
      if (v.num !== 0n) {
        terms.set(k, v);
      }
    }
  }
  return { c: e.const ?? RAT_ZERO, terms };
};

const addNorm = (a: NormExpr, b: NormExpr, scale = RAT_ONE): NormExpr => {
  const terms = new Map(a.terms);
  for (const [k, v] of b.terms) {
    const next = ratAdd(terms.get(k) ?? RAT_ZERO, ratMul(v, scale));
    if (next.num === 0n) {
      terms.delete(k);
    } else {
      terms.set(k, next);
    }
  }
  return { c: ratAdd(a.c, ratMul(b.c, scale)), terms };
};

export const subNorm = (a: NormExpr, b: NormExpr): NormExpr =>
  addNorm(a, b, ratNeg(RAT_ONE));

export const substNorm = (
  e: NormExpr,
  env: ReadonlyMap<string, NormExpr>
): NormExpr => {
  let acc: NormExpr = { c: e.c, terms: new Map() };
  for (const [k, coeff] of e.terms) {
    const repl = env.get(k);
    if (repl === undefined) {
      const terms = new Map(acc.terms);
      const next = ratAdd(terms.get(k) ?? RAT_ZERO, coeff);
      if (next.num === 0n) {
        terms.delete(k);
      } else {
        terms.set(k, next);
      }
      acc = { c: acc.c, terms };
    } else {
      acc = addNorm(acc, repl, coeff);
    }
  }
  return acc;
};

export const varExpr = (name: string): NormExpr => ({
  c: RAT_ZERO,
  terms: new Map([[name, RAT_ONE]]),
});

export const toSymIneqs = (
  ineq: WpIneq,
  env: ReadonlyMap<string, NormExpr>
): SymIneq[] => {
  const diff = subNorm(
    substNorm(normExpr(ineq.lhs), env),
    substNorm(normExpr(ineq.rhs), env)
  );
  switch (ineq.op) {
    case "<=":
      return [{ expr: diff, strict: false }];
    case "<":
      return [{ expr: diff, strict: true }];
    case ">=":
      return [{ expr: subNorm(ZERO_NORM, diff), strict: false }];
    case ">":
      return [{ expr: subNorm(ZERO_NORM, diff), strict: true }];
    case "=":
      return [
        { expr: diff, strict: false },
        { expr: subNorm(ZERO_NORM, diff), strict: false },
      ];
    default: {
      const _exhaustive: never = ineq.op;
      return _exhaustive;
    }
  }
};

export const negateSym = (s: SymIneq): SymIneq => ({
  expr: subNorm(ZERO_NORM, s.expr),
  strict: !s.strict,
});

export const symToWpIneq = (s: SymIneq): WpIneq => {
  const terms: Record<string, Rational> = {};
  for (const [k, v] of s.expr.terms) {
    if (v.num !== 0n) {
      terms[k] = v;
    }
  }
  return {
    lhs: { const: s.expr.c, terms },
    op: s.strict ? "<" : "<=",
    rhs: { const: RAT_ZERO },
  };
};

const encodeSys = (
  ineqs: readonly SymIneq[]
): { readonly sys: LinIneq[]; readonly vars: string[] } => {
  const varSet = new Set<string>();
  for (const iq of ineqs) {
    for (const k of iq.expr.terms.keys()) {
      varSet.add(k);
    }
  }
  const vars = [...varSet].sort();
  if (vars.length === 0) {
    vars.push("_unit");
  }
  const idx = new Map(vars.map((v, i) => [v, i]));
  const sys: LinIneq[] = ineqs.map((iq) => {
    const coeffs = vars.map(() => RAT_ZERO);
    for (const [k, v] of iq.expr.terms) {
      coeffs[idx.get(k) as number] = v;
    }
    return iq.strict
      ? { coeffs, rhs: ratNeg(iq.expr.c), strict: true }
      : { coeffs, rhs: ratNeg(iq.expr.c) };
  });
  return { sys, vars };
};

export const solveLinear = (ineqs: readonly SymIneq[], domain: WpDomain) => {
  const { sys, vars } = encodeSys(ineqs);
  return { res: domain === "int" ? solveLIA(sys) : solveLRA(sys), sys, vars };
};

export const modelToRecord = (
  vars: readonly string[],
  model: readonly Rational[]
): Record<string, Rational> => {
  const out = Object.create(null) as Record<string, Rational>;
  for (let i = 0; i < vars.length; i += 1) {
    const name = vars[i] as string;
    if (name !== "_unit") {
      out[name] = model[i] ?? RAT_ZERO;
    }
  }
  return out;
};

export const dischargeVcs = (
  vcs: readonly VcItem[],
  domain: WpDomain
):
  | {
      readonly cert: ProofCert;
      readonly claim: ProofClaim;
      readonly status: "ok";
    }
  | {
      readonly counterexample: Readonly<Record<string, Rational>>;
      readonly failedVc: string;
      readonly reason: string;
      readonly status: "counterexample";
    }
  | { readonly reason: string; readonly status: "unknown" } => {
  if (vcs.length === 0) {
    const { res, sys } = solveLinear(
      [{ expr: { c: RAT_ONE, terms: new Map() }, strict: false }],
      domain
    );
    return res.status === "unsat"
      ? {
          status: "ok",
          cert: { tag: "farkasSplit", cert: res.cert },
          claim: { tag: "linUnsat", sys, domain },
        }
      : { status: "unknown", reason: "Unable to certify empty VC list" };
  }
  const certs: ProofCert[] = [];
  const claims: ProofClaim[] = [];
  for (const vc of vcs) {
    const query =
      vc.goal === "false"
        ? [...vc.assumptions]
        : [...vc.assumptions, negateSym(vc.goal)];
    const { res, sys, vars } = solveLinear(query, domain);
    if (res.status === "sat") {
      return {
        status: "counterexample",
        failedVc: vc.label,
        reason: `Verification condition "${vc.label}" falsified`,
        counterexample: modelToRecord(vars, res.model),
      };
    }
    if (res.status === "unknown") {
      return {
        status: "unknown",
        reason: `Solver returned unknown on "${vc.label}": ${res.reason}`,
      };
    }
    const cert: ProofCert = { tag: "farkasSplit", cert: res.cert };
    const claim: ProofClaim = { tag: "linUnsat", sys, domain };
    if (!verifyProof(cert, claim).ok) {
      return {
        status: "unknown",
        reason: `De Bruijn kernel rejected certificate for "${vc.label}"`,
      };
    }
    certs.push(cert);
    claims.push(claim);
  }
  let accCert = certs[0] as ProofCert;
  let accClaim = claims[0] as ProofClaim;
  for (let i = 1; i < certs.length; i += 1) {
    accCert = {
      tag: "combineAnd",
      left: accCert,
      right: certs[i] as ProofCert,
    };
    accClaim = { tag: "conj", left: accClaim, right: claims[i] as ProofClaim };
  }
  return verifyProof(accCert, accClaim).ok
    ? { status: "ok", cert: accCert, claim: accClaim }
    : { status: "unknown", reason: "De Bruijn combineAnd verification failed" };
};

/** Replaces every `specHole` matching `holeId` with `impl` via `seq` binding. */
export const fillWpHole = (
  stmt: WpStmt,
  holeId: string,
  impl: WpStmt
): WpStmt => {
  switch (stmt.tag) {
    case "ret":
    case "raise":
    case "steer":
      return stmt;
    case "let":
    case "get":
    case "put":
    case "recCall":
      return { ...stmt, body: fillWpHole(stmt.body, holeId, impl) };
    case "assuming":
      return {
        ...stmt,
        body: fillWpHole(stmt.body, holeId, impl),
        cont: fillWpHole(stmt.cont, holeId, impl),
      };
    case "seq":
      return {
        ...stmt,
        first: fillWpHole(stmt.first, holeId, impl),
        cont: fillWpHole(stmt.cont, holeId, impl),
      };
    case "if":
      return {
        ...stmt,
        thenBranch: fillWpHole(stmt.thenBranch, holeId, impl),
        elseBranch: fillWpHole(stmt.elseBranch, holeId, impl),
      };
    case "catch":
      return {
        ...stmt,
        body: fillWpHole(stmt.body, holeId, impl),
        handler: fillWpHole(stmt.handler, holeId, impl),
      };
    case "specHole": {
      const nextBody = fillWpHole(stmt.body, holeId, impl);
      return stmt.id === holeId
        ? { tag: "seq", first: impl, bind: stmt.bind, cont: nextBody }
        : { ...stmt, body: nextBody };
    }
    default: {
      const _exhaustive: never = stmt;
      return _exhaustive;
    }
  }
};
