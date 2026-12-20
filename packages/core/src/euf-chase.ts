/** Unified First-Order Term algebra, proof-producing EUF congruence closure, and Datalog+- Skolem/EGD chase (`ChaseEUF.lean`). */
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
        lhs.tag !== "const" &&
        rhs.tag !== "const" &&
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

interface ProofEdge {
  readonly cert: CongCert;
  readonly to: string;
}
export interface RigidConflict {
  readonly c1: Val;
  readonly c2: Val;
  readonly cert: CongCert;
}
type KboMeta = readonly [number, number, string]; // [skolemDepth, nodes, key]
type KboEntry = readonly [FTerm, KboMeta];
const ftermNodes = (t: FTerm): number =>
  t.tag === "const" ? 1 : 1 + t.args.reduce((n, c) => n + ftermNodes(c), 0);
const mkKboMeta = (t: FTerm): KboMeta => [
  skolemDepth(t),
  ftermNodes(t),
  ftermKey(t),
];
const rebuildFTerm = (t: FTerm, kids: readonly FTerm[]): FTerm =>
  t.tag === "app"
    ? ftApp(t.fn, kids)
    : t.tag === "skolem"
      ? ftSkolem(t.ruleId, kids)
      : t;
const cmpKbo = (a: KboMeta, b: KboMeta): boolean =>
  a[0] === b[0]
    ? a[1] === b[1]
      ? a[2].length === b[2].length
        ? a[2] < b[2]
        : a[2].length < b[2].length
      : a[1] < b[1]
    : a[0] < b[0];

const buildKboCache = (
  find: (k: string) => string,
  terms: ReadonlyMap<string, FTerm>,
  ver: number
) => {
  const byRep = new Map<string, FTerm[]>();
  const kboMap = new Map<string, KboEntry>();
  let maxInputNodes = 0;
  for (const t of terms.values()) {
    const r = find(ftermKey(t));
    const meta = mkKboMeta(t);
    maxInputNodes = Math.max(maxInputNodes, meta[1]);
    byRep.set(r, [...(byRep.get(r) ?? []), t]);
    const ck = kboMap.get(r);
    if (ck === undefined || cmpKbo(meta, ck[1])) {
      kboMap.set(r, [t, meta]);
    }
  }
  const maxRebuild = Math.max(4096, maxInputNodes * 4);
  for (let round = 0; round < byRep.size; round++) {
    const kboUp: [string, KboEntry][] = [];
    for (const [rep, members] of byRep) {
      let cur = kboMap.get(rep) as KboEntry;
      let kChg = false;
      for (const m of members) {
        if (m.tag === "const") {
          continue;
        }
        const add = m.tag === "skolem" ? 1 : 0;
        let [estD, estN] = [0, 1];
        const kids: FTerm[] = [];
        for (const c of m.args) {
          const cr = find(ftermKey(c));
          const [bc, bm] = kboMap.get(cr) ?? [c, mkKboMeta(c)];
          estD = Math.max(estD, bm[0]);
          estN += bm[1];
          kids.push(bc);
        }
        const candD = add + estD;
        if (
          (candD < cur[1][0] && estN <= maxRebuild) ||
          (candD === cur[1][0] && estN <= cur[1][1])
        ) {
          const cand = rebuildFTerm(m, kids);
          const cm: KboMeta = [candD, estN, ftermKey(cand)];
          if (cmpKbo(cm, cur[1])) {
            [cur, kChg] = [[cand, cm], true];
          }
        }
      }
      if (kChg) {
        kboUp.push([rep, cur]);
      }
    }
    if (kboUp.length === 0) {
      break;
    }
    for (const [rep, entry] of kboUp) {
      kboMap.set(rep, entry);
    }
  }
  return { kboMap, size: terms.size, ver };
};
type KboCache = ReturnType<typeof buildKboCache>;

export class CongruenceEngine {
  readonly eqs: (readonly [FTerm, FTerm])[] = [];
  mergeVersion = 0;
  private readonly terms = new Map<string, FTerm>();
  private readonly parent = new Map<string, string>();
  private readonly proofAdj = new Map<string, ProofEdge[]>();
  private readonly compoundKeys: string[] = [];
  private readonly kboCache: KboCache[] = [];
  private pendingCongruence = false;

