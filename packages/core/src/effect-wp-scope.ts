/**
 * Scope validation, integrality checks, and VC construction helpers for
 * `@lionlang/core`'s Effect WP and refinement verifier.
 */
import {
  type NormExpr,
  type SymIneq,
  solveLinear,
  subNorm,
  toSymIneqs,
  type VcItem,
  varExpr,
  type WpDomain,
  type WpExpr,
  type WpIneq,
  type WpStmt,
  ZERO_NORM,
} from "./effect-wp-ir.ts";

/** Returns true iff every coefficient and constant in `e` is an exact integer (`den === 1n`). */
export const isIntegralNorm = (e: NormExpr): boolean => {
  if (e.c.den !== 1n) {
    return false;
  }
  for (const coeff of e.terms.values()) {
    if (coeff.den !== 1n) {
      return false;
    }
  }
  return true;
};

const collectExprVars = (e: WpExpr, out: Set<string>): void => {
  if (e.terms === undefined) {
    return;
  }
  for (const k of Object.keys(e.terms)) {
    out.add(k);
  }
};

const collectIneqVars = (iq: WpIneq, out: Set<string>): void => {
  collectExprVars(iq.lhs, out);
  collectExprVars(iq.rhs, out);
};

const collectStmtMeta = (
  stmt: WpStmt,
  stateVars: Set<string>,
  allNames: Set<string>,
  badTags: string[]
): void => {
  if (stmt === null || typeof stmt !== "object") {
    badTags.push(String(stmt));
    return;
  }
  switch (stmt.tag) {
    case "ret":
      collectExprVars(stmt.expr, allNames);
      return;
    case "let":
      allNames.add(stmt.name);
      collectExprVars(stmt.expr, allNames);
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      return;
    case "get":
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      allNames.add(stmt.bind);
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      return;
    case "put":
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      collectExprVars(stmt.expr, allNames);
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      return;
    case "assuming":
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      allNames.add(stmt.bind);
      collectExprVars(stmt.expr, allNames);
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      collectStmtMeta(stmt.cont, stateVars, allNames, badTags);
      return;
    case "seq":
      allNames.add(stmt.bind);
      collectStmtMeta(stmt.first, stateVars, allNames, badTags);
      collectStmtMeta(stmt.cont, stateVars, allNames, badTags);
      return;
    case "if":
      collectIneqVars(stmt.cond, allNames);
      collectStmtMeta(stmt.thenBranch, stateVars, allNames, badTags);
      collectStmtMeta(stmt.elseBranch, stateVars, allNames, badTags);
      return;
    case "raise":
    case "steer":
      return;
    case "catch":
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      collectStmtMeta(stmt.handler, stateVars, allNames, badTags);
      return;
    case "recCall":
      allNames.add(stmt.bind);
      collectExprVars(stmt.arg, allNames);
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      return;
    case "specHole":
      allNames.add(stmt.bind);
      for (const sv of stmt.modifies ?? []) {
        stateVars.add(sv);
        allNames.add(sv);
      }
      for (const p of stmt.pre) {
        collectIneqVars(p, allNames);
      }
      for (const p of stmt.post) {
        collectIneqVars(p, allNames);
      }
      collectStmtMeta(stmt.body, stateVars, allNames, badTags);
      return;
    default: {
      const _exhaustive: never = stmt;
      badTags.push(String((_exhaustive as { readonly tag?: unknown }).tag));
      return;
    }
  }
};

/**
 * Validates that every state variable touched by `stmts` is declared in `stateVars`,
 * checks for reserved/shadowing names, and returns a collision-free internal symbol prefix.
 */
