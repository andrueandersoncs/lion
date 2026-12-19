/**
 * Unified First-Order Term algebra, proof-producing EUF congruence closure,
 * rigid-constant conflict detection, and Datalog+- Skolem/EGD chase
 * corresponding to `ChaseEUF.lean`.
 */
import { type Val, valEq, valKey } from "./value.ts";

/* ── 1. Unified First-Order Terms (`FTerm`) ────────────────────────────── */

export type FTerm =
  | { readonly tag: "const"; readonly value: Val }
  | {
      readonly tag: "skolem";
      readonly ruleId: string;
      readonly args: readonly FTerm[];
    }
  | {
      readonly tag: "app";
      readonly fn: string;
      readonly args: readonly FTerm[];
    };

export const ftConst = (value: Val): FTerm => ({ tag: "const", value });
export const ftSkolem = (ruleId: string, args: readonly FTerm[]): FTerm => ({
  tag: "skolem",
  ruleId,
  args,
});
export const ftApp = (fn: string, args: readonly FTerm[]): FTerm => ({
  tag: "app",
  fn,
  args,
});

export const ftermKey = (t: FTerm): string =>
  t.tag === "const"
    ? `c(${valKey(t.value)})`
    : t.tag === "skolem"
      ? `sk(${JSON.stringify(t.ruleId)},[${t.args.map(ftermKey).join(",")}])`
      : `f(${JSON.stringify(t.fn)},[${t.args.map(ftermKey).join(",")}])`;

export const ftermEq = (a: FTerm, b: FTerm): boolean =>
  ftermKey(a) === ftermKey(b);

export const skolemDepth = (t: FTerm): number =>
  t.tag === "const"
    ? 0
    : (t.tag === "skolem" ? 1 : 0) +
      t.args.reduce((m, a) => Math.max(m, skolemDepth(a)), 0);

/* ── 2. Inspectable De Bruijn Congruence Certificates (`CongCert`) ─────── */

export type CongCert =
  | { readonly tag: "refl" }
  | { readonly tag: "ax"; readonly idx: number }
  | { readonly tag: "symm"; readonly inner: CongCert }
  | {
      readonly tag: "trans";
      readonly mid: FTerm;
      readonly left: CongCert;
      readonly right: CongCert;
    }
  | {
      readonly tag: "congApp";
      readonly fn: string;
      readonly args: readonly CongCert[];
    }
  | {
      readonly tag: "congSkolem";
      readonly ruleId: string;
      readonly args: readonly CongCert[];
    };

/** Small mechanical De Bruijn checker matching `ChaseEUF.checkCong`. */
export const checkCongCert = (
  eqs: readonly (readonly [FTerm, FTerm])[],
  cert: CongCert,
  lhs: FTerm,
  rhs: FTerm
): boolean => {
  switch (cert.tag) {
    case "refl":
      return ftermEq(lhs, rhs);
    case "ax": {
      const pair = eqs[cert.idx];
      return (
        pair !== undefined && ftermEq(lhs, pair[0]) && ftermEq(rhs, pair[1])
      );
    }
    case "symm":
      return checkCongCert(eqs, cert.inner, rhs, lhs);
    case "trans":
      return (
        checkCongCert(eqs, cert.left, lhs, cert.mid) &&
        checkCongCert(eqs, cert.right, cert.mid, rhs)
      );
    case "congApp":
    case "congSkolem": {
      if (lhs.tag === "const" || rhs.tag === "const") {
        return false;
      }
      const okHead =
        cert.tag === "congApp"
          ? lhs.tag === "app" &&
            rhs.tag === "app" &&
            lhs.fn === cert.fn &&
            rhs.fn === cert.fn
          : lhs.tag === "skolem" &&
            rhs.tag === "skolem" &&
            lhs.ruleId === cert.ruleId &&
            rhs.ruleId === cert.ruleId;
      return (
        okHead &&
        lhs.args.length === rhs.args.length &&
        lhs.args.length === cert.args.length &&
        cert.args.every((sub, i) =>
          checkCongCert(eqs, sub, lhs.args[i] as FTerm, rhs.args[i] as FTerm)
        )
      );
    }
    default: {
      const _exhaustive: never = cert;
      return _exhaustive;
    }
  }
};

