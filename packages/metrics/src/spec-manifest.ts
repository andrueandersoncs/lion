/**
 * Single spec-target manifest (`policy/spec-targets.json`), recursive
 * `specs/<pkg>/**\/*.lion.json` discovery, cross-spec `registerIn` barrel
 * hydration, and deterministic synchronization of `.gitattributes`
 * (`merge=lion-generated`) and `biome.jsonc` generated-target exclusions.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import type { LionBarrelEntrySpec, LionModuleSpec } from "./extract-ts-core.ts";

export const SPEC_TARGETS_MANIFEST_FILE = "policy/spec-targets.json";

export const GITATTRIBUTES_SPEC_BEGIN =
  "# BEGIN LION-SPEC-TARGETS (managed by `bun run extract` from policy/spec-targets.json)";
export const GITATTRIBUTES_SPEC_END = "# END LION-SPEC-TARGETS";

export const BIOME_SPEC_BEGIN =
  "// BEGIN LION-SPEC-TARGETS (managed by `bun run extract` from policy/spec-targets.json)";
export const BIOME_SPEC_END = "// END LION-SPEC-TARGETS";

export interface LoadedSpecEntry {
  readonly absPath: string;
  readonly relPath: string;
  readonly spec: LionModuleSpec;
}

/** Loads and parses each absolute spec file path along with its normalized repo-relative path. */
export const loadSpecEntries = (
  repoRoot: string,
  specPaths: readonly string[]
): readonly LoadedSpecEntry[] =>
  specPaths.map((absPath) => ({
    absPath,
    relPath: relative(repoRoot, absPath).replaceAll("\\", "/"),
    spec: JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec,
  }));

export interface SpecTargetEntry {
  readonly spec: string;
  readonly target: string;
}

export interface SpecTargetManifest {
  readonly entries: readonly SpecTargetEntry[];
  readonly targets: readonly string[];
}

export interface SpecManifestSyncResult {
  readonly drift: readonly string[];
  readonly manifest: SpecTargetManifest;
  readonly ok: boolean;
}

const SPEC_TARGET_FALLBACK_RE = /"target"\s*:\s*"([^"]+)"/;

const normalizePosix = (value: string): string => value.replaceAll("\\", "/");

const walkSpecsDir = (
  repoRoot: string,
  dir: string,
  out: { readonly abs: string; readonly rel: string }[]
): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSpecsDir(repoRoot, full, out);
    } else if (entry.isFile() && entry.name.endsWith(".lion.json")) {
      out.push({ abs: full, rel: normalizePosix(relative(repoRoot, full)) });
    }
  }
};

/**
 * Recursively discovers all `specs/**\/*.lion.json` files under `repoRoot`
 * (including `specs/<pkg>/**\/*.lion.json`), sorted deterministically by
 * POSIX relative path.
 */
export const listSpecFilesRecursive = (repoRoot: string): readonly string[] => {
  const specsDir = join(repoRoot, "specs");
  if (!existsSync(specsDir)) {
    return [];
  }
  const found: { readonly abs: string; readonly rel: string }[] = [];
  walkSpecsDir(repoRoot, specsDir, found);
  found.sort((a, b) => a.rel.localeCompare(b.rel));
  return found.map((item) => item.abs);
};

const readSpecTargetSafe = (absPath: string): string | undefined => {
  const raw = readFileSync(absPath, "utf8");
  try {
    const parsed = JSON.parse(raw) as { readonly target?: unknown };
    if (typeof parsed.target === "string" && parsed.target.length > 0) {
      return parsed.target;
    }
  } catch {
    const match = SPEC_TARGET_FALLBACK_RE.exec(raw);
    if (match?.[1] !== undefined && match[1].length > 0) {
      return match[1];
    }
  }
  return undefined;
};

/** Builds the canonical sorted `SpecTargetManifest` from all `specs/**\/*.lion.json` files. */
export const buildSpecTargetManifest = (
  repoRoot: string
): SpecTargetManifest => {
  const entries: SpecTargetEntry[] = [];
  for (const absPath of listSpecFilesRecursive(repoRoot)) {
    const spec = normalizePosix(relative(repoRoot, absPath));
    const target = readSpecTargetSafe(absPath);
    if (target !== undefined) {
      entries.push({ spec, target: normalizePosix(target) });
    }
  }
  entries.sort(
    (a, b) => a.target.localeCompare(b.target) || a.spec.localeCompare(b.spec)
  );
  const targets = [...new Set(entries.map((e) => e.target))].sort();
  return { entries, targets };
};

/** Serializes a `SpecTargetManifest` to canonical pretty JSON with trailing newline. */
export const renderSpecTargetManifest = (
  manifest: SpecTargetManifest
): string => `${JSON.stringify(manifest, null, 2)}\n`;

const renderGitattributesBlock = (targets: readonly string[]): string => {
  const lines = [
    GITATTRIBUTES_SPEC_BEGIN,
    ".gitattributes merge=lion-generated",
    "biome.jsonc merge=lion-generated",
    `${SPEC_TARGETS_MANIFEST_FILE} merge=lion-generated`,
    ...targets.map((target) => `${target} merge=lion-generated`),
    GITATTRIBUTES_SPEC_END,
  ];
  return lines.join("\n");
};

/**
 * Purely updates (or appends) the managed `LION-SPEC-TARGETS` block in a
 * `.gitattributes` string so every spec-generated `.ts` target carries
 * `merge=lion-generated`.
 */
