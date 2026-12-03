// Generated from specs/metrics/policy-docs-model-merge-safety.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy extension verifying every docs-model/repo/*.json file round-trips cleanly through mergeDocsModelRepoJson and enforcing a per-line character ceiling on docs-model/repo/guidelines.json bullets.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mergeDocsModelRepoJson } from "../docs-model-merge.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface GuidelineLineRecord {
  readonly chars: number;
  readonly ref: string;
}

/** Extracts character lengths for every prose line in a docs-model/repo/guidelines.json document. */
export const measureGuidelineLineLengths = (jsonText: string): readonly GuidelineLineRecord[] => {
  let parsed = undefined as unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    {
      return [];
    }
  }
  if (!(Array.isArray(parsed))) {
    return [];
  }
  const records = [] as GuidelineLineRecord[];
  for (let i = 1; i < parsed.length; i += 1) {
    {
      const block = parsed[i];
      if (!(Array.isArray(block)) || (block[0] !== "fact")) {
        continue;
      }
      for (let j = 1; j < block.length; j += 1) {
        {
          const fact = block[j];
          if (!(Array.isArray(fact)) || (fact[0] !== "guideline") || (fact.length < 8) || ((typeof fact[1]) !== "string")) {
            continue;
          }
          const id = fact[1] as string;
          const bodyQuote = fact[7];
          if (!(Array.isArray(bodyQuote)) || !(Array.isArray(bodyQuote[1]))) {
            continue;
          }
          const lines = bodyQuote[1] as readonly unknown[];
          for (let k = 0; k < lines.length; k += 1) {
            {
              const line = lines[k];
              if ((typeof line) === "string") {
                records.push({ "chars": line.length, "ref": `${id}[${k}]` });
              }
            }
          }
        }
      }
    }
  }
  return records;
};

export const collectDocsModelMergeSafetyAtoms = (repoRoot: string): readonly unknown[] => {
  const dir = join(repoRoot, "docs-model/repo");
  if (!(existsSync(dir))) {
    return [];
  }
  const files = ((readdirSync(dir)).filter(((f) => f.endsWith(".json")))).sort();
  const atoms = [] as unknown[];
  for (const file of files) {
    {
      const rel = `docs-model/repo/${file}`;
      const raw = readFileSync(join(dir, file), "utf8");
      const selfMerge = mergeDocsModelRepoJson(raw, raw, raw);
      const ok = selfMerge.ok && (selfMerge.merged === raw);
      atoms.push(["docs_model_merge_status", ["quote", rel], ok]);
      if (file === "guidelines.json") {
        for (const rec of measureGuidelineLineLengths(raw)) {
          {
            atoms.push(["guideline_line_length", ["quote", rec.ref], rec.chars]);
          }
        }
      }
    }
  }
  return atoms;
};

export const formatDocsModelMergeSafetyHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "docs-model-merge-unparseable") {
    return `ensure ${violation.subject} follows the canonical docs-model/repo/*.json Lion fact schema so mergeDocsModelRepoJson round-trips cleanly`;
  }
  if (violation.kind === "guideline-line-too-long") {
    return `split oversized bullet ${violation.subject} (${violation.detail}) into concise single-topic bullets in docs-model/repo/guidelines.json`;
  }
  return undefined;
};

export const docsModelMergeSafetyExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectDocsModelMergeSafetyAtoms(repoRoot)), "formatHint": formatDocsModelMergeSafetyHint, "name": "docs-model-merge-safety" };
