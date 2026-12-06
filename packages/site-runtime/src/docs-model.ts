// Generated from specs/site-runtime/docs-model.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion-native documentation model loader and Datalog verifier. Loads `docs-model/schema.json`, `docs-model/pages/**\/*.json`, and `docs-model/repo/*.json` into a Lion `LogicDatabase`, asserts live symbols and shipped releases from the repository, enforces all Diátaxis and coverage invariants via Lion Datalog rules (`doc_violation`), and runs `docs-model/render-repo.json` to compute `README.md`, `AGENTS.md`, `CLAUDE.md`, and `guidelines/*.md`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { FORM_OPTION_NAMES } from "@lionlang/core/logic/query-options";
import { stdlib } from "@lionlang/core/modules";
import { SPECIAL_FORM_NAMES } from "@lionlang/core/schemas/evaluation";
import { makeUiBindings } from "@lionlang/ui";
import { isUiNode, type UiNode } from "@lionlang/ui/types";
import { Effect } from "effect";
import { type BlogPost, loadBlogPosts } from "./render-blog.ts";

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
  readonly database: LogicDatabase;
  readonly pages: readonly DocPage[];
  readonly quadrants: readonly DocQuadrant[];
  readonly repo: RepoDocsOutput;
  readonly violations: readonly DocViolation[];
}

interface CodeSymbolFact {
  readonly kind: string;
  readonly name: string;
}

const CLI_CMD_RE = /Command\.make\(\s*"([a-z][a-z0-9-]*)"/g;

const MCP_TOOL_RE = /name:\s*"(lion_[a-z_]+)"/g;

const HTTP_ROUTE_RE = /(?:case\s+|pathname\s*===\s*)"(\/v1\/[a-z0-9/-]+)"/g;

const DATA_RELEASE_RE = /data-release="([^"]+)"/g;

const DATA_CLI_RELEASE_RE = /data-cli-release="([^"]+)"/g;

const runJsonFile = async (filePath: string, database: LogicDatabase): Promise<unknown> => {
  const program = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  return await Effect.runPromise(run(program, stdlib, { database }));
};

const collectJsonFiles = (dir: string): string[] => {
  const entries = (readdirSync(dir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)));
  const files = [] as string[];
  for (const entry of entries) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          files.push(...(collectJsonFiles(full)));
        }
      } else if (entry.isFile() && entry.name.endsWith(".json")) {
        {
          files.push(full);
        }
      }
    }
  }
  return files;
};

const extractCodeSymbols = (repoRoot: string): readonly CodeSymbolFact[] => {
  const facts = [] as CodeSymbolFact[];
  for (const name of SPECIAL_FORM_NAMES) {
    {
      facts.push({ "kind": "special-form", name });
    }
  }
  for (const name of Object.keys(stdlib)) {
    {
      if (name.includes("/") && !(name.endsWith("/symbol"))) {
        {
          facts.push({ "kind": "stdlib-fn", name });
        }
      }
    }
  }
  for (const name of FORM_OPTION_NAMES) {
    {
      facts.push({ "kind": "form-option", name });
    }
  }
  const cliIndex = readFileSync(join(repoRoot, "packages/cli/src/index.ts"), "utf8");
  const cliMcp = readFileSync(join(repoRoot, "packages/cli/src/mcp.ts"), "utf8");
  const cliServer = readFileSync(join(repoRoot, "packages/cli/src/server.ts"), "utf8");
  const subcommands = new Set((([...(cliIndex.matchAll(CLI_CMD_RE))]).map(((m) => m[1] ?? ""))).filter(((name) => (((name !== "") && (name !== "lion")) && (name !== "export")) && (name !== "import"))));
  for (const name of subcommands) {
    {
      facts.push({ "kind": "cli-subcommand", name });
    }
  }
  for (const name of new Set((([...(cliMcp.matchAll(MCP_TOOL_RE))]).map(((m) => m[1] ?? ""))).filter(Boolean))) {
    {
      facts.push({ "kind": "mcp-tool", name });
    }
  }
  for (const name of new Set((([...(cliServer.matchAll(HTTP_ROUTE_RE))]).map(((m) => m[1] ?? ""))).filter(Boolean))) {
    {
      facts.push({ "kind": "http-route", name });
    }
  }
  return facts;
};

const readPkgVersion = (repoRoot: string, pkg: string): string =>
  ((JSON.parse(readFileSync(join(repoRoot, "packages", pkg, "package.json"), "utf8")) as { version: string })).version;

