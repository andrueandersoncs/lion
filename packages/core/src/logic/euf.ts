/**
 * Congruence closure E-graph with proof-producing union-find and E-matching pattern compilation.
 */

import {
  eqKey,
  appTermId as eufAppTermId,
  isStringPair,
} from "@/logic/euf-kernel";
import { isPlainObject } from "@/logic/terms";

export interface EufAppNode {
  readonly args: readonly string[];
  readonly fn: string;
  readonly id: string;
}

export interface CongruenceCertificate {
  readonly disequality: readonly [string, string];
  readonly equalities: readonly (readonly [string, string])[];
  readonly kind: "congruence";
  readonly ruleDefs?: readonly RewriteRule[];
  readonly rules?: readonly string[];
  readonly steps: readonly CongruenceStep[];
}

export interface RewriteRule {
  readonly lhs: PatternTerm;
  readonly name: string;
  readonly rhs: PatternTerm;
}

interface ProofEdge {
  readonly from: string;
  readonly reason: MergeReason;
  readonly to: string;
}

export type CongruenceStep =
  | { readonly kind: "given"; readonly left: string; readonly right: string }
  | { readonly kind: "refl"; readonly term: string }
  | { readonly kind: "sym"; readonly left: string; readonly right: string }
  | {
      readonly kind: "trans";
      readonly left: string;
      readonly mid: string;
      readonly right: string;
    }
  | {
      readonly fn: string;
      readonly kind: "congruence";
      readonly left: string;
      readonly leftArgs: readonly string[];
      readonly right: string;
      readonly rightArgs: readonly string[];
    }
  | {
      readonly kind: "rewrite";
      readonly left: string;
      readonly right: string;
      readonly rule: string;
      readonly subst: Readonly<Record<string, string>>;
    };

export type PatternTerm =
  | { readonly kind: "pvar"; readonly name: string }
  | { readonly kind: "pconst"; readonly id: string }
  | {
      readonly args: readonly PatternTerm[];
      readonly fn: string;
      readonly kind: "papp";
    };

type MergeReason =
  | { readonly kind: "given" }
  | {
      readonly fn: string;
      readonly kind: "congruence";
      readonly leftArgs: readonly string[];
      readonly rightArgs: readonly string[];
    }
  | {
      readonly kind: "rewrite";
      readonly rule: string;
      readonly subst: Readonly<Record<string, string>>;
    };

const MAX_EMATCH_ROUNDS = 4;

const MAX_SATURATION_ROUNDS = 8;

const MAX_RULE_MATCHES = 256;

const MAX_SEED_TERMS = 256;

const MAX_MATCHES_PER_ROOT = 128;

const MAX_TERMS = 2048;

export const appTermId = eufAppTermId;

/** Proof-producing E-graph with congruence closure and bounded E-matching. */
export class EGraph {
  private readonly parent = new Map<string, string>();

  private readonly members = new Map<string, Set<string>>();

  private readonly apps = new Map<string, EufAppNode>();

  private readonly proofEdges = new Map<string, ProofEdge[]>();

  private readonly signatures = new Map<string, EufAppNode>();

  intern(id: string): string {
    if (!this.parent.has(id)) {
      this.parent.set(id, id);
      this.members.set(id, new Set([id]));
      this.proofEdges.set(id, []);
    }
    return id;
  }

  internApp(fn: string, args: readonly string[], explicitId?: string): string {
    for (const arg of args) {
      this.intern(arg);
    }
    const id = explicitId ?? appTermId(fn, args);
    this.intern(id);
    if (!this.apps.has(id)) {
      this.apps.set(id, { args: [...args], fn, id });
    }
    return id;
  }

