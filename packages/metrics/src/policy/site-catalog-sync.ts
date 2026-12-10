/**
 * Modular policy extension verifying parity between packages/site-runtime/src/site-catalog.ts ARTIFACT_SPECS, packages/examples/, docs/artifacts/, docs/playground.html, docs/index.html, and docs/docs.html.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { readTextOrEmpty } from "../repo-helpers.ts";
import type { PolicyExtensionSpec } from "./types.ts";

export { readTextOrEmpty } from "../repo-helpers.ts";

export interface CatalogEntrySummary {
  readonly exampleFile: string;
  readonly group: string;
  readonly id: string;
  readonly slug: string;
}

const readStringProp = (
  obj: ts.ObjectLiteralExpression,
  propName: string
): string => {
  for (const prop of obj.properties) {
    if (
      ts.isPropertyAssignment(prop) &&
      ((ts.isIdentifier(prop.name) && prop.name.text === propName) ||
        (ts.isStringLiteral(prop.name) && prop.name.text === propName)) &&
      ts.isStringLiteral(prop.initializer)
    ) {
      return prop.initializer.text;
    }
  }
  return "";
};

const readSiteCatalogTsEntries = (
  tsPath: string
): readonly CatalogEntrySummary[] => {
  const src = readFileSync(tsPath, "utf8");
  const sf = ts.createSourceFile(tsPath, src, ts.ScriptTarget.Latest, true);
  const out = [] as CatalogEntrySummary[];
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "ARTIFACT_SPECS" &&
      node.initializer !== undefined &&
      ts.isArrayLiteralExpression(node.initializer)
    ) {
      for (const el of node.initializer.elements) {
        if (!ts.isObjectLiteralExpression(el)) {
          continue;
        }
        const id = readStringProp(el, "id");
        const slug = readStringProp(el, "slug");
        const exampleFile = readStringProp(el, "exampleFile");
        const group = readStringProp(el, "group");
        if (id.length > 0) {
          out.push({ exampleFile, group, id, slug });
        }
      }
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
};

/** Parses ARTIFACT_SPECS entries from packages/site-runtime/src/site-catalog.ts. */
export const readSiteCatalogEntries = (
  repoRoot: string
): readonly CatalogEntrySummary[] => {
  const tsPath = join(repoRoot, "packages/site-runtime/src/site-catalog.ts");
  return existsSync(tsPath) ? readSiteCatalogTsEntries(tsPath) : [];
};

/** Collects Datalog facts comparing ARTIFACT_SPECS against packages/examples/, docs/artifacts/, docs/playground.html, docs/index.html, and docs/docs.html. */
export const collectSiteCatalogSyncAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const entries = readSiteCatalogEntries(repoRoot);
  if (entries.length === 0) {
    return [];
  }
  const atoms = [] as unknown[];
  const artifactsDir = join(repoRoot, "docs/artifacts");
  const playgroundHtml = readTextOrEmpty(
    join(repoRoot, "docs/playground.html")
  );
  const indexHtml = readTextOrEmpty(join(repoRoot, "docs/index.html"));
  const docsHtml = readTextOrEmpty(join(repoRoot, "docs/docs.html"));
  if (existsSync(artifactsDir)) {
    for (const file of readdirSync(artifactsDir)
      .filter((f) => f.endsWith(".html"))
      .sort()) {
      atoms.push(["site_artifact_file", ["quote", file]]);
    }
  }
  for (const entry of entries) {
    atoms.push([
      "site_catalog_entry",
      ["quote", entry.id],
      ["quote", entry.slug],
      ["quote", entry.exampleFile],
      ["quote", entry.group],
    ]);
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
  return atoms;
};

export const siteCatalogSyncExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectSiteCatalogSyncAtoms(repoRoot),
  name: "site-catalog-sync",
};
