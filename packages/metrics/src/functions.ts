// Generated from specs/metrics/functions.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Maps TypeScript AST functions, top-level constants, and git diff hunks to changed symbol names.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createSourceFile, forEachChild, getModifiers, type HasModifiers, isArrowFunction, isFunctionDeclaration, isFunctionExpression, isGetAccessorDeclaration, isIdentifier, isImportDeclaration, isInterfaceDeclaration, isMethodDeclaration, isNumericLiteral, isPrivateIdentifier, isPropertyAssignment, isSetAccessorDeclaration, isStringLiteral, isTypeAliasDeclaration, isVariableDeclaration, isVariableStatement, type Node, type PropertyName, ScriptKind, ScriptTarget, type Statement, SyntaxKind, type VariableStatement } from "typescript";

export interface Named {
  readonly end: number;
  readonly name: string;
  readonly start: number;
}

export interface Hunk {
  readonly after: readonly [start: number, count: number];
  readonly before: readonly [start: number, count: number];
}

type LineIs = | { readonly kind: "nothing" }
  | { readonly kind: "whole" }
  | { readonly kind: "functions"; readonly names: readonly string[] };

const KINDS: Record<string, ScriptKind> = { "js": ScriptKind.JS, "mjs": ScriptKind.JS, "ts": ScriptKind.TS, "tsx": ScriptKind.TSX };

const BUNDLED = /\$\d+$/;

const ACCESSOR = /^(?:get|set|bound) /;

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm;

const NOTHING: LineIs = { "kind": "nothing" };

const WHOLE: LineIs = { "kind": "whole" };

const DOLLAR = /\$/g;

const COMMENT = /^\s*(?:\/\/|\/\*|\*|$)/;

const keyOf = (name: PropertyName): string | undefined => {
  if (isIdentifier(name) || isPrivateIdentifier(name)) {
    {
      return name.text;
    }
  }
  if (isStringLiteral(name) || isNumericLiteral(name)) {
    {
      return name.text;
    }
  }
  return;
};

const nameOf = (node: Node): string | undefined => {
  if ((((isFunctionDeclaration(node) || isMethodDeclaration(node)) || isGetAccessorDeclaration(node)) || isSetAccessorDeclaration(node)) && (node.name !== undefined)) {
    {
      return keyOf(node.name);
    }
  }
  if (!((isArrowFunction(node) || isFunctionExpression(node)))) {
    {
      return;
    }
  }
  if (isFunctionExpression(node) && (node.name !== undefined)) {
    {
      return node.name.text;
    }
  }
  const __d0 = node;
  const parent = __d0.parent;
  if (isVariableDeclaration(parent) && isIdentifier(parent.name)) {
    {
      return parent.name.text;
    }
  }
  if (isPropertyAssignment(parent)) {
    {
      return keyOf(parent.name);
    }
  }
  return;
};

export const scriptKind = (path: string): ScriptKind | undefined =>
  KINDS[path.slice((path.lastIndexOf(".") + 1))];

export const functionsOf = (path: string, text: string): Named[] => {
  const source = createSourceFile(path, text, ScriptTarget.Latest, true, (scriptKind(path) ?? ScriptKind.TS));
  const line = (at: number) => (source.getLineAndCharacterOfPosition(at)).line + 1;
  const found = [] as Named[];
  const visit: (node: Node) => void = (node: Node) => {
  const name = nameOf(node);
  if (name !== undefined) {
    {
      found.push({ "end": line(node.getEnd()), name, "start": line(node.getStart(source)) });
    }
  }
  return forEachChild(node, visit);
};
  visit(source);
  return found;
};

export const holding = (functions: readonly Named[], line: number): string | undefined => {
  let best: Named | undefined;
  for (const named of functions) {
    {
      if (((named.start <= line) && (line <= named.end)) && ((best === undefined) || ((named.end - named.start) < (best.end - best.start)))) {
        {
          best = named;
        }
      }
    }
  }
  return best?.name;
};

export const plainName = (name: string): string => {
  const bare = (name.replace(ACCESSOR, "")).replace(BUNDLED, "");
  return bare.slice((bare.lastIndexOf(".") + 1));
};

export const hunksOf = (diff: string): Hunk[] =>
  ([...(diff.matchAll(HUNK))]).map(((found) => ({ "after": [Number(found[3]), (found[4] === undefined ? 1 : Number(found[4]))], "before": [Number(found[1]), (found[2] === undefined ? 1 : Number(found[2]))] })));

