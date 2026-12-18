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

const UNSAFE_KEYS = new Set(["_unit", "__proto__", "constructor", "prototype"]);
const isUnsafeKey = (name: string): boolean => UNSAFE_KEYS.has(name);
const isReservedBinder = (name: string): boolean =>
  name === "result" || name.endsWith("@0") || isUnsafeKey(name);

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

const collectSpecExprVars = (
  e: WpExpr,
  allNames: Set<string>,
  errors: string[]
): void => {
  if (e.terms === undefined) {
    return;
  }
  for (const k of Object.keys(e.terms)) {
    if (isUnsafeKey(k)) {
      errors.push(`Reserved/unsafe variable name "${k}" is not allowed`);
    }
    allNames.add(k);
  }
};

const collectSpecIneqVars = (
  iq: WpIneq,
  allNames: Set<string>,
  errors: string[]
): void => {
  collectSpecExprVars(iq.lhs, allNames, errors);
  collectSpecExprVars(iq.rhs, allNames, errors);
};

const checkProgExpr = (
  e: WpExpr,
  inScope: ReadonlySet<string>,
  allNames: Set<string>,
  errors: string[]
): void => {
  if (e.terms === undefined) {
    return;
  }
  for (const k of Object.keys(e.terms)) {
    allNames.add(k);
    if (isReservedBinder(k) || !inScope.has(k)) {
      errors.push(
        `Undeclared or reserved variable "${k}" is not allowed in executable WP expressions`
      );
    }
  }
};

const checkBinder = (name: string, site: string, errors: string[]): void => {
  if (isReservedBinder(name)) {
    errors.push(`Reserved binder name "${name}" is not allowed in ${site}`);
  }
};

const withLocal = (
  inScope: ReadonlySet<string>,
  name: string
): ReadonlySet<string> => {
  const next = new Set(inScope);
  next.add(name);
  return next;
};

const collectStmtMeta = (
  stmt: WpStmt,
  inScope: ReadonlySet<string>,
  stateVars: Set<string>,
  allNames: Set<string>,
  errors: string[]
): void => {
  if (stmt === null || typeof stmt !== "object") {
    errors.push(`Invalid WpStmt "${String(stmt)}"`);
    return;
  }
  switch (stmt.tag) {
    case "ret":
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      return;
    case "let":
      checkBinder(stmt.name, "let", errors);
      allNames.add(stmt.name);
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      collectStmtMeta(
        stmt.body,
        withLocal(inScope, stmt.name),
        stateVars,
        allNames,
        errors
      );
      return;
    case "get":
      checkBinder(stmt.bind, "get", errors);
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      allNames.add(stmt.bind);
      collectStmtMeta(
        stmt.body,
        withLocal(inScope, stmt.bind),
        stateVars,
        allNames,
        errors
      );
      return;
    case "put":
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      collectStmtMeta(stmt.body, inScope, stateVars, allNames, errors);
      return;
    case "assuming":
      checkBinder(stmt.bind, "assuming", errors);
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      allNames.add(stmt.bind);
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      collectStmtMeta(stmt.body, inScope, stateVars, allNames, errors);
      collectStmtMeta(
        stmt.cont,
        withLocal(inScope, stmt.bind),
        stateVars,
        allNames,
        errors
      );
      return;
    case "seq":
      checkBinder(stmt.bind, "seq", errors);
      allNames.add(stmt.bind);
      collectStmtMeta(stmt.first, inScope, stateVars, allNames, errors);
      collectStmtMeta(
        stmt.cont,
        withLocal(inScope, stmt.bind),
        stateVars,
        allNames,
        errors
      );
      return;
    case "if":
      checkProgExpr(stmt.cond.lhs, inScope, allNames, errors);
      checkProgExpr(stmt.cond.rhs, inScope, allNames, errors);
      collectStmtMeta(stmt.thenBranch, inScope, stateVars, allNames, errors);
      collectStmtMeta(stmt.elseBranch, inScope, stateVars, allNames, errors);
      return;
    case "raise":
    case "steer":
      return;
    case "catch":
      collectStmtMeta(stmt.body, inScope, stateVars, allNames, errors);
      collectStmtMeta(stmt.handler, inScope, stateVars, allNames, errors);
      return;
    case "recCall":
      checkBinder(stmt.bind, "recCall", errors);
      allNames.add(stmt.bind);
      checkProgExpr(stmt.arg, inScope, allNames, errors);
      collectStmtMeta(
        stmt.body,
        withLocal(inScope, stmt.bind),
        stateVars,
        allNames,
        errors
      );
      return;
    case "specHole":
      checkBinder(stmt.bind, "specHole", errors);
      allNames.add(stmt.bind);
      for (const sv of stmt.modifies ?? []) {
        stateVars.add(sv);
        allNames.add(sv);
      }
      for (const p of stmt.pre) {
        collectSpecIneqVars(p, allNames, errors);
      }
      for (const p of stmt.post) {
        collectSpecIneqVars(p, allNames, errors);
      }
      collectStmtMeta(
        stmt.body,
        withLocal(inScope, stmt.bind),
        stateVars,
        allNames,
        errors
      );
      return;
    default: {
      const _exhaustive: never = stmt;
      errors.push(
        `Unknown WpStmt tag "${String((_exhaustive as { readonly tag?: unknown }).tag)}"`
      );
      return;
    }
  }
};