  find(id: string): string {
    this.intern(id);
    let root = id;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root) as string;
    }
    let cur = id;
    while (cur !== root) {
      const next = this.parent.get(cur) as string;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  areEqual(a: string, b: string): boolean {
    return this.find(a) === this.find(b);
  }

  getRoots(): readonly string[] {
    return [...this.members.keys()];
  }

  getClassMembers(root: string): readonly string[] {
    return [...(this.members.get(this.find(root)) ?? [])];
  }

  getApp(id: string): EufAppNode | undefined {
    return this.apps.get(id);
  }

  merge(
    a: string,
    b: string,
    reason: MergeReason = { kind: "given" }
  ): boolean {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) {
      return false;
    }
    const setA = this.members.get(ra) as Set<string>;
    const setB = this.members.get(rb) as Set<string>;
    const [big, small, bigSet, smallSet] =
      setA.size >= setB.size ? [ra, rb, setA, setB] : [rb, ra, setB, setA];
    this.parent.set(small, big);
    for (const item of smallSet) {
      bigSet.add(item);
    }
    this.members.delete(small);
    const edge: ProofEdge = { from: a, reason, to: b };
    this.proofEdges.get(a)?.push(edge);
    this.proofEdges.get(b)?.push(edge);
    return true;
  }

  private sigKey(node: EufAppNode): string {
    return `${node.fn}(${(node.args.map((arg) => this.find(arg))).join(",")})`;
  }

  /** Propagates congruence (`a_i = b_i => f(a) = f(b)`) to fixpoint. */
  propagate(): void {
    let changed = true;
    while (changed) {
      changed = false;
      this.signatures.clear();
      for (const node of this.apps.values()) {
        const key = this.sigKey(node);
        const existing = this.signatures.get(key);
        if (existing === undefined) {
          this.signatures.set(key, node);
          continue;
        }
        if (
          !this.areEqual(existing.id, node.id) &&
          this.merge(existing.id, node.id, {
            fn: node.fn,
            kind: "congruence",
            leftArgs: existing.args,
            rightArgs: node.args,
          })
        ) {
          changed = true;
        }
      }
    }
  }

  private matchAppArgs(
    pArgs: readonly PatternTerm[],
    tArgs: readonly string[],
    subst: ReadonlyMap<string, string>
  ): readonly ReadonlyMap<string, string>[] {
    let current: readonly ReadonlyMap<string, string>[] = [subst];
    for (let i = 0; i < pArgs.length; i += 1) {
      const pArg = pArgs[i] as PatternTerm;
      const tArg = tArgs[i] as string;
      current = current.flatMap((s) => this.matchPattern(pArg, tArg, s));
      if (current.length === 0) {
        break;
      }
    }
    return current;
  }

  matchPattern(
    pattern: PatternTerm,
    termId: string,
    subst: ReadonlyMap<string, string>
  ): readonly ReadonlyMap<string, string>[] {
    if (pattern.kind === "pvar") {
      const bound = subst.get(pattern.name);
      if (bound !== undefined) {
        return this.areEqual(bound, termId) ? [subst] : [];
      }
      const next = new Map(subst);
      next.set(pattern.name, termId);
      return [next];
    }
    if (pattern.kind === "pconst") {
      return this.areEqual(pattern.id, termId) ? [subst] : [];
    }
    const classMembers = this.members.get(this.find(termId));
    if (classMembers === undefined) {
      return [];
    }
    const results: ReadonlyMap<string, string>[] = [];
    for (const member of classMembers) {
      const app = this.apps.get(member);
      if (
        app !== undefined &&
        app.fn === pattern.fn &&
        app.args.length === pattern.args.length
      ) {
        results.push(...this.matchAppArgs(pattern.args, app.args, subst));
        if (results.length >= MAX_MATCHES_PER_ROOT) {
          break;
        }
      }
    }
    return results;
  }

  private instantiatePattern(
    pattern: PatternTerm,
    subst: ReadonlyMap<string, string>
  ): string | undefined {
    return foldPattern(
      pattern,
      (name) => subst.get(name),
      (id) => this.intern(id),
      (fn, args) => this.internApp(fn, args)
    );
  }

  private isAnyEqual(
    pairs: readonly (readonly [string, string])[] | undefined
  ): boolean {
    return (
      pairs !== undefined && pairs.some(([lhs, rhs]) => this.areEqual(lhs, rhs))
    );
  }

  private seedUnaryApps(
    fn: string,
    roots: readonly string[],
    limit: number
  ): void {
    for (const r of roots) {
      if (this.parent.size >= limit) {
        return;
      }
      this.internApp(fn, [r]);
    }
  }

  private seedBinaryApps(
    fn: string,
    roots: readonly string[],
    limit: number
  ): void {
    for (const r1 of roots) {
      for (const r2 of roots) {
        if (this.parent.size >= limit) {
          return;
        }
        this.internApp(fn, [r1, r2]);
      }
    }
  }

  private seedOperatorApps(rules: readonly RewriteRule[]): void {
    const consts = new Set<string>();
    const ops = new Map<string, number>();
    for (const rule of rules) {
      collectPatternConstants(rule.lhs, consts);
      collectPatternConstants(rule.rhs, consts);
      collectPatternOps(rule.lhs, ops);
      collectPatternOps(rule.rhs, ops);
    }
    for (const c of consts) {
      this.intern(c);
    }
    const roots = this.getRoots();
    const limit = Math.min(MAX_TERMS, this.parent.size + MAX_SEED_TERMS);
    for (const [fn, arity] of ops) {
      if (arity === 1) {
        this.seedUnaryApps(fn, roots, limit);
      } else if (arity === 2) {
        this.seedBinaryApps(fn, roots, limit);
      }
    }
  }

  private applyPendingRewrites(
    pending: readonly {
      readonly left: string;
      readonly right: string;
      readonly rule: string;
      readonly subst: Readonly<Record<string, string>>;
    }[]
  ): boolean {
    let mergedAny = false;
    for (const item of pending) {
      if (
        this.merge(item.left, item.right, {
          kind: "rewrite",
          rule: item.rule,
          subst: item.subst,
        })
      ) {
        mergedAny = true;
      }
    }
    return mergedAny;
  }

  private collectRuleMatches(
    rule: RewriteRule,
    roots: readonly string[]
  ): {
    left: string;
    right: string;
    rule: string;
    subst: Readonly<Record<string, string>>;
  }[] {
    const out: {
      left: string;
      right: string;
      rule: string;
      subst: Readonly<Record<string, string>>;
    }[] = [];
    for (const root of roots) {
      if (out.length >= MAX_RULE_MATCHES || this.parent.size >= MAX_TERMS) {
        break;
      }
      for (const subst of this.matchPattern(rule.lhs, root, new Map())) {
        if (out.length >= MAX_RULE_MATCHES || this.parent.size >= MAX_TERMS) {
          break;
        }
        const left = this.instantiatePattern(rule.lhs, subst);
        const right = this.instantiatePattern(rule.rhs, subst);
        if (
          left !== undefined &&
          right !== undefined &&
          !this.areEqual(left, right)
        ) {
          out.push({
            left,
            right,
            rule: rule.name,
            subst: Object.fromEntries(subst),
          });
        }
      }
    }
    return out;
  }

  /** Applies universal rewrite rules via E-matching and bounded equality saturation up to `maxRounds`. */
  ematch(
    rules: readonly RewriteRule[],
    maxRounds = MAX_EMATCH_ROUNDS,
    stopWhenEqual?: readonly (readonly [string, string])[]
  ): void {
    this.propagate();
    if (rules.length === 0 || this.isAnyEqual(stopWhenEqual)) {
      return;
    }
    if (stopWhenEqual !== undefined && stopWhenEqual.length > 0) {
      this.seedOperatorApps(rules);
      this.propagate();
    }
    for (let round = 0; round < maxRounds; round += 1) {
      if (this.parent.size >= MAX_TERMS) {
        return;
      }
      const roots = [...this.members.keys()];
      const pending = rules.flatMap((rule) =>
        this.collectRuleMatches(rule, roots)
      );
      if (!this.applyPendingRewrites(pending)) {
        break;
      }
      this.propagate();
      if (this.isAnyEqual(stopWhenEqual)) {
        break;
      }
    }
  }

  private findPath(
    start: string,
    goal: string
  ): readonly ProofEdge[] | undefined {
    const queue: string[] = [start];
    const visited = new Set<string>([start]);
    const prev = new Map<string, { edge: ProofEdge; parent: string }>();
    for (const cur of queue) {
      if (cur === goal) {
        const path: ProofEdge[] = [];
        let node = goal;
        while (node !== start) {
          const hop = prev.get(node);
          if (hop === undefined) {
            return undefined;
          }
          path.push(hop.edge);
          node = hop.parent;
        }
        return path.reverse();
      }
      for (const edge of this.proofEdges.get(cur) ?? []) {
        const next = edge.from === cur ? edge.to : edge.from;
        if (!visited.has(next)) {
          visited.add(next);
          prev.set(next, { edge, parent: cur });
          queue.push(next);
        }
      }
    }
    return undefined;
  }

  private emitExplanation(
    a: string,
    b: string,
    out: CongruenceStep[],
    seen: Set<string>
  ): void {
    const pairKey = `${a}\u0000${b}`;
    if (seen.has(pairKey)) {
      return;
    }
    seen.add(pairKey);
    if (a === b) {
      out.push({ kind: "refl", term: a });
      return;
    }
    const path = this.findPath(a, b);
    if (path === undefined) {
      return;
    }
    let cur = a;
    for (const edge of path) {
      const forward = edge.from === cur;
      const next = forward ? edge.to : edge.from;
      const left = edge.from;
      const right = edge.to;
      if (edge.reason.kind === "given") {
        out.push({ kind: "given", left, right });
      } else if (edge.reason.kind === "rewrite") {
        out.push({
          kind: "rewrite",
          left,
          right,
          rule: edge.reason.rule,
          subst: edge.reason.subst,
        });
      } else {
        for (let i = 0; i < edge.reason.leftArgs.length; i += 1) {
          this.emitExplanation(
            edge.reason.leftArgs[i] as string,
            edge.reason.rightArgs[i] as string,
            out,
            seen
          );
        }
        out.push({
          fn: edge.reason.fn,
          kind: "congruence",
          left,
          leftArgs: edge.reason.leftArgs,
          right,
          rightArgs: edge.reason.rightArgs,
        });
      }
      if (!forward) {
        out.push({ kind: "sym", left: right, right: left });
      }
      if (cur !== a) {
        out.push({ kind: "trans", left: a, mid: cur, right: next });
      }
      cur = next;
    }
  }

  /** Produces a kernel-checkable `CongruenceCertificate` if any disequality `[lhs, rhs]` is refuted by congruence closure + E-matching. */
  refute(
    equalities: readonly (readonly [string, string])[],
    disequalities: readonly (readonly [string, string])[],
    rules: readonly RewriteRule[] = []
  ): CongruenceCertificate | undefined {
    for (const [a, b] of equalities) {
      this.merge(a, b, { kind: "given" });
    }
    this.propagate();
    if (
      rules.length > 0 &&
      disequalities.length > 0 &&
      !this.isAnyEqual(disequalities)
    ) {
      this.ematch(rules, MAX_SATURATION_ROUNDS, disequalities);
    }
    for (const [lhs, rhs] of disequalities) {
      if (this.areEqual(lhs, rhs)) {
        const steps: CongruenceStep[] = [];
        this.emitExplanation(lhs, rhs, steps, new Set());
        return {
          disequality: [lhs, rhs],
          equalities: equalities.map(([a, b]) => [a, b] as const),
          kind: "congruence",
          ...(rules.length > 0
            ? { ruleDefs: rules, rules: rules.map((r) => r.name) }
            : {}),
          steps,
        };
      }
    }
    return undefined;
  }
}

