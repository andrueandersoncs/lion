// Generated from specs/metrics/spec-lift-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure helpers for spec-lift: leading file JSDoc extraction and TypeScript namespace-import (`import * as ns`) AST/type flattening into named spec imports.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { ModifierLike, NodeArray, SyntaxKind } from "typescript";

export interface NamespaceBinding {
  readonly from: string;
  readonly runtimeNames: Set<string>;
  readonly typeNames: Set<string>;
}

export const KNOWN_JS_GLOBALS: ReadonlySet<string> = new Set(["Array", "BigInt", "Boolean", "Buffer", "clearTimeout", "console", "Date", "document", "Error", "globalThis", "JSON", "Map", "Math", "Number", "Object", "performance", "process", "Promise", "RegExp", "Set", "setTimeout", "String", "Symbol", "Uint8Array", "URL", "URLSearchParams", "window", "AbortController", "AbortSignal", "clearInterval", "crypto", "fetch", "Headers", "queueMicrotask", "Request", "Response", "setInterval", "structuredClone", "TextDecoder", "TextEncoder", "Worker", "atob", "btoa", "decodeURI", "decodeURIComponent", "encodeURI", "encodeURIComponent", "isFinite", "isNaN", "parseFloat", "parseInt", "cancelAnimationFrame", "CustomEvent", "localStorage", "location", "navigator", "requestAnimationFrame", "sessionStorage"]);

/** Extracts a cleaned single-line summary from a leading file JSDoc block comment (`/** ... *\/`), ignoring shebangs and `@tag` lines. */
export const extractLeadingJsDoc = (sourceText: string): string | undefined => {
  const trimmed = (sourceText.replace(/^#![^\n]*\n/, "")).trimStart();
  if (!(trimmed.startsWith("/**"))) {
    return undefined;
  }
  const closeIdx = trimmed.indexOf("*/", 3);
  if (closeIdx < 0) {
    return undefined;
  }
  const rawBody = trimmed.slice(3, closeIdx);
  const lines = rawBody.split(/\r?\n/);
  const parts = [] as string[];
  for (const line of lines) {
    {
      const cleaned = (line.replace(/^\s*\*+\s?/, "")).trim();
      if (cleaned.length === 0) {
        continue;
      }
      if (cleaned.startsWith("@")) {
        break;
      }
      parts.push(cleaned);
    }
  }
  const joined = ((parts.join(" ")).replace(/\s+/g, " ")).trim();
  return joined.length > 0 ? joined : undefined;
};

/** Rewrites `ns.Type` references inside a TypeScript type string into bare `Type` names and records each referenced type on its namespace binding. */
export const rewriteNamespaceType = (typeText: string, nsBindings: ReadonlyMap<string, NamespaceBinding>): string => {
  if (nsBindings.size === 0) {
    return typeText;
  }
  return typeText.replace(/\b([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z_$][A-Za-z0-9_$]*)\b/g, ((full: string, ns: string, member: string) => {
  const binding = nsBindings.get(ns);
  if ((binding) === undefined) {
    return full;
  }
  binding.typeNames.add(member);
  return member;
}));
};

/** Rewrites lifted Lion AST calls (`[".call", ns, fn, ...args]`), property accesses (`[".", ns, prop]`), and embedded type annotations referencing namespace imports into flat named imports. */
export const rewriteNamespaceAst = (node: unknown, nsBindings: ReadonlyMap<string, NamespaceBinding>): unknown => {
  if (nsBindings.size === 0) {
    return node;
  }
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return node;
    }
    if ((node[0] === ".call") && ((typeof node[1]) === "string") && ((typeof node[2]) === "string")) {
      const ns = node[1] as string;
      const binding = nsBindings.get(ns);
      if (!(((binding) === undefined))) {
        const fnName = node[2] as string;
        binding.runtimeNames.add(fnName);
        const rest = (node.slice(3)).map(((a) => rewriteNamespaceAst(a, nsBindings)));
        return [fnName, ...(rest)];
      }
    }
    if ((node[0] === ".") && (node.length === 3) && ((typeof node[1]) === "string") && ((typeof node[2]) === "string")) {
      const ns = node[1] as string;
      const binding = nsBindings.get(ns);
      if (!(((binding) === undefined))) {
        const prop = node[2] as string;
        binding.runtimeNames.add(prop);
        return prop;
      }
    }
    if (((node[0] === "as") || (node[0] === "ts/satisfies")) && (node.length === 3) && ((typeof node[2]) === "string")) {
      return [node[0], rewriteNamespaceAst(node[1], nsBindings), rewriteNamespaceType((node[2] as string), nsBindings)];
    }
    if (((node[0] === "define") || (node[0] === "let-var")) && (node.length === 4) && ((typeof node[3]) === "string")) {
      return [node[0], node[1], rewriteNamespaceAst(node[2], nsBindings), rewriteNamespaceType((node[3] as string), nsBindings)];
    }
    if (((node[0] === "lambda") || (node[0] === "ts/async-lambda") || (node[0] === "ts/fn")) && Array.isArray(node[1])) {
      const rewrittenParams = ((node[1] as readonly unknown[])).map(((p) => Array.isArray(p) && ((typeof p[1]) === "string") ? [p[0], rewriteNamespaceType((p[1] as string), nsBindings), ...(p.slice(2))] : p));
      const rewrittenRest = (node.slice(2)).map(((part) => rewriteNamespaceAst(part, nsBindings)));
      return [node[0], rewrittenParams, ...(rewrittenRest)];
    }
    return node.map(((item) => rewriteNamespaceAst(item, nsBindings)));
  }
  if ((node !== null) && ((typeof node) === "object")) {
    const out = {  } as Record<string, unknown>;
    for (const entry of Object.entries((node as Record<string, unknown>))) {
      out[(entry[0] as string)] = rewriteNamespaceAst(entry[1], nsBindings);
    }
    return out;
  }
  return node;
};

