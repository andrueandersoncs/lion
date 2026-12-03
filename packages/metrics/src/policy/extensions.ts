/**
 * Dynamic auto-discovery loader for modular repository policy extensions.
 *
 * Adding a new policy invariant requires ONLY adding:
 *   1. `policy/invariants/<topic>.json`
 *   2. `packages/metrics/src/policy/<topic>.ts` exporting a `PolicyExtensionSpec`
 *
 * Zero edits to `extensions.ts`, `policy.ts`, or `policy/repo-invariants.json`
 * are needed, permanently eliminating central-registry merge conflicts and
 * unregistered-extension drift.
 */
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { PolicyExtensionSpec } from "./types.ts";

const EXCLUDED_FILES = new Set(["extensions.ts", "types.ts"]);

const isPolicyExtensionSpec = (value: unknown): value is PolicyExtensionSpec =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Record<string, unknown>).name === "string" &&
  typeof (value as Record<string, unknown>).collectAtoms === "function";

/** Lists sorted `.ts` policy extension module filenames in `dir`. */
export const discoverPolicyExtensionFiles = (
  dir: string = import.meta.dirname
): readonly string[] => {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts") &&
        !entry.name.endsWith(".d.ts") &&
        !EXCLUDED_FILES.has(entry.name)
    )
    .map((entry) => entry.name)
    .sort();
};

/**
 * Dynamically imports every discovered policy extension module in `dir`,
 * validating that each exports at least one `PolicyExtensionSpec` and that all
 * extension names are unique.
 */
export const loadPolicyExtensions = async (
  dir: string = import.meta.dirname
): Promise<readonly PolicyExtensionSpec[]> => {
  const files = discoverPolicyExtensionFiles(dir);
  const loaded: PolicyExtensionSpec[] = [];
  const seenNames = new Set<string>();
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as Record<
      string,
      unknown
    >;
    const specs = Object.values(mod).filter(isPolicyExtensionSpec);
    if (specs.length === 0) {
      throw new Error(
        `Policy extension module ${file} exports no PolicyExtensionSpec object.`
      );
    }
    for (const spec of specs) {
      if (seenNames.has(spec.name)) {
        throw new Error(
          `Duplicate PolicyExtensionSpec name "${spec.name}" exported by ${file}.`
        );
      }
      seenNames.add(spec.name);
      loaded.push(spec);
    }
  }
  return loaded;
};

export const POLICY_EXTENSIONS: readonly PolicyExtensionSpec[] =
  await loadPolicyExtensions();
