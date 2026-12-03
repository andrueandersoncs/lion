/**
 * Sound new-file consumer resolution for `bun run affected`.
 *
 * Resolves brand-new TypeScript/JavaScript modules under `packages/<pkg>/src/`
 * to their transitive static importers and same-package directory scanners
 * (`readdirSync` / `readdir` / `globSync`) so adding a modular plugin or test
 * file runs only affected consumer tests instead of the entire package.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import type { ReachMap } from "./affected.ts";
import { extractModuleImports } from "./policy.ts";

const SOURCE_MODULE_RE = /^packages\/([^/]+)\/src\/.+\.(?:ts|tsx|mts|js|mjs)$/;
const TEST_MODULE_RE = /\.(?:test|spec)\.(?:ts|tsx|mts|js|mjs)$/;
const JS_EXT_RE = /\.(?:js|mjs)$/;
const TRAILING_SLASH_RE = /\/+$/;
const DYNAMIC_IMPORT_RE = /\bimport\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g;
const DIR_SCAN_CALL_RE = /\b(?:readdirSync|readdir|globSync)\b/;
const QUOTED_PATH_RE = /["']([^"'\n]+)["']/g;
const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".js", ".mjs"] as const;

const isScannableModule = (name: string): boolean =>
  !name.endsWith(".d.ts") &&
  MODULE_EXTENSIONS.some((ext) => name.endsWith(ext));

const walkPackageModules = (
  repoRoot: string,
  pkgDir: string
): readonly string[] => {
  const out: string[] = [];
  const rootDir = join(repoRoot, pkgDir);
  if (!existsSync(rootDir)) {
    return out;
  }
  const visit = (absDir: string, relDir: string, recurse: boolean): void => {
    for (const entry of readdirSync(absDir, { withFileTypes: true })) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name.startsWith(".")
      ) {
        continue;
      }
      const nextRel = `${relDir}/${entry.name}`;
      const nextAbs = join(absDir, entry.name);
      if (entry.isDirectory()) {
        if (recurse || entry.name === "src") {
          visit(nextAbs, nextRel, true);
        }
      } else if (entry.isFile() && isScannableModule(entry.name)) {
        out.push(nextRel);
      }
    }
  };
  visit(rootDir, pkgDir, false);
  return out;
};

const resolveRelativeModuleTarget = (
  importerRel: string,
  specifier: string,
  knownPackageFiles: ReadonlySet<string>
): string | undefined => {
  if (!(specifier.startsWith("./") || specifier.startsWith("../"))) {
    return undefined;
  }
  const base = posix.normalize(posix.join(dirname(importerRel), specifier));
  if (knownPackageFiles.has(base)) {
    return base;
  }
  const withoutJs = base.replace(JS_EXT_RE, "");
  for (const ext of MODULE_EXTENSIONS) {
    if (knownPackageFiles.has(`${withoutJs}${ext}`)) {
      return `${withoutJs}${ext}`;
    }
    if (knownPackageFiles.has(`${base}/index${ext}`)) {
      return `${base}/index${ext}`;
    }
  }
  return undefined;
};

interface DirScannerInfo {
  readonly dir: string;
  readonly file: string;
  readonly literals: ReadonlySet<string>;
  readonly scansOwnDir: boolean;
}

interface PackageConsumerIndex {
  readonly dirScanners: readonly DirScannerInfo[];
  readonly reverseImports: ReadonlyMap<string, ReadonlySet<string>>;
}

const collectRuntimeSpecifiers = (
  source: string,
  file: string
): ReadonlySet<string> => {
  const specifiers = new Set<string>();
  for (const imp of extractModuleImports(source, file)) {
    if (!imp.isTypeOnly) {
      specifiers.add(imp.specifier);
    }
  }
  for (const match of source.matchAll(DYNAMIC_IMPORT_RE)) {
    if (match[1] !== undefined) {
      specifiers.add(match[1]);
    }
  }
  return specifiers;
};

const extractDirScannerInfo = (
  source: string,
  file: string
): DirScannerInfo | undefined => {
  if (!DIR_SCAN_CALL_RE.test(source)) {
    return undefined;
  }
  const literals = new Set<string>();
  for (const match of source.matchAll(QUOTED_PATH_RE)) {
    const lit = match[1];
    if (lit !== undefined && lit.length >= 2 && lit.length <= 120) {
      literals.add(lit.replace(TRAILING_SLASH_RE, ""));
    }
  }
  return {
    dir: dirname(file),
    file,
    literals,
    scansOwnDir:
      source.includes("import.meta.dirname") || source.includes("__dirname"),
  };
};

const readModuleText = (repoRoot: string, file: string): string | undefined => {
  try {
    return readFileSync(join(repoRoot, file), "utf8");
  } catch {
    return undefined;
  }
};

const buildPackageConsumerIndex = (
  repoRoot: string,
  pkgDir: string
): PackageConsumerIndex => {
  const files = walkPackageModules(repoRoot, pkgDir);
  const fileSet = new Set(files);
  const reverseImports = new Map<string, Set<string>>();
  const dirScanners: DirScannerInfo[] = [];

  for (const file of files) {
    const source = readModuleText(repoRoot, file);
    if (source === undefined) {
      continue;
    }
    for (const spec of collectRuntimeSpecifiers(source, file)) {
      const target = resolveRelativeModuleTarget(file, spec, fileSet);
      if (target !== undefined) {
        const list = reverseImports.get(target) ?? new Set<string>();
        list.add(file);
        reverseImports.set(target, list);
      }
    }
    const scanner = extractDirScannerInfo(source, file);
    if (scanner !== undefined) {
      dirScanners.push(scanner);
    }
  }

  return { dirScanners, reverseImports };
};

const scannerWatchesDir = (
  scanner: DirScannerInfo,
  targetDir: string,
  pkgDir: string
): boolean => {
  if (scanner.scansOwnDir && scanner.dir === targetDir) {
    return true;
  }
  const pkgRelDir = targetDir.startsWith(`${pkgDir}/`)
    ? targetDir.slice(pkgDir.length + 1)
    : targetDir;
  for (const lit of scanner.literals) {
    if (
      lit === targetDir ||
      lit === pkgRelDir ||
      targetDir.startsWith(`${lit}/`) ||
      pkgRelDir.startsWith(`${lit}/`)
    ) {
      return true;
    }
  }
  return false;
};

const directConsumersOf = (
  file: string,
  pkgDir: string,
  index: PackageConsumerIndex,
  mappedTestSet: ReadonlySet<string>
): ReadonlySet<string> => {
  const consumers = new Set<string>();
  for (const importer of index.reverseImports.get(file) ?? []) {
    consumers.add(importer);
  }
  const targetDir = dirname(file);
  for (const scanner of index.dirScanners) {
    if (
      scanner.file !== file &&
      scannerWatchesDir(scanner, targetDir, pkgDir)
    ) {
      consumers.add(scanner.file);
    }
  }
  if (TEST_MODULE_RE.test(file) && mappedTestSet.has(file)) {
    consumers.add(file);
  }
  return consumers;
};

const collectNewFileCandidates = (
  repoRoot: string,
  files: readonly string[],
  knownFiles: ReadonlySet<string>,
  mappedPackages: ReadonlySet<string>
): readonly { readonly file: string; readonly pkgDir: string }[] => {
  const candidates: { readonly file: string; readonly pkgDir: string }[] = [];
  for (const file of files) {
    if (knownFiles.has(file) || file.endsWith(".d.ts")) {
      continue;
    }
    const match = SOURCE_MODULE_RE.exec(file);
    if (match === null) {
      continue;
    }
    const pkgDir = `packages/${match[1]}`;
    if (mappedPackages.has(pkgDir) && existsSync(join(repoRoot, file))) {
      candidates.push({ file, pkgDir });
    }
  }
  return candidates;
};

const traceConsumersToMapped = (
  file: string,
  pkgDir: string,
  index: PackageConsumerIndex,
  mappedTests: ReadonlySet<string>,
  reachedFiles: ReadonlySet<string>
): readonly string[] | undefined => {
  const initial = directConsumersOf(file, pkgDir, index, mappedTests);
  if (initial.size === 0) {
    return undefined;
  }
  const resolved = new Set<string>();
  const visited = new Set<string>([file]);
  const queue: string[] = [];
  for (const consumer of initial) {
    if (consumer === file) {
      resolved.add(file);
    } else {
      queue.push(consumer);
    }
  }
  while (queue.length > 0) {
    const node = queue.shift();
    if (node === undefined || visited.has(node)) {
      continue;
    }
    visited.add(node);
    if (mappedTests.has(node) || reachedFiles.has(node)) {
      resolved.add(node);
      continue;
    }
    const next = directConsumersOf(node, pkgDir, index, mappedTests);
    const unvisited = [...next].filter((c) => !visited.has(c));
    if (unvisited.length === 0) {
      return undefined;
    }
    queue.push(...unvisited);
  }
  return resolved.size > 0 ? [...resolved].sort() : undefined;
};

/**
 * Soundly resolves consumer files for brand-new TypeScript/JavaScript modules
 * under `packages/<pkg>/src/` so adding a modular plugin or test file does not
 * fall back to running every test in the package.
 */
