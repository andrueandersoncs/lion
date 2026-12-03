#!/usr/bin/env bun
// Host audit probe for `full-repo-spec-extraction`:
// Empirically inventories every non-test `.ts`/`.tsx` source file across all 10
// Lion workspace packages via TypeScript AST, measures current Lion-spec
// extraction coverage, catalogs handwritten registries/barrels and TypeScript
// AST policy scanners, audits extractor/Biome/gitattributes readiness, and
// inspects inter-package dependencies & bundler constraints.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(
  readFileSync("packages/core/package.json", "utf8")
).version;
const day = new Date().toISOString().slice(0, 10);

const HOST_IMPORT_PREFIXES = [
  "node:",
  "bun:",
  "bun",
  "effect",
  "@effect/",
  "react",
  "@tanstack/",
  "vite",
  "vitest",
  "@playwright/",
  "playwright",
  "ai",
  "@ai-sdk/",
  "hono",
  "zod",
  "typescript",
  "@xyflow/",
  "lucide-react",
  "elkjs",
  "tailwindcss",
  "cloudflare:",
];

const isTestFile = (rel) =>
  rel.endsWith(".test.ts") ||
  rel.endsWith(".test.tsx") ||
  rel.includes("/tests/") ||
  rel.includes("/e2e/");

const walkSources = (dir, out) => {
  if (!existsSync(dir)) {
    return;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".output" ||
      entry.name.startsWith(".")
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkSources(full, out);
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(full);
    }
  }
};

const isExportedVariable = (stmt) =>
  ts.isVariableStatement(stmt) &&
  ts.canHaveModifiers(stmt) &&
  Boolean(
    ts.getModifiers(stmt)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  );

const isArrayInitializer = (init) =>
  Boolean(
    init &&
      (ts.isArrayLiteralExpression(init) ||
        (ts.isAsExpression(init) &&
          ts.isArrayLiteralExpression(init.expression)))
  );

const collectImportsAndArrays = (sf) => {
  const imports = [];
  let exportedArrays = 0;
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier) &&
      stmt.importClause?.isTypeOnly !== true
    ) {
      imports.push(stmt.moduleSpecifier.text);
    }
    if (isExportedVariable(stmt)) {
      for (const decl of stmt.declarationList.declarations) {
        if (isArrayInitializer(decl.initializer)) {
          exportedArrays += 1;
        }
      }
    }
  }
  return { exportedArrays, imports };
};

const classifyTsFile = (rel, source, imports) => {
  if (source.startsWith("// Generated from specs/")) {
    return "generated-from-lion-spec";
  }
  if (rel.endsWith("routeTree.gen.ts")) {
    return "generated-external";
  }
  if (rel.endsWith(".tsx")) {
    return "ui-jsx-tsx";
  }
  if (imports.includes("typescript")) {
    return "ts-ast-scanner-or-tooling";
  }
  const hasHostImport = imports.some((spec) =>
    HOST_IMPORT_PREFIXES.some(
      (prefix) => spec === prefix || spec.startsWith(prefix)
    )
  );
  return hasHostImport ? "host-io-or-framework" : "pure-ts-extractable";
};

const analyzeTsFile = (rel, source) => {
  const sf = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    false,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const { exportedArrays, imports } = collectImportsAndArrays(sf);
  return {
    category: classifyTsFile(rel, source, imports),
    exportedArrays,
    hasDynamicImport: source.includes("import("),
    lines: source.split("\n").length,
    rel,
    usesTsCompilerApi: imports.includes("typescript"),
  };
};

