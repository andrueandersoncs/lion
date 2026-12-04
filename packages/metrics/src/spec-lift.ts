// Generated from specs/metrics/spec-lift.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Deterministic TypeScript-to-LionModuleSpec AST lifter (`bun run extract --lift <file.ts>`) enabling developers and agents to author strict TypeScript and lift directly into canonical specs/**\/*.lion.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type BinaryExpression, type Block, createSourceFile, type Expression, isArrayBindingPattern, isArrayLiteralExpression, isArrowFunction, isAsExpression, isAwaitExpression, isBinaryExpression, isBindingElement, isBlock, isBreakStatement, isCallExpression, isConditionalExpression, isContinueStatement, isElementAccessExpression, isExportDeclaration, isExpressionStatement, isForOfStatement, isForStatement, isFunctionDeclaration, isFunctionExpression, isIdentifier, isIfStatement, isImportDeclaration, isInterfaceDeclaration, isNamedExports, isNamedImports, isNewExpression, isNoSubstitutionTemplateLiteral, isNumericLiteral, isObjectBindingPattern, isObjectLiteralExpression, isParenthesizedExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isPropertyAssignment, isRegularExpressionLiteral, isReturnStatement, isShorthandPropertyAssignment, isSpreadAssignment, isSpreadElement, isStringLiteral, isTemplateExpression, isThrowStatement, isTryStatement, isTypeAliasDeclaration, isTypeOfExpression, isVariableDeclarationList, isVariableStatement, isWhileStatement, type ModifierLike, type Node, type NodeArray, NodeFlags, type ParameterDeclaration, ScriptKind, ScriptTarget, type SourceFile, type Statement, SyntaxKind } from "typescript";
import type { LionConstantSpec, LionFunctionSpec, LionImportSpec, LionModuleSpec, LionParamSpec, LionReExportSpec } from "./extract-ts-core.ts";

export interface LiftSpecOptions {
  readonly description?: string | undefined;
  readonly moduleName: string;
  readonly targetPath: string;
}

export interface LiftSpecResult {
  readonly spec: LionModuleSpec;
  readonly warnings: readonly string[];
}

interface LiftCtx {
  readonly sf: SourceFile;
  readonly warnings: string[];
}

const KNOWN_JS_GLOBALS: ReadonlySet<string> = new Set(["Array", "BigInt", "Boolean", "console", "Date", "document", "Error", "globalThis", "JSON", "Map", "Math", "Number", "Object", "process", "Promise", "RegExp", "Set", "String", "window"]);

const hasModifier = (mods: NodeArray<ModifierLike> | undefined, kind: SyntaxKind): boolean => {
  return !((mods) === undefined) && mods.some(((m) => m.kind === kind));
};

const extractParamSpecs = (params: NodeArray<ParameterDeclaration>, ctx: LiftCtx): readonly LionParamSpec[] => {
  const out = [] as LionParamSpec[];
  for (const p of params) {
    {
      const rawName = p.name.getText(ctx.sf);
      const prefix = !(((p.dotDotDotToken) === undefined)) ? "..." : "";
      const suffix = !(((p.questionToken) === undefined)) ? "?" : "";
      const pName = `${prefix}${rawName}${suffix}`;
      const pType = !(((p.type) === undefined)) ? p.type.getText(ctx.sf) : "unknown";
      if (!(((p.initializer) === undefined))) {
        (out).push([pName, pType, liftExpr(p.initializer, ctx)]);
      } else {
        (out).push([pName, pType]);
      }
    }
  }
  return out;
};

const liftRegexLiteral = (rawText: string): unknown => {
  const lastSlash = rawText.lastIndexOf("/");
  if (lastSlash <= 0) {
    return ["raw", rawText];
  }
  const pat = rawText.slice(1, lastSlash);
  const flags = rawText.slice((lastSlash + 1));
  return ["regex", pat, flags];
};

