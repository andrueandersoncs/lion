// Generated from specs/metrics/policy-docs-model-declarative-ui.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing that all Diátaxis pages in docs-model/pages/**\/*.json use declarative @lionlang/ui blocks (ui/prose, ui/heading, ui/table, ui/kv) with zero raw kind:"html" doc_blocks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

const walkDocsPageJsonFiles = (dir: string): string[] => {
  if (!(existsSync(dir))) {
    return [];
  }
  const out = [] as string[];
  for (const entry of (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)))) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...(walkDocsPageJsonFiles(full)));
      } else if (entry.isFile() && entry.name.endsWith(".json")) {
        out.push(full);
      }
    }
  }
  return out;
};

/** Parses a docs-model page JSON program and returns the sorted list of doc_block seq numbers that use raw kind "html". */
export const findRawHtmlDocBlocks = (sourceText: string): readonly number[] => {
  const seqs = [] as number[];
  try {
    {
      const parsed = JSON.parse(sourceText) as unknown;
      if (!(Array.isArray(parsed))) {
        return seqs;
      }
      for (const stmt of parsed.slice(1)) {
        if (Array.isArray(stmt) && (stmt[0] === "fact")) {
          for (const fact of stmt.slice(1)) {
            if (Array.isArray(fact) && (fact[0] === "doc_block") && (fact[3] === "html")) {
              seqs.push(Number(fact[2]));
            }
          }
        }
      }
    }
  } catch (_err) {
    {

    }
  }
  return seqs.sort(((a, b) => a - b));
};

export const collectDocsModelDeclarativeUiAtoms = (repoRoot: string): readonly unknown[] => {
  const pagesDir = join(repoRoot, "docs-model/pages");
  const atoms = [] as unknown[];
  for (const absPath of walkDocsPageJsonFiles(pagesDir)) {
    {
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      for (const seq of findRawHtmlDocBlocks(readFileSync(absPath, "utf8"))) {
        atoms.push(["docs_page_raw_html_block", ["quote", relPath], ["quote", String(seq)]]);
      }
    }
  }
  return atoms;
};

const formatDocsModelDeclarativeUiHint = (violation: PolicyViolationHintInput): string | undefined =>
  violation.kind === "docs-page-raw-html-block" ? `replace raw html doc_block in ${violation.subject} (${violation.detail}) with declarative @lionlang/ui ui/prose, ui/heading, ui/table, or ui/kv blocks and run \`bun run docs\`` : undefined;

export const docsModelDeclarativeUiExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectDocsModelDeclarativeUiAtoms(repoRoot)), "formatHint": formatDocsModelDeclarativeUiHint, "name": "docs-model-declarative-ui" };
