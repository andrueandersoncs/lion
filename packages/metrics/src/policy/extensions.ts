/**
 * Zero-registration directory auto-discovery for modular repository policy
 * collector extensions (`packages/metrics/src/policy/<topic>.ts`).
 *
 * Adding a new policy invariant requires ONLY adding:
 *   1. `policy/invariants/<topic>.json`
 *   2. `packages/metrics/src/policy/<topic>.ts` exporting a `PolicyExtensionSpec`
 *
 * Neither `policy/repo-invariants.json`, `packages/metrics/src/policy.ts`, nor
 * this file needs to be edited — eliminating append-only merge conflicts across
 * concurrent branches permanently.
 */
import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { PolicyExtensionSpec } from "./types.ts";

const IGNORED_POLICY_FILES = new Set(["extensions.ts", "types.ts"]);

/** Runtime type guard for exported `PolicyExtensionSpec` objects. */
export const isPolicyExtensionSpec = (
  value: unknown
): value is PolicyExtensionSpec =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { readonly name?: unknown }).name === "string" &&
  (value as { readonly name: string }).name.length > 0 &&
  typeof (value as { readonly collectAtoms?: unknown }).collectAtoms ===
    "function";

/** Returns sorted collector `.ts` filenames under `dir` (excluding infrastructure and tests). */
export const discoverPolicyExtensionFiles = (
  dir: string = import.meta.dirname
): readonly string[] =>
  readdirSync(dir)
    .filter(
      (file) =>
        file.endsWith(".ts") &&
        !file.endsWith(".test.ts") &&
        !file.endsWith(".d.ts") &&
        !IGNORED_POLICY_FILES.has(file)
    )
    .sort();

/** Auto-discovers and loads every exported `PolicyExtensionSpec` in `dir`, sorted by `name`. */
export const discoverPolicyExtensions = (
  dir: string = import.meta.dirname
): readonly PolicyExtensionSpec[] => {
  const req = createRequire(join(dir, "extensions.ts"));
  const found: PolicyExtensionSpec[] = [];
  const seenNames = new Set<string>();
  for (const file of discoverPolicyExtensionFiles(dir)) {
    const mod = req(`./${file}`) as Record<string, unknown>;
    for (const value of Object.values(mod)) {
      if (isPolicyExtensionSpec(value)) {
        if (seenNames.has(value.name)) {
          throw new Error(
            `Duplicate PolicyExtensionSpec name "${value.name}" discovered in ${file}`
          );
        }
        seenNames.add(value.name);
        found.push(value);
      }
    }
  }
  return found.sort((a, b) => a.name.localeCompare(b.name));
};

export const POLICY_EXTENSIONS: readonly PolicyExtensionSpec[] =
  discoverPolicyExtensions();
