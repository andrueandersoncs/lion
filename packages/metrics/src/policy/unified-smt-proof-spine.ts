// Generated from specs/metrics/policy-unified-smt-proof-spine.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector enforcing lazy DPLL(T) disequality splitting in smt.ts, convex-first short-circuiting in solver.ts, CDCL-first obligation routing in bmc.ts, SMT fallback in proof.ts, and verified formal/TLA+ proof shards.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_SMT_SPINE_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/core/src/logic/dpll-t-kernel.ts", "label": "kernel-diseq-predicate", "needle": "isDisequalityConstraint" }, { "file": "packages/core/src/logic/dpll-t-kernel.ts", "label": "kernel-diseq-violated", "needle": "isLinearDisequalityViolated" }, { "file": "packages/core/src/logic/smt.ts", "label": "smt-lazy-trichotomy", "needle": "emitDisequalityTrichotomyLemma" }, { "file": "packages/core/src/logic/smt.ts", "label": "smt-shared-guard-builder", "needle": "buildSmtInputFromGuards" }, { "file": "packages/core/src/logic/solver.ts", "label": "solver-convex-fast-path", "needle": "decideConvexFirst" }, { "file": "packages/core/src/logic/bmc.ts", "label": "bmc-cdcl-first-guards", "needle": "buildSmtInputFromGuards" }, { "file": "packages/core/src/logic/proof.ts", "label": "proof-smt-overflow-fallback", "needle": "tryProveViaSmtFallback" }, { "file": "packages/metrics/ops/proofs/unified-smt-proof-spine.formal.lion.json", "label": "formal-proof-shard", "needle": "smt_spine:define_then_enumerate_callers" }, { "file": "packages/metrics/ops/proofs/unified-smt-proof-spine.tla.lion.json", "label": "tla-unsplit-10var-8action", "needle": "tla:unsplit_10var_8action_three_tier_safety" }];

/** Policy extension enforcing lazy DPLL(T) disequality splitting and CDCL-first proof obligation routing across @lionlang/core. */
export const UNIFIED_SMT_PROOF_SPINE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": (repoRoot) => collectUnifiedSmtProofSpineAtoms(repoRoot), "formatHint": (violation: PolicyViolationHintInput) => violation.kind === "unified-smt-proof-spine" ? `${"Restore lazy DPLL(T) disequality splitting and CDCL-first routing in "}${violation.subject}${" ("}${violation.detail}${"); see policy/friction/unify-smt-disequality-and-proof-spine.json"}` : undefined, "name": "unified-smt-proof-spine" };

/** Checks that lazy DPLL(T) disequality splitting, convex-first solver fast-path, CDCL-first bmc/proof routing, and formal/TLA+ proof shards stay wired without regressing to eager 2^k disequality splitting. */
const collectUnifiedSmtProofSpineAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms: unknown[] = [];
  for (const m of REQUIRED_SMT_SPINE_MARKERS) {
    {
      const abs = join(repoRoot, m.file);
      if (!(existsSync(abs))) {
        atoms.push(["unified_smt_proof_spine_problem", ["quote", m.file], ["quote", `${"missing file for "}${m.label}`]]);
        continue;
      }
      const text = readFileSync(abs, "utf8");
      if (!(text.includes(m.needle))) {
        atoms.push(["unified_smt_proof_spine_problem", ["quote", m.file], ["quote", `${"missing marker "}${m.label}`]]);
      }
    }
  }
  return atoms;
};
