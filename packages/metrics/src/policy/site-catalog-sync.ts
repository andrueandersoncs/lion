// Generated from specs/metrics/policy-site-catalog-sync.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying parity between specs/site-runtime/site-catalog.lion.json ARTIFACT_SPECS, packages/examples/, docs/artifacts/, docs/playground.html, docs/index.html, and docs/docs.html.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface CatalogEntrySummary {
  readonly exampleFile: string;
  readonly group: string;
  readonly id: string;
  readonly slug: string;
}

const unwrapQuotedString = (node: unknown): string => {
  if ((typeof node) === "string") {
    return node;
  }
  if (Array.isArray(node) && (node.length === 2) && (node[0] === "quote") && ((typeof node[1]) === "string")) {
    return node[1] as string;
  }
  return "";
};

/** Parses ARTIFACT_SPECS entries directly from specs/site-runtime/site-catalog.lion.json (zero TS-AST parsing). */
export const readSiteCatalogEntries = (repoRoot: string): readonly CatalogEntrySummary[] => {
  const specPath = join(repoRoot, "specs/site-runtime/site-catalog.lion.json");
  if (!(existsSync(specPath))) {
    return [];
  }
  const raw = JSON.parse(readFileSync(specPath, "utf8")) as Record<string, unknown>;
  const consts = raw.constants;
  if (!(Array.isArray(consts))) {
    return [];
  }
  const found = consts.find(((c) => ((typeof c) === "object") && (c !== null) && (((c as Record<string, unknown>)).name === "ARTIFACT_SPECS")));
  if (found === undefined) {
    return [];
  }
  const val = ((found as Record<string, unknown>)).value;
  if (!(Array.isArray(val))) {
    return [];
  }
  const out = [] as CatalogEntrySummary[];
  for (let i = 1; i < val.length; i += 1) {
    {
      const item = val[i];
      if (((typeof item) !== "object") || (item === null) || Array.isArray(item)) {
        continue;
      }
      const rec = item as Record<string, unknown>;
      const id = unwrapQuotedString(rec.id);
      const slug = unwrapQuotedString(rec.slug);
      const exampleFile = unwrapQuotedString(rec.exampleFile);
      const group = unwrapQuotedString(rec.group);
      if (id.length > 0) {
        out.push({ exampleFile, group, id, slug });
      }
    }
  }
  return out;
};

export const readTextOrEmpty = (absPath: string): string =>
  existsSync(absPath) ? readFileSync(absPath, "utf8") : "";

/** Collects Datalog facts comparing ARTIFACT_SPECS against packages/examples/, docs/artifacts/, docs/playground.html, docs/index.html, and docs/docs.html. */
export const collectSiteCatalogSyncAtoms = (repoRoot: string): readonly unknown[] => {
  const entries = readSiteCatalogEntries(repoRoot);
  if (entries.length === 0) {
    return [];
  }
  const atoms = [] as unknown[];
  const artifactsDir = join(repoRoot, "docs/artifacts");
  const playgroundHtml = readTextOrEmpty(join(repoRoot, "docs/playground.html"));
  const indexHtml = readTextOrEmpty(join(repoRoot, "docs/index.html"));
  const docsHtml = readTextOrEmpty(join(repoRoot, "docs/docs.html"));
  if (existsSync(artifactsDir)) {
    {
      for (const file of ((readdirSync(artifactsDir)).filter(((f) => f.endsWith(".html")))).sort()) {
        {
          atoms.push(["site_artifact_file", ["quote", file]]);
        }
      }
    }
  }
  for (const entry of entries) {
    {
      atoms.push(["site_catalog_entry", ["quote", entry.id], ["quote", entry.slug], ["quote", entry.exampleFile], ["quote", entry.group]]);
      if (existsSync(join(repoRoot, "packages/examples", entry.exampleFile))) {
        atoms.push(["site_example_exists", ["quote", entry.exampleFile]]);
      }
      if (playgroundHtml.includes(`"id":"${entry.id}"`)) {
        atoms.push(["site_playground_has_id", ["quote", entry.id]]);
      }
      if (indexHtml.includes(`playground.html#preset=${entry.id}`)) {
        atoms.push(["site_index_has_preset", ["quote", entry.id]]);
      }
      if (indexHtml.includes(`artifacts/${entry.slug}`)) {
        atoms.push(["site_index_has_artifact", ["quote", entry.slug]]);
      }
      if (docsHtml.includes(`artifacts/${entry.slug}`)) {
        atoms.push(["site_docs_has_artifact", ["quote", entry.slug]]);
      }
    }
  }
  return atoms;
};

export const formatSiteCatalogSyncHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "site-catalog-missing-example") {
    return `create missing example file "${violation.detail}" referenced by catalog entry "${violation.subject}"`;
  }
  if (violation.kind === "site-catalog-missing-artifact") {
    return `run \`bun run build\` so docs/artifacts/${violation.detail} is generated for "${violation.subject}"`;
  }
  if (violation.kind === "site-catalog-orphan-artifact") {
    return `register docs/artifacts/${violation.subject} in specs/site-runtime/site-catalog.lion.json or remove the stale artifact`;
  }
  if (violation.kind === "site-catalog-missing-in-playground") {
    return `run \`bun run build\` so catalog entry "${violation.subject}" is bundled into docs/playground.html`;
  }
  if (violation.kind === "site-catalog-missing-on-index") {
    return `run \`bun run docs\` so flagship catalog entry "${violation.subject}" (${violation.detail}) is linked on docs/index.html`;
  }
  if (violation.kind === "site-catalog-missing-in-docs") {
    return `run \`bun run docs\` so catalog entry "${violation.subject}" (artifacts/${violation.detail}) is linked in docs/docs.html`;
  }
  return undefined;
};

export const siteCatalogSyncExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectSiteCatalogSyncAtoms(repoRoot)), "formatHint": formatSiteCatalogSyncHint, "name": "site-catalog-sync" };