const extractShippedReleases = (repoRoot: string): readonly (readonly [pkg: string, version: string])[] => {
  const seen = new Set<string>();
  const out = [] as [string, string][];
  const add = (pkg: string, ver: string) => {
  const key = `${pkg}@${ver}`;
  if (!(seen.has(key))) {
    {
      seen.add(key);
      out.push([pkg, ver]);
    }
  }
};
  add("@lionlang/core", readPkgVersion(repoRoot, "core"));
  add("@lionlang/cli", readPkgVersion(repoRoot, "cli"));
  const relDir = join(repoRoot, "history/releases");
  for (const file of (readdirSync(relDir)).filter(((f) => f.endsWith(".json")))) {
    {
      const parsed = JSON.parse(readFileSync(join(relDir, file), "utf8")) as {
      readonly ships?: readonly {
        readonly name?: string;
        readonly version?: string;
      }[];
    };
      for (const item of parsed.ships ?? []) {
        {
          if (((item.name === "@lionlang/core") || (item.name === "@lionlang/cli")) && item.version) {
            {
              add(item.name, item.version);
            }
          }
        }
      }
    }
  }
  return out;
};

const addCsvVersions = (raw: string, pkg: string, target: Set<string>, out: [string, string][]) => {
  for (const v of ((raw.split(",")).map(((s) => s.trim()))).filter(Boolean)) {
    {
      const key = `${pkg}@${v}`;
      if (!(target.has(key))) {
        {
          target.add(key);
          out.push([pkg, v]);
        }
      }
    }
  }
};

const collectUiReleaseTags = (node: unknown, cores: string[], clis: string[]): void => {
  if (Array.isArray(node)) {
    {
      for (const item of node) {
        collectUiReleaseTags(item, cores, clis);
      }
      return;
    }
  }
  if (((typeof node) !== "object") || (node === null)) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if ((typeof rec.release) === "string") {
    cores.push(rec.release);
  }
  if ((typeof rec.cliRelease) === "string") {
    clis.push(rec.cliRelease);
  }
  for (const val of Object.values(rec)) {
    collectUiReleaseTags(val, cores, clis);
  }
};

const extractCoveredReleases = (releasesPage: DocPage | undefined): readonly (readonly [pkg: string, version: string])[] => {
  if (!(releasesPage)) {
    return [];
  }
  const seen = new Set("string");
  const out = [] as [string, string][];
  let pendingCore = [] as string[];
  let pendingCli = [] as string[];
  for (const block of releasesPage.blocks) {
    {
      if ((block.kind === "html") && ((typeof block.payload.html) === "string")) {
        {
          const html = block.payload.html;
          const cores = ([...(html.matchAll(DATA_RELEASE_RE))]).map(((m) => m[1] ?? ""));
          const clis = ([...(html.matchAll(DATA_CLI_RELEASE_RE))]).map(((m) => m[1] ?? ""));
          if ((cores.length > 0) || (clis.length > 0)) {
            {
              pendingCore = cores;
              pendingCli = clis;
            }
          }
        }
      } else if (block.kind === "ui") {
        {
          const cores = [] as string[];
          const clis = [] as string[];
          collectUiReleaseTags(block.payload.program, cores, clis);
          if ((cores.length > 0) || (clis.length > 0)) {
            {
              pendingCore = cores;
              pendingCli = clis;
            }
          }
        }
      } else if (block.kind === "example") {
        {
          for (const raw of pendingCore) {
            addCsvVersions(raw, "@lionlang/core", seen, out);
          }
          for (const raw of pendingCli) {
            addCsvVersions(raw, "@lionlang/cli", seen, out);
          }
        }
      }
    }
  }
  return out;
};

const blockText = (block: DocBlock): string => {
  const p = block.payload;
  if ((block.kind === "html") && ((typeof p.html) === "string")) {
    {
      return p.html;
    }
  }
  if ((block.kind === "example") && ((typeof p.source) === "string")) {
    {
      return p.source;
    }
  }
  if ((block.kind === "code") && ((typeof p.code) === "string")) {
    {
      return p.code;
    }
  }
  return JSON.stringify(p);
};

