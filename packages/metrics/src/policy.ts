// Generated from specs/metrics/policy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Declarative repository architecture and release policy gate evaluated in Lion. Extracts structural facts from the monorepo (workspace packages, package dependencies, `@lionlang/core` source files and imports, package.json exports, CLI version constants, and stdlib arity specs), loads `policy/repo-invariants.json` into a Lion `LogicDatabase`, derives `policy_violation(kind, subject, detail)`, and runs `why` + `proof/valid?` on every violation for verifiable provenance.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { Effect } from "effect";
import { parseJsonWithTrailingCommas as parseJsonWithTrailingCommasImpl } from "./affected-root-scope.ts";
import { measureSource } from "./code.ts";
import { ARTIFACT_OUTPUT_FILES, ARTIFACT_OUTPUT_PREFIXES, DOCS_OUTPUT_FILES, DOCS_OUTPUT_PREFIXES, GENERATED_ARTIFACTS_MANIFEST_FILE, HISTORY_OUTPUT_FILES, readGeneratedArtifactsManifest } from "./generated-paths.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";
import { SEMANTIC_MERGE_RULES, SEMANTIC_UNION_MERGERS } from "./merge-driver.ts";
import { planMutationReanchors } from "./mutation.ts";
import { MUTATIONS } from "./mutations.ts";
import { POLICY_EXTENSIONS } from "./policy-extensions.ts";
import { findReachIsolationViolations, type ReachIsolationViolation, type ReachMapLike } from "./reach-health.ts";
import { isCliSubcommandName, isFrictionGateVerified as isGateVerified, readTextOrEmpty as readIfExists } from "./repo-helpers.ts";
import { REPOSITORY, type Source } from "./sources.ts";
import { listSpecFilesRecursive } from "./spec-manifest.ts";
import { messagesIn } from "./vocabulary.ts";
import { createSourceFile, type ExportDeclaration, type ImportClause, isExportDeclaration, isImportDeclaration, isNamedExports, isNamedImports, isStringLiteral, ScriptKind, ScriptTarget } from "typescript";

export interface WorkspacePackageFact {
  readonly dir: string;
  readonly isPublic: boolean;
  readonly name: string;
  readonly version: string;
}

export interface SourceFileFact {
  readonly isTest: boolean;
  readonly layer: string;
  readonly path: string;
  readonly pkg: string;
}

export interface FileImportFact {
  readonly path: string;
  readonly target: string;
  readonly targetLayer: string;
}

export interface VersionSourceFact {
  readonly pkg: string;
  readonly source: string;
  readonly version: string;
}

export interface HardestFunctionFact {
  readonly cyclomatic: number;
  readonly fn: string;
  readonly path: string;
}

export interface SpecModuleFact {
  readonly fnCount: number;
  readonly path: string;
  readonly runtimeOnlyCount: number;
  readonly theoremCount: number;
  readonly tier: string;
  readonly universalTheoremCount: number;
  readonly verifiableCount: number;
}

export interface SpecTheoremFact {
  readonly grounded: boolean;
  readonly name: string;
  readonly path: string;
  readonly universal: boolean;
}

export interface SpecTotalsFact {
  readonly groundedTheorems: number;
  readonly universalTheorems: number;
  readonly verifiableFns: number;
  readonly verifiedKernels: number;
}

export interface GuaranteeLimitFact {
  readonly name: string;
  readonly value: number;
}

export interface GuaranteeErrorFact {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;
}

export interface MutationCatalogFact {
  readonly autoRecoverable?: number;
  readonly stale: number;
  readonly total: number;
}

export interface WorkspaceDepRangeFact {
  readonly dir: string;
  readonly pkg: string;
  readonly range: string;
  readonly section: string;
}

export interface FrictionLessonFact {
  readonly category: string;
  readonly gateRef: string;
  readonly id: string;
  readonly source: string;
  readonly status: string;
  readonly surface: string;
}

export interface FrictionSurfaceCountFact {
  readonly count: number;
  readonly surface: string;
}

export interface ArtifactDriverFact {
  readonly driver: string;
  readonly pattern: string;
}

export interface RuntimeImportFact {
  readonly from: string;
  readonly to: string;
}

export interface WorkspaceTestConfigFact {
  readonly dir: string;
  readonly hasTests: boolean;
  readonly hasVitestConfig: boolean;
  readonly pkg: string;
  readonly testScript: string;
}

export interface TurboBuildTaskFact {
  readonly excludesTests: boolean;
  readonly task: string;
}

export interface SemanticUnionPatternFact {
  readonly id: string;
  readonly pattern: string;
}

export interface GitattributeMergeFact {
  readonly driver: string;
  readonly pattern: string;
}

export interface ManifestDuplicateKeyFact {
  readonly file: string;
  readonly key: string;
}

export interface RawTestTimeoutFact {
  readonly file: string;
  readonly line: number;
  readonly ms: number;
}

export interface GitattributesMergeDriverFact {
  readonly driver: string;
  readonly pattern: string;
}

export interface ScopeOwnerOverlapFact {
  readonly check: string;
  readonly foreignPath: string;
  readonly scope: string;
}

export interface RawWallClockAssertionFact {
  readonly detail: string;
  readonly path: string;
}

export interface RepoFacts {
  readonly arityEntries: readonly string[];
  readonly cliSubcommands?: readonly string[];
  readonly codeGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly codeGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly coreExports: readonly string[];
  readonly coreHardestFunctions?: readonly HardestFunctionFact[];
  readonly coreMessages?: readonly string[];
  readonly coreModules: readonly string[];
  readonly docCliMentions?: readonly string[];
  readonly docGuaranteeErrors?: readonly GuaranteeErrorFact[];
  readonly docGuaranteeLimits?: readonly GuaranteeLimitFact[];
  readonly docReleaseGuides?: readonly (readonly [string, string])[];
  readonly docStdlibEntries?: readonly string[];
  readonly duplicateFrictionLessons?: readonly string[];
  readonly extraAtoms?: readonly unknown[];
  readonly fileImports: readonly FileImportFact[];
  readonly frictionLessons?: readonly FrictionLessonFact[];
  readonly frictionSurfaceCounts?: readonly FrictionSurfaceCountFact[];
  readonly gitattributeMerges?: readonly GitattributeMergeFact[];
  readonly gitattributesDrivers?: readonly ArtifactDriverFact[];
  readonly gitattributesMergeDrivers?: readonly GitattributesMergeDriverFact[];
  readonly httpRoutes?: readonly string[];
  readonly legacyFrictionCount?: number;
  readonly lockfileWorkspaceDeps?: readonly WorkspaceDepRangeFact[];
  readonly manifestArtifacts?: readonly ArtifactDriverFact[];
  readonly manifestDuplicateKeys?: readonly ManifestDuplicateKeyFact[];
  readonly mcpTools?: readonly string[];
  readonly mutationCatalog?: MutationCatalogFact;
  readonly rawTestTimeouts?: readonly RawTestTimeoutFact[];
  readonly rawWallClockAssertions?: readonly RawWallClockAssertionFact[];
  readonly reachIsolationViolations?: readonly ReachIsolationViolation[];
  readonly readMessages?: readonly string[];
  readonly runtimeImports?: readonly RuntimeImportFact[];
  readonly scopeOwnerOverlaps?: readonly ScopeOwnerOverlapFact[];
  readonly semanticMergeTargets?: readonly string[];
  readonly semanticUnionPatterns?: readonly SemanticUnionPatternFact[];
  readonly sourceFiles: readonly SourceFileFact[];
  readonly specModules?: readonly SpecModuleFact[];
  readonly specTheorems?: readonly SpecTheoremFact[];
  readonly specTotals?: SpecTotalsFact;
  readonly stdlibFns: readonly string[];
  readonly turboBuildTasks?: readonly TurboBuildTaskFact[];
  readonly turboDuplicateKeys?: readonly string[];
  readonly verifiedGates?: readonly string[];
  readonly versionSources: readonly VersionSourceFact[];
  readonly workspaceDeclaredDeps?: readonly WorkspaceDepRangeFact[];
  readonly workspaceDeps: readonly (readonly [string, string])[];
  readonly workspacePkgs: readonly WorkspacePackageFact[];
  readonly workspaceTestConfigs?: readonly WorkspaceTestConfigFact[];
}

export interface PolicyViolation {
  readonly detail: string;
  readonly kind: string;
  readonly proofValid: boolean;
  readonly subject: string;
  readonly why: unknown;
}

export interface PolicyExtension {
  readonly collectAtoms: (
    repoRoot: string,
    workspacePkgs: readonly WorkspacePackageFact[]
  ) => readonly unknown[];
  readonly formatHint?: (
    violation: Pick<PolicyViolation, "detail" | "kind" | "subject">
  ) => string | undefined;
  readonly name: string;
}

export interface PolicyReport {
  readonly factCount: number;
  readonly ok: boolean;
  readonly violations: readonly PolicyViolation[];
}

export interface PolicyDiffReport {
  readonly current: PolicyReport;
  readonly newViolations: readonly PolicyViolation[];
  readonly resolvedViolations: readonly PolicyViolation[];
}

export interface ModuleImport {
  readonly isTypeOnly: boolean;
  readonly specifier: string;
}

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

export interface PolicyThresholds {
  readonly complexityCeiling: number;
  readonly mutationStaleCeiling: number;
  readonly specCoverageFloor: {
    readonly universalTheorems: number;
    readonly verifiableFns: number;
    readonly verifiedKernels: number;
  };
}

const CLI_VERSION_RE = /export\s+const\s+VERSION\s*=\s*"([^"]+)"/;

const MCP_VERSION_RE = /version:\s*"([^"]+)"/;

const TAKES_BLOCK_RE = /const\s+TAKES\b[\s\S]*?=\s*\{([\s\S]*?)\n\};/;

const TAKES_KEY_RE = /"([^"]+)":\s*\[/g;

const CLI_CMD_RE = /Command\.make\(\s*"([a-z][a-z0-9-]*)"/g;

const MCP_TOOL_RE = /"?name"?:\s*"(lion_[a-z_]+)"/g;

const HTTP_ROUTE_RE = /(?:case\s+|pathname\s*===\s*)"(\/v1\/[a-z0-9/-]+)"/g;

const DATA_RELEASE_RE = /data-release="([^"]+)"/g;

const DATA_CLI_RELEASE_RE = /data-cli-release="([^"]+)"/g;

const STDLIB_DATA_ENTRY_RE = /data-entry="([^"]+)"/g;

const STDLIB_DT_CODE_RE = /<dt><code>([^<]+)<\/code><\/dt>/g;

const DEFAULT_CONST_RE = /export\s+const\s+(DEFAULT_[A-Z0-9_]+)\s*=\s*([0-9_]+(?:\s*\*\s*[0-9_]+)*)\s*;/g;

const ERROR_CODES_BLOCK_RE = /export\s+const\s+ERROR_CODES\s*=\s*\{([\s\S]*?)\}\s*as\s+const/;

const ERROR_CODE_ENTRY_RE = /code:\s*"([a-z0-9_]+)"[\s\S]*?retryable:\s*(true|false)[\s\S]*?status:\s*(\d+)/g;

const DOC_LIMIT_RE = /data-guarantee-limit=\\?"([A-Z0-9_]+)\\?"\s+data-guarantee-value=\\?"(\d+)\\?"/g;