const checkCongruenceStep = (
  step: Extract<CongruenceStep, { readonly kind: "congruence" }>,
  proved: Set<string>
): boolean => {
  if (
    step.leftArgs.length !== step.rightArgs.length ||
    step.left !== appTermId(step.fn, step.leftArgs) ||
    step.right !== appTermId(step.fn, step.rightArgs)
  ) {
    return false;
  }
  for (let i = 0; i < step.leftArgs.length; i += 1) {
    const la = step.leftArgs[i] as string;
    const ra = step.rightArgs[i] as string;
    if (la !== ra && !proved.has(eqKey(la, ra))) {
      return false;
    }
  }
  proved.add(eqKey(step.left, step.right));
  return true;
};

const foldPattern = (
  pattern: PatternTerm,
  onVar: (name: string) => string | undefined,
  onConst: (id: string) => string,
  onApp: (fn: string, args: readonly string[]) => string
): string | undefined => {
  if (pattern.kind === "pvar") {
    return onVar(pattern.name);
  }
  if (pattern.kind === "pconst") {
    return onConst(pattern.id);
  }
  const args: string[] = [];
  for (const arg of pattern.args) {
    const part = foldPattern(arg, onVar, onConst, onApp);
    if (part === undefined) {
      return undefined;
    }
    args.push(part);
  }
  return onApp(pattern.fn, args);
};

