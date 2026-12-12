import { isLatticeMerge } from "@/logic/aggregates";
import {
  classifyEffectTier,
  classifyNonMonotonicForm,
  type EffectTier,
  isCopyNatural,
  isDatabaseCoordinationFree,
  joinEffectTiers,
} from "@/logic/calm-kernel";
import { type CompiledRule, headsOf } from "@/logic/compile";
import { type LogicDatabase, writtenRules } from "@/logic/database";
import { originalName } from "@/logic/magic-kernel";
import { isOpaque, mentioned } from "@/logic/strata";
import {
  Atom,
  addMapSet,
  calmCoordinationMsg,
  DeferredCall,
  isPlainObject,
  LogicForm,
  type RelationInfo,
} from "@/logic/terms";

export { calmCoordMsg };

export interface CoordinationPoint {
  readonly kind: CoordinationKind;
  readonly reason: string;
  readonly target: string;
}

export interface CalmAnalysis {
  /** Relations whose facts and derivations converge without coordination. */
  readonly confluentRelations: readonly string[];
  /** Relations whose semantics depend on order or global state. */
  readonly coordinatedRelations: readonly string[];
  /** True when every relation is confluent and the database has no invariants. */
  readonly coordinationFree: boolean;
  /** Three-tier categorical effect stratification per relation (`cartesian` < `markov` < `linear`). */
  readonly effectTiers: Readonly<Record<string, EffectTier>>;
  /** Exact non-monotonic points of order found in the database. */
  readonly points: readonly CoordinationPoint[];
}

export type CoordinationKind =
  | "assuming"
  | "dependency"
  | "invariant"
  | "negation"
  | "non-lattice-aggregate"
  | "opaque-host"
  | "unmerged-keyed-upsert";

const calmRuleReason = (headName: string, reason: string): string =>
  calmCoordinationMsg(headName, reason);

const calmCoordMsg = (subject: string, detail: string): string =>
  calmCoordinationMsg(subject, detail);

/** Canonical deduplication key for a CALM coordination point. */
const coordinationPointKey = (
  target: string,
  kind: CoordinationKind,
  reason: string
): string => `${target}${":"}${kind}${":"}${reason}`;

/** Returns column labels for keyed relation merges that are custom functions not certified ACI. */
const uncertifiedCustomMerges = (relation: RelationInfo): readonly string[] => {
  if (relation.merge === undefined) {
    return [];
  }
  const bad: string[] = [];
  for (const [position, kind] of relation.merge) {
    if (typeof kind !== "string" && !kind.aci) {
      bad.push(relation.columns[position] ?? `#${position}`);
    }
  }
  return bad;
};

/** Whether a relation has either no key or lattice merges on every non-key column. */
const isLatticeKeyed = (relation: RelationInfo): boolean => {
  if (relation.key === undefined) {
    return true;
  }
  const keySet = new Set(relation.key);
  const merged = new Map(relation.merge ?? []);
  for (let i = 0; i < relation.columns.length; i += 1) {
    if (keySet.has(i)) {
      continue;
    }
    const kind = merged.get(i);
    if (kind === undefined || !isLatticeMerge(kind)) {
      return false;
    }
  }
  return true;
};

/** Appends a deduplicated CALM coordination point. */
const addPoint = (
  points: CoordinationPoint[],
  seen: Set<string>,
  target: string,
  kind: CoordinationKind,
  reason: string
): void => {
  const key = coordinationPointKey(target, kind, reason);
  if (!seen.has(key)) {
    seen.add(key);
    points.push({ kind, reason, target });
  }
};

/** Monotonically raises a relation's recorded effect tier in `tiers` via `joinEffectTiers`. */
const bumpEffectTier = (
  tiers: Map<string, EffectTier>,
  headName: string,
  tier: EffectTier
): void => {
  const prev = tiers.get(headName) ?? "cartesian";
  const next = joinEffectTiers(prev, tier);
  if (next !== prev) {
    tiers.set(headName, next);
  }
};

