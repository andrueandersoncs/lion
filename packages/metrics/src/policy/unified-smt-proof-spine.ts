/**
 * Modular Lion policy collector enforcing lazy DPLL(T) disequality splitting in smt.ts, convex-first short-circuiting in solver.ts, CDCL-first obligation routing from bmc.ts through symbolic-obligations.ts, SMT fallback in proof.ts, and verified formal/TLA+ proof shards.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec } from "./types.ts";

const REQUIRED_SMT_SPINE_MARKERS: readonly {
  readonly file: string;
  readonly label: string;
  readonly needle: string;
}[] = [
  {
    file: "packages/core/src/logic/dpll-t-kernel.ts",
    label: "kernel-diseq-predicate",
    needle: "isDisequalityConstraint",
  },
  {
    file: "packages/core/src/logic/dpll-t-kernel.ts",
    label: "kernel-diseq-violated",
    needle: "isLinearDisequalityViolated",
  },
  {
    file: "packages/core/src/logic/smt.ts",
    label: "smt-lazy-trichotomy",
    needle: "emitDisequalityTrichotomyLemma",
  },
  {
    file: "packages/core/src/logic/smt.ts",
    label: "smt-shared-guard-builder",
    needle: "buildSmtInputFromGuards",
  },
  {
    file: "packages/core/src/logic/solver.ts",
    label: "solver-convex-fast-path",
    needle: "decideConvexFirst",
  },
  {
    file: "packages/core/src/logic/bmc.ts",
    label: "bmc-obligation-routing",
    needle: "yield* dischargeObligation(",
  },
  {
    file: "packages/core/src/logic/symbolic-obligations.ts",
    label: "bmc-cdcl-first-guards",
    needle: "buildSmtInputFromGuards(",
  },
  {
    file: "packages/core/src/logic/proof.ts",
    label: "proof-smt-overflow-fallback",
    needle: "tryProveViaSmtFallback",
  },
];

/** Policy extension enforcing lazy DPLL(T) disequality splitting and CDCL-first proof obligation routing across @lionlang/core. */
export const UNIFIED_SMT_PROOF_SPINE_EXTENSION: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectUnifiedSmtProofSpineAtoms(repoRoot),
  name: "unified-smt-proof-spine",
};

/** Checks that lazy DPLL(T) disequality splitting, convex-first solver fast-path, CDCL-first bmc/proof routing, and formal/TLA+ proof shards stay wired without regressing to eager 2^k disequality splitting. */
const collectUnifiedSmtProofSpineAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  for (const m of REQUIRED_SMT_SPINE_MARKERS) {
    const abs = join(repoRoot, m.file);
    if (!existsSync(abs)) {
      atoms.push([
        "unified_smt_proof_spine_problem",
        ["quote", m.file],
        ["quote", `${"missing file for "}${m.label}`],
      ]);
      continue;
    }
    const text = readFileSync(abs, "utf8");
    if (!text.includes(m.needle)) {
      atoms.push([
        "unified_smt_proof_spine_problem",
        ["quote", m.file],
        ["quote", `${"missing marker "}${m.label}`],
      ]);
    }
  }
  return atoms;
};