const liftAssignment = (node: BinaryExpression, ctx: LiftCtx): unknown => {
  const opKind = node.operatorToken.kind;
  const rhsBase = liftExpr(node.right, ctx);
  const lhs = node.left;
  const compoundOp = opKind === SyntaxKind.PlusEqualsToken ? "number/add" : (opKind === SyntaxKind.MinusEqualsToken ? "number/subtract" : (opKind === SyntaxKind.AsteriskEqualsToken ? "number/multiply" : ""));
  const rhs = compoundOp !== "" ? [compoundOp, liftExpr(lhs, ctx), rhsBase] : rhsBase;
  if (isIdentifier(lhs)) {
    return ["set!", lhs.text, rhs];
  }
  if (isPropertyAccessExpression(lhs)) {
    return ["set-prop!", liftExpr(lhs.expression, ctx), lhs.name.text, rhs];
  }
  if (isElementAccessExpression(lhs)) {
    return ["set-index!", liftExpr(lhs.expression, ctx), liftExpr(lhs.argumentExpression, ctx), rhs];
  }
  (ctx.warnings).push(`Unsupported assignment target: ${node.getText(ctx.sf)}`);
  return ["raw", node.getText(ctx.sf)];
};

const liftBinaryExpr = (node: BinaryExpression, ctx: LiftCtx): unknown => {
  const k = node.operatorToken.kind;
  if ((k === SyntaxKind.EqualsToken) || (k === SyntaxKind.PlusEqualsToken) || (k === SyntaxKind.MinusEqualsToken) || (k === SyntaxKind.AsteriskEqualsToken)) {
    return liftAssignment(node, ctx);
  }
  const a = liftExpr(node.left, ctx);
  const b = liftExpr(node.right, ctx);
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
  (ctx.warnings).push(`Unsupported binary expression: ${node.getText(ctx.sf)}`);
  return ["raw", node.getText(ctx.sf)];
};