/** Converts an SMT S-expression trigger pattern into an `EGraph` `PatternTerm`. */
export const exprToPatternTerm = (
  expr: unknown,
  bound: ReadonlySet<string>
): PatternTerm => {
  if (typeof expr === "string") {
    return bound.has(expr)
      ? { kind: "pvar", name: expr }
      : { id: expr, kind: "pconst" };
  }
  if (
    Array.isArray(expr) &&
    typeof expr[0] === "string" &&
    !(expr.length === 2 && expr[0] === "quote")
  ) {
    return {
      args: expr.slice(1).map((a) => exprToPatternTerm(a, bound)),
      fn: expr[0],
      kind: "papp",
    };
  }
  return { id: JSON.stringify(expr), kind: "pconst" };
};

const collectPatternConstants = (
  pattern: PatternTerm,
  out: Set<string>
): void => {
  if (pattern.kind === "pconst") {
    out.add(pattern.id);
    return;
  }
  if (pattern.kind === "papp") {
    for (const arg of pattern.args) {
      collectPatternConstants(arg, out);
    }
  }
};

const collectPatternOps = (
  pattern: PatternTerm,
  ops: Map<string, number>
): void => {
  if (pattern.kind !== "papp") {
    return;
  }
  const arity = pattern.args.length;
  if (arity === 1 || arity === 2) {
    ops.set(pattern.fn, arity);
  }
  for (const arg of pattern.args) {
    collectPatternOps(arg, ops);
  }
};

