/**
 * Repository static-analysis fact collectors for the declarative 5-in-1 Lion policy gate.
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
import { parseJsonWithTrailingCommas } from "./lockfile-workspace-versions.ts";
import type {
  FileImportFact,
  ModuleImport,
  RuntimeImportFact,
  SourceFileFact,
  VersionSourceFact,
  WorkspaceDepRangeFact,
  WorkspacePackageFact,
} from "./policy.ts";

export {
  collectDocsCoverageData,
  collectGuaranteeData,
  extractReleaseGuidesFromModel,
  parseDocGuarantees,
} from "./policy-docs-collectors.ts";

interface PkgJson {
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: Readonly<Record<string, string>>;
  readonly exports?: Readonly<Record<string, unknown>>;
  readonly name?: string;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly private?: boolean;
  readonly version?: string;
}

const CLI_VERSION_RE = /export\s+const\s+VERSION\s*=\s*"([^"]+)"/;
const MCP_VERSION_RE = /version:\s*"([^"]+)"/;

const DEP_SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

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
  const imports: ModuleImport[] = [];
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
  if (target.startsWith(".") && fileRel.startsWith("packages/core/src/")) {
    const resolved = relative(
      join(repoRoot, "packages/core/src"),
      resolve(dirname(join(repoRoot, fileRel)), target)
    ).replaceAll("\\", "/");
    if (!resolved.startsWith("..")) {
      return resolved.split("/")[0] ?? "external";
    }
  }
  return "external";
};

const collectDepNames = (pkg: PkgJson): string[] => {
  const names: string[] = [];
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
  const workspacePkgs: WorkspacePackageFact[] = [];
  const rawDeps: [string, string][] = [];
  const versionSources: VersionSourceFact[] = [];
  const coreExports: string[] = [];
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
  const workspaceDeps = rawDeps.filter(([, to]) => pkgNames.has(to));
  return { coreExports, versionSources, workspaceDeps, workspacePkgs };
};

export const collectCliVersionSources = (
  repoRoot: string
): VersionSourceFact[] => {
  const out: VersionSourceFact[] = [];
  const checks: readonly (readonly [string, RegExp])[] = [
    ["packages/cli/src/index.ts", CLI_VERSION_RE],
    ["packages/cli/src/mcp.ts", MCP_VERSION_RE],
  ];
  for (const [relPath, pattern] of checks) {
    const absPath = join(repoRoot, relPath);
    if (!existsSync(absPath)) {
      continue;
    }
    const match = pattern.exec(readFileSync(absPath, "utf8"));
    const ver = match?.[1];
    if (ver) {
      out.push({ pkg: "@lionlang/cli", source: relPath, version: ver });
    }
  }
  return out;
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
  const edges: RuntimeImportFact[] = [];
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
  const edges: RuntimeImportFact[] = [];
  for (const pkgName of pkgNames) {
    for (const absPath of walkTsFiles(join(packagesDir, pkgName))) {
      const rel = relative(repoRoot, absPath).replaceAll("\\", "/");
      if (isRuntimeCycleCandidate(rel)) {
        edges.push(...collectFileRuntimeImports(repoRoot, absPath, rel));
      }
    }
  }
  return edges;
};

const CURATED_CORE_ENTRYPOINTS: ReadonlySet<string> = new Set(["index.ts"]);

const coreSubpathForEntry = (sub: string): string => {
  if (sub === "index.ts") {
    return ".";
  }
  if (sub.endsWith("/index.ts")) {
    return `./${sub.slice(0, -"/index.ts".length)}`;
  }
  return `./${sub.slice(0, -3)}`;
};

export const collectCoreSourceData = (repoRoot: string) => {
  const coreSrcRoot = join(repoRoot, "packages/core/src");
  const sourceFiles: SourceFileFact[] = [];
  const fileImports: FileImportFact[] = [];
  const coreModules: string[] = [];
  for (const absPath of walkTsFiles(coreSrcRoot)) {
    const rel = relative(repoRoot, absPath).replaceAll("\\", "/");
    const sub = relative(coreSrcRoot, absPath).replaceAll("\\", "/");
    const isTest = sub.includes("/tests/") || sub.endsWith(".test.ts");
    const layer = sub.split("/")[0] ?? "root";
    sourceFiles.push({ isTest, layer, path: rel, pkg: "@lionlang/core" });
    if (!isTest && sub.endsWith(".ts") && CURATED_CORE_ENTRYPOINTS.has(sub)) {
      coreModules.push(coreSubpathForEntry(sub));
    }
    const text = readFileSync(absPath, "utf8");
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
  return { coreModules, fileImports, sourceFiles };
};

const normalizeWorkspaceDir = (dir: string): string => (dir === "" ? "." : dir);

const extractSectionDeps = (
  dir: string,
  manifest: Record<string, unknown>
): WorkspaceDepRangeFact[] => {
  const out: WorkspaceDepRangeFact[] = [];
  for (const section of DEP_SECTIONS) {
    const record = manifest[section];
    if (
      typeof record !== "object" ||
      record === null ||
      Array.isArray(record)
    ) {
      continue;
    }
    for (const [pkg, range] of Object.entries(
      record as Record<string, unknown>
    )) {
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
  const workspaceDeclaredDeps: WorkspaceDepRangeFact[] = [];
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
  const lockfileWorkspaceDeps: WorkspaceDepRangeFact[] = [];
  const parsed = parseJsonWithTrailingCommas(
    readFileSync(lockPath, "utf8")
  ) as { workspaces?: Record<string, Record<string, unknown>> };
  for (const [rawDir, ws] of Object.entries(parsed.workspaces ?? {})) {
    if (typeof ws === "object" && ws !== null) {
      lockfileWorkspaceDeps.push(
        ...extractSectionDeps(normalizeWorkspaceDir(rawDir), ws)
      );
    }
  }
  return { lockfileWorkspaceDeps, workspaceDeclaredDeps };
};