const liftExpr = (node: Expression, ctx: LiftCtx): unknown => {
  if (isParenthesizedExpression(node)) {
    return liftExpr(node.expression, ctx);
  }
  if (node.kind === SyntaxKind.TrueKeyword) {
    return true;
  }
  if (node.kind === SyntaxKind.FalseKeyword) {
    return false;
  }
  if (node.kind === SyntaxKind.NullKeyword) {
    return ["null"];
  }
  if (node.kind === SyntaxKind.ThisKeyword) {
    return "this";
  }
  if (isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return ["quote", node.text];
  }
  if (isRegularExpressionLiteral(node)) {
    return liftRegexLiteral(node.text);
  }
  if (isIdentifier(node)) {
    {
      const t = node.text;
      if (t === "undefined") {
        return ["undefined"];
      }
      if ((KNOWN_JS_GLOBALS).has(t)) {
        return ["global", t];
      }
      return t;
    }
  }
  if (isTemplateExpression(node)) {
    {
      const parts = ["template"] as unknown[];
      if (node.head.text.length > 0) {
        (parts).push(["quote", node.head.text]);
      }
      for (const sp of node.templateSpans) {
        {
          (parts).push(liftExpr(sp.expression, ctx));
          if (sp.literal.text.length > 0) {
            (parts).push(["quote", sp.literal.text]);
          }
        }
      }
      return parts;
    }
  }
  if (isArrayLiteralExpression(node)) {
    {
      const out = ["array/make"] as unknown[];
      for (const el of node.elements) {
        if (isSpreadElement(el)) {
          (out).push(["spread", liftExpr(el.expression, ctx)]);
        } else {
          (out).push(liftExpr(el, ctx));
        }
      }
      return out;
    }
  }
  if (isObjectLiteralExpression(node)) {
    {
      const hasSpread = node.properties.some(((p) => isSpreadAssignment(p)));
      if (hasSpread) {
        {
          const entries = ["object/spread"] as unknown[];
          for (const prop of node.properties) {
            if (isSpreadAssignment(prop)) {
              (entries).push(["...", liftExpr(prop.expression, ctx)]);
            } else if (isShorthandPropertyAssignment(prop)) {
              (entries).push(["prop", prop.name.text, prop.name.text]);
            } else if (isPropertyAssignment(prop)) {
              (entries).push(["prop", prop.name.getText(ctx.sf), liftExpr(prop.initializer, ctx)]);
            }
          }
          return entries;
        }
      }
      const obj = {  } as Record<string, unknown>;
      for (const prop of node.properties) {
        if (isShorthandPropertyAssignment(prop)) {
          obj[prop.name.text] = prop.name.text;
        } else if (isPropertyAssignment(prop)) {
          {
            const rawK = prop.name;
            const k = isStringLiteral(rawK) ? rawK.text : (isIdentifier(rawK) ? rawK.text : rawK.getText(ctx.sf));
            obj[k] = liftExpr(prop.initializer, ctx);
          }
        }
      }
      return obj;
    }
  }
  if (isPropertyAccessExpression(node)) {
    return [(!(((node.questionDotToken) === undefined)) ? "?." : "."), liftExpr(node.expression, ctx), node.name.text];
  }
  if (isElementAccessExpression(node)) {
    return ["index", liftExpr(node.expression, ctx), liftExpr(node.argumentExpression, ctx)];
  }
  if (isCallExpression(node)) {
    {
      const args = node.arguments.map(((a) => isSpreadElement(a) ? ["spread", liftExpr(a.expression, ctx)] : liftExpr(a, ctx)));
      const callee = node.expression;
      if (isPropertyAccessExpression(callee)) {
        return [(!(((callee.questionDotToken) === undefined)) ? "ts/opt-mcall" : ".call"), liftExpr(callee.expression, ctx), callee.name.text, ...(args)];
      }
      if (isIdentifier(callee)) {
        {
          const fnName = callee.text;
          if (!(((node.typeArguments) === undefined)) && (node.typeArguments.length > 0)) {
            return ["ts/call-t", fnName, (node.typeArguments.map(((ta) => ta.getText(ctx.sf)))).join(", "), ...(args)];
          }
          if ((KNOWN_JS_GLOBALS).has(fnName)) {
            return ["ts/call", ["global", fnName], ...(args)];
          }
          return [fnName, ...(args)];
        }
      }
      return ["ts/call", liftExpr(callee, ctx), ...(args)];
    }
  }
  if (isNewExpression(node)) {
    {
      const base = node.expression.getText(ctx.sf);
      const tArgs = !(((node.typeArguments) === undefined)) && (node.typeArguments.length > 0) ? `<${(node.typeArguments.map(((ta) => ta.getText(ctx.sf)))).join(", ")}>` : "";
      const args = (node.arguments) === undefined ? [] : node.arguments.map(((a) => liftExpr(a, ctx)));
      return ["new", `${base}${tArgs}`, ...(args)];
    }
  }
  if (isAsExpression(node)) {
    return ["as", liftExpr(node.expression, ctx), node.type.getText(ctx.sf)];
  }
  if (isAwaitExpression(node)) {
    return ["ts/await", liftExpr(node.expression, ctx)];
  }
  if (isTypeOfExpression(node)) {
    return ["typeof", liftExpr(node.expression, ctx)];
  }
  if (isPrefixUnaryExpression(node)) {
    {
      const op = node.operator;
      if (op === SyntaxKind.ExclamationToken) {
        return ["not", liftExpr(node.operand, ctx)];
      }
      if (op === SyntaxKind.MinusToken) {
        {
          if (isNumericLiteral(node.operand)) {
            return 0 - Number(node.operand.text);
          }
          return ["number/subtract", 0, liftExpr(node.operand, ctx)];
        }
      }
    }
  }
  if (isBinaryExpression(node)) {
    return liftBinaryExpr(node, ctx);
  }
  if (isConditionalExpression(node)) {
    return ["cond", [liftExpr(node.condition, ctx), liftExpr(node.whenTrue, ctx)], ["else", liftExpr(node.whenFalse, ctx)]];
  }
  if (isArrowFunction(node) || isFunctionExpression(node)) {
    {
      const isAsync = hasModifier(node.modifiers, SyntaxKind.AsyncKeyword);
      const lp = liftLambdaParams(node.parameters, ctx);
      const rawBody = isBlock(node.body) ? liftBlock(node.body, ctx, true) : liftExpr(node.body, ctx);
      const body = lp.prelude.length === 0 ? rawBody : (isBlock(node.body) ? ["begin", ...(lp.prelude), ...(((rawBody as readonly unknown[])).slice(1))] : ["begin", ...(lp.prelude), ["return", rawBody]]);
      return [(isAsync ? "ts/async-lambda" : "lambda"), lp.names, body];
    }
  }
  (ctx.warnings).push(`Unsupported expression lifted as raw: ${node.getText(ctx.sf)}`);
  return ["raw", node.getText(ctx.sf)];
};

