/**
 * Unified First-Order Term algebra, proof-producing EUF congruence closure,
 * rigid-constant conflict detection, and Datalog+- Skolem/EGD chase
 * corresponding to `ChaseEUF.lean`.
 */
import {
  containsHole,
  fits,
  type Schema,
  type Val,
  valEq,
  valKey,
} from "./value.ts";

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

export const ftermKey = (t: FTerm): string => {
  switch (t.tag) {
    case "const":
      return `c(${valKey(t.value)})`;
    case "skolem":
      return `sk(${JSON.stringify(t.ruleId)},[${t.args.map(ftermKey).join(",")}])`;
    case "app":
      return `f(${JSON.stringify(t.fn)},[${t.args.map(ftermKey).join(",")}])`;
    default: {
      const _exhaustive: never = t;
      return _exhaustive;
    }
  }
};

export const ftermEq = (a: FTerm, b: FTerm): boolean =>
  ftermKey(a) === ftermKey(b);

export const skolemDepth = (t: FTerm): number => {
  switch (t.tag) {
    case "const":
      return 0;
    case "skolem":
      return 1 + t.args.reduce((m, a) => Math.max(m, skolemDepth(a)), 0);
    case "app":
      return t.args.reduce((m, a) => Math.max(m, skolemDepth(a)), 0);
    default: {
      const _exhaustive: never = t;
      return _exhaustive;
    }
  }
};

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
    while (true) {
      const p = this.parent.get(cur);
      if (p === undefined || p === cur) {
        break;
      }
      cur = p;
    }
    let node = k;
    while (node !== cur) {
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
    if (!visited.has(kb)) {
      return undefined;
    }
    let acc: CongCert | undefined;
    let node = kb;
    while (node !== ka) {
      const step = prev.get(node);
      if (step === undefined) {
        return undefined;
      }
      acc =
        acc === undefined
          ? step.cert
          : {
              tag: "trans",
              mid: this.terms.get(node) as FTerm,
              left: step.cert,
              right: acc,
            };
      node = step.from;
    }
    return acc ?? { tag: "refl" };
  }

  /** Detect any hard rigid-constant merge contradiction with a verified `CongCert`. */
  findRigidConflict(): RigidConflict | undefined {
    const byRep = new Map<string, Val>();
    for (const [k, t] of this.terms) {
      if (t.tag !== "const" || !isRigidConstant(t.value)) {
        continue;
      }
      const rep = this.find(k);
      const existing = byRep.get(rep);
      if (existing === undefined) {
        byRep.set(rep, t.value);
      } else if (!valEq(existing, t.value)) {
        const cert = this.explain(ftConst(existing), ftConst(t.value));
        if (cert !== undefined) {
          return { c1: existing, c2: t.value, cert };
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

const isSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  v.tag === "unknown" && valToTerm(v).tag === "skolem";

const hasSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  isSkolemVal(v, valToTerm) ||
  (v.tag === "arr" && v.items.some((x) => hasSkolemVal(x, valToTerm))) ||
  (v.tag === "obj" && v.fields.some(([, x]) => hasSkolemVal(x, valToTerm))) ||
  (v.tag === "adt" && v.args.some((x) => hasSkolemVal(x, valToTerm)));

const MAX_CONG_COMBOS = 256;

const expandCongVals = (
  root: Val,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm,
  strictPeers: boolean
): Val[] | undefined => {
  const go = (
    v: Val,
    depth: number,
    seen: ReadonlySet<string>
  ): Val[] | undefined => {
    if (isSkolemVal(v, valToTerm)) {
      const vk = valKey(v);
      if (depth <= 0 || seen.has(vk)) {
        return [v];
      }
      const nextSeen = new Set(seen).add(vk);
      const st = valToTerm(v);
      const peers = new Map<string, Val>();
      for (const ev of egdVals) {
        if (!isSkolemVal(ev, valToTerm) && cong.areEqual(st, valToTerm(ev))) {
          peers.set(valKey(ev), ev);
        }
      }
      if (peers.size === 0) {
        return [v];
      }
      const out = new Map<string, Val>(strictPeers ? [] : [[vk, v]]);
      for (const peer of peers.values()) {
        if (containsHole(peer)) {
          if (strictPeers) {
            return undefined;
          }
          continue;
        }
        const sub = go(peer, depth - 1, nextSeen);
        if (sub === undefined) {
          return undefined;
        }
        for (const sv of sub) {
          out.set(valKey(sv), sv);
        }
      }
      return out.size > 0 ? [...out.values()] : [v];
    }
    if (!hasSkolemVal(v, valToTerm)) {
      return strictPeers && containsHole(v) ? undefined : [v];
    }
    const mapKids = (
      xs: readonly Val[],
      build: (items: readonly Val[]) => Val
    ): Val[] | undefined => {
      let acc: Val[][] = [[]];
      for (const x of xs) {
        const opts = go(x, depth, seen);
        if (opts === undefined || acc.length * opts.length > MAX_CONG_COMBOS) {
          return undefined;
        }
        acc = acc.flatMap((p) => opts.map((o) => [...p, o]));
      }
      return acc.map(build);
    };
    if (v.tag === "arr") {
      return mapKids(v.items, (items) => ({ tag: "arr", items }));
    }
    if (v.tag === "obj") {
      return mapKids(
        v.fields.map(([, fv]) => fv),
        (vals) => ({
          tag: "obj",
          fields: v.fields.map(([k], i) => [k, vals[i] as Val] as const),
        })
      );
    }
    return v.tag === "adt"
      ? mapKids(v.args, (args) => ({ tag: "adt", ctor: v.ctor, args }))
      : [v];
  };
  return go(root, 8, new Set());
};

/** Congruence-aware schema check over branded DB Skolems (top-level and nested in `arr`/`obj`/`adt`). */
export const checkRowFitsCong = (
  args: readonly Val[],
  cols: readonly Schema[],
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm,
  strictPeers = false
): "ok" | "cong" | "defer" | "fail" => {
  if (args.length !== cols.length) {
    return "fail";
  }
  let usedCong = false;
  let needsDefer = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as Val;
    const col = cols[i] as Schema;
    if (!hasSkolemVal(arg, valToTerm)) {
      if (!fits(arg, col)) {
        return "fail";
      }
      continue;
    }
    const baseFits = fits(arg, col);
    if (cong.eqs.length === 0) {
      if (!baseFits) {
        needsDefer = true;
      }
      continue;
    }
    if (!strictPeers && baseFits) {
      continue;
    }
    const cands = expandCongVals(arg, cong, egdVals, valToTerm, strictPeers);
    if (strictPeers) {
      if (cands === undefined || !cands.every((c) => fits(c, col))) {
        return "fail";
      }
      if (!baseFits) {
        usedCong = true;
      }
    } else if (cands?.some((c) => fits(c, col))) {
      usedCong = true;
    } else {
      needsDefer = true;
    }
  }
  return needsDefer ? "defer" : usedCong ? "cong" : "ok";
};

/** Post-fixpoint check for consistent EGD peer schema violations (e.g. `["not", "int"]` + `?s = 42`). */
export const findPeerSchemaViolation = (
  derived: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<
    string,
    { readonly rel: string; readonly args: readonly Val[] }
  >,
  schemas: ReadonlyMap<string, readonly Schema[]>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm
): string | undefined => {
  if (
    cong.eqs.length === 0 ||
    schemas.size === 0 ||
    cong.findRigidConflict() !== undefined
  ) {
    return undefined;
  }
  for (const ak of derived) {
    const a = atomsByKey.get(ak);
    const cols = a ? schemas.get(a.rel) : undefined;
    if (
      a !== undefined &&
      cols !== undefined &&
      checkRowFitsCong(a.args, cols, cong, egdVals, valToTerm, true) === "fail"
    ) {
      return `Derived row does not fit schema for relation "${a.rel}" under EGD equivalence`;
    }
  }
  return undefined;
};
