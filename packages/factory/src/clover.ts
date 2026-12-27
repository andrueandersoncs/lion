/** Workstream W5: Clover Code-Spec-Doc Consistency Triangle over `LinearSynthSpec`. */
import { type LinIneq as Q, RAT_ZERO } from "@lionlang/core";
import {
  type CloverArtifact as Art,
  type CegisOptions as CegO,
  type CegisResult as CegR,
  checkDnfDisjoint,
  type CloverDocArtifact as Doc,
  linIneq,
  type VerifiedLinObligation as Ob,
  type SynthProg as P,
  parseCegisOpts,
  parseCloverArtifact,
  parseCloverDoc,
  runSymbolicCegis,
  type LinearSynthSpec as Sp,
  type SymbolicVerifyResult as SymR,
  type VerifyOutcome,
  verifySymbolicLIA,
} from "./symbolic-synth.ts";
import { w5 } from "./symbolic-synth-core.ts";

export {
  type CloverArtifact,
  type CloverDocArtifact,
  negateDnfInt,
} from "./symbolic-synth-core.ts";

type I = bigint;
type N = number;
type DS = CloverDocSpecResult;
type SF = CloverSpecFunctionalResult;
type Rep = CloverReport;
export type CloverEdgeName = "codeSpec" | "docSpec" | "codeDoc";
export type CloverDocSpecDirection =
  | "docPreNotSpecPre"
  | "specPreNotDocPre"
  | "docPostNotSpecPost"
  | "specPostNotDocPost";
