/**
 * Stateful `FactoryDatabase` wrapper over `@lionlang/core`'s `DatalogEngine`,
 * providing keyed upserts (`$rel_key`), stratified `$derive` specs, transactional
 * invariant enforcement (`__inv_violation`), cone caching, and lossless snapshots.
 */

import {
  atomKey,
  DatalogEngine,
  defaultEnv,
  type Env,
  type GroundAtom,
  type JsonExpr,
  KernelState,
  keyCmp,
  type RuntimeVal,
  ratToString,
  runEval,
  type Schema,
  schemaToJson,
  type Val,
  valFromJson,
  valKey,
  type WfsSnapshot,
} from "@lionlang/core";
import { liftHostBindings, valToJs } from "./lion-bindings.ts";
import {
  computeAffectedRels,
  deriveSpecDeps,
  evaluateConeStratified,
  evaluateConeWithProvenance,
  fastAssertAtom,
  fastRetractAtom,
  parseDeriveSpecVal,
  ruleExprDeps,
} from "./lion-cone.ts";
import type { DeriveSpec } from "./lion-derive.ts";

const DEFAULT_FACTORY_ENV: Map<string, RuntimeVal> = (() => {
  const env = defaultEnv();
  const lifted = liftHostBindings();
  for (const [k, v] of Object.entries(lifted)) {
    env.set(k, v);
  }
  return env;
})();

export const buildFactoryEnv = (
  environment?: Readonly<Record<string, unknown>>
): Map<string, RuntimeVal> => {
  const env = new Map(DEFAULT_FACTORY_ENV);
  if (environment !== undefined) {
    const lifted = liftHostBindings(environment);
    for (const [k, v] of Object.entries(lifted)) {
      env.set(k, v);
    }
  }
  return env;
};

const isNonSafeRat = (v: Val): boolean =>
  (v.tag === "rat" &&
    (v.value.den !== 1n ||
      v.value.num < -9007199254740991n ||
      v.value.num > 9007199254740991n)) ||
  (v.tag === "arr" && v.items.some(isNonSafeRat)) ||
  (v.tag === "obj" && v.fields.some(([, fv]) => isNonSafeRat(fv))) ||
  (v.tag === "adt" && v.args.some(isNonSafeRat));

const quoteValExpr = (v: Val): JsonExpr => {
  if (v.tag === "null") {
    return null;
  }
  if (v.tag === "bool") {
    return v.value;
  }
  if (v.tag === "rat") {
    return isNonSafeRat(v)
      ? ["rat", ratToString(v.value)]
      : Number(v.value.num);
  }
  if (v.tag === "str") {
    return ["quote", v.value];
  }
  if (v.tag === "arr") {
    return isNonSafeRat(v)
      ? ["list", ...v.items.map(quoteValExpr)]
      : ["quote", valToJs(v) as JsonExpr];
  }
  if (v.tag === "obj") {
    if (!isNonSafeRat(v)) {
      return ["quote", valToJs(v) as JsonExpr];
    }
    const out: Record<string, JsonExpr> = {};
    for (const [k, fv] of v.fields) {
      Object.defineProperty(out, k, {
        configurable: true,
        enumerable: true,
        value: quoteValExpr(fv),
        writable: true,
      });
    }
    return out;
  }
  if (v.tag === "adt") {
    return ["adt", v.ctor, ...v.args.map(quoteValExpr)];
  }
  return ["quote", valToJs(v) as JsonExpr];
};

const isInvariantRule = (expr: JsonExpr): string | undefined => {
  if (
    !Array.isArray(expr) ||
    expr[0] !== "rule" ||
    typeof expr[1] !== "string"
  ) {
    return undefined;
  }
  const head = expr[2];
  if (Array.isArray(head) && head[0] === "__inv_violation") {
    return expr[1];
  }
  return undefined;
};