const linesOf = (__p0: readonly [number, number]): number[] => {
  const start = __p0[0];
  const count = __p0[1];
  return Array.from({ "length": count }, ((_, at) => start + at));
};

const wordIn = (name: string): RegExp =>
  new RegExp(`\\b${name.replace(DOLLAR, "\\$")}\\b`);

const parsed = (path: string, text: string): (line: number) => { readonly kind: "nothing" } | { readonly kind: "whole" } | { readonly kind: "functions"; readonly names: readonly string[] } => {
  const source = createSourceFile(path, text, ScriptTarget.Latest, true, (scriptKind(path) ?? ScriptKind.TS));
  const line = (at: number) => (source.getLineAndCharacterOfPosition(at)).line + 1;
  const functions = functionsOf(path, text);
  const lines = text.split("\n");
  const statementAt = (at: number) => source.statements.find(((statement) => (line(statement.getStart(source)) <= at) && (at <= line(statement.getEnd()))));
  const isExported = (statement: Statement) => (getModifiers((statement as HasModifiers)))?.some(((m) => m.kind === SyntaxKind.ExportKeyword)) === true;
  const declaredBy = (statement: VariableStatement) => statement.declarationList.declarations.flatMap(((d) => isIdentifier(d.name) ? [d.name.text] : []));
  const onlyFunctions = (statement: VariableStatement) => statement.declarationList.declarations.every(((d) => (d.initializer !== undefined) && (isArrowFunction(d.initializer) || isFunctionExpression(d.initializer))));
  const constants = (source.statements.filter(isVariableStatement)).filter(((statement) => !(onlyFunctions(statement))));
  const mentions = (node: Node, names: ReadonlySet<string>) => (lines.slice((line(node.getStart(source)) - 1), line(node.getEnd()))).some(((row) => ([...(names)]).some(((name) => (wordIn(name)).test(row)))));
  const throughConstants = (first: VariableStatement) => {
  const names = new Set(declaredBy(first));
  const seen = new Set<Statement>([first]);
  let grew = true;
  while (grew) {
    {
      grew = false;
      for (const statement of constants) {
        {
          if (!(seen.has(statement)) && mentions(statement, names)) {
            {
              if (isExported(statement)) {
                {
                  return WHOLE;
                }
              }
              seen.add(statement);
              for (const name of declaredBy(statement)) {
                {
                  names.add(name);
                }
              }
              grew = true;
            }
          }
        }
      }
    }
  }
  return { "kind": ("functions" as const), "names": (functions.filter(((named) => (lines.slice((named.start - 1), named.end)).some(((row) => ([...(names)]).some(((name) => (wordIn(name)).test(row)))))))).map(((named) => named.name)) };
};
  return (at: number) => {
  const name = holding(functions, at);
  if (name !== undefined) {
    {
      return { "kind": ("functions" as const), "names": [name] };
    }
  }
  if (COMMENT.test((lines[(at - 1)] ?? ""))) {
    {
      return NOTHING;
    }
  }
  const statement = statementAt(at);
  if ((((statement === undefined) || isImportDeclaration(statement)) || isInterfaceDeclaration(statement)) || isTypeAliasDeclaration(statement)) {
    {
      return NOTHING;
    }
  }
  if (!(isVariableStatement(statement)) || isExported(statement)) {
    {
      return WHOLE;
    }
  }
  return throughConstants(statement);
};
};

export const touchedBy = (path: string, before: string | undefined, after: string | undefined, hunks: readonly Hunk[]): readonly string[] | "whole" => {
  if (((scriptKind(path) === undefined) || (before === undefined)) || (after === undefined)) {
    {
      return "whole";
    }
  }
  const sides = [{ "at": parsed(path, before), "lines": hunks.flatMap(((h) => linesOf(h.before))) }, { "at": parsed(path, after), "lines": hunks.flatMap(((h) => linesOf(h.after))) }];
  const names = new Set<string>();
  for (const __item1 of sides) {
    {
      const at = __item1.at;
      const lines = __item1.lines;
      for (const line of lines) {
        {
          const is = at(line);
          if (is.kind === "whole") {
            {
              return "whole";
            }
          }
          if (is.kind === "functions") {
            {
              for (const name of is.names) {
                {
                  names.add(name);
                }
              }
            }
          }
        }
      }
    }
  }
  return ([...(names)]).sort();
};
