// Generated from specs/metrics/spec-grammar-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Standalone spec AST binding extraction, const-reassignment static analyzer, and bare undefined/null string detector extracted from spec-grammar-rules to keep both modules concise and acyclic.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { SPEC_DIALECT_TABLE } from "./extract-ts-core.ts";

const IDENT_TOKEN_REGEX = /[A-Za-z_$][A-Za-z0-9_$]*/g;

const LEADING_DOTS_REGEX = /^\.\.\./;

const TRAILING_OPT_REGEX = /\?$/;

export const SKIP_SPEC_HEADS: ReadonlySet<string> = SPEC_DIALECT_TABLE.skipSpecHeads;

export const extractBoundNames = (raw: unknown): readonly string[] => {
  if ((typeof raw) === "string") {
    {
      const cleaned = (raw.replace(LEADING_DOTS_REGEX, "")).replace(TRAILING_OPT_REGEX, "");
      return cleaned.match(IDENT_TOKEN_REGEX) ?? [];
    }
  }
  if (Array.isArray(raw) && (raw.length > 0)) {
    {
      if ((raw[0] === "destr") && Array.isArray(raw[2])) {
        return raw[2].flatMap(extractBoundNames);
      }
      if ((typeof raw[0]) === "string") {
        return extractBoundNames(raw[0]);
      }
    }
  }
  return [];
};

export const bindingsFromDecl = (item: unknown): readonly string[] => {
  if (!(Array.isArray(item)) || (item.length < 2)) {
    return [];
  }
  if ((item[0] === "define") || (item[0] === "let") || (item[0] === "let-decl")) {
    return extractBoundNames(item[1]);
  }
  if (((item[0] === "define-destr") || (item[0] === "let-destr")) && Array.isArray(item[2])) {
    return item[2].flatMap(extractBoundNames);
  }
  return [];
};

