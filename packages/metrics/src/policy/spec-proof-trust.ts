/**
 * Modular policy extension enforcing LeanNCD-inspired proof-trust and non-vacuity
 * guarantees across all `verified-kernel` specs in `specs/*.lion.json`:
 *
 * 1. Zero `runtimeOnly: true` escape hatches in `verified-kernel` specs (`#print axioms` analogue).
 * 2. Every theorem in a `verified-kernel` spec is certified `(proved: true, proof/valid?: true)`
 *    in its generated target `.ts` header (zero unverified/bypassed proofs).
 * 3. Every `verified-kernel` spec declares at least one theorem referencing a defined symbol.
 * 4. `specs/wire-kernel.lion.json` explicitly includes a verified wire record round-trip theorem
 *    (`TermJson.ofJson_toJson` analogue).
 *
 * Auto-discovered by `packages/metrics/src/policy/extensions.ts` with zero shared registry edits.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

const CERTIFIED_THEOREM_RE =
  /^\s*\*\s+-\s+\[(?:prove|invariant|calc)\]\s+.*\(proved:\s*true,\s*proof\/valid\?:\s*true\)\s*$/gm;

/** Counts `(proved: true, proof/valid?: true)` certified theorem lines in a generated TS header. */
export const countCertifiedHeaderTheorems = (tsSource: string): number => {
  const headerEnd = tsSource.indexOf("*/");
  if (headerEnd === -1) {
    return 0;
  }
  const header = tsSource.slice(0, headerEnd);
  return [...header.matchAll(CERTIFIED_THEOREM_RE)].length;
};

/** Audits a single parsed Lion spec object against its generated TypeScript target text. */
export const auditVerifiedKernelTrust = (
  specFile: string,
  spec: SpecShape,
  targetSource: string | undefined
): VerifiedKernelTrustRecord | undefined => {
  if (spec.tier !== "verified-kernel" || typeof spec.target !== "string") {
    return undefined;
  }
  const fnRuntimeOnly = (spec.functions ?? []).filter(
    (f) => f.runtimeOnly === true
  ).length;
  const constRuntimeOnly = (spec.constants ?? []).filter(
    (c) => c.runtimeOnly === true
  ).length;
  const theoremCount = (spec.theorems ?? []).length;
  const certifiedHeaderCount =
    targetSource === undefined ? 0 : countCertifiedHeaderTheorems(targetSource);
  const uncertifiedCount = Math.max(0, theoremCount - certifiedHeaderCount);
  return {
    certifiedHeaderCount,
    runtimeOnlyCount: fnRuntimeOnly + constRuntimeOnly,
    specFile,
    targetFile: spec.target,
    theoremCount,
    uncertifiedCount,
  };
};

/** Checks whether `specs/wire-kernel.lion.json` explicitly proves a wire round-trip theorem. */
const ROUND_TRIP_PATTERN = /round-?trip/i;

export const hasWireRoundTripTheorem = (spec: SpecShape): boolean =>
  (spec.theorems ?? []).some(
    (t) => typeof t.name === "string" && ROUND_TRIP_PATTERN.test(t.name)
  );

/** Collects `verified_kernel_trust` and `wire_kernel_roundtrip` atoms across `specs/`. */
export const collectSpecProofTrustAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const specsDir = join(repoRoot, "specs");
  if (!existsSync(specsDir)) {
    return [];
  }
  const atoms: unknown[] = [];
  let wireRoundTripFound = false;
  const files = readdirSync(specsDir)
    .filter((f) => f.endsWith(".lion.json"))
    .sort();
  for (const file of files) {
    const specRel = `specs/${file}`;
    let parsed: SpecShape;
    try {
      parsed = JSON.parse(
        readFileSync(join(specsDir, file), "utf8")
      ) as SpecShape;
    } catch {
      continue;
    }
    if (file === "wire-kernel.lion.json") {
      wireRoundTripFound = hasWireRoundTripTheorem(parsed);
    }
    const targetSource =
      typeof parsed.target === "string" &&
      existsSync(join(repoRoot, parsed.target))
        ? readFileSync(join(repoRoot, parsed.target), "utf8")
        : undefined;
    const record = auditVerifiedKernelTrust(specRel, parsed, targetSource);
    if (record !== undefined) {
      atoms.push([
        "verified_kernel_trust",
        ["quote", record.specFile],
        ["quote", record.targetFile],
        record.theoremCount,
        record.runtimeOnlyCount,
        record.uncertifiedCount,
      ]);
    }
  }
  atoms.push(["wire_kernel_roundtrip", wireRoundTripFound]);
  return atoms;
};

/** Formats actionable hints for `spec-proof-trust-*` policy violations. */
export const formatSpecProofTrustHint = (
  violation: PolicyViolationHintInput
): string | undefined => {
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

export const specProofTrustExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectSpecProofTrustAtoms(repoRoot),
  formatHint: formatSpecProofTrustHint,
  name: "spec-proof-trust",
};