  register(t: FTerm, propagate = true): string {
    const k = ftermKey(t);
    if (!this.terms.has(k)) {
      this.terms.set(k, t);
      this.parent.set(k, k);
      this.proofAdj.set(k, []);
      if (t.tag === "app" || t.tag === "skolem") {
        for (const a of t.args) {
          this.register(a, false);
        }
        this.compoundKeys.push(k);
        this.pendingCongruence = true;
      }
    }
    if (propagate) {
      this.flushCongruence();
    }
    return k;
  }

  flushCongruence(): void {
    if (this.pendingCongruence && this.eqs.length > 0) {
      this.propagateCongruence();
    }
  }

  registerAll(ts: readonly FTerm[]): void {
    for (const t of ts) {
      this.register(t, false);
    }
    this.flushCongruence();
  }

  find(k: string): string {
    this.flushCongruence();
    let cur = k;
    for (let p = this.parent.get(cur); p !== undefined && p !== cur; ) {
      cur = p;
      p = this.parent.get(cur);
    }
    for (let node = k; node !== cur; ) {
      const p = this.parent.get(node) as string;
      this.parent.set(node, cur);
      node = p;
    }
    return cur;
  }

  areEqual(a: FTerm, b: FTerm): boolean {
    const [ka, kb] = [this.register(a, false), this.register(b, false)];
    this.flushCongruence();
    return this.find(ka) === this.find(kb);
  }

  private mergeWithCert(ka: string, kb: string, cert: CongCert): boolean {
    const [ra, rb] = [this.find(ka), this.find(kb)];
    if (ra === rb) {
      return false;
    }
    this.parent.set(ra, rb);
    this.mergeVersion += 1;
    this.proofAdj.get(ka)?.push({ to: kb, cert });
    this.proofAdj.get(kb)?.push({ to: ka, cert: { tag: "symm", inner: cert } });
    return true;
  }

  /** Assert equality `a = b` and close under congruence (used by both SMT EUF and Datalog EGDs). */
  assertEq(a: FTerm, b: FTerm): number {
    const [ka, kb] = [this.register(a, false), this.register(b, false)];
    const idx = this.eqs.length;
    this.eqs.push([a, b]);
    if (
      this.mergeWithCert(ka, kb, { tag: "ax", idx }) ||
      this.pendingCongruence
    ) {
      this.propagateCongruence();
    }
    return idx;
  }