/** Non-rigid chase nulls (`unknown`) and typed `hole`s (at any depth) are NOT rigid constants and cannot trigger rigid conflicts. */
export const isRigidConstant = (v: Val): boolean =>
  v.tag === "unknown" || v.tag === "hole"
    ? false
    : v.tag === "arr"
      ? v.items.every(isRigidConstant)
      : v.tag === "obj"
        ? v.fields.every(([, fv]) => isRigidConstant(fv))
        : v.tag === "adt"
          ? v.args.every(isRigidConstant)
          : true;

export const checkCongConflictCert = (
  eqs: readonly (readonly [FTerm, FTerm])[],
  cert: CongCert,
  c1: Val,
  c2: Val
): boolean =>
  isRigidConstant(c1) &&
  isRigidConstant(c2) &&
  !valEq(c1, c2) &&
  checkCongCert(eqs, cert, ftConst(c1), ftConst(c2));

/* ── 3. Proof-Producing Congruence Closure Engine (EUF + EGD) ──────────── */

interface ProofEdge {
  readonly cert: CongCert;
  readonly to: string;
}

export interface RigidConflict {
  readonly c1: Val;
  readonly c2: Val;
  readonly cert: CongCert;
}

export class CongruenceEngine {
  readonly eqs: (readonly [FTerm, FTerm])[] = [];
  private readonly terms = new Map<string, FTerm>();
  private readonly parent = new Map<string, string>();
  private readonly proofAdj = new Map<string, ProofEdge[]>();
  private readonly compoundKeys: string[] = [];

  register(t: FTerm): string {
    const k = ftermKey(t);
    if (this.terms.has(k)) {
      return k;
    }
    this.terms.set(k, t);
    this.parent.set(k, k);
    this.proofAdj.set(k, []);
    if (t.tag === "app" || t.tag === "skolem") {
      for (const a of t.args) {
        this.register(a);
      }
      this.compoundKeys.push(k);
      this.propagateCongruence();
    }
    return k;
  }

  find(k: string): string {
    let cur = k;
    for (
      let p = this.parent.get(cur);
      p !== undefined && p !== cur;
      p = this.parent.get(cur)
    ) {
      cur = p;
    }
    for (let node = k; node !== cur; ) {
      const p = this.parent.get(node) as string;
      this.parent.set(node, cur);
      node = p;
    }
    return cur;
  }

  areEqual(a: FTerm, b: FTerm): boolean {
    const ka = this.register(a);
    const kb = this.register(b);
    return this.find(ka) === this.find(kb);
  }

  private mergeWithCert(ka: string, kb: string, cert: CongCert): boolean {
    const ra = this.find(ka);
    const rb = this.find(kb);
    if (ra === rb) {
      return false;
    }
    this.parent.set(ra, rb);
    this.proofAdj.get(ka)?.push({ to: kb, cert });
    this.proofAdj.get(kb)?.push({ to: ka, cert: { tag: "symm", inner: cert } });
    return true;
  }

  /** Assert equality `a = b` and close under congruence (used by both SMT EUF and Datalog EGDs). */
  assertEq(a: FTerm, b: FTerm): number {
    const ka = this.register(a);
    const kb = this.register(b);
    const idx = this.eqs.length;
    this.eqs.push([a, b]);
    if (this.mergeWithCert(ka, kb, { tag: "ax", idx })) {
      this.propagateCongruence();
    }
    return idx;
  }

  private propagateCongruence(): void {
    let changed = true;
    while (changed) {
      changed = false;
      const sigMap = new Map<string, string>();
      for (const k of this.compoundKeys) {
        const t = this.terms.get(k);
        if (t === undefined || (t.tag !== "app" && t.tag !== "skolem")) {
          continue;
        }
        const sig = JSON.stringify([
          t.tag,
          t.tag === "app" ? t.fn : t.ruleId,
          ...t.args.map((a) => this.find(ftermKey(a))),
        ]);
        const prevKey = sigMap.get(sig);
        if (prevKey === undefined) {
          sigMap.set(sig, k);
        } else if (this.find(prevKey) !== this.find(k)) {
          const prevTerm = this.terms.get(prevKey) as Extract<
            FTerm,
            { tag: "app" | "skolem" }
          >;
          const argCerts = prevTerm.args.map((pa, i) => {
            const sub = this.explain(pa, t.args[i] as FTerm);
            if (sub === undefined) {
              throw new Error(
                "Internal congruence proof reconstruction failed"
              );
            }
            return sub;
          });
          const cert: CongCert =
            t.tag === "app"
              ? { tag: "congApp", fn: t.fn, args: argCerts }
              : { tag: "congSkolem", ruleId: t.ruleId, args: argCerts };
          if (this.mergeWithCert(prevKey, k, cert)) {
            changed = true;
          }
        }
      }
    }
  }

