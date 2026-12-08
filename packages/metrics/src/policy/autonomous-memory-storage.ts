// Generated from specs/metrics/policy-autonomous-memory-storage.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension permanently preventing reintroduction of manual human approval queues for host-attested autonomous session memories or removal of Mission Control autonomous memory reconciliation and guardrail auto-decay.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";
import { readOpsAppSourceBundle } from "../ops-app-loader.ts";

export interface AutonomousMemoryStorageFinding {
  readonly detail: string;
  readonly subject: string;
}

export const autonomousMemoryStorageExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string) => (collectAutonomousMemoryStorageFindings(repoRoot)).map(((rec) => ["autonomous_memory_storage_violation", ["quote", rec.subject], ["quote", rec.detail]]))), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "autonomous-memory-storage-violation" ? `restore automatic host memory storage and background reconciliation in ${violation.subject} (${violation.detail}); see policy/friction/autonomous-memory-storage.json` : undefined), "name": "autonomous-memory-storage" };

/** Verifies worker-memory-loop.ts never parks host-attested worker/contrastive/eval memories in pending allowAutoApply=false proposals, ops-server.ts runs reconcileOpsAutonomousMemoriesOnStore on the active Conductor tick, and ops/app.lion.json surfaces Autonomous Trace Memory. */
export const collectAutonomousMemoryStorageFindings = (repoRoot: string): readonly AutonomousMemoryStorageFinding[] => {
  const findings = [] as AutonomousMemoryStorageFinding[];
  const loopRel = "packages/metrics/src/worker-memory-loop.ts";
  const loopAbs = join(repoRoot, loopRel);
  if (existsSync(loopAbs)) {
    {
      const loopText = readFileSync(loopAbs, "utf8");
      for (const tok of ["shouldAutoStoreWorkerProcedure", "shouldAutoStoreContrastiveProcedure", "classifyPendingMemoryProposalAction", "shouldAutoDemoteNoisyGuardrail", "reconcileAutonomousTraceMemoriesOnSession"]) {
        if (!(loopText.includes(tok))) {
          findings.push({ "detail": `worker-memory-loop.ts missing autonomous memory primitive: ${tok}`, "subject": loopRel });
        }
      }
      const distillIdx = loopText.indexOf("export const buildAutoDistilledWorkerMemoryProgram");
      const curateIdx = loopText.indexOf("export const curateOpsProposalOnSession");
      if ((distillIdx >= 0) && (curateIdx > distillIdx)) {
        {
          const distillSlice = loopText.slice(distillIdx, curateIdx);
          if (distillSlice.includes("\"pending\", false")) {
            findings.push({ "detail": "buildAutoDistilledWorkerMemoryProgram / buildMetaOptimizeProposalProgram must not stage pending allowAutoApply=false human-approval proposals for host-attested memories", "subject": loopRel });
          }
        }
      }
    }
  }
  const srvRel = "packages/metrics/src/ops-server.ts";
  const srvAbs = join(repoRoot, srvRel);
  if (existsSync(srvAbs)) {
    {
      const srvText = readFileSync(srvAbs, "utf8");
      if (!(srvText.includes("reconcileOpsAutonomousMemoriesOnStore"))) {
        findings.push({ "detail": "ops-server.ts must call reconcileOpsAutonomousMemoriesOnStore in runBackgroundTick", "subject": srvRel });
      }
    }
  }
  const appRel = "packages/metrics/ops/app.lion.json";
  const appAbs = join(repoRoot, appRel);
  if (existsSync(appAbs)) {
    {
      const appText = (readOpsAppSourceBundle(repoRoot)).combinedText;
      for (const tok of ["Autonomous Trace Memory", "Automatic storage active"]) {
        if (!(appText.includes(tok))) {
          findings.push({ "detail": `ops/app.lion.json missing autonomous trace memory UI token: ${tok}`, "subject": appRel });
        }
      }
    }
  }
  return findings;
};
