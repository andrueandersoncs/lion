// Generated from specs/metrics/policy-lion-cli-gates.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing repo-wide canonical lion fmt --check ratchet, full static lion check (lint), root package.json lion fmt/verify/gates scripts, and retirement of legacy 8.5 KB @utc-* JSON assets.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { lint } from "@lionlang/core/analysis/lint";
import { Effect } from "effect";
import { formatCanonicalLionJson } from "../../../cli/src/arch-ops.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export const POLICY_CANONICAL_FMT_FILES: readonly string[] = [".lion/model.json", ".lion/evidence.json"];

export const RETIRED_UTC_MACRO_FILES: readonly string[] = ["skills/lion-research/assets/utc-minutes.json", "skills/lion-research/assets/utc-text.json"];

/** Checks canonical Lion formatting for ratcheted models and returns lion_cli_gate_gap atoms. */
const collectFmtGapAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const rel of POLICY_CANONICAL_FMT_FILES) {
    {
      const abs = join(repoRoot, rel);
      if (!(existsSync(abs))) {
        continue;
      }
      try {
        {
          const raw = readFileSync(abs, "utf8");
          const canon = formatCanonicalLionJson(JSON.parse(raw));
          if (raw !== canon) {
            atoms.push(["lion_cli_gate_gap", "fmt", ["quote", rel], ["quote", "not canonically formatted"]]);
          }
        }
      } catch (err) {
        atoms.push(["lion_cli_gate_gap", "fmt", ["quote", rel], ["quote", (err instanceof Error ? err.message : String(err))]]);
      }
    }
  }
  return atoms;
};

/** Runs Lion static lint() across canonical models and returns lion_cli_gate_gap atoms. */
const collectCheckGapAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const targets = [".lion/model.json", "packages/history/src/plan-rules.json", "policy/invariants/lion-cli-gates.json", "packages/metrics/ops/proofs/lion-cli-gates.formal.lion.json", "packages/metrics/ops/proofs/lion-cli-gates.tla.lion.json"];
  for (const rel of targets) {
    {
      const abs = join(repoRoot, rel);
      if (!(existsSync(abs))) {
        continue;
      }
      try {
        {
          const warnings = Effect.runSync(lint(JSON.parse(readFileSync(abs, "utf8"))));
          const firstWarn = warnings[0];
          if (firstWarn !== undefined) {
            atoms.push(["lion_cli_gate_gap", "check", ["quote", rel], ["quote", `${firstWarn.at}: ${firstWarn.warning}`]]);
          }
        }
      } catch (err) {
        atoms.push(["lion_cli_gate_gap", "check", ["quote", rel], ["quote", (err instanceof Error ? err.message : String(err))]]);
      }
    }
  }
  return atoms;
};

/** Checks root package.json Lion CLI gate scripts and verifies legacy @utc-* JSON macros remain retired. */
export const collectLionCliGatesAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [...(collectFmtGapAtoms(repoRoot)), ...(collectCheckGapAtoms(repoRoot))] as unknown[];
  const pkgPath = join(repoRoot, "package.json");
  if (existsSync(pkgPath)) {
    {
      const pkgText = readFileSync(pkgPath, "utf8");
      for (const tok of ["lion fmt", "lion verify", "lion:gates"]) {
        if (!(pkgText.includes(tok))) {
          atoms.push(["lion_cli_gate_gap", "script", ["quote", tok], ["quote", "missing from root package.json scripts"]]);
        }
      }
    }
  }
  for (const macroRel of RETIRED_UTC_MACRO_FILES) {
    if (existsSync(join(repoRoot, macroRel))) {
      atoms.push(["lion_cli_gate_gap", "utc-macro", ["quote", macroRel], ["quote", "legacy @utc-* JSON macro file must stay retired onto time/*"]]);
    }
  }
  return atoms;
};

/** Formats actionable remediation hints for lion-cli-gates policy violations. */
const formatLionCliGatesHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "lion-cli-fmt-drift") {
    return `run \`bun packages/cli/dist/bin.mjs fmt ${violation.subject}\` (${violation.detail})`;
  }
  if (violation.kind === "lion-cli-check-warning") {
    return `fix \`lion check\` lint warning in ${violation.subject} (${violation.detail})`;
  }
  if (violation.kind === "lion-cli-script-missing") {
    return `wire \`${violation.subject}\` into root package.json scripts (${violation.detail})`;
  }
  if (violation.kind === "legacy-utc-macro-present") {
    return `delete legacy ${violation.subject} and use native time/* (${violation.detail})`;
  }
  return undefined;
};

export const lionCliGatesExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectLionCliGatesAtoms(repoRoot)), "formatHint": formatLionCliGatesHint, "name": "lion-cli-gates" };
