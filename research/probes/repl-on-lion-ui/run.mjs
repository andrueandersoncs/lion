import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";

const commit = execFileSync("git", ["rev-parse", "--short=8", "HEAD"], {
  encoding: "utf8",
}).trim();
const corePkg = JSON.parse(readFileSync("packages/core/package.json", "utf8"));
const today = "2026-12-03";

const walkFiles = (dir, extFilter, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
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
      walkFiles(full, extFilter, out);
    } else if (extFilter(entry.name)) {
      out.push(full);
    }
  }
  return out;
};

const collectImports = (rel, source) => {
  const sf = ts.createSourceFile(
    rel,
    source,
    ts.ScriptTarget.Latest,
    false,
    rel.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
  const imports = [];
  for (const stmt of sf.statements) {
    if (
      ts.isImportDeclaration(stmt) &&
      ts.isStringLiteral(stmt.moduleSpecifier)
    ) {
      imports.push(stmt.moduleSpecifier.text);
    }
  }
  return imports;
};

// 1. Audit packages/repl .tsx files, shadcn usage, and npm dependencies
const replAllFiles = walkFiles(
  "packages/repl/src",
  (name) =>
    (name.endsWith(".ts") || name.endsWith(".tsx")) &&
    !name.endsWith(".d.ts") &&
    !name.endsWith(".test.ts") &&
    !name.endsWith(".test.tsx")
).sort();

const shadcnFiles = replAllFiles.filter((f) =>
  f.startsWith("packages/repl/src/components/ui/")
);
const nonShadcnReplFiles = replAllFiles.filter(
  (f) => !f.startsWith("packages/repl/src/components/ui/")
);

const usedShadcn = new Set();
const appTsxFiles = [];

for (const file of nonShadcnReplFiles) {
  const source = readFileSync(file, "utf8");
  const imports = collectImports(file, source);
  for (const spec of imports) {
    if (spec.startsWith("@/components/ui/")) {
      usedShadcn.add(spec.slice("@/components/ui/".length));
    }
  }
  if (file.endsWith(".tsx")) {
    appTsxFiles.push({
      lines: source.split("\n").length,
      rel: file,
    });
  }
}

// Transitive imports within components/ui/
let changed = true;
while (changed) {
  changed = false;
  for (const name of [...usedShadcn]) {
    const target = `packages/repl/src/components/ui/${name}.tsx`;
    if (!shadcnFiles.includes(target)) {
      continue;
    }
    const source = readFileSync(target, "utf8");
    for (const spec of collectImports(target, source)) {
      if (spec.startsWith("@/components/ui/")) {
        const dep = spec.slice("@/components/ui/".length);
        if (!usedShadcn.has(dep)) {
          usedShadcn.add(dep);
          changed = true;
        }
      }
    }
  }
}

const TSX_EXT_RE = /\.tsx$/;
const shadcnNames = shadcnFiles.map((f) =>
  relative("packages/repl/src/components/ui", f).replace(TSX_EXT_RE, "")
);
const usedShadcnList = shadcnNames.filter((n) => usedShadcn.has(n)).sort();
const unusedShadcnList = shadcnNames.filter((n) => !usedShadcn.has(n)).sort();

const sumLines = (files) =>
  files.reduce(
    (acc, file) => acc + readFileSync(file, "utf8").split("\n").length,
    0
  );

const replPkg = JSON.parse(readFileSync("packages/repl/package.json", "utf8"));
const replDeps = Object.keys(replPkg.dependencies ?? {}).sort();
const reactEcosystemDeps = replDeps.filter(
  (d) =>
    d.startsWith("@radix-ui/") ||
    d.startsWith("@tanstack/") ||
    d === "react" ||
    d === "react-dom" ||
    d === "@xyflow/react" ||
    d === "cmdk" ||
    d === "embla-carousel-react" ||
    d === "input-otp" ||
    d === "next-themes" ||
    d === "nitro" ||
    d === "react-day-picker" ||
    d === "react-hook-form" ||
    d === "react-resizable-panels" ||
    d === "recharts" ||
    d === "sonner" ||
    d === "vaul" ||
    d === "@hookform/resolvers" ||
    d === "lucide-react" ||
    d === "class-variance-authority" ||
    d === "clsx" ||
    d === "tailwind-merge"
);

// 2. Audit @lionlang/ui capabilities and runtime gaps
const uiTypesSrc = readFileSync("packages/ui/src/types.ts", "utf8");
const uiKindsMatches = [...uiTypesSrc.matchAll(/^\s+"([a-z]+)",$/gm)].map(
  (m) => m[1]
);
const uiKindSet = new Set(uiKindsMatches);

const renderRichSrc = readFileSync("packages/ui/src/render-rich.ts", "utf8");
const vdomSrc = readFileSync("packages/ui/src/vdom.ts", "utf8");
const browserRuntimeSrc = readFileSync(
  "packages/ui/src/browser-runtime.ts",
  "utf8"
);
const vdomSpec = JSON.parse(
  readFileSync("specs/ui-vdom-kernel.lion.json", "utf8")
);
const craftRulesSrc = readFileSync("packages/ui/src/craft-rules.ts", "utf8");

const uiCapabilities = {
  dialogHasFocusTrapOrRestore:
    renderRichSrc.includes("focus()") || renderRichSrc.includes("showModal"),
  dialogUsesNativeHtmlDialog: renderRichSrc.includes('h(\n    "dialog"'),
  graphSupportsPanZoomDragAndInlineEditors:
    renderRichSrc.includes("pointermove") && renderRichSrc.includes("wheel"),
  hasAsyncHostBridgeInBrowserRuntime:
    browserRuntimeSrc.includes("Worker") ||
    browserRuntimeSrc.includes("EventSource"),
  hasGlobalKeyboardShortcutBinding:
    browserRuntimeSrc.includes("keydown") &&
    browserRuntimeSrc.includes("metaKey"),
  hasPopoverOrToastOrCommandKind:
    uiKindSet.has("toast") ||
    uiKindSet.has("popover") ||
    uiKindSet.has("command"),
  hasUiDialogKind: uiKindSet.has("dialog"),
  hasUiGraphKind: uiKindSet.has("graph"),
  hasUiIslandKind: uiKindSet.has("island"),
  hasUiProofKind: uiKindSet.has("proof"),
  hasUiTabsKind: uiKindSet.has("tabs"),
  hasUiWhyKind: uiKindSet.has("why"),
  uiKindCount: uiKindsMatches.length,
  vdomSpecTheoremCount: (vdomSpec.theorems ?? []).length,
  vdomSupportsOpaqueHostIsland:
    vdomSrc.includes("preserveChildren") ||
    vdomSrc.includes("uiKind") ||
    vdomSrc.includes("island"),
  verifyCraftRuleCount: Math.max(
    0,
    (craftRulesSrc.match(/"raw_ux_violation"/g) ?? []).length - 1
  ),
};

// 3. Audit Playwright e2e & workspace graph
const e2eSrc = readFileSync("packages/repl/e2e/editor.spec.ts", "utf8");
const e2eTestCount = (e2eSrc.match(/^test\(/gm) ?? []).length;
const reactFlowSelectorCount = (e2eSrc.match(/react-flow__|rf__edge/g) ?? [])
  .length;
const usesAxeCore = e2eSrc.includes("@axe-core/playwright");

const pkgDirs = readdirSync("packages", { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();

const workspaceEdges = [];
for (const pkg of pkgDirs) {
  const pkgJson = JSON.parse(
    readFileSync(`packages/${pkg}/package.json`, "utf8")
  );
  const allDeps = {
    ...pkgJson.dependencies,
    ...pkgJson.devDependencies,
    ...pkgJson.peerDependencies,
  };
  for (const dep of Object.keys(allDeps).sort()) {
    if (dep.startsWith("@lionlang/")) {
      workspaceEdges.push(`${pkg} -> ${dep.replace("@lionlang/", "")}`);
    }
  }
}

const lines = [
  `Lion host audit probes for repl-on-lion-ui built at commit ${commit} (core ${corePkg.version}), ${today}.`,
  "",
  "== probe 1: repl-tsx-and-shadcn-audit",
  JSON.stringify(
    {
      appTsxCount: appTsxFiles.length,
      appTsxFiles,
      appTsxTotalLines: sumLines(appTsxFiles.map((f) => f.rel)),
      reactEcosystemDepCount: reactEcosystemDeps.length,
      replTotalDepCount: replDeps.length,
      replTotalNonTestFiles: replAllFiles.length,
      shadcnTotalCount: shadcnFiles.length,
      shadcnTotalLines: sumLines(shadcnFiles),
      totalReplTsxCount: shadcnFiles.length + appTsxFiles.length,
      unusedShadcnCount: unusedShadcnList.length,
      unusedShadcnLines: sumLines(
        unusedShadcnList.map((n) => `packages/repl/src/components/ui/${n}.tsx`)
      ),
      usedShadcnCount: usedShadcnList.length,
      usedShadcnLines: sumLines(
        usedShadcnList.map((n) => `packages/repl/src/components/ui/${n}.tsx`)
      ),
      usedShadcnList,
    },
    null,
    2
  ),
  "",
  "== probe 2: lion-ui-capability-and-gap-audit",
  JSON.stringify(uiCapabilities, null, 2),
  "",
  "== probe 3: repl-e2e-and-workspace-topology",
  JSON.stringify(
    {
      e2eTestCount,
      reactFlowSelectorCount,
      replDependsOnUiCurrently: workspaceEdges.includes("repl -> ui"),
      usesAxeCore,
      workspaceEdges,
    },
    null,
    2
  ),
];

const outPath = `research/sources/lion-host-ru-${today}.txt`;
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(`Wrote ${outPath} (${lines.length + 1} lines)`);