/** Recursively scans a compiled rule literal for negation, counterfactual assuming, opaque host calls, and three-tier effect stratification. */
const scanLiteralForNonMonotonicity = (
  term: unknown,
  headName: string,
  points: CoordinationPoint[],
  seen: Set<string>,
  tiers: Map<string, EffectTier>
): void => {
  if (term instanceof LogicForm) {
    bumpEffectTier(tiers, headName, classifyEffectTier(term.form));
    const nonMono = classifyNonMonotonicForm(term.form);
    if (nonMono !== undefined) {
      addPoint(
        points,
        seen,
        headName,
        nonMono,
        calmRuleReason(
          headName,
          nonMono === "negation"
            ? "uses negation"
            : "uses counterfactual assuming"
        )
      );
      return;
    }
  } else if (term instanceof DeferredCall && isOpaque(term)) {
    const calleeName =
      typeof term.callee === "string" ? term.callee : "opaque-host";
    const callTier = classifyEffectTier(calleeName);
    bumpEffectTier(
      tiers,
      headName,
      isCopyNatural(callTier) ? "markov" : callTier
    );
    addPoint(
      points,
      seen,
      headName,
      "opaque-host",
      calmRuleReason(headName, "calls opaque host")
    );
  }
  let children: readonly unknown[] = [];
  if (term instanceof LogicForm) {
    children = term.parts;
  } else if (term instanceof DeferredCall || term instanceof Atom) {
    children = term.args;
  }
  for (const child of children) {
    scanLiteralForNonMonotonicity(child, headName, points, seen, tiers);
  }
};

/** Checks aggregate positions in a rule head for non-lattice aggregators. */
const checkHeadAggregates = (
  head: Atom,
  headName: string,
  aggregates: readonly number[],
  points: CoordinationPoint[],
  seen: Set<string>
): void => {
  for (const pos of aggregates) {
    const arg = head.args[pos];
    if (!(arg instanceof DeferredCall && arg.aggregate !== undefined)) {
      continue;
    }
    if (!isLatticeMerge(arg.aggregate)) {
      const label =
        typeof arg.aggregate === "string"
          ? `"${arg.aggregate}"`
          : "uncertified merge";
      addPoint(
        points,
        seen,
        headName,
        "non-lattice-aggregate",
        calmRuleReason(headName, `uses non-lattice ${label}`)
      );
    }
  }
};

/** Analyzes one compiled Datalog rule for direct non-monotonicity and records head-to-body dependencies. */
const analyzeRule = (
  rule: CompiledRule,
  deps: Map<string, Set<string>>,
  coordinated: Set<string>,
  points: CoordinationPoint[],
  seen: Set<string>,
  tiers: Map<string, EffectTier>
): void => {
  const beforeLen = points.length;
  for (const head of headsOf(rule)) {
    const headName = originalName(head.relation.name);
    checkHeadAggregates(head, headName, rule.aggregates, points, seen);
    for (const literal of rule.body) {
      scanLiteralForNonMonotonicity(literal, headName, points, seen, tiers);
    }
    if (points.length > beforeLen) {
      coordinated.add(headName);
    }
    for (const literal of rule.body) {
      for (const rel of mentioned(literal)) {
        const depName = originalName(rel.name);
        if (depName !== headName) {
          addMapSet(deps, headName, depName);
        }
      }
    }
  }
};

/** Computes the fixed-point closure of coordinated relations and three-tier effect levels along rule dependencies. */
const propagateDependencies = (
  deps: ReadonlyMap<string, ReadonlySet<string>>,
  coordinated: Set<string>,
  points: CoordinationPoint[],
  tiers: Map<string, EffectTier>
): void => {
  let changed = true;
  while (changed) {
    changed = false;
    for (const [headName, bodyDeps] of deps) {
      for (const d of bodyDeps) {
        const prev = tiers.get(headName) ?? "cartesian";
        const depTier = tiers.get(d) ?? "cartesian";
        const joined = joinEffectTiers(prev, depTier);
        if (joined !== prev) {
          tiers.set(headName, joined);
          changed = true;
        }
      }
      if (coordinated.has(headName)) {
        continue;
      }
      const dep = [...bodyDeps].find((d) => coordinated.has(d));
      if (dep !== undefined) {
        coordinated.add(headName);
        points.push({
          kind: "dependency",
          reason: calmCoordMsg(headName, `depends on ${dep}`),
          target: headName,
        });
        changed = true;
      }
    }
  }
};