const referenceMatchesSymbol = (text: string, symbol: CodeSymbolFact): boolean => {
  if (symbol.kind === "cli-subcommand") {
    {
      return text.includes(`lion ${symbol.name}`);
    }
  }
  if ((symbol.kind === "mcp-tool") || (symbol.kind === "http-route")) {
    {
      return text.includes(symbol.name);
    }
  }
  return ((text.includes(JSON.stringify(symbol.name)) || text.includes(`>${symbol.name}<`)) || text.includes(`data-entry="${symbol.name}"`)) || text.includes(`\`${symbol.name}\``);
};

const collectExampleMentionFacts = (page: DocPage, symbols: readonly CodeSymbolFact[], factForms: unknown[]) => {
  for (const block of page.blocks) {
    {
      if ((block.kind !== "example") || ((typeof block.payload.source) !== "string")) {
        {
          continue;
        }
      }
      const src = block.payload.source;
      const name = (typeof block.payload.name) === "string" ? block.payload.name : `block-${block.seq}`;
      for (const sym of symbols) {
        {
          if (src.includes(JSON.stringify(sym.name))) {
            {
              factForms.push(["example_mentions", ["quote", page.id], ["quote", name], ["quote", sym.name]]);
            }
          }
        }
      }
    }
  }
};

const collectReferenceMentionFacts = (page: DocPage, symbols: readonly CodeSymbolFact[], factForms: unknown[]) => {
  if (page.quadrant !== "reference") {
    {
      return;
    }
  }
  const combined = (page.blocks.map(blockText)).join("\n");
  for (const sym of symbols) {
    {
      if (referenceMatchesSymbol(combined, sym)) {
        {
          factForms.push(["reference_mentions", ["quote", page.id], ["quote", sym.name]]);
        }
      }
    }
  }
};

const countNonTestTsFiles = (dir: string): number => {
  if (!(existsSync(dir))) {
    {
      return 0;
    }
  }
  let count = 0;
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          if (((entry.name === "tests") || (entry.name === "node_modules")) || (entry.name === "dist")) {
            {
              continue;
            }
          }
          count += countNonTestTsFiles(full);
        }
      } else if (((entry.isFile() && entry.name.endsWith(".ts")) && !(entry.name.endsWith(".test.ts"))) && !(entry.name.endsWith(".d.ts"))) {
        {
          count += 1;
        }
      }
    }
  }
  return count;
};

const computeRepoStats = (repoRoot: string): readonly (readonly [key: string, value: string])[] => {
  const specsDir = join(repoRoot, "specs");
  const coreSrcDir = join(repoRoot, "packages/core/src");
  const specFiles = existsSync(specsDir) ? (collectJsonFiles(specsDir)).filter(((f) => f.endsWith(".lion.json"))) : [];
  let coreGenerated = 0;
  for (const specFile of specFiles) {
    {
      try {
        {
          const parsed = JSON.parse(readFileSync(specFile, "utf8")) as {
        readonly target?: unknown;
      };
          if (((typeof parsed.target) === "string") && parsed.target.startsWith("packages/core/src/")) {
            {
              coreGenerated += 1;
            }
          }
        }
      } catch (_err) {
        {

        }
      }
    }
  }
  const coreTotal = countNonTestTsFiles(coreSrcDir);
  const coreHost = Math.max(0, (coreTotal - coreGenerated));
  const summary = coreTotal > 0 ? `${coreGenerated} of its ${coreTotal} non-test files are generated from declarative Lion specs in \`specs/*.lion.json\` by Lion's self-hosted compiler (\`bun run extract\`) above a ${coreHost}-file TypeScript host boundary (${specFiles.length} specs repo-wide)` : "its core modules are generated from declarative Lion specs in `specs/*.lion.json` by Lion's self-hosted compiler (`bun run extract`) above a thin TypeScript host boundary";
  return [["core_spec_generated", String(coreGenerated)], ["core_total_files", String(coreTotal)], ["core_host_boundary", String(coreHost)], ["total_specs", String(specFiles.length)], ["core_spec_summary", summary]];
};

