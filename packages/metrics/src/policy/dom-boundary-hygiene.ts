// Generated from specs/metrics/policy-dom-boundary-hygiene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular policy collector enforcing strict browser-DOM boundary hygiene via TypeScript AST: Node-only packages never import browser-DOM UI/REPL modules, and DOM-free @lionlang/ui subpaths contain zero bare browser DOM globals.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { createSourceFile, forEachChild, type Identifier, isArrowFunction, isBindingElement, isBlock, isCallExpression, isExportDeclaration, isFunctionDeclaration, isFunctionExpression, isIdentifier, isImportDeclaration, isImportSpecifier, isMethodDeclaration, isMethodSignature, isParameter, isPropertyAccessExpression, isPropertyAssignment, isPropertySignature, isSourceFile, isStringLiteral, isVariableDeclaration, isVariableStatement, type Node, ScriptKind, ScriptTarget, SyntaxKind } from "typescript";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";

export interface NodeDomImportViolation {
  readonly filePath: string;
  readonly specifier: string;
  readonly targetModule: string;
}

export interface DomGlobalViolation {
  readonly filePath: string;
  readonly globalName: string;
}

export const NODE_ONLY_PACKAGES: readonly string[] = ["core", "cli", "history", "metrics", "rex", "site-runtime", "typesafe-ai"];

export const DOM_FREE_UI_SUBPATH_FILES: readonly string[] = ["packages/ui/src/artifact.ts", "packages/ui/src/bindings.ts", "packages/ui/src/compile.ts", "packages/ui/src/dynamic-document.ts", "packages/ui/src/dynamic-document-kernel.ts", "packages/ui/src/geometry-scene.ts", "packages/ui/src/hole-inspect.ts", "packages/ui/src/html.ts", "packages/ui/src/oracle.ts", "packages/ui/src/proof-inspect.ts", "packages/ui/src/session.ts", "packages/ui/src/share-codec.ts", "packages/ui/src/skills.ts", "packages/ui/src/ssr.ts", "packages/ui/src/types.ts", "packages/ui/src/verify.ts", "packages/ui/src/viewport-controller.ts", "packages/ui/src/viewport-kernel.ts", "packages/ui/src/worker-rpc.ts"];

const BROWSER_DOM_PACKAGE_SPECIFIERS: ReadonlySet<string> = new Set(["@lionlang/ui", "@lionlang/ui/dom", "@lionlang/ui/browser-runtime", "@lionlang/ui/vdom", "@lionlang/ui/lower-ui", "@lionlang/ui/static-viewer.js", "@lionlang/repl"]);

const BROWSER_DOM_RELATIVE_STEMS: ReadonlySet<string> = new Set(["packages/ui/src/dom", "packages/ui/src/browser-runtime", "packages/ui/src/static-viewer", "packages/ui/src/vdom", "packages/ui/src/lower-ui", "packages/ui/src/index", "packages/ui/src/circuit-element", "packages/ui/src/canvas-element"]);

export const BROWSER_DOM_GLOBALS: ReadonlySet<string> = new Set(["customElements", "document", "HTMLButtonElement", "HTMLCanvasElement", "HTMLDivElement", "HTMLElement", "HTMLInputElement", "IntersectionObserver", "MutationObserver", "NodeList", "ResizeObserver", "SVGElement", "window"]);

const TS_JS_EXT_RE: RegExp = /\.(?:ts|tsx|js|mjs|cjs)$/;