const DOC_ERROR_RE = /data-guarantee-error=\\?"([a-z0-9_]+)\\?"\s+data-guarantee-status=\\?"(\d+)\\?"\s+data-guarantee-retryable=\\?"(true|false)\\?"/g;

const WHITESPACE_RE = /\s/;

const DEP_SECTIONS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"] as const;

export const parseJsonWithTrailingCommas = parseJsonWithTrailingCommasImpl;

const GITATTRIBUTES_WHITESPACE_RE = /\s+/;

const GITATTRIBUTES_MERGE_RE = /^merge=(.+)$/;

const REQUIRED_BUILD_TEST_EXCLUSIONS = ["$TURBO_DEFAULT$", "!src/**/*.test.ts", "!src/**/*.test.tsx", "!src/**/tests/**"] as const;

const GITATTRIBUTE_MERGE_TOKEN_RE = /^merge=(.+)$/;

const RAW_TIMEOUT_MIN_MS = 15_000;

const RAW_TIMEOUT_RE = /\btimeout\s*:\s*([0-9][0-9_]*)\b/g;

const COMMENT_OR_STRING_RE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g;

const TEST_FILE_EXT_RE = /\.test\.tsx?$/;

const GITATTR_MERGE_RE = /^(\S+)\s+.*\bmerge=(\S+)/;

const TRAILING_SLASH_RE = /\/+$/;

const GENERATOR_FOREIGN_OUTPUTS: Readonly<Record<string, readonly string[]>> = { "packages/site-runtime: bun run build-artifacts.ts --check": [...(HISTORY_OUTPUT_FILES), ...(DOCS_OUTPUT_FILES), ...(DOCS_OUTPUT_PREFIXES)], "packages/site-runtime: bun run build-docs.ts --check": [...(HISTORY_OUTPUT_FILES), ...(ARTIFACT_OUTPUT_FILES), ...(ARTIFACT_OUTPUT_PREFIXES)] };

const RAW_WALL_CLOCK_RE = /expect\(\s*(?:performance|Date)\.now\(\)\s*-\s*[^)]+\)\s*\.toBeLessThan(?:OrEqual)?\(\s*\d[\d_]*(?:\.\d+)?\s*\)/g;

const LINE_COMMENT_RE = /^\s*\/\//;

let cachedDefaultPolicyHints: ReadonlyMap<string, string> | undefined;

const isImportClauseTypeOnly = (clause: ImportClause | undefined): boolean => {
  if (clause === undefined) {
    {
      return false;
    }
  }
  if (clause.isTypeOnly) {
    {
      return true;
    }
  }
  if ((((clause.name === undefined) && (clause.namedBindings !== undefined)) && isNamedImports(clause.namedBindings)) && (clause.namedBindings.elements.length > 0)) {
    {
      return clause.namedBindings.elements.every(((el) => el.isTypeOnly));
    }
  }
  return false;
};

const isExportDeclTypeOnly = (stmt: ExportDeclaration): boolean => {
  if (stmt.isTypeOnly) {
    {
      return true;
    }
  }
  if (((stmt.exportClause !== undefined) && isNamedExports(stmt.exportClause)) && (stmt.exportClause.elements.length > 0)) {
    {
      return stmt.exportClause.elements.every(((el) => el.isTypeOnly));
    }
  }
  return false;
};

export const extractModuleImports = (source: string, fileName = "module.ts"): readonly ModuleImport[] => {
  const scriptKind = fileName.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS;
  const sf = createSourceFile(fileName, source, ScriptTarget.Latest, false, scriptKind);
  const imports = [] as ModuleImport[];
  for (const stmt of sf.statements) {
    {
      if (isImportDeclaration(stmt) && isStringLiteral(stmt.moduleSpecifier)) {
        {
          imports.push({ "isTypeOnly": isImportClauseTypeOnly(stmt.importClause), "specifier": stmt.moduleSpecifier.text });
        }
      } else if ((isExportDeclaration(stmt) && (stmt.moduleSpecifier !== undefined)) && isStringLiteral(stmt.moduleSpecifier)) {
        {
          imports.push({ "isTypeOnly": isExportDeclTypeOnly(stmt), "specifier": stmt.moduleSpecifier.text });
        }
      }
    }
  }
  return imports;
};

const readJsonFile = <T>(filePath: string): T =>
  JSON.parse(readFileSync(filePath, "utf8")) as T;

const walkTsFiles = (dir: string, out: string[] = []): string[] => {
  if (!(existsSync(dir))) {
    {
      return out;
    }
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          if (((entry.name !== "node_modules") && (entry.name !== "dist")) && (entry.name !== ".tanstack")) {
            {
              walkTsFiles(full, out);
            }
          }
        }
      } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
        {
          out.push(full);
        }
      }
    }
  }
  return out;
};

const targetLayerOf = (repoRoot: string, fileRel: string, target: string): string => {
  if (target.startsWith("@/")) {
    {
      return ((target.slice(2)).split("/"))[0] ?? "external";
    }
  }
  if (target.startsWith(".") && fileRel.startsWith("packages/core/src/")) {
    {
      const resolved = relative(join(repoRoot, "packages/core/src"), resolve(dirname(join(repoRoot, fileRel)), target));
      if (!(resolved.startsWith(".."))) {
        {
          return (resolved.split("/"))[0] ?? "external";
        }
      }
    }
  }
  return "external";
};

const extractTakesKeys = (repoRoot: string): string[] => {
  const arityPath = join(repoRoot, "packages/core/src/modules/tests/arity.test.ts");
  if (!(existsSync(arityPath))) {
    {
      return [];
    }
  }
  const source = readFileSync(arityPath, "utf8");
  const block = ((TAKES_BLOCK_RE.exec(source) ?? ([] as readonly (string | undefined)[])))[1] ?? "";
  const keys = [] as string[];
  for (const match of block.matchAll(TAKES_KEY_RE)) {
    {
      if (((match ?? ([] as readonly (string | undefined)[])))[1] !== undefined) {
        {
          keys.push((((match ?? ([] as readonly (string | undefined)[])))[1] ?? ""));
        }
      }
    }
  }
  return keys;
};

const collectDepNames = (pkg: PkgJson): string[] => {
  const names = [] as string[];
  for (const depMap of [pkg.dependencies, pkg.devDependencies, pkg.peerDependencies]) {
    {
      names.push(...(Object.keys((depMap ?? {  }))));
    }
  }
  return names;
};

const collectCoreExportKeys = (pkg: PkgJson): string[] =>
  pkg.exports ? (Object.keys(pkg.exports)).filter(((key) => key !== "./package.json")) : [];

const collectWorkspacePackageData = (repoRoot: string) => {
  const packagesDir = join(repoRoot, "packages");
  const workspacePkgs = [] as WorkspacePackageFact[];
  const rawDeps = [] as [string, string][];
  const versionSources = [] as VersionSourceFact[];
  const coreExports = [] as string[];
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      const pkgPath = join(packagesDir, entry.name, "package.json");
      if (!((entry.isDirectory() && existsSync(pkgPath)))) {
        {
          continue;
        }
      }
      const pkg = readJsonFile<PkgJson>(pkgPath);
      const name = pkg.name ?? entry.name;
      const version = pkg.version ?? "0.0.0";
      workspacePkgs.push({ "dir": `packages/${entry.name}`, "isPublic": (pkg.private !== true), name, version });
      versionSources.push({ "pkg": name, "source": `packages/${entry.name}/package.json`, version });
      for (const depName of collectDepNames(pkg)) {
        {
          rawDeps.push([name, depName]);
        }
      }
      if (name === "@lionlang/core") {
        {
          coreExports.push(...(collectCoreExportKeys(pkg)));
        }
      }
    }
  }
  const pkgNames = new Set(workspacePkgs.map(((p) => p.name)));
  const workspaceDeps = rawDeps.filter(((__p0) => {
  const to = __p0[1];
  return pkgNames.has(to);
}));
  return { coreExports, versionSources, workspaceDeps, workspacePkgs };
};

const collectCliVersionSources = (repoRoot: string): VersionSourceFact[] => {
  const out = [] as VersionSourceFact[];
  const checks = [["packages/cli/src/index.ts", CLI_VERSION_RE], ["packages/cli/src/mcp.ts", MCP_VERSION_RE]];
  for (const __item0 of checks) {
    {
      const relPath = __item0[0] as string;
      const pattern = __item0[1] as RegExp;
      const absPath = join(repoRoot, relPath);
      if (!(existsSync(absPath))) {
        {
          continue;
        }
      }
      const match = pattern.exec(readFileSync(absPath, "utf8"));
      if (((match ?? ([] as readonly (string | undefined)[])))[1] ?? "") {
        {
          out.push({ "pkg": "@lionlang/cli", "source": relPath, "version": (((match ?? ([] as readonly (string | undefined)[])))[1] ?? "") });
        }
      }
    }
  }
  return out;
};

const collectReadMessages = (repoRoot: string): string[] => {
  const rulesPath = join(repoRoot, "packages/metrics/src/message-rules.json");
  if (!(existsSync(rulesPath))) {
    {
      return [];
    }
  }
  const program = readJsonFile<unknown[]>(rulesPath);
  const readSet = new Set<string>();
  for (const form of program) {
    {
      if (!(Array.isArray(form)) || (form[0] !== "fact")) {
        {
          continue;
        }
      }
      for (let i = 1; i < form.length; i += 1) {
        {
          const atom = form[i];
          if ((((Array.isArray(atom) && (atom[0] === "reads")) && Array.isArray(atom[1])) && (atom[1][0] === "quote")) && ((typeof atom[1][1]) === "string")) {
            {
              readSet.add(atom[1][1]);
            }
          }
        }
      }
    }
  }
  return [...(readSet)];
};

const isRuntimeCycleCandidate = (rel: string): boolean =>
  (((((rel.endsWith(".ts") || rel.endsWith(".tsx")) && !(rel.includes("/tests/"))) && !(rel.endsWith(".test.ts"))) && !(rel.endsWith(".test.tsx"))) && !(rel.endsWith(".d.ts"))) && !(rel.endsWith(".gen.ts"));

const resolveRelativeTsModule = (fromAbs: string, spec: string): string | undefined => {
  const stripped = spec.endsWith(".js") ? spec.slice(0, -3) : spec;
  const base = resolve(dirname(fromAbs), stripped);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")];
  return candidates.find(((candidate) => (existsSync(candidate) && !(candidate.endsWith(".gen.ts"))) && !(candidate.endsWith(".d.ts"))));
};

const collectFileRuntimeImports = (repoRoot: string, absPath: string, rel: string): RuntimeImportFact[] => {
  const text = readFileSync(absPath, "utf8");
  const seen = new Set<string>();
  const edges = [] as RuntimeImportFact[];
  for (const imp of extractModuleImports(text, rel)) {
    {
      if (imp.isTypeOnly || !(imp.specifier.startsWith("."))) {
        {
          continue;
        }
      }
      const hit = resolveRelativeTsModule(absPath, imp.specifier);
      if (hit === undefined) {
        {
          continue;
        }
      }
      const targetRel = (relative(repoRoot, hit)).replaceAll("\\", "/");
      if ((targetRel !== rel) && !(seen.has(targetRel))) {
        {
          seen.add(targetRel);
          edges.push({ "from": rel, "to": targetRel });
        }
      }
    }
  }
  return edges;
};