  /** Reconstruct a verified `CongCert` proving `a = b` if congruent, else `undefined`. */
  explain(a: FTerm, b: FTerm): CongCert | undefined {
    const ka = this.register(a);
    const kb = this.register(b);
    if (ka === kb) {
      return { tag: "refl" };
    }
    if (this.find(ka) !== this.find(kb)) {
      return undefined;
    }
    // BFS over the proof forest for shortest proof chain
    const prev = new Map<string, { from: string; cert: CongCert }>();
    const queue: string[] = [ka];
    const visited = new Set<string>([ka]);
    while (queue.length > 0) {
      const cur = queue.shift() as string;
      if (cur === kb) {
        break;
      }
      for (const edge of this.proofAdj.get(cur) ?? []) {
        if (!visited.has(edge.to)) {
          visited.add(edge.to);
          prev.set(edge.to, { from: cur, cert: edge.cert });
          queue.push(edge.to);
        }
      }
    }
    let acc: CongCert | undefined;
    for (let node = kb; visited.has(kb) && node !== ka; ) {
      const step = prev.get(node);
      if (step === undefined) {
        return undefined;
      }
      acc = acc
        ? {
            tag: "trans",
            mid: this.terms.get(node) as FTerm,
            left: step.cert,
            right: acc,
          }
        : step.cert;
      node = step.from;
    }
    return visited.has(kb) ? (acc ?? { tag: "refl" }) : undefined;
  }

  /** Detect any hard rigid-constant merge contradiction with a verified `CongCert`. */
  findRigidConflict(): RigidConflict | undefined {
    const byRep = new Map<string, Val>();
    for (const [k, t] of this.terms) {
      if (t.tag !== "const" || !isRigidConstant(t.value)) {
        continue;
      }
      const rep = this.find(k);
      const prev = byRep.get(rep);
      if (prev === undefined) {
        byRep.set(rep, t.value);
      } else if (!valEq(prev, t.value)) {
        const cert = this.explain(ftConst(prev), ftConst(t.value));
        if (cert !== undefined) {
          return { c1: prev, c2: t.value, cert };
        }
      }
    }
    return undefined;
  }

  /** Deterministic Skolem witness invention with optional congruence reuse and weak-acyclicity depth guard. */
  inventSkolem(
    ruleId: string,
    args: readonly FTerm[],
    maxDepth = 8,
    reuseCongruent = true
  ): FTerm | undefined {
    if (!Number.isFinite(maxDepth) || maxDepth < 1) {
      return undefined;
    }
    if (reuseCongruent && this.findRigidConflict() === undefined) {
      const argReps = args.map((a) => this.find(this.register(a)));
      for (const k of this.compoundKeys) {
        const existing = this.terms.get(k);
        if (
          existing !== undefined &&
          existing.tag === "skolem" &&
          existing.ruleId === ruleId &&
          existing.args.length === args.length &&
          skolemDepth(existing) <= maxDepth &&
          existing.args.every((ea, i) => this.find(ftermKey(ea)) === argReps[i])
        ) {
          return existing;
        }
      }
    }
    const term = ftSkolem(ruleId, args);
    if (skolemDepth(term) > maxDepth) {
      return undefined;
    }
    this.register(term);
    return term;
  }

  clone(): CongruenceEngine {
    const copy = new CongruenceEngine();
    for (const [a, b] of this.eqs) {
      copy.assertEq(a, b);
    }
    for (const t of this.terms.values()) {
      copy.register(t);
    }
    return copy;
  }
}
