// Generated from specs/metrics/policy-unisolated-process-global-test.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular AST-based policy extension banning unisolated process-global state probes or mutations (`process.memoryUsage`, `process.chdir`, `process.exitCode` writes, `process.env` writes/deletes, `vi.stubEnv`/`vi.stubGlobal`/`vi.useFakeTimers`/ `vi.spyOn(process, ...)`, and failpoint arming/clearing) inside active Vitest concurrent scopes (`sequence: { concurrent: true }` or `describe.concurrent` / `it.concurrent` / `{ concurrent: true }`) without `{ concurrent: false }`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { lineNumberOf, propNameText, unwrapExpr, walkTestFiles } from "../policy-ast-helpers.ts";
import type { PolicyExtensionSpec, PolicyViolationHintInput, WorkspacePackageLike } from "./types.ts";
import { type CallExpression, createSourceFile, type Expression, forEachChild, type Identifier, isBinaryExpression, isCallExpression, isDeleteExpression, isElementAccessExpression, isFunctionDeclaration, isIdentifier, isObjectLiteralExpression, isPropertyAccessExpression, isPropertyAssignment, isVariableStatement, type Node, type ObjectLiteralExpression, ScriptKind, ScriptTarget, type SourceFile, type Statement, SyntaxKind } from "typescript";

export interface UnisolatedProcessGlobalFinding {
  readonly hazard: string;
  readonly line: number;
}

interface CalleeChainInfo {
  readonly modifiers: readonly string[];
  readonly root: string | undefined;
}

const VITEST_SUITE_OR_TEST_ROOTS = new Set(["describe", "it", "test"]);

const VITEST_HOOK_ROOTS = new Set(["afterAll", "afterEach", "beforeAll", "beforeEach"]);

const PROCESS_GLOBAL_METHODS = new Set(["chdir", "memoryUsage"]);

const VI_GLOBAL_METHODS = new Set(["stubEnv", "stubGlobal", "unstubAllEnvs", "unstubAllGlobals", "useFakeTimers"]);

const FAILPOINT_CALLS = new Set(["armFailpoint", "clearFailpoints", "resetFailpoints", "setFailpoint"]);

const booleanPropertyValue = (obj: ObjectLiteralExpression, key: string): boolean | undefined => {
  for (const prop of obj.properties) {
    {
      if (!(isPropertyAssignment(prop)) || (propNameText(prop.name) !== key)) {
        {
          continue;
        }
      }
      const init = unwrapExpr(prop.initializer);
      if (init.kind === SyntaxKind.TrueKeyword) {
        {
          return true;
        }
      }
      if (init.kind === SyntaxKind.FalseKeyword) {
        {
          return false;
        }
      }
    }
  }
  return undefined;
};

export const vitestConfigEnablesConcurrency = (vitestConfigSource: string): boolean => {
  const sf = createSourceFile("vitest.config.ts", vitestConfigSource, ScriptTarget.Latest, true, ScriptKind.TS);
  let enabled = false;
  const visit = (node: Node) => {
  if (enabled) {
    {
      return;
    }
  }
  if (isPropertyAssignment(node) && (propNameText(node.name) === "sequence")) {
    {
      const init = unwrapExpr(node.initializer);
      if (isObjectLiteralExpression(init) && (booleanPropertyValue(init, "concurrent") === true)) {
        {
          enabled = true;
          return;
        }
      }
    }
  }
  forEachChild(node, visit);
};
  visit(sf);
  return enabled;
};

const analyzeCalleeChain = (rawExpr: Expression): CalleeChainInfo => {
  const modifiers = [] as string[];
  let cur = unwrapExpr(rawExpr);
  while (true) {
    {
      if (isIdentifier(cur)) {
        {
          return { modifiers, "root": cur.text };
        }
      }
      if (isPropertyAccessExpression(cur)) {
        {
          modifiers.push(cur.name.text);
          cur = unwrapExpr(cur.expression);
          continue;
        }
      }
      if (isCallExpression(cur)) {
        {
          cur = unwrapExpr(cur.expression);
          continue;
        }
      }
      return { modifiers, "root": undefined };
    }
  }
};

const isProcessMember = (expr: Expression, member: string): boolean => {
  const cur = unwrapExpr(expr);
  return ((isPropertyAccessExpression(cur) && isIdentifier(cur.expression)) && (cur.expression.text === "process")) && (cur.name.text === member);
};

