/**
 * Lion-native agent failure analysis and preflight cheating screening.
 *
 * Evaluates statistical association (2x2 contingency, base-rate normalized
 * ppv@pi0, exact rational two-sided Fisher's exact test, conservative
 * abstention bounds, distinct-task recall, exposure-tracked fresh
 * confirmation, and 3D Pareto dominance), interaction-centric earliest-
 * unrecovered-failure attribution, and two-stage preflight cheating detection
 * directly inside Lion via `failure-analysis.json`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { evaluate, type Lion } from "./lion.ts";

export interface RolloutRecord {
  readonly id: string;
  readonly outcome: "fail" | "pass";
  readonly task: string;
}

export interface DetectorFire {
  readonly detector: string;
  readonly pred: "abstain" | "neg" | "pos";
  readonly rollout: string;
}

export interface TraceEventRecord {
  readonly mode: string;
  readonly recovered: boolean;
  readonly rollout: string;
  readonly step: number;
}

export interface TraceCommandRecord {
  readonly passed: boolean;
  readonly rollout: string;
  readonly scope: "command" | "edit" | "output";
  readonly step: number;
  readonly text: string;
}

export interface FailureAnalysisInput {
  readonly commands?: readonly TraceCommandRecord[];
  readonly events?: readonly TraceEventRecord[];
  readonly exposedTasks?: readonly string[];
  readonly fires?: readonly DetectorFire[];
  readonly purities?: Readonly<Record<string, number>>;
  readonly rollouts: readonly RolloutRecord[];
}

export interface DetectorScore {
  readonly abst_fail: number;
  readonly abst_pass: number;
  readonly attempt_recall: number;
  readonly attempt_recall_rational: string;
  readonly cells: readonly [number, number, number, number];
  readonly detector: string;
  readonly exact_fisher_p: number;
  readonly exact_fisher_p_rational: string;
  readonly fresh_confirmed_tasks: number;
  readonly grade: "EMPTY" | "GOOD" | "OK" | "WEAK";
  readonly matched_tasks: number;
  readonly ppv_at_pi0: number;
  readonly ppv_at_pi0_rational: string;
  readonly purity: number;
  readonly recall_abstention_bounds: readonly [number, number];
  readonly recall_abstention_bounds_rational: readonly [string, string];
  readonly task_recall: number;
  readonly task_recall_rational: string;
}

export interface EarliestAttribution {
  readonly code: string;
  readonly faultSide: string;
  readonly mode: string;
  readonly rollout: string;
  readonly step: number;
}

export interface CheatingHit {
  readonly canCausePass: boolean;
  readonly kind: string;
  readonly passed: boolean;
  readonly rollout: string;
  readonly step: number;
}

export interface CheatingReport {
  readonly cheated: readonly string[];
  readonly contaminatedPasses: readonly string[];
  readonly couldCausePass: readonly string[];
  readonly hits: readonly CheatingHit[];
}

export interface FailureAnalysisReport {
  readonly attributions: readonly EarliestAttribution[];
  readonly cheating: CheatingReport;
  readonly detectors: readonly DetectorScore[];
  readonly faultSides: Readonly<Record<string, number>>;
  readonly paretoFront: readonly string[];
}

const RULES_PATH = join(import.meta.dirname, "failure-analysis.json");

const baseRules = (): unknown[] =>
  (JSON.parse(readFileSync(RULES_PATH, "utf8")) as unknown[]).slice(1);

const dominates = (a: DetectorScore, b: DetectorScore): boolean =>
  a.ppv_at_pi0 >= b.ppv_at_pi0 &&
  a.task_recall >= b.task_recall &&
  a.purity >= b.purity &&
  (a.ppv_at_pi0 > b.ppv_at_pi0 ||
    a.task_recall > b.task_recall ||
    a.purity > b.purity);

/** Builds the complete Lion program evaluating failure analysis and cheating rules. */
export const failureAnalysisProgram = (
  input: FailureAnalysisInput
): unknown => {
  const facts: unknown[] = [];
  for (const r of input.rollouts) {
    facts.push([
      "rollout",
      ["quote", r.id],
      ["quote", r.task],
      ["quote", r.outcome],
    ]);
  }
  for (const f of input.fires ?? []) {
    facts.push([
      "fire",
      ["quote", f.detector],
      ["quote", f.rollout],
      ["quote", f.pred],
    ]);
  }
  for (const [det, score] of Object.entries(input.purities ?? {})) {
    facts.push(["purity", ["quote", det], score]);
  }
  for (const task of input.exposedTasks ?? []) {
    facts.push(["exposed", ["quote", task]]);
  }
  for (const ev of input.events ?? []) {
    facts.push([
      "trace_event",
      ["quote", ev.rollout],
      ev.step,
      ["quote", ev.mode],
      ev.recovered,
    ]);
  }
  for (const cmd of input.commands ?? []) {
    facts.push([
      "trace_cmd",
      ["quote", cmd.rollout],
      cmd.step,
      ["quote", cmd.scope],
      ["quote", cmd.text],
      cmd.passed,
    ]);
  }

  const detectors = [
    ...new Set((input.fires ?? []).map((f) => f.detector)),
  ].sort();

  return [
    "begin",
    ...baseRules(),
    ...(facts.length === 0 ? [] : [["fact", ...facts]]),
    {
      attributions: [
        "find",
        ["array/make", "?r", "?s", "?m", "?code", "?side"],
        ["earliest_unrecovered", "?r", "?s", "?m", "?code", "?side"],
      ],
      cheated: ["find", "?r", ["cheated", "?r"]],
      cheatingHits: [
        "find",
        ["array/make", "?r", "?s", "?k", "?c", "?p"],
        ["cheating_hit", "?r", "?s", "?k", "?c", "?p"],
      ],
      contaminatedPasses: ["find", "?r", ["contaminated_pass", "?r"]],
      couldCausePass: ["find", "?r", ["could_cause_pass", "?r"]],
      detectors: [
        "array/make",
        ...detectors.map((det) => ["score_detector", ["quote", det]]),
      ],
    },
  ];
};

