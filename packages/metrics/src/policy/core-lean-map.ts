/**
 * Modular policy collector enforcing 1:1 specification coverage between
 * every non-test `packages/core/src/*.ts` module and C++-kernel-replayed,
 * zero-sorry Lean 4.21.0 theorems in `.lion/proofs/kernel-v2/` via the
 * content-addressed receipt `.lion/proofs/kernel-v2/core-lean-map-receipt.json`
 * (produced and gate-verified by `.lion/proofs/kernel-v2/verify-core-lean-map.mjs`).
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, posix } from "node:path";
import { LOCAL_GATES } from "../local-gates.ts";
import type { PolicyExtensionSpec } from "./types.ts";

export const AUDIT_ENV_REL = ".lion/proofs/kernel-v2/audit_env.lean";
export const VERIFIER_REL = ".lion/proofs/kernel-v2/verify-core-lean-map.mjs";
export const RECEIPT_REL = ".lion/proofs/kernel-v2/core-lean-map-receipt.json";
export const LEAN_MAP_REL = "policy/core-lean-map.json";
export const ZERO_CHOICE_FILES: ReadonlySet<string> = new Set([
  "BridgeRemaining.lean",
  "CapCek.lean",
  "EffectWP.lean",
  "ExtendedCore.lean",
  "StratifiedEgdWfs.lean",
]);

const ALLOWED_AXIOMS: ReadonlySet<string> = new Set([
  "Classical.choice",
  "Quot.sound",
  "propext",
]);
const ZERO_CHOICE_AXIOMS: ReadonlySet<string> = new Set([
  "Quot.sound",
  "propext",
]);

/** Recursively collects non-test `.ts`/`.tsx` relative POSIX paths in `packages/core/src/` (excluding only top-level `tests/`), following symlinks with cycle guard. */
export const walkCoreTsFiles = (repoRoot: string): readonly string[] => {
  const root = join(repoRoot, "packages", "core", "src");
  if (!existsSync(root)) {
    return [];
  }
  const out: string[] = [];
  const visitedDirs = new Set<string>([realpathSync(root)]);
  const visit = (absDir: string, relPrefix: string): void => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      const absPath = join(absDir, entry.name);
      const rel = relPrefix ? posix.join(relPrefix, entry.name) : entry.name;
      let st: ReturnType<typeof statSync> | undefined;
      try {
        st = statSync(absPath);
      } catch {
        st = undefined;
      }
      if (st?.isDirectory()) {
        if (rel !== "tests") {
          const real = realpathSync(absPath);
          if (!visitedDirs.has(real)) {
            visitedDirs.add(real);
            visit(absPath, rel);
          }
        }
      } else if (
        (st?.isFile() || (st === undefined && entry.isSymbolicLink())) &&
        /\.tsx?$/u.test(entry.name) &&
        !entry.name.endsWith(".d.ts") &&
        !/\.test\.tsx?$/u.test(entry.name)
      ) {
        out.push(rel);
      }
    }
  };
  visit(root, "");
  return out.sort();
};

export type CoreLeanModuleEntry =
  | {
      readonly kind: "lean";
      readonly leanFiles: readonly string[];
      readonly theorems: readonly string[];
    }
  | {
      readonly kind: "plumbing";
      readonly reason: string;
    };

export interface CoreLeanMap {
  readonly description?: string;
  readonly maxPlumbingFiles: number;
  readonly modules: Readonly<Record<string, CoreLeanModuleEntry>>;
}

export interface CoreLeanVerifiedTheorem {
  readonly axioms: readonly string[];
  readonly fullName: string;
  readonly kind: string;
}

export interface CoreLeanReceipt {
  readonly forgeTestRejected: boolean;
  readonly formatVersion: number;
  readonly inputs: Readonly<Record<string, string>>;
  readonly leanVersion: string;
  readonly replayed: boolean;
  readonly selfTestVectors: number;
  readonly verified: Readonly<
    Record<
      string,
      {
        readonly module: string;
        readonly theorems: Readonly<Record<string, CoreLeanVerifiedTheorem>>;
      }
    >
  >;
  readonly zeroChoiceModules: readonly string[];
}

export interface CoreLeanViolation {
  readonly detail: string;
  readonly kind:
    | "core-lean-missing-proof"
    | "core-lean-plumbing-exceeded"
    | "core-lean-stale-entry"
    | "core-lean-unmapped";
  readonly subject: string;
}

/** Loads `policy/core-lean-map.json` if present. */
export const loadCoreLeanMap = (repoRoot: string): CoreLeanMap | undefined => {
  const abs = join(repoRoot, LEAN_MAP_REL);
  if (!existsSync(abs)) {
    return undefined;
  }
  return JSON.parse(readFileSync(abs, "utf8")) as CoreLeanMap;
};