export const resolveScopedNewFileConsumers = (
  repoRoot: string,
  files: readonly string[],
  map: Pick<ReachMap, "files" | "tests">
): readonly (readonly [string, readonly string[]])[] => {
  if (map.files === undefined) {
    return [];
  }
  const mappedPackages = new Set([
    ...map.tests.map((t) => t.package),
    ...map.tests.flatMap((t) => t.packages),
  ]);
  const candidates = collectNewFileCandidates(
    repoRoot,
    files,
    new Set(map.files),
    mappedPackages
  );
  if (candidates.length === 0) {
    return [];
  }

  const mappedTests = new Set(map.tests.map((t) => t.test));
  const reachedFiles = new Set(map.tests.flatMap((t) => t.reaches));
  const indexByPkg = new Map<string, PackageConsumerIndex>();
  const scoped: (readonly [string, readonly string[]])[] = [];

  for (const { file, pkgDir } of candidates) {
    const index =
      indexByPkg.get(pkgDir) ?? buildPackageConsumerIndex(repoRoot, pkgDir);
    indexByPkg.set(pkgDir, index);
    const consumers = traceConsumersToMapped(
      file,
      pkgDir,
      index,
      mappedTests,
      reachedFiles
    );
    if (consumers !== undefined) {
      scoped.push([file, consumers]);
    }
  }

  return scoped.sort(([a], [b]) => a.localeCompare(b));
};