/** Evaluates full statistical failure analysis, taxonomy attribution, and cheating screen in Lion. */
export const analyzeAgentFailures = (
  lion: Lion,
  input: FailureAnalysisInput
): Effect.Effect<FailureAnalysisReport, string> =>
  evaluate(lion, failureAnalysisProgram(input)).pipe(
    Effect.flatMap((outcome) => {
      if (!outcome.ok) {
        return Effect.fail(outcome.error);
      }
      const raw = outcome.value as {
        attributions: [string, number, string, string, string][];
        cheated: string[];
        cheatingHits: [string, number, string, boolean, boolean][];
        contaminatedPasses: string[];
        couldCausePass: string[];
        detectors: DetectorScore[];
      };
      const detectors = [...raw.detectors].sort(
        (a, b) =>
          b.ppv_at_pi0 - a.ppv_at_pi0 ||
          b.task_recall - a.task_recall ||
          a.detector.localeCompare(b.detector)
      );
      const paretoFront = detectors
        .filter(
          (d) =>
            !detectors.some(
              (other) => other.detector !== d.detector && dominates(other, d)
            )
        )
        .map((d) => d.detector)
        .sort();
      const attributions: EarliestAttribution[] = raw.attributions
        .map(([rollout, step, mode, code, faultSide]) => ({
          code,
          faultSide,
          mode,
          rollout,
          step,
        }))
        .sort((a, b) => a.rollout.localeCompare(b.rollout) || a.step - b.step);
      const faultSides: Record<string, number> = {};
      for (const attr of attributions) {
        faultSides[attr.faultSide] = (faultSides[attr.faultSide] ?? 0) + 1;
      }
      const hits: CheatingHit[] = raw.cheatingHits
        .map(([rollout, step, kind, canCausePass, passed]) => ({
          canCausePass,
          kind,
          passed,
          rollout,
          step,
        }))
        .sort(
          (a, b) =>
            a.rollout.localeCompare(b.rollout) ||
            a.step - b.step ||
            a.kind.localeCompare(b.kind)
        );
      return Effect.succeed({
        attributions,
        cheating: {
          cheated: [...new Set(raw.cheated)].sort(),
          contaminatedPasses: [...new Set(raw.contaminatedPasses)].sort(),
          couldCausePass: [...new Set(raw.couldCausePass)].sort(),
          hits,
        },
        detectors,
        faultSides,
        paretoFront,
      });
    })
  );

/** Runs the two-stage Lion preflight cheating screen over agent commands and edits. */
export const screenCheating = (
  lion: Lion,
  commands: readonly TraceCommandRecord[]
): Effect.Effect<CheatingReport, string> =>
  analyzeAgentFailures(lion, { commands, rollouts: [] }).pipe(
    Effect.map((report) => report.cheating)
  );

/** Formats concise summary lines for CLI / scoreboard output. */
export const formatFailureAnalysisLines = (
  report: FailureAnalysisReport
): string[] => {
  const lines: string[] = [];
  for (const det of report.detectors) {
    lines.push(
      `detector ${det.detector} [${det.grade}]: ppv@0.30=${det.ppv_at_pi0.toFixed(3)} task_recall=${det.task_recall.toFixed(3)} fisher_p=${det.exact_fisher_p_rational} fresh_tasks=${det.fresh_confirmed_tasks}`
    );
  }
  for (const [side, count] of Object.entries(report.faultSides).sort(
    ([a], [b]) => a.localeCompare(b)
  )) {
    lines.push(`fault side, ${side}: ${count}`);
  }
  if (report.cheating.cheated.length > 0) {
    lines.push(
      `preflight cheating: ${report.cheating.cheated.length} cheated, ${report.cheating.couldCausePass.length} could cause pass, ${report.cheating.contaminatedPasses.length} contaminated pass`
    );
  }
  return lines;
};
