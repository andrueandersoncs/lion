/**
 * Runtime values, algebraic effect op types, schema parser, and `KernelState`
 * shared across the 5-in-1 JSON S-expression evaluator modules.
 */
import { DatalogEngine } from "./datalog.ts";
import {
  type Capability,
  type CapInterface,
  type Comp,
  createFuel,
  err,
  type FuelMeter,
  HOST_INTERFACE,
  type Outcome,
  ok,
} from "./effect.ts";
import type { ProofCert, ProofClaim } from "./proof-kernel.ts";
import { BitemporalStore, VersionedStore } from "./storage.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  type Schema,
  type Val,
  vBel,
} from "./value.ts";

export type JsonExpr =
  | null
  | boolean
  | number
  | string
  | readonly JsonExpr[]
  | { readonly [k: string]: JsonExpr };

export interface EffOp {
  readonly arg: Val;
  readonly op: string;
}

export type EvalComp<V = RuntimeVal> = Comp<EffOp, RuntimeVal, V, string>;

export interface Closure {
  readonly body: JsonExpr;
  readonly env: Env;
  readonly name?: string;
  readonly params: readonly string[];
}

/**
 * Capability-attenuated, state-aware lazy thunk:
 * Never bypasses the active capability interface or speculative `assuming` isolation when forced!
 */
export interface LazyThunk {
  readonly body: JsonExpr;
  readonly env: Env;
  readonly ownerCaps: CapInterface;
  state:
    | { readonly tag: "unforced" }
    | { readonly tag: "forcing" }
    | { readonly tag: "forced"; readonly value: RuntimeVal };
}

export type HostFn = (
  args: readonly RuntimeVal[],
  state: KernelState
) => Outcome<RuntimeVal, string>;

export type RuntimeVal =
  | Val
  | { readonly tag: "closure"; readonly closure: Closure }
  | { readonly tag: "prim"; readonly name: string }
  | {
      readonly tag: "host";
      readonly name: string;
      readonly fn: HostFn;
      readonly requiredCap: Capability;
    }
  | { readonly tag: "thunk"; readonly thunk: LazyThunk }
  | {
      readonly tag: "resume";
      readonly fn: (v: RuntimeVal) => EvalComp<RuntimeVal>;
    };

export const makeHostFn = (
  name: string,
  fn: HostFn,
  requiredCap: Capability = "state"
): RuntimeVal => ({
  tag: "host",
  name,
  fn,
  requiredCap,
});

export type Env = ReadonlyMap<string, RuntimeVal>;

export class KernelState {
  db: DatalogEngine;
  store: VersionedStore;
  bitemp: BitemporalStore;
  caps: CapInterface;
  fuel: FuelMeter;
  readonly isSpeculative: boolean;
  readonly scopePrefix: string;
  readonly certs = new Map<string, ProofCert>();
  readonly claims = new Map<string, ProofClaim>();
  readonly certDbVersions = new Map<string, number>();
  private nextHandle = 1;
  private nextForkId = 1;

  constructor(opts?: {
    bitemp?: BitemporalStore;
    caps?: CapInterface;
    db?: DatalogEngine;
    fuel?: FuelMeter;
    isSpeculative?: boolean;
    scopePrefix?: string;
    store?: VersionedStore;
  }) {
    this.db = opts?.db ?? new DatalogEngine();
    this.store = opts?.store ?? new VersionedStore();
    this.bitemp = opts?.bitemp ?? new BitemporalStore();
    this.caps = opts?.caps ?? HOST_INTERFACE;
    this.fuel = opts?.fuel ?? createFuel(100_000);
    this.isSpeculative = opts?.isSpeculative ?? false;
    this.scopePrefix = opts?.scopePrefix ?? "";
  }

  registerCert(
    cert: ProofCert,
    claim?: ProofClaim,
    dbVersion?: number
  ): string {
    const id = `${this.scopePrefix}cert:${this.nextHandle++}`;
    this.certs.set(id, cert);
    if (claim !== undefined) {
      this.claims.set(id, claim);
    }
    if (dbVersion !== undefined) {
      this.certDbVersions.set(id, dbVersion);
    }
    return id;
  }

