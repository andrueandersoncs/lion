// Generated from specs/metrics/policy-async-verification.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector enforcing zero git hooks (.husky/husky banned) and complete Mission Control Asynchronous Continuous Verification wiring, goal tracking, Overview card, and formal/TLA+ proofs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_ASYNC_VERIFY_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/ops-async-verify-kernel.ts", "label": "kernel-schedule-gate", "needle": "shouldLaunchAsyncVerify" }, { "file": "packages/metrics/src/ops-async-verify-kernel.ts", "label": "kernel-health-pct", "needle": "computeAsyncVerifyHealthPct" }, { "file": "packages/metrics/src/ops-async-verify-kernel.ts", "label": "kernel-fix-dedup", "needle": "shouldEnqueueAsyncVerifyFixTask" }, { "file": "packages/metrics/src/ops-async-verify.ts", "label": "engine-checks-catalog", "needle": "ASYNC_VERIFY_MAIN_CHECKS" }, { "file": "packages/metrics/src/ops-async-verify.ts", "label": "engine-run-cycle", "needle": "runOpsAsyncVerifyCycle" }, { "file": "packages/metrics/src/ops-async-verify.ts", "label": "engine-conductor-hook", "needle": "maybeLaunchOpsAsyncVerify" }, { "file": "packages/metrics/src/ops-server.ts", "label": "ops-server-conductor-wired", "needle": "maybeLaunchOpsAsyncVerify" }, { "file": "packages/metrics/src/ops-autonomy-data.ts", "label": "ops-autonomy-data-wired", "needle": "loadOpsAsyncVerifySummary" }, { "file": "packages/metrics/src/work-provenance.ts", "label": "work-provenance-goal", "needle": "main-async-verify-100" }, { "file": "packages/metrics/src/merge-driver.ts", "label": "merge-driver-unsets-hooks", "needle": "core.hooksPath" }, { "file": "packages/metrics/src/merge-queue-cli.ts", "label": "policy-gated-merge-validate-default", "needle": "bun run extract --changed --check && bun run typecheck && bun run check && bun run policy --new-only" }, { "file": "packages/metrics/ops/tabs/overview.lion.json", "label": "ops-ui-overview-card", "needle": "ops-async-verify-card" }, { "file": "packages/metrics/ops/proofs/async-verification.formal.lion.json", "label": "formal-proof", "needle": "async_verify:comprehensiveness_all_checks_and_states" }, { "file": "packages/metrics/ops/proofs/async-verification.tla.lion.json", "label": "tla-proof", "needle": "tla:async_verify_refines_main_convergence" }];

const FORBIDDEN_GIT_HOOK_PATHS: readonly string[] = [".husky", ".husky/pre-commit", "packages/metrics/git-hook-check.ts", "packages/metrics/src/git-hook-changeset.ts"];

/** Collects policy_violation atoms for any reintroduced git hooks or missing Mission Control Asynchronous Continuous Verification wiring and proofs. */
export const collectAsyncVerificationAtoms = (repoRoot: string): readonly unknown[] => {
  const root = resolve(repoRoot);
  const atoms = [] as unknown[];
  for (const fp of FORBIDDEN_GIT_HOOK_PATHS) {
    if (existsSync(join(root, fp))) {
      atoms.push(["async_verification_problem", ["quote", fp], ["quote", "forbidden-git-hook"], ["quote", "blocking git hook artifact must not exist; use Mission Control Asynchronous Continuous Verification"]]);
    }
  }
  const pkgPath = join(root, "package.json");
  if (existsSync(pkgPath)) {
    const pkgRaw = readFileSync(pkgPath, "utf8");
    if (pkgRaw.includes("\"husky\"") || pkgRaw.includes("husky &&")) {
      atoms.push(["async_verification_problem", ["quote", "package.json"], ["quote", "forbidden-husky-dep"], ["quote", "package.json must not depend on or invoke husky git hooks"]]);
    }
  }
  for (const chk of REQUIRED_ASYNC_VERIFY_MARKERS) {
    const full = join(root, chk.file);
    if (!(existsSync(full))) {
      atoms.push(["async_verification_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
      continue;
    }
    const src = readFileSync(full, "utf8");
    if (!(src.includes(chk.needle))) {
      atoms.push(["async_verification_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
    }
  }
  return atoms;
};

export const ASYNC_VERIFICATION_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectAsyncVerificationAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "async-verification" ? `Keep git hooks permanently removed and preserve Mission Control Asynchronous Continuous Verification in ${violation.subject} (${violation.detail}).` : undefined), "name": "async-verification" };
