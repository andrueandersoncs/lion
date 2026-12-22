/**
 * Layer 5a (extra): Pure non-overlapping collection, string, JSON, hash, and
 * schema-subtyping primitives delegated from `eval-primitives.ts`.
 */
import { compDone, compPure, err, type Outcome, ok } from "./effect.ts";
import {
  addParams,
  collectPatVars,
  type Env,
  type EvalComp,
  expectData,
  isDataVal,
  type JsonExpr,
  type KernelState,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-context.ts";
import { type MComp, mBind, mDone, mPure } from "./eval-match.ts";
import {
  type CaptureHoist,
  collectStrings,
  hoistRef,
  mapObj,
} from "./eval-pattern.ts";
import { decodeWire, encodeWire } from "./format.ts";
import { schemaIncludes } from "./schema.ts";
import { sha256Hex } from "./storage.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  type Bel,
  type Val,
  vArr,
  vBool,
  vObj,
  vStr,
} from "./value.ts";

const reqStr = (v: RuntimeVal | undefined, op: string) =>
  v?.tag === "str" ? ok(v.value) : err(`${op}: expected string`);
const withStr = (
  v: RuntimeVal | undefined,
  op: string,
  f: (s: string) => RuntimeVal
): EvalComp<RuntimeVal> => {
  const r = reqStr(v, op);
  return r.tag === "ok" ? compPure(f(r.value)) : compDone(r);
};
const STR1: Readonly<Record<string, (s: string) => string>> = {
  sha256: sha256Hex,
  "str/lower": (s) => s.toLowerCase(),
  "str/trim": (s) => s.trim(),
};
const STR2: Readonly<Record<string, (a: string, b: string) => Val>> = {
  "str/includes?": (s, sub) => vBool(s.includes(sub)),
  "str/split": (s, sep) => vArr(s.split(sep).map(vStr)),
};
const errDone = (m: string): EvalComp<RuntimeVal> => compDone(err(m));

/** Evaluates extra pure primitives; returns `undefined` if `name` is not handled here. */
export const applyExtraPrimitive = (
  name: string,
  args: readonly RuntimeVal[]
): EvalComp<RuntimeVal> | undefined => {
  if (Object.hasOwn(STR1, name)) {
    return withStr(args[0], name, (s) =>
      vStr((STR1[name] as (x: string) => string)(s))
    );
  }
  if (Object.hasOwn(STR2, name)) {
    const [a, b] = [reqStr(args[0], name), reqStr(args[1], name)];
    return a.tag === "ok" && b.tag === "ok"
      ? compPure(
          (STR2[name] as (x: string, y: string) => Val)(a.value, b.value)
        )
      : compDone(a.tag === "ok" ? (b as Outcome<never, string>) : a);
  }
  switch (name) {
    case "subschema?": {
      const [a, b] = [expectData(args[0], name), expectData(args[1], name)];
      if (a.tag !== "ok" || b.tag !== "ok") {
        return compDone(a.tag === "ok" ? (b as Outcome<never, string>) : a);
      }
      const [s1, s2] = [parseSchemaVal(a.value), parseSchemaVal(b.value)];
      return s1.tag !== "ok" || s2.tag !== "ok"
        ? compDone(s1.tag === "ok" ? (s2 as Outcome<never, string>) : s1)
        : compPure(vBool(schemaIncludes(s1.value, s2.value)));
    }
    case "vals":
      return args[0]?.tag === "obj"
        ? compPure(vArr(args[0].fields.map(([, v]) => v)))
        : errDone("vals: expected object");
    case "del":
      return args[0]?.tag === "obj"
        ? withStr(args[1], "del", (k) =>
            vObj(
              (args[0] as Extract<Val, { tag: "obj" }>).fields.filter(
                ([fk]) => fk !== k
              )
            )
          )
        : errDone("del: expected object");
    case "merge":
      // Right-biased merge: pass b's fields before a's so first-write-wins canonFields prefers b.
      return args[0]?.tag === "obj" && args[1]?.tag === "obj"
        ? compPure(vObj([...args[1].fields, ...args[0].fields]))
        : errDone("merge: expected 2 objects");
    case "str/join": {
      const [arr, sep] = [args[0], reqStr(args[1], "str/join")];
      if (arr?.tag !== "arr" || sep.tag !== "ok") {
        return arr?.tag === "arr"
          ? compDone(sep as Outcome<never, string>)
          : errDone("str/join: expected array of strings");
      }
      return arr.items.every(
        (it): it is Extract<Val, { tag: "str" }> => it.tag === "str"
      )
        ? compPure(vStr(arr.items.map((it) => it.value).join(sep.value)))
        : errDone("str/join: all elements must be strings");
    }
    case "json/encode": {
      const d = expectData(args[0], "json/encode");
      return d.tag === "ok"
        ? compPure(vStr(JSON.stringify(encodeWire(d.value))))
        : compDone(d);
    }
    case "json/decode": {
      const s = reqStr(args[0], "json/decode");
      if (s.tag !== "ok") {
        return compDone(s);
      }
      try {
        return compPure(decodeWire(JSON.parse(s.value)));
      } catch (e) {
        return errDone(
          `json/decode: ${e instanceof Error ? e.message : String(e)}`
        );
      }
    }
    case "typeof":
      return args[0] === undefined
        ? errDone("typeof: missing argument")
        : compPure(vStr(args[0].tag));
    default:
      return undefined;
  }
};

