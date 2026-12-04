// Generated from specs/metrics/research-pull.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Demand-pull health signal collector translating Lion capability gaps, policy/friction lessons, stale research probes, and improvement/scale observations into prioritized research leads.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gitEnvForCwd } from "./git-env.ts";
import { nicheKey } from "./research-frontier-kernel.ts";
import { buildDemandPullLead, classifyHealthSignalDomain, classifyHealthSignalLevel, type DemandPullLead } from "./research-pull-kernel.ts";
import { REPOSITORY } from "./sources.ts";

export interface DemandPullOptions {
  readonly checkGitStaleness?: boolean;
  readonly exploredNicheKeys?: readonly string[];
  readonly isCommitStaleFn?: (commit: string, paths: readonly string[]) => boolean;
  readonly repoRoot?: string;
}

export interface DemandPullSummary {
  readonly capabilityGaps: number;
  readonly frictionAreas: number;
  readonly improvementSignals: number;
  readonly openFrictionLessons: number;
  readonly staleProbeSources: number;
}

export interface DemandPullReport {
  readonly leads: readonly DemandPullLead[];
  readonly summary: DemandPullSummary;
}

export const BUILT_AT_COMMIT_RE: RegExp = new RegExp("built at commit ([0-9a-f]{7,40})");

export const HEALTH_METRIC_RE: RegExp = new RegExp("^(grid exceptions, core|answers resting on stale probes, research|rules no probe checks, record|known mistakes found, programs|surprising pairs, grid):\\s*(\\d+)$");

/** Checks whether git diff reports changes since commit across paths using sanitized git env. */
export const defaultIsCommitStale = (repoRoot: string, commit: string, paths: readonly string[]): boolean => {
  const res = spawnSync("git", ["diff", "--quiet", commit, "--", ...(paths)], { "cwd": repoRoot, "encoding": "utf8", "env": gitEnvForCwd(repoRoot) });
  return res.status === 1;
};