/** Stateful Factory Datalog database backed directly by `@lionlang/core`'s `DatalogEngine`. */
export class FactoryDatabase {
  engine: DatalogEngine;
  revision = 0;
  private readonly baseByRel = new Map<string, Map<string, GroundAtom>>();
  private readonly keyIndex = new Map<string, Map<string, string>>();
  readonly keyCols = new Map<string, readonly number[]>();
  readonly ruleExprs: JsonExpr[] = [];
  private readonly rulesByRel = new Map<string, JsonExpr[]>();
  readonly invRules = new Map<
    string,
    {
      readonly deps: ReadonlySet<string>;
      readonly expr: JsonExpr;
      readonly tag: string;
    }
  >();
  readonly derives = new Map<string, DeriveSpec>();
  private readonly deriveByRel = new Map<string, DeriveSpec[]>();
  private readonly depsByRel = new Map<string, Set<string>>();
  private readonly revDepsByRel = new Map<string, Set<string>>();
  private readonly coneCache = new Map<
    string,
    {
      readonly cone: ReadonlySet<string>;
      readonly result: {
        readonly engine: DatalogEngine;
        readonly snap: WfsSnapshot;
      };
    }
  >();
  private readonly relCache = new Map<
    string,
    ReadonlyMap<string, GroundAtom>
  >();

  constructor(engine?: DatalogEngine) {
    this.engine = engine ?? new DatalogEngine();
    this.engine.baseFacts = new Map(this.engine.baseFacts);
  }

  get relations(): ReadonlyMap<string, readonly Schema[]> {
    return this.engine.schemas;
  }

  get schemas(): ReadonlyMap<string, readonly Schema[]> {
    return this.engine.schemas;
  }

  private invalidateCache(changedRel?: string): void {
    if (
      changedRel === undefined ||
      changedRel === "$derive" ||
      changedRel === "$rel_key" ||
      this.engine.rules.some((r) => r.egdEq !== undefined)
    ) {
      this.coneCache.clear();
      this.relCache.clear();
      return;
    }
    for (const rel of computeAffectedRels(changedRel, this.revDepsByRel)) {
      this.relCache.delete(rel);
    }
    for (const [k, entry] of [...this.coneCache.entries()]) {
      if (entry.cone.has(changedRel)) {
        this.coneCache.delete(k);
      }
    }
  }

  private addDep(headRel: string, depRel: string): void {
    const addEdge = (m: Map<string, Set<string>>, k: string, v: string) => {
      const s = m.get(k) ?? new Set<string>();
      s.add(v);
      m.set(k, s);
    };
    addEdge(this.depsByRel, headRel, depRel);
    addEdge(this.revDepsByRel, depRel, headRel);
  }

  private computeKeySig(rel: string, args: readonly Val[]): string | undefined {
    const cols = this.keyCols.get(rel);
    if (cols === undefined) {
      return undefined;
    }
    return cols.map((i) => valKey(args[i] ?? { tag: "null" })).join("\0");
  }

  private registerMetaFact(rel: string, args: readonly Val[]): void {
    if (
      rel === "$rel_key" &&
      args[0]?.tag === "str" &&
      args[1]?.tag === "arr"
    ) {
      const targetRel = args[0].value;
      const cols: number[] = [];
      for (const item of args[1].items) {
        if (item.tag === "rat" && item.value.den === 1n) {
          cols.push(Number(item.value.num));
        }
      }
      this.keyCols.set(targetRel, cols);
      const existing = this.baseByRel.get(targetRel);
      if (existing !== undefined) {
        const idx = new Map<string, string>();
        for (const [ak, atom] of existing) {
          const sig = this.computeKeySig(targetRel, atom.args);
          if (sig !== undefined) {
            idx.set(sig, ak);
          }
        }
        this.keyIndex.set(targetRel, idx);
      }
      return;
    }
    if (rel === "$derive" && args[0]?.tag === "str" && args[1] !== undefined) {
      const id = args[0].value;
      const spec = parseDeriveSpecVal(args[1]);
      if (spec !== undefined) {
        this.derives.set(id, spec);
        const headRel = spec.head[0];
        const list = this.deriveByRel.get(headRel) ?? [];
        list.push(spec);
        this.deriveByRel.set(headRel, list);
        for (const dep of deriveSpecDeps(spec)) {
          this.addDep(headRel, dep);
        }
      }
    }
  }

