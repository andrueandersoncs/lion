import { execFileSync } from "node:child_process";
import {
  filterAuditDiff,
  runDecisionAudit,
} from "../../../packages/metrics/src/decision-audit.ts";
import { loadDecisionLedger } from "../../../packages/metrics/src/decision-schema.ts";

const rawDiff = execFileSync(
  "git",
  [
    "diff",
    "main",
    "--",
    "packages/factory/src/lion",
    "policy/factory-boundaries.json",
    "skills/lion-reasoning/SKILL.md",
  ],
  { encoding: "utf8" }
);
const f = filterAuditDiff(rawDiff);
if (f.truncated || f.files.length !== 4) {
  throw new Error(JSON.stringify(f.files));
}
const result = runDecisionAudit({
  decisions: loadDecisionLedger(process.cwd()),
  mode: "audit",
  rawDiff,
  recordTelemetry: true,
  repoRoot: process.cwd(),
});
console.log(
  JSON.stringify({
    files: result.filesAudited,
    blockers: result.blockers,
    warnings: result.warnings,
    dropped: result.droppedFindings,
  })
);
if (result.blockers.length) {
  process.exit(1);
}