/** Returns the forbidden browser-DOM target module if an import specifier from a Node-only package targets browser-DOM UI or REPL code, else undefined. */
export const classifyBrowserDomSpecifier = (importerRelPath: string, specifier: string): string | undefined => {
  if ((BROWSER_DOM_PACKAGE_SPECIFIERS).has(specifier)) {
    return specifier;
  }
  if (specifier.startsWith("@lionlang/repl/")) {
    return specifier;
  }
  if (!(specifier.startsWith("."))) {
    return undefined;
  }
  const normImporter = importerRelPath.replaceAll("\\", "/");
  const resolved = posix.normalize(posix.join(dirname(normImporter), specifier));
  if (resolved.startsWith("packages/repl/src/")) {
    return resolved;
  }
  const stem = resolved.replace(TS_JS_EXT_RE, "");
  if ((BROWSER_DOM_RELATIVE_STEMS).has(stem)) {
    return resolved;
  }
  return undefined;
};

/** Parses a TypeScript file via the TS compiler AST and reports any static or dynamic import targeting a browser-DOM UI or REPL module. */
export const auditNodeImportsForDomLeaks = (relPath: string, sourceText: string): readonly NodeDomImportViolation[] => {
  if (!(sourceText.includes("ui")) && !(sourceText.includes("repl"))) {
    return [];
  }
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const found = [] as NodeDomImportViolation[];
  const seen = new Set<string>();
  const checkSpec = (spec: string) => {
  const target = classifyBrowserDomSpecifier(relPath, spec);
  if (!(((target) === undefined)) && !((seen).has(spec))) {
    {
      (seen).add(spec);
      (found).push({ "filePath": relPath, "specifier": spec, "targetModule": target });
    }
  }
  return;
};
  const visit = (node: Node) => {
  if (isImportDeclaration(node) && isStringLiteral(node.moduleSpecifier)) {
    checkSpec(node.moduleSpecifier.text);
  }
  if (isExportDeclaration(node) && !(((node.moduleSpecifier) === undefined)) && isStringLiteral(node.moduleSpecifier)) {
    checkSpec(node.moduleSpecifier.text);
  }
  if (isCallExpression(node) && (node.expression.kind === SyntaxKind.ImportKeyword) && (node.arguments.length > 0)) {
    {
      const arg0 = node.arguments[0];
      if (!(((arg0) === undefined)) && isStringLiteral(arg0)) {
        checkSpec(arg0.text);
      }
    }
  }
  forEachChild(node, ((child) => {
  visit(child);
  return;
}));
  return;
};
  visit(sf);
  return found;
};

const isNonGlobalIdentifierPosition = (node: Identifier): boolean => {
  const parent = node.parent;
  if ((parent) === undefined) {
    return false;
  }
  return (isPropertyAccessExpression(parent) && (parent.name === node)) || (isPropertyAssignment(parent) && (parent.name === node)) || (isPropertySignature(parent) && (parent.name === node)) || (isMethodDeclaration(parent) && (parent.name === node)) || (isMethodSignature(parent) && (parent.name === node)) || (isParameter(parent) && (parent.name === node)) || (isVariableDeclaration(parent) && (parent.name === node)) || (isBindingElement(parent) && (parent.name === node)) || isImportSpecifier(parent);
};

const collectBindingNames = (bindingNode: Node, out: Set<string>): void => {
  if (isIdentifier(bindingNode)) {
    {
      (out).add(bindingNode.text);
      return;
    }
  }
  forEachChild(bindingNode, ((child) => {
  if (isBindingElement(child)) {
    collectBindingNames(child.name, out);
  }
  return;
}));
};