export const syncGitattributesSpecTargets = (
  currentText: string,
  targets: readonly string[]
): string => {
  const block = renderGitattributesBlock(targets);
  const startIdx = currentText.indexOf(GITATTRIBUTES_SPEC_BEGIN);
  const endIdx = currentText.indexOf(GITATTRIBUTES_SPEC_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = currentText.slice(0, startIdx);
    const after = currentText.slice(endIdx + GITATTRIBUTES_SPEC_END.length);
    const merged = `${before}${block}${after}`;
    return merged.endsWith("\n") ? merged : `${merged}\n`;
  }
  const trimmed = currentText.trimEnd();
  return trimmed.length === 0 ? `${block}\n` : `${trimmed}\n\n${block}\n`;
};

const renderBiomeSpecBlock = (targets: readonly string[]): string => {
  const lines = [
    `      ${BIOME_SPEC_BEGIN}`,
    ...targets.map((target) => `      "!${target}",`),
    `      ${BIOME_SPEC_END}`,
  ];
  return lines.join("\n");
};

/**
 * Purely updates the managed `LION-SPEC-TARGETS` exclusion block inside
 * `biome.jsonc` (`files.includes`), replacing between markers when present.
 */
export const syncBiomeSpecTargets = (
  currentText: string,
  targets: readonly string[]
): string => {
  const block = renderBiomeSpecBlock(targets);
  const startIdx = currentText.indexOf(BIOME_SPEC_BEGIN);
  const endIdx = currentText.indexOf(BIOME_SPEC_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    // Preserve indentation immediately preceding the begin marker.
    const lineStart = currentText.lastIndexOf("\n", startIdx);
    const prefixEnd = lineStart >= 0 ? lineStart + 1 : 0;
    const before = currentText.slice(0, prefixEnd);
    const after = currentText.slice(endIdx + BIOME_SPEC_END.length);
    return `${before}${block}${after}`;
  }
  const anchor = "      // Generated by @lionlang/site-runtime's build.";
  const anchorIdx = currentText.indexOf(anchor);
  if (anchorIdx >= 0) {
    return `${currentText.slice(0, anchorIdx)}${block}\n${currentText.slice(anchorIdx)}`;
  }
  return currentText;
};

const syncManagedFile = (
  absPath: string,
  relPath: string,
  expected: string,
  checkOnly: boolean,
  drift: string[]
): void => {
  const current = existsSync(absPath) ? readFileSync(absPath, "utf8") : "";
  if (current === expected) {
    return;
  }
  if (checkOnly) {
    drift.push(relPath);
  } else {
    writeFileSync(absPath, expected, "utf8");
  }
};

/**
 * Checks or atomically synchronizes `policy/spec-targets.json`, `.gitattributes`,
 * and `biome.jsonc` from all `specs/**\/*.lion.json` files.
 */
export const syncSpecTargetManifest = (
  repoRoot: string,
  checkOnly: boolean
): SpecManifestSyncResult => {
  const manifest = buildSpecTargetManifest(repoRoot);
  const drift: string[] = [];

  if (existsSync(join(repoRoot, "policy"))) {
    syncManagedFile(
      join(repoRoot, SPEC_TARGETS_MANIFEST_FILE),
      SPEC_TARGETS_MANIFEST_FILE,
      renderSpecTargetManifest(manifest),
      checkOnly,
      drift
    );
  }

  const gitattrsAbs = join(repoRoot, ".gitattributes");
  if (existsSync(gitattrsAbs)) {
    syncManagedFile(
      gitattrsAbs,
      ".gitattributes",
      syncGitattributesSpecTargets(
        readFileSync(gitattrsAbs, "utf8"),
        manifest.targets
      ),
      checkOnly,
      drift
    );
  }

  const biomeAbs = join(repoRoot, "biome.jsonc");
  if (existsSync(biomeAbs)) {
    syncManagedFile(
      biomeAbs,
      "biome.jsonc",
      syncBiomeSpecTargets(readFileSync(biomeAbs, "utf8"), manifest.targets),
      checkOnly,
      drift
    );
  }

  return { drift, manifest, ok: drift.length === 0 };
};

/** Computes a POSIX relative ESM import path from `fromTarget` to `toTarget`. */
export const relativeEsmImportPath = (
  fromTarget: string,
  toTarget: string
): string => {
  const rel = normalizePosix(relative(dirname(fromTarget), toTarget));
  return rel.startsWith(".") ? rel : `./${rel}`;
};

/**
 * Hydrates a barrel spec's `barrel.entries` with any cross-spec `registerIn`
 * declarations targeting `relPath` or `spec.module`, producing a pure,
 * deterministic `LionModuleSpec` ready for Stage-0/Stage-1 emission.
 */
export const hydrateBarrelSpec = (
  spec: LionModuleSpec,
  relPath: string,
  allSpecs: readonly {
    readonly relPath: string;
    readonly spec: LionModuleSpec;
  }[]
): LionModuleSpec => {
  if (spec.barrel === undefined) {
    return spec;
  }
  const extraEntries: LionBarrelEntrySpec[] = [];
  for (const member of allSpecs) {
    if (member.relPath === relPath) {
      continue;
    }
    for (const reg of member.spec.registerIn ?? []) {
      if (reg.barrel === relPath || reg.barrel === spec.module) {
        const { barrel: _barrel, ...rest } = reg;
        extraEntries.push({
          ...rest,
          from: relativeEsmImportPath(spec.target, member.spec.target),
        });
      }
    }
  }
  if (extraEntries.length === 0) {
    return spec;
  }
  return {
    ...spec,
    barrel: {
      ...spec.barrel,
      entries: [...(spec.barrel.entries ?? []), ...extraEntries],
    },
  };
};