export const collectWorkspaceRuntimeImports = (repoRoot: string): RuntimeImportFact[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    {
      return [];
    }
  }
  const pkgNames = (((readdirSync(packagesDir, { "withFileTypes": true })).filter(((entry) => entry.isDirectory() && (entry.name !== "core")))).map(((entry) => entry.name))).sort();
  const edges = [] as RuntimeImportFact[];
  for (const pkgName of pkgNames) {
    {
      for (const absPath of walkTsFiles(join(packagesDir, pkgName))) {
        {
          const rel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
          if (!(isRuntimeCycleCandidate(rel))) {
            {
              continue;
            }
          }
          edges.push(...(collectFileRuntimeImports(repoRoot, absPath, rel)));
        }
      }
    }
  }
  return edges;
};

const collectCoreSourceData = (repoRoot: string) => {
  const coreSrcRoot = join(repoRoot, "packages/core/src");
  const sourceFiles = [] as SourceFileFact[];
  const fileImports = [] as FileImportFact[];
  const coreModules = [] as string[];
  const coreHardestFunctions = [] as HardestFunctionFact[];
  const nonTestSources = [] as Source[];
  for (const absPath of walkTsFiles(coreSrcRoot)) {
    {
      const rel = (relative(repoRoot, absPath)).replaceAll("\\", "/");
      const sub = (relative(coreSrcRoot, absPath)).replaceAll("\\", "/");
      const isTest = sub.includes("/tests/") || sub.endsWith(".test.ts");
      const layer = (sub.split("/"))[0] ?? "root";
      sourceFiles.push({ isTest, layer, "path": rel, "pkg": "@lionlang/core" });
      const text = readFileSync(absPath, "utf8");
      if (!(isTest) && sub.endsWith(".ts")) {
        {
          const bare = sub.slice(0, -3);
          coreModules.push((bare === "modules/index" ? "./modules" : `./${bare}`));
          nonTestSources.push({ "path": sub, text });
          const metrics = measureSource(sub, text);
          if (metrics.worst.cyclomatic > 0) {
            {
              coreHardestFunctions.push({ "cyclomatic": metrics.worst.cyclomatic, "fn": metrics.worst.name, "path": rel });
            }
          }
        }
      }
      const seen = new Set<string>();
      for (const imp of extractModuleImports(text, rel)) {
        {
          const target = imp.specifier;
          if (!(target) || seen.has(target)) {
            {
              continue;
            }
          }
          seen.add(target);
          fileImports.push({ "path": rel, target, "targetLayer": targetLayerOf(repoRoot, rel, target) });
        }
      }
    }
  }
  return { coreHardestFunctions, "coreMessages": messagesIn(nonTestSources), coreModules, fileImports, sourceFiles };
};

const pushCsvVersions = (raw: string, pkg: string, out: [string, string][]) => {
  for (const v of ((raw.split(",")).map(((s) => s.trim()))).filter(Boolean)) {
    {
      out.push([pkg, v]);
    }
  }
};

const unwrapDocBlock = (stmt: unknown): | { readonly kind: string; readonly payload: Record<string, unknown> }
  | undefined => {
  if (!(((((Array.isArray(stmt) && (stmt[0] === "fact")) && Array.isArray(stmt[1])) && (stmt[1][0] === "doc_block")) && ((typeof stmt[1][3]) === "string")))) {
    {
      return undefined;
    }
  }
  const rawPayload = stmt[1][4];
  const payload = Array.isArray(rawPayload) && (rawPayload[0] === "quote") ? (rawPayload[1] as Record<string, unknown>) : (rawPayload as Record<string, unknown>);
  return payload ? { "kind": stmt[1][3], payload } : undefined;
};