export type ApplyFn = (
  fnVal: RuntimeVal,
  args: readonly RuntimeVal[],
  state: KernelState
) => MComp<RuntimeVal>;

const runIter = <S>(
  items: readonly Val[],
  startIdx: number,
  acc: S,
  step: (acc: S, item: Val) => MComp<S>,
  finish: (acc: S) => RuntimeVal
): MComp<RuntimeVal> => {
  let cur = acc;
  for (let idx = startIdx; idx < items.length; idx += 1) {
    const next = step(cur, items[idx] as Val);
    if (next.tag === "done") {
      if (next.outcome.tag !== "ok") {
        return mDone(next.outcome);
      }
      cur = next.outcome.value;
    } else {
      const nextIdx = idx + 1;
      return mBind(next, (v) => runIter(items, nextIdx, v, step, finish));
    }
  }
  return mPure(finish(cur));
};

/** Higher-order collection primitives (`map`, `filter`, `fold`) preserving fuel, effects & O(1) stack. */
export const applyHigherOrderPrimitive = (
  name: string,
  args: readonly RuntimeVal[],
  state: KernelState,
  apply: ApplyFn
): MComp<RuntimeVal> | undefined => {
  if (name === "map" || name === "filter") {
    if (args.length !== 2 || args[1]?.tag !== "arr") {
      return mDone(
        err(`${name}: expected (${name === "map" ? "fn" : "pred"}, array)`)
      );
    }
    return runIter<Val[]>(
      args[1].items,
      0,
      [],
      (acc, item) =>
        mBind(apply(args[0] as RuntimeVal, [item], state), (res) => {
          const keep = (x: Val) => {
            acc.push(x);
            return mPure(acc);
          };
          if (name === "map") {
            const d = expectData(res, "map");
            return d.tag === "ok" ? keep(d.value) : mDone(d);
          }
          return res.tag === "bool"
            ? res.value
              ? keep(item)
              : mPure(acc)
            : mDone(err("filter: predicate must return boolean"));
        }),
      vArr
    );
  }
  return name === "fold"
    ? args.length === 3 && args[2]?.tag === "arr"
      ? runIter<RuntimeVal>(
          args[2].items,
          0,
          args[1] as RuntimeVal,
          (acc, item) => apply(args[0] as RuntimeVal, [acc, item], state),
          (acc) => acc
        )
      : mDone(err("fold: expected (fn, init, array)"))
    : undefined;
};

const DEFAULT_BELS: Readonly<Record<string, Bel>> = {
  "bel/C": BEL_C,
  "bel/F": BEL_F,
  "bel/T": BEL_T,
  "bel/U": BEL_U,
};

