/**
 * Pre-edit standing constraint discovery for `bun run history plan <topic>`.
 *
 * Keeps standing-rule indexing and `[CONSTRAINT]` formatting in a focused leaf
 * module (zero dependency on `plan.ts`) so `packages/history/src/plan.ts` stays
 * well under its tooling file-size ceiling.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isPlanReportComplete, planStatusLabel } from "./plan-kernel.ts";
import type { Probe } from "./probes.ts";
import type { Notes } from "./record.ts";

export interface StandingConstraint {
  readonly file: string;
  readonly probeKey: string;
  readonly rule?: string | undefined;
  readonly statement?: string | undefined;
  readonly targetPaths: readonly string[];
}

export interface StandingRuleMeta {
  readonly rule: string;
  readonly statement?: string | undefined;
}

export interface PlanReportLike {
  readonly atRiskErrors?: readonly string[] | undefined;
  readonly complete: boolean;
  readonly pending: readonly {
    readonly actual: string;
    readonly expected: boolean | string;
    readonly hint?: string | undefined;
    readonly kind: "behavior" | "feature";
    readonly subject: string;
  }[];
  readonly quoteErrors: readonly string[];
  readonly satisfied: readonly {
    readonly expected: boolean | string;
    readonly kind: "behavior" | "feature";
    readonly subject: string;
  }[];
  readonly schemaErrors: readonly string[];
  readonly standingConstraints?: readonly StandingConstraint[] | undefined;
  readonly unprobed: readonly {
    readonly kind: "behavior" | "feature";
    readonly subject: string;
  }[];
}

/** Collects sorted unique direct paths targeted by probes matching `wantedKeys`. */
export const collectTargetPathsFromProbes = (
  wantedKeys: ReadonlySet<string>,
  probes: readonly Probe[],
  keyOf: (probe: Probe) => string,
  pathsOf: (program: unknown) => readonly string[]
): readonly string[] => {
  const paths = new Set<string>();
  for (const probe of probes) {
    if (!wantedKeys.has(keyOf(probe))) {
      continue;
    }
    for (const p of pathsOf(probe.program)) {
      if (p !== ".") {
        paths.add(p);
      }
    }
  }
  return [...paths].sort();
};

export interface PlanReportPrefixes {
  readonly atRisk?: string;
  readonly constraint?: string;
  readonly schema?: string;
}

/** Formats a plan evaluation report for CLI output. */
export const formatPlanReportText = (
  topic: string,
  report: PlanReportLike,
  prefixes: PlanReportPrefixes = {}
): string => {
  const schemaPrefix = prefixes.schema ?? "[SCHEMA]";
  const atRiskPrefix = prefixes.atRisk ?? "[AT-RISK]";
  const constraintPrefix = prefixes.constraint ?? "[CONSTRAINT]";
  const lines: string[] = [];
  for (const item of report.satisfied) {
    lines.push(
      `[PASS] ${item.kind} ${item.subject} = ${String(item.expected)}`
    );
  }
  for (const item of report.pending) {
    lines.push(
      `[TODO] ${item.kind} ${item.subject}: expected ${String(item.expected)}, got ${item.actual}`
    );
    if (item.hint !== undefined) {
      lines.push(`  hint: ${item.hint}`);
    }
  }
  for (const item of report.unprobed) {
    lines.push(
      `[UNPROBED] ${item.kind} ${item.subject}: add a probe to history/research/probes/<area>.json`
    );
  }
  for (const quote of report.quoteErrors) {
    lines.push(
      `[QUOTE] claim quote not found in note prose: ${String(quote ?? "<missing quote>").slice(0, 80)}`
    );
  }
  for (const err of report.schemaErrors) {
    lines.push(`${schemaPrefix} ${err}`);
  }
  const atRiskErrors = report.atRiskErrors ?? [];
  for (const err of atRiskErrors) {
    lines.push(`${atRiskPrefix} ${err}`);
  }
  lines.push(
    ...formatStandingConstraintLines(
      report.standingConstraints,
      report.complete,
      constraintPrefix
    )
  );
  const total =
    report.satisfied.length + report.pending.length + report.unprobed.length;
  const status = planStatusLabel(report.complete);
  const atRiskSummary =
    atRiskErrors.length > 0
      ? `, ${atRiskErrors.length} at-risk regressions`
      : "";
  lines.push(
    `Plan ${topic}: ${status} (${report.satisfied.length}/${total} satisfied, ${report.pending.length} pending, ${report.unprobed.length} unprobed, ${report.quoteErrors.length} quote errors, ${report.schemaErrors.length} schema errors${atRiskSummary})`
  );
  return lines.join("\n");
};

const predictionProbeKey = (pred: unknown): string | undefined => {
  if (typeof pred !== "object" || pred === null) {
    return undefined;
  }
  const p = pred as Record<string, unknown>;
  if (typeof p.behavior === "string") {
    return `behavior:${p.behavior}`;
  }
  if (typeof p.feature === "string") {
    return `feature:${p.feature}`;
  }
  return undefined;
};

