/**
 * Modular Lion policy collector enforcing the shrink-only Capability Manifest floor, zero dead Mission Control UI toggles/ghost columns, single-home UI anti-duplication ratchets, Conductor consolidation wiring, formal/TLA+ proofs.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { readOpsAppSourceBundle } from "../ops-app-loader.ts";
import type { PolicyExtensionSpec } from "./types.ts";

export const MIN_CAPABILITY_MANIFEST_FLOOR: number = 29;

export const FORBIDDEN_OPS_DEAD_UI_MARKERS: readonly {
  readonly label: string;
  readonly needle: string;
}[] = [
  { label: "dead-worker-watch-toggle", needle: "workerWatch" },
  { label: "dead-worker-once-toggle", needle: "workerOnce" },
  { label: "ghost-auto-dispatched-col", needle: "Auto-dispatched" },
  {
    label: "ghost-audit-required-col",
    needle: "Audit required · Auto-cleaned",
  },
  { label: "legacy-usd-budget-alert", needle: "ops/budget_alert" },
  { label: "duplicate-overview-runs-table", needle: "ops-ov-runs-table" },
];

export const REQUIRED_CONSOLIDATION_MARKERS: readonly {
  readonly file: string;
  readonly label: string;
  readonly needle: string;
}[] = [
  {
    file: "policy/capabilities-manifest.json",
    label: "capability-manifest",
    needle: "minCapabilityFloor",
  },
  {
    file: "packages/metrics/src/consolidator-kernel.ts",
    label: "verified-kernel",
    needle: "classifyConsolidationOutcome",
  },
  {
    file: "packages/metrics/src/consolidator.ts",
    label: "live-scanner-and-drainer",
    needle: "drainConsolidationOpportunitiesOnSession",
  },
  {
    file: "packages/metrics/src/command-surface.ts",
    label: "command-surface-parsimony",
    needle: "auditCommandSurface",
  },
  {
    file: "policy/command-surface-manifest.json",
    label: "command-surface-manifest",
    needle: "maxRootPackageScripts",
  },
  {
    file: "packages/metrics/src/ops-zero-click-autonomy.ts",
    label: "conductor-auto-drain",
    needle: "drainConsolidationOpportunitiesOnSession",
  },
  {
    file: "packages/metrics/src/work-provenance.ts",
    label: "power-density-goal",
    needle: "power-density-100",
  },
  {
    file: "packages/metrics/ops/tabs/proofs.lion.json",
    label: "ops-consolidation-ui",
    needle: "ops-consolidation-card",
  },
  {
    file: "packages/metrics/ops/proofs/continuous-consolidation.formal.lion.json",
    label: "formal-dte-proof",
    needle: "consolidator:define_then_enumerate_frontier",
  },
  {
    file: "packages/metrics/ops/proofs/continuous-consolidation.tla.lion.json",
    label: "tla-refinement-proof",
    needle: "tla:consolidation_refines",
  },
];

/** Verifies capability manifest shrink-only floor, zero dead/duplicated Mission Control UI surfaces, and full Conductor + formal/TLA+ consolidation wiring. */
export const collectContinuousConsolidationAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  const manifestPath = join(root, "policy/capabilities-manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as {
        readonly capabilities?: readonly unknown[];
        readonly minCapabilityFloor?: number;
      };
      const capCount = Array.isArray(parsed.capabilities)
        ? parsed.capabilities.length
        : 0;
      const floor = parsed.minCapabilityFloor ?? 0;
      if (capCount < MIN_CAPABILITY_MANIFEST_FLOOR) {
        atoms.push([
          "continuous_consolidation_problem",
          ["quote", "policy/capabilities-manifest.json"],
          ["quote", "capability-floor-regression"],
          [
            "quote",
            `capabilities count ${capCount} dropped below shrink-only floor ${MIN_CAPABILITY_MANIFEST_FLOOR}`,
          ],
        ]);
      }
      if (floor < MIN_CAPABILITY_MANIFEST_FLOOR) {
        atoms.push([
          "continuous_consolidation_problem",
          ["quote", "policy/capabilities-manifest.json"],
          ["quote", "manifest-floor-weakened"],
          [
            "quote",
            `minCapabilityFloor ${floor} dropped below ${MIN_CAPABILITY_MANIFEST_FLOOR}`,
          ],
        ]);
      }
    } catch (parseErr) {
      atoms.push([
        "continuous_consolidation_problem",
        ["quote", "policy/capabilities-manifest.json"],
        ["quote", "manifest-parse-error"],
        ["quote", String(parseErr)],
      ]);
    }
  }
  const appPath = join(root, "packages/metrics/ops/app.lion.json");
  if (existsSync(appPath)) {
    const appSrc = readOpsAppSourceBundle(root).combinedText;
    for (const bad of FORBIDDEN_OPS_DEAD_UI_MARKERS) {
      if (appSrc.includes(bad.needle)) {
        atoms.push([
          "continuous_consolidation_problem",
          ["quote", "packages/metrics/ops/app.lion.json"],
          ["quote", bad.label],
          [
            "quote",
            `forbidden dead or duplicated UI marker "${bad.needle}" found in app.lion.json`,
          ],
        ]);
      }
    }
    const actCount = appSrc.split("build_agent_activity_section").length - 1;
    if (actCount > 2) {
      atoms.push([
        "continuous_consolidation_problem",
        ["quote", "packages/metrics/ops/app.lion.json"],
        ["quote", "duplicate-agent-activity-section"],
        [
          "quote",
          `build_agent_activity_section referenced ${actCount} times (must have single canonical home <= 2 occurrences: 1 def + 1 call)`,
        ],
      ]);
    }
    const intentLabelCount = appSrc.split('"Intent Alignment"').length - 1;
    if (intentLabelCount > 1) {
      atoms.push([
        "continuous_consolidation_problem",
        ["quote", "packages/metrics/ops/app.lion.json"],
        ["quote", "duplicate-intent-alignment-kpi"],
        [
          "quote",
          `Intent Alignment KPI label duplicated ${intentLabelCount} times in app.lion.json`,
        ],
      ]);
    }
  }
  for (const chk of REQUIRED_CONSOLIDATION_MARKERS) {
    const full = join(root, chk.file);
    if (!existsSync(full)) {
      atoms.push([
        "continuous_consolidation_problem",
        ["quote", chk.file],
        ["quote", chk.label],
        ["quote", "required file is missing"],
      ]);
      continue;
    }
    const src = readFileSync(full, "utf8");
    if (!src.includes(chk.needle)) {
      atoms.push([
        "continuous_consolidation_problem",
        ["quote", chk.file],
        ["quote", chk.label],
        ["quote", `missing required marker "${chk.needle}"`],
      ]);
    }
  }
  return atoms;
};

export const CONTINUOUS_CONSOLIDATION_EXTENSION: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectContinuousConsolidationAtoms(repoRoot),
  name: "continuous-consolidation",
};
