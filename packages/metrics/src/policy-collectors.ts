/**
 * Repository static-analysis fact collectors extracted from metrics/policy.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
  createSourceFile,
  type ExportDeclaration,
  type ImportClause,
  isExportDeclaration,
  isImportDeclaration,
  isNamedExports,
  isNamedImports,
  isStringLiteral,
  ScriptKind,
  ScriptTarget,
} from "typescript";
import { parseJsonWithTrailingCommas } from "./affected-root-scope.ts";
import { measureSource } from "./code.ts";
import {
  ARTIFACT_OUTPUT_FILES,
  ARTIFACT_OUTPUT_PREFIXES,
  DOCS_OUTPUT_FILES,
  DOCS_OUTPUT_PREFIXES,
  HISTORY_OUTPUT_FILES,
} from "./generated-paths.ts";
import { SEMANTIC_UNION_MERGERS } from "./merge-driver.ts";
import { planMutationReanchors } from "./mutation.ts";
import { MUTATIONS } from "./mutations.ts";
import type {
  FileImportFact,
  GitattributeMergeFact,
  GuaranteeErrorFact,
  GuaranteeLimitFact,
  HardestFunctionFact,
  ModuleImport,
  MutationCatalogFact,
  RawTestTimeoutFact,
  RawWallClockAssertionFact,
  RuntimeImportFact,
  ScopeOwnerOverlapFact,
  SourceFileFact,
  SpecModuleFact,
  SpecTheoremFact,
  SpecTotalsFact,
  VersionSourceFact,
  WorkspaceDepRangeFact,
  WorkspacePackageFact,
} from "./policy.ts";
import {
  findNumericTimeoutProperties,
  walkTestFiles,
} from "./policy-ast-helpers.ts";
import {
  isCliSubcommandName,
  readTextOrEmpty as readIfExists,
} from "./repo-helpers.ts";
import { parseGitattributesEntries } from "./repo-scan-context.ts";
import type { Source } from "./sources.ts";
import { listSpecFilesRecursive } from "./spec-manifest.ts";
import { messagesIn } from "./vocabulary.ts";

interface PkgJson {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly name?: string;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly private?: boolean;
  readonly version?: string;
}

interface RawSpecJson {
  readonly functions?: readonly {
    readonly name: string;
    readonly runtimeOnly?: boolean;
  }[];
  readonly imports?: readonly {
    readonly lionAliases?: Readonly<Record<string, string>>;
    readonly names?: readonly unknown[];
  }[];
  readonly theorems?: readonly {
    readonly goal?: unknown;
    readonly name: string;
    readonly spec?: unknown;
  }[];
  readonly tier?: unknown;
}

interface JsonScanCursor {
  i: number;
  readonly text: string;
}

const CLI_VERSION_RE = /export\s+const\s+VERSION\s*=\s*"([^"]+)"/;

const MCP_VERSION_RE = /version:\s*"([^"]+)"/;

const TAKES_BLOCK_RE = /const\s+TAKES\b[\s\S]*?=\s*\{([\s\S]*?)\n\};/;

const TAKES_KEY_RE = /"([^"]+)":\s*\[/g;

const CLI_CMD_RE = /Command\.make\(\s*"([a-z][a-z0-9-]*)"/g;

const MCP_TOOL_RE = /"?name"?:\s*"(lion_[a-z_]+)"/g;

const HTTP_ROUTE_RE = /(?:case\s+|pathname\s*===\s*)"(\/v1\/[a-z0-9/-]+)"/g;

const DEFAULT_CONST_RE =
  /export\s+const\s+(DEFAULT_[A-Z0-9_]+)\s*=\s*([0-9_]+(?:\s*\*\s*[0-9_]+)*)\s*;/g;

const ERROR_CODES_BLOCK_RE =
  /export\s+const\s+ERROR_CODES\s*=\s*\{([\s\S]*?)\}\s*as\s+const/;

const ERROR_CODE_ENTRY_RE =
  /code:\s*"([a-z0-9_]+)"[\s\S]*?retryable:\s*(true|false)[\s\S]*?status:\s*(\d+)/g;

const DEP_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

const RAW_TIMEOUT_MIN_MS = 15_000;

const TRAILING_SLASH_RE = /\/+$/;

const RAW_WALL_CLOCK_RE =
  /expect\(\s*(?:performance|Date)\.now\(\)\s*-\s*[^)]+\)\s*\.toBeLessThan(?:OrEqual)?\(\s*\d[\d_]*(?:\.\d+)?\s*\)/g;

const LINE_COMMENT_RE = /^\s*\/\//;

const GENERATOR_FOREIGN_OUTPUTS: Readonly<Record<string, readonly string[]>> = {
  "packages/site-runtime: bun run build-artifacts.ts --check": [
    ...HISTORY_OUTPUT_FILES,
    ...DOCS_OUTPUT_FILES,
    ...DOCS_OUTPUT_PREFIXES,
  ],
  "packages/site-runtime: bun run build-docs.ts --check": [
    ...HISTORY_OUTPUT_FILES,
    ...ARTIFACT_OUTPUT_FILES,
    ...ARTIFACT_OUTPUT_PREFIXES,
  ],
};

const WHITESPACE_RE = /\s/;

const isImportClauseTypeOnly = (clause: ImportClause | undefined): boolean => {
  if (clause === undefined) {
    return false;
  }
  if (clause.isTypeOnly) {
    return true;
  }
  if (
    clause.name === undefined &&
    clause.namedBindings !== undefined &&
    isNamedImports(clause.namedBindings) &&
    clause.namedBindings.elements.length > 0
  ) {
    return clause.namedBindings.elements.every((el) => el.isTypeOnly);
  }
  return false;
};

const isExportDeclTypeOnly = (stmt: ExportDeclaration): boolean => {
  if (stmt.isTypeOnly) {
    return true;
  }
  if (
    stmt.exportClause !== undefined &&
    isNamedExports(stmt.exportClause) &&
    stmt.exportClause.elements.length > 0
  ) {
    return stmt.exportClause.elements.every((el) => el.isTypeOnly);
  }
  return false;
};

export const extractModuleImports = (
  source: string,
  fileName = "module.ts"
): readonly ModuleImport[] => {
  const scriptKind = fileName.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS;
  const sf = createSourceFile(
    fileName,
    source,
    ScriptTarget.Latest,
    false,
    scriptKind
  );
  const imports = [] as ModuleImport[];
  for (const stmt of sf.statements) {
    if (isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier)) {
      imports.push({
        isTypeOnly: isImportClauseTypeOnly(stmt.importClause),
        specifier: stmt.moduleSpecifier.text,
      });
    } else if (
      isExportDeclaration(stmt) &&
      stmt.moduleSpecifier !== undefined &&
      isStringLiteral(stmt.moduleSpecifier)
    ) {
      imports.push({
        isTypeOnly: isExportDeclTypeOnly(stmt),
        specifier: stmt.moduleSpecifier.text,
      });
    }
  }
  return imports;
};

export const readJsonFile = <T>(filePath: string): T =>
  JSON.parse(readFileSync(filePath, "utf8")) as T;

const walkTsFiles = (dir: string, out: string[] = []): string[] => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name !== "node_modules" &&
        entry.name !== "dist" &&
        entry.name !== ".tanstack"
      ) {
        walkTsFiles(full, out);
      }
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
};

const targetLayerOf = (
  repoRoot: string,
  fileRel: string,
  target: string
): string => {
  if (target.startsWith("@/")) {
    return target.slice(2).split("/")[0] ?? "external";
  }
  if (target.startsWith(".") && fileRel.startsWith("packages/core/src/")) {
    const resolved = relative(
      join(repoRoot, "packages/core/src"),
      resolve(dirname(join(repoRoot, fileRel)), target)
    );
    if (!resolved.startsWith("..")) {
      return resolved.split("/")[0] ?? "external";
    }
  }
  return "external";
};

export const extractTakesKeys = (repoRoot: string): string[] => {
  const arityPath = join(
    repoRoot,
    "packages/core/src/modules/tests/arity.test.ts"
  );
  if (!existsSync(arityPath)) {
    return [];
  }
  const source = readFileSync(arityPath, "utf8");
  const block =
    (TAKES_BLOCK_RE.exec(source) ??
      ([] as readonly (string | undefined)[]))[1] ?? "";
  const keys = [] as string[];
  for (const match of block.matchAll(TAKES_KEY_RE)) {
    if ((match ?? ([] as readonly (string | undefined)[]))[1] !== undefined) {
      keys.push((match ?? ([] as readonly (string | undefined)[]))[1] ?? "");
    }
  }
  return keys;
};

const collectDepNames = (pkg: PkgJson): string[] => {
  const names = [] as string[];
  for (const depMap of [
    pkg.dependencies,
    pkg.devDependencies,
    pkg.peerDependencies,
  ]) {
    names.push(...Object.keys(depMap ?? {}));
  }
  return names;
};

const collectCoreExportKeys = (pkg: PkgJson): string[] =>
  pkg.exports
    ? Object.keys(pkg.exports).filter((key) => key !== "./package.json")
    : [];

export const collectWorkspacePackageData = (repoRoot: string) => {
  const packagesDir = join(repoRoot, "packages");
  const workspacePkgs = [] as WorkspacePackageFact[];
  const rawDeps = [] as [string, string][];
  const versionSources = [] as VersionSourceFact[];
  const coreExports = [] as string[];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    const pkgPath = join(packagesDir, entry.name, "package.json");
    if (!(entry.isDirectory() && existsSync(pkgPath))) {
      continue;
    }
    const pkg = readJsonFile<PkgJson>(pkgPath);
    const name = pkg.name ?? entry.name;
    const version = pkg.version ?? "0.0.0";
    workspacePkgs.push({
      dir: `packages/${entry.name}`,
      isPublic: pkg.private !== true,
      name,
      version,
    });
    versionSources.push({
      pkg: name,
      source: `packages/${entry.name}/package.json`,
      version,
    });
    for (const depName of collectDepNames(pkg)) {
      rawDeps.push([name, depName]);
    }
    if (name === "@lionlang/core") {
      coreExports.push(...collectCoreExportKeys(pkg));
    }
  }
  const pkgNames = new Set(workspacePkgs.map((p) => p.name));
  const workspaceDeps = rawDeps.filter((__p0) => {
    const to = __p0[1];
    return pkgNames.has(to);
  });
  return { coreExports, versionSources, workspaceDeps, workspacePkgs };
};

export const collectCliVersionSources = (
  repoRoot: string
): VersionSourceFact[] => {
  const out = [] as VersionSourceFact[];
  const checks = [
    ["packages/cli/src/index.ts", CLI_VERSION_RE],
    ["packages/cli/src/mcp.ts", MCP_VERSION_RE],
  ];
  for (const __item0 of checks) {
    const relPath = __item0[0] as string;
    const pattern = __item0[1] as RegExp;
    const absPath = join(repoRoot, relPath);
    if (!existsSync(absPath)) {
      continue;
    }
    const match = pattern.exec(readFileSync(absPath, "utf8"));
    if ((match ?? ([] as readonly (string | undefined)[]))[1] ?? "") {
      out.push({
        pkg: "@lionlang/cli",
        source: relPath,
        version: (match ?? ([] as readonly (string | undefined)[]))[1] ?? "",
      });
    }
  }
  return out;
};

export const collectReadMessages = (repoRoot: string): string[] => {
  const rulesPath = join(repoRoot, "packages/metrics/src/message-rules.json");
  if (!existsSync(rulesPath)) {
    return [];
  }
  const program = readJsonFile<unknown[]>(rulesPath);
  const readSet = new Set<string>();
  for (const form of program) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (let i = 1; i < form.length; i += 1) {
      const atom = form[i];
      if (
        Array.isArray(atom) &&
        atom[0] === "reads" &&
        Array.isArray(atom[1]) &&
        atom[1][0] === "quote" &&
        typeof atom[1][1] === "string"
      ) {
        readSet.add(atom[1][1]);
      }
    }
  }
  return [...readSet];
};

const isRuntimeCycleCandidate = (rel: string): boolean =>
  (rel.endsWith(".ts") || rel.endsWith(".tsx")) &&
  !rel.includes("/tests/") &&
  !rel.endsWith(".test.ts") &&
  !rel.endsWith(".test.tsx") &&
  !rel.endsWith(".d.ts") &&
  !rel.endsWith(".gen.ts");

const resolveRelativeTsModule = (
  fromAbs: string,
  spec: string
): string | undefined => {
  const stripped = spec.endsWith(".js") ? spec.slice(0, -3) : spec;
  const base = resolve(dirname(fromAbs), stripped);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ];
  return candidates.find(
    (candidate) =>
      existsSync(candidate) &&
      !candidate.endsWith(".gen.ts") &&
      !candidate.endsWith(".d.ts")
  );
};

const collectFileRuntimeImports = (
  repoRoot: string,
  absPath: string,
  rel: string
): RuntimeImportFact[] => {
  const text = readFileSync(absPath, "utf8");
  const seen = new Set<string>();
  const edges = [] as RuntimeImportFact[];
  for (const imp of extractModuleImports(text, rel)) {
    if (imp.isTypeOnly || !imp.specifier.startsWith(".")) {
      continue;
    }
    const hit = resolveRelativeTsModule(absPath, imp.specifier);
    if (hit === undefined) {
      continue;
    }
    const targetRel = relative(repoRoot, hit).replaceAll("\\", "/");
    if (targetRel !== rel && !seen.has(targetRel)) {
      seen.add(targetRel);
      edges.push({ from: rel, to: targetRel });
    }
  }
  return edges;
};

export const collectWorkspaceRuntimeImports = (
  repoRoot: string
): RuntimeImportFact[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const pkgNames = readdirSync(packagesDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "core")
    .map((entry) => entry.name)
    .sort();
  const edges = [] as RuntimeImportFact[];
  for (const pkgName of pkgNames) {
    for (const absPath of walkTsFiles(join(packagesDir, pkgName))) {
      const rel = relative(repoRoot, absPath).replaceAll("\\", "/");
      if (!isRuntimeCycleCandidate(rel)) {
        continue;
      }
      edges.push(...collectFileRuntimeImports(repoRoot, absPath, rel));
    }
  }
  return edges;
};

export const collectCoreSourceData = (repoRoot: string) => {
  const coreSrcRoot = join(repoRoot, "packages/core/src");
  const sourceFiles = [] as SourceFileFact[];
  const fileImports = [] as FileImportFact[];
  const coreModules = [] as string[];
  const coreHardestFunctions = [] as HardestFunctionFact[];
  const nonTestSources = [] as Source[];
  for (const absPath of walkTsFiles(coreSrcRoot)) {
    const rel = relative(repoRoot, absPath).replaceAll("\\", "/");
    const sub = relative(coreSrcRoot, absPath).replaceAll("\\", "/");
    const isTest = sub.includes("/tests/") || sub.endsWith(".test.ts");
    const layer = sub.split("/")[0] ?? "root";
    sourceFiles.push({ isTest, layer, path: rel, pkg: "@lionlang/core" });
    const text = readFileSync(absPath, "utf8");
    if (!isTest && sub.endsWith(".ts")) {
      const bare = sub.slice(0, -3);
      coreModules.push(bare === "modules/index" ? "./modules" : `./${bare}`);
      nonTestSources.push({ path: sub, text });
      const metrics = measureSource(sub, text);
      if (metrics.worst.cyclomatic > 0) {
        coreHardestFunctions.push({
          cyclomatic: metrics.worst.cyclomatic,
          fn: metrics.worst.name,
          path: rel,
        });
      }
    }
    const seen = new Set<string>();
    for (const imp of extractModuleImports(text, rel)) {
      const target = imp.specifier;
      if (!target || seen.has(target)) {
        continue;
      }
      seen.add(target);
      fileImports.push({
        path: rel,
        target,
        targetLayer: targetLayerOf(repoRoot, rel, target),
      });
    }
  }
  return {
    coreHardestFunctions,
    coreMessages: messagesIn(nonTestSources),
    coreModules,
    fileImports,
    sourceFiles,
  };
};

const pushCsvVersions = (raw: string, pkg: string, out: [string, string][]) => {
  for (const v of raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    out.push([pkg, v]);
  }
};

const unwrapDocBlock = (
  stmt: unknown
):
  | { readonly kind: string; readonly payload: Record<string, unknown> }
  | undefined => {
  if (
    !(
      Array.isArray(stmt) &&
      stmt[0] === "fact" &&
      Array.isArray(stmt[1]) &&
      stmt[1][0] === "doc_block" &&
      typeof stmt[1][3] === "string"
    )
  ) {
    return undefined;
  }
  const rawPayload = stmt[1][4];
  const payload =
    Array.isArray(rawPayload) && rawPayload[0] === "quote"
      ? (rawPayload[1] as Record<string, unknown>)
      : (rawPayload as Record<string, unknown>);
  return payload ? { kind: stmt[1][3], payload } : undefined;
};

const collectUiReleaseTagsPolicy = (
  node: unknown,
  cores: string[],
  clis: string[]
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiReleaseTagsPolicy(item, cores, clis);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (typeof rec.release === "string") {
    cores.push(rec.release);
  }
  if (typeof rec.cliRelease === "string") {
    clis.push(rec.cliRelease);
  }
  for (const val of Object.values(rec)) {
    collectUiReleaseTagsPolicy(val, cores, clis);
  }
};

export const extractReleaseGuidesFromModel = (
  relDoc: string
): [string, string][] => {
  const parsed = relDoc ? (JSON.parse(relDoc) as unknown) : null;
  if (!Array.isArray(parsed)) {
    return [];
  }
  const out = [] as [string, string][];
  let pendingCore = [] as string[];
  let pendingCli = [] as string[];
  for (const stmt of parsed.slice(1)) {
    const block = unwrapDocBlock(stmt);
    if (!block) {
      continue;
    }
    if (block.kind === "ui") {
      const cores = [] as string[];
      const clis = [] as string[];
      collectUiReleaseTagsPolicy(block.payload.program, cores, clis);
      if (cores.length > 0 || clis.length > 0) {
        pendingCore = cores;
        pendingCli = clis;
      }
    } else if (block.kind === "example") {
      for (const raw of pendingCore) {
        pushCsvVersions(raw, "@lionlang/core", out);
      }
      for (const raw of pendingCli) {
        pushCsvVersions(raw, "@lionlang/cli", out);
      }
    }
  }
  return out;
};

const collectUiStdlibEntriesPolicy = (
  node: unknown,
  entries: Set<string>
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiStdlibEntriesPolicy(item, entries);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (typeof rec.entry === "string" && rec.entry !== "") {
    entries.add(rec.entry);
  }
  if (
    typeof rec.label === "string" &&
    rec.label.startsWith("`") &&
    rec.label.endsWith("`")
  ) {
    const inner = rec.label.slice(1, -1);
    if (inner.includes("/")) {
      entries.add(inner);
    }
  }
  for (const val of Object.values(rec)) {
    collectUiStdlibEntriesPolicy(val, entries);
  }
};

export const extractStdlibEntriesFromModel = (stdlibDoc: string): string[] => {
  const parsed = stdlibDoc ? (JSON.parse(stdlibDoc) as unknown) : null;
  if (!Array.isArray(parsed)) {
    return [];
  }
  const entries = new Set<string>();
  for (const stmt of parsed.slice(1)) {
    const block = unwrapDocBlock(stmt);
    if (!block) {
      continue;
    }
    if (block.kind === "ui") {
      collectUiStdlibEntriesPolicy(block.payload.program, entries);
    }
  }
  return [...entries].sort();
};

export const collectDocsCoverageData = (repoRoot: string) => {
  const cliIndex = readIfExists(join(repoRoot, "packages/cli/src/index.ts"));
  const cliMcp = [
    readIfExists(join(repoRoot, "packages/cli/src/mcp.ts")),
    readIfExists(join(repoRoot, "packages/cli/src/mcp-protocol.ts")),
    readIfExists(join(repoRoot, "packages/cli/src/citation-ingest.ts")),
  ].join("\n");
  const cliServer = readIfExists(join(repoRoot, "packages/cli/src/server.ts"));
  const cliDoc = readIfExists(
    join(repoRoot, "docs-model/pages/reference/cli.json")
  );
  const relDoc = readIfExists(
    join(repoRoot, "docs-model/pages/reference/releases.json")
  );
  const stdlibDoc = readIfExists(
    join(repoRoot, "docs-model/pages/reference/standard-library.json")
  );
  const cliSubcommands = [
    ...new Set(
      [...cliIndex.matchAll(CLI_CMD_RE)]
        .map((m) => m[1] ?? "")
        .filter(isCliSubcommandName)
    ),
  ];
  const mcpTools = [
    ...new Set(
      [...cliMcp.matchAll(MCP_TOOL_RE)].map((m) => m[1] ?? "").filter(Boolean)
    ),
  ];
  const httpRoutes = [
    ...new Set(
      [...cliServer.matchAll(HTTP_ROUTE_RE)]
        .map((m) => m[1] ?? "")
        .filter(Boolean)
    ),
  ];
  const docCliMentions = [
    ...cliSubcommands.filter((cmd) => cliDoc.includes(`lion ${cmd}`)),
    ...mcpTools.filter((tool) => cliDoc.includes(tool)),
    ...httpRoutes.filter((route) => cliDoc.includes(route)),
  ];
  return {
    cliSubcommands,
    docCliMentions,
    docReleaseGuides: extractReleaseGuidesFromModel(relDoc),
    docStdlibEntries: extractStdlibEntriesFromModel(stdlibDoc),
    httpRoutes,
    mcpTools,
  };
};

const referencedSpecSymbols = (spec: RawSpecJson): readonly string[] => {
  const names = (spec.functions ?? []).map((fn) => fn.name);
  for (const imp of spec.imports ?? []) {
    for (const alias of Object.keys(imp.lionAliases ?? {})) {
      names.push(alias);
    }
    for (const sym of imp.names ?? []) {
      if (typeof sym === "string") {
        names.push(sym);
      }
    }
  }
  return names;
};

const analyzeSpecFile = (repoRoot: string, absPath: string) => {
  const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
  const spec = readJsonFile<RawSpecJson>(absPath);
  const fns = spec.functions ?? [];
  const runtimeOnlyCount = fns.filter((fn) => fn.runtimeOnly === true).length;
  const verifiableCount = fns.length - runtimeOnlyCount;
  const tier = typeof spec.tier === "string" ? spec.tier : "missing";
  const symbols = referencedSpecSymbols(spec);
  const theorems = [] as SpecTheoremFact[];
  let groundedCount = 0;
  let universalCount = 0;
  for (const thm of spec.theorems ?? []) {
    const txt = JSON.stringify(thm.goal ?? thm.spec ?? "");
    const grounded = symbols.some((sym) => txt.includes(`"${sym}"`));
    const universal = txt.includes('"exists"') || txt.includes('"forall"');
    theorems.push({ grounded, name: thm.name, path: relPath, universal });
    if (grounded) {
      groundedCount += 1;
      if (universal) {
        universalCount += 1;
      }
    }
  }
  const moduleFact = {
    fnCount: fns.length,
    path: relPath,
    runtimeOnlyCount,
    theoremCount: theorems.length,
    tier,
    universalTheoremCount: universalCount,
    verifiableCount,
  };
  return { groundedCount, moduleFact, theorems, universalCount };
};

export const collectSpecVerificationData = (repoRoot: string) => {
  const files = listSpecFilesRecursive(repoRoot);
  if (files.length === 0) {
    return {
      specModules: [] as SpecModuleFact[],
      specTheorems: [] as SpecTheoremFact[],
      specTotals: undefined as SpecTotalsFact | undefined,
    };
  }
  const specModules = [] as SpecModuleFact[];
  const specTheorems = [] as SpecTheoremFact[];
  let verifiedKernels = 0;
  let verifiableFns = 0;
  let groundedTheorems = 0;
  let universalTheorems = 0;
  for (const absPath of files) {
    const analyzed = analyzeSpecFile(repoRoot, absPath);
    specModules.push(analyzed.moduleFact);
    specTheorems.push(...analyzed.theorems);
    if (analyzed.moduleFact.tier === "verified-kernel") {
      verifiedKernels += 1;
    }
    verifiableFns += analyzed.moduleFact.verifiableCount;
    groundedTheorems += analyzed.groundedCount;
    universalTheorems += analyzed.universalCount;
  }
  return {
    specModules,
    specTheorems,
    specTotals:
      files.length > 0
        ? {
            groundedTheorems,
            universalTheorems,
            verifiableFns,
            verifiedKernels,
          }
        : undefined,
  };
};

const evalIntProduct = (expr: string): number =>
  expr
    .split("*")
    .map((part) => Number(part.replaceAll("_", "").trim()))
    .reduce((acc, n) => acc * n, 1);

const parseCodeGuaranteesFromFile = (
  absPath: string,
  limitsOut: GuaranteeLimitFact[],
  errorsOut: GuaranteeErrorFact[]
): void => {
  if (!existsSync(absPath)) {
    return;
  }
  const text = readFileSync(absPath, "utf8");
  for (const match of text.matchAll(DEFAULT_CONST_RE)) {
    const name = (match ?? ([] as readonly (string | undefined)[]))[1] ?? "";
    const expr = (match ?? ([] as readonly (string | undefined)[]))[2] ?? "";
    if (name !== undefined && expr !== undefined) {
      limitsOut.push({ name, value: evalIntProduct(expr) });
    }
  }
  const block = (ERROR_CODES_BLOCK_RE.exec(text) ??
    ([] as readonly (string | undefined)[]))[1];
  if (block === undefined) {
    return;
  }
  for (const match of block.matchAll(ERROR_CODE_ENTRY_RE)) {
    const code = (match ?? ([] as readonly (string | undefined)[]))[1] ?? "";
    const status = Number(
      (match ?? ([] as readonly (string | undefined)[]))[3] ?? ""
    );
    if (code !== undefined && Number.isFinite(status)) {
      errorsOut.push({
        code,
        retryable:
          (match ?? ([] as readonly (string | undefined)[]))[2] === "true",
        status,
      });
    }
  }
};

const collectUiGuaranteesPolicy = (
  node: unknown,
  limitsOut: GuaranteeLimitFact[],
  errorsOut: GuaranteeErrorFact[]
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiGuaranteesPolicy(item, limitsOut, errorsOut);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (
    typeof rec.guaranteeLimit === "string" &&
    rec.guaranteeValue !== undefined
  ) {
    const val = Number(rec.guaranteeValue);
    if (Number.isFinite(val)) {
      limitsOut.push({ name: rec.guaranteeLimit, value: val });
    }
  }
  if (
    typeof rec.guaranteeError === "string" &&
    rec.guaranteeStatus !== undefined &&
    rec.guaranteeRetryable !== undefined
  ) {
    const status = Number(rec.guaranteeStatus);
    const retryable =
      rec.guaranteeRetryable === true || rec.guaranteeRetryable === "true";
    if (Number.isFinite(status)) {
      errorsOut.push({ code: rec.guaranteeError, retryable, status });
    }
  }
  for (const val of Object.values(rec)) {
    collectUiGuaranteesPolicy(val, limitsOut, errorsOut);
  }
};

export const parseDocGuarantees = (
  docPath: string,
  limitsOut: GuaranteeLimitFact[],
  errorsOut: GuaranteeErrorFact[]
): void => {
  if (!existsSync(docPath)) {
    return;
  }
  const docText = readFileSync(docPath, "utf8");
  try {
    const parsed = JSON.parse(docText);
    collectUiGuaranteesPolicy(parsed, limitsOut, errorsOut);
  } catch (_err) {}
};

export const collectGuaranteeData = (repoRoot: string) => {
  const codeGuaranteeLimits = [] as GuaranteeLimitFact[];
  const codeGuaranteeErrors = [] as GuaranteeErrorFact[];
  const docGuaranteeLimits = [] as GuaranteeLimitFact[];
  const docGuaranteeErrors = [] as GuaranteeErrorFact[];
  for (const rel of [
    "packages/cli/src/admission.ts",
    "packages/core/src/logic/object-store.ts",
  ]) {
    parseCodeGuaranteesFromFile(
      join(repoRoot, rel),
      codeGuaranteeLimits,
      codeGuaranteeErrors
    );
  }
  parseDocGuarantees(
    join(repoRoot, "docs-model/pages/reference/guarantees.json"),
    docGuaranteeLimits,
    docGuaranteeErrors
  );
  return {
    codeGuaranteeErrors,
    codeGuaranteeLimits,
    docGuaranteeErrors,
    docGuaranteeLimits,
  };
};

export const collectMutationCatalog = (
  repoRoot: string
): MutationCatalogFact | undefined => {
  if (!existsSync(join(repoRoot, "packages/metrics/src/mutations.ts"))) {
    return undefined;
  }
  const plan = planMutationReanchors(MUTATIONS, repoRoot);
  return {
    autoRecoverable: plan.recoverable.length,
    stale: plan.recoverable.length + plan.manual.length,
    total: MUTATIONS.length,
  };
};

const normalizeWorkspaceDir = (dir: string): string => (dir === "" ? "." : dir);

const extractSectionDeps = (
  dir: string,
  manifest: Record<string, unknown>
): WorkspaceDepRangeFact[] => {
  const out = [] as WorkspaceDepRangeFact[];
  for (const section of DEP_SECTIONS) {
    const record = manifest[section];
    if (
      typeof record !== "object" ||
      record === null ||
      Array.isArray(record)
    ) {
      continue;
    }
    for (const __item1 of Object.entries(record as Record<string, unknown>)) {
      const pkg = __item1[0];
      const range = __item1[1];
      if (typeof range === "string") {
        out.push({ dir, pkg, range, section });
      }
    }
  }
  return out;
};

export const collectLockfileSyncData = (repoRoot: string) => {
  const lockPath = join(repoRoot, "bun.lock");
  if (!existsSync(lockPath)) {
    return { lockfileWorkspaceDeps: [], workspaceDeclaredDeps: [] };
  }
  const workspaceDeclaredDeps = [] as WorkspaceDepRangeFact[];
  const rootPkgPath = join(repoRoot, "package.json");
  if (existsSync(rootPkgPath)) {
    workspaceDeclaredDeps.push(
      ...extractSectionDeps(
        ".",
        readJsonFile<Record<string, unknown>>(rootPkgPath)
      )
    );
  }
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
      const pkgPath = join(packagesDir, entry.name, "package.json");
      if (entry.isDirectory() && existsSync(pkgPath)) {
        workspaceDeclaredDeps.push(
          ...extractSectionDeps(
            `packages/${entry.name}`,
            readJsonFile<Record<string, unknown>>(pkgPath)
          )
        );
      }
    }
  }
  const lockfileWorkspaceDeps = [] as WorkspaceDepRangeFact[];
  const parsed = parseJsonWithTrailingCommas(
    readFileSync(lockPath, "utf8")
  ) as { workspaces?: Record<string, Record<string, unknown>> };
  for (const __item2 of Object.entries(parsed.workspaces ?? {})) {
    const rawDir = __item2[0];
    const ws = __item2[1];
    if (typeof ws === "object" && ws !== null) {
      lockfileWorkspaceDeps.push(
        ...extractSectionDeps(normalizeWorkspaceDir(rawDir), ws)
      );
    }
  }
  return { lockfileWorkspaceDeps, workspaceDeclaredDeps };
};

export const parseGitattributesMerges = (
  text: string
): readonly GitattributeMergeFact[] => parseGitattributesEntries(text);

export const collectGitattributeMergeData = (repoRoot: string) => {
  const attrsPath = join(repoRoot, ".gitattributes");
  const gitattributeMerges = existsSync(attrsPath)
    ? parseGitattributesMerges(readFileSync(attrsPath, "utf8"))
    : [];
  const semanticUnionPatterns = SEMANTIC_UNION_MERGERS.flatMap((merger) =>
    merger.gitattributePatterns.map((pattern) => ({ id: merger.id, pattern }))
  );
  return { gitattributeMerges, semanticUnionPatterns };
};

export const findRawTestTimeouts = (
  source: string
): readonly { readonly line: number; readonly ms: number }[] =>
  findNumericTimeoutProperties(source, RAW_TIMEOUT_MIN_MS);

export const collectRawTestTimeouts = (
  repoRoot: string
): readonly RawTestTimeoutFact[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const files = [] as string[];
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      walkTestFiles(join(packagesDir, entry.name, "src"), files);
    }
  }
  files.sort();
  const out = [] as RawTestTimeoutFact[];
  for (const full of files) {
    const rel = relative(repoRoot, full).replaceAll("\\", "/");
    for (const hit of findRawTestTimeouts(readFileSync(full, "utf8"))) {
      out.push({ file: rel, line: hit.line, ms: hit.ms });
    }
  }
  return out;
};

const normalizeScope = (path: string): string =>
  path.replace(TRAILING_SLASH_RE, "");

const pathsOverlap = (a: string, b: string): boolean => {
  const na = normalizeScope(a);
  const nb = normalizeScope(b);
  return na === nb || nb.startsWith(`${na}/`) || na.startsWith(`${nb}/`);
};

const extractQuoteString = (node: unknown): string | undefined => {
  if (typeof node === "string") {
    return node;
  }
  if (
    Array.isArray(node) &&
    node[0] === "quote" &&
    typeof node[1] === "string"
  ) {
    return node[1];
  }
  return undefined;
};

const overlapsForScopeRow = (
  row: unknown
): readonly ScopeOwnerOverlapFact[] => {
  if (!Array.isArray(row) || row[0] !== "reads_scope") {
    return [];
  }
  const check = extractQuoteString(row[1]);
  const scope = extractQuoteString(row[2]);
  const foreigns =
    check === undefined ? undefined : GENERATOR_FOREIGN_OUTPUTS[check];
  if (check === undefined || scope === undefined || foreigns === undefined) {
    return [];
  }
  return foreigns
    .filter((foreignPath) => pathsOverlap(scope, foreignPath))
    .map((foreignPath) => ({ check, foreignPath, scope }));
};

export const findAffectedScopeOverlaps = (
  affectedProgram: unknown
): readonly ScopeOwnerOverlapFact[] => {
  const forms = Array.isArray(affectedProgram) ? affectedProgram : [];
  const out = [] as ScopeOwnerOverlapFact[];
  for (const form of forms) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const row of form.slice(1)) {
      out.push(...overlapsForScopeRow(row));
    }
  }
  return out;
};

export const collectScopeOwnerOverlaps = (
  repoRoot: string
): readonly ScopeOwnerOverlapFact[] => {
  const affectedPath = join(repoRoot, "packages/metrics/src/affected.json");
  if (!existsSync(affectedPath)) {
    return [];
  }
  return findAffectedScopeOverlaps(readJsonFile<unknown>(affectedPath));
};

export const findRawWallClockAssertions = (
  sourceText: string
): readonly string[] => {
  const cleaned = sourceText
    .split("\n")
    .map((line) => (LINE_COMMENT_RE.test(line) ? "" : line))
    .join("\n");
  return [...cleaned.matchAll(RAW_WALL_CLOCK_RE)].map((match) =>
    ((match ?? ([] as readonly (string | undefined)[]))[0] ?? "").replace(
      /\s+/g,
      " "
    )
  );
};

export const collectRawWallClockAssertions = (
  repoRoot: string
): readonly RawWallClockAssertionFact[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) {
    return [];
  }
  const out = [] as RawWallClockAssertionFact[];
  for (const file of walkTsFiles(packagesDir)) {
    const rel = relative(repoRoot, file).split("\\").join("/");
    const matches = findRawWallClockAssertions(readFileSync(file, "utf8"));
    for (const detail of matches) {
      out.push({ detail, path: rel });
    }
  }
  return out;
};

const skipJsonWs = (cursor: JsonScanCursor): void => {
  while (
    cursor.i < cursor.text.length &&
    WHITESPACE_RE.test(cursor.text[cursor.i] ?? "")
  ) {
    cursor.i = cursor.i + 1;
  }
};

const readJsonString = (cursor: JsonScanCursor): string | undefined => {
  if (cursor.text[cursor.i] !== '"') {
    return undefined;
  }
  const start = cursor.i;
  cursor.i = cursor.i + 1;
  while (cursor.i < cursor.text.length) {
    const ch = cursor.text[cursor.i];
    cursor.i = cursor.i + 1;
    if (ch === "\\") {
      cursor.i = cursor.i + 1;
      continue;
    }
    if (ch === '"') {
      try {
        return JSON.parse(cursor.text.slice(start, cursor.i)) as string;
      } catch (_err) {
        return undefined;
      }
    }
  }
  return undefined;
};

const scanJsonObject = (
  cursor: JsonScanCursor,
  duplicates: Set<string>
): void => {
  cursor.i = cursor.i + 1;
  const seen = new Set<string>();
  while (cursor.i < cursor.text.length) {
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === "}") {
      cursor.i = cursor.i + 1;
      return;
    }
    const key = readJsonString(cursor);
    if (key === undefined) {
      cursor.i = cursor.i + 1;
      return;
    }
    if (seen.has(key)) {
      duplicates.add(key);
    } else {
      seen.add(key);
    }
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === ":") {
      cursor.i = cursor.i + 1;
    }
    scanJsonValue(cursor, duplicates);
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === ",") {
      cursor.i = cursor.i + 1;
    }
  }
};

const scanJsonArray = (
  cursor: JsonScanCursor,
  duplicates: Set<string>
): void => {
  cursor.i = cursor.i + 1;
  while (cursor.i < cursor.text.length) {
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === "]") {
      cursor.i = cursor.i + 1;
      return;
    }
    scanJsonValue(cursor, duplicates);
    skipJsonWs(cursor);
    if (cursor.text[cursor.i] === ",") {
      cursor.i = cursor.i + 1;
    }
  }
};

const scanJsonValue = (
  cursor: JsonScanCursor,
  duplicates: Set<string>
): void => {
  skipJsonWs(cursor);
  const ch = cursor.text[cursor.i];
  if (ch === "{") {
    scanJsonObject(cursor, duplicates);
    return;
  }
  if (ch === "[") {
    scanJsonArray(cursor, duplicates);
    return;
  }
  if (ch === '"') {
    readJsonString(cursor);
    return;
  }
  while (cursor.i < cursor.text.length) {
    const next = cursor.text[cursor.i] ?? "";
    if (
      next === "," ||
      next === "}" ||
      next === "]" ||
      WHITESPACE_RE.test(next)
    ) {
      return;
    }
    cursor.i = cursor.i + 1;
  }
};

export const findDuplicateJsonKeys = (text: string): readonly string[] => {
  const duplicates = new Set<string>();
  scanJsonValue({ i: 0, text }, duplicates);
  return [...duplicates].sort();
};