const collectUiReleaseTagsPolicy = (node: unknown, cores: string[], clis: string[]): void => {
  if (Array.isArray(node)) {
    {
      for (const item of node) {
        collectUiReleaseTagsPolicy(item, cores, clis);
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
    collectUiReleaseTagsPolicy(val, cores, clis);
  }
};

const extractReleaseGuidesFromModel = (relDoc: string): [string, string][] => {
  const parsed = relDoc ? (JSON.parse(relDoc) as unknown) : null;
  if (!(Array.isArray(parsed))) {
    return [];
  }
  const out = [] as [string, string][];
  let pendingCore = [] as string[];
  let pendingCli = [] as string[];
  for (const stmt of parsed.slice(1)) {
    {
      const block = unwrapDocBlock(stmt);
      if (!(block)) {
        continue;
      }
      if ((block.kind === "html") && ((typeof block.payload.html) === "string")) {
        {
          const cores = ([...(block.payload.html.matchAll(DATA_RELEASE_RE))]).map(((m) => m[1] ?? ""));
          const clis = ([...(block.payload.html.matchAll(DATA_CLI_RELEASE_RE))]).map(((m) => m[1] ?? ""));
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
          collectUiReleaseTagsPolicy(block.payload.program, cores, clis);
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
            pushCsvVersions(raw, "@lionlang/core", out);
          }
          for (const raw of pendingCli) {
            pushCsvVersions(raw, "@lionlang/cli", out);
          }
        }
      }
    }
  }
  return out;
};

const collectUiStdlibEntriesPolicy = (node: unknown, entries: Set<string>): void => {
  if (Array.isArray(node)) {
    {
      for (const item of node) {
        collectUiStdlibEntriesPolicy(item, entries);
      }
      return;
    }
  }
  if (((typeof node) !== "object") || (node === null)) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (((typeof rec.entry) === "string") && (rec.entry !== "")) {
    entries.add(rec.entry);
  }
  if (((typeof rec.label) === "string") && (rec.label.startsWith("`") && rec.label.endsWith("`"))) {
    {
      const inner = rec.label.slice(1, -1);
      if (inner.includes("/")) {
        entries.add(inner);
      }
    }
  }
  for (const val of Object.values(rec)) {
    collectUiStdlibEntriesPolicy(val, entries);
  }
};

const extractStdlibEntriesFromModel = (stdlibDoc: string): string[] => {
  const parsed = stdlibDoc ? (JSON.parse(stdlibDoc) as unknown) : null;
  if (!(Array.isArray(parsed))) {
    return [];
  }
  const entries = new Set("string");
  for (const stmt of parsed.slice(1)) {
    {
      const block = unwrapDocBlock(stmt);
      if (!(block)) {
        continue;
      }
      if ((block.kind === "html") && ((typeof block.payload.html) === "string")) {
        {
          const html = block.payload.html;
          for (const match of html.matchAll(STDLIB_DATA_ENTRY_RE)) {
            if (match[1] !== undefined) {
              entries.add((match[1] ?? ""));
            }
          }
          for (const match of html.matchAll(STDLIB_DT_CODE_RE)) {
            if (match[1] !== undefined) {
              entries.add((match[1] ?? ""));
            }
          }
        }
      } else if (block.kind === "ui") {
        collectUiStdlibEntriesPolicy(block.payload.program, entries);
      }
    }
  }
  return ([...(entries)]).sort();
};

const collectDocsCoverageData = (repoRoot: string) => {
  const cliIndex = readIfExists(join(repoRoot, "packages/cli/src/index.ts"));
  const cliMcp = ([readIfExists(join(repoRoot, "packages/cli/src/mcp.ts")), readIfExists(join(repoRoot, "packages/cli/src/mcp-protocol.ts")), readIfExists(join(repoRoot, "packages/cli/src/citation-ingest.ts"))]).join("\n");
  const cliServer = readIfExists(join(repoRoot, "packages/cli/src/server.ts"));
  const cliDoc = readIfExists(join(repoRoot, "docs-model/pages/reference/cli.json"));
  const relDoc = readIfExists(join(repoRoot, "docs-model/pages/reference/releases.json"));
  const stdlibDoc = readIfExists(join(repoRoot, "docs-model/pages/reference/standard-library.json"));
  const cliSubcommands = [...(new Set((([...(cliIndex.matchAll(CLI_CMD_RE))]).map(((m) => m[1] ?? ""))).filter(isCliSubcommandName)))];
  const mcpTools = [...(new Set((([...(cliMcp.matchAll(MCP_TOOL_RE))]).map(((m) => m[1] ?? ""))).filter(Boolean)))];
  const httpRoutes = [...(new Set((([...(cliServer.matchAll(HTTP_ROUTE_RE))]).map(((m) => m[1] ?? ""))).filter(Boolean)))];
  const docCliMentions = [...(cliSubcommands.filter(((cmd) => cliDoc.includes(`lion ${cmd}`)))), ...(mcpTools.filter(((tool) => cliDoc.includes(tool)))), ...(httpRoutes.filter(((route) => cliDoc.includes(route))))];
  return { cliSubcommands, docCliMentions, "docReleaseGuides": extractReleaseGuidesFromModel(relDoc), "docStdlibEntries": extractStdlibEntriesFromModel(stdlibDoc), httpRoutes, mcpTools };
};

const referencedSpecSymbols = (spec: RawSpecJson): readonly string[] => {
  const names = ((spec.functions ?? [])).map(((fn) => fn.name));
  for (const imp of spec.imports ?? []) {
    {
      for (const alias of Object.keys((imp.lionAliases ?? {  }))) {
        {
          names.push(alias);
        }
      }
      for (const sym of imp.names ?? []) {
        {
          if ((typeof sym) === "string") {
            {
              names.push(sym);
            }
          }
        }
      }
    }
  }
  return names;
};

const analyzeSpecFile = (repoRoot: string, absPath: string) => {
  const relPath = (relative(repoRoot, absPath)).replaceAll("\\", "/");
  const spec = readJsonFile<RawSpecJson>(absPath);
  const fns = spec.functions ?? [];
  const runtimeOnlyCount = (fns.filter(((fn) => fn.runtimeOnly === true))).length;
  const verifiableCount = fns.length - runtimeOnlyCount;
  const tier = (typeof spec.tier) === "string" ? spec.tier : "missing";
  const symbols = referencedSpecSymbols(spec);
  const theorems = [] as SpecTheoremFact[];
  let groundedCount = 0;
  let universalCount = 0;
  for (const thm of spec.theorems ?? []) {
    {
      const txt = JSON.stringify(((thm.goal ?? thm.spec) ?? ""));
      const grounded = symbols.some(((sym) => txt.includes(`"${sym}"`)));
      const universal = txt.includes("\"exists\"") || txt.includes("\"forall\"");
      theorems.push({ grounded, "name": thm.name, "path": relPath, universal });
      if (grounded) {
        {
          groundedCount += 1;
          if (universal) {
            {
              universalCount += 1;
            }
          }
        }
      }
    }
  }
  const moduleFact = { "fnCount": fns.length, "path": relPath, runtimeOnlyCount, "theoremCount": theorems.length, tier, "universalTheoremCount": universalCount, verifiableCount };
  return { groundedCount, moduleFact, theorems, universalCount };
};

const collectSpecVerificationData = (repoRoot: string) => {
  const files = listSpecFilesRecursive(repoRoot);
  if (files.length === 0) {
    {
      return { "specModules": ([] as SpecModuleFact[]), "specTheorems": ([] as SpecTheoremFact[]), "specTotals": (undefined as SpecTotalsFact | undefined) };
    }
  }
  const specModules = [] as SpecModuleFact[];
  const specTheorems = [] as SpecTheoremFact[];
  let verifiedKernels = 0;
  let verifiableFns = 0;
  let groundedTheorems = 0;
  let universalTheorems = 0;
  for (const absPath of files) {
    {
      const analyzed = analyzeSpecFile(repoRoot, absPath);
      specModules.push(analyzed.moduleFact);
      specTheorems.push(...(analyzed.theorems));
      if (analyzed.moduleFact.tier === "verified-kernel") {
        {
          verifiedKernels += 1;
        }
      }
      verifiableFns += analyzed.moduleFact.verifiableCount;
      groundedTheorems += analyzed.groundedCount;
      universalTheorems += analyzed.universalCount;
    }
  }
  return { specModules, specTheorems, "specTotals": (files.length > 0 ? { groundedTheorems, universalTheorems, verifiableFns, verifiedKernels } : undefined) };
};

const evalIntProduct = (expr: string): number =>
  ((expr.split("*")).map(((part) => Number((part.replaceAll("_", "")).trim())))).reduce(((acc, n) => acc * n), 1);

const parseCodeGuaranteesFromFile = (absPath: string, limitsOut: GuaranteeLimitFact[], errorsOut: GuaranteeErrorFact[]): void => {
  if (!(existsSync(absPath))) {
    {
      return;
    }
  }
  const text = readFileSync(absPath, "utf8");
  for (const match of text.matchAll(DEFAULT_CONST_RE)) {
    {
      const name = ((match ?? ([] as readonly (string | undefined)[])))[1] ?? "";
      const expr = ((match ?? ([] as readonly (string | undefined)[])))[2] ?? "";
      if ((name !== undefined) && (expr !== undefined)) {
        {
          limitsOut.push({ name, "value": evalIntProduct(expr) });
        }
      }
    }
  }
  const block = ((ERROR_CODES_BLOCK_RE.exec(text) ?? ([] as readonly (string | undefined)[])))[1];
  if (block === undefined) {
    {
      return;
    }
  }
  for (const match of block.matchAll(ERROR_CODE_ENTRY_RE)) {
    {
      const code = ((match ?? ([] as readonly (string | undefined)[])))[1] ?? "";
      const status = Number((((match ?? ([] as readonly (string | undefined)[])))[3] ?? ""));
      if ((code !== undefined) && Number.isFinite(status)) {
        {
          errorsOut.push({ code, "retryable": (((match ?? ([] as readonly (string | undefined)[])))[2] === "true"), status });
        }
      }
    }
  }
};

const collectUiGuaranteesPolicy = (node: unknown, limitsOut: GuaranteeLimitFact[], errorsOut: GuaranteeErrorFact[]): void => {
  if (Array.isArray(node)) {
    {
      for (const item of node) {
        collectUiGuaranteesPolicy(item, limitsOut, errorsOut);
      }
      return;
    }
  }
  if (((typeof node) !== "object") || (node === null)) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (((typeof rec.guaranteeLimit) === "string") && (rec.guaranteeValue !== undefined)) {
    {
      const val = Number(rec.guaranteeValue);
      if (Number.isFinite(val)) {
        limitsOut.push({ "name": rec.guaranteeLimit, "value": val });
      }
    }
  }
  if (((typeof rec.guaranteeError) === "string") && ((rec.guaranteeStatus !== undefined) && (rec.guaranteeRetryable !== undefined))) {
    {
      const status = Number(rec.guaranteeStatus);
      const retryable = (rec.guaranteeRetryable === true) || (rec.guaranteeRetryable === "true");
      if (Number.isFinite(status)) {
        errorsOut.push({ "code": rec.guaranteeError, retryable, status });
      }
    }
  }
  for (const val of Object.values(rec)) {
    collectUiGuaranteesPolicy(val, limitsOut, errorsOut);
  }
};

const parseDocGuarantees = (docPath: string, limitsOut: GuaranteeLimitFact[], errorsOut: GuaranteeErrorFact[]): void => {
  if (!(existsSync(docPath))) {
    return;
  }
  const docText = readFileSync(docPath, "utf8");
  for (const match of docText.matchAll(DOC_LIMIT_RE)) {
    {
      const name = match[1] ?? "";
      const value = Number((match[2] ?? ""));
      if ((name !== "") && Number.isFinite(value)) {
        limitsOut.push({ name, value });
      }
    }
  }
  for (const match of docText.matchAll(DOC_ERROR_RE)) {
    {
      const code = match[1] ?? "";
      const status = Number((match[2] ?? ""));
      if ((code !== "") && Number.isFinite(status)) {
        errorsOut.push({ code, "retryable": (match[3] === "true"), status });
      }
    }
  }
  try {
    {
      const parsed = JSON.parse(docText);
      collectUiGuaranteesPolicy(parsed, limitsOut, errorsOut);
    }
  } catch (_err) {
    {

    }
  }
};

const collectGuaranteeData = (repoRoot: string) => {
  const codeGuaranteeLimits = [] as GuaranteeLimitFact[];
  const codeGuaranteeErrors = [] as GuaranteeErrorFact[];
  const docGuaranteeLimits = [] as GuaranteeLimitFact[];
  const docGuaranteeErrors = [] as GuaranteeErrorFact[];
  for (const rel of ["packages/cli/src/admission.ts", "packages/core/src/logic/object-store.ts"]) {
    {
      parseCodeGuaranteesFromFile(join(repoRoot, rel), codeGuaranteeLimits, codeGuaranteeErrors);
    }
  }
  parseDocGuarantees(join(repoRoot, "docs-model/pages/reference/guarantees.json"), docGuaranteeLimits, docGuaranteeErrors);
  return { codeGuaranteeErrors, codeGuaranteeLimits, docGuaranteeErrors, docGuaranteeLimits };
};

const collectMutationCatalog = (repoRoot: string): MutationCatalogFact | undefined => {
  if (!(existsSync(join(repoRoot, "packages/metrics/src/mutations.ts")))) {
    {
      return undefined;
    }
  }
  const plan = planMutationReanchors(MUTATIONS, repoRoot);
  return { "autoRecoverable": plan.recoverable.length, "stale": (plan.recoverable.length + plan.manual.length), "total": MUTATIONS.length };
};

const normalizeWorkspaceDir = (dir: string): string =>
  dir === "" ? "." : dir;

const extractSectionDeps = (dir: string, manifest: Record<string, unknown>): WorkspaceDepRangeFact[] => {
  const out = [] as WorkspaceDepRangeFact[];
  for (const section of DEP_SECTIONS) {
    {
      const record = manifest[section];
      if ((((typeof record) !== "object") || (record === null)) || Array.isArray(record)) {
        {
          continue;
        }
      }
      for (const __item1 of Object.entries((record as Record<string, unknown>))) {
        {
          const pkg = __item1[0];
          const range = __item1[1];
          if ((typeof range) === "string") {
            {
              out.push({ dir, pkg, range, section });
            }
          }
        }
      }
    }
  }
  return out;
};

const collectLockfileSyncData = (repoRoot: string) => {
  const lockPath = join(repoRoot, "bun.lock");
  if (!(existsSync(lockPath))) {
    {
      return { "lockfileWorkspaceDeps": [], "workspaceDeclaredDeps": [] };
    }
  }
  const workspaceDeclaredDeps = [] as WorkspaceDepRangeFact[];
  const rootPkgPath = join(repoRoot, "package.json");
  if (existsSync(rootPkgPath)) {
    {
      workspaceDeclaredDeps.push(...(extractSectionDeps(".", readJsonFile<Record<string, unknown>>(rootPkgPath))));
    }
  }
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    {
      for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
        {
          const pkgPath = join(packagesDir, entry.name, "package.json");
          if (entry.isDirectory() && existsSync(pkgPath)) {
            {
              workspaceDeclaredDeps.push(...(extractSectionDeps(`packages/${entry.name}`, readJsonFile<Record<string, unknown>>(pkgPath))));
            }
          }
        }
      }
    }
  }
  const lockfileWorkspaceDeps = [] as WorkspaceDepRangeFact[];
  const parsed = parseJsonWithTrailingCommas(readFileSync(lockPath, "utf8")) as { workspaces?: Record<string, Record<string, unknown>> };
  for (const __item2 of Object.entries((parsed.workspaces ?? {  }))) {
    {
      const rawDir = __item2[0];
      const ws = __item2[1];
      if (((typeof ws) === "object") && (ws !== null)) {
        {
          lockfileWorkspaceDeps.push(...(extractSectionDeps(normalizeWorkspaceDir(rawDir), ws)));
        }
      }
    }
  }
  return { lockfileWorkspaceDeps, workspaceDeclaredDeps };
};

export const collectPolicyProgramFiles = (repoRoot: string): readonly string[] => {
  const files = [] as string[];
  const legacyPath = join(repoRoot, "policy/repo-invariants.json");
  if (existsSync(legacyPath)) {
    {
      files.push(legacyPath);
    }
  }
  const dirPath = join(repoRoot, "policy/invariants");
  if (existsSync(dirPath)) {
    {
      const entries = (((readdirSync(dirPath, { "withFileTypes": true })).filter(((entry) => entry.isFile() && entry.name.endsWith(".json")))).map(((entry) => entry.name))).sort();
      for (const name of entries) {
        {
          files.push(join(dirPath, name));
        }
      }
    }
  }
  return files;
};

export const mergePolicyPrograms = (programs: readonly unknown[]): unknown[] => {
  const forms = [] as unknown[];
  for (const program of programs) {
    {
      if (Array.isArray(program) && (program[0] === "begin")) {
        {
          forms.push(...(program.slice(1)));
        }
      }
    }
  }
  return ["begin", ...(forms)];
};

const collectPolicyViolationKinds = (repoRoot: string): Set<string> => {
  const kinds = new Set<string>();
  const merged = loadPolicyProgram(repoRoot);
  if (!(Array.isArray(merged))) {
    {
      return kinds;
    }
  }
  for (const stmt of merged.slice(1)) {
    {
      if ((((Array.isArray(stmt) && (stmt[0] === "rule")) && Array.isArray(stmt[1])) && (stmt[1][0] === "policy_violation")) && ((typeof stmt[1][1]) === "string")) {
        {
          kinds.add(stmt[1][1]);
        }
      }
    }
  }
  return kinds;
};

const collectHistoryProbeIds = (repoRoot: string): Set<string> => {
  const ids = new Set<string>();
  const dir = join(repoRoot, "history/research/probes");
  if (!(existsSync(dir))) {
    {
      return ids;
    }
  }
  for (const name of readdirSync(dir)) {
    {
      if (!(name.endsWith(".json"))) {
        {
          continue;
        }
      }
      const entries = readJsonFile<unknown>(join(dir, name));
      if (!(Array.isArray(entries))) {
        {
          continue;
        }
      }
      for (const entry of entries) {
        {
          if (((typeof entry) !== "object") || (entry === null)) {
            {
              continue;
            }
          }
          const rec = entry as Record<string, unknown>;
          if ((typeof rec.case) === "string") {
            {
              ids.add(rec.case);
            }
          }
          if ((typeof rec.feature) === "string") {
            {
              ids.add(rec.feature);
            }
          }
        }
      }
    }
  }
  return ids;
};

const parseFrictionLessonAtom = (atom: unknown): FrictionLessonFact | undefined => {
  if ((!(Array.isArray(atom)) || (atom[0] !== "friction_lesson")) || (atom.length < 7)) {
    {
      return undefined;
    }
  }
  const __d3 = atom;
  const id = __d3[1];
  const source = __d3[2];
  const category = __d3[3];
  const status = __d3[4];
  const surface = __d3[5];
  const gateRef = __d3[6];
  if (((((((typeof id) === "string") && ((typeof source) === "string")) && ((typeof category) === "string")) && ((typeof status) === "string")) && ((typeof surface) === "string")) && ((typeof gateRef) === "string")) {
    {
      return { category, gateRef, id, source, status, surface };
    }
  }
  return undefined;
};