  forkSpeculative(caps?: CapInterface): KernelState {
    const forkTag = `${this.scopePrefix}spec${this.nextForkId++}:`;
    const forked = new KernelState({
      db: this.db.clone(),
      store: this.store,
      bitemp: this.bitemp,
      caps: caps ?? this.caps,
      fuel: this.fuel,
      isSpeculative: true,
      scopePrefix: forkTag,
    });
    for (const [k, c] of this.certs) {
      forked.certs.set(k, c);
    }
    for (const [k, c] of this.claims) {
      forked.claims.set(k, c);
    }
    for (const [k, v] of this.certDbVersions) {
      forked.certDbVersions.set(k, v);
    }
    return forked;
  }
}

export const isDataVal = (v: RuntimeVal): v is Val =>
  v.tag !== "closure" &&
  v.tag !== "prim" &&
  v.tag !== "host" &&
  v.tag !== "thunk" &&
  v.tag !== "resume";

export const expectData = (
  v: RuntimeVal | undefined,
  ctx: string
): Outcome<Val, string> => {
  if (v === undefined) {
    return err(`${ctx}: missing argument`);
  }
  return isDataVal(v)
    ? ok(v)
    : err(`${ctx}: expected canonical data value, got "${v.tag}"`);
};

const PRIM_SCHEMA_TAGS = new Set(["any", "null", "bool", "int", "rat", "str"]);

export const parseSchemaVal = (v: Val): Outcome<Schema, string> => {
  if (v.tag === "str") {
    return PRIM_SCHEMA_TAGS.has(v.value)
      ? ok({ tag: v.value as "any" | "null" | "bool" | "int" | "rat" | "str" })
      : ok({ tag: "lit", value: v });
  }
  if (v.tag === "arr" && v.items.length >= 1 && v.items[0]?.tag === "str") {
    const head = v.items[0].value;
    if (head === "arr" && v.items.length === 2) {
      const inner = parseSchemaVal(v.items[1] as Val);
      return inner.tag === "ok" ? ok({ tag: "arr", elem: inner.value }) : inner;
    }
    if (head === "obj" && v.items.length === 2 && v.items[1]?.tag === "obj") {
      const fields: [string, Schema][] = [];
      const optionalFields: [string, Schema][] = [];
      for (const [k, fv] of v.items[1].fields) {
        const isOpt =
          fv.tag === "arr" &&
          fv.items.length === 2 &&
          fv.items[0]?.tag === "str" &&
          fv.items[0].value === "opt";
        const parsed = parseSchemaVal(isOpt ? (fv.items[1] as Val) : fv);
        if (parsed.tag !== "ok") {
          return parsed;
        }
        (isOpt ? optionalFields : fields).push([k, parsed.value]);
      }
      return ok(
        optionalFields.length > 0
          ? { tag: "obj", fields, optionalFields }
          : { tag: "obj", fields }
      );
    }
    if (head === "adt" && v.items.length >= 2 && v.items[1]?.tag === "str") {
      const args: Schema[] = [];
      for (const item of v.items.slice(2)) {
        const parsed = parseSchemaVal(item);
        if (parsed.tag !== "ok") {
          return parsed;
        }
        args.push(parsed.value);
      }
      return ok({ tag: "adt", ctor: v.items[1].value, args });
    }
    if (head === "range" && v.items.length === 3) {
      const lo = v.items[1];
      const hi = v.items[2];
      if (lo?.tag === "rat" && hi?.tag === "rat") {
        return ok({ tag: "range", lo: lo.value, hi: hi.value });
      }
      return err("range schema requires two rationals");
    }
    if ((head === "or" || head === "and") && v.items.length === 3) {
      const l = parseSchemaVal(v.items[1] as Val);
      const r = parseSchemaVal(v.items[2] as Val);
      if (l.tag !== "ok") {
        return l;
      }
      if (r.tag !== "ok") {
        return r;
      }
      return ok(
        head === "or"
          ? { tag: "or", left: l.value, right: r.value }
          : { tag: "and", left: l.value, right: r.value }
      );
    }
    if (head === "not" && v.items.length === 2) {
      const inner = parseSchemaVal(v.items[1] as Val);
      return inner.tag === "ok"
        ? ok({ tag: "not", inner: inner.value })
        : inner;
    }
    if (head === "enum") {
      return ok({ tag: "enum", values: v.items.slice(1) });
    }
    if (head === "lit" && v.items.length === 2) {
      return ok({ tag: "lit", value: v.items[1] as Val });
    }
  }
  return ok({ tag: "lit", value: v });
};

