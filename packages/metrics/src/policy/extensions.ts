/**
 * Auto-discovered registry of modular repository policy collector extensions.
 *
 * Adding a new policy invariant requires ONLY dropping a standalone
 * `policy/invariants/<topic>.json` file and a collector module under
 * `packages/metrics/src/policy/<topic>.ts` exporting a `PolicyExtensionSpec` —
 * zero edits to `extensions.ts`, `policy.ts`, or `policy/repo-invariants.json`.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PolicyExtensionSpec } from "./types.ts";

const EXCLUDED_EXTENSION_FILES = new Set(["extensions.ts", "types.ts"]);

/** Returns sorted plugin `.ts` filenames in `dir`, excluding registry, type, and test files. */
export const discoverPolicyExtensionFiles = (dir: string): string[] => {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.endsWith(".test.ts") &&
        !file.endsWith(".d.ts") &&
        !EXCLUDED_EXTENSION_FILES.has(file)
    )
    .sort();
};

/** Runtime type guard identifying exported `PolicyExtensionSpec` objects. */
export const isPolicyExtensionSpec = (
  value: unknown
): value is PolicyExtensionSpec => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.name === "string" &&
    candidate.name.length > 0 &&
    typeof candidate.collectAtoms === "function"
  );
};

/**
 * Dynamically imports every discovered plugin file in `dir` and returns all
 * exported `PolicyExtensionSpec` instances in deterministic name order.
 */
export const loadPolicyExtensionsFromDir = async (
  dir: string
): Promise<readonly PolicyExtensionSpec[]> => {
  const files = discoverPolicyExtensionFiles(dir);
  const byName = new Map<string, PolicyExtensionSpec>();
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as Record<
      string,
      unknown
    >;
    for (const exported of Object.values(mod)) {
      if (isPolicyExtensionSpec(exported)) {
        byName.set(exported.name, exported);
      }
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
};

export const POLICY_EXTENSIONS: readonly PolicyExtensionSpec[] =
  await loadPolicyExtensionsFromDir(import.meta.dirname);
