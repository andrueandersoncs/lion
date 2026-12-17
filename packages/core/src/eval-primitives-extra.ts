/**
 * Layer 5a (extra): Pure non-overlapping collection, string, JSON, hash, and
 * schema-subtyping primitives delegated from `eval-primitives.ts`.
 */
import { compDone, compPure, err, type Outcome, ok } from "./effect.ts";
import {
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

/** Evaluates extra pure primitives; returns `undefined` if `name` is not handled here. */
export const applyExtraPrimitive = (
  name: string,
  args: readonly RuntimeVal[]
): EvalComp<RuntimeVal> | undefined => {
  switch (name) {
    case "subschema?": {
      const subV = expectData(args[0], "subschema?");
      const supV = expectData(args[1], "subschema?");
      if (subV.tag !== "ok") {
        return done(subV);
      }
      if (supV.tag !== "ok") {
        return done(supV);
      }
      const subS = parseSchemaVal(subV.value);
      const supS = parseSchemaVal(supV.value);
      if (subS.tag !== "ok") {
        return done(subS);
      }
      if (supS.tag !== "ok") {
        return done(supS);
      }
      return pure(vBool(schemaIncludes(subS.value, supS.value)));
    }
    case "vals":
      return args[0]?.tag === "obj"
        ? pure(vArr(args[0].fields.map(([, v]) => v)))
        : done(err("vals: expected object"));
    case "del": {
      const obj = args[0];
      const key = reqStr(args[1], "del");
      if (obj?.tag !== "obj") {
        return done(err("del: expected object"));
      }
      if (key.tag !== "ok") {
        return done(key);
      }
      return pure(vObj(obj.fields.filter(([k]) => k !== key.value)));
    }
    case "merge": {
      const a = args[0];
      const b = args[1];
      if (a?.tag !== "obj" || b?.tag !== "obj") {
        return done(err("merge: expected 2 objects"));
      }
      // Right-biased merge: pass b's fields before a's so first-write-wins canonFields prefers b.
      return pure(vObj([...b.fields, ...a.fields]));
    }
    case "str/join": {
      const arr = args[0];
      const sep = reqStr(args[1], "str/join");
      if (arr?.tag !== "arr") {
        return done(err("str/join: expected array of strings"));
      }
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
    case "str/split": {
      const s = reqStr(args[0], "str/split");
      const sep = reqStr(args[1], "str/split");
      if (s.tag !== "ok") {
        return done(s);
      }
      if (sep.tag !== "ok") {
        return done(sep);
      }
      return pure(vArr(s.value.split(sep.value).map(vStr)));
    }
    case "str/trim": {
      const s = reqStr(args[0], "str/trim");
      return s.tag === "ok" ? pure(vStr(s.value.trim())) : done(s);
    }
    case "str/lower": {
      const s = reqStr(args[0], "str/lower");
      return s.tag === "ok" ? pure(vStr(s.value.toLowerCase())) : done(s);
    }
    case "str/includes?": {
      const s = reqStr(args[0], "str/includes?");
      const sub = reqStr(args[1], "str/includes?");
      if (s.tag !== "ok") {
        return done(s);
      }
      if (sub.tag !== "ok") {
        return done(sub);
      }
      return pure(vBool(s.value.includes(sub.value)));
    }
    case "sha256": {
      const s = reqStr(args[0], "sha256");
      return s.tag === "ok" ? pure(vStr(sha256Hex(s.value))) : done(s);
    }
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
    case "typeof": {
      const v = args[0];
      if (v === undefined) {
        return done(err("typeof: missing argument"));
      }
      return pure(vStr(v.tag));
    }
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
  if (name === "map") {
    if (args.length !== 2 || args[1]?.tag !== "arr") {
      return mDone(err("map: expected (fn, array)"));
    }
    const fn = args[0] as RuntimeVal;
    return runIter<Val[]>(
      args[1].items,
      0,
      [],
      (acc, item) =>
        mBind(apply(fn, [item], state), (res) => {
          const d = expectData(res, "map");
          if (d.tag !== "ok") {
            return mDone(d);
          }
          acc.push(d.value);
          return mPure(acc);
        }),
      vArr
    );
  }
  if (name === "filter") {
    if (args.length !== 2 || args[1]?.tag !== "arr") {
      return mDone(err("filter: expected (pred, array)"));
    }
    const pred = args[0] as RuntimeVal;
    return runIter<Val[]>(
      args[1].items,
      0,
      [],
      (acc, item) =>
        mBind(apply(pred, [item], state), (res) => {
          if (res.tag !== "bool") {
            return mDone(err("filter: predicate must return boolean"));
          }
          if (res.value) {
            acc.push(item);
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
    collectStrings(c.body, hoist.used);
    const fnBound = new Set(c.params);
    for (const p of c.params) {
      hoist.used.add(p);
    }
    if (c.name !== undefined) {
      fnBound.add(c.name);
      hoist.used.add(c.name);
    }
    const fnExpr: JsonExpr = [
      "fn",
      [...c.params],
      inlineNode(c.body, c.env, fnBound, nextSeen, hoist, false),
    ];
    rhs = c.name === undefined ? fnExpr : ["let", [[c.name, fnExpr]], c.name];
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
  if (
    expr === undefined ||
    expr === null ||
    typeof expr === "boolean" ||
    typeof expr === "number"
  ) {
    return expr;
  }
  if (typeof expr === "string") {
    if ((preserveLogicVars && expr.startsWith("?")) || localBound.has(expr)) {
      return expr;
    }
    const val = env.get(expr);
    if (val === undefined) {
      return expr;
    }
    if (val.tag === "prim" && val.name === expr) {
      return expr;
    }
    if (val.tag === "bel") {
      const def = DEFAULT_BELS.get(expr);
      if (
        def !== undefined &&
        val.value.lo === def.lo &&
        val.value.hi === def.hi
      ) {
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
        const nextBound = new Set(localBound);
        for (const p of expr[1]) {
          if (typeof p === "string") {
            nextBound.add(p);
          }
        }
        return ["fn", expr[1], walk(expr[2] as JsonExpr, nextBound)];
      }
      if (head === "let" && Array.isArray(expr[1]) && expr.length >= 3) {
        const nextBound = new Set(localBound);
        const nextBindings: JsonExpr[] = [];
        for (const pair of expr[1]) {
          if (
            Array.isArray(pair) &&
            typeof pair[0] === "string" &&
            pair.length === 2
          ) {
            const isFnLit =
              !(nextBound.has("fn") || env.has("fn")) &&
              Array.isArray(pair[1]) &&
              pair[1][0] === "fn";
            if (isFnLit && Array.isArray(pair[1][1]) && pair[1].length >= 3) {
              const fnBound = new Set(nextBound);
              fnBound.add(pair[0]);
              for (const p of pair[1][1]) {
                if (typeof p === "string") {
                  fnBound.add(p);
                }
              }
              nextBindings.push([
                pair[0],
                ["fn", pair[1][1], walk(pair[1][2] as JsonExpr, fnBound)],
              ]);
            } else {
              nextBindings.push([
                pair[0],
                walk(pair[1] as JsonExpr, nextBound),
              ]);
            }
            nextBound.add(pair[0]);
          } else {
            nextBindings.push(pair as JsonExpr);
          }
        }
        return ["let", nextBindings, walk(expr[2] as JsonExpr, nextBound)];
      }
      if (
        head === "catch" &&
        expr.length === 4 &&
        typeof expr[2] === "string"
      ) {
        const nextBound = new Set(localBound);
        nextBound.add(expr[2]);
        return [
          "catch",
          walk(expr[1] as JsonExpr),
          expr[2],
          walk(expr[3] as JsonExpr, nextBound),
        ];
      }
      if (head === "match" && expr.length >= 3) {
        const out: JsonExpr[] = ["match", walk(expr[1] as JsonExpr)];
        for (let i = 2; i < expr.length; i += 1) {
          const branch = expr[i];
          if (Array.isArray(branch) && branch.length === 2) {
            const bBound = new Set(localBound);
            collectPatVars(branch[0] as JsonExpr, bBound);
            out.push([
              branch[0] as JsonExpr,
              walk(branch[1] as JsonExpr, bBound),
            ]);
          } else {
            out.push(branch as JsonExpr);
          }
        }
        return out;
      }
      if (head === "handle" && Array.isArray(expr[2]) && expr.length >= 3) {
        const nextClauses = expr[2].map((c) => {
          if (
            Array.isArray(c) &&
            c.length === 4 &&
            typeof c[1] === "string" &&
            typeof c[2] === "string"
          ) {
            const cBound = new Set(localBound);
            cBound.add(c[1]);
            cBound.add(c[2]);
            return [
              c[0] as JsonExpr,
              c[1],
              c[2],
              walk(c[3] as JsonExpr, cBound),
            ];
          }
          return c as JsonExpr;
        });
        return ["handle", walk(expr[1] as JsonExpr), nextClauses];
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
