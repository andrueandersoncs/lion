/**
 * Scope validation, integrality checks, and VC construction helpers for
 * `@lionlang/core`'s Effect WP and refinement verifier.
 */
import {
  type HoleObligation,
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
import { RAT_ZERO, type Rational } from "./rational.ts";
import { type Val, vArr, vObj, vRat, vStr } from "./value.ts";

const UNSAFE_KEYS = new Set(["_unit", "__proto__", "constructor", "prototype"]);
const VALID_CMP_OPS = new Set<string>(["<=", "<", ">=", ">", "="]);
const VALID_STEER_KINDS = new Set<string>(["wait", "outOfFuel", "blocked"]);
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

const checkSpecExpr = (
  e: WpExpr,
  allowed: ReadonlySet<string>,
  allNames: Set<string>,
  errors: string[],
  site: string
): void => {
  if (e === null || typeof e !== "object") {
    errors.push(`Invalid WpExpr in ${site}`);
    return;
  }
  if (e.terms === undefined) {
    return;
  }
  for (const k of Object.keys(e.terms)) {
    allNames.add(k);
    if (isUnsafeKey(k) || !allowed.has(k)) {
      errors.push(
        `Undeclared or disallowed variable "${k}" is not allowed in ${site}`
      );
    }
  }
};

const checkSpecIneq = (
  iq: WpIneq,
  allowed: ReadonlySet<string>,
  allNames: Set<string>,
  errors: string[],
  site: string
): void => {
  if (iq === null || typeof iq !== "object" || !VALID_CMP_OPS.has(iq.op)) {
    errors.push(
      `Invalid comparison operator "${String((iq as { readonly op?: unknown } | null)?.op)}" in ${site}`
    );
    return;
  }
  checkSpecExpr(iq.lhs, allowed, allNames, errors, site);
  checkSpecExpr(iq.rhs, allowed, allNames, errors, site);
};

const checkProgExpr = (
  e: WpExpr,
  inScope: ReadonlySet<string>,
  allNames: Set<string>,
  errors: string[]
): void => {
  if (e === null || typeof e !== "object") {
    errors.push("Invalid WpExpr in executable WP expression");
    return;
  }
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
  if (typeof name !== "string" || name.length === 0 || isReservedBinder(name)) {
    errors.push(
      `Reserved binder name "${String(name)}" is not allowed in ${site}`
    );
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

interface ScopeCheckEnv {
  readonly allNames: Set<string>;
  readonly declared: ReadonlySet<string>;
  readonly errors: string[];
  readonly holePostScope: ReadonlySet<string>;
  readonly holePreScope: ReadonlySet<string>;
  readonly stateVars: Set<string>;
}

const bindLocal = (
  inScope: ReadonlySet<string>,
  shadowed: ReadonlySet<string>,
  declared: ReadonlySet<string>,
  name: string
): {
  readonly nextScope: ReadonlySet<string>;
  readonly nextShadowed: ReadonlySet<string>;
} => ({
  nextScope: withLocal(inScope, name),
  nextShadowed: declared.has(name) ? withLocal(shadowed, name) : shadowed,
});

const collectStmtMeta = (
  stmt: WpStmt,
  inScope: ReadonlySet<string>,
  shadowed: ReadonlySet<string>,
  env: ScopeCheckEnv
): void => {
  const { allNames, declared, errors, stateVars } = env;
  if (stmt === null || typeof stmt !== "object") {
    errors.push(`Invalid WpStmt "${String(stmt)}"`);
    return;
  }
  switch (stmt.tag) {
    case "ret":
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      return;
    case "let": {
      checkBinder(stmt.name, "let", errors);
      allNames.add(stmt.name);
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      const { nextScope, nextShadowed } = bindLocal(
        inScope,
        shadowed,
        declared,
        stmt.name
      );
      collectStmtMeta(stmt.body, nextScope, nextShadowed, env);
      return;
    }
    case "get": {
      checkBinder(stmt.bind, "get", errors);
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      allNames.add(stmt.bind);
      const { nextScope, nextShadowed } = bindLocal(
        inScope,
        shadowed,
        declared,
        stmt.bind
      );
      collectStmtMeta(stmt.body, nextScope, nextShadowed, env);
      return;
    }
    case "put":
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      collectStmtMeta(stmt.body, inScope, shadowed, env);
      return;
    case "assuming": {
      checkBinder(stmt.bind, "assuming", errors);
      stateVars.add(stmt.stateVar);
      allNames.add(stmt.stateVar);
      allNames.add(stmt.bind);
      checkProgExpr(stmt.expr, inScope, allNames, errors);
      collectStmtMeta(stmt.body, inScope, shadowed, env);
      const { nextScope, nextShadowed } = bindLocal(
        inScope,
        shadowed,
        declared,
        stmt.bind
      );
      collectStmtMeta(stmt.cont, nextScope, nextShadowed, env);
      return;
    }
    case "seq": {
      checkBinder(stmt.bind, "seq", errors);
      allNames.add(stmt.bind);
      collectStmtMeta(stmt.first, inScope, shadowed, env);
      const { nextScope, nextShadowed } = bindLocal(
        inScope,
        shadowed,
        declared,
        stmt.bind
      );
      collectStmtMeta(stmt.cont, nextScope, nextShadowed, env);
      return;
    }
    case "if":
      if (
        stmt.cond === null ||
        typeof stmt.cond !== "object" ||
        !VALID_CMP_OPS.has(stmt.cond.op)
      ) {
        errors.push(
          `Invalid comparison operator "${String((stmt.cond as { readonly op?: unknown } | null)?.op)}" in if condition`
        );
        return;
      }
      checkProgExpr(stmt.cond.lhs, inScope, allNames, errors);
      checkProgExpr(stmt.cond.rhs, inScope, allNames, errors);
      collectStmtMeta(stmt.thenBranch, inScope, shadowed, env);
      collectStmtMeta(stmt.elseBranch, inScope, shadowed, env);
      return;
    case "raise":
      if (typeof stmt.error !== "string") {
        errors.push(`Invalid raise error "${String(stmt.error)}"`);
      }
      return;
    case "steer":
      if (!VALID_STEER_KINDS.has(stmt.kind)) {
        errors.push(`Invalid steer kind "${String(stmt.kind)}"`);
      }
      return;
    case "catch":
      collectStmtMeta(stmt.body, inScope, shadowed, env);
      collectStmtMeta(stmt.handler, inScope, shadowed, env);
      return;
    case "recCall": {
      checkBinder(stmt.bind, "recCall", errors);
      allNames.add(stmt.bind);
      checkProgExpr(stmt.arg, inScope, allNames, errors);
      const { nextScope, nextShadowed } = bindLocal(
        inScope,
        shadowed,
        declared,
        stmt.bind
      );
      collectStmtMeta(stmt.body, nextScope, nextShadowed, env);
      return;
    }
    case "specHole": {
      checkBinder(stmt.bind, "specHole", errors);
      allNames.add(stmt.bind);
      if (shadowed.size > 0) {
        errors.push(
          `specHole "${stmt.id}" cannot appear where local "${[...shadowed][0] as string}" shadows a stateVar`
        );
      }
      for (const sv of stmt.modifies ?? []) {
        stateVars.add(sv);
        allNames.add(sv);
      }
      for (const p of stmt.pre) {
        checkSpecIneq(
          p,
          env.holePreScope,
          allNames,
          errors,
          `specHole(${stmt.id}).pre`
        );
      }
      for (const p of stmt.post) {
        checkSpecIneq(
          p,
          env.holePostScope,
          allNames,
          errors,
          `specHole(${stmt.id}).post`
        );
      }
      const { nextScope, nextShadowed } = bindLocal(
        inScope,
        shadowed,
        declared,
        stmt.bind
      );
      collectStmtMeta(stmt.body, nextScope, nextShadowed, env);
      return;
    }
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
  readonly domain?: string;
  readonly inputVar?: string;
  readonly mode?: string;
  readonly post?: readonly WpIneq[];
  readonly pre: readonly WpIneq[];
  readonly ranking?: WpExpr;
  readonly stateVars: readonly string[];
  readonly stmts: readonly WpStmt[];
}): { readonly error?: string; readonly freshPrefix: string } => {
  if (
    params.domain !== undefined &&
    params.domain !== "int" &&
    params.domain !== "real"
  ) {
    return {
      error: `Invalid WP domain "${String(params.domain)}" (expected "int" or "real")`,
      freshPrefix: "__wp",
    };
  }
  if (
    params.mode !== undefined &&
    params.mode !== "must" &&
    params.mode !== "partial"
  ) {
    return {
      error: `Invalid WP mode "${String(params.mode)}" (expected "must" or "partial")`,
      freshPrefix: "__wp",
    };
  }
  const declared = new Set<string>();
  const allNames = new Set<string>();
  const errors: string[] = [];
  const holePreScope = new Set<string>();
  for (const sv of params.stateVars) {
    if (typeof sv !== "string" || sv.length === 0 || isReservedBinder(sv)) {
      return {
        error: `Reserved state variable name "${String(sv)}" is not allowed`,
        freshPrefix: "__wp",
      };
    }
    declared.add(sv);
    holePreScope.add(sv);
    holePreScope.add(`${sv}@0`);
    allNames.add(sv);
    allNames.add(`${sv}@0`);
  }
  const holePostScope = new Set<string>([...holePreScope, "result"]);
  const initScope = new Set<string>(declared);
  const preScope = new Set<string>(holePreScope);
  if (params.inputVar !== undefined) {
    if (
      typeof params.inputVar !== "string" ||
      params.inputVar.length === 0 ||
      isReservedBinder(params.inputVar) ||
      declared.has(params.inputVar)
    ) {
      return {
        error: `Invalid inputVar "${String(params.inputVar)}" (must not collide with reserved names or stateVars)`,
        freshPrefix: "__wp",
      };
    }
    allNames.add(params.inputVar);
    initScope.add(params.inputVar);
    preScope.add(params.inputVar);
  }
  const postScope = new Set<string>([...preScope, "result"]);
  for (const p of params.pre) {
    checkSpecIneq(p, preScope, allNames, errors, "pre");
  }
  for (const p of params.post ?? []) {
    checkSpecIneq(p, postScope, allNames, errors, "post");
  }
  if (params.ranking !== undefined) {
    checkSpecExpr(params.ranking, preScope, allNames, errors, "ranking");
  }
  const mentionedState = new Set<string>();
  const emptyShadowed = new Set<string>();
  const checkEnv: ScopeCheckEnv = {
    allNames,
    declared,
    errors,
    holePostScope,
    holePreScope,
    stateVars: mentionedState,
  };
  for (const s of params.stmts) {
    collectStmtMeta(s, initScope, emptyShadowed, checkEnv);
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

export const checkHolePostSat = (
  holeId: string,
  assumptions: readonly SymIneq[],
  holePost: readonly SymIneq[],
  domain: WpDomain
): string | undefined => {
  if (holePost.length === 0) {
    return undefined;
  }
  if (solveLinear(holePost, domain).res.status === "unsat") {
    return `specHole("${holeId}") postcondition is unsatisfiable under domain "${domain}"`;
  }
  if (
    assumptions.length > 0 &&
    solveLinear(assumptions, domain).res.status === "sat" &&
    solveLinear([...assumptions, ...holePost], domain).res.status === "unsat"
  ) {
    return `specHole("${holeId}") postcondition contradicts reachable path assumptions under domain "${domain}"`;
  }
  return undefined;
};

export const ratRecordToVal = (rec: Readonly<Record<string, Rational>>): Val =>
  vObj(Object.entries(rec).map(([k, r]) => [k, vRat(r)]));

const exprToVal = (e: WpExpr): Val =>
  vObj([
    ["const", vRat(e.const ?? RAT_ZERO)],
    ["terms", ratRecordToVal(e.terms ?? {})],
  ]);

const ineqToVal = (iq: WpIneq): Val =>
  vObj([
    ["lhs", exprToVal(iq.lhs)],
    ["op", vStr(iq.op)],
    ["rhs", exprToVal(iq.rhs)],
  ]);

export const holeObligationsToVal = (holes: readonly HoleObligation[]): Val =>
  vArr(
    holes.map((h) =>
      vObj([
        ["id", vStr(h.id)],
        ["modifies", vArr((h.modifies ?? []).map(vStr))],
        ["forwardAssumptions", vArr(h.forwardAssumptions.map(ineqToVal))],
        ["requiredPre", vArr(h.requiredPre.map(ineqToVal))],
        ["promisedPost", vArr(h.promisedPost.map(ineqToVal))],
      ])
    )
  );