/** Loads `.lion/proofs/kernel-v2/core-lean-map-receipt.json` if present. */
export const loadCoreLeanReceipt = (
  repoRoot: string
): CoreLeanReceipt | undefined => {
  const abs = join(repoRoot, RECEIPT_REL);
  if (!existsSync(abs)) {
    return undefined;
  }
  try {
    return JSON.parse(readFileSync(abs, "utf8")) as CoreLeanReceipt;
  } catch {
    return undefined;
  }
};

/** Pure audit verifying every core module maps 1:1 to a C++-kernel-replayed Lean 4.21.0 theorem receipt with strict SHA-256 and axiom-allowlist checks. */
export const auditCoreLeanMap = (input: {
  readonly coreFiles: readonly string[];
  readonly fileHashes: ReadonlyMap<string, string>;
  readonly leanMap: CoreLeanMap;
  readonly receipt: CoreLeanReceipt | undefined;
  readonly verifierGated: boolean;
}): readonly CoreLeanViolation[] => {
  const violations: CoreLeanViolation[] = [];
  const { coreFiles, fileHashes, leanMap, receipt, verifierGated } = input;
  const actualSet = new Set(coreFiles);

  if (!verifierGated) {
    violations.push({
      detail: `verifier "${VERIFIER_REL}" is not registered in LOCAL_GATES`,
      kind: "core-lean-missing-proof",
      subject: RECEIPT_REL,
    });
  }

  const receiptOk =
    receipt !== undefined &&
    receipt.formatVersion === 1 &&
    receipt.leanVersion === "4.21.0" &&
    receipt.replayed === true &&
    receipt.forgeTestRejected === true &&
    Number.isFinite(receipt.selfTestVectors) &&
    receipt.selfTestVectors >= 20 &&
    typeof receipt.inputs === "object" &&
    receipt.inputs !== null &&
    typeof receipt.verified === "object" &&
    receipt.verified !== null;

  if (receiptOk) {
    for (const req of [AUDIT_ENV_REL, VERIFIER_REL, LEAN_MAP_REL]) {
      if (receipt.inputs[req] === undefined) {
        violations.push({
          detail: `receipt missing required input digest for "${req}"`,
          kind: "core-lean-missing-proof",
          subject: RECEIPT_REL,
        });
      }
    }
    for (const [relPath, expectedHash] of Object.entries(receipt.inputs)) {
      const actualHash = fileHashes.get(relPath);
      if (actualHash === undefined || actualHash !== expectedHash) {
        violations.push({
          detail: `stale or missing SHA-256 for "${relPath}" (rerun \`bun ${VERIFIER_REL} --emit\`)`,
          kind: "core-lean-missing-proof",
          subject: relPath,
        });
      }
    }
  } else {
    violations.push({
      detail: `missing or unverified kernel replay receipt "${RECEIPT_REL}" (rerun \`bun ${VERIFIER_REL} --emit\`)`,
      kind: "core-lean-missing-proof",
      subject: RECEIPT_REL,
    });
  }

  let plumbingCount = 0;
  for (const file of [...actualSet].sort()) {
    const entry = leanMap.modules[file];
    if (entry === undefined) {
      violations.push({
        detail: "missing entry in policy/core-lean-map.json",
        kind: "core-lean-unmapped",
        subject: `packages/core/src/${file}`,
      });
      continue;
    }
    if (entry.kind === "plumbing") {
      plumbingCount += 1;
      if (typeof entry.reason !== "string" || entry.reason.trim().length < 8) {
        violations.push({
          detail: "plumbing entry requires a concrete reason",
          kind: "core-lean-plumbing-exceeded",
          subject: `packages/core/src/${file}`,
        });
      }
      continue;
    }
    if (entry.leanFiles.length === 0 || entry.theorems.length === 0) {
      violations.push({
        detail: "lean mapping must cite at least one leanFile and theorem",
        kind: "core-lean-missing-proof",
        subject: `packages/core/src/${file}`,
      });
      continue;
    }
    if (!receiptOk) {
      continue;
    }
    for (const lf of entry.leanFiles) {
      const relLean = `.lion/proofs/kernel-v2/${lf}`;
      if (receipt.inputs[relLean] === undefined) {
        violations.push({
          detail: `Lean file "${lf}" was not compiled & hashed by "${VERIFIER_REL}"`,
          kind: "core-lean-missing-proof",
          subject: `packages/core/src/${file}`,
        });
      }
    }
    for (const thm of entry.theorems) {
      const matches = entry.leanFiles.flatMap((lf) => {
        const rec = receipt.verified[lf]?.theorems?.[thm];
        return rec ? [{ lf, rec }] : [];
      });
      if (matches.length === 0) {
        violations.push({
          detail: `theorem "${thm}" not kernel-verified in [${entry.leanFiles.join(", ")}]`,
          kind: "core-lean-missing-proof",
          subject: `packages/core/src/${file}`,
        });
        continue;
      }
      for (const { lf, rec } of matches) {
        if (rec.kind !== "thm") {
          violations.push({
            detail: `symbol "${thm}" in "${lf}" has kind "${rec.kind}", expected "thm"`,
            kind: "core-lean-missing-proof",
            subject: `packages/core/src/${file}`,
          });
        }
        if (typeof rec.fullName !== "string" || rec.fullName.length === 0) {
          violations.push({
            detail: `theorem "${thm}" in "${lf}" missing fullName in receipt`,
            kind: "core-lean-missing-proof",
            subject: `packages/core/src/${file}`,
          });
        }
        if (
          !(
            Array.isArray(rec.axioms) &&
            rec.axioms.every((ax) => typeof ax === "string")
          )
        ) {
          violations.push({
            detail: `theorem "${thm}" in "${lf}" has invalid axioms list in receipt`,
            kind: "core-lean-missing-proof",
            subject: `packages/core/src/${file}`,
          });
          continue;
        }
        const allowed = ZERO_CHOICE_FILES.has(lf)
          ? ZERO_CHOICE_AXIOMS
          : ALLOWED_AXIOMS;
        const badAxioms = rec.axioms.filter((ax) => !allowed.has(ax));
        if (badAxioms.length > 0) {
          violations.push({
            detail: `theorem "${thm}" in "${lf}" depends on forbidden axiom(s): [${badAxioms.join(", ")}]`,
            kind: "core-lean-missing-proof",
            subject: `packages/core/src/${file}`,
          });
        }
      }
    }
  }

  if (
    !Number.isFinite(leanMap.maxPlumbingFiles) ||
    leanMap.maxPlumbingFiles < 0
  ) {
    violations.push({
      detail: `maxPlumbingFiles (${String(leanMap.maxPlumbingFiles)}) must be a non-negative finite number`,
      kind: "core-lean-plumbing-exceeded",
      subject: LEAN_MAP_REL,
    });
  } else if (plumbingCount > leanMap.maxPlumbingFiles) {
    violations.push({
      detail: `${plumbingCount} > ${leanMap.maxPlumbingFiles} plumbing modules`,
      kind: "core-lean-plumbing-exceeded",
      subject: LEAN_MAP_REL,
    });
  }

  for (const mapped of Object.keys(leanMap.modules).sort()) {
    if (!actualSet.has(mapped)) {
      violations.push({
        detail:
          "listed in policy/core-lean-map.json but missing from packages/core/src/",
        kind: "core-lean-stale-entry",
        subject: `packages/core/src/${mapped}`,
      });
    }
  }

  return violations;
};