const readFrictionLessons = (program: unknown): FrictionLessonFact[] => {
  if (!(Array.isArray(program))) {
    {
      return [];
    }
  }
  const lessons = [] as FrictionLessonFact[];
  for (const stmt of program.slice(1)) {
    {
      if (!(Array.isArray(stmt)) || (stmt[0] !== "fact")) {
        {
          continue;
        }
      }
      for (const atom of stmt.slice(1)) {
        {
          const parsed = parseFrictionLessonAtom(atom);
          if (parsed !== undefined) {
            {
              lessons.push(parsed);
            }
          }
        }
      }
    }
  }
  return lessons;
};

export const collectFrictionLedgerFiles = (repoRoot: string): readonly string[] => {
  const files = [] as string[];
  const legacyPath = join(repoRoot, "policy/friction.json");
  if (existsSync(legacyPath)) {
    {
      files.push(legacyPath);
    }
  }
  const dirPath = join(repoRoot, "policy/friction");
  if (existsSync(dirPath)) {
    {
      const entries = (((readdirSync(dirPath, { "withFileTypes": true })).filter(((entry) => entry.isFile() && entry.name.endsWith(".json")))).map(((entry) => entry.name))).sort();
      for (const name of entries) {
        {
          files.push(join(dirPath, name));
        }
      }
    }
  }
  return files;
};

export const mergeFrictionLessonSources = (sources: readonly (readonly FrictionLessonFact[])[]): {
  readonly duplicates: readonly string[];
  readonly lessons: readonly FrictionLessonFact[];
} => {
  const byId = new Map<string, FrictionLessonFact>();
  const duplicateSet = new Set<string>();
  for (const source of sources) {
    {
      for (const lesson of source) {
        {
          if (byId.has(lesson.id)) {
            {
              duplicateSet.add(lesson.id);
            }
          } else {
            {
              byId.set(lesson.id, lesson);
            }
          }
        }
      }
    }
  }
  const lessons = ([...(byId.values())]).sort(((a, b) => a.id.localeCompare(b.id)));
  const duplicates = ([...(duplicateSet)]).sort();
  return { duplicates, lessons };
};

export const parseGitattributesDrivers = (text: string): readonly ArtifactDriverFact[] => {
  const drivers = new Map<string, string>();
  for (const rawLine of text.split("\n")) {
    {
      const line = rawLine.trim();
      if ((line.length === 0) || line.startsWith("#")) {
        {
          continue;
        }
      }
      const tokens = line.split(GITATTRIBUTES_WHITESPACE_RE);
      const pattern = tokens[0];
      if ((pattern === undefined) || (pattern.length === 0)) {
        {
          continue;
        }
      }
      for (const attr of tokens.slice(1)) {
        {
          const match = GITATTRIBUTES_MERGE_RE.exec(attr);
          if (((match ?? ([] as readonly (string | undefined)[])))[1] !== undefined) {
            {
              drivers.set(pattern, (((match ?? ([] as readonly (string | undefined)[])))[1] ?? ""));
            }
          }
        }
      }
    }
  }
  return (([...(drivers.entries())]).sort(((__p0, __p1) => {
  const a = __p0[0];
  const b = __p1[0];
  return a.localeCompare(b);
}))).map(((__p0) => {
  const pattern = __p0[0];
  const driver = __p0[1];
  return { driver, pattern };
}));
};

export const countFrictionSurfaces = (lessons: readonly Pick<FrictionLessonFact, "status" | "surface">[]): readonly FrictionSurfaceCountFact[] => {
  const counts = new Map<string, number>();
  for (const lesson of lessons) {
    {
      if (lesson.status !== "open") {
        {
          continue;
        }
      }
      counts.set(lesson.surface, ((counts.get(lesson.surface) ?? 0) + 1));
    }
  }
  return (([...(counts.entries())]).sort(((__p0, __p1) => {
  const a = __p0[0];
  const b = __p1[0];
  return a.localeCompare(b);
}))).map(((__p0) => {
  const surface = __p0[0];
  const count = __p0[1];
  return { count, surface };
}));
};

const collectArtifactDriverData = (repoRoot: string): {
  readonly gitattributesDrivers: readonly ArtifactDriverFact[];
  readonly manifestArtifacts: readonly ArtifactDriverFact[];
} => {
  const manifestPath = join(repoRoot, GENERATED_ARTIFACTS_MANIFEST_FILE);
  const manifestArtifacts = existsSync(manifestPath) ? ((readGeneratedArtifactsManifest(repoRoot)).gitattributes).map(((__p0) => {
  const driver = __p0.driver;
  const pattern = __p0.pattern;
  return { driver, pattern };
})) : [];
  const gitattributesPath = join(repoRoot, ".gitattributes");
  const gitattributesDrivers = existsSync(gitattributesPath) ? parseGitattributesDrivers(readFileSync(gitattributesPath, "utf8")) : [];
  return { gitattributesDrivers, manifestArtifacts };
};

const collectFrictionLedgerData = (repoRoot: string) => {
  const ledgerFiles = collectFrictionLedgerFiles(repoRoot);
  if (ledgerFiles.length === 0) {
    {
      return { "duplicateFrictionLessons": [], "frictionLessons": [], "frictionSurfaceCounts": [], "legacyFrictionCount": 0, "verifiedGates": [] };
    }
  }
  const legacyPath = join(repoRoot, "policy/friction.json");
  let legacyFrictionCount = 0;
  const sources = ledgerFiles.map(((filePath) => {
  const parsed = readFrictionLessons(readJsonFile<unknown>(filePath));
  if (filePath === legacyPath) {
    {
      legacyFrictionCount = parsed.length;
    }
  }
  return parsed;
}));
  const __d4 = mergeFrictionLessonSources(sources);
  const duplicates = __d4.duplicates;
  const lessons = __d4.lessons;
  const policyKinds = collectPolicyViolationKinds(repoRoot);
  const probeIds = collectHistoryProbeIds(repoRoot);
  const verifiedSet = new Set<string>();
  for (const lesson of lessons) {
    {
      if (isGateVerified(lesson.gateRef, repoRoot, policyKinds, probeIds)) {
        {
          verifiedSet.add(lesson.gateRef);
        }
      }
    }
  }
  return { "duplicateFrictionLessons": duplicates, "frictionLessons": lessons, "frictionSurfaceCounts": countFrictionSurfaces(lessons), legacyFrictionCount, "verifiedGates": ([...(verifiedSet)]).sort() };
};

const hasTestFilesUnder = (dir: string): boolean => {
  if (!(existsSync(dir))) {
    {
      return false;
    }
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          if (hasTestFilesUnder(full)) {
            {
              return true;
            }
          }
        }
      } else if (entry.isFile() && (entry.name.endsWith(".test.ts") || entry.name.endsWith(".test.tsx"))) {
        {
          return true;
        }
      }
    }
  }
  return false;
};

export const collectWorkspaceTestConfigs = (repoRoot: string, workspacePkgs: readonly WorkspacePackageFact[]): WorkspaceTestConfigFact[] =>
  workspacePkgs.map(((pkg) => {
  const pkgDir = join(repoRoot, pkg.dir);
  const manifestPath = join(pkgDir, "package.json");
  const manifest = existsSync(manifestPath) ? readJsonFile<{ scripts?: Record<string, string> }>(manifestPath) : {  };
  return { "dir": pkg.dir, "hasTests": hasTestFilesUnder(join(pkgDir, "src")), "hasVitestConfig": existsSync(join(pkgDir, "vitest.config.ts")), "pkg": pkg.name, "testScript": (manifest.scripts?.test ?? "") };
}));

const skipJsonWs = (cursor: JsonScanCursor): void => {
  while ((cursor.i < cursor.text.length) && WHITESPACE_RE.test((cursor.text[cursor.i] ?? ""))) {
    {
      cursor.i = cursor.i + 1;
    }
  }
};

const readJsonString = (cursor: JsonScanCursor): string | undefined => {
  if (cursor.text[cursor.i] !== "\"") {
    {
      return undefined;
    }
  }
  const start = cursor.i;
  cursor.i = cursor.i + 1;
  while (cursor.i < cursor.text.length) {
    {
      const ch = cursor.text[cursor.i];
      cursor.i = cursor.i + 1;
      if (ch === "\\") {
        {
          cursor.i = cursor.i + 1;
          continue;
        }
      }
      if (ch === "\"") {
        {
          try {
            {
              return JSON.parse(cursor.text.slice(start, cursor.i)) as string;
            }
          } catch (_err) {
            {
              return undefined;
            }
          }
        }
      }
    }
  }
  return undefined;
};

const scanJsonObject = (cursor: JsonScanCursor, duplicates: Set<string>): void => {
  cursor.i = cursor.i + 1;
  const seen = new Set<string>();
  while (cursor.i < cursor.text.length) {
    {
      skipJsonWs(cursor);
      if (cursor.text[cursor.i] === "}") {
        {
          cursor.i = cursor.i + 1;
          return;
        }
      }
      const key = readJsonString(cursor);
      if (key === undefined) {
        {
          cursor.i = cursor.i + 1;
          return;
        }
      }
      if (seen.has(key)) {
        {
          duplicates.add(key);
        }
      } else {
        {
          seen.add(key);
        }
      }
      skipJsonWs(cursor);
      if (cursor.text[cursor.i] === ":") {
        {
          cursor.i = cursor.i + 1;
        }
      }
      scanJsonValue(cursor, duplicates);
      skipJsonWs(cursor);
      if (cursor.text[cursor.i] === ",") {
        {
          cursor.i = cursor.i + 1;
        }
      }
    }
  }
};

const scanJsonArray = (cursor: JsonScanCursor, duplicates: Set<string>): void => {
  cursor.i = cursor.i + 1;
  while (cursor.i < cursor.text.length) {
    {
      skipJsonWs(cursor);
      if (cursor.text[cursor.i] === "]") {
        {
          cursor.i = cursor.i + 1;
          return;
        }
      }
      scanJsonValue(cursor, duplicates);
      skipJsonWs(cursor);
      if (cursor.text[cursor.i] === ",") {
        {
          cursor.i = cursor.i + 1;
        }
      }
    }
  }
};

const scanJsonValue = (cursor: JsonScanCursor, duplicates: Set<string>): void => {
  skipJsonWs(cursor);
  const ch = cursor.text[cursor.i];
  if (ch === "{") {
    {
      scanJsonObject(cursor, duplicates);
      return;
    }
  }
  if (ch === "[") {
    {
      scanJsonArray(cursor, duplicates);
      return;
    }
  }
  if (ch === "\"") {
    {
      readJsonString(cursor);
      return;
    }
  }
  while (cursor.i < cursor.text.length) {
    {
      const next = cursor.text[cursor.i] ?? "";
      if ((((next === ",") || (next === "}")) || (next === "]")) || WHITESPACE_RE.test(next)) {
        {
          return;
        }
      }
      cursor.i = cursor.i + 1;
    }
  }
};

export const findDuplicateJsonKeys = (text: string): readonly string[] => {
  const duplicates = new Set<string>();
  scanJsonValue({ "i": 0, text }, duplicates);
  return ([...(duplicates)]).sort();
};

