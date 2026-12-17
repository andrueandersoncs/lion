/**
 * Lion-native documentation model loader and Datalog verifier. Loads
 * `docs-model/schema.json`, `docs-model/pages/**\/*.json`, and
 * `docs-model/repo/*.json` into a `@lionlang/core` `DatalogEngine`, asserts
 * live symbols and shipped releases from the repository, enforces all Diátaxis
 * and coverage invariants via Lion Datalog rules (`doc_violation`), and runs
 * `docs-model/render-repo.json` to compute `README.md`, `AGENTS.md`,
 * `CLAUDE.md`, and `guidelines/*.md`.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createFuel,
  DatalogEngine,
  defaultEnv,
  isDataVal,
  type JsonExpr,
  KernelState,
  type RuntimeVal,
  runEval,
  valFromJson,
  valToJson,
} from "@lionlang/core";
import { makeUiKernelBindings } from "@lionlang/ui/bindings";
import { isUiNode, type UiNode } from "@lionlang/ui/types";
import {
  type CodeSymbolFact,
  computeRepoStats,
  extractCodeSymbols,
  extractCoveredReleases,
  extractShippedReleases,
  loadProjectAgentInstructions,
} from "./docs-symbols.ts";
import { type BlogPost, loadBlogPosts } from "./render-blog.ts";

export {
  extractCliSubcommandsAst,
  extractCoveredReleases,
  extractHttpRoutesAst,
  extractMcpToolNamesAst,
} from "./docs-symbols.ts";

export interface DocQuadrant {
  readonly id: string;
  readonly label: string;
  readonly purpose: string;
  readonly serves: string;
  readonly sort_order: number;
  readonly title: string;
}

export interface DocBlock {
  readonly kind: string;
  readonly page_id: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly seq: number;
}

export interface DocPage {
  readonly blocks: readonly DocBlock[];
  readonly id: string;
  readonly quadrant: string;
  readonly sort_order: number;
  readonly summary: string;
  readonly title: string;
}

export interface DocViolation {
  readonly detail: string;
  readonly kind: string;
  readonly subject: string;
}

export interface RepoDocsOutput {
  readonly agents: string;
  readonly claude: string;
  readonly guidelines: readonly {
    readonly content: string;
    readonly path: string;
  }[];
  readonly readme: string;
}

export interface LoadedDocsModel {
  readonly blogPosts: readonly BlogPost[];
  readonly database: DatalogEngine;
  readonly pages: readonly DocPage[];
  readonly quadrants: readonly DocQuadrant[];
  readonly repo: RepoDocsOutput;
  readonly violations: readonly DocViolation[];
}

const DOCS_MODEL_FUEL = 5_000_000;

export const evalInDocsDb = (
  program: JsonExpr,
  database: DatalogEngine,
  extraBindings?: Readonly<Record<string, RuntimeVal>>
): unknown => {
  const env = defaultEnv();
  if (extraBindings !== undefined) {
    for (const [k, v] of Object.entries(extraBindings)) {
      env.set(k, v);
    }
  }
  const state = new KernelState({
    db: database,
    fuel: createFuel(DOCS_MODEL_FUEL),
  });
  const outcome = runEval(program, env, state);
  if (outcome.tag !== "ok") {
    throw new Error(
      outcome.tag === "err"
        ? outcome.error
        : `Docs model evaluation halted (${outcome.tag})`
    );
  }
  return isDataVal(outcome.value) ? valToJson(outcome.value) : outcome.value;
};

const runJsonFile = (filePath: string, database: DatalogEngine): unknown => {
  const program = JSON.parse(readFileSync(filePath, "utf8")) as JsonExpr;
  try {
    return evalInDocsDb(program, database);
  } catch (error) {
    throw new Error(
      `Failed while evaluating ${filePath}: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

const collectJsonFiles = (dir: string): string[] => {
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsonFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(full);
    }
  }
  return files;
};

const blockText = (block: DocBlock): string => {
  const p = block.payload;
  if (block.kind === "example" && typeof p.source === "string") {
    return p.source;
  }
  if (block.kind === "code" && typeof p.code === "string") {
    return p.code;
  }
  return JSON.stringify(p);
};

const referenceMatchesSymbol = (
  text: string,
  symbol: CodeSymbolFact
): boolean => {
  if (symbol.kind === "cli-subcommand") {
    return text.includes(`lion ${symbol.name}`);
  }
  if (symbol.kind === "mcp-tool" || symbol.kind === "http-route") {
    return text.includes(symbol.name);
  }
  return (
    text.includes(JSON.stringify(symbol.name)) ||
    text.includes(`\`${symbol.name}\``)
  );
};

const assertFact = (
  database: DatalogEngine,
  rel: string,
  args: readonly unknown[]
): void => {
  const res = database.assertFact(
    rel,
    args.map((a) => valFromJson(a))
  );
  if (res.tag !== "ok") {
    throw new Error(
      res.tag === "err" ? res.error : `Failed asserting ${rel} (${res.tag})`
    );
  }
};

const assertCoverageFacts = (
  database: DatalogEngine,
  pages: readonly DocPage[],
  symbols: readonly CodeSymbolFact[],
  releases: readonly (readonly [string, string])[]
): void => {
  for (const sym of symbols) {
    assertFact(database, "code_symbol", [sym.kind, sym.name]);
  }
  for (const [pkg, ver] of releases) {
    assertFact(database, "doc_release", [pkg, ver]);
  }
  const exampleChecked = symbols.filter(
    (s) => s.kind === "special-form" || s.kind === "stdlib-fn"
  );
  for (const page of pages) {
    for (const block of page.blocks) {
      if (
        block.kind !== "example" ||
        typeof block.payload.source !== "string"
      ) {
        continue;
      }
      const src = block.payload.source;
      const name =
        typeof block.payload.name === "string"
          ? block.payload.name
          : `block-${block.seq}`;
      for (const sym of exampleChecked) {
        if (src.includes(JSON.stringify(sym.name))) {
          assertFact(database, "example_mentions", [page.id, name, sym.name]);
        }
      }
    }
    if (page.quadrant === "reference") {
      const combined = page.blocks.map(blockText).join("\n");
      for (const sym of symbols) {
        if (referenceMatchesSymbol(combined, sym)) {
          assertFact(database, "reference_mentions", [page.id, sym.name]);
        }
      }
    }
  }
  const releasesPage = pages.find((p) => p.id === "releases");
  for (const [pkg, ver] of extractCoveredReleases(releasesPage)) {
    assertFact(database, "doc_release_covered", [pkg, ver]);
  }
};

export const checkDocsModelViolations = (
  database: DatalogEngine
): readonly DocViolation[] => {
  const snap = database.evaluateWFS();
  const matches = database.query(
    {
      rel: "doc_violation",
      args: [
        { tag: "var", name: "?kind" },
        { tag: "var", name: "?subject" },
        { tag: "var", name: "?detail" },
      ],
    },
    snap
  );
  return matches.map((m) => ({
    kind: String(valToJson(m.get("?kind") ?? { tag: "str", value: "" })),
    subject: String(valToJson(m.get("?subject") ?? { tag: "str", value: "" })),
    detail: String(valToJson(m.get("?detail") ?? { tag: "str", value: "" })),
  }));
};

export const evaluateUiBlock = (
  program: unknown,
  database: DatalogEngine
): UiNode => {
  const text = JSON.stringify(program);
  const readsDocsDb =
    text.includes('"doc_page"') ||
    text.includes('"doc_block"') ||
    text.includes('"diataxis_quadrant"');
  const targetDb = readsDocsDb ? database.clone() : new DatalogEngine();
  const result = evalInDocsDb(
    program as JsonExpr,
    targetDb,
    makeUiKernelBindings()
  );
  if (!isUiNode(result)) {
    throw new Error(
      `A "ui" doc_block must evaluate to a @lionlang/ui node, but got ${JSON.stringify(result)}.`
    );
  }
  return result;
};

const queryRows = (
  database: DatalogEngine,
  rel: string,
  cols: readonly string[],
  snap = database.evaluateWFS()
): readonly Record<string, unknown>[] => {
  const matches = database.query(
    {
      rel,
      args: cols.map((c) => ({ tag: "var" as const, name: `?${c}` })),
    },
    snap
  );
  return matches.map((m) => {
    const row: Record<string, unknown> = {};
    for (const c of cols) {
      const val = m.get(`?${c}`);
      row[c] = val === undefined ? null : valToJson(val);
    }
    return row;
  });
};

export const loadDocsModel = (repoRoot: string): LoadedDocsModel => {
  const modelDir = join(repoRoot, "docs-model");
  const database = new DatalogEngine();
  runJsonFile(join(modelDir, "schema.json"), database);
  for (const folder of ["pages", "repo"]) {
    for (const file of collectJsonFiles(join(modelDir, folder))) {
      runJsonFile(file, database);
    }
  }
  const baseSnap = database.evaluateWFS();
  const quadrants = (
    queryRows(
      database,
      "diataxis_quadrant",
      ["id", "title", "label", "purpose", "serves", "sort_order"],
      baseSnap
    ) as unknown as DocQuadrant[]
  ).sort((a, b) => a.sort_order - b.sort_order);

  const rawPages = queryRows(
    database,
    "doc_page",
    ["id", "quadrant", "sort_order", "title", "summary"],
    baseSnap
  ) as unknown as Omit<DocPage, "blocks">[];

  const rawBlocks = queryRows(
    database,
    "doc_block",
    ["page_id", "seq", "kind", "payload"],
    baseSnap
  ) as unknown as DocBlock[];

  const blocksByPage = new Map<string, DocBlock[]>();
  for (const block of rawBlocks) {
    const list = blocksByPage.get(block.page_id) ?? [];
    list.push(block);
    blocksByPage.set(block.page_id, list);
  }
  const quadrantRank = new Map<string, number>([["overview", 0]]);
  for (const q of quadrants) {
    quadrantRank.set(q.id, q.sort_order);
  }
  const pages = [...rawPages]
    .sort((a, b) => {
      const qa = quadrantRank.get(a.quadrant) ?? 99;
      const qb = quadrantRank.get(b.quadrant) ?? 99;
      return qa === qb ? a.sort_order - b.sort_order : qa - qb;
    })
    .map((page) => ({
      ...page,
      blocks: (blocksByPage.get(page.id) ?? []).sort((a, b) => a.seq - b.seq),
    }));

  const rules = loadProjectAgentInstructions(repoRoot);
  for (const [key, value] of computeRepoStats(repoRoot)) {
    assertFact(database, "repo_stat", [key, value]);
  }
  assertFact(database, "agents_config", ["project_instructions", rules]);

  // Render repo docs before asserting thousands of coverage facts so queries stay instant.
  const repoDb = new DatalogEngine();
  runJsonFile(join(modelDir, "schema.json"), repoDb);
  for (const file of collectJsonFiles(join(modelDir, "repo"))) {
    runJsonFile(file, repoDb);
  }
  for (const [key, value] of computeRepoStats(repoRoot)) {
    assertFact(repoDb, "repo_stat", [key, value]);
  }
  assertFact(repoDb, "agents_config", ["project_instructions", rules]);
  const repo = runJsonFile(
    join(modelDir, "render-repo.json"),
    repoDb
  ) as RepoDocsOutput;

  // Keep a lightweight docs-only database for UI metric blocks (`overview.json`).
  const uiDb = database.clone();

  const symbols = extractCodeSymbols(repoRoot);
  const releases = extractShippedReleases(repoRoot);
  assertCoverageFacts(database, pages, symbols, releases);

  const blogPosts = loadBlogPosts(modelDir, database);
  const violations = checkDocsModelViolations(database);

  return { blogPosts, database: uiDb, pages, quadrants, repo, violations };
};
