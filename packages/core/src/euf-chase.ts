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
  if (cert.tag === "refl") {
    return ftermEq(lhs, rhs);
  }
  if (cert.tag === "ax") {
    const p = eqs[cert.idx];
    return p !== undefined && ftermEq(lhs, p[0]) && ftermEq(rhs, p[1]);
  }
  if (cert.tag === "symm") {
    return checkCongCert(eqs, cert.inner, rhs, lhs);
  }
  if (cert.tag === "trans") {
    return (
      checkCongCert(eqs, cert.left, lhs, cert.mid) &&
      checkCongCert(eqs, cert.right, cert.mid, rhs)
    );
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
    lhs.tag !== "const" &&
    rhs.tag !== "const" &&
    lhs.args.length === rhs.args.length &&
    lhs.args.length === cert.args.length &&
    cert.args.every((s, i) =>
      checkCongCert(eqs, s, lhs.args[i] as FTerm, rhs.args[i] as FTerm)
    )
  );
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
    const [r, meta] = [find(ftermKey(t)), mkKboMeta(t)];
    maxInputNodes = Math.max(maxInputNodes, meta[1]);
    const list = byRep.get(r);
    list ? list.push(t) : byRep.set(r, [t]);
    const ck = kboMap.get(r);
    if (!ck || cmpKbo(meta, ck[1])) {
      kboMap.set(r, [t, meta]);
    }
  }
  const maxRebuild = Math.max(4096, maxInputNodes * 4);
  for (let round = 0; round < byRep.size; round++) {
    let changed = false;
    const snap = new Map(kboMap);
    for (const [rep, members] of byRep) {
      let cur = snap.get(rep) as KboEntry;
      for (const m of members) {
        if (m.tag === "const") {
          continue;
        }
        let [estD, estN] = [0, 1];
        const kids = m.args.map((c) => {
          const [bc, bm] = snap.get(find(ftermKey(c))) ?? [c, mkKboMeta(c)];
          [estD, estN] = [Math.max(estD, bm[0]), estN + bm[1]];
          return bc;
        });
        const candD = (m.tag === "skolem" ? 1 : 0) + estD;
        if (
          (candD < cur[1][0] && estN <= maxRebuild) ||
          (candD === cur[1][0] && estN <= cur[1][1])
        ) {
          const cand = rebuildFTerm(m, kids);
          const cm: KboMeta = [candD, estN, ftermKey(cand)];
          if (cmpKbo(cm, cur[1])) {
            [cur, changed] = [[cand, cm], true];
            kboMap.set(rep, cur);
          }
        }
      }
    }
    if (!changed) {
      break;
    }
  }
  return { kboMap, size: terms.size, ver };
};
type KboCache = ReturnType<typeof buildKboCache>;

export type CongruenceCheckpoint = number;
type UndoEntry = readonly [0 | 1 | 2, string]; // 0=term, 1=root-parent, 2=adj
type CpMark = readonly [number, number, number, number, boolean];
let nextCpId = 1;

export class CongruenceEngine {
  readonly eqs: (readonly [FTerm, FTerm])[] = [];
  mergeVersion = 0;
  private readonly terms = new Map<string, FTerm>();
  private readonly parent = new Map<string, string>();
  private readonly proofAdj = new Map<string, ProofEdge[]>();
  private readonly compoundKeys: string[] = [];
  private readonly kboCache: KboCache[] = [];
  private readonly undo: UndoEntry[] = [];
  private readonly cps: CpMark[] = [];
  private pendingCongruence = false;

  checkpoint(): CongruenceCheckpoint {
    const id = nextCpId++;
    this.cps.push([
      id,
      this.eqs.length,
      this.compoundKeys.length,
      this.undo.length,
      this.pendingCongruence,
    ]);
    return id;
  }

  rollback(cp: CongruenceCheckpoint): void {
    const idx = this.cps.findIndex((c) => c[0] === cp);
    if (idx === -1) {
      throw new Error("CongruenceEngine.rollback: invalid or stale checkpoint");
    }
    const [, eqL, compL, undoL, pend] = this.cps[idx] as CpMark;
    [this.cps.length, this.eqs.length, this.compoundKeys.length] = [
      idx,
      eqL,
      compL,
    ];
    while (this.undo.length > undoL) {
      const [tag, k] = this.undo.pop() as UndoEntry;
      if (tag === 0) {
        this.terms.delete(k);
        this.parent.delete(k);
        this.proofAdj.delete(k);
      } else {
        tag === 2 ? this.proofAdj.get(k)?.pop() : this.parent.set(k, k);
      }
    }
    [this.mergeVersion, this.pendingCongruence, this.kboCache.length] = [
      this.mergeVersion + 1,
      pend,
      0,
    ];
  }

