/**
 * Runtime values, algebraic effect op types, schema parser, and `KernelState`
 * shared across the 5-in-1 JSON S-expression evaluator modules.
 */
import { DatalogEngine } from "./datalog.ts";
import {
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

export type RuntimeVal =
  | Val
  | { readonly tag: "closure"; readonly closure: Closure }
  | { readonly tag: "prim"; readonly name: string }
  | { readonly tag: "thunk"; readonly thunk: LazyThunk }
  | {
      readonly tag: "resume";
      readonly fn: (v: RuntimeVal) => EvalComp<RuntimeVal>;
    };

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

export const parseSchemaVal = (v: Val): Outcome<Schema, string> => {
  if (v.tag === "str") {
    switch (v.value) {
      case "any":
        return ok({ tag: "any" });
      case "null":
        return ok({ tag: "null" });
      case "bool":
        return ok({ tag: "bool" });
      case "int":
        return ok({ tag: "int" });
      case "rat":
        return ok({ tag: "rat" });
      case "str":
        return ok({ tag: "str" });
      default:
        return ok({ tag: "lit", value: v });
    }
  }
  if (v.tag === "arr" && v.items.length >= 1 && v.items[0]?.tag === "str") {
    const head = v.items[0].value;
    if (head === "arr" && v.items.length === 2) {
      const inner = parseSchemaVal(v.items[1] as Val);
      return inner.tag === "ok" ? ok({ tag: "arr", elem: inner.value }) : inner;
    }
    if (head === "obj" && v.items.length === 2 && v.items[1]?.tag === "obj") {
      const fields: [string, Schema][] = [];
      for (const [k, fv] of v.items[1].fields) {
        const parsed = parseSchemaVal(fv);
        if (parsed.tag !== "ok") {
          return parsed;
        }
        fields.push([k, parsed.value]);
      }
      return ok({ tag: "obj", fields });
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
  "and",
  "or",
  "not",
  "list",
  "len",
  "nth",
  "concat",
  "get",
  "set",
  "keys",
  "fits?",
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
  keys: 1,
  "fits?": 2,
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
