/** Workstream W5: Symbolic Synthesis, k-Induction VCs, and 2-Safety WP. */
import {
  checkKInduction,
  type FinSys,
  type ProofCert,
  type LinIneq as Q,
} from "@lionlang/core";
import {
  decomposeSynthPaths,
  linEq,
  type VerifiedLinObligation as Ob,
  type SynthProg as P,
  parseDenseArray as pArr,
  parseDnf,
  parseFinSys,
  parseRelSpec,
  parseSys,
  parseTransitionSys,
  parseNonNegInt as pNat,
  type RelSpec as Rel,
  type LinearSynthSpec as Sp,
  satisfiesLinearSpecAt,
  solveLIACertified,
  type LinearTransitionSystem as TS,
  type VerifiedCerts,
  type VerifyOutcome,
  w5,
} from "./symbolic-synth-core.ts";

export type * from "./symbolic-synth-core.ts";
export {
  decomposeSynthPaths,
  evalCond,
  evalLinConj,
  evalLinIneq,
  execSynth,
  isCanonCert,
  isCanonIneq,
  isCanonRat,
  isCanonSys,
  linEq,
  linIneq,
  negateDnfInt,
  parseCert,
  parseCloverArtifact,
  parseCloverDoc,
  parseCond,
  parseDenseArray,
  parseDnf,
  parseFinSys,
  parseIneq,
  parseLinearSpec,
  parseNonNegInt,
  parseProg,
  parseRat,
  parseRelSpec,
  parseSys,
  parseTransitionSys,
  satisfiesLinearSpecAt,
  solveLIACertified,
} from "./symbolic-synth-core.ts";

type I = bigint;
type N = number;
type S = string;
type U = unknown;
type Qs = readonly Q[];
type Dnf = readonly Qs[];
type Tr = readonly (readonly I[])[];
type SS = ReadonlySet<S>;
type SymR = SymbolicVerifyResult;
type RelR = RelVerifyResult;
type CegO = CegisOptions;
type CegR = CegisResult;
type KRes = KIndVCResult;
type LRes = LoopInvVCResult;
type FRes = FiniteKIndVCResult;
type KV = VerifiedCerts & { readonly k: N };
export type SymbolicVerifyResult = VerifyOutcome<{ readonly x: I }>;
export type RelVerifyResult = VerifyOutcome<{ readonly x1: I; readonly x2: I }>;
export type SymbolicVerifierFn = (prog: P, spec: Sp) => SymR;
export interface CegisOptions {
  readonly branchCap?: N;
  readonly initialCex?: readonly I[];
  readonly maxIterations?: N;
  readonly maxNodes?: N;
  readonly maxPaths?: N;
  readonly verifier?: SymbolicVerifierFn;
}
export type CegisResult = {
  readonly counterexamples: readonly I[];
  readonly iterations: N;
} & (
  | (Omit<VerifiedCerts, "status"> & {
      readonly program: P;
      readonly status: "synthesized";
    })
  | { readonly status: "unrealizable" }
  | { readonly reason: S; readonly status: "unknown" }
);
type VC<St, T, V = VerifiedCerts> =
  | V
  | {
      readonly depth?: N;
      readonly stage: St;
      readonly status: "counterexample";
      readonly trace: T;
    }
  | { readonly reason: S; readonly status: "rejected" }
  | { readonly reason: S; readonly stage: S; readonly status: "unknown" };
export type LoopInvVCResult = VC<"initiation" | "consecution" | "safety", Tr>;
export type KIndVCResult = VC<"base" | "inductive-step", Tr, KV>;
export type FiniteKIndVCResult =
  | { readonly cert: ProofCert; readonly k: N; readonly status: "verified" }
  | {
      readonly depth: N;
      readonly stage: "base" | "inductive-step" | "deadlock";
      readonly status: "counterexample";
      readonly trace: readonly S[];
    }
  | { readonly reason: S; readonly status: "rejected" };