const turboTaskExcludesTests = (task: unknown): boolean => {
  if ((((typeof task) !== "object") || (task === null)) || Array.isArray(task)) {
    {
      return false;
    }
  }
  const inputs = ((task as Record<string, unknown>)).inputs;
  if (!(Array.isArray(inputs))) {
    {
      return false;
    }
  }
  return REQUIRED_BUILD_TEST_EXCLUSIONS.every(((item) => inputs.includes(item)));
};

const collectTurboConfigData = (repoRoot: string) => {
  const turboPath = join(repoRoot, "turbo.json");
  if (!(existsSync(turboPath))) {
    {
      return { "turboBuildTasks": ([] as TurboBuildTaskFact[]), "turboDuplicateKeys": ([] as readonly string[]) };
    }
  }
  const raw = readFileSync(turboPath, "utf8");
  const turboDuplicateKeys = findDuplicateJsonKeys(raw);
  const parsed = JSON.parse(raw) as {
    readonly tasks?: Readonly<Record<string, unknown>>;
  };
  const turboBuildTasks = [] as TurboBuildTaskFact[];
  for (const __item5 of Object.entries((parsed.tasks ?? {  }))) {
    {
      const task = __item5[0];
      const config = __item5[1];
      if ((task === "build") || task.endsWith("#build")) {
        {
          turboBuildTasks.push({ "excludesTests": turboTaskExcludesTests(config), task });
        }
      }
    }
  }
  return { turboBuildTasks, turboDuplicateKeys };
};

export const parseGitattributesMerges = (text: string): readonly GitattributeMergeFact[] => {
  const results = [] as GitattributeMergeFact[];
  for (const rawLine of text.split("\n")) {
    {
      const trimmed = rawLine.trim();
      if ((trimmed.length === 0) || trimmed.startsWith("#")) {
        {
          continue;
        }
      }
      const tokens = trimmed.split(WHITESPACE_RE);
      const pattern = tokens[0];
      if ((pattern === undefined) || (tokens.length < 2)) {
        {
          continue;
        }
      }
      for (const token of tokens.slice(1)) {
        {
          const match = GITATTRIBUTE_MERGE_TOKEN_RE.exec(token);
          if (((match ?? ([] as readonly (string | undefined)[])))[1] !== undefined) {
            {
              results.push({ "driver": (((match ?? ([] as readonly (string | undefined)[])))[1] ?? ""), pattern });
            }
          }
        }
      }
    }
  }
  return results;
};

const collectGitattributeMergeData = (repoRoot: string) => {
  const attrsPath = join(repoRoot, ".gitattributes");
  const gitattributeMerges = existsSync(attrsPath) ? parseGitattributesMerges(readFileSync(attrsPath, "utf8")) : [];
  const semanticUnionPatterns = SEMANTIC_UNION_MERGERS.flatMap(((merger) => merger.gitattributePatterns.map(((pattern) => ({ "id": merger.id, pattern })))));
  return { gitattributeMerges, semanticUnionPatterns };
};

export const collectManifestDuplicateKeys = (repoRoot: string): readonly ManifestDuplicateKeyFact[] => {
  const relPaths = [] as string[];
  if (existsSync(join(repoRoot, "package.json"))) {
    {
      relPaths.push("package.json");
    }
  }
  const packagesDir = join(repoRoot, "packages");
  if (existsSync(packagesDir)) {
    {
      const entries = (readdirSync(packagesDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)));
      for (const entry of entries) {
        {
          const rel = `packages/${entry.name}/package.json`;
          if (entry.isDirectory() && existsSync(join(repoRoot, rel))) {
            {
              relPaths.push(rel);
            }
          }
        }
      }
    }
  }
  const out = [] as ManifestDuplicateKeyFact[];
  for (const file of relPaths) {
    {
      const dups = findDuplicateJsonKeys(readFileSync(join(repoRoot, file), "utf8"));
      for (const key of dups) {
        {
          out.push({ file, key });
        }
      }
    }
  }
  return out;
};

export const findRawTestTimeouts = (source: string): readonly { readonly line: number; readonly ms: number }[] => {
  const masked = source.replace(COMMENT_OR_STRING_RE, ((match) => match.replace(/[^\n]/g, " ")));
  const lines = masked.split("\n");
  const hits = [] as { readonly line: number; readonly ms: number }[];
  for (let idx = 0; idx < lines.length; idx += 1) {
    {
      const lineText = lines[idx] ?? "";
      RAW_TIMEOUT_RE.lastIndex = 0;
      for (const match of lineText.matchAll(RAW_TIMEOUT_RE)) {
        {
          const raw = ((match ?? ([] as readonly (string | undefined)[])))[1] ?? "";
          if (raw === undefined) {
            {
              continue;
            }
          }
          const ms = Number(raw.replaceAll("_", ""));
          if (Number.isFinite(ms) && (ms >= RAW_TIMEOUT_MIN_MS)) {
            {
              hits.push({ "line": (idx + 1), ms });
            }
          }
        }
      }
    }
  }
  return hits;
};

const walkTestFiles = (dir: string, out: string[]): void => {
  if (!(existsSync(dir))) {
    {
      return;
    }
  }
  for (const entry of readdirSync(dir, { "withFileTypes": true })) {
    {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        {
          walkTestFiles(full, out);
        }
      } else if (TEST_FILE_EXT_RE.test(entry.name)) {
        {
          out.push(full);
        }
      }
    }
  }
};

const collectRawTestTimeouts = (repoRoot: string): readonly RawTestTimeoutFact[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    {
      return [];
    }
  }
  const files = [] as string[];
  for (const entry of readdirSync(packagesDir, { "withFileTypes": true })) {
    {
      if (entry.isDirectory()) {
        {
          walkTestFiles(join(packagesDir, entry.name, "src"), files);
        }
      }
    }
  }
  files.sort();
  const out = [] as RawTestTimeoutFact[];
  for (const full of files) {
    {
      const rel = (relative(repoRoot, full)).replaceAll("\\", "/");
      for (const hit of findRawTestTimeouts(readFileSync(full, "utf8"))) {
        {
          out.push({ "file": rel, "line": hit.line, "ms": hit.ms });
        }
      }
    }
  }
  return out;
};

const readReachMapForPolicy = (repoRoot: string): ReachMapLike | undefined => {
  const localPath = join(repoRoot, "out/reach/map.json");
  if (!(existsSync(localPath))) {
    {
      return undefined;
    }
  }
  try {
    {
      return JSON.parse(readFileSync(localPath, "utf8")) as ReachMapLike;
    }
  } catch (_err) {
    {
      return undefined;
    }
  }
};

export const parseGitattributesMergeDrivers = (text: string): GitattributesMergeDriverFact[] => {
  const out = [] as GitattributesMergeDriverFact[];
  for (const rawLine of text.split("\n")) {
    {
      const line = rawLine.trim();
      if ((line.length === 0) || line.startsWith("#")) {
        {
          continue;
        }
      }
      const match = GITATTR_MERGE_RE.exec(line);
      if ((((match ?? ([] as readonly (string | undefined)[])))[1] !== undefined) && (((match ?? ([] as readonly (string | undefined)[])))[2] !== undefined)) {
        {
          out.push({ "driver": (((match ?? ([] as readonly (string | undefined)[])))[2] ?? ""), "pattern": (((match ?? ([] as readonly (string | undefined)[])))[1] ?? "") });
        }
      }
    }
  }
  return out;
};

const collectGitattributesMergeDrivers = (repoRoot: string): GitattributesMergeDriverFact[] => {
  const file = join(repoRoot, ".gitattributes");
  return existsSync(file) ? parseGitattributesMergeDrivers(readFileSync(file, "utf8")) : [];
};

const normalizeScope = (path: string): string =>
  path.replace(TRAILING_SLASH_RE, "");

const pathsOverlap = (a: string, b: string): boolean => {
  const na = normalizeScope(a);
  const nb = normalizeScope(b);
  return ((na === nb) || nb.startsWith(`${na}/`)) || na.startsWith(`${nb}/`);
};

const extractQuoteString = (node: unknown): string | undefined => {
  if ((typeof node) === "string") {
    {
      return node;
    }
  }
  if ((Array.isArray(node) && (node[0] === "quote")) && ((typeof node[1]) === "string")) {
    {
      return node[1];
    }
  }
  return undefined;
};

const overlapsForScopeRow = (row: unknown): readonly ScopeOwnerOverlapFact[] => {
  if (!(Array.isArray(row)) || (row[0] !== "reads_scope")) {
    {
      return [];
    }
  }
  const check = extractQuoteString(row[1]);
  const scope = extractQuoteString(row[2]);
  const foreigns = check === undefined ? undefined : GENERATOR_FOREIGN_OUTPUTS[check];
  if (((check === undefined) || (scope === undefined)) || (foreigns === undefined)) {
    {
      return [];
    }
  }
  return (foreigns.filter(((foreignPath) => pathsOverlap(scope, foreignPath)))).map(((foreignPath) => ({ check, foreignPath, scope })));
};

export const findAffectedScopeOverlaps = (affectedProgram: unknown): readonly ScopeOwnerOverlapFact[] => {
  const forms = Array.isArray(affectedProgram) ? affectedProgram : [];
  const out = [] as ScopeOwnerOverlapFact[];
  for (const form of forms) {
    {
      if (!(Array.isArray(form)) || (form[0] !== "fact")) {
        {
          continue;
        }
      }
      for (const row of form.slice(1)) {
        {
          out.push(...(overlapsForScopeRow(row)));
        }
      }
    }
  }
  return out;
};

const collectScopeOwnerOverlaps = (repoRoot: string): readonly ScopeOwnerOverlapFact[] => {
  const affectedPath = join(repoRoot, "packages/metrics/src/affected.json");
  if (!(existsSync(affectedPath))) {
    {
      return [];
    }
  }
  return findAffectedScopeOverlaps(readJsonFile<unknown>(affectedPath));
};

export const findRawWallClockAssertions = (sourceText: string): readonly string[] => {
  const cleaned = ((sourceText.split("\n")).map(((line) => LINE_COMMENT_RE.test(line) ? "" : line))).join("\n");
  return ([...(cleaned.matchAll(RAW_WALL_CLOCK_RE))]).map(((match) => ((((match ?? ([] as readonly (string | undefined)[])))[0] ?? "")).replace(/\s+/g, " ")));
};

const collectRawWallClockAssertions = (repoRoot: string): readonly RawWallClockAssertionFact[] => {
  const packagesDir = join(repoRoot, "packages");
  if (!(existsSync(packagesDir))) {
    {
      return [];
    }
  }
  const out = [] as RawWallClockAssertionFact[];
  for (const file of walkTsFiles(packagesDir)) {
    {
      const rel = ((relative(repoRoot, file)).split("\\")).join("/");
      const matches = findRawWallClockAssertions(readFileSync(file, "utf8"));
      for (const detail of matches) {
        {
          out.push({ detail, "path": rel });
        }
      }
    }
  }
  return out;
};