export const PRIM_NAMES = [
  "+",
  "-",
  "*",
  "/",
  "=",
  "<",
  "<=",
  ">",
  ">=",
  "not",
  "list",
  "len",
  "nth",
  "concat",
  "get",
  "set",
  "del",
  "merge",
  "keys",
  "vals",
  "map",
  "filter",
  "fold",
  "str/join",
  "str/split",
  "str/trim",
  "str/lower",
  "str/includes?",
  "sha256",
  "json/encode",
  "json/decode",
  "typeof",
  "fits?",
  "subschema?",
  "bel/and",
  "bel/or",
  "bel/not",
  "bel/join-k",
  "bel/meet-k",
  "prolly-root",
  "store/get",
  "store/rev",
  "store/commit",
  "bitemp/append",
  "bitemp/query",
  "bitemp/excise",
  "bitemp/audit-len",
  "merge-kv3",
] as const;

export const FIXED_ARITY: Partial<Record<string, number>> = {
  "/": 2,
  "=": 2,
  "<": 2,
  "<=": 2,
  ">": 2,
  ">=": 2,
  not: 1,
  len: 1,
  nth: 2,
  get: 2,
  set: 3,
  del: 2,
  merge: 2,
  keys: 1,
  vals: 1,
  map: 2,
  filter: 2,
  fold: 3,
  "str/join": 2,
  "str/split": 2,
  "str/trim": 1,
  "str/lower": 1,
  "str/includes?": 2,
  sha256: 1,
  "json/encode": 1,
  "json/decode": 1,
  typeof: 1,
  "fits?": 2,
  "subschema?": 2,
  "bel/and": 2,
  "bel/or": 2,
  "bel/not": 1,
  "bel/join-k": 2,
  "bel/meet-k": 2,
  "prolly-root": 1,
  "store/get": 1,
  "store/rev": 0,
  "store/commit": 2,
  "bitemp/query": 3,
  "bitemp/excise": 3,
  "bitemp/audit-len": 0,
  "merge-kv3": 3,
};

export const defaultEnv = (): Map<string, RuntimeVal> => {
  const env = new Map<string, RuntimeVal>();
  for (const name of PRIM_NAMES) {
    env.set(name, { tag: "prim", name });
  }
  env.set("bel/T", vBel(BEL_T));
  env.set("bel/F", vBel(BEL_F));
  env.set("bel/U", vBel(BEL_U));
  env.set("bel/C", vBel(BEL_C));
  return env;
};

export const collectPatVars = (pat: JsonExpr, out: Set<string>): void => {
  if (typeof pat === "string") {
    if (pat !== "_") {
      out.add(pat);
    }
    return;
  }
  if (!Array.isArray(pat)) {
    return;
  }
  const tag = pat[0];
  if (tag === "adt" && pat.length >= 2 && typeof pat[1] === "string") {
    for (let i = 2; i < pat.length; i += 1) {
      collectPatVars(pat[i] as JsonExpr, out);
    }
  } else if (tag === "list") {
    for (let i = 1; i < pat.length; i += 1) {
      collectPatVars(pat[i] as JsonExpr, out);
    }
  } else if (tag === "or" && pat.length >= 2) {
    const shared = new Set<string>();
    collectPatVars(pat[1] as JsonExpr, shared);
    for (let i = 2; i < pat.length; i += 1) {
      const alt = new Set<string>();
      collectPatVars(pat[i] as JsonExpr, alt);
      for (const v of shared) {
        if (!alt.has(v)) {
          shared.delete(v);
        }
      }
    }
    for (const v of shared) {
      out.add(v);
    }
  } else if (tag === "as" && pat.length === 3 && typeof pat[1] === "string") {
    if (pat[1] !== "_") {
      out.add(pat[1]);
    }
    collectPatVars(pat[2] as JsonExpr, out);
  } else if (
    tag === "obj" &&
    pat.length === 2 &&
    pat[1] !== null &&
    typeof pat[1] === "object" &&
    !Array.isArray(pat[1])
  ) {
    for (const sub of Object.values(pat[1])) {
      collectPatVars(sub as JsonExpr, out);
    }
  }
};

export const addParams = (
  base: ReadonlySet<string>,
  ps: readonly unknown[],
  extra?: string
): Set<string> => {
  const next = new Set(base);
  if (extra !== undefined) {
    next.add(extra);
  }
  for (const p of ps) {
    if (typeof p === "string") {
      next.add(p);
    }
  }
  return next;
};