const inlineRuntimeVal = (
  val: RuntimeVal,
  localBound: ReadonlySet<string>,
  seen: ReadonlySet<object>,
  hoist: CaptureHoist
): string | undefined => {
  if (val.tag === "prim") {
    return hoistRef(hoist, val.name);
  }
  if (val.tag === "bel" || isDataVal(val)) {
    return hoistRef(hoist, ["quote", encodeWire(val) as JsonExpr]);
  }
  if (val.tag !== "closure" && val.tag !== "thunk") {
    return undefined;
  }
  const targetObj = val.tag === "closure" ? val.closure : val.thunk;
  const cached = hoist.byObj.get(targetObj);
  if (cached !== undefined) {
    return localBound.has(cached) ? hoistRef(hoist, cached) : cached;
  }
  if (seen.has(targetObj)) {
    return undefined;
  }
  const nextSeen = new Set(seen).add(targetObj);
  let rhs: JsonExpr;
  if (val.tag === "closure") {
    const c = val.closure;
    const mkFn = (cl: typeof c, extra: readonly string[]): JsonExpr => {
      collectStrings(cl.body, hoist.used);
      const b = new Set([...extra, ...cl.params]);
      for (const s of b) {
        hoist.used.add(s);
      }
      return [
        "fn",
        [...cl.params],
        inlineNode(cl.body, cl.env, b, nextSeen, hoist, false),
      ];
    };
    const recGroup =
      c.name !== undefined && c.env.get(c.name) === val
        ? [...c.env.entries()].filter(
            (e): e is [string, Extract<RuntimeVal, { tag: "closure" }>] =>
              e[1].tag === "closure" &&
              e[1].closure.env === c.env &&
              e[1].closure.name === e[0]
          )
        : [];
    if (recGroup.length > 1) {
      const names = recGroup.map(([k]) => k);
      for (const [, gv] of recGroup) {
        nextSeen.add(gv.closure);
      }
      rhs = [
        "letrec",
        recGroup.map(([k, gv]): JsonExpr => [k, mkFn(gv.closure, names)]),
        c.name as string,
      ];
    } else {
      const fnExpr = mkFn(c, c.name === undefined ? [] : [c.name]);
      rhs = c.name === undefined ? fnExpr : ["let", [[c.name, fnExpr]], c.name];
    }
  } else {
    const t = val.thunk;
    const forced =
      t.state.tag === "forced"
        ? inlineRuntimeVal(t.state.value, new Set(), nextSeen, hoist)
        : undefined;
    if (forced === undefined) {
      collectStrings(t.body, hoist.used);
    }
    rhs = [
      "delay",
      forced ?? inlineNode(t.body, t.env, new Set(), nextSeen, hoist, false),
    ];
  }
  const sym = hoistRef(hoist, rhs);
  hoist.byObj.set(targetObj, sym);
  return sym;
};