const walkConstReassignments = (expr: unknown, constSet: ReadonlySet<string>, where: string, errors: string[]): void => {
  if (!(Array.isArray(expr))) {
    {
      if ((expr !== null) && ((typeof expr) === "object")) {
        for (const v of Object.values(expr)) {
          walkConstReassignments(v, constSet, where, errors);
        }
      }
      return;
    }
  }
  if (expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (((typeof head) === "string") && SKIP_SPEC_HEADS.has(head)) {
    return;
  }
  if ((head === "begin") || (head === "block") || (head === "effect/gen")) {
    {
      walkConstStatements(expr, 1, constSet, where, errors);
      return;
    }
  }
  if (head === "effect/gen-self") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      walkConstStatements(expr, 2, constSet, where, errors);
      return;
    }
  }
  if ((head === "define") || (head === "define-destr")) {
    {
      const scoped = new Set<string>(constSet);
      for (const bn of bindingsFromDecl(expr)) {
        scoped.add(bn);
      }
      const valIdx = head === "define" ? 2 : 3;
      if (expr.length > valIdx) {
        walkConstReassignments(expr[valIdx], scoped, where, errors);
      }
      return;
    }
  }
  if ((head === "set!") && ((typeof expr[1]) === "string")) {
    {
      const target = expr[1] as string;
      if (constSet.has(target)) {
        errors.push(`${where}: cannot reassign immutable const "${target}" via ["set!", "${target}", ...] (declare with ["let", "${target}", ...] instead of ["define", "${target}", ...])`);
      }
      if (expr.length > 2) {
        walkConstReassignments(expr[2], constSet, where, errors);
      }
      return;
    }
  }
  if ((head === "lambda") || (head === "ts/async-lambda") || (head === "ts/fn") || (head === "ts/gen")) {
    {
      const rawParams = Array.isArray(expr[1]) ? (expr[1] as readonly unknown[]) : [];
      walkCallableConstReassignments(rawParams, expr[2], constSet, where, errors);
      return;
    }
  }
  if (head === "for") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      const scoped = new Set<string>(constSet);
      applyDeclToConstScope(expr[1], scoped);
      walkConstReassignments(expr[2], scoped, where, errors);
      walkConstReassignments(expr[3], scoped, where, errors);
      walkConstStatements(expr, 4, scoped, where, errors);
      return;
    }
  }
  if (head === "while") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      walkConstStatements(expr, 2, constSet, where, errors);
      return;
    }
  }
  if (((head === "for-of") || (head === "for-await")) || (head === "for-range")) {
    {
      const startIdx = (head === "for-of") || (head === "for-await") ? 3 : 4;
      walkConstReassignments(expr[2], constSet, where, errors);
      if (head === "for-range") {
        walkConstReassignments(expr[3], constSet, where, errors);
      }
      const scoped = new Set<string>(constSet);
      for (const bn of extractBoundNames(expr[1])) {
        scoped.delete(bn);
      }
      walkConstStatements(expr, startIdx, scoped, where, errors);
      return;
    }
  }
  if (head === "cond") {
    {
      for (let i = 1; i < expr.length; i += 1) {
        {
          const branch = expr[i];
          if (Array.isArray(branch) && (branch.length >= 2)) {
            {
              if (branch[0] !== "else") {
                walkConstReassignments(branch[0], constSet, where, errors);
              }
              for (let j = 1; j < branch.length; j += 1) {
                walkConstReassignments(branch[j], constSet, where, errors);
              }
            }
          }
        }
      }
      return;
    }
  }
  if (head === "try") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      const scoped = new Set<string>(constSet);
      for (const bn of extractBoundNames(expr[2])) {
        scoped.delete(bn);
      }
      walkConstReassignments(expr[3], scoped, where, errors);
      if (expr.length >= 5) {
        walkConstReassignments(expr[4], constSet, where, errors);
      }
      return;
    }
  }
  if (head === "try-finally") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      if (expr.length >= 3) {
        walkConstReassignments(expr[2], constSet, where, errors);
      }
      return;
    }
  }
  if (head === "switch") {
    {
      walkConstReassignments(expr[1], constSet, where, errors);
      for (let i = 2; i < expr.length; i += 1) {
        {
          const clause = expr[i];
          if (Array.isArray(clause) && (clause[0] === "case")) {
            {
              walkConstReassignments(clause[1], constSet, where, errors);
              walkConstStatements(clause, 2, constSet, where, errors);
            }
          } else if (Array.isArray(clause) && (clause[0] === "default")) {
            walkConstStatements(clause, 1, constSet, where, errors);
          } else {
            walkConstReassignments(clause, constSet, where, errors);
          }
        }
      }
      return;
    }
  }
  const fallbackStart = (typeof head) === "string" ? 1 : 0;
  for (let i = fallbackStart; i < expr.length; i += 1) {
    walkConstReassignments(expr[i], constSet, where, errors);
  }
};

export const applyDeclToConstScope = (st: unknown, scoped: Set<string>): void => {
  if (!(Array.isArray(st))) {
    return;
  }
  const sh = st[0];
  if ((sh === "define") || (sh === "define-destr")) {
    for (const bn of bindingsFromDecl(st)) {
      scoped.add(bn);
    }
  } else if ((sh === "let") || (sh === "let-decl") || (sh === "let-destr")) {
    for (const bn of bindingsFromDecl(st)) {
      scoped.delete(bn);
    }
  }
};

const walkConstStatements = (items: readonly unknown[], start: number, constSet: ReadonlySet<string>, where: string, errors: string[]): void => {
  const scoped = new Set<string>(constSet);
  for (let i = start; i < items.length; i += 1) {
    {
      const st = items[i];
      walkConstReassignments(st, scoped, where, errors);
      applyDeclToConstScope(st, scoped);
    }
  }
};

const walkCallableConstReassignments = (params: readonly unknown[], body: unknown, constSet: ReadonlySet<string>, where: string, errors: string[]): void => {
  const scoped = new Set<string>(constSet);
  for (const p of params) {
    if (Array.isArray(p) && (p.length >= 3) && (p[0] !== "destr")) {
      walkConstReassignments(p[2], scoped, where, errors);
    }
    for (const bn of extractBoundNames(p)) {
      scoped.delete(bn);
    }
  }
  walkConstReassignments(body, scoped, where, errors);
};

