// Generated from specs/metrics/skills-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CLI entrypoint for progressive-disclosure Agent Skills discovery, deterministic max-3 routing, mechanical frontmatter/budget/manifest auditing, and recall/latency benchmarking.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { auditSkillDocument, auditSkillManifests, benchmarkSkillRouter, discoverSkills, routeSkillsDeterministic } from "./src/skill-router.ts";
import { MAX_ACTIVE_SKILLS } from "./src/skill-router-kernel.ts";
import { REPOSITORY } from "./src/sources.ts";

export const KNOWN_SKILLS_FLAGS: readonly string[] = ["help", "json"];

const SKILLS_CLI_USAGE: string = "Usage: bun run packages/metrics/skills.ts <list|route|audit|benchmark> [args] [--max <1..3>] [--json] [--help]";

/** Executes the progressive-disclosure skills CLI over the repository catalog. */
export const runSkillsCli = (argv: readonly string[], repoRoot: string = REPOSITORY): number => {
  const args = readArguments(argv, ["max"]);
  assertKnownFlags("skills", args, KNOWN_SKILLS_FLAGS);
  const asJson = args.flag("json");
  const cmd = args.rest[0] !== undefined ? args.rest[0] : "list";
  if (args.flag("help") || (cmd === "help")) {
    {
      console.log(SKILLS_CLI_USAGE);
      return 0;
    }
  }
  const catalog = discoverSkills(repoRoot);
  if (cmd === "list") {
    {
      if (asJson) {
        console.log(JSON.stringify(catalog, null, 2));
      } else {
        for (const s of catalog) {
          console.log(`${s.name} (${s.lineCount} lines) — ${s.path}`);
        }
      }
      return 0;
    }
  }
  if (cmd === "route") {
    {
      const query = (args.rest.slice(1)).join(" ");
      const maxOpt = args.option("max");
      const maxNum = maxOpt !== undefined ? Number(maxOpt) : MAX_ACTIVE_SKILLS;
      const res = routeSkillsDeterministic(query, catalog, maxNum);
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
  }
  if (cmd === "benchmark") {
    {
      const report = benchmarkSkillRouter(catalog);
      console.log(JSON.stringify(report, null, 2));
      return 0;
    }
  }
  if (cmd === "audit") {
    {
      const docAudits = catalog.map(((s) => auditSkillDocument(s.dirName, s.path, readFileSync(join(repoRoot, s.path), "utf8"))));
      const manifestAudit = auditSkillManifests(repoRoot, catalog.map(((s) => s.dirName)));
      const ok = docAudits.every(((a) => a.ok)) && manifestAudit.ok;
      console.log(JSON.stringify({ docAudits, manifestAudit, ok }, null, 2));
      return ok ? 0 : 1;
    }
  }
  console.error(`Unknown skills subcommand: ${cmd}\n${SKILLS_CLI_USAGE}`);
  return 1;
};

if (import.meta.main) {
  process.exitCode = runSkillsCli(process.argv.slice(2));
}