export type CloverDocSpecResult = VerifyOutcome<{
  readonly direction: CloverDocSpecDirection;
  readonly x: I;
  readonly y?: I;
}>;
export type CloverSpecFunctionalResult = VerifyOutcome<{
  readonly x: I;
  readonly y1: I;
  readonly y2: I;
}>;
export interface CloverCounterexample {
  readonly edge: CloverEdgeName | "specFunctional";
  readonly x: I;
  readonly y?: I;
  readonly y2?: I;
}
export interface CloverReport {
  readonly coherent: boolean;
  readonly counterexample?: CloverCounterexample;
  readonly driftAttribution: readonly string[];
  readonly edges: {
    readonly codeDoc: SymR;
    readonly codeSpec: SymR;
    readonly docSpec: DS;
  };
  readonly specFunctional?: SF;
}
export interface SynthesizeCloverResult {
  readonly cegis: CegR;
  readonly report?: Rep;
}
export function verifyDocSpecEquivalence(d0: Sp, s0: Sp, mn?: N, bc?: N): DS {
  const [d, s, ps] = [w5.pSpec(d0), w5.pSpec(s0), w5.pOpts([mn, bc])];
  const c = ps?.[1];
  const [sn, dn] =
    d && s && ps ? [w5.negDnf(s.post, 2, c), w5.negDnf(d.post, 2, c)] : [];
  if (!(d && s && ps && sn && dn)) {
    return w5.unk(d && s && ps ? "Branch cap" : "Invalid spec");
  }
  const obs: Ob[] = [];
  const cs = [
    ["docPreNotSpecPre", d.pre, [[]], w5.negLits(s.pre), 1],
    ["specPreNotDocPre", s.pre, [[]], w5.negLits(d.pre), 1],
    ["docPostNotSpecPost", s.pre, d.post, sn, 2],
    ["specPostNotDocPost", s.pre, s.post, dn, 2],
  ] as const;
  for (const [direction, pre, pos, neg, ar] of cs) {
    const r = checkDnfDisjoint(pre, pos, neg, ar, ps[0]);
    if (r.status === "unknown") {
      return r;
    }
    if (r.status === "counterexample") {
      const y = ar === 2 ? { y: r.cex[1] as I } : {};
      return { status: "counterexample", direction, x: r.cex[0] as I, ...y };
    }
    obs.push(...r.obligations);
  }
  return w5.mkOk(obs);
}
export function verifySpecFunctional(spec: Sp, mn?: N): SF {
  const [s, ps] = [w5.pSpec(spec), w5.pOpts([mn])];
  if (!(s && ps)) {
    return w5.unk("Invalid spec");
  }
  const z = RAT_ZERO;
  const y2 = (q: Q) =>
    w5.mkQ([q.coeffs[0] ?? z, z, q.coeffs[1] ?? z], q.rhs, q.strict);
  const neq = [linIneq([0n, 1n, -1n], -1n), linIneq([0n, -1n, 1n], -1n)];
  const rhs = s.post.flatMap((b) => neq.map((n) => [...b.map(y2), n]));
  const r = checkDnfDisjoint(s.pre, s.post, rhs, 3, ps[0]);
  if (r.status === "counterexample") {
    const [x, y1, y2v] = r.cex as [I, I, I];
    return { status: "counterexample", x, y1, y2: y2v };
  }
  return r;
}
export function verifyCloverTriangle(art: Art, mn?: N, mp?: N, bc?: N): Rep {
  const [a, ps] = [parseCloverArtifact(art), w5.pOpts([mn, mp, bc])];
  const [u, [n0, p0, c0]] = [w5.unk("Invalid artifact"), ps ?? []];
  const [d, s] = a && ps ? [a.doc.reconstructed, a.spec] : [];
  const cs = a && s ? verifySymbolicLIA(a.code, s, n0, p0, c0) : u;
  const ds = d && s ? verifyDocSpecEquivalence(d, s, n0, c0) : u;
  const cd = a && d ? verifySymbolicLIA(a.code, d, n0, p0, c0) : u;
  const sf =
    s && a?.requireFunctionalSpec ? verifySpecFunctional(s, n0) : undefined;
  const all = [
    ["codeSpec", cs],
    ["docSpec", ds],
    ["codeDoc", cd],
    ...(sf ? ([["specFunctional", sf]] as const) : []),
  ] as const;
  const drift: string[] = [];
  let cex: CloverCounterexample | undefined;
  for (const [edge, r] of all) {
    if (r.status === "unknown") {
      drift.push(`${edge}: unknown (${r.reason})`);
    } else if (r.status === "counterexample") {
      const y = "y" in r ? r.y : "y1" in r ? r.y1 : undefined;
      const y2 = "y2" in r ? r.y2 : undefined;
      const t0 = y2 === undefined ? "cex" : `y1=${y},y2=${y2}`;
      const tag = "direction" in r ? r.direction : t0;
      const ys = y !== undefined && y2 === undefined ? `,y=${y}` : "";
      drift.push(`${edge}: ${tag} at x=${r.x}${ys}`);
      const f = y === undefined ? {} : y2 === undefined ? { y } : { y, y2 };
      cex ??= { edge, x: r.x, ...f };
    }
  }
  return {
    coherent: all.every(([, r]) => r.status === "verified"),
    edges: { codeSpec: cs, docSpec: ds, codeDoc: cd },
    driftAttribution: drift,
    ...(sf && { specFunctional: sf }),
    ...(cex && { counterexample: cex }),
  };
}
export function checkCloverPoint(c: P, s: Sp, d: Doc, x: I, y: I) {
  const [pc, ps, pd] = [w5.pProg(c), w5.pSpec(s), parseCloverDoc(d)];
  if (!(pc && ps && pd && typeof x === "bigint" && typeof y === "bigint")) {
    return false;
  }
  const [sp, dp] = [w5.evC(ps.pre, [x]), w5.evC(pd.reconstructed.pre, [x])];
  if (sp !== dp || !sp) {
    return sp === dp;
  }
  const [o, a, b] = [w5.ex(pc, x), ps.post, pd.reconstructed.post];
  const eqY = w5.evDnf(a, [x, y]) === w5.evDnf(b, [x, y]);
  return w5.evDnf(a, [x, o]) && w5.evDnf(b, [x, o]) && eqY;
}
export function synthesizeCloverClosed(
  cs: readonly P[],
  sp: Sp,
  d0: Doc,
  op?: CegO & { readonly requireFunctionalSpec?: boolean }
): SynthesizeCloverResult {
  const o = parseCegisOpts(op);
  const rf = o && op ? w5.safe(() => [op.requireFunctionalSpec]) : [undefined];
  const fv = rf?.[0];
  const [s, d] =
    o && rf && w5.pOptB(fv) ? [w5.pSpec(sp), parseCloverDoc(d0)] : [];
  const bad = { ...w5.unk("Invalid"), iterations: 0, counterexamples: [] };
  const cegis = o && s && d ? runSymbolicCegis(cs, s, o) : bad;
  if (!(o && s && d && cegis.status === "synthesized")) {
    return { cegis };
  }
  const f = fv === undefined ? {} : { requireFunctionalSpec: fv as boolean };
  const art = { code: cegis.program, spec: s, doc: d, ...f };
  const report = verifyCloverTriangle(art, o.maxNodes, o.maxPaths, o.branchCap);
  return { cegis, report };
}
