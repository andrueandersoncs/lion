/**
 * Layer 5a: Canonical Primitives for the 5-in-1 JSON S-expression kernel.
 * One canonical operator name per concept (no synonym aliases).
 */
import {
  compDone,
  compPure,
  err,
  type Outcome,
  ok,
  requireCap,
} from "./effect.ts";
import {
  type EvalComp,
  expectData,
  FIXED_ARITY,
  type KernelState,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-context.ts";
import { applyExtraPrimitive } from "./eval-primitives-extra.ts";
import {
  RAT_ZERO,
  rat,
  ratAdd,
  ratCmp,
  ratDiv,
  ratMul,
  ratSub,
} from "./rational.ts";
import { mergeKv3, prollyRoot } from "./storage.ts";
import {
  type BEL_T,
  belAnd,
  belJoinK,
  belMeetK,
  belNot,
  belOr,
  fits,
  objGet,
  objSet,
  V_FALSE,
  V_NULL,
  V_TRUE,
  type Val,
  vArr,
  valEq,
  vBel,
  vBool,
  vObj,
  vRat,
  vStr,
} from "./value.ts";

export {
  type Closure,
  defaultEnv,
  type EffOp,
  type Env,
  type EvalComp,
  expectData,
  FIXED_ARITY,
  type HostFn,
  isDataVal,
  type JsonExpr,
  KernelState,
  type LazyThunk,
  makeHostFn,
  PRIM_NAMES,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-context.ts";

/* ── Canonical Primitive Operations ────────────────────────────────────── */

const reqRat = (
  v: RuntimeVal | undefined,
  op: string
): Outcome<ReturnType<typeof rat>, string> =>
  v !== undefined && v.tag === "rat"
    ? ok(v.value)
    : err(`${op}: expected rational`);

const reqBool = (
  v: RuntimeVal | undefined,
  op: string
): Outcome<boolean, string> =>
  v !== undefined && v.tag === "bool"
    ? ok(v.value)
    : err(`${op}: expected boolean`);

const reqBel = (
  v: RuntimeVal | undefined,
  op: string
): Outcome<typeof BEL_T, string> =>
  v !== undefined && v.tag === "bel"
    ? ok(v.value)
    : err(`${op}: expected Bel value`);

const reqStr = (
  v: RuntimeVal | undefined,
  op: string
): Outcome<string, string> =>
  v !== undefined && v.tag === "str"
    ? ok(v.value)
    : err(`${op}: expected string`);

const reqBigInt = (
  v: RuntimeVal | undefined,
  op: string
): Outcome<bigint, string> =>
  v !== undefined && v.tag === "rat" && v.value.den === 1n
    ? ok(v.value.num)
    : err(`${op}: expected integer rational`);

const done = (o: Outcome<RuntimeVal, string>): EvalComp<RuntimeVal> =>
  compDone(o);
const pure = (v: RuntimeVal): EvalComp<RuntimeVal> => compPure(v);

export const applyPrimitive = (
  name: string,
  args: readonly RuntimeVal[],
  state: KernelState
): EvalComp<RuntimeVal> => {
  const arity = FIXED_ARITY[name];
  if (arity !== undefined && args.length !== arity) {
    return done(
      err(`${name}: expected ${arity} argument(s), got ${args.length}`)
    );
  }
  switch (name) {
    case "+": {
      let acc = RAT_ZERO;
      for (const a of args) {
        const r = reqRat(a, "+");
        if (r.tag !== "ok") {
          return done(r);
        }
        acc = ratAdd(acc, r.value);
      }
      return pure(vRat(acc));
    }
    case "-": {
      if (args.length === 0) {
        return done(err("-: expected at least 1 argument"));
      }
      const first = reqRat(args[0], "-");
      if (first.tag !== "ok") {
        return done(first);
      }
      if (args.length === 1) {
        return pure(vRat(ratSub(RAT_ZERO, first.value)));
      }
      let acc = first.value;
      for (let i = 1; i < args.length; i++) {
        const r = reqRat(args[i], "-");
        if (r.tag !== "ok") {
          return done(r);
        }
        acc = ratSub(acc, r.value);
      }
      return pure(vRat(acc));
    }
    case "*": {
      let acc = rat(1n);
      for (const a of args) {
        const r = reqRat(a, "*");
        if (r.tag !== "ok") {
          return done(r);
        }
        acc = ratMul(acc, r.value);
      }
      return pure(vRat(acc));
    }
    case "/": {
      const a = reqRat(args[0], "/");
      const b = reqRat(args[1], "/");
      if (a.tag !== "ok") {
        return done(a);
      }
      if (b.tag !== "ok") {
        return done(b);
      }
      if (b.value.num === 0n) {
        return done(err("/: division by zero"));
      }
      return pure(vRat(ratDiv(a.value, b.value)));
    }
    case "=": {
      const a = expectData(args[0], "=");
      const b = expectData(args[1], "=");
      if (a.tag !== "ok") {
        return done(a);
      }
      if (b.tag !== "ok") {
        return done(b);
      }
      return pure(vBool(valEq(a.value, b.value)));
    }
    case "<":
    case "<=":
    case ">":
    case ">=": {
      const a = reqRat(args[0], name);
      const b = reqRat(args[1], name);
      if (a.tag !== "ok") {
        return done(a);
      }
      if (b.tag !== "ok") {
        return done(b);
      }
      const c = ratCmp(a.value, b.value);
      return pure(
        vBool(
          name === "<"
            ? c < 0
            : name === "<="
              ? c <= 0
              : name === ">"
                ? c > 0
                : c >= 0
        )
      );
    }
    case "and": {
      for (const a of args) {
        const b = reqBool(a, "and");
        if (b.tag !== "ok") {
          return done(b);
        }
        if (!b.value) {
          return pure(V_FALSE);
        }
      }
      return pure(V_TRUE);
    }
    case "or": {
      for (const a of args) {
        const b = reqBool(a, "or");
        if (b.tag !== "ok") {
          return done(b);
        }
        if (b.value) {
          return pure(V_TRUE);
        }
      }
      return pure(V_FALSE);
    }
    case "not": {
      const b = reqBool(args[0], "not");
      return b.tag === "ok" ? pure(vBool(!b.value)) : done(b);
    }
    case "list": {
      const items: Val[] = [];
      for (const a of args) {
        const d = expectData(a, "list");
        if (d.tag !== "ok") {
          return done(d);
        }
        items.push(d.value);
      }
      return pure(vArr(items));
    }
    case "len": {
      const a = args[0];
      if (a?.tag === "arr") {
        return pure(vRat(rat(BigInt(a.items.length))));
      }
      if (a?.tag === "str") {
        return pure(vRat(rat(BigInt(a.value.length))));
      }
      if (a?.tag === "obj") {
        return pure(vRat(rat(BigInt(a.fields.length))));
      }
      return done(err("len: expected array, string, or object"));
    }
    case "nth": {
      const arr = args[0];
      const idx = reqBigInt(args[1], "nth");
      if (arr?.tag !== "arr") {
        return done(err("nth: expected array"));
      }
      if (idx.tag !== "ok") {
        return done(idx);
      }
      const item = arr.items[Number(idx.value)];
      return item === undefined
        ? done(err(`nth: index ${idx.value} out of bounds`))
        : pure(item);
    }
    case "concat": {
      if (args.length === 0) {
        return pure(vArr([]));
      }
      if (args[0]?.tag === "str") {
        let out = "";
        for (const a of args) {
          if (a.tag !== "str") {
            return done(err("concat: cannot mix strings and non-strings"));
          }
          out += a.value;
        }
        return pure(vStr(out));
      }
      const out: Val[] = [];
      for (const a of args) {
        if (a.tag !== "arr") {
          return done(err("concat: expected arrays or strings"));
        }
        out.push(...a.items);
      }
      return pure(vArr(out));
    }
    case "get": {
      const obj = args[0];
      const key = reqStr(args[1], "get");
      if (obj?.tag !== "obj") {
        return done(err("get: expected object"));
      }
      if (key.tag !== "ok") {
        return done(key);
      }
      return pure(objGet(obj, key.value) ?? V_NULL);
    }
    case "set": {
      const obj = args[0];
      const key = reqStr(args[1], "set");
      if (obj?.tag !== "obj") {
        return done(err("set: expected object"));
      }
      if (key.tag !== "ok") {
        return done(key);
      }
      const val = expectData(args[2], "set");
      return val.tag === "ok"
        ? pure(objSet(obj, key.value, val.value))
        : done(val);
    }
    case "keys":
      return args[0]?.tag === "obj"
        ? pure(vArr(args[0].fields.map(([k]) => vStr(k))))
        : done(err("keys: expected object"));
    case "fits?": {
      const val = expectData(args[0], "fits?");
      const sVal = expectData(args[1], "fits?");
      if (val.tag !== "ok") {
        return done(val);
      }
      if (sVal.tag !== "ok") {
        return done(sVal);
      }
      const schema = parseSchemaVal(sVal.value);
      return schema.tag === "ok"
        ? pure(vBool(fits(val.value, schema.value)))
        : done(schema);
    }
    case "bel/and":
    case "bel/or":
    case "bel/join-k":
    case "bel/meet-k": {
      const a = reqBel(args[0], name);
      const b = reqBel(args[1], name);
      if (a.tag !== "ok") {
        return done(a);
      }
      if (b.tag !== "ok") {
        return done(b);
      }
      return pure(
        vBel(
          name === "bel/and"
            ? belAnd(a.value, b.value)
            : name === "bel/or"
              ? belOr(a.value, b.value)
              : name === "bel/join-k"
                ? belJoinK(a.value, b.value)
                : belMeetK(a.value, b.value)
        )
      );
    }
    case "bel/not": {
      const a = reqBel(args[0], "bel/not");
      return a.tag === "ok" ? pure(vBel(belNot(a.value))) : done(a);
    }
    case "prolly-root":
      return args[0]?.tag === "obj"
        ? pure(vStr(prollyRoot(args[0].fields)))
        : done(err("prolly-root: expected object"));
    case "store/get": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      const key = reqStr(args[0], "store/get");
      return key.tag === "ok"
        ? pure(state.store.get(key.value) ?? V_NULL)
        : done(key);
    }
    case "store/rev": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      return pure(vRat(rat(state.store.rev)));
    }
    case "store/commit": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      const expected = reqBigInt(args[0], "store/commit");
      const writesObj = args[1];
      if (expected.tag !== "ok") {
        return done(expected);
      }
      if (writesObj?.tag !== "obj") {
        return done(err("store/commit: expected writes object"));
      }
      const res = state.store.commit(expected.value, writesObj.fields);
      if (!res.ok) {
        return pure(
          vObj([
            ["ok", V_FALSE],
            ["expected", vRat(rat(res.expected))],
            ["actual", vRat(rat(res.actual))],
          ])
        );
      }
      state.store = res.store;
      return pure(
        vObj([
          ["ok", V_TRUE],
          ["rev", vRat(rat(res.store.rev))],
          ["root", vStr(res.store.root())],
        ])
      );
    }
    case "bitemp/append": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      if (args.length < 5 || args.length > 6) {
        return done(
          err(
            "bitemp/append: expected 5-6 arguments (key, val, tx, from, to, [weight])"
          )
        );
      }
      const key = reqStr(args[0], "bitemp/append");
      const val = expectData(args[1], "bitemp/append");
      const tx = reqBigInt(args[2], "bitemp/append");
      const vFrom = reqBigInt(args[3], "bitemp/append");
      const vTo = reqBigInt(args[4], "bitemp/append");
      const weight =
        args[5] === undefined ? ok(1n) : reqBigInt(args[5], "bitemp/append");
      if (key.tag !== "ok") {
        return done(key);
      }
      if (val.tag !== "ok") {
        return done(val);
      }
      if (tx.tag !== "ok") {
        return done(tx);
      }
      if (vFrom.tag !== "ok") {
        return done(vFrom);
      }
      if (vTo.tag !== "ok") {
        return done(vTo);
      }
      if (weight.tag !== "ok") {
        return done(weight);
      }
      state.bitemp = state.bitemp.append({
        key: key.value,
        val: val.value,
        tx: tx.value,
        validFrom: vFrom.value,
        validTo: vTo.value,
        weight: weight.value,
      });
      return pure(V_TRUE);
    }
    case "bitemp/query": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      const key = reqStr(args[0], "bitemp/query");
      const tx = reqBigInt(args[1], "bitemp/query");
      const vt = reqBigInt(args[2], "bitemp/query");
      if (key.tag !== "ok") {
        return done(key);
      }
      if (tx.tag !== "ok") {
        return done(tx);
      }
      if (vt.tag !== "ok") {
        return done(vt);
      }
      return pure(
        vArr(state.bitemp.valuesForKey(key.value, tx.value, vt.value))
      );
    }
    case "bitemp/excise": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      const key = reqStr(args[0], "bitemp/excise");
      const reason = reqStr(args[1], "bitemp/excise");
      const tx = reqBigInt(args[2], "bitemp/excise");
      if (key.tag !== "ok") {
        return done(key);
      }
      if (reason.tag !== "ok") {
        return done(reason);
      }
      if (tx.tag !== "ok") {
        return done(tx);
      }
      state.bitemp = state.bitemp.excise(key.value, reason.value, tx.value);
      return pure(vRat(rat(BigInt(state.bitemp.auditLog.length))));
    }
    case "bitemp/audit-len": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return done(cap);
      }
      return pure(vRat(rat(BigInt(state.bitemp.auditLog.length))));
    }
    case "merge-kv3": {
      if (
        args[0]?.tag !== "obj" ||
        args[1]?.tag !== "obj" ||
        args[2]?.tag !== "obj"
      ) {
        return done(err("merge-kv3: expected 3 objects (base, left, right)"));
      }
      const res = mergeKv3(
        new Map(args[0].fields),
        new Map(args[1].fields),
        new Map(args[2].fields)
      );
      return pure(
        vObj([
          ["merged", vObj([...res.merged.entries()])],
          ["conflicts", vArr(res.conflicts.map((c) => vStr(c.key)))],
        ])
      );
    }
    default: {
      const extra = applyExtraPrimitive(name, args);
      return extra ?? done(err(`Unknown primitive "${name}"`));
    }
  }
};
