// Generated from specs/metrics/turbo-test-deps-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel enforcing that custom @lionlang/<pkg>#test overrides in turbo.json cover <dep>#build for every internal dist-exporting workspace dependency.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isDistExportTarget detects ./dist/ and dist/ targets while ignoring source-only and package.json exports (proved: true, proof/valid?: true)
 * - [prove] isCustomPkgTestTask and extractPkgNameFromTestTask isolate @lionlang/<pkg>#test overrides (proved: true, proof/valid?: true)
 * - [prove] isBuildDepCovered accepts ^build or explicit dep#build and rejects omitted workspace deps (proved: true, proof/valid?: true)
 * - [prove] missingBuildDepsForTestTask returns empty when ^build or all deps are covered and flags exact missing deps (proved: true, proof/valid?: true)
 */

/** Returns true iff a package.json export/main/bin target resolves inside dist/. */
export const isDistExportTarget = (target: string): boolean =>
  (target).startsWith("./dist/") || (target).startsWith("dist/");

/** Returns true iff a turbo.json task key is a package-scoped @lionlang/<pkg>#test override. */
export const isCustomPkgTestTask = (taskName: string): boolean =>
  (taskName).startsWith("@lionlang/") && (taskName).endsWith("#test");

/** Extracts the @lionlang/<pkg> name from a @lionlang/<pkg>#test task key, or returns empty string otherwise. */
export const extractPkgNameFromTestTask = (taskName: string): string =>
  isCustomPkgTestTask(taskName) ? (taskName).slice(0, ((taskName).length - 5)) : "";

/** Returns true iff declaredDependsOn covers building depName (either via ^build or explicit depName#build). */
export const isBuildDepCovered = (declaredDependsOn: readonly string[], depName: string): boolean =>
  (declaredDependsOn).includes("^build") || (declaredDependsOn).includes(`${depName}${"#build"}`);

/** Returns every required internal dist-exporting workspace dependency omitted from a custom test task's dependsOn list. */
export const missingBuildDepsForTestTask = (declaredDependsOn: readonly string[], requiredBuildDeps: readonly string[]): readonly string[] =>
  (requiredBuildDeps).filter(((dep) => !(isBuildDepCovered(declaredDependsOn, dep))));