const liftLambdaParams = (params: NodeArray<ParameterDeclaration>, ctx: LiftCtx): { readonly names: readonly unknown[]; readonly prelude: readonly unknown[] } => {
  const names = [] as unknown[];
  const prelude = [] as unknown[];
  let idx = 0;
  for (const p of params) {
    {
      const pNode = p.name;
      if (isObjectBindingPattern(pNode)) {
        {
          const synth = `__p${idx}`;
          (names).push(synth);
          for (const el of pNode.elements) {
            if (isBindingElement(el) && isIdentifier(el.name)) {
              {
                const localName = el.name.text;
                const propKey = (el.propertyName) === undefined ? localName : (isIdentifier(el.propertyName) || isStringLiteral(el.propertyName) ? el.propertyName.text : el.propertyName.getText(ctx.sf));
                (prelude).push(["define", localName, [".", synth, propKey]]);
              }
            }
          }
        }
      } else if (isArrayBindingPattern(pNode)) {
        {
          const synth = `__p${idx}`;
          (names).push(synth);
          let j = 0;
          for (const el of pNode.elements) {
            {
              if (isBindingElement(el) && isIdentifier(el.name)) {
                (prelude).push(["define", el.name.text, ["index", synth, j]]);
              }
              j += 1;
            }
          }
        }
      } else if (!(((p.type) === undefined))) {
        (names).push([pNode.getText(ctx.sf), p.type.getText(ctx.sf)]);
      } else {
        (names).push(pNode.getText(ctx.sf));
      }
      idx += 1;
    }
  }
  return { names, prelude };
};

const liftBlock = (block: Block, ctx: LiftCtx, asBegin: boolean): unknown => {
  const head = asBegin ? "begin" : "block";
  const out = [head] as unknown[];
  for (const st of block.statements) {
    (out).push(liftStatement(st, ctx));
  }
  return out;
};

const liftStatement = (stmt: Statement, ctx: LiftCtx): unknown => {
  if (isBlock(stmt)) {
    return liftBlock(stmt, ctx, false);
  }
  if (isVariableStatement(stmt)) {
    {
      const dl = stmt.declarationList;
      const isConst = (dl.flags & NodeFlags.Const) !== 0;
      const firstDecl = dl.declarations[0];
      if ((firstDecl) === undefined) {
        return ["block"];
      }
      const vName = firstDecl.name.getText(ctx.sf);
      if ((firstDecl.initializer) === undefined) {
        return ["let-decl", vName, (!(((firstDecl.type) === undefined)) ? firstDecl.type.getText(ctx.sf) : "unknown")];
      }
      const initExpr = !(((firstDecl.type) === undefined)) && isArrayLiteralExpression(firstDecl.initializer) && (firstDecl.initializer.elements.length === 0) ? ["as", ["array/make"], firstDecl.type.getText(ctx.sf)] : liftExpr(firstDecl.initializer, ctx);
      return [(isConst ? "define" : "let"), vName, initExpr];
    }
  }
  if (isReturnStatement(stmt)) {
    return (stmt.expression) === undefined ? ["return"] : ["return", liftExpr(stmt.expression, ctx)];
  }
  if (isIfStatement(stmt)) {
    {
      const c = liftExpr(stmt.expression, ctx);
      const t = liftStatement(stmt.thenStatement, ctx);
      if ((stmt.elseStatement) === undefined) {
        return ["if", c, t];
      }
      return ["if", c, t, liftStatement(stmt.elseStatement, ctx)];
    }
  }
  if (isWhileStatement(stmt)) {
    return ["while", liftExpr(stmt.expression, ctx), liftStatement(stmt.statement, ctx)];
  }
  if (isForOfStatement(stmt)) {
    {
      const init = stmt.initializer;
      const varName = isVariableDeclarationList(init) && !(((init.declarations[0]) === undefined)) ? init.declarations[0].name.getText(ctx.sf) : init.getText(ctx.sf);
      return ["for-of", varName, liftExpr(stmt.expression, ctx), liftStatement(stmt.statement, ctx)];
    }
  }
  if (isForStatement(stmt)) {
    {
      const init = stmt.initializer;
      const initLifted = (init) === undefined ? ["block"] : (isVariableDeclarationList(init) ? (() => {
  const d0 = init.declarations[0];
  if ((d0) === undefined) {
    return ["block"];
  }
  return ["let", d0.name.getText(ctx.sf), (!(((d0.initializer) === undefined)) ? liftExpr(d0.initializer, ctx) : 0)];
})() : liftExpr(init, ctx));
      const condLifted = !(((stmt.condition) === undefined)) ? liftExpr(stmt.condition, ctx) : true;
      const incrLifted = !(((stmt.incrementor) === undefined)) ? liftExpr(stmt.incrementor, ctx) : ["block"];
      return ["for", initLifted, condLifted, incrLifted, liftStatement(stmt.statement, ctx)];
    }
  }
  if (isTryStatement(stmt)) {
    {
      const cb = stmt.catchClause;
      const errName = !(((cb) === undefined)) && !(((cb.variableDeclaration) === undefined)) ? cb.variableDeclaration.name.getText(ctx.sf) : "_err";
      const catchBody = !(((cb) === undefined)) ? liftBlock(cb.block, ctx, false) : ["block"];
      return ["try", liftBlock(stmt.tryBlock, ctx, false), errName, catchBody];
    }
  }
  if (isThrowStatement(stmt)) {
    return ["throw", liftExpr(stmt.expression, ctx)];
  }
  if (isBreakStatement(stmt)) {
    return ["break"];
  }
  if (isContinueStatement(stmt)) {
    return ["continue"];
  }
  if (isExpressionStatement(stmt)) {
    return liftExpr(stmt.expression, ctx);
  }
  (ctx.warnings).push(`Unsupported statement lifted as raw: ${stmt.getText(ctx.sf)}`);
  return ["raw", stmt.getText(ctx.sf)];
};