const renderPattern = (
  pattern: PatternTerm,
  subst: Readonly<Record<string, string>>
): string | undefined =>
  foldPattern(
    pattern,
    (name) => (Object.hasOwn(subst, name) ? subst[name] : undefined),
    (id) => id,
    appTermId
  );

const isStringRecord = (v: unknown): v is Readonly<Record<string, string>> =>
  isPlainObject(v) &&
  Object.values(v).every((item) => typeof item === "string");

const isValidPatternTerm = (v: unknown): v is PatternTerm => {
  if (!isPlainObject(v)) {
    return false;
  }
  if (v.kind === "pvar") {
    return typeof v.name === "string";
  }
  if (v.kind === "pconst") {
    return typeof v.id === "string";
  }
  return (
    v.kind === "papp" &&
    typeof v.fn === "string" &&
    Array.isArray(v.args) &&
    v.args.every(isValidPatternTerm)
  );
};

const parseRuleDefs = (
  raw: unknown
): ReadonlyMap<string, RewriteRule> | undefined => {
  const map = new Map<string, RewriteRule>();
  if (raw === undefined) {
    return map;
  }
  if (!Array.isArray(raw)) {
    return undefined;
  }
  for (const r of raw) {
    if (
      !(
        isPlainObject(r) &&
        typeof r.name === "string" &&
        isValidPatternTerm(r.lhs) &&
        isValidPatternTerm(r.rhs)
      )
    ) {
      return undefined;
    }
    map.set(r.name, { lhs: r.lhs, name: r.name, rhs: r.rhs });
  }
  return map;
};

