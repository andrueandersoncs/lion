/**
 * Modular policy collector enforcing Track 1 of Lion's Agent Decision
 * Documentation Protocol:
 * - Validates `.lion/decisions/*.json` schema invariants (including hard-blocking `origin: "incidental"`).
 * - Verifies every decision's verbatim `{ file, snippet }` anchor exists in the repository.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  type DecisionLedgerFile,
  type DecisionRecord,
  indexLionDatabaseFacts,
  type LionDatabaseResearchIndex,
  validateDecisionRecords,
  verifyResearchRefInIndex,
} from "../decision-schema.ts";
import type { PolicyExtensionSpec } from "./types.ts";

type CachedResearchDb =
  | { readonly index: LionDatabaseResearchIndex; readonly ok: true }
  | { readonly error: string; readonly ok: false };

const loadResearchDbIndex = (
  repoRoot: string,
  dbRelPath: string,
  cache: Map<string, CachedResearchDb>
): CachedResearchDb => {
  const existing = cache.get(dbRelPath);
  if (existing !== undefined) {
    return existing;
  }
  const abs = resolve(repoRoot, dbRelPath);
  const relCheck = relative(resolve(repoRoot), abs);
  let loaded: CachedResearchDb;
  if (relCheck.startsWith("..") || relCheck.length === 0) {
    loaded = {
      error: "research database path must stay inside the repository",
      ok: false,
    };
  } else if (existsSync(abs)) {
    try {
      const parsed = JSON.parse(readFileSync(abs, "utf8")) as unknown;
      const index = indexLionDatabaseFacts(parsed);
      loaded =
        index === null
          ? {
              error:
                'referenced file is not a valid Lion database (expected ["begin", ...] with relations/facts)',
              ok: false,
            }
          : { index, ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      loaded = { error: `JSON parse error: ${msg}`, ok: false };
    }
  } else {
    loaded = {
      error: "referenced Lion research database does not exist",
      ok: false,
    };
  }
  cache.set(dbRelPath, loaded);
  return loaded;
};

const isPopulatedResearchRef = (
  ref:
    | {
        readonly database?: unknown;
        readonly id?: unknown;
        readonly relation?: unknown;
      }
    | null
    | undefined
): ref is {
  readonly database: string;
  readonly id: string;
  readonly relation: string;
} =>
  typeof ref?.database === "string" &&
  ref.database.trim().length > 0 &&
  typeof ref?.relation === "string" &&
  ref.relation.trim().length > 0 &&
  typeof ref?.id === "string" &&
  ref.id.trim().length > 0;

const verifyDecisionResearchRefs = (
  repoRoot: string,
  allRecords: readonly DecisionRecord[],
  atoms: unknown[]
): void => {
  const dbCache = new Map<string, CachedResearchDb>();
  for (const record of allRecords) {
    if (record.status !== "active" || !Array.isArray(record.research_refs)) {
      continue;
    }
    for (const ref of record.research_refs) {
      if (!isPopulatedResearchRef(ref)) {
        continue;
      }
      const db = loadResearchDbIndex(repoRoot, ref.database.trim(), dbCache);
      if (!db.ok) {
        atoms.push([
          "decision_research_problem",
          ["quote", record.id],
          ["quote", ref.database],
          ["quote", db.error],
        ]);
        continue;
      }
      const err = verifyResearchRefInIndex(
        {
          database: ref.database.trim(),
          id: ref.id.trim(),
          relation: ref.relation.trim(),
        },
        db.index
      );
      if (err !== null) {
        atoms.push([
          "decision_research_problem",
          ["quote", record.id],
          ["quote", ref.database],
          ["quote", err],
        ]);
      }
    }
  }
};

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
    if (record.status !== "active" || !Array.isArray(record.anchors)) {
      continue;
    }
    for (const anchor of record.anchors) {
      if (
        typeof anchor?.file !== "string" ||
        anchor.file.trim().length === 0 ||
        typeof anchor?.snippet !== "string" ||
        anchor.snippet.trim().length === 0
      ) {
        continue;
      }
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
      } else if (content.includes(anchor.snippet)) {
        atoms.push([
          "evidence_anchor",
          ["quote", anchor.file],
          ["quote", anchor.snippet],
        ]);
        if (!anchor.file.startsWith("packages/factory/src/")) {
          continue;
        }
        atoms.push([
          "factory_limit_anchor",
          ["quote", anchor.file],
          ["quote", anchor.snippet],
        ]);
      } else {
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

  verifyDecisionResearchRefs(repoRoot, allRecords, atoms);

  return atoms;
};

export const decisionProtocolExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectDecisionProtocolAtoms(repoRoot),
  name: "decision-protocol",
};