/** Converts collected namespace bindings into sorted named/typeOnly import records, avoiding duplicate entries when a symbol is used both at runtime and in types. */
export const materializeNamespaceImports = (nsBindings: ReadonlyMap<string, NamespaceBinding>): readonly { readonly from: string; readonly names?: readonly string[]; readonly typeNames?: readonly string[] }[] => {
  const out = [] as { readonly from: string; readonly names?: readonly string[]; readonly typeNames?: readonly string[] }[];
  for (const binding of nsBindings.values()) {
    {
      const names = ([...(binding.runtimeNames)]).sort();
      const typeNames = (([...(binding.typeNames)]).filter(((t) => !(binding.runtimeNames.has(t))))).sort();
      if ((names.length === 0) && (typeNames.length === 0)) {
        continue;
      }
      const rec = { "from": binding.from } as Record<string, unknown>;
      if (names.length > 0) {
        rec.names = names;
      }
      if (typeNames.length > 0) {
        rec.typeNames = typeNames;
      }
      out.push((rec as { readonly from: string; readonly names?: readonly string[]; readonly typeNames?: readonly string[] }));
    }
  }
  return out;
};

/** Checks whether a bare identifier still appears anywhere in a lifted Lion AST outside quoted literals. */
const astContainsBareIdent = (node: unknown, target: string): boolean => {
  if ((typeof node) === "string") {
    return node === target;
  }
  if (Array.isArray(node)) {
    if (node[0] === "quote") {
      return false;
    }
    for (const item of node) {
      if (astContainsBareIdent(item, target)) {
        return true;
      }
    }
    return false;
  }
  if ((node !== null) && ((typeof node) === "object")) {
    for (const v of Object.values((node as Record<string, unknown>))) {
      if (astContainsBareIdent(v, target)) {
        return true;
      }
    }
    return false;
  }
  return false;
};