/** Inspects Lion's capability gaps, policy/friction lessons, stale probe sources, and improvement observations to derive prioritized demand-pull research leads. */
export const collectDemandPullSignals = (options: DemandPullOptions = {}): DemandPullReport => {
  const repoRoot = options.repoRoot || REPOSITORY;
  const exploredSet = new Set<string>((options.exploredNicheKeys || []));
  const leads = [] as DemandPullLead[];
  let capabilityGaps = 0;
  let openFrictionLessons = 0;
  let frictionAreas = 0;
  let staleProbeSources = 0;
  let improvementSignals = 0;
  const pushSignal = (id: string, kind: string, category: string, title: string, detail: string, severity: number) => {
  const dom = classifyHealthSignalDomain(category, `${title}${" "}${detail}`);
  const lvl = classifyHealthSignalLevel(kind);
  const uncovered = !(exploredSet.has(nicheKey(dom, lvl)));
  return leads.push(buildDemandPullLead(id, kind, category, title, detail, severity, uncovered));
};
  const gapFiles = [join(repoRoot, "packages/metrics/corpus/gaps.json")] as string[];
  const suitesDir = join(repoRoot, "packages/metrics/suites");
  if (existsSync(suitesDir)) {
    {
      for (const suite of (readdirSync(suitesDir)).sort()) {
        {
          const gp = join(suitesDir, suite, "gaps.json");
          if (existsSync(gp)) {
            gapFiles.push(gp);
          }
        }
      }
    }
  }
  for (const gapFile of gapFiles) {
    {
      if (!(existsSync(gapFile))) {
        continue;
      }
      try {
        {
          const raw = JSON.parse(readFileSync(gapFile, "utf8")) as Record<string, string>;
          for (const entry of Object.entries(raw)) {
            {
              const gid = entry[0];
              const reason = String(entry[1]);
              capabilityGaps += 1;
              pushSignal(`pull-gap-${gid}`, "capability_gap", "capability", `Capability gap: ${gid}`, reason, 4);
            }
          }
        }
      } catch (parseErr) {
        {
          parseErr;
        }
      }
    }
  }
  const tasksDir = join(repoRoot, "packages/metrics/corpus/tasks");
  const solDir = join(repoRoot, "packages/metrics/corpus/solutions");
  if (existsSync(tasksDir) && existsSync(solDir)) {
    {
      for (const tf of (readdirSync(tasksDir)).sort()) {
        {
          if (!(tf.endsWith(".json"))) {
            continue;
          }
          if (!(existsSync(join(solDir, tf)))) {
            {
              const tid = tf.slice(0, -5);
              capabilityGaps += 1;
              pushSignal(`pull-unsolved-${tid}`, "capability_gap", "capability", `Unsolved corpus task: ${tid}`, "No reference Lion solution exists yet", 4);
            }
          }
        }
      }
    }
  }
  const frictionDir = join(repoRoot, "policy/friction");
  const areaCounts = new Map<string, number>();
  if (existsSync(frictionDir)) {
    {
      for (const ff of (readdirSync(frictionDir)).sort()) {
        {
          if (!(ff.endsWith(".json"))) {
            continue;
          }
          try {
            {
              const doc = JSON.parse(readFileSync(join(frictionDir, ff), "utf8")) as unknown[];
              for (const form of doc) {
                {
                  if (!(Array.isArray(form)) || (form[0] !== "fact")) {
                    continue;
                  }
                  for (const atom of form.slice(1)) {
                    {
                      if (!(Array.isArray(atom)) || (atom[0] !== "friction_lesson")) {
                        continue;
                      }
                      const lid = String(atom[1]);
                      const area = String((atom[3] || "general"));
                      const status = String((atom[4] || "open"));
                      const target = String((atom[5] || ""));
                      areaCounts.set(area, ((areaCounts.get(area) || 0) + 1));
                      if (status !== "promoted") {
                        {
                          openFrictionLessons += 1;
                          pushSignal(`pull-friction-${lid}`, "friction_lesson", area, `Open friction lesson: ${lid}`, `Recurring friction in ${area} (${target})`, 3);
                        }
                      }
                    }
                  }
                }
              }
            }
          } catch (fErr) {
            {
              fErr;
            }
          }
        }
      }
    }
  }
  for (const pair of (Array.from(areaCounts.entries())).sort(((a: [string, number], b: [string, number]) => b[1] - a[1]))) {
    {
      const area = pair[0];
      const cnt = pair[1];
      if (cnt < 4) {
        continue;
      }
      frictionAreas += 1;
      pushSignal(`pull-friction-area-${area}`, "friction_lesson", area, `High-friction area: ${area} (${cnt} lessons)`, `Investigate recurring ${area} failure classes and structural patterns`, cnt);
    }
  }
  const sourcesDir = join(repoRoot, "research/sources");
  const checkGit = options.checkGitStaleness !== false;
  if (existsSync(sourcesDir)) {
    {
      const staleIds = [] as string[];
      for (const sf of (readdirSync(sourcesDir)).sort()) {
        {
          if (!(sf.endsWith(".txt"))) {
            continue;
          }
          const firstLine = ((readFileSync(join(sourcesDir, sf), "utf8")).split("\n"))[0] || "";
          const m = BUILT_AT_COMMIT_RE.exec(firstLine);
          if ((m === null) || !(m[1])) {
            continue;
          }
          const commit = m[1];
          const sid = sf.slice(0, -4);
          const deps = sid.startsWith("lion-host-") ? ["packages"] : ["packages/core/src", "packages/cli/src"];
          const isStale = options.isCommitStaleFn ? options.isCommitStaleFn(commit, deps) : (checkGit ? defaultIsCommitStale(repoRoot, commit, deps) : false);
          if (isStale) {
            staleIds.push(sid);
          }
        }
      }
      staleProbeSources = staleIds.length;
      if (staleProbeSources > 0) {
        {
          const sample = (staleIds.slice(0, 4)).join(", ");
          pushSignal("pull-stale-probes", "stale_probe", "research", `Refresh ${staleProbeSources} stale research probe sources`, `Stale probe sources include: ${sample}`, staleProbeSources);
        }
      }
    }
  }
  const seenDir = join(repoRoot, "improvement/seen");
  if (existsSync(seenDir)) {
    {
      const txtFiles = ((readdirSync(seenDir)).filter(((f: string) => f.endsWith(".txt")))).sort();
      if (txtFiles.length > 0) {
        {
          const latest = txtFiles[(txtFiles.length - 1)] || "";
          if (latest.length === 0) {
            {

            }
          }
          const lines = (readFileSync(join(seenDir, latest), "utf8")).split("\n");
          for (const line of lines) {
            {
              const mm = HEALTH_METRIC_RE.exec(line.trim());
              if ((mm === null) || !(mm[1]) || !(mm[2])) {
                continue;
              }
              const metricName = mm[1];
              const metricVal = Number(mm[2]);
              if (metricVal <= 0) {
                continue;
              }
              improvementSignals += 1;
              const slug = (metricName.replace(new RegExp("[^a-z0-9]+", "g"), "-")).replace(new RegExp("^-+|-+$", "g"), "");
              pushSignal(`pull-health-${slug}`, "scale_bottleneck", metricName, `Lion health metric: ${metricName} = ${metricVal}`, `Observed in improvement/seen/${latest}`, metricVal);
            }
          }
        }
      }
    }
  }
  leads.sort(((a: DemandPullLead, b: DemandPullLead) => {
  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}));
  return { leads, "summary": { capabilityGaps, frictionAreas, improvementSignals, openFrictionLessons, staleProbeSources } };
};