const inlineNode = (
  expr: JsonExpr,
  env: Env,
  localBound: ReadonlySet<string>,
  seen: ReadonlySet<object>,
  hoist: CaptureHoist,
  preserveLogicVars = true
): JsonExpr => {
  if (expr == null || typeof expr === "boolean" || typeof expr === "number") {
    return expr;
  }
  if (typeof expr === "string") {
    if ((preserveLogicVars && expr.startsWith("?")) || localBound.has(expr)) {
      return expr;
    }
    const val = env.get(expr);
    if (val === undefined || (val.tag === "prim" && val.name === expr)) {
      return expr;
    }
    if (val.tag === "bel") {
      const def = Object.hasOwn(DEFAULT_BELS, expr)
        ? DEFAULT_BELS[expr]
        : undefined;
      if (def && val.value.lo === def.lo && val.value.hi === def.hi) {
        return expr;
      }
    }
    return inlineRuntimeVal(val, localBound, seen, hoist) ?? expr;
  }
  const walk = (sub: JsonExpr, b: ReadonlySet<string> = localBound): JsonExpr =>
    inlineNode(sub, env, b, seen, hoist, preserveLogicVars);
  if (Array.isArray(expr)) {
    if (expr.length === 0) {
      return expr;
    }
    const head = expr[0];
    if (typeof head === "string" && !localBound.has(head) && !env.has(head)) {
      if (head === "quote" || head === "rat" || head === "hole") {
        return expr;
      }
      if (
        (head === "adt" && typeof expr[1] === "string") ||
        (head === "perform" && typeof expr[1] === "string" && expr.length === 3)
      ) {
        return [
          head,
          expr[1],
          ...expr.slice(2).map((x) => walk(x as JsonExpr)),
        ];
      }
      if (head === "fn" && Array.isArray(expr[1]) && expr.length >= 3) {
        return [
          "fn",
          expr[1],
          walk(expr[2] as JsonExpr, addParams(localBound, expr[1])),
        ];
      }
      if (
        (head === "let" || head === "letrec") &&
        Array.isArray(expr[1]) &&
        expr.length >= 3
      ) {
        const nb = new Set(localBound);
        if (head === "letrec") {
          for (const p of expr[1]) {
            if (Array.isArray(p) && typeof p[0] === "string") {
              nb.add(p[0]);
            }
          }
        }
        const binds: JsonExpr[] = expr[1].map((p) => {
          if (
            !(Array.isArray(p) && typeof p[0] === "string" && p.length === 2)
          ) {
            return p as JsonExpr;
          }
          const r = p[1];
          const isFn =
            !(
              (head === "letrec" ? localBound : nb).has("fn") || env.has("fn")
            ) &&
            Array.isArray(r) &&
            r[0] === "fn" &&
            Array.isArray(r[1]) &&
            r.length >= 3;
          const rw: JsonExpr = isFn
            ? ["fn", r[1], walk(r[2] as JsonExpr, addParams(nb, r[1], p[0]))]
            : walk(r as JsonExpr, nb);
          nb.add(p[0]);
          return [p[0], rw];
        });
        return [head, binds, walk(expr[2] as JsonExpr, nb)];
      }
      if (
        head === "catch" &&
        expr.length === 4 &&
        typeof expr[2] === "string"
      ) {
        return [
          "catch",
          walk(expr[1] as JsonExpr),
          expr[2],
          walk(expr[3] as JsonExpr, addParams(localBound, [expr[2]])),
        ];
      }
      if (head === "match" && expr.length >= 3) {
        return [
          "match",
          walk(expr[1] as JsonExpr),
          ...expr.slice(2).map((br): JsonExpr => {
            if (!Array.isArray(br)) {
              return br as JsonExpr;
            }
            const g =
              br.length === 3 &&
              Array.isArray(br[1]) &&
              br[1].length === 2 &&
              br[1][0] === "when";
            if (br.length !== 2 && !g) {
              return br as JsonExpr;
            }
            const b = new Set(localBound);
            collectPatVars(br[0] as JsonExpr, b);
            return g
              ? [
                  br[0] as JsonExpr,
                  [
                    "when",
                    walk((br[1] as readonly JsonExpr[])[1] as JsonExpr, b),
                  ],
                  walk(br[2] as JsonExpr, b),
                ]
              : [br[0] as JsonExpr, walk(br[1] as JsonExpr, b)];
          }),
        ];
      }
      if (
        head === "handle" &&
        Array.isArray(expr[2]) &&
        (expr.length === 3 || expr.length === 4)
      ) {
        const cls = expr[2].map(
          (c): JsonExpr =>
            Array.isArray(c) &&
            c.length === 4 &&
            typeof c[1] === "string" &&
            typeof c[2] === "string"
              ? [
                  c[0] as JsonExpr,
                  c[1],
                  c[2],
                  walk(c[3] as JsonExpr, addParams(localBound, [c[1], c[2]])),
                ]
              : (c as JsonExpr)
        );
        const r = expr[3];
        const rwR =
          Array.isArray(r) && r.length === 2 && typeof r[0] === "string"
            ? [r[0], walk(r[1] as JsonExpr, addParams(localBound, [r[0]]))]
            : (r as JsonExpr);
        const body = walk(expr[1] as JsonExpr);
        return expr.length === 4
          ? ["handle", body, cls, rwR]
          : ["handle", body, cls];
      }
    }
    return expr.map((item) => walk(item as JsonExpr));
  }
  return mapObj(Object.entries(expr), walk);
};

/** Hygienically hoists captured lexical `let` bindings into a root `let` for snapshot serialization. */
export const inlineLexicalRefs = (expr: JsonExpr, env: Env): JsonExpr => {
  const hoist: CaptureHoist = {
    bindings: [],
    byObj: new Map(),
    nextId: 0,
    used: new Set(),
  };
  collectStrings(expr, hoist.used);
  const body = inlineNode(expr, env, new Set(), new Set(), hoist);
  return hoist.bindings.length === 0 ? body : ["let", hoist.bindings, body];
};
