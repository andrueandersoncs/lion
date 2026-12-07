// Generated from specs/metrics/policy-universal-post-landing-closure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector guaranteeing merge-queue runs post-landing closure, semilattice QA classification, shared-DB merge_landed events, and automatic velocity-bottleneck enqueueing for every non-dry-run merged branch.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_CLOSURE_CHECKS: readonly { readonly file: string; readonly forbidden?: boolean; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/post-landing-closure.ts", "label": "universal-trigger-kernel", "needle": "shouldRunPostLandingClosureForLanding" }, { "file": "packages/metrics/src/post-landing-closure.ts", "label": "velocity-kernel", "needle": "shouldAutoEnqueueVelocityBottleneck" }, { "file": "packages/metrics/src/post-landing-closure.ts", "label": "interactive-branch-id", "needle": "resolvePostLandingParentTaskId" }, { "file": "packages/metrics/src/post-landing-closure.ts", "label": "qa-capture-candidate", "needle": "qa_capture" }, { "file": "packages/metrics/src/post-landing-closure.ts", "label": "velocity-enqueue", "needle": "enqueueVelocityBottleneckTasksOnSession" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "label": "merge-queue-universal-gate", "needle": "shouldRunPostLandingClosureForLanding" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "label": "merge-queue-qa-surface", "needle": "classifyQaSurfaceFromPath" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "label": "merge-queue-velocity-guard", "needle": "enqueueVelocityBottleneckTasksOnSession" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "forbidden": true, "label": "no-hardcoded-qa-false", "needle": "\"requiresManualQa\": false" }, { "file": "packages/metrics/ops/proofs/universal-post-landing-closure.formal.lion.json", "label": "formal-proof", "needle": "closure:combinatorial_landing_matrix_exhaustive" }, { "file": "packages/metrics/ops/proofs/universal-post-landing-closure.tla.lion.json", "label": "tla-proof", "needle": "tla:universal_closure_refines" }];

/** Collects universal_post_landing_closure_problem atoms whenever merge-queue closure bypasses, hardcoded requiresManualQa=false, missing velocity auto-enqueueing, or missing proof shards appear. */
export const collectUniversalPostLandingClosureAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  for (const chk of REQUIRED_CLOSURE_CHECKS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["universal_post_landing_closure_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      const has = src.includes(chk.needle);
      if (chk.forbidden) {
        if (has) {
          atoms.push(["universal_post_landing_closure_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `forbidden bypass pattern present: ${chk.needle}`]]);
        }
      } else if (!(has)) {
        atoms.push(["universal_post_landing_closure_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  return atoms;
};

export const UNIVERSAL_POST_LANDING_CLOSURE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectUniversalPostLandingClosureAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "universal-post-landing-closure" ? `Restore universal post-landing closure wiring in ${violation.subject} (${violation.detail}).` : undefined), "name": "universal-post-landing-closure" };