export const validateWpScope = (params: {
  readonly inputVar?: string;
  readonly post?: readonly WpIneq[];
  readonly pre: readonly WpIneq[];
  readonly ranking?: WpExpr;
  readonly stateVars: readonly string[];
  readonly stmts: readonly WpStmt[];
}): { readonly error?: string; readonly freshPrefix: string } => {
  const declared = new Set<string>();
  const allNames = new Set<string>();
  for (const sv of params.stateVars) {
    if (sv === "result" || sv.endsWith("@0")) {
      return {
        error: `Reserved state variable name "${sv}" is not allowed`,
        freshPrefix: "__wp",
      };
    }
    declared.add(sv);
    allNames.add(sv);
    allNames.add(`${sv}@0`);
  }
  if (params.inputVar !== undefined) {
    if (
      params.inputVar === "result" ||
      params.inputVar.endsWith("@0") ||
      declared.has(params.inputVar)
    ) {
      return {
        error: `Invalid inputVar "${params.inputVar}" (must not collide with reserved names or stateVars)`,
        freshPrefix: "__wp",
      };
    }
    allNames.add(params.inputVar);
  }
  for (const p of params.pre) {
    collectIneqVars(p, allNames);
  }
  for (const p of params.post ?? []) {
    collectIneqVars(p, allNames);
  }
  if (params.ranking !== undefined) {
    collectExprVars(params.ranking, allNames);
  }
  const mentionedState = new Set<string>();
  const badTags: string[] = [];
  for (const s of params.stmts) {
    collectStmtMeta(s, mentionedState, allNames, badTags);
  }
  if (badTags.length > 0) {
    return {
      error: `Unknown WpStmt tag "${badTags[0]}"`,
      freshPrefix: "__wp",
    };
  }
  for (const sv of mentionedState) {
    if (!declared.has(sv)) {
      return {
        error: `Undeclared state variable "${sv}" must be listed in spec.stateVars`,
        freshPrefix: "__wp",
      };
    }
  }
  let prefix = "__wp";
  let nonce = 0;
  while (
    [...allNames].some((n) => n === prefix || n.startsWith(`${prefix}_`))
  ) {
    prefix = `__wp${nonce}`;
    nonce += 1;
  }
  return { freshPrefix: prefix };
};

export const makeEnv = (
  state: ReadonlyMap<string, NormExpr>,
  locals: ReadonlyMap<string, NormExpr>,
  initState: ReadonlyMap<string, NormExpr>,
  result?: NormExpr
): Map<string, NormExpr> => {
  const env = new Map<string, NormExpr>();
  for (const [k, v] of initState) {
    env.set(`${k}@0`, v);
  }
  for (const [k, v] of state) {
    env.set(k, v);
  }
  for (const [k, v] of locals) {
    env.set(k, v);
  }
  if (result !== undefined) {
    env.set("result", result);
  }
  return env;
};

export const pushIneqVcs = (
  vcs: VcItem[],
  prefix: string,
  ineqs: readonly WpIneq[],
  env: ReadonlyMap<string, NormExpr>,
  assumptions: readonly SymIneq[]
): void => {
  for (let i = 0; i < ineqs.length; i += 1) {
    for (const g of toSymIneqs(ineqs[i] as WpIneq, env)) {
      vcs.push({ label: `${prefix}[${i}]`, assumptions, goal: g });
    }
  }
};

export const pushEqVcs = (
  vcs: VcItem[],
  label: string,
  a: NormExpr,
  b: NormExpr,
  assumptions: readonly SymIneq[]
): void => {
  const d = subNorm(a, b);
  vcs.push(
    { label: `${label}-le`, assumptions, goal: { expr: d, strict: false } },
    {
      label: `${label}-ge`,
      assumptions,
      goal: { expr: subNorm(ZERO_NORM, d), strict: false },
    }
  );
};

export const preparePre = (
  stateVars: readonly string[],
  pre: readonly WpIneq[],
  domain: WpDomain,
  inputVar?: string
) => {
  const initState = new Map(stateVars.map((v) => [v, varExpr(`${v}@0`)]));
  const locals = new Map<string, NormExpr>(
    inputVar === undefined ? [] : [[inputVar, varExpr(inputVar)]]
  );
  const preAssumptions = pre.flatMap((p) =>
    toSymIneqs(p, makeEnv(initState, locals, initState))
  );
  const nonVac = solveLinear(preAssumptions, domain);
  return { initState, locals, preAssumptions, nonVac };
};
