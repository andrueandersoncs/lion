// Generated from specs/metrics/research-yield.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Empirical per-level isolated channel and niche yield calibrator reading Lion's research frontier archive, run reports, live capability probes, and optional triage ledger.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type LevelYieldSummary, summarizeLevelPool, type YieldObservation } from "./research-yield-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface ResearchYieldReport {
  readonly byLevel: readonly LevelYieldSummary[];
  readonly levelYieldMap: Readonly<Record<string, number>>;
  readonly observations: readonly YieldObservation[];
  readonly totalRunsTracked: number;
}

export const ABSTRACTION_LEVELS: readonly string[] = ["field", "subfield", "paradigm", "system", "feature", "ux_pattern"];

/** Computes isolated per-abstraction-level yield summaries from research/frontier/taxonomy.json, research/runs/*\/report.md, and research/probes/capabilities/*.json. */
export const collectResearchYieldReport = (repoRoot: string = REPOSITORY): ResearchYieldReport => {
  const taxPath = join(repoRoot, "research/frontier/taxonomy.json");
  const runsDir = join(repoRoot, "research/runs");
  const capDir = join(repoRoot, "research/probes/capabilities");
  const capRunSet = new Set<string>();
  if (existsSync(capDir)) {
    {
      for (const cf of readdirSync(capDir)) {
        {
          if (cf.endsWith(".json")) {
            capRunSet.add(cf.slice(0, -5));
          }
        }
      }
    }
  }
  const observations = [] as YieldObservation[];
  const trackedRuns = new Set<string>();
  if (existsSync(taxPath)) {
    {
      const tax = JSON.parse(readFileSync(taxPath, "utf8")) as unknown[];
      for (const form of tax) {
        {
          if (!(Array.isArray(form)) || (form[0] !== "fact")) {
            continue;
          }
          for (const atom of form.slice(1)) {
            {
              if (!(Array.isArray(atom)) || (atom[0] !== "explored_run")) {
                continue;
              }
              const runId = String(atom[1]);
              const domain = String(atom[2]);
              const level = String(atom[3]);
              trackedRuns.add(runId);
              const reportPath = join(runsDir, runId, "report.md");
              let adopted = 0;
              let shipped = 0;
              if (existsSync(reportPath)) {
                {
                  const txt = readFileSync(reportPath, "utf8");
                  if (txt.includes("worth adopting") || txt.includes("Stage 1")) {
                    adopted = 1;
                  }
                  if (txt.includes("Lion does this already") || capRunSet.has(runId)) {
                    shipped = 1;
                  }
                }
              }
              observations.push({ adopted, "channel": "historical-run", domain, "evaluated": 1, level, shipped });
            }
          }
        }
      }
    }
  }
  const byLevel = [] as LevelYieldSummary[];
  const levelMap = new Map<string, number>();
  for (const lvl of ABSTRACTION_LEVELS) {
    {
      const summary = summarizeLevelPool(lvl, observations);
      byLevel.push(summary);
      levelMap.set(lvl, summary.laplaceYieldBps);
    }
  }
  return { byLevel, "levelYieldMap": Object.fromEntries(levelMap), observations, "totalRunsTracked": trackedRuns.size };
};