const rej = (reason: S) => ({ status: "rejected" as const, reason });
export function checkDnfDisjoint(pre: Qs, aD: Dnf, bD: Dnf, ar: N, nd?: N) {
  const [pa, ps] = [pNat(ar), w5.pOpts([nd])];
  const ok = pa !== undefined && pa <= 4096 && ps;
  const pP = ok ? parseSys(pre, pa) : undefined;
  const [pA, pB] = pP && ok ? [parseDnf(aD, pa), parseDnf(bD, pa)] : [];
  if (!(ok && pP && pA && pB)) {
    return w5.unk("Invalid DNF disjointness inputs");
  }
  const obs: Ob[] = [];
  for (const a of pA) {
    for (const b of pB) {
      const sys = [...pP, ...a, ...b];
      const r = solveLIACertified(sys, ps[0]);
      if (r.status !== "unsat") {
        return r.status === "sat"
          ? { status: "counterexample" as const, cex: w5.toInts(r.model, pa) }
          : r;
      }
      obs.push({ sys, cert: r.cert });
    }
  }
  return w5.mkOk(obs);
}
function linRel(s: Sp, bc?: N) {
  const neg = w5.negDnf(s.post, 2, bc);
  const rpre = [...s.pre, ...linEq([1n, -1n], 0n)];
  return neg && { rpre, rpostNegatedBranches: neg, preAux: 0 };
}
function buildRel(p1: P, p2: P, s: Rel & { readonly preAux: N }, pc?: N) {
  const ps1 = decomposeSynthPaths(p1, pc);
  const ps2 = ps1 && decomposeSynthPaths(p2, pc);
  if (!(ps1 && ps2)) {
    return undefined;
  }
  const pad = w5.zPad(s.preAux);
  return ps1.flatMap((a) =>
    ps2.flatMap((b) => {
      const g = [...s.rpre, ...a.guards, ...w5.shiftAll(b.guards, 1)];
      return s.rpostNegatedBranches.map((nb) => ({
        nb,
        sys: [...g, ...nb.map((q) => w5.subAff(q, a, b, pad))],
      }));
    })
  );
}
const NOP: P = { tag: "nop" };
export function expectedLinearObligations(p: P, sp: Sp, mp?: N, bc?: N) {
  const [pp, s, ps] = [w5.pProg(p), w5.pSpec(sp), w5.pOpts([mp, bc])];
  const rel = pp && s && ps ? linRel(s, ps[1]) : undefined;
  const es = pp && rel && ps ? buildRel(NOP, pp, rel, ps[0]) : undefined;
  return es?.map((e) => e.sys);
}
export function checkRelWP2Safety(p1: P, p2: P, sp: Rel, mn?: N, mp?: N): RelR {
  const [a, b] = [w5.pProg(p1), w5.pProg(p2)];
  const [s, ps] = [parseRelSpec(sp), w5.pOpts([mn, mp])];
  const es = a && b && s && ps ? buildRel(a, b, s, ps[1]) : undefined;
  if (!(a && b && s && ps && es)) {
    return w5.unk(a && b && s && ps ? "Path cap" : "Invalid input");
  }
  const [obs, n]: [Ob[], N] = [[], 2 + s.preAux];
  let err: S | undefined;
  for (const { nb, sys } of es) {
    const r = solveLIACertified(sys, ps[0]);
    if (r.status === "sat") {
      const m = w5.toInts(r.model, n);
      const [x1, x2] = [m[0] as I, m[1] as I];
      const ys = [w5.ex(a, x1), w5.ex(b, x2), ...m.slice(n)];
      if (w5.evC(s.rpre, m.slice(0, n)) && w5.evC(nb, ys)) {
        return { status: "counterexample", x1, x2 };
      }
      err ??= "Cex failed";
    } else if (r.status === "unknown") {
      err ??= r.reason;
    } else {
      obs.push({ sys, cert: r.cert });
    }
  }
  return err ? w5.unk(err) : w5.mkOk(obs);
}
export function checkNonInterference(p: P, low: Rel, mn?: N, mp?: N): RelR {
  const pp = w5.pProg(p);
  return pp ? checkRelWP2Safety(pp, pp, low, mn, mp) : w5.unk("Invalid prog");
}
export function verifySymbolicLIA(p: P, sp: Sp, mn?: N, mp?: N, bc?: N): SymR {
  const [pp, s, ps] = [w5.pProg(p), w5.pSpec(sp), w5.pOpts([mn, mp, bc])];
  const rel = pp && s && ps ? linRel(s, ps[2]) : undefined;
  if (!(pp && s && ps && rel)) {
    return w5.unk(pp && s && ps ? "Branch cap" : "Invalid input");
  }
  const r = checkRelWP2Safety(NOP, pp, rel, ps[0], ps[1]);
  return r.status === "counterexample"
    ? { status: "counterexample", x: r.x1 }
    : r;
}
export const parseCegisOpts = w5.wrap((raw: U): CegO | undefined => {
  if (!w5.isObj(raw)) {
    return raw === undefined ? {} : undefined;
  }
  const [rc, vf] = [raw.initialCex, raw.verifier];
  const cex = rc === undefined ? undefined : pArr(rc, w5.pBig);
  const ks = ["maxIterations", "maxNodes", "maxPaths", "branchCap"] as const;
  const ps = w5.pOpts(ks.map((k) => raw[k]));
  if ((rc !== undefined && !cex) || !(vf === undefined || w5.isFn(vf)) || !ps) {
    return undefined;
  }
  const es = ks.flatMap((k, i) => (ps[i] === undefined ? [] : [[k, ps[i]]]));
  const o = Object.fromEntries(es);
  return Object.assign(o, cex && { initialCex: cex }, vf && { verifier: vf });
});
function verifyObs(ro: U, rc: U, exp: Dnf | undefined) {
  const okA = exp && Array.isArray(ro) && Array.isArray(rc);
  if (!(okA && ro.length === rc.length)) {
    return undefined;
  }
  const obs = pArr(ro, (o, i) => {
    const ok = Object.hasOwn(rc, i) && w5.isObj(o);
    const [oc, s] = ok ? [o.cert, parseSys(o.sys)] : [];
    const cert = s && oc === rc[i] ? w5.chkCert(s, oc) : undefined;
    return s && cert ? { sys: s, cert } : undefined;
  });
  const cov = (e: Qs) => {
    const ks = new Set(e.map(w5.ineqKey));
    return Boolean(obs?.some((o) => o.sys.every((q) => ks.has(w5.ineqKey(q)))));
  };
  return obs && exp.every(cov) ? obs : undefined;
}
export function runSymbolicCegis(cs0: readonly P[], sp: Sp, op?: CegO): CegR {
  const [cs, s, o] = [pArr(cs0, w5.pProg), w5.pSpec(sp), parseCegisOpts(op)];
  const cex = [...(o?.initialCex ?? [])];
  let iterations = 0;
  const base = () => ({ iterations, counterexamples: [...cex] });
  const fail = (r: S): CegR => ({ ...base(), ...w5.unk(r) });
  if (!(cs && s && o && w5.negDnf(s.post, 2, o.branchCap))) {
    return fail(cs && s && o ? "Branch cap" : "Invalid input");
  }
  const bound = o.maxIterations ?? cs.length;
  const ok = (p: P, x: I) => satisfiesLinearSpecAt(s, x, w5.ex(p, x));
  let pool = cs.filter((c) => cex.every((x) => ok(c, x)));
  while (pool.length > 0) {
    if (iterations >= bound) {
      return fail("CEGIS budget");
    }
    const cand = pool[0] as P;
    iterations += 1;
    try {
      const r: U = o.verifier
        ? o.verifier(w5.pProg(cand) as P, w5.pSpec(s) as Sp)
        : verifySymbolicLIA(cand, s, o.maxNodes, o.maxPaths, o.branchCap);
      const ro = w5.isObj(r) ? r : undefined;
      const st = ro?.status;
      if (st === "verified") {
        const exp = expectedLinearObligations(cand, s, o.maxPaths, o.branchCap);
        const obs = verifyObs(ro?.obligations, ro?.certs, exp);
        return obs && cex.every((x) => ok(cand, x))
          ? { ...base(), ...w5.mkOk(obs), status: "synthesized", program: cand }
          : fail("Invalid WP");
      }
      if (st !== "counterexample") {
        const rr = st === "unknown" ? ro?.reason : undefined;
        return fail(typeof rr === "string" ? rr : "Bad verifier");
      }
      const x = ro?.x;
      if (typeof x !== "bigint" || !w5.evC(s.pre, [x]) || ok(cand, x)) {
        return fail("Invalid cex");
      }
      cex.push(x);
      pool = pool.filter((c) => ok(c, x));
    } catch (e) {
      return fail(e instanceof Error ? e.message : "Verifier threw");
    }
  }
  return { ...base(), status: "unrealizable" };
}
function checkImp(h: Qs, g: Qs, st: N, d: N, nd?: N) {
  const r = checkDnfDisjoint(h, [[]], w5.negLits(g), st * d, nd);
  if (r.status !== "counterexample") {
    return r;
  }
  const sl = (_: U, t: N) => r.cex.slice(t * d, (t + 1) * d);
  const trace = Array.from({ length: st }, sl);
  return { status: "counterexample" as const, trace };
}
export function checkKInductionVC(sys: TS, prop: Qs, k: N, mn?: N): KRes {
  const [s, pk, ps] = [parseTransitionSys(sys), pNat(k, 1), w5.pOpts([mn])];
  const ok = s && pk && pk <= 1024 && (pk + 1) * s.stateDim <= 4096;
  const [d, pp] = ok && ps ? [s.stateDim, parseSys(prop, s.stateDim)] : [0];
  if (!(s && pk && pp && ps)) {
    return rej("Invalid input");
  }
  const i0 = solveLIACertified(s.init, ps[0]);
  if (i0.status !== "sat") {
    return i0.status === "unknown"
      ? { status: "unknown", stage: "init", reason: i0.reason }
      : rej("Vacuous");
  }
  const [obs, bh, sh]: [Ob[], Q[], Q[]] = [[], [...s.init], []];
  for (let i = 0; i <= pk; i += 1) {
    const [sp, st] = [w5.shiftAll(pp, i * d), i === pk];
    const r = checkImp(st ? sh : bh, sp, i + 1, d, ps[0]);
    if (r.status === "counterexample") {
      return { ...r, stage: st ? "inductive-step" : "base", depth: i };
    }
    if (r.status === "unknown") {
      return { ...r, stage: st ? "inductive-step" : `base-${i}` };
    }
    obs.push(...r.obligations);
    if (!st) {
      const stp = w5.shiftAll(s.step, i * d);
      bh.push(...stp);
      sh.push(...sp, ...stp);
    }
  }
  return { ...w5.mkOk(obs), k: pk };
}
export function checkLoopInvariantVC(sys: TS, inv: Qs, prop: Qs, mn?: N): LRes {
  const [s, ps] = [parseTransitionSys(sys), w5.pOpts([mn])];
  const pI = s && ps ? parseSys(inv, s.stateDim) : undefined;
  const pP = pI && s ? parseSys(prop, s.stateDim) : undefined;
  if (!(s && pI && pP && ps)) {
    return rej("Invalid input");
  }
  const k1 = checkKInductionVC(s, pI, 1, ps[0]);
  if (k1.status === "counterexample") {
    const stage = k1.stage === "base" ? "initiation" : "consecution";
    return { status: "counterexample", stage, trace: k1.trace };
  }
  if (k1.status !== "verified") {
    return k1;
  }
  const sf = checkImp(pI, pP, 1, s.stateDim, ps[0]);
  return sf.status === "verified"
    ? w5.mkOk([...k1.obligations, ...sf.obligations])
    : { ...sf, stage: "safety" };
}
export function checkFiniteKInductionVC(sys: FinSys, p0: SS, k: N): FRes {
  const [pk, p] = [pNat(k, 1), parseFinSys(sys, p0)];
  if (!(pk && pk <= 4096 && p && p.sys.init.size > 0)) {
    return rej("Invalid FinSys");
  }
  const r = checkKInduction(p.sys, p.prop, pk);
  if (r.status === "safe" || r.kind === "vacuous") {
    const ok = r.status === "safe";
    return ok ? { status: "verified", k: pk, cert: r.cert } : rej("Empty Init");
  }
  const stage = r.kind === "unsafe" ? "base" : r.kind;
  const depth = Math.max(0, r.trace.length - 1);
  return { status: "counterexample", stage, depth, trace: r.trace };
}