/** Flattens all collected `import * as ns` namespace references across lifted interfaces, types, constants, and functions in place, returning materialized named imports and any unflattened-value warnings. */
export const rewriteSpecNamespaces = (interfaces: Record<string, string>, types: Record<string, string>, constants: readonly unknown[], functions: readonly unknown[], nsBindings: ReadonlyMap<string, NamespaceBinding>): { readonly imports: readonly { readonly from: string; readonly names?: readonly string[]; readonly typeNames?: readonly string[] }[]; readonly warnings: readonly string[] } => {
  const warnings = [] as string[];
  if (nsBindings.size === 0) {
    return { "imports": [], warnings };
  }
  for (const k of Object.keys(interfaces)) {
    interfaces[k] = rewriteNamespaceType((interfaces[k] as string), nsBindings);
  }
  for (const k of Object.keys(types)) {
    types[k] = rewriteNamespaceType((types[k] as string), nsBindings);
  }
  for (const rawC of constants) {
    {
      const c = rawC as Record<string, unknown>;
      if ((typeof c["type"]) === "string") {
        c["type"] = rewriteNamespaceType((c["type"] as string), nsBindings);
      }
      if (!(((c["value"]) === undefined))) {
        c["value"] = rewriteNamespaceAst(c["value"], nsBindings);
      }
    }
  }
  for (const rawF of functions) {
    {
      const f = rawF as Record<string, unknown>;
      if ((typeof f["returns"]) === "string") {
        f["returns"] = rewriteNamespaceType((f["returns"] as string), nsBindings);
      }
      if (Array.isArray(f["typeParams"])) {
        f["typeParams"] = ((f["typeParams"] as readonly string[])).map(((tp) => rewriteNamespaceType(tp, nsBindings)));
      }
      if (Array.isArray(f["params"])) {
        f["params"] = ((f["params"] as readonly unknown[])).map(((p) => Array.isArray(p) && ((typeof p[1]) === "string") ? [p[0], rewriteNamespaceType((p[1] as string), nsBindings), ...(p.slice(2))] : p));
      }
      if (!(((f["body"]) === undefined))) {
        f["body"] = rewriteNamespaceAst(f["body"], nsBindings);
      }
    }
  }
  for (const entry of nsBindings.entries()) {
    {
      const ns = entry[0];
      const binding = entry[1];
      let bareFound: boolean = false;
      for (const rawC of constants) {
        if (astContainsBareIdent(((rawC as Record<string, unknown>))["value"], ns)) {
          bareFound = true;
        }
      }
      for (const rawF of functions) {
        if (astContainsBareIdent(((rawF as Record<string, unknown>))["body"], ns)) {
          bareFound = true;
        }
      }
      if (bareFound) {
        warnings.push(`Namespace import "${ns}" from "${binding.from}" is used as a value and cannot be flattened to named imports.`);
      }
    }
  }
  return { "imports": materializeNamespaceImports(nsBindings), warnings };
};

export const hasModifier = (mods: NodeArray<ModifierLike> | undefined, kind: SyntaxKind): boolean => {
  return !((mods) === undefined) && mods.some(((m) => m.kind === kind));
};

export const prependPreludeToBody = (prelude: readonly unknown[], body: unknown, isBlockBody: boolean): unknown => {
  if (prelude.length === 0) {
    return body;
  }
  if (isBlockBody) {
    return ["begin", ...(prelude), ...(((body as readonly unknown[])).slice(1))];
  }
  return ["begin", ...(prelude), ["return", body]];
};

export const liftRegexLiteral = (rawText: string): unknown => {
  const lastSlash = rawText.lastIndexOf("/");
  if (lastSlash <= 0) {
    return ["raw", rawText];
  }
  const pat = rawText.slice(1, lastSlash);
  const flags = rawText.slice((lastSlash + 1));
  return ["regex", pat, flags];
};

export const astReferencesAny = (node: unknown, names: ReadonlySet<string>): boolean => {
  if ((typeof node) === "string") {
    return names.has(node);
  }
  if (Array.isArray(node)) {
    {
      if (node[0] === "quote") {
        return false;
      }
      for (const item of node) {
        if (astReferencesAny(item, names)) {
          return true;
        }
      }
      return false;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      for (const val of Object.values((node as Record<string, unknown>))) {
        if (astReferencesAny(val, names)) {
          return true;
        }
      }
      return false;
    }
  }
  return false;
};