// 1. Inventory all 10 packages
const pkgDirs = readdirSync("packages", { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

const perPackage = {};
const totals = {
  generatedExternal: 0,
  generatedFromLionSpec: 0,
  hostIoOrFramework: 0,
  pureTsExtractable: 0,
  totalNonTestFiles: 0,
  tsAstScannerOrTooling: 0,
  uiJsxTsx: 0,
};
const tsAstPolicyFiles = [];
const pureOuterCandidates = [];
const registryArrayFiles = [];
const bundledPackages = [];
const bunToolingPackages = [];
const workspaceEdges = [];

for (const pkg of pkgDirs) {
  const pkgRoot = join("packages", pkg);
  const pkgJsonPath = join(pkgRoot, "package.json");
  const pkgJson = existsSync(pkgJsonPath)
    ? JSON.parse(readFileSync(pkgJsonPath, "utf8"))
    : {};
  const buildScript = pkgJson.scripts?.build ?? "";
  if (
    buildScript.includes("tsdown") ||
    buildScript.includes("vite") ||
    buildScript.includes("bun build")
  ) {
    bundledPackages.push(pkg);
  } else {
    bunToolingPackages.push(pkg);
  }
  const deps = {
    ...pkgJson.dependencies,
    ...pkgJson.devDependencies,
  };
  for (const dep of Object.keys(deps).sort()) {
    if (dep.startsWith("@lionlang/")) {
      workspaceEdges.push(`${pkg} -> ${dep.slice("@lionlang/".length)}`);
    }
  }

  const files = [];
  walkSources(join(pkgRoot, "src"), files);
  // Include top-level entry scripts in packages/metrics, packages/history, packages/examples
  for (const entry of readdirSync(pkgRoot, { withFileTypes: true }).sort(
    (a, b) => a.name.localeCompare(b.name)
  )) {
    if (
      entry.isFile() &&
      entry.name.endsWith(".ts") &&
      !entry.name.endsWith(".d.ts") &&
      entry.name !== "vitest.config.ts" &&
      entry.name !== "tsdown.config.ts" &&
      entry.name !== "vite.config.ts" &&
      entry.name !== "playwright.config.ts"
    ) {
      files.push(join(pkgRoot, entry.name));
    }
  }

  const stats = {
    generatedExternal: 0,
    generatedFromLionSpec: 0,
    hostIoOrFramework: 0,
    pureTsExtractable: 0,
    totalNonTestFiles: 0,
    tsAstScannerOrTooling: 0,
    uiJsxTsx: 0,
  };

  for (const abs of files) {
    const rel = relative(process.cwd(), abs).replaceAll("\\", "/");
    if (isTestFile(rel)) {
      continue;
    }
    const info = analyzeTsFile(rel, readFileSync(abs, "utf8"));
    stats.totalNonTestFiles += 1;
    totals.totalNonTestFiles += 1;
    if (info.category === "generated-from-lion-spec") {
      stats.generatedFromLionSpec += 1;
      totals.generatedFromLionSpec += 1;
    } else if (info.category === "generated-external") {
      stats.generatedExternal += 1;
      totals.generatedExternal += 1;
    } else if (info.category === "ui-jsx-tsx") {
      stats.uiJsxTsx += 1;
      totals.uiJsxTsx += 1;
    } else if (info.category === "ts-ast-scanner-or-tooling") {
      stats.tsAstScannerOrTooling += 1;
      totals.tsAstScannerOrTooling += 1;
      if (rel.includes("policy")) {
        tsAstPolicyFiles.push(rel);
      }
    } else if (info.category === "host-io-or-framework") {
      stats.hostIoOrFramework += 1;
      totals.hostIoOrFramework += 1;
    } else {
      stats.pureTsExtractable += 1;
      totals.pureTsExtractable += 1;
      if (pkg !== "core") {
        pureOuterCandidates.push({ lines: info.lines, rel });
      }
    }
    if (info.exportedArrays > 0 && !info.rel.startsWith("packages/core/")) {
      registryArrayFiles.push(rel);
    }
  }
  perPackage[pkg] = stats;
}

// 2. Inventory specs/
const specFiles = readdirSync("specs")
  .filter((f) => f.endsWith(".lion.json"))
  .sort();
const specsByPkg = {};
const specsByTier = {};
let totalTheorems = 0;
for (const file of specFiles) {
  const spec = JSON.parse(readFileSync(join("specs", file), "utf8"));
  const target = spec.target ?? "";
  const pkgMatch = /^packages\/([^/]+)\//.exec(target);
  const pkg = pkgMatch ? pkgMatch[1] : "other";
  specsByPkg[pkg] = (specsByPkg[pkg] ?? 0) + 1;
  const tier = spec.tier ?? "unspecified";
  specsByTier[tier] = (specsByTier[tier] ?? 0) + 1;
  totalTheorems += Array.isArray(spec.theorems) ? spec.theorems.length : 0;
}

// 3. Audit extractor, Biome, .gitattributes, and policy readiness
const extractBatchSrc = readFileSync(
  "packages/metrics/src/extract-batch.ts",
  "utf8"
);
const extractCoreSrc = readFileSync(
  "packages/metrics/src/extract-ts-core.ts",
  "utf8"
);
const biomeSrc = readFileSync("biome.jsonc", "utf8");
const gitattributesSrc = readFileSync(".gitattributes", "utf8");
const policyFiles = [
  "policy/repo-invariants.json",
  ...readdirSync("policy/invariants")
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => `policy/invariants/${f}`),
];
const policyText = policyFiles.map((f) => readFileSync(f, "utf8")).join("\n");

const toolchainAudit = {
  biomeHasManualNonCoreSpecExclusions:
    biomeSrc.includes("!packages/metrics/src/lion-compiler.ts") &&
    biomeSrc.includes("!packages/ui/src/vdom-kernel.ts"),
  extractBatchRecursesSubdirs:
    extractBatchSrc.includes("isDirectory") &&
    extractBatchSrc.includes("listSpecFiles"),
  extractCoreSupportsDeclarativeBarrelSynthesis:
    extractCoreSrc.includes("registerIn") ||
    extractCoreSrc.includes("barrel") ||
    extractCoreSrc.includes("synthesizeBarrel"),
  gitattributesMarksSpecGeneratedTs:
    gitattributesSrc.includes("packages/core/src/") ||
    gitattributesSrc.includes("lion-compiler.ts"),
  policyHasOuterPackageHostBoundaryRatchet:
    policyText.includes("outer_host_boundary") ||
    policyText.includes("package_host_boundary"),
  totalSpecs: specFiles.length,
  totalTheorems,
};

const outerNonTestFiles =
  totals.totalNonTestFiles - perPackage.core.totalNonTestFiles;
const outerGeneratedFiles =
  totals.generatedFromLionSpec - perPackage.core.generatedFromLionSpec;
const outerHostAndJsxFiles =
  totals.hostIoOrFramework -
  perPackage.core.hostIoOrFramework +
  totals.uiJsxTsx +
  totals.tsAstScannerOrTooling;

const output = [
  `Lion host audit probes for full-repo-spec-extraction built at commit ${commit} (core ${coreVersion}), ${day}.`,
  "",
  "== probe 1: monorepo-non-test-ts-inventory",
  JSON.stringify(
    {
      outerGeneratedFiles,
      outerHostAndJsxFiles,
      outerNonTestFiles,
      perPackage,
      totals,
    },
    null,
    2
  ),
  "",
  "== probe 2: specs-and-toolchain-readiness",
  JSON.stringify(
    {
      specsByPkg,
      specsByTier,
      toolchainAudit,
    },
    null,
    2
  ),
  "",
  "== probe 3: bundler-and-dependency-topology",
  JSON.stringify(
    {
      bunToolingPackages,
      bundledPackages,
      tsAstPolicyFileCount: tsAstPolicyFiles.length,
      tsAstPolicyFiles,
      workspaceEdges,
    },
    null,
    2
  ),
  "",
  "== probe 4: pure-outer-extractable-candidates-and-registries",
  JSON.stringify(
    {
      pureOuterCandidateCount: pureOuterCandidates.length,
      pureOuterCandidates,
      registryArrayFileCount: registryArrayFiles.length,
      sampleRegistryArrayFiles: registryArrayFiles.slice(0, 15),
    },
    null,
    2
  ),
  "",
].join("\n");

const outPath = `research/sources/lion-host-se-${day}.txt`;
writeFileSync(outPath, output);
console.log(`Wrote ${outPath} (${output.split("\n").length} lines)`);
