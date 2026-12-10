/**
 * Modular policy extension enforcing AI-agent development hygiene invariants:
 * - Shrink-only file-size budget (`<= 600` LOC for new handwritten non-test `.ts` files; monotonic shrink ratchet via `policy/file-size-baseline.json`).
 * - Shrink-only handwritten dead-export ratchet in `packages/core/src/` (via `policy/dead-handwritten-exports-baseline.json`).
 * - Command-existence check ensuring every `bun run <script>` and `bun run packages/<file>.ts` documented in `AGENTS.md` exists.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import {
  canHaveModifiers,
  createSourceFile,
  getModifiers,
  isClassDeclaration,
  isExportDeclaration,
  isFunctionDeclaration,
  isIdentifier,
  isImportDeclaration,
  isNamedExports,
  isNamedImports,
  isNamespaceImport,
  isStringLiteral,
  isVariableStatement,
  ScriptTarget,
  SyntaxKind,
} from "typescript";
import type { PolicyExtensionSpec } from "./types.ts";

const SKIP_DIRS = new Set([
  ".git",
  ".turbo",
  "coverage",
  "dist",
  "node_modules",
]);
const GENERATED_SPEC_PREFIX = "// Generated from specs/";
const DEFAULT_FILE_SIZE_CEILING = 600;
const DEFAULT_SHRINK_STEP = 25;

const CORE_ENTRYPOINTS = new Set([
  "packages/core/src/index.ts",
  "packages/core/src/effect.ts",
  "packages/core/src/dsl.ts",
  "packages/core/src/analysis/index.ts",
  "packages/core/src/errors/index.ts",
  "packages/core/src/evaluation/index.ts",
  "packages/core/src/logic/index.ts",
  "packages/core/src/modules/index.ts",
  "packages/core/src/numbers/index.ts",
  "packages/core/src/schemas/index.ts",
]);

const walkTsFiles = (dir: string, out: string[] = []): string[] => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        walkTsFiles(join(dir, entry.name), out);
      }
    } else if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
};

interface FileSizeBaseline {
  readonly ceiling: number;
  readonly files: Readonly<Record<string, number>>;
  readonly shrinkStep: number;
}

const loadFileSizeBaseline = (repoRoot: string): FileSizeBaseline => {
  const abs = join(repoRoot, "policy", "file-size-baseline.json");
  if (!existsSync(abs)) {
    return {
      ceiling: DEFAULT_FILE_SIZE_CEILING,
      files: {},
      shrinkStep: DEFAULT_SHRINK_STEP,
    };
  }
  const parsed = JSON.parse(
    readFileSync(abs, "utf8")
  ) as Partial<FileSizeBaseline>;
  return {
    ceiling: parsed.ceiling ?? DEFAULT_FILE_SIZE_CEILING,
    files: parsed.files ?? {},
    shrinkStep: parsed.shrinkStep ?? DEFAULT_SHRINK_STEP,
  };
};

const loadDeadExportBaseline = (
  repoRoot: string
): Readonly<Record<string, readonly string[]>> => {
  const abs = join(
    repoRoot,
    "policy",
    "dead-handwritten-exports-baseline.json"
  );
  if (!existsSync(abs)) {
    return {};
  }
  const parsed = JSON.parse(readFileSync(abs, "utf8")) as {
    readonly exports?: Readonly<Record<string, readonly string[]>>;
  };
  return parsed.exports ?? {};
};

/** Collects file-size budget violations and stale shrink-baseline entries across `packages/<pkg>/src/`. */
export const collectFileSizeBudgetAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  const baseline = loadFileSizeBaseline(repoRoot);
  const pkgRoot = join(repoRoot, "packages");
  const seenFiles = new Set<string>();
  if (existsSync(pkgRoot)) {
    for (const pkg of readdirSync(pkgRoot).sort()) {
      const srcDir = join(pkgRoot, pkg, "src");
      for (const abs of walkTsFiles(srcDir).sort()) {
        const rel = relative(repoRoot, abs).replaceAll("\\", "/");
        if (rel.includes("/tests/") || rel.endsWith(".test.ts")) {
          continue;
        }
        const text = readFileSync(abs, "utf8");
        if (text.startsWith(GENERATED_SPEC_PREFIX)) {
          continue;
        }
        seenFiles.add(rel);
        const lines = text.split(/\r?\n/).length;
        const baseLimit = baseline.files[rel];
        const allowed = baseLimit ?? baseline.ceiling;
        if (lines > allowed) {
          atoms.push(["file_size_violation", ["quote", rel], lines, allowed]);
        } else if (
          baseLimit !== undefined &&
          (lines <= baseline.ceiling ||
            baseLimit - lines >= baseline.shrinkStep)
        ) {
          atoms.push([
            "stale_file_size_baseline",
            ["quote", rel],
            lines,
            baseLimit,
          ]);
        }
      }
    }
  }
  for (const [rel, baseLimit] of Object.entries(baseline.files)) {
    if (!seenFiles.has(rel)) {
      atoms.push(["stale_file_size_baseline", ["quote", rel], 0, baseLimit]);
    }
  }
  return atoms;
};

