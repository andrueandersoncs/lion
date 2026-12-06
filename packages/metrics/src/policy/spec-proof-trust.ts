// Generated from specs/metrics/policy-spec-proof-trust.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing LeanNCD-inspired proof-trust and non-vacuity guarantees across all verified-kernel specs in specs/**\/*.lion.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { listSpecFilesRecursive } from "../spec-manifest.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface VerifiedKernelTrustRecord {
  readonly certifiedHeaderCount: number;
  readonly runtimeOnlyCount: number;
  readonly specFile: string;
  readonly targetFile: string;
  readonly theoremCount: number;
  readonly uncertifiedCount: number;
}

interface SpecShape {
  readonly constants?: readonly { readonly runtimeOnly?: boolean }[];
  readonly functions?: readonly { readonly runtimeOnly?: boolean }[];
  readonly target?: string;
  readonly theorems?: readonly { readonly name?: string }[];
  readonly tier?: string;
}

const CERTIFIED_THEOREM_RE = /^\s*\*\s+-\s+\[(?:prove|invariant|calc)\]\s+.*\(proved:\s*true,\s*proof\/valid\?:\s*true\)\s*$/gm;

const ROUND_TRIP_PATTERN = /round-?trip/i;

export const countCertifiedHeaderTheorems = (tsSource: string): number => {
  const headerEnd = tsSource.indexOf("*/");
  if (headerEnd === -1) {
    return 0;
  }
  const header = tsSource.slice(0, headerEnd);
  return (Array.from(header.matchAll(CERTIFIED_THEOREM_RE))).length;
};

export const auditVerifiedKernelTrust = (specFile: string, spec: SpecShape, targetSource: string | undefined): VerifiedKernelTrustRecord | undefined => {
  if ((spec.tier !== "verified-kernel") || ((typeof spec.target) !== "string")) {
    return undefined;
  }
  const fnRuntimeOnly = (((spec.functions ?? [])).filter(((f) => f.runtimeOnly === true))).length;
  const constRuntimeOnly = (((spec.constants ?? [])).filter(((c) => c.runtimeOnly === true))).length;
  const theoremCount = ((spec.theorems ?? [])).length;
  const certifiedHeaderCount = targetSource === undefined ? 0 : countCertifiedHeaderTheorems(targetSource);
  const uncertifiedCount = Math.max(0, (theoremCount - certifiedHeaderCount));
  return { certifiedHeaderCount, "runtimeOnlyCount": (fnRuntimeOnly + constRuntimeOnly), specFile, "targetFile": spec.target, theoremCount, uncertifiedCount };
};

export const hasWireRoundTripTheorem = (spec: SpecShape): boolean => {
  return ((spec.theorems ?? [])).some(((t) => ((typeof t.name) === "string") && ROUND_TRIP_PATTERN.test(t.name)));
};

/** Walks specs/**\/*.lion.json via listSpecFilesRecursive and emits verified_kernel_trust and wire_kernel_roundtrip Datalog facts. */
export const collectSpecProofTrustAtoms = (repoRoot: string): readonly unknown[] => {
  const files = listSpecFilesRecursive(repoRoot);
  if (files.length === 0) {
    return [];
  }
  const atoms = [] as unknown[];
  let wireRoundTripFound = false;
  for (const absPath of files) {
    {
      const specRel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      let parsed = undefined as SpecShape | undefined;
      try {
        parsed = JSON.parse(readFileSync(absPath, "utf8")) as SpecShape;
      } catch (err) {
        {
          continue;
        }
      }
      if (parsed === undefined) {
        continue;
      }
      if (specRel === "specs/wire-kernel.lion.json") {
        wireRoundTripFound = hasWireRoundTripTheorem(parsed);
      }
      const targetSource = ((typeof parsed.target) === "string") && existsSync(join(repoRoot, parsed.target)) ? readFileSync(join(repoRoot, parsed.target), "utf8") : undefined;
      const record = auditVerifiedKernelTrust(specRel, parsed, targetSource);
      if (record !== undefined) {
        atoms.push(["verified_kernel_trust", ["quote", record.specFile], ["quote", record.targetFile], record.theoremCount, record.runtimeOnlyCount, record.uncertifiedCount]);
      }
    }
  }
  atoms.push(["wire_kernel_roundtrip", wireRoundTripFound]);
  return atoms;
};

export const formatSpecProofTrustHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "spec-proof-trust-runtime-only") {
    return `remove runtimeOnly: true escape hatches from verified-kernel spec \`${violation.subject}\` (${violation.detail})`;
  }
  if (violation.kind === "spec-proof-trust-unverified-header") {
    return `run \`bun run extract --spec ${violation.subject}\` so every theorem carries (proved: true, proof/valid?: true) in its generated target (${violation.detail})`;
  }
  if (violation.kind === "spec-proof-trust-missing-theorems") {
    return `add at least one kernel-checked theorem with concrete witness coverage to verified-kernel spec \`${violation.subject}\``;
  }
  if (violation.kind === "spec-proof-trust-wire-roundtrip") {
    return "add a verified wire record round-trip theorem to `specs/wire-kernel.lion.json` and run `bun run extract --changed`";
  }
  return undefined;
};

export const specProofTrustExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSpecProofTrustAtoms(repoRoot)), "formatHint": formatSpecProofTrustHint, "name": "spec-proof-trust" };