export const collectRepoFacts = (repoRoot: string, lion: Lion): RepoFacts => {
  const pkgData = collectWorkspacePackageData(repoRoot);
  const srcData = collectCoreSourceData(repoRoot);
  const docsData = collectDocsCoverageData(repoRoot);
  const specData = collectSpecVerificationData(repoRoot);
  const guaranteeData = collectGuaranteeData(repoRoot);
  const mutationCatalog = collectMutationCatalog(repoRoot);
  const lockData = collectLockfileSyncData(repoRoot);
  const frictionData = collectFrictionLedgerData(repoRoot);
  const artifactData = collectArtifactDriverData(repoRoot);
  const rawReachMap = readReachMapForPolicy(repoRoot);
  const reachIsolationViolations = rawReachMap === undefined ? [] : findReachIsolationViolations(rawReachMap);
  const workspaceTestConfigs = collectWorkspaceTestConfigs(repoRoot, pkgData.workspacePkgs);
  const turboData = collectTurboConfigData(repoRoot);
  const mergeAttrData = collectGitattributeMergeData(repoRoot);
  const manifestDuplicateKeys = collectManifestDuplicateKeys(repoRoot);
  const rawTestTimeouts = collectRawTestTimeouts(repoRoot);
  const gitattributesMergeDrivers = collectGitattributesMergeDrivers(repoRoot);
  const semanticMergeTargets = SEMANTIC_MERGE_RULES.flatMap(((rule) => rule.gitattributesPatterns));
  const scopeOwnerOverlaps = collectScopeOwnerOverlaps(repoRoot);
  const rawWallClockAssertions = collectRawWallClockAssertions(repoRoot);
  const extraAtoms = POLICY_EXTENSIONS.flatMap(((ext) => ext.collectAtoms(repoRoot, pkgData.workspacePkgs)));
  const stdlibFns = (Object.keys(lion.stdlib)).filter(((key) => (typeof lion.stdlib[key]) === "function"));
  return { "arityEntries": extractTakesKeys(repoRoot), "cliSubcommands": docsData.cliSubcommands, "codeGuaranteeErrors": guaranteeData.codeGuaranteeErrors, "codeGuaranteeLimits": guaranteeData.codeGuaranteeLimits, "coreExports": pkgData.coreExports, "coreHardestFunctions": srcData.coreHardestFunctions, "coreMessages": srcData.coreMessages, "coreModules": srcData.coreModules, "docCliMentions": docsData.docCliMentions, "docGuaranteeErrors": guaranteeData.docGuaranteeErrors, "docGuaranteeLimits": guaranteeData.docGuaranteeLimits, "docReleaseGuides": docsData.docReleaseGuides, "docStdlibEntries": docsData.docStdlibEntries, "duplicateFrictionLessons": frictionData.duplicateFrictionLessons, extraAtoms, "fileImports": srcData.fileImports, "frictionLessons": frictionData.frictionLessons, "frictionSurfaceCounts": frictionData.frictionSurfaceCounts, "gitattributeMerges": mergeAttrData.gitattributeMerges, "gitattributesDrivers": artifactData.gitattributesDrivers, gitattributesMergeDrivers, "httpRoutes": docsData.httpRoutes, "legacyFrictionCount": frictionData.legacyFrictionCount, "lockfileWorkspaceDeps": lockData.lockfileWorkspaceDeps, "manifestArtifacts": artifactData.manifestArtifacts, manifestDuplicateKeys, "mcpTools": docsData.mcpTools, ...((mutationCatalog === undefined ? {  } : { mutationCatalog })), rawTestTimeouts, rawWallClockAssertions, reachIsolationViolations, "readMessages": collectReadMessages(repoRoot), "runtimeImports": collectWorkspaceRuntimeImports(repoRoot), scopeOwnerOverlaps, semanticMergeTargets, "semanticUnionPatterns": mergeAttrData.semanticUnionPatterns, "sourceFiles": srcData.sourceFiles, "specModules": specData.specModules, "specTheorems": specData.specTheorems, ...((specData.specTotals === undefined ? {  } : { "specTotals": specData.specTotals })), stdlibFns, "turboBuildTasks": turboData.turboBuildTasks, "turboDuplicateKeys": turboData.turboDuplicateKeys, "verifiedGates": frictionData.verifiedGates, "versionSources": [...(pkgData.versionSources), ...(collectCliVersionSources(repoRoot))], "workspaceDeclaredDeps": lockData.workspaceDeclaredDeps, "workspaceDeps": pkgData.workspaceDeps, "workspacePkgs": pkgData.workspacePkgs, workspaceTestConfigs };
};

const q = (value: string): readonly ["quote", string] =>
  ["quote", value];

const pushUnary = (atoms: unknown[], rel: string, values: readonly string[] | undefined): void => {
  for (const v of values ?? []) {
    {
      atoms.push([rel, q(v)]);
    }
  }
};

const pushArtifactAndWorkspaceAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  for (const entry of facts.manifestArtifacts ?? []) {
    {
      atoms.push(["manifest_artifact", q(entry.pattern), q(entry.driver)]);
    }
  }
  for (const entry of facts.gitattributesDrivers ?? []) {
    {
      atoms.push(["gitattributes_driver", q(entry.pattern), q(entry.driver)]);
    }
  }
  for (const entry of facts.reachIsolationViolations ?? []) {
    {
      atoms.push(["reach_isolation_violation", q(entry.test), q(entry.reached)]);
    }
  }
  for (const tc of facts.workspaceTestConfigs ?? []) {
    {
      atoms.push(["workspace_test_config", q(tc.pkg), q(tc.dir), tc.hasTests, tc.hasVitestConfig, q(tc.testScript)]);
    }
  }
  pushUnary(atoms, "turbo_duplicate_key", facts.turboDuplicateKeys);
  for (const dup of facts.manifestDuplicateKeys ?? []) {
    {
      atoms.push(["manifest_duplicate_key", q(dup.file), q(dup.key)]);
    }
  }
  for (const task of facts.turboBuildTasks ?? []) {
    {
      atoms.push(["turbo_build_task", q(task.task), task.excludesTests]);
    }
  }
};

const pushGovernanceAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  pushUnary(atoms, "semantic_merge_target", facts.semanticMergeTargets);
  for (const entry of facts.gitattributesMergeDrivers ?? []) {
    {
      atoms.push(["gitattributes_merge_driver", q(entry.pattern), q(entry.driver)]);
    }
  }
  for (const overlap of facts.scopeOwnerOverlaps ?? []) {
    {
      atoms.push(["scope_owner_overlap", q(overlap.check), q(overlap.scope), q(overlap.foreignPath)]);
    }
  }
  for (const raw of facts.rawWallClockAssertions ?? []) {
    {
      atoms.push(["raw_wall_clock_assertion", q(raw.path), q(raw.detail)]);
    }
  }
  for (const entry of facts.semanticUnionPatterns ?? []) {
    {
      atoms.push(["semantic_union_pattern", q(entry.id), q(entry.pattern)]);
    }
  }
  for (const attr of facts.gitattributeMerges ?? []) {
    {
      atoms.push(["gitattribute_merge", q(attr.pattern), q(attr.driver)]);
    }
  }
};

const pushLockAndFrictionAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  for (const dep of facts.workspaceDeclaredDeps ?? []) {
    {
      atoms.push(["workspace_declared_dep", q(dep.dir), q(dep.section), q(dep.pkg), q(dep.range)]);
    }
  }
  for (const dep of facts.lockfileWorkspaceDeps ?? []) {
    {
      atoms.push(["lockfile_workspace_dep", q(dep.dir), q(dep.section), q(dep.pkg), q(dep.range)]);
    }
  }
  for (const lesson of facts.frictionLessons ?? []) {
    {
      atoms.push(["friction_lesson", q(lesson.id), q(lesson.source), q(lesson.category), q(lesson.status), q(lesson.surface), q(lesson.gateRef)]);
    }
  }
  pushUnary(atoms, "verified_gate", facts.verifiedGates);
  pushUnary(atoms, "duplicate_friction_lesson", facts.duplicateFrictionLessons);
  if (facts.legacyFrictionCount !== undefined) {
    {
      atoms.push(["legacy_friction_count", facts.legacyFrictionCount]);
    }
  }
  for (const entry of facts.frictionSurfaceCounts ?? []) {
    {
      atoms.push(["friction_surface_count", q(entry.surface), entry.count]);
    }
  }
  for (const hit of facts.rawTestTimeouts ?? []) {
    {
      atoms.push(["raw_test_timeout", q(hit.file), hit.line, hit.ms]);
    }
  }
  pushArtifactAndWorkspaceAtoms(atoms, facts);
  pushGovernanceAtoms(atoms, facts);
};

const pushGuaranteeAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  for (const lim of facts.codeGuaranteeLimits ?? []) {
    {
      atoms.push(["code_guarantee_limit", q(lim.name), lim.value]);
    }
  }
  for (const lim of facts.docGuaranteeLimits ?? []) {
    {
      atoms.push(["guarantee_limit", q(lim.name), lim.value]);
    }
  }
  for (const err of facts.codeGuaranteeErrors ?? []) {
    {
      atoms.push(["code_guarantee_error", q(err.code), err.status, err.retryable]);
    }
  }
  for (const err of facts.docGuaranteeErrors ?? []) {
    {
      atoms.push(["guarantee_error", q(err.code), err.status, err.retryable]);
    }
  }
};

const pushMutationAndExtraAtoms = (atoms: unknown[], facts: RepoFacts): void => {
  if (facts.mutationCatalog !== undefined) {
    {
      atoms.push(["mutation_catalog", facts.mutationCatalog.total, facts.mutationCatalog.stale]);
      if (facts.mutationCatalog.autoRecoverable !== undefined) {
        {
          atoms.push(["auto_recoverable_mutations", facts.mutationCatalog.autoRecoverable]);
        }
      }
    }
  }
  if ((facts.extraAtoms !== undefined) && (facts.extraAtoms.length > 0)) {
    {
      atoms.push(...(facts.extraAtoms));
    }
  }
};

export const factsToLionAtoms = (facts: RepoFacts): unknown[] => {
  const atoms = [] as unknown[];
  for (const pkg of facts.workspacePkgs) {
    {
      atoms.push(["workspace_pkg", q(pkg.name), q(pkg.dir), q(pkg.version), pkg.isPublic]);
    }
  }
  for (const __item6 of facts.workspaceDeps) {
    {
      const from = __item6[0];
      const to = __item6[1];
      atoms.push(["workspace_dep", q(from), q(to)]);
    }
  }
  for (const sf of facts.sourceFiles) {
    {
      atoms.push(["source_file", q(sf.pkg), q(sf.path), q(sf.layer), sf.isTest]);
    }
  }
  for (const imp of facts.fileImports) {
    {
      atoms.push(["file_import", q(imp.path), q(imp.target), q(imp.targetLayer)]);
    }
  }
  for (const edge of facts.runtimeImports ?? []) {
    {
      atoms.push(["runtime_import", q(edge.from), q(edge.to)]);
    }
  }
  for (const vs of facts.versionSources) {
    {
      atoms.push(["pkg_version_source", q(vs.pkg), q(vs.source), q(vs.version)]);
    }
  }
  pushUnary(atoms, "core_module", facts.coreModules);
  pushUnary(atoms, "core_export", facts.coreExports);
  pushUnary(atoms, "stdlib_fn", facts.stdlibFns);
  pushUnary(atoms, "arity_entry", facts.arityEntries);
  pushUnary(atoms, "cli_subcommand", facts.cliSubcommands);
  pushUnary(atoms, "mcp_tool", facts.mcpTools);
  pushUnary(atoms, "http_route", facts.httpRoutes);
  pushUnary(atoms, "doc_cli_mentions", facts.docCliMentions);
  pushUnary(atoms, "doc_stdlib_entry", facts.docStdlibEntries);
  for (const __item7 of facts.docReleaseGuides ?? []) {
    {
      const pkg = __item7[0];
      const ver = __item7[1];
      atoms.push(["doc_release_guide", q(pkg), q(ver)]);
    }
  }
  for (const hf of facts.coreHardestFunctions ?? []) {
    {
      atoms.push(["core_hardest_function", q(hf.path), q(hf.fn), hf.cyclomatic]);
    }
  }
  pushUnary(atoms, "core_message", facts.coreMessages);
  pushUnary(atoms, "read_message", facts.readMessages);
  for (const sm of facts.specModules ?? []) {
    {
      atoms.push(["spec_module", q(sm.path), q(sm.tier), sm.fnCount, sm.verifiableCount, sm.runtimeOnlyCount, sm.theoremCount, sm.universalTheoremCount]);
    }
  }
  for (const st of facts.specTheorems ?? []) {
    {
      atoms.push(["spec_theorem", q(st.path), q(st.name), st.grounded, st.universal]);
    }
  }
  if (facts.specTotals !== undefined) {
    {
      atoms.push(["spec_totals", facts.specTotals.verifiedKernels, facts.specTotals.verifiableFns, facts.specTotals.groundedTheorems, facts.specTotals.universalTheorems]);
    }
  }
  pushGuaranteeAtoms(atoms, facts);
  pushLockAndFrictionAtoms(atoms, facts);
  pushMutationAndExtraAtoms(atoms, facts);
  return atoms;
};