const checkRewriteStep = (
  step: Extract<CongruenceStep, { readonly kind: "rewrite" }>,
  proved: Set<string>,
  allowedRules: Set<string>,
  ruleDefs: ReadonlyMap<string, RewriteRule>
): boolean => {
  if (!(allowedRules.has(step.rule) && isStringRecord(step.subst))) {
    return false;
  }
  const def = ruleDefs.get(step.rule);
  if (def === undefined) {
    return false;
  }
  const lhs = renderPattern(def.lhs, step.subst);
  const rhs = renderPattern(def.rhs, step.subst);
  if (lhs !== step.left || rhs !== step.right) {
    return false;
  }
  proved.add(eqKey(step.left, step.right));
  return true;
};

const checkSingleStep = (
  step: CongruenceStep,
  proved: Set<string>,
  givens: Set<string>,
  allowedRules: Set<string>,
  ruleDefs: ReadonlyMap<string, RewriteRule>
): boolean => {
  switch (step.kind) {
    case "refl":
      proved.add(eqKey(step.term, step.term));
      return true;
    case "given":
      if (!givens.has(eqKey(step.left, step.right))) {
        return false;
      }
      proved.add(eqKey(step.left, step.right));
      return true;
    case "sym":
      if (!proved.has(eqKey(step.right, step.left))) {
        return false;
      }
      proved.add(eqKey(step.left, step.right));
      return true;
    case "trans":
      if (
        !(
          proved.has(eqKey(step.left, step.mid)) &&
          proved.has(eqKey(step.mid, step.right))
        )
      ) {
        return false;
      }
      proved.add(eqKey(step.left, step.right));
      return true;
    case "congruence":
      return checkCongruenceStep(step, proved);
    case "rewrite":
      return checkRewriteStep(step, proved, allowedRules, ruleDefs);
    default:
      return false;
  }
};

const parseEqualityGivens = (
  equalities: readonly unknown[]
): Set<string> | undefined => {
  const givens = new Set<string>();
  for (const pair of equalities) {
    if (!isStringPair(pair)) {
      return undefined;
    }
    givens.add(eqKey(pair[0], pair[1]));
  }
  return givens;
};

/** Trusted kernel checker for `CongruenceCertificate`: replays the proof steps purely structurally without invoking the solver. */
export const checkCongruenceCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  const c = cert as Partial<CongruenceCertificate>;
  if (
    c.kind !== "congruence" ||
    !Array.isArray(c.equalities) ||
    !isStringPair(c.disequality) ||
    !Array.isArray(c.steps)
  ) {
    return false;
  }
  const givens = parseEqualityGivens(c.equalities);
  if (givens === undefined) {
    return false;
  }
  const ruleDefs = parseRuleDefs(c.ruleDefs);
  if (ruleDefs === undefined) {
    return false;
  }
  const proved = new Set<string>();
  const allowedRules = new Set<string>(
    Array.isArray(c.rules)
      ? c.rules.filter((r): r is string => typeof r === "string")
      : []
  );
  for (const step of c.steps) {
    if (!checkSingleStep(step, proved, givens, allowedRules, ruleDefs)) {
      return false;
    }
  }
  const [lhs, rhs] = c.disequality;
  return lhs === rhs || proved.has(eqKey(lhs, rhs));
};