const indexStandingRulesFromNote = (
  notes: Notes,
  byKey: Map<string, StandingRuleMeta>
): void => {
  for (const claim of notes.claims ?? []) {
    if (typeof claim.says !== "object" || claim.says === null) {
      continue;
    }
    const record = claim.says as Record<string, unknown>;
    if (
      typeof record.rule !== "string" ||
      record.holds !== true ||
      !Array.isArray(record.predicts)
    ) {
      continue;
    }
    const statement =
      typeof record.statement === "string" ? record.statement : undefined;
    for (const pred of record.predicts) {
      const key = predictionProbeKey(pred);
      if (key !== undefined) {
        byKey.set(key, {
          rule: record.rule,
          ...(statement === undefined ? {} : { statement }),
        });
      }
    }
  }
};

/**
 * Maps each `probeKey` (`behavior:<case>` / `feature:<name>`) to its standing
 * rule name and statement from `history/notes/*.json`, enabling pre-edit
 * constraint discovery in `bun run history plan <topic>`.
 */
export const collectStandingConstraintsByProbeKey = (
  repository: string
): ReadonlyMap<string, StandingRuleMeta> => {
  const notesDir = join(repository, "history", "notes");
  const byKey = new Map<string, StandingRuleMeta>();
  if (!existsSync(notesDir)) {
    return byKey;
  }
  for (const name of readdirSync(notesDir)
    .filter((f) => f.endsWith(".json"))
    .sort()) {
    const notes = JSON.parse(
      readFileSync(join(notesDir, name), "utf8")
    ) as Notes;
    indexStandingRulesFromNote(notes, byKey);
  }
  return byKey;
};

/** Formats `[CONSTRAINT]` summary or detail lines for a plan evaluation report. */
export const formatStandingConstraintLines = (
  constraints: readonly StandingConstraint[] | undefined,
  complete: boolean,
  prefix = "[CONSTRAINT]"
): readonly string[] => {
  const list = constraints ?? [];
  if (list.length === 0) {
    return [];
  }
  if (complete) {
    return [
      `${prefix} ${list.length} standing rule(s) protect this plan's target files (0 regressions).`,
    ];
  }
  return list.map((item) => {
    const label =
      item.rule === undefined
        ? item.probeKey
        : `${item.rule} (${item.probeKey})`;
    const detail =
      item.statement === undefined ? "" : `: ${item.statement.slice(0, 140)}`;
    return `${prefix} ${label}${detail} [${item.targetPaths.join(", ")}]`;
  });
};

/** Builds `StandingConstraint` entries for direct probes targeting a plan's files. */
export const buildStandingConstraints = (options: {
  readonly directProbes: readonly {
    readonly file: string;
    readonly probe: Probe;
  }[];
  readonly keyOf: (probe: Probe) => string;
  readonly pathsOf: (program: unknown) => readonly string[];
  readonly repository: string;
  readonly targets: readonly string[];
}): readonly StandingConstraint[] => {
  if (options.directProbes.length === 0) {
    return [];
  }
  const targetSet = new Set(options.targets);
  const rulesByKey = collectStandingConstraintsByProbeKey(options.repository);
  return options.directProbes.map(({ file, probe }) => {
    const key = options.keyOf(probe);
    const meta = rulesByKey.get(key);
    return {
      file,
      probeKey: key,
      ...(meta === undefined ? {} : { rule: meta.rule }),
      ...(meta?.statement === undefined ? {} : { statement: meta.statement }),
      targetPaths: options
        .pathsOf(probe.program)
        .filter((p) => targetSet.has(p)),
    };
  });
};

/** Combines a raw plan evaluation report with friction, at-risk, and standing constraints. */
export const finalizePlanReport = <
  T extends {
    readonly complete: boolean;
    readonly pending: readonly unknown[];
    readonly quoteErrors: readonly string[];
    readonly satisfied: readonly unknown[];
    readonly schemaErrors: readonly string[];
    readonly unprobed: readonly unknown[];
  },
>(
  rawReport: T,
  frictionErrors: readonly string[],
  atRiskErrors: readonly string[],
  standingConstraints: readonly StandingConstraint[]
): T & {
  readonly atRiskErrors?: readonly string[] | undefined;
  readonly standingConstraints?: readonly StandingConstraint[] | undefined;
} => {
  if (
    frictionErrors.length === 0 &&
    atRiskErrors.length === 0 &&
    standingConstraints.length === 0
  ) {
    return rawReport;
  }
  const schemaErrors = [...rawReport.schemaErrors, ...frictionErrors];
  return {
    ...rawReport,
    ...(atRiskErrors.length > 0 ? { atRiskErrors } : {}),
    ...(standingConstraints.length > 0 ? { standingConstraints } : {}),
    complete:
      rawReport.complete &&
      isPlanReportComplete(
        rawReport.satisfied.length,
        rawReport.pending.length,
        rawReport.unprobed.length,
        rawReport.quoteErrors.length,
        schemaErrors.length,
        atRiskErrors.length
      ),
    schemaErrors,
  };
};
