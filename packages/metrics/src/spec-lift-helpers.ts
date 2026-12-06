// Generated from specs/metrics/spec-lift-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure helpers for spec-lift: leading file JSDoc extraction and TypeScript namespace-import (`import * as ns`) AST/type flattening into named spec imports.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type BinaryExpression, type Expression, isArrayBindingPattern, isBindingElement, isElementAccessExpression, isIdentifier, isObjectBindingPattern, isPropertyAccessExpression, isStringLiteral, type ModifierLike, type Node, type NodeArray, type ParameterDeclaration, type SourceFile, SyntaxKind } from "typescript";
import type { LionParamSpec } from "./extract-ts-core.ts";

export interface NamespaceBinding {
  readonly from: string;
  readonly runtimeNames: Set<string>;
  readonly typeNames: Set<string>;
}

export interface LiftCtx {
  readonly sf: SourceFile;
  tempIdx: number;
  readonly warnings: string[];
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

export const nextTempName = (prefix: string, ctx: LiftCtx): string => {
  const n = ctx.tempIdx;
  ctx.tempIdx = n + 1;
  return `${prefix}${n}`;
};

export const liftDestructuringPrelude = (pattern: Node, sourceVar: string, isConst: boolean, ctx: LiftCtx, liftExprFn: (expr: Expression, ctx: LiftCtx) => unknown): readonly unknown[] => {
  const declOp = isConst ? "define" : "let";
  const prelude = [] as unknown[];
  if (isObjectBindingPattern(pattern)) {
    {
      for (const el of pattern.elements) {
        if (isBindingElement(el)) {
          {
            if (!(((el.dotDotDotToken) === undefined))) {
              {
                (ctx.warnings).push(`Unsupported object rest destructuring: ${el.getText(ctx.sf)}`);
                continue;
              }
            }
            const elName = el.name;
            const propKey = !(((el.propertyName) === undefined)) ? (isIdentifier(el.propertyName) || isStringLiteral(el.propertyName) ? el.propertyName.text : el.propertyName.getText(ctx.sf)) : (isIdentifier(elName) ? elName.text : elName.getText(ctx.sf));
            const baseAccess = [".", sourceVar, propKey];
            const accessExpr = !(((el.initializer) === undefined)) ? ["??", baseAccess, liftExprFn(el.initializer, ctx)] : baseAccess;
            if (isIdentifier(elName)) {
              (prelude).push([declOp, elName.text, accessExpr]);
            } else if (isObjectBindingPattern(elName) || isArrayBindingPattern(elName)) {
              {
                const subVar = nextTempName("__d", ctx);
                (prelude).push(["define", subVar, accessExpr]);
                for (const subStmt of liftDestructuringPrelude(elName, subVar, isConst, ctx, liftExprFn)) {
                  (prelude).push(subStmt);
                }
              }
            }
          }
        }
      }
      return prelude;
    }
  }
  if (isArrayBindingPattern(pattern)) {
    {
      let j = 0;
      for (const el of pattern.elements) {
        {
          if (isBindingElement(el)) {
            {
              const elName = el.name;
              if (!(((el.dotDotDotToken) === undefined))) {
                if (isIdentifier(elName)) {
                  (prelude).push([declOp, elName.text, [".call", sourceVar, "slice", j]]);
                }
              } else {
                {
                  const baseAccess = ["index", sourceVar, j];
                  const accessExpr = !(((el.initializer) === undefined)) ? ["??", baseAccess, liftExprFn(el.initializer, ctx)] : baseAccess;
                  if (isIdentifier(elName)) {
                    (prelude).push([declOp, elName.text, accessExpr]);
                  } else if (isObjectBindingPattern(elName) || isArrayBindingPattern(elName)) {
                    {
                      const subVar = nextTempName("__d", ctx);
                      (prelude).push(["define", subVar, accessExpr]);
                      for (const subStmt of liftDestructuringPrelude(elName, subVar, isConst, ctx, liftExprFn)) {
                        (prelude).push(subStmt);
                      }
                    }
                  }
                }
              }
            }
          }
          j += 1;
        }
      }
      return prelude;
    }
  }
  return prelude;
};

export const extractParamSpecsWithPrelude = (params: NodeArray<ParameterDeclaration>, ctx: LiftCtx, liftExprFn: (expr: Expression, ctx: LiftCtx) => unknown): { readonly params: readonly LionParamSpec[]; readonly prelude: readonly unknown[] } => {
  const out = [] as LionParamSpec[];
  const prelude = [] as unknown[];
  let idx = 0;
  for (const p of params) {
    {
      const pNode = p.name;
      const prefix = !(((p.dotDotDotToken) === undefined)) ? "..." : "";
      const suffix = !(((p.questionToken) === undefined)) ? "?" : "";
      const pType = !(((p.type) === undefined)) ? p.type.getText(ctx.sf) : (!(((p.initializer) === undefined)) ? "" : "unknown");
      if (isObjectBindingPattern(pNode) || isArrayBindingPattern(pNode)) {
        {
          const synth = `__p${idx}`;
          const pName = `${synth}${suffix}`;
          if (!(((p.initializer) === undefined))) {
            (out).push([pName, pType, liftExprFn(p.initializer, ctx)]);
          } else {
            (out).push([pName, pType]);
          }
          for (const st of liftDestructuringPrelude(pNode, synth, true, ctx, liftExprFn)) {
            (prelude).push(st);
          }
        }
      } else {
        {
          const rawName = pNode.getText(ctx.sf);
          const pName = `${prefix}${rawName}${suffix}`;
          if (!(((p.initializer) === undefined))) {
            (out).push([pName, pType, liftExprFn(p.initializer, ctx)]);
          } else {
            (out).push([pName, pType]);
          }
        }
      }
      idx += 1;
    }
  }
  return { "params": out, prelude };
};

export const liftAssignment = (node: BinaryExpression, ctx: LiftCtx, liftExprFn: (expr: Expression, ctx: LiftCtx) => unknown): unknown => {
  const opKind = node.operatorToken.kind;
  const rhsBase = liftExprFn(node.right, ctx);
  const lhs = node.left;
  const compoundOp = opKind === SyntaxKind.PlusEqualsToken ? "number/add" : (opKind === SyntaxKind.MinusEqualsToken ? "number/subtract" : (opKind === SyntaxKind.AsteriskEqualsToken ? "number/multiply" : ""));
  const rhs = compoundOp !== "" ? [compoundOp, liftExprFn(lhs, ctx), rhsBase] : rhsBase;
  if (isIdentifier(lhs)) {
    return ["set!", lhs.text, rhs];
  }
  if (isPropertyAccessExpression(lhs)) {
    return ["set-prop!", liftExprFn(lhs.expression, ctx), lhs.name.text, rhs];
  }
  if (isElementAccessExpression(lhs)) {
    return ["set-index!", liftExprFn(lhs.expression, ctx), liftExprFn(lhs.argumentExpression, ctx), rhs];
  }
  (ctx.warnings).push(`Unsupported assignment target: ${node.getText(ctx.sf)}`);
  return ["raw", node.getText(ctx.sf)];
};

export const liftBinaryExpr = (node: BinaryExpression, ctx: LiftCtx, liftExprFn: (expr: Expression, ctx: LiftCtx) => unknown): unknown => {
  const k = node.operatorToken.kind;
  if ((k === SyntaxKind.EqualsToken) || (k === SyntaxKind.PlusEqualsToken) || (k === SyntaxKind.MinusEqualsToken) || (k === SyntaxKind.AsteriskEqualsToken)) {
    return liftAssignment(node, ctx, liftExprFn);
  }
  const a = liftExprFn(node.left, ctx);
  const b = liftExprFn(node.right, ctx);
  if (k === SyntaxKind.EqualsEqualsEqualsToken) {
    return ["=", a, b];
  }
  if (k === SyntaxKind.ExclamationEqualsEqualsToken) {
    return ["not", ["=", a, b]];
  }
  if (k === SyntaxKind.PlusToken) {
    return ["number/add", a, b];
  }
  if (k === SyntaxKind.MinusToken) {
    return ["number/subtract", a, b];
  }
  if (k === SyntaxKind.AsteriskToken) {
    return ["number/multiply", a, b];
  }
  if (k === SyntaxKind.SlashToken) {
    return ["number/divide", a, b];
  }
  if (k === SyntaxKind.PercentToken) {
    return ["number/remainder", a, b];
  }
  if (k === SyntaxKind.LessThanToken) {
    return ["number/lessThan", a, b];
  }
  if (k === SyntaxKind.LessThanEqualsToken) {
    return ["number/lessThanOrEqualTo", a, b];
  }
  if (k === SyntaxKind.GreaterThanToken) {
    return ["number/greaterThan", a, b];
  }
  if (k === SyntaxKind.GreaterThanEqualsToken) {
    return ["number/greaterThanOrEqualTo", a, b];
  }
  if (k === SyntaxKind.AmpersandAmpersandToken) {
    return ["and", a, b];
  }
  if (k === SyntaxKind.BarBarToken) {
    return ["or", a, b];
  }
  if (k === SyntaxKind.QuestionQuestionToken) {
    return ["??", a, b];
  }
  if (k === SyntaxKind.AmpersandToken) {
    return ["bit/and", a, b];
  }
  if (k === SyntaxKind.BarToken) {
    return ["bit/or", a, b];
  }
  if (k === SyntaxKind.InstanceOfKeyword) {
    return ["instanceof", a, node.right.getText(ctx.sf)];
  }
  if (k === SyntaxKind.InKeyword) {
    return ["in-op", a, b];
  }
  (ctx.warnings).push(`Unsupported binary expression: ${node.getText(ctx.sf)}`);
  return ["raw", node.getText(ctx.sf)];
};

export const liftLambdaParams = (params: NodeArray<ParameterDeclaration>, ctx: LiftCtx, liftExprFn: (expr: Expression, ctx: LiftCtx) => unknown): { readonly names: readonly unknown[]; readonly prelude: readonly unknown[] } => {
  const names = [] as unknown[];
  const prelude = [] as unknown[];
  let idx = 0;
  for (const p of params) {
    {
      const pNode = p.name;
      if (isObjectBindingPattern(pNode) || isArrayBindingPattern(pNode)) {
        {
          const synth = `__p${idx}`;
          if (!(((p.type) === undefined))) {
            (names).push([synth, p.type.getText(ctx.sf)]);
          } else {
            (names).push(synth);
          }
          if (!(((p.initializer) === undefined))) {
            {
              const srcVar = nextTempName("__d", ctx);
              (prelude).push(["define", srcVar, ["??", synth, liftExprFn(p.initializer, ctx)]]);
              for (const st of liftDestructuringPrelude(pNode, srcVar, true, ctx, liftExprFn)) {
                (prelude).push(st);
              }
            }
          } else {
            for (const st of liftDestructuringPrelude(pNode, synth, true, ctx, liftExprFn)) {
              (prelude).push(st);
            }
          }
        }
      } else {
        {
          const prefix = !(((p.dotDotDotToken) === undefined)) ? "..." : "";
          const suffix = !(((p.questionToken) === undefined)) ? "?" : "";
          const pName = `${prefix}${pNode.getText(ctx.sf)}${suffix}`;
          const pType = !(((p.type) === undefined)) ? p.type.getText(ctx.sf) : "";
          if (!(((p.initializer) === undefined))) {
            (names).push([pName, pType, liftExprFn(p.initializer, ctx)]);
          } else if (pType !== "") {
            (names).push([pName, pType]);
          } else {
            (names).push(pName);
          }
        }
      }
      idx += 1;
    }
  }
  return { names, prelude };
};