  register(t: FTerm, propagate = true): string {
    const k = ftermKey(t);
    if (!this.terms.has(k)) {
      if (this.cps.length > 0) {
        this.undo.push([0, k]);
      }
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

  registerAll(ts: readonly FTerm[]): void {
    for (const t of ts) {
      this.register(t, false);
    }
    this.flushCongruence();
  }
  flushCongruence(): void {
    if (this.pendingCongruence && this.eqs.length > 0) {
      this.propagateCongruence();
    }
  }

  find(k: string): string {
    this.flushCongruence();
    let cur = k;
    for (let p = this.parent.get(cur); p !== undefined && p !== cur; ) {
      [cur, p] = [p, this.parent.get(p)];
    }
    if (this.cps.length === 0) {
      for (let node = k; node !== cur; ) {
        const p = this.parent.get(node) as string;
        this.parent.set(node, cur);
        node = p;
      }
    }
    return cur;
  }

  areEqual(a: FTerm, b: FTerm): boolean {
    const [ka, kb] = [this.register(a, false), this.register(b, false)];
    return this.find(ka) === this.find(kb);
  }

  private mergeWithCert(ka: string, kb: string, cert: CongCert): boolean {
    const [ra, rb] = [this.find(ka), this.find(kb)];
    if (ra === rb) {
      return false;
    }
    if (this.cps.length > 0) {
      this.undo.push([1, ra], [2, ka], [2, kb]);
    }
    this.parent.set(ra, rb);
    this.mergeVersion += 1;
    this.proofAdj.get(ka)?.push({ to: kb, cert });
    this.proofAdj.get(kb)?.push({ to: ka, cert: { tag: "symm", inner: cert } });
    return true;
  }

  assertEq(a: FTerm, b: FTerm): number {
    const [ka, kb] = [this.register(a, false), this.register(b, false)];
    const idx = this.eqs.push([a, b]) - 1;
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
        if (!t || t.tag === "const") {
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
          const prev = this.terms.get(prevKey) as Extract<
            FTerm,
            { tag: "app" | "skolem" }
          >;
          const args = prev.args.map((pa, i) => {
            const sub = this.explain(pa, t.args[i] as FTerm);
            if (!sub) {
              throw new Error("Congruence proof reconstruction failed");
            }
            return sub;
          });
          const cert: CongCert =
            t.tag === "app"
              ? { tag: "congApp", fn: t.fn, args }
              : { tag: "congSkolem", ruleId: t.ruleId, args };
          changed = this.mergeWithCert(prevKey, k, cert) || changed;
        }
      }
    }
  }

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
    const queue = [ka];
    for (const cur of queue) {
      if (cur === kb) {
        break;
      }
      for (const e of this.proofAdj.get(cur) ?? []) {
        if (e.to !== ka && !prev.has(e.to)) {
          prev.set(e.to, { from: cur, cert: e.cert });
          queue.push(e.to);
        }
      }
    }
    let acc: CongCert | undefined;
    for (let node = kb; node !== ka; ) {
      const step = prev.get(node);
      if (!step) {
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
        if (cert) {
          return { c1: prev, c2: t.value, cert };
        }
      }
    }
    return undefined;
  }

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
    if (!rc || rc.eqs.length === 0) {
      const term = ftSkolem(ruleId, args);
      return skolemDepth(term) > maxDepth ? undefined : emit(term, true);
    }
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
        const match = reps.includes(undefined)
          ? undefined
          : rc.compoundKeys.find((ck) => {
              const ct = rc.terms.get(ck);
              return (
                ct?.tag === term.tag &&
                (ct.tag === "app"
                  ? ct.fn === (term as typeof ct).fn
                  : ct.ruleId === (term as typeof ct).ruleId) &&
                ct.args.length === term.args.length &&
                ct.args.every((ca, i) => rc.find(ftermKey(ca)) === reps[i])
              );
            });
        rep = match === undefined ? null : rc.find(match);
      }
      repMemo.set(tk, rep);
      return rep ?? undefined;
    };
    let cache = rc.kboCache[0];
    if (cache?.ver !== rc.mergeVersion || cache.size !== rc.terms.size) {
      cache = buildKboCache((k) => rc.find(k), rc.terms, rc.mergeVersion);
      rc.kboCache[0] = cache;
    }
    const memo = new Map<string, FTerm>();
    const canon = (t: FTerm): FTerm => {
      const tk = ftermKey(t);
      const hit = memo.get(tk);
      if (hit) {
        return hit;
      }
      const rep = findRep(t);
      const res =
        rep === undefined
          ? t.tag === "const"
            ? t
            : rebuildFTerm(t, t.args.map(canon))
          : (cache.kboMap.get(rep)?.[0] ?? t);
      memo.set(tk, res);
      return res;
    };
    const useArgs = args.map(canon);
    if (1 + Math.max(0, ...useArgs.map(skolemDepth)) > maxDepth) {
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
        (!bestEx || cmpKbo(mkKboMeta(ex), mkKboMeta(bestEx)))
      ) {
        bestEx = ex;
      }
    }
    return bestEx ? emit(bestEx) : emit(ftSkolem(ruleId, useArgs), true);
  }

  clone(): CongruenceEngine {
    const c = new CongruenceEngine();
    c.eqs.push(...this.eqs);
    c.compoundKeys.push(...this.compoundKeys);
    c.mergeVersion = this.mergeVersion;
    c.pendingCongruence = this.pendingCongruence;
    for (const [k, v] of this.terms) {
      c.terms.set(k, v);
      c.parent.set(k, this.parent.get(k) as string);
      c.proofAdj.set(k, [...(this.proofAdj.get(k) ?? [])]);
    }
    return c;
  }
}
export { canonObjMap, valChildren } from "./value.ts";
export const isSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  v.tag === "unknown" && valToTerm(v).tag === "skolem";