  declareRelation(name: string, cols: readonly Schema[]): void {
    this.engine.declareRelation(name, cols);
    this.invalidateCache();
  }

  assertFact(rel: string, args: readonly Val[]): void {
    const ak = atomKey(rel, args);
    const sig = this.computeKeySig(rel, args);
    if (sig !== undefined) {
      let idx = this.keyIndex.get(rel);
      if (idx === undefined) {
        idx = new Map();
        this.keyIndex.set(rel, idx);
      }
      const prevKey = idx.get(sig);
      if (prevKey !== undefined && prevKey !== ak) {
        const prevAtom = this.baseByRel.get(rel)?.get(prevKey);
        if (prevAtom !== undefined) {
          fastRetractAtom(this.engine, rel, prevAtom.args, prevKey);
          this.baseByRel.get(rel)?.delete(prevKey);
        }
      }
      idx.set(sig, ak);
    }
    const res = fastAssertAtom(this.engine, rel, args, ak);
    if (res.tag !== "ok") {
      throw new Error(
        res.tag === "err" ? res.error : `Failed to assert ${rel}`
      );
    }
    let bucket = this.baseByRel.get(rel);
    if (bucket === undefined) {
      bucket = new Map();
      this.baseByRel.set(rel, bucket);
    }
    bucket.set(ak, { rel, args });
    this.registerMetaFact(rel, args);
    this.revision += 1;
    this.invalidateCache(rel);
  }

  retractFact(rel: string, args: readonly Val[]): void {
    const ak = atomKey(rel, args);
    fastRetractAtom(this.engine, rel, args, ak);
    this.baseByRel.get(rel)?.delete(ak);
    const sig = this.computeKeySig(rel, args);
    if (sig !== undefined) {
      const idx = this.keyIndex.get(rel);
      if (idx?.get(sig) === ak) {
        idx.delete(sig);
      }
    }
    if (rel === "$derive" && args[0]?.tag === "str") {
      this.derives.delete(args[0].value);
      this.rebuildDeriveIndex();
    }
    this.revision += 1;
    this.invalidateCache(rel);
  }

  private rebuildDeriveIndex(): void {
    this.deriveByRel.clear();
    for (const spec of this.derives.values()) {
      const headRel = spec.head[0];
      const list = this.deriveByRel.get(headRel) ?? [];
      list.push(spec);
      this.deriveByRel.set(headRel, list);
    }
  }

  addRuleExpr(expr: JsonExpr, env: Env): void {
    const state = new KernelState({ db: this.engine });
    state.fuel.remaining = 2_000_000;
    const res = runEval(expr, env, state);
    if (res.tag !== "ok") {
      throw new Error(
        res.tag === "err" ? res.error : `Rule evaluation halted (${res.tag})`
      );
    }
    this.ruleExprs.push(expr);
    const deps = ruleExprDeps(expr);
    if (deps !== undefined) {
      const invId = isInvariantRule(expr);
      if (invId === undefined) {
        const list = this.rulesByRel.get(deps.headRel) ?? [];
        list.push(expr);
        this.rulesByRel.set(deps.headRel, list);
        for (const d of deps.bodyRels) {
          this.addDep(deps.headRel, d);
        }
      } else {
        const head = (expr as readonly JsonExpr[])[2] as readonly JsonExpr[];
        const tagExpr = head[1];
        const tag =
          Array.isArray(tagExpr) &&
          tagExpr[0] === "quote" &&
          typeof tagExpr[1] === "string"
            ? tagExpr[1]
            : invId;
        this.invRules.set(invId, { deps: deps.bodyRels, expr, tag });
      }
    }
    this.revision += 1;
    this.invalidateCache();
  }

  getBaseTuples(rel: string): readonly (readonly unknown[])[] {
    const bucket = this.baseByRel.get(rel);
    if (bucket === undefined) {
      return [];
    }
    return [...bucket.values()].map((a) => a.args.map(valToJs));
  }

