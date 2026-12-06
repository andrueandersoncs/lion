// Generated from specs/metrics/policy-docs-model-declarative-ui.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension enforcing that all Diátaxis pages in docs-model/pages/**\/*.json use declarative @lionlang/ui blocks (zero raw kind:"html" doc_blocks) and all blog posts in docs-model/blog/*.json use declared BlogBlockKind values (zero retired kind:"html" or unknown block kinds).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface InvalidBlogBlockFinding {
  readonly index: number;
  readonly kind: string;
  readonly reason: "retired-html" | "unknown";
  readonly slug: string;
}

export const DEFAULT_BLOG_BLOCK_KINDS: readonly string[] = ["callout", "code", "heading", "list", "metrics", "prose", "table"];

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

/** Parses docs-model/schema.json and returns the sorted list of declared BlogBlockKind values (excluding retired "html"), falling back to DEFAULT_BLOG_BLOCK_KINDS. */
export const extractAllowedBlogBlockKinds = (schemaSource: string): readonly string[] => {
  const seen = new Set<string>();
  try {
    {
      const parsed = JSON.parse(schemaSource) as unknown;
      if (!(Array.isArray(parsed))) {
        return DEFAULT_BLOG_BLOCK_KINDS;
      }
      for (const stmt of parsed.slice(1)) {
        if (Array.isArray(stmt) && (stmt[0] === "schema") && (stmt[1] === "BlogBlockKind") && Array.isArray(stmt[2]) && (stmt[2][0] === "schema/anyOf")) {
          for (const item of stmt[2].slice(1)) {
            if (((typeof item) === "string") && (item !== "html")) {
              (seen).add(item);
            }
          }
        }
      }
    }
  } catch (_err) {
    {

    }
  }
  if (seen.size === 0) {
    return DEFAULT_BLOG_BLOCK_KINDS;
  }
  return ([...(seen)]).sort();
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

/** Parses a docs-model blog JSON program and returns findings for any blog_post block using retired kind "html" or a kind not in allowedKinds. */
export const findInvalidBlogBlocks = (sourceText: string, allowedKinds?: readonly string[]): readonly InvalidBlogBlockFinding[] => {
  const allowedSet = new Set<string>((allowedKinds ?? DEFAULT_BLOG_BLOCK_KINDS));
  allowedSet.delete("html");
  const findings = [] as InvalidBlogBlockFinding[];
  try {
    {
      const parsed = JSON.parse(sourceText) as unknown;
      if (!(Array.isArray(parsed))) {
        return findings;
      }
      for (const stmt of parsed.slice(1)) {
        if (Array.isArray(stmt) && (stmt[0] === "fact")) {
          for (const fact of stmt.slice(1)) {
            if (Array.isArray(fact) && (fact[0] === "blog_post")) {
              {
                const rawSlug = fact[1];
                const slug = ((typeof rawSlug) === "string") && (rawSlug.length > 0) ? rawSlug : "<unknown>";
                const rawBlocks = fact[6];
                let blocks = [] as unknown[];
                if (Array.isArray(rawBlocks)) {
                  if (rawBlocks[0] === "quote") {
                    if (Array.isArray(rawBlocks[1])) {
                      blocks = rawBlocks[1];
                    }
                  } else if (rawBlocks[0] === "array/make") {
                    blocks = rawBlocks.slice(1);
                  } else {
                    blocks = rawBlocks;
                  }
                }
                for (let i = 0; i < blocks.length; i += 1) {
                  {
                    const block = blocks[i];
                    if (((typeof block) !== "object") || (block === null) || Array.isArray(block)) {
                      {
                        findings.push({ "index": i, "kind": "<non-object>", "reason": "unknown", slug });
                        continue;
                      }
                    }
                    const rawKind = ((block as Record<string, unknown>)).kind;
                    if ((typeof rawKind) !== "string") {
                      {
                        findings.push({ "index": i, "kind": "<missing>", "reason": "unknown", slug });
                        continue;
                      }
                    }
                    if (rawKind === "html") {
                      {
                        findings.push({ "index": i, "kind": "html", "reason": "retired-html", slug });
                        continue;
                      }
                    }
                    if (!((allowedSet).has(rawKind))) {
                      findings.push({ "index": i, "kind": (rawKind.length > 0 ? rawKind : "<empty>"), "reason": "unknown", slug });
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  } catch (_err) {
    {

    }
  }
  return findings;
};

export const collectDocsModelDeclarativeUiAtoms = (repoRoot: string): readonly unknown[] => {
  const pagesDir = join(repoRoot, "docs-model/pages");
  const blogDir = join(repoRoot, "docs-model/blog");
  const schemaPath = join(repoRoot, "docs-model/schema.json");
  const allowedBlogKinds = existsSync(schemaPath) ? extractAllowedBlogBlockKinds(readFileSync(schemaPath, "utf8")) : DEFAULT_BLOG_BLOCK_KINDS;
  const atoms = [] as unknown[];
  for (const absPath of walkDocsPageJsonFiles(pagesDir)) {
    {
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      for (const seq of findRawHtmlDocBlocks(readFileSync(absPath, "utf8"))) {
        atoms.push(["docs_page_raw_html_block", ["quote", relPath], ["quote", String(seq)]]);
      }
    }
  }
  for (const absPath of walkDocsPageJsonFiles(blogDir)) {
    {
      const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      for (const finding of findInvalidBlogBlocks(readFileSync(absPath, "utf8"), allowedBlogKinds)) {
        atoms.push(["docs_blog_invalid_block", ["quote", relPath], ["quote", finding.slug], ["quote", String(finding.index)], ["quote", finding.reason], ["quote", finding.kind]]);
      }
    }
  }
  return atoms;
};

const formatDocsModelDeclarativeUiHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "docs-page-raw-html-block") {
    return `replace raw html doc_block in ${violation.subject} (${violation.detail}) with declarative @lionlang/ui ui/prose, ui/heading, ui/table, or ui/kv blocks and run \`bun run docs\``;
  }
  if (violation.kind === "docs-blog-raw-html-block") {
    return `replace retired raw html blog block in ${violation.subject} (${violation.detail}) with a structured BlogBlock kind (heading, prose, metrics, table, code, callout, or list) and run \`bun run docs\``;
  }
  if (violation.kind === "docs-blog-unknown-block-kind") {
    return `replace unknown blog block kind in ${violation.subject} (${violation.detail}) with a declared BlogBlockKind (heading, prose, metrics, table, code, callout, or list) or add it to docs-model/schema.json and render-blog.lion.json, then run \`bun run docs\``;
  }
  return undefined;
};

export const docsModelDeclarativeUiExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectDocsModelDeclarativeUiAtoms(repoRoot)), "formatHint": formatDocsModelDeclarativeUiHint, "name": "docs-model-declarative-ui" };
