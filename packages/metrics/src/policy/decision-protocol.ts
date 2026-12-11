/**
 * Modular policy collector enforcing Track 1 of Lion's Agent Decision
 * Documentation Protocol:
 * - Validates `.lion/decisions/*.json` schema invariants (including hard-blocking `origin: "incidental"`).
 * - Verifies every decision's verbatim `{ file, snippet }` anchor exists in the repository.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type DecisionLedgerFile,
  type DecisionRecord,
  validateDecisionRecords,
} from "../decision-schema.ts";
import type { PolicyExtensionSpec } from "./types.ts";

/** Collects Datalog atoms for `.lion/decisions/*.json` schema and anchor checks. */
export const collectDecisionProtocolAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  const dir = join(repoRoot, ".lion", "decisions");
  if (!existsSync(dir)) {
    return atoms;
  }
  const files = readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const allRecords: DecisionRecord[] = [];
  for (const file of files) {
    const rel = `.lion/decisions/${file}`;
    try {
      const parsed = JSON.parse(
        readFileSync(join(dir, file), "utf8")
      ) as DecisionLedgerFile;
      if (!Array.isArray(parsed.decisions)) {
        atoms.push([
          "decision_schema_problem",
          ["quote", rel],
          ["quote", "missing decisions array"],
        ]);
        continue;
      }
      allRecords.push(...parsed.decisions);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      atoms.push([
        "decision_schema_problem",
        ["quote", rel],
        ["quote", `JSON parse error: ${msg}`],
      ]);
    }
  }

  for (const issue of validateDecisionRecords(allRecords)) {
    atoms.push([
      "decision_schema_problem",
      ["quote", issue.id],
      ["quote", issue.message],
    ]);
  }

  const fileContentCache = new Map<string, string | null>();
  for (const record of allRecords) {
    if (record.status !== "active") {
      continue;
    }
    for (const anchor of record.anchors) {
      let content = fileContentCache.get(anchor.file);
      if (content === undefined) {
        const abs = join(repoRoot, anchor.file);
        content = existsSync(abs) ? readFileSync(abs, "utf8") : null;
        fileContentCache.set(anchor.file, content);
      }
      if (content === null) {
        atoms.push([
          "decision_anchor_problem",
          ["quote", record.id],
          ["quote", anchor.file],
          ["quote", "anchored file does not exist"],
        ]);
      } else if (!content.includes(anchor.snippet)) {
        atoms.push([
          "decision_anchor_problem",
          ["quote", record.id],
          ["quote", anchor.file],
          [
            "quote",
            `verbatim snippet not found: ${anchor.snippet.slice(0, 60)}`,
          ],
        ]);
      }
    }
  }

  return atoms;
};

export const decisionProtocolExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectDecisionProtocolAtoms(repoRoot),
  name: "decision-protocol",
};