const isProcessEnvTarget = (expr: Expression): boolean => {
  const cur = unwrapExpr(expr);
  if (isPropertyAccessExpression(cur) || isElementAccessExpression(cur)) {
    {
      return isProcessMember(cur.expression, "env");
    }
  }
  return false;
};

const isAssignmentOperator = (kind: SyntaxKind): boolean =>
  (((((kind === SyntaxKind.EqualsToken) || (kind === SyntaxKind.PlusEqualsToken)) || (kind === SyntaxKind.MinusEqualsToken)) || (kind === SyntaxKind.BarBarEqualsToken)) || (kind === SyntaxKind.AmpersandAmpersandEqualsToken)) || (kind === SyntaxKind.QuestionQuestionEqualsToken);

const directCallHazard = (node: CallExpression): string | undefined => {
  const callee = unwrapExpr(node.expression);
  if (isIdentifier(callee) && FAILPOINT_CALLS.has(callee.text)) {
    {
      return `${callee.text}()`;
    }
  }
  if (!(isPropertyAccessExpression(callee))) {
    {
      return undefined;
    }
  }
  const obj = unwrapExpr(callee.expression);
  const method = callee.name.text;
  if (isIdentifier(obj) && (obj.text === "process")) {
    {
      return PROCESS_GLOBAL_METHODS.has(method) ? `process.${method}()` : undefined;
    }
  }
  if (isIdentifier(obj) && (obj.text === "vi")) {
    {
      if (VI_GLOBAL_METHODS.has(method)) {
        {
          return `vi.${method}()`;
        }
      }
      if (method === "spyOn") {
        {
          const firstArg = node.arguments[0];
          if (((firstArg !== undefined) && isIdentifier(unwrapExpr(firstArg))) && (((unwrapExpr(firstArg) as Identifier)).text === "process")) {
            {
              return "vi.spyOn(process, ...)";
            }
          }
        }
      }
    }
  }
  return undefined;
};

const directNodeHazard = (node: Node): string | undefined => {
  if (isCallExpression(node)) {
    {
      return directCallHazard(node);
    }
  }
  if (isBinaryExpression(node) && isAssignmentOperator(node.operatorToken.kind)) {
    {
      if (isProcessEnvTarget(node.left)) {
        {
          return "process.env mutation";
        }
      }
      if (isProcessMember(node.left, "exitCode")) {
        {
          return "process.exitCode mutation";
        }
      }
    }
  }
  if (isDeleteExpression(node) && isProcessEnvTarget(node.expression)) {
    {
      return "delete process.env";
    }
  }
  return undefined;
};

const firstDirectHazardInSubtree = (root: Node): string | undefined => {
  let found: string | undefined;
  const visit = (node: Node) => {
  if (found !== undefined) {
    {
      return;
    }
  }
  found = directNodeHazard(node);
  if (found === undefined) {
    {
      forEachChild(node, visit);
    }
  }
};
  visit(root);
  return found;
};

const recordStatementHelperHazards = (stmt: Statement, helpers: Map<string, string>): void => {
  if (isFunctionDeclaration(stmt) && (stmt.name !== undefined)) {
    {
      const hazard = firstDirectHazardInSubtree(stmt);
      if (hazard !== undefined) {
        {
          helpers.set(stmt.name.text, hazard);
        }
      }
      return;
    }
  }
  if (!(isVariableStatement(stmt))) {
    {
      return;
    }
  }
  for (const decl of stmt.declarationList.declarations) {
    {
      if (!(isIdentifier(decl.name)) || (decl.initializer === undefined)) {
        {
          continue;
        }
      }
      const hazard = firstDirectHazardInSubtree(decl.initializer);
      if (hazard !== undefined) {
        {
          helpers.set(decl.name.text, hazard);
        }
      }
    }
  }
};

const collectHelperHazards = (sf: SourceFile): ReadonlyMap<string, string> => {
  const helpers = new Map<string, string>();
  for (const stmt of sf.statements) {
    {
      recordStatementHelperHazards(stmt, helpers);
    }
  }
  return helpers;
};

const nextConcurrencyForCall = (node: CallExpression, current: boolean): boolean => {
  const __d0 = analyzeCalleeChain(node.expression);
  const modifiers = __d0.modifiers;
  let next = current;
  if (modifiers.includes("concurrent")) {
    {
      next = true;
    }
  }
  if (modifiers.includes("sequential")) {
    {
      next = false;
    }
  }
  for (const arg of node.arguments) {
    {
      const unwrapped = unwrapExpr(arg);
      if (isObjectLiteralExpression(unwrapped)) {
        {
          const explicit = booleanPropertyValue(unwrapped, "concurrent");
          if (explicit !== undefined) {
            {
              next = explicit;
            }
          }
        }
      }
    }
  }
  return next;
};

