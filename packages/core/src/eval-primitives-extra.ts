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
import { type MComp, mBind, mDone, mPure, setOwnProp } from "./eval-match.ts";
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

const done = (o: Outcome<RuntimeVal, string>): EvalComp<RuntimeVal> =>
  compDone(o);
const pure = (v: RuntimeVal): EvalComp<RuntimeVal> => compPure(v);

const reqStr = (
  v: RuntimeVal | undefined,
  op: string
): Outcome<string, string> =>
  v !== undefined && v.tag === "str"
    ? ok(v.value)
    : err(`${op}: expected string`);

const withStr = (
  v: RuntimeVal | undefined,
  op: string,
  f: (s: string) => RuntimeVal
): EvalComp<RuntimeVal> => {
  const r = reqStr(v, op);
  return r.tag === "ok" ? pure(f(r.value)) : done(r);
};

const withStr2 = (
  args: readonly RuntimeVal[],
  op: string,
  f: (a: string, b: string) => RuntimeVal
): EvalComp<RuntimeVal> => {
  const a = reqStr(args[0], op);
  if (a.tag !== "ok") {
    return done(a);
  }
  const b = reqStr(args[1], op);
  return b.tag === "ok" ? pure(f(a.value, b.value)) : done(b);
};

/** Evaluates extra pure primitives; returns `undefined` if `name` is not handled here. */
export const applyExtraPrimitive = (
  name: string,
  args: readonly RuntimeVal[]
): EvalComp<RuntimeVal> | undefined => {
  switch (name) {
    case "subschema?": {
      const subV = expectData(args[0], "subschema?");
      if (subV.tag !== "ok") {
        return done(subV);
      }
      const supV = expectData(args[1], "subschema?");
      if (supV.tag !== "ok") {
        return done(supV);
      }
      const subS = parseSchemaVal(subV.value);
      if (subS.tag !== "ok") {
        return done(subS);
      }
      const supS = parseSchemaVal(supV.value);
      return supS.tag === "ok"
        ? pure(vBool(schemaIncludes(subS.value, supS.value)))
        : done(supS);
    }
    case "vals":
      return args[0]?.tag === "obj"
        ? pure(vArr(args[0].fields.map(([, v]) => v)))
        : done(err("vals: expected object"));
    case "del": {
      const obj = args[0];
      return obj?.tag === "obj"
        ? withStr(args[1], "del", (k) =>
            vObj(obj.fields.filter(([fk]) => fk !== k))
          )
        : done(err("del: expected object"));
    }
    case "merge":
      // Right-biased merge: pass b's fields before a's so first-write-wins canonFields prefers b.
      return args[0]?.tag === "obj" && args[1]?.tag === "obj"
        ? pure(vObj([...args[1].fields, ...args[0].fields]))
        : done(err("merge: expected 2 objects"));
    case "str/join": {
      const arr = args[0];
      if (arr?.tag !== "arr") {
        return done(err("str/join: expected array of strings"));
      }
      const sep = reqStr(args[1], "str/join");
      if (sep.tag !== "ok") {
        return done(sep);
      }
      const parts: string[] = [];
      for (const item of arr.items) {
        if (item.tag !== "str") {
          return done(err("str/join: all elements must be strings"));
        }
        parts.push(item.value);
      }
      return pure(vStr(parts.join(sep.value)));
    }
    case "str/split":
      return withStr2(args, "str/split", (s, sep) =>
        vArr(s.split(sep).map(vStr))
      );
    case "str/trim":
      return withStr(args[0], "str/trim", (s) => vStr(s.trim()));
    case "str/lower":
      return withStr(args[0], "str/lower", (s) => vStr(s.toLowerCase()));
    case "str/includes?":
      return withStr2(args, "str/includes?", (s, sub) =>
        vBool(s.includes(sub))
      );
    case "sha256":
      return withStr(args[0], "sha256", (s) => vStr(sha256Hex(s)));
    case "json/encode": {
      const d = expectData(args[0], "json/encode");
      return d.tag === "ok"
        ? pure(vStr(JSON.stringify(encodeWire(d.value))))
        : done(d);
    }
    case "json/decode": {
      const s = reqStr(args[0], "json/decode");
      if (s.tag !== "ok") {
        return done(s);
      }
      try {
        return pure(decodeWire(JSON.parse(s.value)));
      } catch (e) {
        return done(
          err(`json/decode: ${e instanceof Error ? e.message : String(e)}`)
        );
      }
    }
    case "typeof":
      return args[0] === undefined
        ? done(err("typeof: missing argument"))
        : pure(vStr(args[0].tag));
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
        err(
          name === "map"
            ? "map: expected (fn, array)"
            : "filter: expected (pred, array)"
        )
      );
    }
    const fn = args[0] as RuntimeVal;
    return runIter<Val[]>(
      args[1].items,
      0,
      [],
      (acc, item) =>
        mBind(apply(fn, [item], state), (res) => {
          if (name === "map") {
            const d = expectData(res, "map");
            if (d.tag !== "ok") {
              return mDone(d);
            }
            acc.push(d.value);
          } else {
            if (res.tag !== "bool") {
              return mDone(err("filter: predicate must return boolean"));
            }
            if (res.value) {
              acc.push(item);
            }
          }
          return mPure(acc);
        }),
      vArr
    );
  }
  if (name === "fold") {
    if (args.length !== 3 || args[2]?.tag !== "arr") {
      return mDone(err("fold: expected (fn, init, array)"));
    }
    const fn = args[0] as RuntimeVal;
    return runIter<RuntimeVal>(
      args[2].items,
      0,
      args[1] as RuntimeVal,
      (acc, item) => apply(fn, [acc, item], state),
      (acc) => acc
    );
  }
  return undefined;
};