/** Statically partitions a `LogicDatabase` into CALM-confluent (coordination-free) relations and non-monotonic points of order that require coordination. */
export const analyzeCalm = (database: LogicDatabase): CalmAnalysis => {
  const points: CoordinationPoint[] = [];
  const seen = new Set<string>();
  const coordinated = new Set<string>();
  for (const relation of database.relations.values()) {
    if (!isLatticeKeyed(relation)) {
      coordinated.add(relation.name);
      const uncertified = uncertifiedCustomMerges(relation);
      points.push(
        uncertified.length > 0
          ? {
              kind: "non-lattice-aggregate",
              reason: calmCoordMsg(
                relation.name,
                `uncertified merge ${(uncertified.map((c) => `"${c}"`)).join(", ")}`
              ),
              target: relation.name,
            }
          : {
              kind: "unmerged-keyed-upsert",
              reason: calmCoordMsg(relation.name, "non-lattice upsert"),
              target: relation.name,
            }
      );
    }
  }
  const deps = new Map<string, Set<string>>();
  const tiers = new Map<string, EffectTier>();
  for (const rule of writtenRules(database.rules)) {
    if (!rule.given) {
      analyzeRule(rule, deps, coordinated, points, seen, tiers);
    }
  }
  propagateDependencies(deps, coordinated, points, tiers);
  for (let i = 0; i < database.invariants.length; i += 1) {
    points.push({
      kind: "invariant",
      reason: calmCoordMsg(`invariant#${i + 1}`, "global assertion"),
      target: `invariant#${i + 1}`,
    });
  }
  const allRelations = [...[...database.relations.keys()]].sort();
  const confluentRelations = allRelations.filter(
    (name) => !coordinated.has(name)
  );
  const coordinatedRelations = allRelations.filter((name) =>
    coordinated.has(name)
  );
  const effectTiers: Record<string, EffectTier> = Object.fromEntries(
    allRelations.map((name) => [name, tiers.get(name) ?? "cartesian"])
  );
  return {
    confluentRelations,
    coordinatedRelations,
    coordinationFree: isDatabaseCoordinationFree(
      coordinatedRelations.length,
      database.invariants.length
    ),
    effectTiers,
    points,
  };
};

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isValidEffectTier = (value: unknown): value is EffectTier =>
  value === "cartesian" || value === "markov" || value === "linear";

const hasValidCalmCollections = (cert: Record<string, unknown>): boolean =>
  isStringList(cert.target) &&
  isStringList(cert.confluentRelations) &&
  isStringList(cert.coordinatedRelations) &&
  Array.isArray(cert.points) &&
  cert.points.length === 0;

const hasValidCalmGuarantee = (cert: Record<string, unknown>): boolean =>
  (cert.zsetGuarantee === "append-only" ||
    cert.zsetGuarantee === "lattice-monotone") &&
  cert.retractionFree === (cert.zsetGuarantee === "append-only");

const hasValidCalmTiers = (
  tiers: unknown,
  target: readonly string[]
): boolean =>
  isPlainObject(tiers) &&
  target.every((name) => isValidEffectTier(tiers[name]));

const hasValidCalmHeader = (cert: Record<string, unknown>): boolean =>
  cert.kind === "calm" &&
  cert.proved === true &&
  (cert.scope === "database" || cert.scope === "relations") &&
  hasValidCalmCollections(cert) &&
  hasValidCalmGuarantee(cert) &&
  typeof cert.invariantCount === "number" &&
  Number.isInteger(cert.invariantCount) &&
  cert.invariantCount >= 0;

const hasValidCalmTargets = (cert: Record<string, unknown>): boolean => {
  const target = cert.target as readonly string[];
  if (cert.scope === "relations" && target.length === 0) {
    return false;
  }
  const confluent = new Set(cert.confluentRelations as readonly string[]);
  const coordinated = new Set(cert.coordinatedRelations as readonly string[]);
  if (
    target.some((name) => !confluent.has(name) || coordinated.has(name)) ||
    !hasValidCalmTiers(cert.effectTiers, target)
  ) {
    return false;
  }
  return (
    cert.scope !== "database" ||
    (cert.coordinationFree === true &&
      isDatabaseCoordinationFree(
        coordinated.size,
        cert.invariantCount as number
      ))
  );
};

/** Trusted checker for CALM proof certificates produced by `proveCalm` / `proof/prove`. */
export const verifyCalmCertificate = (cert: Record<string, unknown>): boolean =>
  hasValidCalmHeader(cert) && hasValidCalmTargets(cert);