export const loadPolicyProgram = (repoRoot: string): unknown =>
  mergePolicyPrograms((collectPolicyProgramFiles(repoRoot)).map(((filePath) => readJsonFile<unknown>(filePath))));

const policyErrorReport = (factCount: number, kind: string, subject: string, detail: string): PolicyReport =>
  ({ factCount, "ok": false, "violations": [{ detail, kind, "proofValid": false, subject, "why": null }] });

const explainViolationRow = (lion: Lion, db: unknown, row: Record<string, unknown>): Effect.Effect<PolicyViolation> =>
  Effect.gen(function* () {
  const kind = String((row.kind ?? ""));
  const subject = String((row.subject ?? ""));
  const detail = String((row.detail ?? ""));
  const whyGoal = ["policy_violation", q(kind), q(subject), q(detail)];
  const whyOutcome = yield* evaluate(lion, ["why", whyGoal], { "database": db });
  const validOutcome = whyOutcome.ok ? (yield* evaluate(lion, ["proof/valid?", ["why", whyGoal]], { "database": db })) : { "error": "why failed", "ok": (false as const) };
  return { detail, kind, "proofValid": (validOutcome.ok && (validOutcome.value === true)), subject, "why": (whyOutcome.ok ? whyOutcome.value : null) };
});

export const evaluateRepoPolicy = (lion: Lion, policyProgram: unknown, facts: RepoFacts): Effect.Effect<PolicyReport> =>
  Effect.gen(function* () {
  const db = newDatabase(lion);
  const loadOutcome = yield* evaluate(lion, policyProgram, { "database": db });
  if (!(loadOutcome.ok)) {
    {
      return policyErrorReport(0, "policy-load-error", "policy/repo-invariants.json", loadOutcome.error);
    }
  }
  const declaredKinds = extractPolicyViolationKinds(policyProgram);
  const atoms = [...(factsToLionAtoms(facts)), ...(declaredKinds.map(((kind) => ["policy_violation_kind", q(kind)])))];
  if (atoms.length > 0) {
    {
      const factOutcome = yield* evaluate(lion, ["fact", ...(atoms)], { "database": db });
      if (!(factOutcome.ok)) {
        {
          return policyErrorReport(atoms.length, "policy-fact-error", "facts", factOutcome.error);
        }
      }
    }
  }
  const queried = yield* evaluate(lion, ["query", ["policy_violation", "?kind", "?subject", "?detail"]], { "database": db });
  if (!((queried.ok && Array.isArray(queried.value)))) {
    {
      return policyErrorReport(atoms.length, "policy-query-error", "policy_violation", (queried.ok ? "unexpected query output" : queried.error));
    }
  }
  const rows = queried.value as readonly Record<string, unknown>[];
  const violations = yield* Effect.forEach(rows, ((row) => explainViolationRow(lion, db, row)));
  violations.sort(((a, b) => (`${a.kind}:${a.subject}:${a.detail}`).localeCompare(`${b.kind}:${b.subject}:${b.detail}`)));
  return { "factCount": atoms.length, "ok": (violations.length === 0), violations };
});

export const diffRepoPolicy = (lion: Lion, policyProgram: unknown, baseline: RepoFacts, candidate: RepoFacts): Effect.Effect<PolicyDiffReport> =>
  Effect.gen(function* () {
  const db = newDatabase(lion);
  yield* evaluate(lion, policyProgram, { "database": db });
  yield* evaluate(lion, ["relation", "baseline_violation", ["kind", "subject", "detail"]], { "database": db });
  const declaredKindAtoms = (extractPolicyViolationKinds(policyProgram)).map(((kind) => ["policy_violation_kind", q(kind)]));
  const baseAtoms = [...(factsToLionAtoms(baseline)), ...(declaredKindAtoms)];
  if (baseAtoms.length > 0) {
    {
      yield* evaluate(lion, ["fact", ...(baseAtoms)], { "database": db });
    }
  }
  const baseQueried = yield* evaluate(lion, ["query", ["policy_violation", "?kind", "?subject", "?detail"]], { "database": db });
  if (baseQueried.ok && Array.isArray(baseQueried.value)) {
    {
      const baseViolAtoms = ((baseQueried.value as Record<string, unknown>[])).map(((row) => ["baseline_violation", q(String((row.kind ?? ""))), q(String((row.subject ?? ""))), q(String((row.detail ?? "")))]));
      if (baseViolAtoms.length > 0) {
        {
          yield* evaluate(lion, ["fact", ...(baseViolAtoms)], { "database": db });
        }
      }
    }
  }
  const candAtoms = [...(factsToLionAtoms(candidate)), ...(declaredKindAtoms)];
  const changes = [] as unknown[];
  for (const atom of baseAtoms) {
    {
      changes.push(["retract", atom]);
    }
  }
  if (candAtoms.length > 0) {
    {
      changes.push(["fact", ...(candAtoms)]);
    }
  }
  const newOutcome = yield* evaluate(lion, ["assuming", ...(changes), ["find", { "detail": "?detail", "kind": "?kind", "subject": "?subject" }, ["and", ["policy_violation", "?kind", "?subject", "?detail"], ["not", ["baseline_violation", "?kind", "?subject", "?detail"]]]]], { "database": db });
  const resolvedOutcome = yield* evaluate(lion, ["assuming", ...(changes), ["find", { "detail": "?detail", "kind": "?kind", "subject": "?subject" }, ["and", ["baseline_violation", "?kind", "?subject", "?detail"], ["not", ["policy_violation", "?kind", "?subject", "?detail"]]]]], { "database": db });
  const current = yield* evaluateRepoPolicy(lion, policyProgram, candidate);
  const toViolation = (row: Record<string, unknown>) => ({ "detail": String((row.detail ?? "")), "kind": String((row.kind ?? "")), "proofValid": true, "subject": String((row.subject ?? "")), "why": null });
  const newViolations = newOutcome.ok && Array.isArray(newOutcome.value) ? ((newOutcome.value as Record<string, unknown>[])).map(toViolation) : [];
  const resolvedViolations = resolvedOutcome.ok && Array.isArray(resolvedOutcome.value) ? ((resolvedOutcome.value as Record<string, unknown>[])).map(toViolation) : [];
  return { current, newViolations, resolvedViolations };
});

export const readPolicyThresholds = (policyProgram: unknown): PolicyThresholds => {
  const factRows = ((((Array.isArray(policyProgram) ? policyProgram : [])).filter(((form) => Array.isArray(form) && (form[0] === "fact")))).flatMap(((form) => form.slice(1)))).filter(((row) => Array.isArray(row)));
  const findRow = (name: string) => factRows.find(((row) => row[0] === name));
  const complexityRow = findRow("complexity_ceiling");
  const floorRow = findRow("spec_coverage_floor");
  const staleRow = findRow("mutation_stale_ceiling");
  return { "complexityCeiling": ((typeof ((complexityRow ?? ([] as readonly unknown[])))[1]) === "number" ? ((complexityRow ?? ([] as readonly unknown[])))[1] : 0), "mutationStaleCeiling": ((typeof ((staleRow ?? ([] as readonly unknown[])))[1]) === "number" ? ((staleRow ?? ([] as readonly unknown[])))[1] : 0), "specCoverageFloor": { "universalTheorems": ((typeof ((floorRow ?? ([] as readonly unknown[])))[3]) === "number" ? ((floorRow ?? ([] as readonly unknown[])))[3] : 0), "verifiableFns": ((typeof ((floorRow ?? ([] as readonly unknown[])))[2]) === "number" ? ((floorRow ?? ([] as readonly unknown[])))[2] : 0), "verifiedKernels": ((typeof ((floorRow ?? ([] as readonly unknown[])))[1]) === "number" ? ((floorRow ?? ([] as readonly unknown[])))[1] : 0) } };
};

export const extractPolicyViolationKinds = (policyProgram: unknown): string[] => {
  const kinds = new Set<string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    {
      if ((((Array.isArray(form) && (form[0] === "rule")) && Array.isArray(form[1])) && (form[1][0] === "policy_violation")) && ((typeof form[1][1]) === "string")) {
        {
          kinds.add(form[1][1]);
        }
      }
    }
  }
  return ([...(kinds)]).sort();
};

export const extractPolicyHints = (policyProgram: unknown): ReadonlyMap<string, string> => {
  const hints = new Map<string, string>();
  const forms = Array.isArray(policyProgram) ? policyProgram : [];
  for (const form of forms) {
    {
      if (!(Array.isArray(form)) || (form[0] !== "fact")) {
        {
          continue;
        }
      }
      for (const row of form.slice(1)) {
        {
          if (((Array.isArray(row) && (row[0] === "policy_hint")) && ((typeof row[1]) === "string")) && ((typeof row[2]) === "string")) {
            {
              hints.set(row[1], row[2]);
            }
          }
        }
      }
    }
  }
  return hints;
};

const getDefaultPolicyHints = (): ReadonlyMap<string, string> => {
  if (cachedDefaultPolicyHints === undefined) {
    {
      cachedDefaultPolicyHints = extractPolicyHints(loadPolicyProgram(REPOSITORY));
    }
  }
  return cachedDefaultPolicyHints;
};

export const formatPolicyHint = (violation: Pick<PolicyViolation, "detail" | "kind" | "subject">, hints: ReadonlyMap<string, string> = getDefaultPolicyHints()): string | undefined => {
  const template = hints.get(violation.kind);
  if (template !== undefined) {
    {
      return ((template.replaceAll("{subject_json}", JSON.stringify(violation.subject))).replaceAll("{subject}", violation.subject)).replaceAll("{detail}", violation.detail);
    }
  }
  for (const ext of POLICY_EXTENSIONS) {
    {
      const extHint = ext.formatHint === undefined ? undefined : ext.formatHint(violation);
      if (extHint !== undefined) {
        {
          return extHint;
        }
      }
    }
  }
  return undefined;
};