const DEFAULT_BELS: ReadonlyMap<string, Bel> = new Map([
  ["bel/C", BEL_C],
  ["bel/F", BEL_F],
  ["bel/T", BEL_T],
  ["bel/U", BEL_U],
]);

interface CaptureHoist {
  readonly bindings: [string, JsonExpr][];
  readonly byObj: Map<object, string>;
  nextId: number;
  readonly used: Set<string>;
}

const collectStrings = (expr: JsonExpr, out: Set<string>): void => {
  if (typeof expr === "string") {
    out.add(expr);
    return;
  }
  if (Array.isArray(expr)) {
    for (const item of expr) {
      collectStrings(item as JsonExpr, out);
    }
    return;
  }
  if (expr !== null && typeof expr === "object") {
    for (const [k, v] of Object.entries(expr)) {
      out.add(k);
      collectStrings(v, out);
    }
  }
};

const freshCap = (hoist: CaptureHoist): string => {
  while (true) {
    const sym = `__cap${hoist.nextId}`;
    hoist.nextId += 1;
    if (!hoist.used.has(sym)) {
      hoist.used.add(sym);
      return sym;
    }
  }
};

const hoistRef = (hoist: CaptureHoist, rhs: JsonExpr): string => {
  const sym = freshCap(hoist);
  hoist.bindings.push([sym, rhs]);
  return sym;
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
  const nextSeen = new Set(seen);
  nextSeen.add(targetObj);
  let rhs: JsonExpr;
  if (val.tag === "closure") {
    const c = val.closure;
    const mkFn = (cl: typeof c, extraBound: readonly string[]): JsonExpr => {
      collectStrings(cl.body, hoist.used);
      const b = new Set([...extraBound, ...cl.params]);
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
    let bodyExpr: JsonExpr | undefined =
      t.state.tag === "forced"
        ? inlineRuntimeVal(t.state.value, new Set(), nextSeen, hoist)
        : undefined;
    if (bodyExpr === undefined) {
      collectStrings(t.body, hoist.used);
      bodyExpr = inlineNode(t.body, t.env, new Set(), nextSeen, hoist, false);
    }
    rhs = ["delay", bodyExpr];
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
      const def = DEFAULT_BELS.get(expr);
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
      if (head === "adt" && typeof expr[1] === "string") {
        return [
          "adt",
          expr[1],
          ...expr.slice(2).map((x) => walk(x as JsonExpr)),
        ];
      }
      if (
        head === "perform" &&
        typeof expr[1] === "string" &&
        expr.length === 3
      ) {
        return ["perform", expr[1], walk(expr[2] as JsonExpr)];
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
        const nextBound = new Set(localBound);
        if (head === "letrec") {
          for (const p of expr[1]) {
            if (Array.isArray(p) && typeof p[0] === "string") {
              nextBound.add(p[0]);
            }
          }
        }
        const nextBindings: JsonExpr[] = expr[1].map((pair) => {
          if (
            !(
              Array.isArray(pair) &&
              typeof pair[0] === "string" &&
              pair.length === 2
            )
          ) {
            return pair as JsonExpr;
          }
          const rhs = pair[1];
          const fnFree = !(
            (head === "letrec" ? localBound : nextBound).has("fn") ||
            env.has("fn")
          );
          const isFnLit =
            fnFree &&
            Array.isArray(rhs) &&
            rhs[0] === "fn" &&
            Array.isArray(rhs[1]) &&
            rhs.length >= 3;
          const rewritten: JsonExpr = isFnLit
            ? [
                "fn",
                rhs[1],
                walk(rhs[2] as JsonExpr, addParams(nextBound, rhs[1], pair[0])),
              ]
            : walk(rhs as JsonExpr, nextBound);
          nextBound.add(pair[0]);
          return [pair[0], rewritten];
        });
        return [head, nextBindings, walk(expr[2] as JsonExpr, nextBound)];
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
            const guarded =
              br.length === 3 &&
              Array.isArray(br[1]) &&
              br[1].length === 2 &&
              br[1][0] === "when";
            if (br.length !== 2 && !guarded) {
              return br as JsonExpr;
            }
            const bBound = new Set(localBound);
            collectPatVars(br[0] as JsonExpr, bBound);
            return guarded
              ? [
                  br[0] as JsonExpr,
                  [
                    "when",
                    walk((br[1] as readonly JsonExpr[])[1] as JsonExpr, bBound),
                  ],
                  walk(br[2] as JsonExpr, bBound),
                ]
              : [br[0] as JsonExpr, walk(br[1] as JsonExpr, bBound)];
          }),
        ];
      }
      if (
        head === "handle" &&
        Array.isArray(expr[2]) &&
        (expr.length === 3 || expr.length === 4)
      ) {
        const nextClauses = expr[2].map(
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
        const out: JsonExpr[] = [
          "handle",
          walk(expr[1] as JsonExpr),
          nextClauses,
        ];
        if (expr.length === 4) {
          const ret = expr[3];
          out.push(
            Array.isArray(ret) && ret.length === 2 && typeof ret[0] === "string"
              ? [
                  ret[0],
                  walk(ret[1] as JsonExpr, addParams(localBound, [ret[0]])),
                ]
              : (ret as JsonExpr)
          );
        }
        return out;
      }
    }
    return expr.map((item) => walk(item as JsonExpr));
  }
  const out: Record<string, JsonExpr> = {};
  for (const [k, v] of Object.entries(expr)) {
    setOwnProp(out, k, walk(v));
  }
  return out;
};

/** Hygienically hoists captured lexical `let` bindings into a root `let` for self-contained snapshots. */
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