/** Parses a DOM-free @lionlang/ui subpath via the TS compiler AST and reports any unshadowed bare browser DOM global identifier or type reference. */
export const auditDomFreeUiSubpathForGlobals = (relPath: string, sourceText: string): readonly DomGlobalViolation[] => {
  const sf = createSourceFile(relPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const seen = new Set<string>();
  const visit = (node: Node, shadowed: ReadonlySet<string>) => {
  let nextShadowed = shadowed;
  if (isArrowFunction(node) || isFunctionDeclaration(node) || isFunctionExpression(node) || isMethodDeclaration(node)) {
    {
      const scoped = new Set<string>(shadowed);
      for (const p of node.parameters) {
        collectBindingNames(p.name, scoped);
      }
      nextShadowed = scoped;
    }
  }
  if (isBlock(node) || isSourceFile(node)) {
    {
      const scoped = new Set<string>(nextShadowed);
      for (const st of node.statements) {
        if (isVariableStatement(st)) {
          for (const d of st.declarationList.declarations) {
            collectBindingNames(d.name, scoped);
          }
        }
      }
      nextShadowed = scoped;
    }
  }
  if (isIdentifier(node) && (BROWSER_DOM_GLOBALS).has(node.text) && !((nextShadowed).has(node.text)) && !(isNonGlobalIdentifierPosition(node))) {
    (seen).add(node.text);
  }
  forEachChild(node, ((child) => {
  visit(child, nextShadowed);
  return;
}));
  return;
};
  visit(sf, new Set<string>());
  const sorted = ([...(seen)]).sort();
  return sorted.map(((globalName) => ({ "filePath": relPath, globalName })));
};

const walkTsFiles = (absDir: string, relDir: string, out: string[]): void => {
  if (!(existsSync(absDir))) {
    return;
  }
  const entries = (readdirSync(absDir, { "withFileTypes": true })).sort(((a, b) => a.name.localeCompare(b.name)));
  for (const entry of entries) {
    {
      const name = entry.name;
      if ((name === "node_modules") || (name === "dist") || name.startsWith(".")) {
        continue;
      }
      const childAbs = join(absDir, name);
      const childRel = `${relDir}/${name}`;
      if (entry.isDirectory()) {
        walkTsFiles(childAbs, childRel, out);
      } else if (entry.isFile() && (name.endsWith(".ts") || name.endsWith(".tsx")) && !(name.endsWith(".d.ts"))) {
        (out).push(childRel);
      }
    }
  }
};

/** Collects node_imports_browser_dom_module and dom_free_ui_subpath_uses_browser_global Lion fact atoms across the workspace. */
export const collectDomBoundaryHygieneAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  for (const pkg of NODE_ONLY_PACKAGES) {
    {
      const relRoot = `packages/${pkg}`;
      const files = [] as string[];
      walkTsFiles(join(repoRoot, relRoot), relRoot, files);
      for (const relPath of files) {
        {
          const src = readFileSync(join(repoRoot, relPath), "utf8");
          for (const v of auditNodeImportsForDomLeaks(relPath, src)) {
            (atoms).push(["node_imports_browser_dom_module", ["quote", v.filePath], ["quote", v.specifier], ["quote", v.targetModule]]);
          }
        }
      }
    }
  }
  for (const uiRel of DOM_FREE_UI_SUBPATH_FILES) {
    {
      const absUi = join(repoRoot, uiRel);
      if (!(existsSync(absUi))) {
        continue;
      }
      const src = readFileSync(absUi, "utf8");
      for (const v of auditDomFreeUiSubpathForGlobals(uiRel, src)) {
        (atoms).push(["dom_free_ui_subpath_uses_browser_global", ["quote", v.filePath], ["quote", v.globalName]]);
      }
    }
  }
  return atoms;
};

const formatDomBoundaryHint = (violation: PolicyViolationHintInput): string | undefined => {
  if (violation.kind === "node-imports-browser-dom-module") {
    return `remove browser-DOM import in ${violation.subject} (${violation.detail}); import a DOM-free subpath such as @lionlang/ui/geometry-scene or @lionlang/ui/artifact instead`;
  }
  if (violation.kind === "dom-free-ui-subpath-uses-browser-global") {
    return `remove browser DOM global from DOM-free @lionlang/ui subpath ${violation.subject} (${violation.detail}); move browser-only code into dom.ts, browser-runtime.ts, or static-viewer.ts`;
  }
  return undefined;
};

export const domBoundaryHygieneExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectDomBoundaryHygieneAtoms(repoRoot)), "formatHint": formatDomBoundaryHint, "name": "dom-boundary-hygiene" };