  hasBaseTuple(rel: string, rawArgs: readonly unknown[]): boolean {
    const vals = rawArgs.map((a) => valFromJson(a ?? null));
    return this.baseByRel.get(rel)?.has(atomKey(rel, vals)) ?? false;
  }

  computeCone(targets: ReadonlySet<string>): Set<string> {
    const cone = new Set<string>();
    const queue = [...targets];
    while (queue.length > 0) {
      const rel = queue.pop() as string;
      if (cone.has(rel)) {
        continue;
      }
      cone.add(rel);
      for (const dep of this.depsByRel.get(rel) ?? []) {
        if (!cone.has(dep)) {
          queue.push(dep);
        }
      }
    }
    return cone;
  }

  materializeCone(
    targets: ReadonlySet<string>,
    env: Env = buildFactoryEnv(),
    withProvenance = false,
    useRelCache = true
  ): { readonly engine: DatalogEngine; readonly snap: WfsSnapshot } {
    const cone = this.computeCone(targets);
    const cacheKey = `${withProvenance ? "P:" : "S:"}${[...targets].sort(keyCmp).join(",")}|${[...cone].sort(keyCmp).join(",")}`;
    const cached = useRelCache ? this.coneCache.get(cacheKey) : undefined;
    if (cached !== undefined) {
      return {
        engine: cached.result.engine.clone(),
        snap: cached.result.snap,
      };
    }
    const baseAtomsByRel = new Map<string, readonly GroundAtom[]>();
    for (const rel of cone) {
      const b = this.baseByRel.get(rel);
      if (b !== undefined && b.size > 0) {
        baseAtomsByRel.set(rel, [...b.values()]);
      }
    }
    if (withProvenance) {
      const res = evaluateConeWithProvenance({
        baseAtomsByRel,
        baseEnv: env,
        coneRels: cone,
        depsByRel: this.depsByRel,
        deriveByRel: this.deriveByRel,
        rulesByRel: this.rulesByRel,
        schemas: this.engine.schemas,
        targetRels: targets,
      });
      if (useRelCache) {
        this.coneCache.set(cacheKey, { cone, result: res });
        return { engine: res.engine.clone(), snap: res.snap };
      }
      return res;
    }
    const { buckets, engine, snap } = evaluateConeStratified({
      baseAtomsByRel,
      baseEnv: env,
      ...(useRelCache ? { cachedRels: this.relCache } : {}),
      coneRels: cone,
      depsByRel: this.depsByRel,
      deriveByRel: this.deriveByRel,
      rulesByRel: this.rulesByRel,
      schemas: this.engine.schemas,
      targetRels: targets,
    });
    const result = { engine, snap };
    if (useRelCache) {
      for (const [rel, bucket] of buckets) {
        if (rel !== "__inv_violation") {
          this.relCache.set(rel, bucket);
        }
      }
      this.coneCache.set(cacheKey, { cone, result });
      return { engine: engine.clone(), snap };
    }
    return result;
  }

