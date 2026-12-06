// Generated from specs/metrics/spec-lift.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Deterministic TypeScript-to-LionModuleSpec AST lifter (`bun run extract --lift <file.ts>`) enabling developers and agents to author strict TypeScript and lift directly into canonical specs/**\/*.lion.json.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type BinaryExpression, type Block, createSourceFile, type Expression, isArrayBindingPattern, isArrayLiteralExpression, isArrowFunction, isAsExpression, isAwaitExpression, isBinaryExpression, isBindingElement, isBlock, isBreakStatement, isCallExpression, isCaseClause, isComputedPropertyName, isConditionalExpression, isContinueStatement, isDefaultClause, isDeleteExpression, isElementAccessExpression, isExportDeclaration, isExpressionStatement, isForOfStatement, isForStatement, isFunctionDeclaration, isFunctionExpression, isGetAccessorDeclaration, isIdentifier, isIfStatement, isImportDeclaration, isInterfaceDeclaration, isMetaProperty, isMethodDeclaration, isNamedExports, isNamedImports, isNamespaceImport, isNewExpression, isNoSubstitutionTemplateLiteral, isNumericLiteral, isObjectBindingPattern, isObjectLiteralExpression, isParenthesizedExpression, isPrefixUnaryExpression, isPropertyAccessExpression, isPropertyAssignment, isRegularExpressionLiteral, isReturnStatement, isSatisfiesExpression, isSetAccessorDeclaration, isShorthandPropertyAssignment, isSpreadAssignment, isSpreadElement, isStringLiteral, isSwitchStatement, isTemplateExpression, isThrowStatement, isTryStatement, isTypeAliasDeclaration, isTypeOfExpression, isVariableDeclarationList, isVariableStatement, isWhileStatement, isYieldExpression, type Node, type NodeArray, NodeFlags, type ParameterDeclaration, ScriptKind, ScriptTarget, type SourceFile, type Statement, SyntaxKind, type VariableDeclaration } from "typescript";
import type { LionConstantSpec, LionFunctionSpec, LionImportSpec, LionModuleSpec, LionParamSpec, LionReExportSpec } from "./extract-ts-core.ts";
import { astReferencesAny, extractLeadingJsDoc, hasModifier, KNOWN_JS_GLOBALS, liftRegexLiteral, type NamespaceBinding, prependPreludeToBody, rewriteSpecNamespaces } from "./spec-lift-helpers.ts";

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
  tempIdx: number;
  readonly warnings: string[];
}

const nextTempName = (prefix: string, ctx: LiftCtx): string => {
  const n = ctx.tempIdx;
  ctx.tempIdx = n + 1;
  return `${prefix}${n}`;
};

