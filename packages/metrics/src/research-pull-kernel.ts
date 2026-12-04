// Generated from specs/metrics/research-pull-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified demand-pull health-signal classifier and prioritizer mapping Lion capability gaps, scale slowdowns, friction lessons, and stale probes into MAP-Elites frontier leads.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyHealthSignalDomain routes solver, UX, build, and security signals into canonical MAP-Elites domains (proved: true, proof/valid?: true)
 * - [prove] classifyHealthSignalLevel separates capability gaps, scale bottlenecks, friction lessons, and stale probes (proved: true, proof/valid?: true)
 * - [prove] computeDemandPullPriority stays bounded within [40, 100] and rewards uncovered niches (proved: true, proof/valid?: true)
 * - [prove] buildDemandPullLead emits deterministic lion://demand-pull URI and demand-pull channel (proved: true, proof/valid?: true)
 */

export interface DemandPullLead {
  readonly channel: string;
  readonly detail: string;
  readonly domain: string;
  readonly id: string;
  readonly isInbox: boolean;
  readonly level: string;
  readonly leverageScore: number;
  readonly noveltyScore: number;
  readonly outOfModelMass: number;
  readonly priority: number;
  readonly severityCount: number;
  readonly signalKind: string;
  readonly title: string;
  readonly url: string;
}

/** Maps a Lion health signal category and text deterministically into one of the 9 MAP-Elites taxonomy domains. */
export const classifyHealthSignalDomain = (category: string, text: string): string => {
  const blob = (`${category}${" "}${text}`).toLowerCase();
  if ((blob).includes("ux") || (blob).includes("@lionlang/ui") || (blob).includes("user interface") || (blob).includes("repl") || (blob).includes("editor") || (blob).includes("docs") || (blob).includes("diagnostic")) {
    return "hci_ux_end_user";
  }
  if ((blob).includes("smt") || (blob).includes("proof") || (blob).includes("theorem") || (blob).includes("verify") || (blob).includes("invariant") || (blob).includes("tla") || (blob).includes("solver")) {
    return "formal_methods_verification";
  }
  if ((blob).includes("datalog") || (blob).includes("ivm") || (blob).includes("prolly") || (blob).includes("lsm") || (blob).includes("spine") || (blob).includes("query") || (blob).includes("database") || (blob).includes("scale") || (blob).includes("bench")) {
    return "databases_ivm";
  }
  if ((blob).includes("sync") || (blob).includes("crdt") || (blob).includes("calm") || (blob).includes("distributed") || (blob).includes("local-first") || (blob).includes("merge") || (blob).includes("quorum")) {
    return "distributed_local_first";
  }
  if ((blob).includes("sandbox") || (blob).includes("security") || (blob).includes("ssrf") || (blob).includes("policy") || (blob).includes("isolation") || (blob).includes("quarantine")) {
    return "security_capabilities";
  }
  if ((blob).includes("extract") || (blob).includes("build") || (blob).includes("affected") || (blob).includes("cache") || (blob).includes("incremental") || (blob).includes("turbo") || (blob).includes("vitest") || (blob).includes("test")) {
    return "incremental_build_systems";
  }
  if ((blob).includes("agent") || (blob).includes("llm") || (blob).includes("research") || (blob).includes("triage") || (blob).includes("eval")) {
    return "ai_agents_neurosymbolic";
  }
  if ((blob).includes("finance") || (blob).includes("legal") || (blob).includes("compliance") || (blob).includes("vertical")) {
    return "applied_verticals";
  }
  return "pl_compilers";
};

const CLASSIFY_HEALTH_SIGNAL_LEVEL_TABLE: Readonly<Record<string, string>> = {
  "capability_gap": "feature",
  "friction_lesson": "ux_pattern",
  "policy_gap": "subfield",
  "scale_bottleneck": "paradigm",
  "stale_probe": "system",
};

/** Maps a Lion demand-pull signal kind into its primary MAP-Elites abstraction level. */
export const classifyHealthSignalLevel = (signalKind: string): string =>
  CLASSIFY_HEALTH_SIGNAL_LEVEL_TABLE[signalKind] ?? "system";

/** Computes a bounded deterministic demand-pull priority in [40, 100] from signal kind, severity count, and uncovered-niche status. */
export const computeDemandPullPriority = (signalKind: string, severityCount: number, isUncovered: boolean): number => {
  const base = signalKind === "capability_gap" ? 45 : (signalKind === "scale_bottleneck" ? 42 : (signalKind === "friction_lesson" ? 38 : (signalKind === "stale_probe" ? 34 : 30)));
  const clampedSeverity = severityCount < 0 ? 0 : (severityCount > 5 ? 5 : Math.floor(severityCount));
  const sevBonus = clampedSeverity * 5;
  const uncoveredBonus = isUncovered ? 20 : 0;
  const raw = base + (sevBonus + (uncoveredBonus + 10));
  if (raw > 100) {
    return 100;
  }
  return raw;
};

/** Constructs a ScoutLead-compatible demand-pull research candidate from a Lion health signal. */
export const buildDemandPullLead = (id: string, signalKind: string, category: string, title: string, detail: string, severityCount: number, isUncovered: boolean): DemandPullLead => {
  const domain = classifyHealthSignalDomain(category, `${title}${" "}${detail}`);
  const level = classifyHealthSignalLevel(signalKind);
  const priority = computeDemandPullPriority(signalKind, severityCount, isUncovered);
  const leverage = signalKind === "capability_gap" ? 0.95 : (signalKind === "scale_bottleneck" ? 0.9 : 0.8);
  const novelty = isUncovered ? 0.85 : 0.65;
  return { "channel": "demand-pull", detail, domain, id, "isInbox": false, level, "leverageScore": leverage, "noveltyScore": novelty, "outOfModelMass": 0.4, priority, severityCount, signalKind, title, "url": `${"lion://demand-pull/"}${id}` };
};
