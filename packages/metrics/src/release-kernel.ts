// Generated from specs/metrics/release-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel for npm release manifest validation (unresolved workspace:/catalog: specifiers and stale internal @lionlang/* versions), semver bumping, and registry propagation status.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isUnresolvedProtocolSpec flags workspace: and catalog: specifiers and accepts semver ranges (proved: true, proof/valid?: true)
 * - [prove] classifyDepSpecDrift detects unresolved protocol specifiers and stale internal workspace versions (proved: true, proof/valid?: true)
 * - [prove] bumpSemver computes exact major, minor, and patch increments (proved: true, proof/valid?: true)
 * - [prove] isRegistryPropagated holds iff live latest matches non-empty target version (proved: true, proof/valid?: true)
 * - [prove] shouldSkipPublishedVersion holds iff non-empty target version is already in live published versions (proved: true, proof/valid?: true)
 */

/** Returns true iff a packed dependency specifier still starts with workspace: or catalog:. */
export const isUnresolvedProtocolSpec = (spec: string): boolean =>
  (spec).startsWith("workspace:") || (spec).startsWith("catalog:");

/** Returns true iff the live npm registry dist-tag latest equals targetVersion and targetVersion is non-empty. */
export const isRegistryPropagated = (liveLatest: string, targetVersion: string): boolean =>
  ((targetVersion).length > 0) && (liveLatest === targetVersion);

/** Returns true iff targetVersion is non-empty and already appears in the live npm registry publishedVersions list (enabling idempotent partial-workspace wave publishing). */
export const shouldSkipPublishedVersion = (publishedVersions: readonly string[], targetVersion: string): boolean =>
  ((targetVersion).length > 0) && (publishedVersions).includes(targetVersion);

/** Classifies a single packed dependency specifier against an optional expected internal workspace version (empty string for external deps). */
export const classifyDepSpecDrift = (depSpec: string, expectedInternalVersion: string): "ok" | "unresolved-protocol" | "stale-internal" => {
  if (isUnresolvedProtocolSpec(depSpec)) {
    return "unresolved-protocol";
  }
  if (((expectedInternalVersion).length > 0) && (depSpec !== expectedInternalVersion)) {
    return "stale-internal";
  }
  return "ok";
};

/** Computes the next major, minor, or patch semver string from non-negative integer parts. */
export const bumpSemver = (major: number, minor: number, patch: number, kind: "major" | "minor" | "patch"): string => {
  if (kind === "major") {
    return `${String((major + 1))}${".0.0"}`;
  }
  if (kind === "minor") {
    return `${String(major)}${"."}${String((minor + 1))}${".0"}`;
  }
  return `${String(major)}${"."}${String(minor)}${"."}${String((patch + 1))}`;
};

/** Checks a packed package.json manifest for version mismatch, unresolved workspace:/catalog: specifiers, or stale internal workspace dependency versions. */
export const findPackedManifestDrift = (pkgName: string, expectedVersion: string, packedVersion: string, deps: Readonly<Record<string, string>>, workspaceVersions: Readonly<Record<string, string>>): readonly string[] => {
  const verErrors = packedVersion === expectedVersion ? [] : [`${pkgName}${": packed version "}${packedVersion}${" != expected "}${expectedVersion}`];
  const depKeys = [...(Object.keys(deps))].sort();
  const wsKeys = Object.keys(workspaceVersions);
  const depErrors = (depKeys).flatMap(((depName) => {
  const rawSpec = (deps)[depName];
  const depSpec = typeof (rawSpec) === "string" ? rawSpec : "";
  const rawExpected = (wsKeys).includes(depName) ? (workspaceVersions)[depName] : "";
  const expectedInternal = typeof (rawExpected) === "string" ? rawExpected : "";
  const status = classifyDepSpecDrift(depSpec, expectedInternal);
  if (status === "unresolved-protocol") {
    return [`${pkgName}${": unresolved specifier for "}${depName}${": "}${depSpec}`];
  }
  if (status === "stale-internal") {
    return [`${pkgName}${": stale internal dep "}${depName}${"="}${depSpec}${" (expected "}${expectedInternal}${"; run bun install --lockfile-only)"}`];
  }
  return [];
}));
  return [...(verErrors), ...(depErrors)];
};
