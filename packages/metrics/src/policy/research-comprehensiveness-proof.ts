// Generated from specs/metrics/policy-research-comprehensiveness-proof.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing that research/steps/01-frame.{src.,}json declares comprehensiveness_proof(4) and incomplete_comprehensiveness(3), every registered comprehensiveness_proof points to a valid Lion proof program (proof/prove + proof/valid? + counterfactual assuming) with covered >= universe > 0, and every research run added at or after 20261205-091000 ships a verified Lion proof of comprehensiveness.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] valid_comprehensiveness_counts_reject_omission (proved: true, proof/valid?: true)
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface ComprehensivenessProofRecord {
  readonly covered: number;
  readonly probePath: string;
  readonly run: string;
  readonly stepFile: string;
  readonly universe: number;
}

export interface ComprehensivenessIssue {
  readonly detail: string;
  readonly kind: string;
  readonly subject: string;
}

const RESEARCH_STEPS_REL = "research/steps";

const FRAME_FILES = ["research/steps/01-frame.src.json", "research/steps/01-frame.json"] as const;

const MANDATE_STEP_CUTOFF = "20261205-091000";

/** Returns true iff universe > 0 and covered >= universe. */
export const isValidComprehensivenessCounts = (universe: number, covered: number): boolean =>
  (universe > 0) && (covered >= universe);

/** Returns true iff a timestamp-slug research step filename was introduced on or after the comprehensiveness mandate cutoff (20261205-091000). */
export const stepRequiresComprehensivenessProof = (stepFile: string): boolean => {
  const prefix = stepFile.slice(0, 15);
  return (stepFile.indexOf("-") !== -1) && (/^\d{8}-\d{6}$/).test(prefix) && (prefix >= MANDATE_STEP_CUTOFF);
};

const findFrameRelationArity = (program: unknown, relName: string): number => {
  if (!(Array.isArray(program))) {
    {
      return 0;
    }
  }
  for (const form of program) {
    {
      if (Array.isArray(form) && (form[0] === "relation") && (form[1] === relName) && Array.isArray(form[2])) {
        {
          return form[2].length;
        }
      }
    }
  }
  return 0;
};

const scanStepFacts = (stepFile: string, program: unknown, proofs: Map<string, ComprehensivenessProofRecord>, mandatedRuns: Set<string>): void => {
  if (!(Array.isArray(program))) {
    {
      return;
    }
  }
  const isMandated = stepRequiresComprehensivenessProof(stepFile);
  for (const form of program) {
    {
      if (!(Array.isArray(form)) || (form[0] !== "fact")) {
        {
          continue;
        }
      }
      for (const atom of form.slice(1)) {
        {
          if (!(Array.isArray(atom))) {
            {
              continue;
            }
          }
          if (isMandated && (atom[0] === "weighed_in") && ((typeof atom[2]) === "string")) {
            {
              mandatedRuns.add(atom[2]);
            }
          }
          if ((atom[0] === "comprehensiveness_proof") && ((typeof atom[1]) === "string") && ((typeof atom[2]) === "number") && ((typeof atom[3]) === "number") && ((typeof atom[4]) === "string")) {
            {
              proofs.set(atom[1], { "covered": atom[3], "probePath": atom[4], "run": atom[1], stepFile, "universe": atom[2] });
            }
          }
        }
      }
    }
  }
};

/** Validates that a registered comprehensiveness proof path exists inside research/probes/ and contains proof/prove, proof/valid?, and counterfactual assuming checks. */
export const validateComprehensivenessProbeFile = (repoRoot: string, record: ComprehensivenessProofRecord): string | undefined => {
  if (!(isValidComprehensivenessCounts(record.universe, record.covered))) {
    {
      return `invalid coverage counts covered=${record.covered} universe=${record.universe}`;
    }
  }
  if (!(record.probePath.startsWith("research/probes/")) || !(record.probePath.endsWith(".json")) || record.probePath.includes("..")) {
    {
      return `probe path must live under research/probes/*.json, got ${record.probePath}`;
    }
  }
  const fullPath = join(repoRoot, record.probePath);
  if (!(existsSync(fullPath))) {
    {
      return `missing Lion comprehensiveness proof file ${record.probePath}`;
    }
  }
  const raw = readFileSync(fullPath, "utf8");
  if (!(raw.includes("\"proof/prove\""))) {
    {
      return "comprehensiveness proof must include proof/prove obligations";
    }
  }
  if (!(raw.includes("\"proof/valid?\""))) {
    {
      return "comprehensiveness proof must verify obligations with proof/valid?";
    }
  }
  if (!(raw.includes("\"assuming\""))) {
    {
      return "comprehensiveness proof must include a counterfactual assuming omission check";
    }
  }
  return undefined;
};

/** Collects research_comp_frame_relation and research_comp_issue Lion fact atoms for the repository. */
export const collectResearchComprehensivenessProofAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const rel of FRAME_FILES) {
    {
      const full = join(repoRoot, rel);
      if (existsSync(full)) {
        {
          const parsed = JSON.parse(readFileSync(full, "utf8"));
          const cpArity = findFrameRelationArity(parsed, "comprehensiveness_proof");
          const icArity = findFrameRelationArity(parsed, "incomplete_comprehensiveness");
          atoms.push(["research_comp_frame_relation", ["quote", rel], ["quote", "comprehensiveness_proof"], (cpArity === 4 ? 4 : 0)]);
          atoms.push(["research_comp_frame_relation", ["quote", rel], ["quote", "incomplete_comprehensiveness"], (icArity === 3 ? 3 : 0)]);
        }
      }
    }
  }
  const stepsDir = join(repoRoot, RESEARCH_STEPS_REL);
  if (!(existsSync(stepsDir))) {
    {
      return atoms;
    }
  }
  const proofs = new Map<string, ComprehensivenessProofRecord>();
  const mandatedRuns = new Set<string>();
  const stepFiles = ((readdirSync(stepsDir)).filter(((f) => f.endsWith(".json")))).sort();
  for (const sf of stepFiles) {
    {
      const parsed = JSON.parse(readFileSync(join(stepsDir, sf), "utf8"));
      scanStepFacts(sf, parsed, proofs, mandatedRuns);
    }
  }
  for (const run of (Array.from(mandatedRuns)).sort()) {
    {
      if (!(proofs.has(run))) {
        {
          atoms.push(["research_comp_issue", ["quote", "missing-proof"], ["quote", run], ["quote", "no comprehensiveness_proof fact registered for research run"]]);
        }
      }
    }
  }
  for (const rec of Array.from(proofs.values())) {
    {
      const err = validateComprehensivenessProbeFile(repoRoot, rec);
      if (err !== undefined) {
        {
          atoms.push(["research_comp_issue", ["quote", "invalid-proof"], ["quote", rec.run], ["quote", err]]);
        }
      }
    }
  }
  return atoms;
};

export const formatResearchComprehensivenessProofHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "research-comprehensiveness-frame-drift") {
    return `declare \`comprehensiveness_proof(4)\` and \`incomplete_comprehensiveness(3)\` in \`${violation.subject}\``;
  }
  if (violation.kind === "research-comprehensiveness-proof-missing") {
    return `add a Lion proof of comprehensiveness (\`proof/prove\` + \`proof/valid?\` + \`assuming\`) for research run \`${violation.subject}\` (${violation.detail})`;
  }
  return undefined;
};

export const researchComprehensivenessProofExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectResearchComprehensivenessProofAtoms(repoRoot)), "formatHint": formatResearchComprehensivenessProofHint, "name": "research-comprehensiveness-proof" };