const assertCoverageFacts = async (database: LogicDatabase, pages: readonly DocPage[], symbols: readonly CodeSymbolFact[], releases: readonly (readonly [string, string])[]): Promise<void> => {
  const factForms = [...(symbols.map(((sym) => ["code_symbol", ["quote", sym.kind], ["quote", sym.name]]))), ...(releases.map(((__p0) => {
  const pkg = __p0[0];
  const ver = __p0[1];
  return ["doc_release", ["quote", pkg], ["quote", ver]];
})))];
  const exampleChecked = symbols.filter(((s) => ((s.kind === "special-form") || (s.kind === "stdlib-fn")) || (s.kind === "form-option")));
  for (const page of pages) {
    {
      collectExampleMentionFacts(page, exampleChecked, factForms);
      collectReferenceMentionFacts(page, symbols, factForms);
    }
  }
  const releasesPage = pages.find(((p) => p.id === "releases"));
  for (const __item0 of extractCoveredReleases(releasesPage)) {
    {
      const pkg = __item0[0];
      const ver = __item0[1];
      factForms.push(["doc_release_covered", ["quote", pkg], ["quote", ver]]);
    }
  }
  if (factForms.length > 0) {
    {
      await Effect.runPromise(run(["fact", ...(factForms)], stdlib, { database }));
    }
  }
};

export const checkDocsModelViolations = async (database: LogicDatabase): Promise<readonly DocViolation[]> => {
  const rows = (await Effect.runPromise(run(["find", { "detail": "?detail", "kind": "?kind", "subject": "?subject" }, ["doc_violation", "?kind", "?subject", "?detail"]], stdlib, { database }))) as DocViolation[];
  return rows;
};

export const evaluateUiBlock = async (program: unknown, database: LogicDatabase): Promise<UiNode> => {
  const env = { ...(stdlib), ...(makeUiBindings()) };
  const result = await Effect.runPromise(run(program, env, { database }));
  if (!(isUiNode(result))) {
    {
      throw new Error(`A "ui" doc_block must evaluate to a @lionlang/ui node, but got ${JSON.stringify(result)}.`);
    }
  }
  return result;
};

export const loadDocsModel = async (repoRoot: string): Promise<LoadedDocsModel> => {
  const modelDir = join(repoRoot, "docs-model");
  const database = new LogicDatabase();
  await runJsonFile(join(modelDir, "schema.json"), database);
  for (const file of collectJsonFiles(join(modelDir, "pages"))) {
    {
      await runJsonFile(file, database);
    }
  }
  for (const file of collectJsonFiles(join(modelDir, "repo"))) {
    {
      await runJsonFile(file, database);
    }
  }
  const quadrants = (await Effect.runPromise(run(["query", ["diataxis_quadrant", "?id", "?title", "?label", "?purpose", "?serves", "?sort_order"], { "order": "sort_order" }], stdlib, { database }))) as DocQuadrant[];
  const rawPages = (await Effect.runPromise(run(["query", ["doc_page", "?id", "?quadrant", "?sort_order", "?title", "?summary"]], stdlib, { database }))) as Omit<DocPage, "blocks">[];
  const rawBlocks = (await Effect.runPromise(run(["query", ["doc_block", "?page_id", "?seq", "?kind", "?payload"], { "order": "seq" }], stdlib, { database }))) as DocBlock[];
  const blocksByPage = new Map<string, DocBlock[]>();
  for (const block of rawBlocks) {
    {
      const list = blocksByPage.get(block.page_id) ?? [];
      list.push(block);
      blocksByPage.set(block.page_id, list);
    }
  }
  const quadrantRank = new Map<string, number>([["overview", 0]]);
  for (const q of quadrants) {
    {
      quadrantRank.set(q.id, q.sort_order);
    }
  }
  const pages = (([...(rawPages)]).sort(((a, b) => {
  const qa = quadrantRank.get(a.quadrant) ?? 99;
  const qb = quadrantRank.get(b.quadrant) ?? 99;
  return qa === qb ? (a.sort_order - b.sort_order) : (qa - qb);
}))).map(((page) => ({ ...(page), "blocks": ((blocksByPage.get(page.id) ?? [])).sort(((a, b) => a.seq - b.seq)) })));
  const symbols = extractCodeSymbols(repoRoot);
  const releases = extractShippedReleases(repoRoot);
  await assertCoverageFacts(database, pages, symbols, releases);
  const repoStats = computeRepoStats(repoRoot);
  if ((repoStats.length > 0) && database.relations.has("repo_stat")) {
    {
      await Effect.runPromise(run(["fact", ...(repoStats.map(((__p0) => {
  const k = __p0[0];
  const v = __p0[1];
  return ["repo_stat", ["quote", k], ["quote", v]];
})))], stdlib, { database }));
    }
  }
  const blogPosts = await loadBlogPosts(modelDir, database);
  const violations = await checkDocsModelViolations(database);
  const repo = (await runJsonFile(join(modelDir, "render-repo.json"), database)) as RepoDocsOutput;
  return { blogPosts, database, pages, quadrants, repo, violations };
};