const hazardForNode = (node: Node, helperHazards: ReadonlyMap<string, string>): string | undefined => {
  const direct = directNodeHazard(node);
  if (direct !== undefined) {
    {
      return direct;
    }
  }
  if (isIdentifier(node)) {
    {
      const helperHazard = helperHazards.get(node.text);
      return helperHazard === undefined ? undefined : `${node.text} (${helperHazard})`;
    }
  }
  return undefined;
};

const childScopeForVitestCall = (node: CallExpression, concurrent: boolean): boolean | undefined => {
  const __d1 = analyzeCalleeChain(node.expression);
  const root = __d1.root;
  if (root === undefined) {
    {
      return undefined;
    }
  }
  if (VITEST_SUITE_OR_TEST_ROOTS.has(root)) {
    {
      return nextConcurrencyForCall(node, concurrent);
    }
  }
  return VITEST_HOOK_ROOTS.has(root) ? concurrent : undefined;
};

export const findUnisolatedProcessGlobalTests = (sourceText: string, options: {
    readonly defaultConcurrent: boolean;
    readonly fileName?: string;
  }): readonly UnisolatedProcessGlobalFinding[] => {
  const fileName = options.fileName ?? "sample.test.ts";
  const sf = createSourceFile(fileName, sourceText, ScriptTarget.Latest, true, (fileName.endsWith(".tsx") ? ScriptKind.TSX : ScriptKind.TS));
  const helperHazards = collectHelperHazards(sf);
  const seen = new Set<string>();
  const findings = [] as UnisolatedProcessGlobalFinding[];
  const record = (node: Node, hazard: string) => {
  const line = lineNumberOf(sf, node);
  const key = `${line}:${hazard}`;
  if (!(seen.has(key))) {
    {
      seen.add(key);
      findings.push({ hazard, line });
    }
  }
};
  const visit = (node: Node, inTestBody: boolean, concurrent: boolean) => {
  if (isCallExpression(node)) {
    {
      const childConcurrent = childScopeForVitestCall(node, concurrent);
      if (childConcurrent !== undefined) {
        {
          for (const arg of node.arguments) {
            {
              visit(arg, true, childConcurrent);
            }
          }
          return;
        }
      }
    }
  }
  if (inTestBody && concurrent) {
    {
      const hazard = hazardForNode(node, helperHazards);
      if (hazard !== undefined) {
        {
          record(node, hazard);
        }
      }
    }
  }
  forEachChild(node, ((child) => visit(child, inTestBody, concurrent)));
};
  visit(sf, false, options.defaultConcurrent);
  return findings.sort(((a, b) => (a.line - b.line) || a.hazard.localeCompare(b.hazard)));
};

export const unisolatedProcessGlobalTestExtension: PolicyExtensionSpec = { "collectAtoms": ((repoRoot: string, workspacePkgs: readonly WorkspacePackageLike[]) => {
  const atoms = [] as unknown[];
  for (const pkg of workspacePkgs) {
    {
      const pkgRoot = join(repoRoot, pkg.dir);
      const vitestConfigPath = join(pkgRoot, "vitest.config.ts");
      const defaultConcurrent = existsSync(vitestConfigPath) && vitestConfigEnablesConcurrency(readFileSync(vitestConfigPath, "utf8"));
      const testFiles = [] as string[];
      walkTestFiles(join(pkgRoot, "src"), testFiles);
      for (const file of testFiles) {
        {
          const rel = ((relative(repoRoot, file)).split("\\")).join("/");
          const findings = findUnisolatedProcessGlobalTests(readFileSync(file, "utf8"), { defaultConcurrent, "fileName": rel });
          for (const hit of findings) {
            {
              atoms.push(["unisolated_process_global_test", ["quote", rel], ["quote", `line ${hit.line}: ${hit.hazard}`]]);
            }
          }
        }
      }
    }
  }
  return atoms;
}), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "unisolated-process-global-test" ? `isolate tests using process-global state with { concurrent: false } on the enclosing describe/it in ${violation.subject} (${violation.detail})` : undefined), "name": "unisolated-process-global-test" };