  checkInvariants(
    touchedRels?: ReadonlySet<string>,
    env: Env = buildFactoryEnv(),
    useRelCache = true
  ): void {
    if (this.invRules.size === 0) {
      return;
    }
    const activeExprs: JsonExpr[] = [];
    const unionDeps = new Set<string>();
    const unionCone = new Set<string>();
    for (const [, inv] of this.invRules) {
      const cone = this.computeCone(inv.deps);
      if (touchedRels !== undefined) {
        let relevant = false;
        for (const r of touchedRels) {
          if (cone.has(r)) {
            relevant = true;
            break;
          }
        }
        if (!relevant) {
          continue;
        }
      }
      activeExprs.push(inv.expr);
      for (const d of inv.deps) {
        unionDeps.add(d);
      }
      for (const r of cone) {
        unionCone.add(r);
      }
    }
    if (activeExprs.length === 0) {
      return;
    }
    const baseAtomsByRel = new Map<string, readonly GroundAtom[]>();
    for (const rel of unionCone) {
      const b = this.baseByRel.get(rel);
      if (b !== undefined && b.size > 0) {
        baseAtomsByRel.set(rel, [...b.values()]);
      }
    }
    unionCone.add("__inv_violation");
    const rulesWithInv = new Map<string, readonly JsonExpr[]>(this.rulesByRel);
    rulesWithInv.set("__inv_violation", activeExprs);
    const depsWithInv = new Map<string, ReadonlySet<string>>(this.depsByRel);
    depsWithInv.set("__inv_violation", unionDeps);
    const { buckets, snap } = evaluateConeStratified({
      baseAtomsByRel,
      baseEnv: env,
      ...(useRelCache ? { cachedRels: this.relCache } : {}),
      coneRels: unionCone,
      depsByRel: depsWithInv,
      deriveByRel: this.deriveByRel,
      rulesByRel: rulesWithInv,
      schemas: this.engine.schemas,
      targetRels: new Set(["__inv_violation"]),
    });
    if (useRelCache) {
      for (const [rel, bucket] of buckets) {
        if (rel !== "__inv_violation") {
          this.relCache.set(rel, bucket);
        }
      }
    }
    const violations: string[] = [];
    for (const k of snap.loKeys) {
      const atom = snap.atomsByKey.get(k);
      if (atom?.rel === "__inv_violation") {
        const tag = String(valToJs(atom.args[0] as Val));
        const detail = atom.args
          .slice(1)
          .map((a) => JSON.stringify(valToJs(a)))
          .join(", ");
        violations.push(detail ? `${tag}: ${detail}` : tag);
      }
    }
    if (violations.length > 0) {
      throw new Error(`Invariant violated: ${violations.join("; ")}`);
    }
  }

  clone(): FactoryDatabase {
    const copy = new FactoryDatabase(this.engine.clone());
    copy.revision = this.revision;
    for (const [rel, bucket] of this.baseByRel) {
      copy.baseByRel.set(rel, new Map(bucket));
    }
    for (const [rel, idx] of this.keyIndex) {
      copy.keyIndex.set(rel, new Map(idx));
    }
    for (const [rel, cols] of this.keyCols) {
      copy.keyCols.set(rel, cols);
    }
    copy.ruleExprs.push(...this.ruleExprs);
    for (const [rel, rs] of this.rulesByRel) {
      copy.rulesByRel.set(rel, [...rs]);
    }
    for (const [k, inv] of this.invRules) {
      copy.invRules.set(k, inv);
    }
    for (const [k, d] of this.derives) {
      copy.derives.set(k, d);
    }
    copy.rebuildDeriveIndex();
    for (const [k, ds] of this.depsByRel) {
      copy.depsByRel.set(k, new Set(ds));
    }
    for (const [k, rs] of this.revDepsByRel) {
      copy.revDepsByRel.set(k, new Set(rs));
    }
    for (const [k, cached] of this.coneCache) {
      copy.coneCache.set(k, cached);
    }
    for (const [k, cached] of this.relCache) {
      copy.relCache.set(k, cached);
    }
    return copy;
  }

  snapshot(): JsonExpr {
    const stmts: JsonExpr[] = [];
    for (const name of [...this.engine.schemas.keys()].sort(keyCmp)) {
      const cols = this.engine.schemas.get(name) ?? [];
      stmts.push(["rel", name, ["quote", cols.map(schemaToJson)]]);
    }
    for (const rel of [...this.baseByRel.keys()].sort(keyCmp)) {
      const bucket = this.baseByRel.get(rel);
      if (bucket === undefined) {
        continue;
      }
      for (const k of [...bucket.keys()].sort(keyCmp)) {
        const atom = bucket.get(k);
        if (atom !== undefined) {
          stmts.push(["fact", atom.rel, ...atom.args.map(quoteValExpr)]);
        }
      }
    }
    stmts.push(...this.ruleExprs);
    return ["begin", ...stmts];
  }
}