/** Parses strict TypeScript source code via the TypeScript compiler API and lifts imports, re-exports, interfaces, type aliases, constants, and functions into a canonical LionModuleSpec JSON structure. */
export const liftTypeScriptToSpec = (sourceText: string, options: LiftSpecOptions): LiftSpecResult => {
  const sf = createSourceFile(options.targetPath, sourceText, ScriptTarget.Latest, true, ScriptKind.TS);
  const warnings = [] as string[];
  const ctx = { sf, warnings };
  const imports = [] as LionImportSpec[];
  const reExports = [] as LionReExportSpec[];
  const interfaces = {  } as Record<string, string>;
  const types = {  } as Record<string, string>;
  const constants = [] as LionConstantSpec[];
  const functions = [] as LionFunctionSpec[];
  for (const stmt of sf.statements) {
    {
      if (isImportDeclaration(stmt)) {
        {
          const specMod = stmt.moduleSpecifier;
          const from = isStringLiteral(specMod) ? specMod.text : specMod.getText(sf);
          const clause = stmt.importClause;
          const names = [] as string[];
          const typeNames = [] as string[];
          if (!(((clause) === undefined)) && !(((clause.namedBindings) === undefined)) && isNamedImports(clause.namedBindings)) {
            for (const el of clause.namedBindings.elements) {
              {
                const label = !(((el.propertyName) === undefined)) ? `${el.propertyName.text} as ${el.name.text}` : el.name.text;
                if (clause.isTypeOnly || el.isTypeOnly) {
                  (typeNames).push(label);
                } else {
                  (names).push(label);
                }
              }
            }
          }
          const imp = { from } as Record<string, unknown>;
          if ((names).length > 0) {
            imp.names = names;
          }
          if ((typeNames).length > 0) {
            imp.typeNames = typeNames;
          }
          (imports).push(((imp as unknown) as LionImportSpec));
          continue;
        }
      }
      if (isExportDeclaration(stmt)) {
        {
          const mod = stmt.moduleSpecifier;
          const clause = stmt.exportClause;
          if (!(((mod) === undefined)) && isStringLiteral(mod) && !(((clause) === undefined)) && isNamedExports(clause)) {
            {
              const names = [] as string[];
              const typeNames = [] as string[];
              for (const el of clause.elements) {
                {
                  const label = !(((el.propertyName) === undefined)) ? `${el.propertyName.text} as ${el.name.text}` : el.name.text;
                  if (stmt.isTypeOnly || el.isTypeOnly) {
                    (typeNames).push(label);
                  } else {
                    (names).push(label);
                  }
                }
              }
              const reExp = { "from": mod.text } as Record<string, unknown>;
              if ((names).length > 0) {
                reExp.names = names;
              }
              if ((typeNames).length > 0) {
                reExp.typeNames = typeNames;
              }
              (reExports).push(((reExp as unknown) as LionReExportSpec));
            }
          }
          continue;
        }
      }
      if (isInterfaceDeclaration(stmt)) {
        {
          const isExp = hasModifier(stmt.modifiers, SyntaxKind.ExportKeyword);
          const key = isExp ? stmt.name.text : `private:${stmt.name.text}`;
          const fullText = stmt.getText(sf);
          const braceIdx = fullText.indexOf("{");
          interfaces[key] = braceIdx >= 0 ? fullText.slice(braceIdx) : "{}";
          continue;
        }
      }
      if (isTypeAliasDeclaration(stmt)) {
        {
          const isExp = hasModifier(stmt.modifiers, SyntaxKind.ExportKeyword);
          const key = isExp ? stmt.name.text : `private:${stmt.name.text}`;
          types[key] = stmt.type.getText(sf);
          continue;
        }
      }
      if (isFunctionDeclaration(stmt)) {
        {
          const fName = !(((stmt.name) === undefined)) ? stmt.name.text : "anonymous";
          const isExp = hasModifier(stmt.modifiers, SyntaxKind.ExportKeyword);
          const isAsync = hasModifier(stmt.modifiers, SyntaxKind.AsyncKeyword);
          const ret = !(((stmt.type) === undefined)) ? stmt.type.getText(sf) : "void";
          const body = !(((stmt.body) === undefined)) ? liftBlock(stmt.body, ctx, true) : ["begin"];
          const fnObj = { body, "export": isExp, "functionDecl": true, "name": fName, "params": extractParamSpecs(stmt.parameters, ctx), "returns": ret, "runtimeOnly": true } as Record<string, unknown>;
          if (isAsync) {
            fnObj.async = true;
          }
          (functions).push(((fnObj as unknown) as LionFunctionSpec));
          continue;
        }
      }
      if (isVariableStatement(stmt)) {
        {
          const isExp = hasModifier(stmt.modifiers, SyntaxKind.ExportKeyword);
          const dl = stmt.declarationList;
          const isConst = (dl.flags & NodeFlags.Const) !== 0;
          for (const d of dl.declarations) {
            {
              const dName = d.name.getText(sf);
              const init = d.initializer;
              if (!(((init) === undefined)) && (isArrowFunction(init) || isFunctionExpression(init))) {
                {
                  const isAsync = hasModifier(init.modifiers, SyntaxKind.AsyncKeyword);
                  const ret = !(((init.type) === undefined)) ? init.type.getText(sf) : "unknown";
                  const body = isBlock(init.body) ? liftBlock(init.body, ctx, true) : liftExpr(init.body, ctx);
                  const fnObj = { body, "export": isExp, "name": dName, "params": extractParamSpecs(init.parameters, ctx), "returns": ret, "runtimeOnly": true } as Record<string, unknown>;
                  if (isAsync) {
                    fnObj.async = true;
                  }
                  (functions).push(((fnObj as unknown) as LionFunctionSpec));
                  continue;
                }
              }
              const cObj = { "export": isExp, "name": dName, "runtimeOnly": true } as Record<string, unknown>;
              if (!(isConst)) {
                cObj.mutable = true;
              }
              if (!(((d.type) === undefined))) {
                cObj.type = d.type.getText(sf);
              }
              if (!(((init) === undefined))) {
                cObj.value = liftExpr(init, ctx);
              }
              (constants).push(((cObj as unknown) as LionConstantSpec));
            }
          }
          continue;
        }
      }
      (warnings).push(`Skipped top-level statement: ${stmt.getText(sf)}`);
    }
  }
  const specObj = { "description": (options.description ?? `Lifted from ${options.targetPath}`), functions, "module": options.moduleName, "target": options.targetPath, "theorems": [], "tier": "compiled-module" } as Record<string, unknown>;
  if ((imports).length > 0) {
    specObj.imports = imports;
  }
  if ((reExports).length > 0) {
    specObj.reExports = reExports;
  }
  if ((Object.keys(interfaces)).length > 0) {
    specObj.interfaces = interfaces;
  }
  if ((Object.keys(types)).length > 0) {
    specObj.types = types;
  }
  if ((constants).length > 0) {
    specObj.constants = constants;
  }
  return { "spec": ((specObj as unknown) as LionModuleSpec), warnings };
};