const liftDestructuringPrelude = (pattern: Node, sourceVar: string, isConst: boolean, ctx: LiftCtx): readonly unknown[] => {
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
            const accessExpr = !(((el.initializer) === undefined)) ? ["??", baseAccess, liftExpr(el.initializer, ctx)] : baseAccess;
            if (isIdentifier(elName)) {
              (prelude).push([declOp, elName.text, accessExpr]);
            } else if (isObjectBindingPattern(elName) || isArrayBindingPattern(elName)) {
              {
                const subVar = nextTempName("__d", ctx);
                (prelude).push(["define", subVar, accessExpr]);
                for (const subStmt of liftDestructuringPrelude(elName, subVar, isConst, ctx)) {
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
                  const accessExpr = !(((el.initializer) === undefined)) ? ["??", baseAccess, liftExpr(el.initializer, ctx)] : baseAccess;
                  if (isIdentifier(elName)) {
                    (prelude).push([declOp, elName.text, accessExpr]);
                  } else if (isObjectBindingPattern(elName) || isArrayBindingPattern(elName)) {
                    {
                      const subVar = nextTempName("__d", ctx);
                      (prelude).push(["define", subVar, accessExpr]);
                      for (const subStmt of liftDestructuringPrelude(elName, subVar, isConst, ctx)) {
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

const extractParamSpecsWithPrelude = (params: NodeArray<ParameterDeclaration>, ctx: LiftCtx): { readonly params: readonly LionParamSpec[]; readonly prelude: readonly unknown[] } => {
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
            (out).push([pName, pType, liftExpr(p.initializer, ctx)]);
          } else {
            (out).push([pName, pType]);
          }
          for (const st of liftDestructuringPrelude(pNode, synth, true, ctx)) {
            (prelude).push(st);
          }
        }
      } else {
        {
          const rawName = pNode.getText(ctx.sf);
          const pName = `${prefix}${rawName}${suffix}`;
          if (!(((p.initializer) === undefined))) {
            (out).push([pName, pType, liftExpr(p.initializer, ctx)]);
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
  if (k === SyntaxKind.InstanceOfKeyword) {
    return ["instanceof", a, node.right.getText(ctx.sf)];
  }
  if (k === SyntaxKind.InKeyword) {
    return ["in-op", a, b];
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
      const hasSpread = node.properties.some(((p) => (isSpreadAssignment(p) || (isPropertyAssignment(p) && isComputedPropertyName(p.name))) || isGetAccessorDeclaration(p)));
      if (hasSpread) {
        {
          const entries = ["object/spread"] as unknown[];
          for (const prop of node.properties) {
            if (isSpreadAssignment(prop)) {
              (entries).push(["...", liftExpr(prop.expression, ctx)]);
            } else if (isShorthandPropertyAssignment(prop)) {
              (entries).push(["prop", prop.name.text, prop.name.text]);
            } else if (isPropertyAssignment(prop)) {
              if (isComputedPropertyName(prop.name)) {
                (entries).push(["computed", liftExpr(prop.name.expression, ctx), liftExpr(prop.initializer, ctx)]);
              } else {
                (entries).push(["prop", (isStringLiteral(prop.name) ? prop.name.text : (isIdentifier(prop.name) ? prop.name.text : prop.name.getText(ctx.sf))), liftExpr(prop.initializer, ctx)]);
              }
            } else if (isGetAccessorDeclaration(prop) && !(((prop.body) === undefined))) {
              (entries).push(["getter", prop.name.getText(ctx.sf), liftBlock(prop.body, ctx, true)]);
            } else if (isSetAccessorDeclaration(prop) || isMethodDeclaration(prop)) {
              (ctx.warnings).push(`Unsupported object literal accessor/method skipped: ${prop.getText(ctx.sf)}`);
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
        } else if (isGetAccessorDeclaration(prop) || isSetAccessorDeclaration(prop) || isMethodDeclaration(prop)) {
          (ctx.warnings).push(`Unsupported object literal accessor/method skipped: ${prop.getText(ctx.sf)}`);
        }
      }
      return obj;
    }
  }
  if (isPropertyAccessExpression(node)) {
    return [(!(((node.questionDotToken) === undefined)) ? "?." : "."), liftExpr(node.expression, ctx), node.name.text];
  }
  if (isElementAccessExpression(node)) {
    return [(!(((node.questionDotToken) === undefined)) ? "ts/opt-index" : "index"), liftExpr(node.expression, ctx), liftExpr(node.argumentExpression, ctx)];
  }
  if (isCallExpression(node)) {
    {
      const args = node.arguments.map(((a) => isSpreadElement(a) ? ["spread", liftExpr(a.expression, ctx)] : liftExpr(a, ctx)));
      const callee = node.expression;
      if (callee.kind === SyntaxKind.ImportKeyword) {
        return ["ts/call", ["global", "import"], ...(args)];
      }
      if (!(((node.questionDotToken) === undefined))) {
        return ["ts/opt-call", liftExpr(callee, ctx), ...(args)];
      }
      if (isPropertyAccessExpression(callee) && isIdentifier(callee.expression) && (callee.expression.text === "Effect") && (callee.name.text === "gen") && (node.arguments.length === 1)) {
        {
          const genArg = node.arguments[0];
          if ((genArg !== undefined) && isFunctionExpression(genArg) && (genArg.asteriskToken !== undefined) && (genArg.parameters.length === 0)) {
            {
              const liftedGen = liftBlock(genArg.body, ctx, true) as readonly unknown[];
              return ["effect/gen", ...(liftedGen.slice(1))];
            }
          }
        }
      }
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
  if (isSatisfiesExpression(node)) {
    return ["ts/satisfies", liftExpr(node.expression, ctx), node.type.getText(ctx.sf)];
  }
  if (isAwaitExpression(node)) {
    return ["ts/await", liftExpr(node.expression, ctx)];
  }
  if (isTypeOfExpression(node)) {
    return ["typeof", liftExpr(node.expression, ctx)];
  }
  if (isDeleteExpression(node)) {
    {
      const target = node.expression;
      if (isElementAccessExpression(target)) {
        return [".call", ["global", "Reflect"], "deleteProperty", liftExpr(target.expression, ctx), liftExpr(target.argumentExpression, ctx)];
      }
      if (isPropertyAccessExpression(target)) {
        return [".call", ["global", "Reflect"], "deleteProperty", liftExpr(target.expression, ctx), ["quote", target.name.text]];
      }
    }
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
      const body = prependPreludeToBody(lp.prelude, rawBody, isBlock(node.body));
      {
        const retTy = !(((node.type) === undefined)) ? node.type.getText(ctx.sf) : "";
        if (!(((node.typeParameters) === undefined)) && (node.typeParameters.length > 0)) {
          return [(isFunctionExpression(node) && !(((node.asteriskToken) === undefined)) ? "ts/gen" : (isAsync ? "ts/async-lambda" : "lambda")), lp.names, body, retTy, [], (node.typeParameters.map(((tp) => tp.getText(ctx.sf)))).join(", ")];
        }
        if (retTy.length > 0) {
          return [(isFunctionExpression(node) && !(((node.asteriskToken) === undefined)) ? "ts/gen" : (isAsync ? "ts/async-lambda" : "lambda")), lp.names, body, retTy];
        }
        return [(isFunctionExpression(node) && !(((node.asteriskToken) === undefined)) ? "ts/gen" : (isAsync ? "ts/async-lambda" : "lambda")), lp.names, body];
      }
    }
  }
  if (isMetaProperty(node)) {
    return ["global", node.getText(ctx.sf)];
  }
  if (isYieldExpression(node)) {
    {
      const yExpr = node.expression;
      if ((node.asteriskToken !== undefined) && (yExpr !== undefined)) {
        return ["yield*", liftExpr(yExpr, ctx)];
      }
      if (yExpr !== undefined) {
        return ["yield", liftExpr(yExpr, ctx)];
      }
      return ["yield"];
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
              (prelude).push(["define", srcVar, ["??", synth, liftExpr(p.initializer, ctx)]]);
              for (const st of liftDestructuringPrelude(pNode, srcVar, true, ctx)) {
                (prelude).push(st);
              }
            }
          } else {
            for (const st of liftDestructuringPrelude(pNode, synth, true, ctx)) {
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
            (names).push([pName, pType, liftExpr(p.initializer, ctx)]);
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

const liftVariableInit = (decl: VariableDeclaration, ctx: LiftCtx): unknown => {
  const init = decl.initializer;
  if ((init) === undefined) {
    return ["undefined"];
  }
  if (!(((decl.type) === undefined))) {
    {
      const typeText = decl.type.getText(ctx.sf);
      if (isArrayLiteralExpression(init) && (init.elements.length === 0)) {
        return ["as", ["array/make"], typeText];
      }
      if (isObjectLiteralExpression(init) && (init.properties.length === 0)) {
        return ["as", {  }, typeText];
      }
      if (isNewExpression(init) && (((init.typeArguments) === undefined) || (init.typeArguments.length === 0)) && (((init.arguments) === undefined) || (init.arguments.length === 0))) {
        {
          const ctor = init.expression.getText(ctx.sf);
          if ((ctor === "Map") || (ctor === "Set")) {
            return ["as", ["new", ctor], typeText];
          }
        }
      }
    }
  }
  return liftExpr(init, ctx);
};

const liftStatementToList = (stmt: Statement, ctx: LiftCtx): readonly unknown[] => {
  if (isVariableStatement(stmt)) {
    {
      const dl = stmt.declarationList;
      const isConst = (dl.flags & NodeFlags.Const) !== 0;
      const out = [] as unknown[];
      for (const decl of dl.declarations) {
        {
          const dName = decl.name;
          if (isObjectBindingPattern(dName) || isArrayBindingPattern(dName)) {
            if (!(((decl.initializer) === undefined))) {
              {
                const tempVar = nextTempName("__d", ctx);
                (out).push(["define", tempVar, liftVariableInit(decl, ctx)]);
                for (const st of liftDestructuringPrelude(dName, tempVar, isConst, ctx)) {
                  (out).push(st);
                }
              }
            }
          } else {
            {
              const vName = dName.getText(ctx.sf);
              if ((decl.initializer) === undefined) {
                (out).push(["let-decl", vName, (!(((decl.type) === undefined)) ? decl.type.getText(ctx.sf) : "unknown")]);
              } else if (!(((decl.type) === undefined))) {
                (out).push([(isConst ? "define" : "let"), vName, liftVariableInit(decl, ctx), decl.type.getText(ctx.sf)]);
              } else {
                (out).push([(isConst ? "define" : "let"), vName, liftVariableInit(decl, ctx)]);
              }
            }
          }
        }
      }
      return out;
    }
  }
  return [liftStatement(stmt, ctx)];
};

const liftBlock = (block: Block, ctx: LiftCtx, asBegin: boolean): unknown => {
  const head = asBegin ? "begin" : "block";
  const out = [head] as unknown[];
  for (const st of block.statements) {
    for (const lifted of liftStatementToList(st, ctx)) {
      (out).push(lifted);
    }
  }
  return out;
};

const liftStatement = (stmt: Statement, ctx: LiftCtx): unknown => {
  if (isBlock(stmt)) {
    return liftBlock(stmt, ctx, false);
  }
  if (isVariableStatement(stmt)) {
    {
      const stmts = liftStatementToList(stmt, ctx);
      if (stmts.length === 0) {
        return ["block"];
      }
      if (stmts.length === 1) {
        return stmts[0];
      }
      return ["block", ...(stmts)];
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
      const loopHead = !(((stmt.awaitModifier) === undefined)) ? "for-await" : "for-of";
      const init = stmt.initializer;
      if (isVariableDeclarationList(init) && !(((init.declarations[0]) === undefined))) {
        {
          const d0 = init.declarations[0];
          const d0Name = d0.name;
          if (isObjectBindingPattern(d0Name) || isArrayBindingPattern(d0Name)) {
            {
              const isConst = (init.flags & NodeFlags.Const) !== 0;
              const itemVar = nextTempName("__item", ctx);
              const prelude = liftDestructuringPrelude(d0Name, itemVar, isConst, ctx);
              const rawBody = liftStatement(stmt.statement, ctx);
              const loopBody = isBlock(stmt.statement) ? ["block", ...(prelude), ...(((rawBody as readonly unknown[])).slice(1))] : ["block", ...(prelude), rawBody];
              return [loopHead, itemVar, liftExpr(stmt.expression, ctx), loopBody];
            }
          }
          return [loopHead, d0Name.getText(ctx.sf), liftExpr(stmt.expression, ctx), liftStatement(stmt.statement, ctx)];
        }
      }
      return [loopHead, init.getText(ctx.sf), liftExpr(stmt.expression, ctx), liftStatement(stmt.statement, ctx)];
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
  if (isSwitchStatement(stmt)) {
    {
      const out = ["switch", liftExpr(stmt.expression, ctx)] as unknown[];
      let pendingCases = [] as unknown[];
      for (const cl of stmt.caseBlock.clauses) {
        {
          if (isCaseClause(cl)) {
            {
              (pendingCases).push(liftExpr(cl.expression, ctx));
              if (cl.statements.length > 0) {
                {
                  const stmts = [] as unknown[];
                  for (const cs of cl.statements) {
                    (stmts).push(liftStatement(cs, ctx));
                  }
                  (out).push(["case", pendingCases, ...(stmts)]);
                  pendingCases = [] as unknown[];
                }
              }
            }
          } else if (isDefaultClause(cl)) {
            {
              const stmts = [] as unknown[];
              for (const cs of cl.statements) {
                (stmts).push(liftStatement(cs, ctx));
              }
              (out).push(["default", ...(stmts)]);
            }
          }
        }
      }
      if (pendingCases.length > 0) {
        (out).push(["case", pendingCases, ["block"]]);
      }
      return out;
    }
  }
  if (isTryStatement(stmt)) {
    {
      const cb = stmt.catchClause;
      const fb = stmt.finallyBlock;
      const tryBody = liftBlock(stmt.tryBlock, ctx, false);
      if (((cb) === undefined) && !(((fb) === undefined))) {
        return ["try-finally", tryBody, liftBlock(fb, ctx, false)];
      }
      const errName = !(((cb) === undefined)) && !(((cb.variableDeclaration) === undefined)) ? cb.variableDeclaration.name.getText(ctx.sf) : "_err";
      const catchBody = !(((cb) === undefined)) ? liftBlock(cb.block, ctx, false) : ["block"];
      if (!(((fb) === undefined))) {
        return ["try", tryBody, errName, catchBody, liftBlock(fb, ctx, false)];
      }
      return ["try", tryBody, errName, catchBody];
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
  const ctx = { sf, "tempIdx": 0, warnings };
  const imports = [] as LionImportSpec[];
  const reExports = [] as LionReExportSpec[];
  const statements = [] as unknown[];
  const interfaces = {  } as Record<string, string>;
  const types = {  } as Record<string, string>;
  const constants = [] as LionConstantSpec[];
  const functions = [] as LionFunctionSpec[];
  const nsBindings = new Map<string, NamespaceBinding>();
  for (const stmt of sf.statements) {
    {
      if (isImportDeclaration(stmt)) {
        {
          const specMod = stmt.moduleSpecifier;
          const from = isStringLiteral(specMod) ? specMod.text : specMod.getText(sf);
          const clause = stmt.importClause;
          if (!(((clause) === undefined)) && !(((clause.namedBindings) === undefined)) && isNamespaceImport(clause.namedBindings)) {
            {
              const nsName = clause.namedBindings.name.text;
              nsBindings.set(nsName, { from, "runtimeNames": new Set<string>(), "typeNames": new Set<string>() });
              continue;
            }
          }
          if (!(((clause) === undefined)) && !(((clause.name) === undefined)) && ((clause.namedBindings) === undefined) && (from === "typescript")) {
            {
              nsBindings.set(clause.name.text, { from, "runtimeNames": new Set<string>(), "typeNames": new Set<string>() });
              continue;
            }
          }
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
          if (!(((clause) === undefined)) && !(((clause.name) === undefined))) {
            imp.defaultName = clause.name.text;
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
          const nameEnd = fullText.indexOf(stmt.name.text) + stmt.name.text.length;
          const braceIdx = fullText.indexOf("{");
          interfaces[key] = (nameEnd >= 0) && (braceIdx >= nameEnd) ? (fullText.slice(nameEnd)).trim() : (braceIdx >= 0 ? fullText.slice(braceIdx) : "{}");
          continue;
        }
      }
      if (isTypeAliasDeclaration(stmt)) {
        {
          const isExp = hasModifier(stmt.modifiers, SyntaxKind.ExportKeyword);
          const key = isExp ? stmt.name.text : `private:${stmt.name.text}`;
          const tpSuffix = !(((stmt.typeParameters) === undefined)) && (stmt.typeParameters.length > 0) ? `<${(stmt.typeParameters.map(((tp) => tp.getText(sf)))).join(", ")}>` : "";
          types[`${key}${tpSuffix}`] = stmt.type.getText(sf);
          continue;
        }
      }
      if (isFunctionDeclaration(stmt)) {
        {
          const fName = !(((stmt.name) === undefined)) ? stmt.name.text : "anonymous";
          const isExp = hasModifier(stmt.modifiers, SyntaxKind.ExportKeyword);
          const isAsync = hasModifier(stmt.modifiers, SyntaxKind.AsyncKeyword);
          const ret = !(((stmt.type) === undefined)) ? stmt.type.getText(sf) : "";
          const ps = extractParamSpecsWithPrelude(stmt.parameters, ctx);
          const rawBody = !(((stmt.body) === undefined)) ? liftBlock(stmt.body, ctx, true) : ["begin"];
          const body = prependPreludeToBody(ps.prelude, rawBody, true);
          const fnObj = { body, "export": isExp, "functionDecl": true, "name": fName, "params": ps.params, "returns": ret, "runtimeOnly": true } as Record<string, unknown>;
          if (isAsync) {
            fnObj.async = true;
          }
          if ((stmt.typeParameters !== undefined) && (stmt.typeParameters.length > 0)) {
            fnObj.typeParams = stmt.typeParameters.map(((tp) => tp.getText(sf)));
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
              if (!(isIdentifier(d.name))) {
                {
                  (warnings).push(`Skipped top-level destructuring declaration: ${d.getText(sf)}`);
                  continue;
                }
              }
              const dName = d.name.getText(sf);
              const init = d.initializer;
              if (!(((init) === undefined)) && (isArrowFunction(init) || isFunctionExpression(init))) {
                {
                  const isAsync = hasModifier(init.modifiers, SyntaxKind.AsyncKeyword);
                  const ret = !(((init.type) === undefined)) ? init.type.getText(sf) : "";
                  const ps = extractParamSpecsWithPrelude(init.parameters, ctx);
                  const rawBody = isBlock(init.body) ? liftBlock(init.body, ctx, true) : liftExpr(init.body, ctx);
                  const body = prependPreludeToBody(ps.prelude, rawBody, isBlock(init.body));
                  const fnObj = { body, "export": isExp, "name": dName, "params": ps.params, "returns": ret, "runtimeOnly": true } as Record<string, unknown>;
                  if (isAsync) {
                    fnObj.async = true;
                  }
                  if ((init.typeParameters !== undefined) && (init.typeParameters.length > 0)) {
                    fnObj.typeParams = init.typeParameters.map(((tp) => tp.getText(sf)));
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
      if (isExpressionStatement(stmt) || isIfStatement(stmt) || isForStatement(stmt) || isForOfStatement(stmt) || isTryStatement(stmt) || isWhileStatement(stmt) || isSwitchStatement(stmt)) {
        {
          (statements).push(liftStatement(stmt, ctx));
          continue;
        }
      }
      (warnings).push(`Skipped top-level statement: ${stmt.getText(sf)}`);
    }
  }
  if (nsBindings.size > 0) {
    {
      const nsResult = rewriteSpecNamespaces(interfaces, types, constants, functions, nsBindings);
      for (const nsImp of nsResult.imports) {
        (imports).push(((nsImp as unknown) as LionImportSpec));
      }
      for (const nsWarn of nsResult.warnings) {
        (warnings).push(nsWarn);
      }
    }
  }
  const deferredNames = new Set<string>(functions.map(((f) => f.name)));
  let markedAny: boolean = true;
  while (markedAny) {
    {
      markedAny = false;
      for (const c of constants) {
        {
          const rec = (c as unknown) as Record<string, unknown>;
          if ((rec["afterFunctions"] !== true) && astReferencesAny(rec["value"], deferredNames)) {
            {
              rec["afterFunctions"] = true;
              deferredNames.add(c.name);
              markedAny = true;
            }
          }
        }
      }
    }
  }
  const specObj = { "description": ((options.description ?? extractLeadingJsDoc(sourceText)) ?? `Lifted from ${options.targetPath}`), functions, "module": options.moduleName, "target": options.targetPath, "theorems": [], "tier": "compiled-module" } as Record<string, unknown>;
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
  if ((statements).length > 0) {
    specObj.statements = statements;
  }
  return { "spec": ((specObj as unknown) as LionModuleSpec), warnings };
};