/** Statically analyzes a Lion spec AST expression/block (and optional callable parameter default expressions) and reports any ["set!", name, ...] mutation targeting an immutable ["define", name, ...] or module const binding before TypeScript emission. */
export const findConstReassignments = (expr: unknown, where: string, initialConstNames: ReadonlySet<string> = new Set<string>(), params: readonly unknown[] = []): readonly string[] => {
  const errors = [] as string[];
  if (params.length > 0) {
    walkCallableConstReassignments(params, expr, initialConstNames, where, errors);
  } else {
    walkConstReassignments(expr, initialConstNames, where, errors);
  }
  return errors;
};

/** Reports any unquoted bare "undefined" or "null" string appearing in expression position outside ["quote", ...], catching accidental string emission where ["undefined"] or ["null"] was intended. */
export const findBareUndefinedOrNullStrings = (expr: unknown, where: string): readonly string[] => {
  const errors = [] as string[];
  const visit = (node: unknown) => {
  if ((node === "undefined") || (node === "null")) {
    {
      errors.push(`${where}: bare string "${node as string}" compiles as a string literal (use ["${node as string}"] or ["quote", "${node as string}"])`);
      return;
    }
  }
  if (!(Array.isArray(node))) {
    {
      if ((node !== null) && ((typeof node) === "object")) {
        for (const v of Object.values(node)) {
          visit(v);
        }
      }
      return;
    }
  }
  if (node.length === 0) {
    return;
  }
  const h = node[0];
  if ((((typeof h) === "string") && SKIP_SPEC_HEADS.has(h)) || (h === "let-decl") || (h === "map/new") || (h === "set/new") || (h === "weakmap/new")) {
    return;
  }
  if ((h === ".") || (h === "?.") || (h === ".call") || (h === "ts/opt-mcall") || (h === "ts/call-t")) {
    {
      visit(node[1]);
      for (let i = 3; i < node.length; i += 1) {
        visit(node[i]);
      }
      return;
    }
  }
  if (h === "set-prop!") {
    {
      visit(node[1]);
      visit(node[3]);
      return;
    }
  }
  if ((h === "as") || (h === "ts/satisfies") || (h === "ts/inst") || (h === "map/from") || (h === "set/from") || (h === "instanceof")) {
    {
      visit(node[1]);
      return;
    }
  }
  if (h === "new") {
    {
      for (let i = 2; i < node.length; i += 1) {
        visit(node[i]);
      }
      return;
    }
  }
  if ((h === "define") || (h === "let") || (h === "set!")) {
    {
      visit(node[2]);
      return;
    }
  }
  if ((h === "define-destr") || (h === "let-destr")) {
    {
      visit(node[3]);
      return;
    }
  }
  if ((h === "lambda") || (h === "ts/async-lambda") || (h === "ts/fn") || (h === "ts/gen")) {
    {
      const rawParams = Array.isArray(node[1]) ? (node[1] as readonly unknown[]) : [];
      for (const p of rawParams) {
        if (Array.isArray(p) && (p.length >= 3) && (p[0] !== "destr")) {
          visit(p[2]);
        }
      }
      visit(node[2]);
      return;
    }
  }
  if (h === "cond") {
    {
      for (let i = 1; i < node.length; i += 1) {
        {
          const clause = node[i];
          if (Array.isArray(clause)) {
            {
              if ((clause.length > 0) && (clause[0] !== "else")) {
                visit(clause[0]);
              }
              for (let j = 1; j < clause.length; j += 1) {
                visit(clause[j]);
              }
            }
          } else {
            visit(clause);
          }
        }
      }
      return;
    }
  }
  for (let i = 1; i < node.length; i += 1) {
    visit(node[i]);
  }
};
  visit(expr);
  return errors;
};
