// Generated from specs/metrics/policy-schema-form-reconcile.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion policy collector ensuring policy schema rule/invariant edits reach the stored Project DB: writer opens reconcile meta/schema_form against the schema files (retracting dropped forms, asserting new ones) and the end-to-end regression test stays present.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const REQUIRED_SCHEMA_RECONCILE_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/mcp-repo.ts", "label": "reconcile-kernel", "needle": "export const planSchemaFormReconcile" }, { "file": "packages/metrics/src/mcp-repo.ts", "label": "reconcile-engine", "needle": "export const reconcileSchemaRuleForms" }, { "file": "packages/metrics/src/mcp-repo.ts", "label": "writer-open-wired", "needle": "yield* reconcileSchemaRuleForms(session, buildSchemaForms(repoRoot, options))" }, { "file": "specs/metrics/mcp-repo.lion.json", "label": "spec-manifest-relation", "needle": "meta/schema_form" }, { "file": "packages/metrics/src/tests/schema-form-reconcile.test.ts", "label": "e2e-regression-test", "needle": "is replaced in the stored DB on the next writer open" }];

/** Collects policy_violation atoms when the writer-open schema rule/invariant reconciliation or its regression test goes missing. */
export const collectSchemaFormReconcileAtoms = (repoRoot: string): readonly unknown[] => {
  const root = resolve(repoRoot);
  const atoms = [] as unknown[];
  for (const chk of REQUIRED_SCHEMA_RECONCILE_MARKERS) {
    const full = join(root, chk.file);
    if (!(existsSync(full))) {
      atoms.push(["schema_form_reconcile_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
      continue;
    }
    const src = readFileSync(full, "utf8");
    if (!(src.includes(chk.needle))) {
      atoms.push(["schema_form_reconcile_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
    }
  }
  return atoms;
};

export const SCHEMA_FORM_RECONCILE_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSchemaFormReconcileAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "schema-form-reconcile" ? `Keep writer-open policy schema reconciliation (meta/schema_form) wired in ${violation.subject} (${violation.detail}).` : undefined), "name": "schema-form-reconcile" };