  private propagateCongruence(): void {
    this.pendingCongruence = false;
    for (let changed = true; changed; ) {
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
              throw new Error("Congruence proof reconstruction failed");
            }
            return sub;
          });
          const cert: CongCert =
            t.tag === "app"
              ? { tag: "congApp", fn: t.fn, args: argCerts }
              : { tag: "congSkolem", ruleId: t.ruleId, args: argCerts };
          changed = this.mergeWithCert(prevKey, k, cert) || changed;
        }
      }
    }
  }

  /** Reconstruct a verified `CongCert` proving `a = b` if congruent, else `undefined`. */
  explain(a: FTerm, b: FTerm): CongCert | undefined {
    const [ka, kb] = [this.register(a, false), this.register(b, false)];
    this.flushCongruence();
    if (ka === kb) {
      return { tag: "refl" };
    }
    if (this.find(ka) !== this.find(kb)) {
      return undefined;
    }
    const prev = new Map<string, { from: string; cert: CongCert }>();
    const [queue, visited] = [[ka], new Set<string>([ka])];
    for (const cur of queue) {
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
    if (!visited.has(kb)) {
      return undefined;
    }
    let acc: CongCert | undefined;
    for (let node = kb; node !== ka; ) {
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
    return acc ?? { tag: "refl" };
  }

  /** Detect any hard rigid-constant merge contradiction with a verified `CongCert`. */
  findRigidConflict(): RigidConflict | undefined {
    this.flushCongruence();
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

  /** Deterministic Skolem witness invention with canonical minimal-depth congruence reuse and weak-acyclicity depth guard. */
  inventSkolem(
    ruleId: string,
    args: readonly FTerm[],
    maxDepth = 8,
    reuseCongruent: boolean | CongruenceEngine = true,
    deferRegister?: FTerm[]
  ): FTerm | undefined {
    if (!Number.isFinite(maxDepth) || maxDepth < 1) {
      return undefined;
    }
    const rc = reuseCongruent === true ? this : reuseCongruent || undefined;
    this.flushCongruence();
    rc?.flushCongruence();
    const emit = (t: FTerm, syncRc = false): FTerm => {
      if (deferRegister) {
        deferRegister.push(t);
      } else {
        this.register(t);
        if (syncRc && rc && rc !== this) {
          rc.register(t);
        }
      }
      return t;
    };
    if (rc !== undefined && rc.eqs.length > 0) {
      const repMemo = new Map<string, string | null>();
      const findRep = (term: FTerm): string | undefined => {
        const tk = ftermKey(term);
        if (rc.terms.has(tk)) {
          return rc.find(tk);
        }
        const cached = repMemo.get(tk);
        if (cached !== undefined) {
          return cached ?? undefined;
        }
        let rep: string | null = null;
        if (term.tag !== "const") {
          const reps = term.args.map(findRep);
          if (!reps.some((r) => r === undefined)) {
            for (const ck of rc.compoundKeys) {
              const ct = rc.terms.get(ck);
              if (
                ct?.tag === term.tag &&
                (ct.tag === "app"
                  ? ct.fn === (term as typeof ct).fn
                  : ct.ruleId === (term as typeof ct).ruleId) &&
                ct.args.length === term.args.length &&
                ct.args.every((ca, i) => rc.find(ftermKey(ca)) === reps[i])
              ) {
                rep = rc.find(ck);
                break;
              }
            }
          }
        }
        repMemo.set(tk, rep);
        return rep ?? undefined;
      };
      let cache = rc.kboCache[0];
      if (cache?.ver !== rc.mergeVersion || cache.size !== rc.terms.size) {
        cache = buildKboCache((k) => rc.find(k), rc.terms, rc.mergeVersion);
        rc.kboCache[0] = cache;
      }
      const { kboMap } = cache;
      const memo = new Map<string, FTerm>();
      const canon = (t: FTerm): FTerm => {
        const tk = ftermKey(t);
        const hit = memo.get(tk);
        if (hit !== undefined) {
          return hit;
        }
        const rep = findRep(t);
        const res =
          rep === undefined
            ? t.tag === "const"
              ? t
              : rebuildFTerm(t, t.args.map(canon))
            : (kboMap.get(rep)?.[0] ?? t);
        memo.set(tk, res);
        return res;
      };
      const useArgs = args.map(canon);
      const newDepth =
        1 + useArgs.reduce((m, a) => Math.max(m, skolemDepth(a)), 0);
      if (newDepth > maxDepth) {
        return undefined;
      }
      const argReps = useArgs.map(
        (a, i) => findRep(a) ?? findRep(args[i] as FTerm)
      );
      let bestEx: FTerm | undefined;
      for (const k of rc.compoundKeys) {
        const ex = rc.terms.get(k);
        if (
          ex?.tag === "skolem" &&
          ex.ruleId === ruleId &&
          ex.args.length === args.length &&
          skolemDepth(ex) <= maxDepth &&
          ex.args.every((ea, i) =>
            argReps[i] === undefined
              ? ftermEq(ea, useArgs[i] as FTerm)
              : rc.find(ftermKey(ea)) === argReps[i]
          ) &&
          (bestEx === undefined || cmpKbo(mkKboMeta(ex), mkKboMeta(bestEx)))
        ) {
          bestEx = ex;
        }
      }
      return bestEx ? emit(bestEx) : emit(ftSkolem(ruleId, useArgs), true);
    }
    const term = ftSkolem(ruleId, args);
    return skolemDepth(term) > maxDepth ? undefined : emit(term, true);
  }

  clone(): CongruenceEngine {
    const copy = new CongruenceEngine();
    copy.eqs.push(...this.eqs);
    copy.compoundKeys.push(...this.compoundKeys);
    copy.mergeVersion = this.mergeVersion;
    copy.pendingCongruence = this.pendingCongruence;
    for (const [k, v] of this.terms) {
      copy.terms.set(k, v);
      copy.parent.set(k, this.parent.get(k) as string);
      copy.proofAdj.set(k, [...(this.proofAdj.get(k) ?? [])]);
    }
    return copy;
  }
}

export { canonObjMap, valChildren } from "./value.ts";

export const isSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  v.tag === "unknown" && valToTerm(v).tag === "skolem";
