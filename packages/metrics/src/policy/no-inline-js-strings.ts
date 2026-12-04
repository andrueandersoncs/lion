// Generated from specs/metrics/policy-no-inline-js-strings.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension banning multi-line raw JavaScript script string blobs inside specs/**\/*.lion.json constants (enforce compiled typed specs + build-time bundling instead).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface InlineJsBlobFinding {
  readonly constName: string;
  readonly lines: number;
  readonly specPath: string;
}

export const INLINE_JS_MIN_LINES: number = 15;

const JS_CODE_MARKERS = ["document.createElement", "addEventListener(", "window.location", "DecompressionStream(", "function (", "=> {"];

const walkSpecFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    return;
  }
  for (const ent of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, ent.name);
      if (ent.isDirectory()) {
        walkSpecFiles(full, out);
      } else if (ent.isFile() && ent.name.endsWith(".lion.json")) {
        (out).push(full);
      }
    }
  }
};

/** Returns the line count (> 0) iff text is a multi-line raw JavaScript script blob (>= INLINE_JS_MIN_LINES lines with >= 2 JS syntax markers). */
export const looksLikeInlineJsBlob = (text: string): number => {
  const lines = (text.split("\n")).length;
  if (lines < INLINE_JS_MIN_LINES) {
    return 0;
  }
  let hits = 0;
  for (const marker of JS_CODE_MARKERS) {
    if (text.includes(marker)) {
      hits += 1;
    }
  }
  if (hits >= 2) {
    return lines;
  }
  return 0;
};

/** Scans a parsed LionModuleSpec JSON object for multi-line raw JS script string constants. */
export const auditSpecForInlineJsBlobs = (specPath: string, parsed: unknown): readonly InlineJsBlobFinding[] => {
  const out = [] as InlineJsBlobFinding[];
  if (!((typeof (parsed) === "object" && (parsed) !== null && !Array.isArray(parsed))) || ((parsed) === null) || Array.isArray(parsed)) {
    return out;
  }
  const consts = ((parsed as Record<string, unknown>)).constants;
  if (!(Array.isArray(consts))) {
    return out;
  }
  for (const item of consts) {
    if ((typeof (item) === "object" && (item) !== null && !Array.isArray(item)) && !(((item) === null))) {
      {
        const rec = item as Record<string, unknown>;
        const name = (rec).name;
        const val = (rec).value;
        if ((typeof (name) === "string") && Array.isArray(val) && (val[0] === "quote") && (typeof (val[1]) === "string")) {
          {
            const jsLines = looksLikeInlineJsBlob(val[1]);
            if (jsLines > 0) {
              (out).push({ "constName": name, "lines": jsLines, specPath });
            }
          }
        }
      }
    }
  }
  return out;
};

export const collectNoInlineJsStringAtoms = (repoRoot: string): readonly unknown[] => {
  const files = [] as string[];
  walkSpecFiles(join(repoRoot, "specs"), files);
  files.sort();
  const atoms = [] as unknown[];
  for (const absPath of files) {
    try {
      {
        const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
        const parsed = JSON.parse(readFileSync(absPath, "utf8"));
        for (const f of auditSpecForInlineJsBlobs(relPath, parsed)) {
          (atoms).push(["spec_inline_js_blob", ["quote", f.specPath], ["quote", f.constName], f.lines]);
        }
      }
    } catch (_err) {
      {

      }
    }
  }
  return atoms;
};

const formatNoInlineJsHint = (violation: PolicyViolationHintInput): string | undefined => {
  return violation.kind === "inline-js-script-blob" ? `extract raw inline JS blob from ${violation.subject} into a typed Lion spec bundled at build time (${violation.detail})` : undefined;
};

export const noInlineJsStringsExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectNoInlineJsStringAtoms(repoRoot)), "formatHint": formatNoInlineJsHint, "name": "no-inline-js-strings" };