const resolveCoreSpecifier = (
  repoRoot: string,
  coreRoot: string,
  fromAbs: string,
  spec: string
): string | undefined => {
  let raw: string;
  if (spec.startsWith("@/")) {
    raw = join(coreRoot, spec.slice(2));
  } else if (spec.startsWith(".")) {
    raw = resolve(dirname(fromAbs), spec);
  } else {
    return undefined;
  }
  for (const cand of [raw, `${raw}.ts`, join(raw, "index.ts")]) {
    if (existsSync(cand) && statSync(cand).isFile()) {
      return relative(repoRoot, cand).replaceAll("\\", "/");
    }
  }
  return undefined;
};

/** Collects unimported internal value exports in handwritten `packages/core/src/` files against the shrink-only baseline. */
export const collectDeadHandwrittenExportAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  const coreRoot = join(repoRoot, "packages", "core", "src");
  if (!existsSync(coreRoot)) {
    return atoms;
  }
  const allPkgTs = walkTsFiles(join(repoRoot, "packages"));
  const importedNames = new Set<string>();
  const starExportedFiles = new Set<string>();

  for (const abs of allPkgTs) {
    const sf = createSourceFile(
      abs,
      readFileSync(abs, "utf8"),
      ScriptTarget.Latest,
      true
    );
    for (const st of sf.statements) {
      if (isImportDeclaration(st) && st.importClause?.namedBindings) {
        if (isNamedImports(st.importClause.namedBindings)) {
          for (const el of st.importClause.namedBindings.elements) {
            importedNames.add((el.propertyName ?? el.name).text);
          }
        } else if (
          isNamespaceImport(st.importClause.namedBindings) &&
          isStringLiteral(st.moduleSpecifier)
        ) {
          const resolved = resolveCoreSpecifier(
            repoRoot,
            coreRoot,
            abs,
            st.moduleSpecifier.text
          );
          if (resolved !== undefined) {
            starExportedFiles.add(resolved);
          }
        }
      } else if (isExportDeclaration(st)) {
        if (st.exportClause && isNamedExports(st.exportClause)) {
          for (const el of st.exportClause.elements) {
            importedNames.add((el.propertyName ?? el.name).text);
          }
        } else if (
          !st.exportClause &&
          st.moduleSpecifier &&
          isStringLiteral(st.moduleSpecifier)
        ) {
          const resolved = resolveCoreSpecifier(
            repoRoot,
            coreRoot,
            abs,
            st.moduleSpecifier.text
          );
          if (resolved !== undefined) {
            starExportedFiles.add(resolved);
          }
        }
      }
    }
  }

  const baseline = loadDeadExportBaseline(repoRoot);
  const currentDead = new Map<string, Set<string>>();

  for (const abs of walkTsFiles(coreRoot).sort()) {
    const rel = relative(repoRoot, abs).replaceAll("\\", "/");
    if (
      rel.includes("/tests/") ||
      rel.endsWith(".test.ts") ||
      CORE_ENTRYPOINTS.has(rel) ||
      starExportedFiles.has(rel)
    ) {
      continue;
    }
    const text = readFileSync(abs, "utf8");
    if (text.startsWith(GENERATED_SPEC_PREFIX)) {
      continue;
    }
    const sf = createSourceFile(rel, text, ScriptTarget.Latest, true);
    const baseSet = new Set(baseline[rel] ?? []);
    const fileDead = new Set<string>();
    for (const st of sf.statements) {
      const mods = canHaveModifiers(st) ? getModifiers(st) : undefined;
      if (!mods?.some((m) => m.kind === SyntaxKind.ExportKeyword)) {
        continue;
      }
      const names: string[] = [];
      if (isVariableStatement(st)) {
        for (const decl of st.declarationList.declarations) {
          if (isIdentifier(decl.name)) {
            names.push(decl.name.text);
          }
        }
      } else if (
        (isFunctionDeclaration(st) || isClassDeclaration(st)) &&
        st.name !== undefined
      ) {
        names.push(st.name.text);
      }
      for (const name of names) {
        if (!importedNames.has(name)) {
          fileDead.add(name);
          if (!baseSet.has(name)) {
            atoms.push([
              "dead_handwritten_export",
              ["quote", rel],
              ["quote", name],
            ]);
          }
        }
      }
    }
    currentDead.set(rel, fileDead);
  }

  for (const [rel, symbols] of Object.entries(baseline)) {
    const stillDead = currentDead.get(rel);
    for (const sym of symbols) {
      if (!stillDead?.has(sym)) {
        atoms.push([
          "stale_dead_export_baseline",
          ["quote", rel],
          ["quote", sym],
        ]);
      }
    }
  }
  return atoms;
};

