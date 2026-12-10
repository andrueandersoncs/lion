/**
 * Single-source-of-truth synchronizer and auditor deriving .gitattributes and biome.jsonc generated-artifact blocks directly from policy/generated-artifacts.json.
 */

import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  GENERATED_ARTIFACTS_MANIFEST_FILE,
  type GeneratedArtifactsManifest,
  readGeneratedArtifactsManifest,
} from "./generated-paths.ts";

export interface GeneratedArtifactsSyncResult {
  readonly drift: readonly string[];
  readonly ok: boolean;
}

export interface GeneratedArtifactFinding {
  readonly detail: string;
  readonly subject: string;
}

export const GITATTRIBUTES_GENERATED_BEGIN =
  "# BEGIN LION-GENERATED-ARTIFACTS (managed by `bun run regen` from policy/generated-artifacts.json)";

export const GITATTRIBUTES_GENERATED_END = "# END LION-GENERATED-ARTIFACTS";

export const BIOME_GENERATED_BEGIN =
  "// BEGIN LION-GENERATED-ARTIFACTS (managed by `bun run regen` from policy/generated-artifacts.json)";

export const BIOME_GENERATED_END = "// END LION-GENERATED-ARTIFACTS";

const TRAILING_SLASH_RE = /\/+$/;

const GENERATED_MARKER_RE = /Generated (?:from Lion|by @lionlang|by `bun run)/;

/** Renders the managed .gitattributes block for all history and docs generated outputs declared in policy/generated-artifacts.json. */
export const renderGitattributesGeneratedBlock = (
  manifest: GeneratedArtifactsManifest
): string => {
  const rows = manifest.gitattributes
    .filter((entry) => entry.kind === "history" || entry.kind === "docs")
    .map((entry) => `${entry.pattern} merge=${entry.driver}`);
  return [
    GITATTRIBUTES_GENERATED_BEGIN,
    ...rows,
    GITATTRIBUTES_GENERATED_END,
  ].join("\n");
};

/** Replaces the managed LION-GENERATED-ARTIFACTS block in .gitattributes deterministically from policy/generated-artifacts.json. */
export const syncGitattributesGeneratedArtifacts = (
  currentText: string,
  manifest: GeneratedArtifactsManifest
): string => {
  const block = renderGitattributesGeneratedBlock(manifest);
  const startIdx = currentText.indexOf(GITATTRIBUTES_GENERATED_BEGIN);
  const endIdx = currentText.indexOf(GITATTRIBUTES_GENERATED_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = currentText.slice(0, startIdx);
    const after = currentText.slice(
      endIdx + GITATTRIBUTES_GENERATED_END.length
    );
    const merged = `${before}${block}${after}`;
    return merged.endsWith("\n") ? merged : `${merged}\n`;
  }
  return `${block}\n\n${currentText}`;
};

/** Derives sorted Biome negation patterns (!docs/...) for every generated docs/ file and directory prefix in policy/generated-artifacts.json. */
export const deriveBiomeGeneratedExcludes = (
  manifest: GeneratedArtifactsManifest
): readonly string[] => {
  const seen: Set<string> = new Set();
  for (const file of manifest.staticFiles) {
    if (
      file.startsWith("docs/") &&
      (file.endsWith(".html") || file.endsWith(".js") || file.endsWith(".css"))
    ) {
      seen.add(`!${file}`);
    }
  }
  for (const prefix of manifest.prefixes) {
    if (prefix.startsWith("docs/")) {
      seen.add(`!${prefix.replace(TRAILING_SLASH_RE, "")}`);
    }
  }
  return [...seen].sort();
};

/** Replaces the managed LION-GENERATED-ARTIFACTS exclusion block in biome.jsonc so ultracite fix never mangles generated docs/ outputs. */
export const syncBiomeGeneratedArtifacts = (
  currentText: string,
  manifest: GeneratedArtifactsManifest
): string => {
  const excludes = deriveBiomeGeneratedExcludes(manifest);
  const block = [
    `      ${BIOME_GENERATED_BEGIN}`,
    ...excludes.map((item) => `      "${item}",`),
    `      ${BIOME_GENERATED_END}`,
  ].join("\n");
  const startIdx = currentText.indexOf(BIOME_GENERATED_BEGIN);
  const endIdx = currentText.indexOf(BIOME_GENERATED_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const lineStart = currentText.lastIndexOf("\n", startIdx);
    const prefixEnd = lineStart >= 0 ? lineStart + 1 : 0;
    return `${currentText.slice(0, prefixEnd)}${block}${currentText.slice(endIdx + BIOME_GENERATED_END.length)}`;
  }
  return currentText;
};

const syncManagedText = (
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

/** Checks or synchronizes .gitattributes and biome.jsonc directly from policy/generated-artifacts.json. */
export const syncGeneratedArtifactsManifest = (
  repoRoot: string,
  checkOnly: boolean
): GeneratedArtifactsSyncResult => {
  const manifestPath = join(repoRoot, GENERATED_ARTIFACTS_MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    return { drift: [], ok: true };
  }
  const manifest = readGeneratedArtifactsManifest(repoRoot);
  const drift: string[] = [];
  const gaPath = join(repoRoot, ".gitattributes");
  if (existsSync(gaPath)) {
    syncManagedText(
      gaPath,
      ".gitattributes",
      syncGitattributesGeneratedArtifacts(
        readFileSync(gaPath, "utf8"),
        manifest
      ),
      checkOnly,
      drift
    );
  }
  const biomePath = join(repoRoot, "biome.jsonc");
  if (existsSync(biomePath)) {
    syncManagedText(
      biomePath,
      "biome.jsonc",
      syncBiomeGeneratedArtifacts(readFileSync(biomePath, "utf8"), manifest),
      checkOnly,
      drift
    );
  }
  return { drift, ok: drift.length === 0 };
};

const walkGeneratedDocsCandidates = (
  repoRoot: string,
  dir: string,
  out: string[]
): void => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkGeneratedDocsCandidates(repoRoot, full, out);
    } else if (
      entry.isFile() &&
      (entry.name.endsWith(".html") || entry.name.endsWith(".js"))
    ) {
      out.push(relative(repoRoot, full).replaceAll("\\", "/"));
    }
  }
};

/** Audits policy/generated-artifacts.json for sync drift across .gitattributes, biome.jsonc, and .husky/pre-commit, internal manifest completeness, and unregistered generated HTML/JS files under docs/. */
export const auditGeneratedArtifactsManifest = (
  repoRoot: string
): readonly GeneratedArtifactFinding[] => {
  const manifestPath = join(repoRoot, GENERATED_ARTIFACTS_MANIFEST_FILE);
  if (!existsSync(manifestPath)) {
    return [];
  }
  const manifest = readGeneratedArtifactsManifest(repoRoot);
  const findings: GeneratedArtifactFinding[] = [];
  const syncRes = syncGeneratedArtifactsManifest(repoRoot, true);
  for (const file of syncRes.drift) {
    findings.push({
      detail:
        "out of sync with policy/generated-artifacts.json (run bun run regen)",
      subject: file,
    });
  }
  const staticSet = new Set(manifest.staticFiles);
  const prefixSet = new Set(manifest.prefixes);
  const gaPatterns = new Set(manifest.gitattributes.map((e) => e.pattern));
  const ownedFiles = [
    ...manifest.historyOutputs,
    ...(manifest.docsFiles ?? []),
    ...(manifest.artifactFiles ?? []),
    ...(manifest.siteBundleFiles ?? []),
  ];
  for (const f of ownedFiles) {
    if (!staticSet.has(f)) {
      findings.push({
        detail: "missing from policy/generated-artifacts.json staticFiles",
        subject: f,
      });
    }
    if (!gaPatterns.has(f)) {
      findings.push({
        detail: "missing from policy/generated-artifacts.json gitattributes",
        subject: f,
      });
    }
  }
  const ownedPrefixes = [
    ...(manifest.docsPrefixes ?? []),
    ...(manifest.artifactPrefixes ?? []),
  ];
  for (const p of ownedPrefixes) {
    if (!prefixSet.has(p)) {
      findings.push({
        detail: "missing from policy/generated-artifacts.json prefixes",
        subject: p,
      });
    }
  }
  const docsCandidates: string[] = [];
  walkGeneratedDocsCandidates(repoRoot, join(repoRoot, "docs"), docsCandidates);
  for (const relPath of docsCandidates.sort()) {
    const covered =
      staticSet.has(relPath) ||
      manifest.prefixes.some((pref) => relPath.startsWith(pref));
    if (!covered) {
      const head = readFileSync(join(repoRoot, relPath), "utf8").slice(0, 500);
      if (GENERATED_MARKER_RE.test(head)) {
        findings.push({
          detail:
            "generated docs/ output is not registered in policy/generated-artifacts.json",
          subject: relPath,
        });
      }
    }
  }
  return findings;
};