/**
 * Validates that every state variable and executable variable touched by `stmts`
 * is in scope and declared, rejects reserved/prototype names, and returns a
 * collision-free internal symbol prefix.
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
  const errors: string[] = [];
  for (const sv of params.stateVars) {
    if (isReservedBinder(sv)) {
      return {
        error: `Reserved state variable name "${sv}" is not allowed`,
        freshPrefix: "__wp",
      };
    }
    declared.add(sv);
    allNames.add(sv);
    allNames.add(`${sv}@0`);
  }
  const initScope = new Set<string>(declared);
  if (params.inputVar !== undefined) {
    if (isReservedBinder(params.inputVar) || declared.has(params.inputVar)) {
      return {
        error: `Invalid inputVar "${params.inputVar}" (must not collide with reserved names or stateVars)`,
        freshPrefix: "__wp",
      };
    }
    allNames.add(params.inputVar);
    initScope.add(params.inputVar);
  }
  for (const p of params.pre) {
    collectSpecIneqVars(p, allNames, errors);
  }
  for (const p of params.post ?? []) {
    collectSpecIneqVars(p, allNames, errors);
  }
  if (params.ranking !== undefined) {
    collectSpecExprVars(params.ranking, allNames, errors);
  }
  const mentionedState = new Set<string>();
  for (const s of params.stmts) {
    collectStmtMeta(s, initScope, mentionedState, allNames, errors);
  }
  if (errors.length > 0) {
    return { error: errors[0] as string, freshPrefix: "__wp" };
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

/** Runtime-faithful environment for executable program expressions (NO `@0` or `result`). */
export const makeProgEnv = (
  state: ReadonlyMap<string, NormExpr>,
  locals: ReadonlyMap<string, NormExpr>
): Map<string, NormExpr> => {
  const env = new Map<string, NormExpr>();
  for (const [k, v] of state) {
    env.set(k, v);
  }
  for (const [k, v] of locals) {
    env.set(k, v);
  }
  return env;
};

/** Specification environment for `pre`, `post`, `ranking`, and `specHole` formulas. */
export const makeEnv = (
  state: ReadonlyMap<string, NormExpr>,
  locals: ReadonlyMap<string, NormExpr>,
  initState: ReadonlyMap<string, NormExpr>,
  result?: NormExpr
): Map<string, NormExpr> => {
  const env = makeProgEnv(state, locals);
  for (const [k, v] of initState) {
    env.set(`${k}@0`, v);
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
  const initState = new Map<string, NormExpr>();
  for (const sv of stateVars) {
    initState.set(sv, varExpr(`${sv}@0`));
  }
  const locals = new Map<string, NormExpr>();
  if (inputVar !== undefined) {
    locals.set(inputVar, varExpr(inputVar));
  }
  const initEnv = makeEnv(initState, locals, initState);
  const preAssumptions = pre.flatMap((p) => toSymIneqs(p, initEnv));
  return {
    initState,
    locals,
    preAssumptions,
    nonVac: solveLinear(preAssumptions, domain),
  };
};