const BUN_RUN_RE = /\bbun run ([A-Za-z0-9_./:-]+)/g;

/** Audits every `bun run <script|file.ts>` referenced in `AGENTS.md` to ensure the target exists. */
export const collectAgentsDocCommandAtoms = (
  repoRoot: string
): readonly unknown[] => {
  const atoms: unknown[] = [];
  const agentsPath = join(repoRoot, "AGENTS.md");
  const pkgPath = join(repoRoot, "package.json");
  if (!(existsSync(agentsPath) && existsSync(pkgPath))) {
    return atoms;
  }
  const agentsText = readFileSync(agentsPath, "utf8");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    readonly scripts?: Readonly<Record<string, string>>;
  };
  const scripts = pkg.scripts ?? {};
  const seen = new Set<string>();
  for (const match of agentsText.matchAll(BUN_RUN_RE)) {
    const target = match[1];
    if (target === undefined || seen.has(target)) {
      continue;
    }
    seen.add(target);
    if (
      target.includes("/") ||
      target.endsWith(".ts") ||
      target.endsWith(".js")
    ) {
      if (!existsSync(join(repoRoot, target))) {
        atoms.push([
          "missing_agents_doc_command",
          ["quote", `bun run ${target}`],
          ["quote", target],
        ]);
      }
    } else if (!(target in scripts)) {
      atoms.push([
        "missing_agents_doc_command",
        ["quote", `bun run ${target}`],
        ["quote", `package.json#scripts.${target}`],
      ]);
    }
  }
  return atoms;
};

export const collectAgentHygieneAtoms = (
  repoRoot: string
): readonly unknown[] => [
  ...collectFileSizeBudgetAtoms(repoRoot),
  ...collectDeadHandwrittenExportAtoms(repoRoot),
  ...collectAgentsDocCommandAtoms(repoRoot),
];

export const agentHygieneExtension: PolicyExtensionSpec = {
  collectAtoms: (repoRoot) => collectAgentHygieneAtoms(repoRoot),
  name: "agent-hygiene",
};