/** Collects free `?`-prefixed logic variables in an expression, respecting lexical binders. */
export const collectFreeLogicVars = (
  expr: JsonExpr,
  out: Set<string>,
  env: Env,
  bound: ReadonlySet<string> = new Set()
): void => {
  const walk = (sub: JsonExpr, b: ReadonlySet<string> = bound): void =>
    collectFreeLogicVars(sub, out, env, b);
  if (typeof expr === "string") {
    if (expr.startsWith("?") && !bound.has(expr)) {
      out.add(expr);
    }
    return;
  }
  if (!Array.isArray(expr)) {
    if (expr !== null && typeof expr === "object") {
      for (const v of Object.values(expr)) {
        walk(v);
      }
    }
    return;
  }
  const head = expr[0];
  if (typeof head === "string" && !bound.has(head) && !env.has(head)) {
    if (head === "quote" || head === "rat" || head === "hole") {
      return;
    }
    if (head === "adt" && typeof expr[1] === "string") {
      for (let i = 2; i < expr.length; i += 1) {
        walk(expr[i] as JsonExpr);
      }
      return;
    }
    if (
      head === "perform" &&
      typeof expr[1] === "string" &&
      expr.length === 3
    ) {
      walk(expr[2] as JsonExpr);
      return;
    }
    if (head === "fn" && Array.isArray(expr[1]) && expr.length >= 3) {
      walk(expr[2] as JsonExpr, addParams(bound, expr[1]));
      return;
    }
    if (
      (head === "let" || head === "letrec") &&
      Array.isArray(expr[1]) &&
      expr.length >= 3
    ) {
      const next = new Set(bound);
      if (head === "letrec") {
        for (const pair of expr[1]) {
          if (Array.isArray(pair) && typeof pair[0] === "string") {
            next.add(pair[0]);
          }
        }
      }
      for (const pair of expr[1]) {
        if (
          Array.isArray(pair) &&
          typeof pair[0] === "string" &&
          pair.length === 2
        ) {
          const rhs = pair[1];
          const isFn =
            !((head === "letrec" ? bound : next).has("fn") || env.has("fn")) &&
            Array.isArray(rhs) &&
            rhs[0] === "fn";
          if (isFn && Array.isArray(rhs[1]) && rhs.length >= 3) {
            walk(rhs[2] as JsonExpr, addParams(next, rhs[1], pair[0]));
          } else {
            walk(rhs as JsonExpr, next);
          }
          next.add(pair[0]);
        }
      }
      walk(expr[2] as JsonExpr, next);
      return;
    }
    if (head === "catch" && expr.length === 4 && typeof expr[2] === "string") {
      walk(expr[1] as JsonExpr);
      walk(expr[3] as JsonExpr, new Set([...bound, expr[2]]));
      return;
    }
    if (head === "match" && expr.length >= 3) {
      walk(expr[1] as JsonExpr);
      for (const br of expr.slice(2)) {
        if (!Array.isArray(br)) {
          continue;
        }
        const isGuarded =
          br.length === 3 &&
          Array.isArray(br[1]) &&
          br[1].length === 2 &&
          br[1][0] === "when";
        if (br.length === 2 || isGuarded) {
          const bBound = new Set(bound);
          collectPatVars(br[0] as JsonExpr, bBound);
          if (isGuarded) {
            walk((br[1] as readonly JsonExpr[])[1] as JsonExpr, bBound);
            walk(br[2] as JsonExpr, bBound);
          } else {
            walk(br[1] as JsonExpr, bBound);
          }
        }
      }
      return;
    }
    if (
      head === "handle" &&
      Array.isArray(expr[2]) &&
      (expr.length === 3 || expr.length === 4)
    ) {
      walk(expr[1] as JsonExpr);
      for (const c of expr[2]) {
        if (
          Array.isArray(c) &&
          c.length === 4 &&
          typeof c[1] === "string" &&
          typeof c[2] === "string"
        ) {
          walk(c[3] as JsonExpr, new Set([...bound, c[1], c[2]]));
        }
      }
      if (
        expr.length === 4 &&
        Array.isArray(expr[3]) &&
        expr[3].length === 2 &&
        typeof expr[3][0] === "string"
      ) {
        walk(expr[3][1] as JsonExpr, new Set([...bound, expr[3][0]]));
      }
      return;
    }
  }
  for (const item of expr) {
    walk(item as JsonExpr);
  }
};