/** Collects `core_lean_violation` Lion fact atoms for the live repository. */
export const collectCoreLeanMapAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const leanMap = loadCoreLeanMap(repoRoot);
  if (!leanMap) {
    return [
      [
        "core_lean_violation",
        ["quote", "core-lean-unmapped"],
        ["quote", LEAN_MAP_REL],
        ["quote", `missing ${LEAN_MAP_REL} manifest`],
      ],
    ];
  }
  const coreFiles = walkCoreTsFiles(repoRoot);
  const receipt = loadCoreLeanReceipt(repoRoot);
  const fileHashes = new Map<string, string>();
  const hashRel = (relPath: string): void => {
    const abs = join(repoRoot, relPath);
    if (existsSync(abs) && statSync(abs).isFile()) {
      fileHashes.set(
        relPath,
        createHash("sha256").update(readFileSync(abs)).digest("hex")
      );
    }
  };
  for (const rel of [
    AUDIT_ENV_REL,
    VERIFIER_REL,
    LEAN_MAP_REL,
    ...Object.keys(receipt?.inputs ?? {}),
  ]) {
    hashRel(rel);
  }
  const verifierGated = LOCAL_GATES.some(
    (cmd) => cmd.length === 1 && cmd[0] === VERIFIER_REL
  );
  return auditCoreLeanMap({
    coreFiles,
    fileHashes,
    leanMap,
    receipt,
    verifierGated,
  }).map((v) => [
    "core_lean_violation",
    ["quote", v.kind],
    ["quote", v.subject],
    ["quote", v.detail],
  ]);
};

export const coreLeanMapPolicyExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectCoreLeanMapAtoms(repoRoot),
  name: "core-lean-map",
};
