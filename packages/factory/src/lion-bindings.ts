/**
 * Pure deterministic host bindings and canonical value/fact helpers shared by
 * all `@lionlang/factory` Lion 5-in-1 kernel sessions.
 */

import {
  err,
  expectData,
  type HostFn,
  isDataVal,
  type JsonExpr,
  keyCmp,
  makeHostFn,
  objGet,
  ok,
  parseRational,
  type RuntimeVal,
  rat,
  ratCmp,
  ratFromNumber,
  ratToNumber,
  ratToString,
  V_NULL,
  type Val,
  vArr,
  valEq,
  valFromJson,
  valKey,
  vBool,
  vObj,
  vRat,
  vStr,
} from "@lionlang/core";

/** Quotes string and nested object/array arguments in a ground fact tuple for canonical 5-in-1 Lion. */
export const quoteArgExpr = (arg: unknown): JsonExpr => {
  if (Array.isArray(arg) && arg.length === 2 && arg[0] === "quote") {
    return arg as JsonExpr;
  }
  if (arg === null || typeof arg === "boolean" || typeof arg === "number") {
    return arg;
  }
  return ["quote", arg as JsonExpr];
};

/** Converts a raw fact tuple `[rel, ...args]` into a canonical single-atom `["fact", rel, ...quotedArgs]`. */
export const quoteFactExpr = (tuple: readonly unknown[]): JsonExpr => {
  const [rel, ...args] = tuple;
  if (typeof rel !== "string") {
    throw new Error("Expected string relation name in fact tuple");
  }
  return ["fact", rel, ...args.map(quoteArgExpr)];
};

/** Quotes literal arguments of a relation atom `[rel, ...args]` without adding `"fact"`. */
export const quoteFactTuple = (
  tuple: readonly unknown[]
): readonly unknown[] => [
  tuple[0],
  ...tuple.slice(1).map((arg) => {
    if (Array.isArray(arg) && arg.length === 2 && arg[0] === "quote") {
      return arg;
    }
    return typeof arg === "string" || (arg !== null && typeof arg === "object")
      ? ["quote", arg]
      : arg;
  }),
];

/** Converts a `Val` to plain JS JSON, projecting exact rationals to JS numbers. */
export const valToJs = (v: Val): unknown => {
  switch (v.tag) {
    case "null":
      return null;
    case "bool":
      return v.value;
    case "str":
      return v.value;
    case "rat":
      return ratToNumber(v.value);
    case "arr":
      return v.items.map(valToJs);
    case "obj": {
      const out: Record<string, unknown> = {};
      for (const [k, fv] of v.fields) {
        Object.defineProperty(out, k, {
          configurable: true,
          enumerable: true,
          value: valToJs(fv),
          writable: true,
        });
      }
      return out;
    }
    case "bel":
      return v.value;
    case "adt":
      return {
        $adt: v.ctor,
        args: v.args.map(valToJs),
      };
    case "unknown":
      return { $unknown: v.id };
    case "hole":
      return { $hole: v.label };
    default: {
      const exhaustive: never = v;
      return exhaustive;
    }
  }
};

/** Converts a runtime value to plain JSON (normalizing exact rationals to numbers). */
export const runtimeValToJson = (v: RuntimeVal): unknown =>
  isDataVal(v) ? valToJs(v) : null;

const host = (name: string, fn: HostFn): readonly [string, RuntimeVal] => [
  name,
  makeHostFn(name, fn, "pure"),
];

const reqStr = (v: RuntimeVal | undefined, op: string) =>
  v?.tag === "str" ? ok(v.value) : err(`${op}: expected string`);

const reqInt = (v: RuntimeVal | undefined, op: string) =>
  v?.tag === "rat" && v.value.den === 1n
    ? ok(Number(v.value.num))
    : err(`${op}: expected integer`);

const regexCache = new Map<string, RegExp>();

const getRegExp = (pattern: string, flags: string): RegExp => {
  const key = `${flags}\0${pattern}`;
  let re = regexCache.get(key);
  if (re === undefined) {
    re = new RegExp(pattern, flags);
    if (regexCache.size > 256) {
      regexCache.clear();
    }
    regexCache.set(key, re);
  }
  re.lastIndex = 0;
  return re;
};

const cmpDataVal = (a: Val, b: Val): number => {
  if (a.tag === "str" && b.tag === "str") {
    return keyCmp(a.value, b.value);
  }
  if (a.tag === "rat" && b.tag === "rat") {
    return ratCmp(a.value, b.value);
  }
  return keyCmp(valKey(a), valKey(b));
};

/** Pure deterministic host bindings extending `@lionlang/core`'s `defaultEnv()` for Factory Lion programs. */
export const FACTORY_HOST_BINDINGS: Readonly<Record<string, RuntimeVal>> =
  Object.fromEntries([
    host("str/starts-with?", (args) => {
      const s = reqStr(args[0], "str/starts-with?");
      const p = reqStr(args[1], "str/starts-with?");
      if (s.tag !== "ok") {
        return s;
      }
      if (p.tag !== "ok") {
        return p;
      }
      return ok(vBool(s.value.startsWith(p.value)));
    }),
    host("str/ends-with?", (args) => {
      const s = reqStr(args[0], "str/ends-with?");
      const p = reqStr(args[1], "str/ends-with?");
      if (s.tag !== "ok") {
        return s;
      }
      if (p.tag !== "ok") {
        return p;
      }
      return ok(vBool(s.value.endsWith(p.value)));
    }),
    host("str/slice", (args) => {
      const s = reqStr(args[0], "str/slice");
      const start = reqInt(args[1], "str/slice");
      if (s.tag !== "ok") {
        return s;
      }
      if (start.tag !== "ok") {
        return start;
      }
      if (args[2] === undefined) {
        return ok(vStr(s.value.slice(start.value)));
      }
      const end = reqInt(args[2], "str/slice");
      return end.tag === "ok"
        ? ok(vStr(s.value.slice(start.value, end.value)))
        : end;
    }),
    host("str/replace-all", (args) => {
      const s = reqStr(args[0], "str/replace-all");
      const from = reqStr(args[1], "str/replace-all");
      const to = reqStr(args[2], "str/replace-all");
      if (s.tag !== "ok") {
        return s;
      }
      if (from.tag !== "ok") {
        return from;
      }
      if (to.tag !== "ok") {
        return to;
      }
      return ok(vStr(s.value.replaceAll(from.value, to.value)));
    }),
    host("str/matches?", (args) => {
      const s = reqStr(args[0], "str/matches?");
      const pat = reqStr(args[1], "str/matches?");
      if (s.tag !== "ok") {
        return s;
      }
      if (pat.tag !== "ok") {
        return pat;
      }
      const extra = args[2]?.tag === "str" ? args[2].value : "";
      const flags = extra.includes("u") ? extra : `${extra}u`;
      try {
        return ok(vBool(getRegExp(pat.value, flags).test(s.value)));
      } catch (e) {
        return err(`str/matches?: ${String(e)}`);
      }
    }),
    host("str/match-all", (args) => {
      const s = reqStr(args[0], "str/match-all");
      const pat = reqStr(args[1], "str/match-all");
      if (s.tag !== "ok") {
        return s;
      }
      if (pat.tag !== "ok") {
        return pat;
      }
      const extra = args[2]?.tag === "str" ? args[2].value : "";
      const flags = `g${extra.includes("i") ? "i" : ""}u`;
      try {
        const re = getRegExp(pat.value, flags);
        const out: Val[] = [];
        for (const m of s.value.matchAll(re)) {
          const groups = m
            .slice(1)
            .map((g) => (g === undefined ? V_NULL : vStr(g)));
          out.push(
            vObj([
              ["groups", vArr(groups)],
              ["index", vRat(rat(BigInt(m.index ?? 0)))],
              ["match", vStr(m[0])],
            ])
          );
        }
        return ok(vArr(out));
      } catch (e) {
        return err(`str/match-all: ${String(e)}`);
      }
    }),
    host("str/numbers", (args) => {
      const s = reqStr(args[0], "str/numbers");
      if (s.tag !== "ok") {
        return s;
      }
      const sep = args[1]?.tag === "str" ? args[1].value : ",";
      const cleaned = sep ? s.value.replaceAll(sep, "") : s.value;
      const matches = cleaned.match(/-?\d+(?:\.\d+)?/g) ?? [];
      const nums: Val[] = [];
      for (const token of matches) {
        try {
          nums.push(vRat(parseRational(token)));
        } catch {
          // ignore malformed number token
        }
      }
      return ok(vArr(nums));
    }),
    host("str/lt?", (args) => {
      const a = reqStr(args[0], "str/lt?");
      const b = reqStr(args[1], "str/lt?");
      if (a.tag !== "ok") {
        return a;
      }
      if (b.tag !== "ok") {
        return b;
      }
      return ok(vBool(a.value < b.value));
    }),
    host("num/to-str", (args) => {
      const a = args[0];
      if (a?.tag !== "rat") {
        return err("num/to-str: expected rational");
      }
      if (a.value.den === 1n) {
        return ok(vStr(a.value.num.toString()));
      }
      const num = ratToNumber(a.value);
      return ok(
        vStr(Number.isFinite(num) ? String(num) : ratToString(a.value))
      );
    }),
    host("int?", (args) => {
      const a = args[0];
      return ok(vBool(a?.tag === "rat" && a.value.den === 1n));
    }),
    host("max2", (args) => {
      const a = args[0];
      const b = args[1];
      if (a?.tag !== "rat" || b?.tag !== "rat") {
        return err("max2: expected two rationals");
      }
      return ok(ratCmp(a.value, b.value) >= 0 ? a : b);
    }),
    host("obj/has?", (args) => {
      const obj = args[0];
      const key = reqStr(args[1], "obj/has?");
      if (key.tag !== "ok") {
        return key;
      }
      if (obj?.tag !== "obj") {
        return ok(vBool(false));
      }
      return ok(vBool(objGet(obj, key.value) !== undefined));
    }),
    host("obj/get-or", (args) => {
      const obj = args[0];
      const key = reqStr(args[1], "obj/get-or");
      if (key.tag !== "ok") {
        return key;
      }
      const fallback =
        args[2] === undefined ? ok(V_NULL) : expectData(args[2], "obj/get-or");
      if (fallback.tag !== "ok") {
        return fallback;
      }
      if (obj?.tag !== "obj") {
        return ok(fallback.value);
      }
      return ok(objGet(obj, key.value) ?? fallback.value);
    }),
    host("arr/at", (args) => {
      const arr = args[0];
      const idx = reqInt(args[1], "arr/at");
      if (idx.tag !== "ok") {
        return idx;
      }
      const fallback =
        args[2] === undefined ? ok(V_NULL) : expectData(args[2], "arr/at");
      if (fallback.tag !== "ok") {
        return fallback;
      }
      if (arr?.tag !== "arr") {
        return ok(fallback.value);
      }
      const pos = idx.value < 0 ? arr.items.length + idx.value : idx.value;
      return ok(arr.items[pos] ?? fallback.value);
    }),
    host("arr/index-of", (args) => {
      const arr = args[0];
      if (arr?.tag !== "arr") {
        return ok(vRat(rat(-1n)));
      }
      const target = expectData(args[1], "arr/index-of");
      if (target.tag !== "ok") {
        return target;
      }
      const idx = arr.items.findIndex((item) => valEq(item, target.value));
      return ok(vRat(rat(BigInt(idx))));
    }),
    host("arr/includes?", (args) => {
      const arr = args[0];
      if (arr?.tag !== "arr") {
        return ok(vBool(false));
      }
      const target = expectData(args[1], "arr/includes?");
      if (target.tag !== "ok") {
        return target;
      }
      return ok(vBool(arr.items.some((item) => valEq(item, target.value))));
    }),
    host("arr/sort", (args) => {
      const arr = args[0];
      if (arr?.tag !== "arr") {
        return err("arr/sort: expected array");
      }
      const sorted = [...arr.items].sort(cmpDataVal);
      return ok(vArr(sorted));
    }),
    host("arr/reverse", (args) => {
      const arr = args[0];
      if (arr?.tag !== "arr") {
        return err("arr/reverse: expected array");
      }
      return ok(vArr([...arr.items].reverse()));
    }),
    host("arr/sort-by", (args) => {
      const arr = args[0];
      const keys = args[1];
      if (arr?.tag !== "arr" || keys?.tag !== "arr") {
        return err("arr/sort-by: expected (array, keySpecs)");
      }
      const specs = keys.items
        .filter((k): k is Extract<Val, { tag: "str" }> => k.tag === "str")
        .map((k) =>
          k.value.startsWith("-")
            ? { desc: true, field: k.value.slice(1) }
            : { desc: false, field: k.value }
        );
      const sorted = [...arr.items].sort((a, b) => {
        for (const { desc, field } of specs) {
          const av = a.tag === "obj" ? (objGet(a, field) ?? V_NULL) : V_NULL;
          const bv = b.tag === "obj" ? (objGet(b, field) ?? V_NULL) : V_NULL;
          const d = cmpDataVal(av, bv);
          if (d !== 0) {
            return desc ? -d : d;
          }
        }
        return 0;
      });
      return ok(vArr(sorted));
    }),
    host("arr/range", (args) => {
      const a = reqInt(args[0], "arr/range");
      if (a.tag !== "ok") {
        return a;
      }
      let start = 0;
      let end = a.value;
      if (args[1] !== undefined) {
        const b = reqInt(args[1], "arr/range");
        if (b.tag !== "ok") {
          return b;
        }
        start = a.value;
        end = b.value;
      }
      const len = Math.max(0, end - start);
      return ok(
        vArr(
          Array.from({ length: len }, (_, i) => vRat(rat(BigInt(start + i))))
        )
      );
    }),
    host("arr/unique", (args) => {
      const arr = args[0];
      if (arr?.tag !== "arr") {
        return err("arr/unique: expected array");
      }
      const seen = new Set<string>();
      const out: Val[] = [];
      for (const item of arr.items) {
        const k = valKey(item);
        if (!seen.has(k)) {
          seen.add(k);
          out.push(item);
        }
      }
      return ok(vArr(out));
    }),
    host("json/stringify", (args) => {
      const v = args[0];
      if (v === undefined || !isDataVal(v)) {
        return err("json/stringify: expected data value");
      }
      return ok(vStr(JSON.stringify(valToJs(v))));
    }),
    host("schema/open-fits?", (args) => {
      const value = args[0];
      const pattern = args[1];
      if (value === undefined || pattern === undefined) {
        return ok(vBool(false));
      }
      const fits = (v: Val, p: Val): boolean => {
        if (p.tag === "obj") {
          if (v.tag !== "obj") {
            return false;
          }
          for (const [k, pv] of p.fields) {
            const vv = objGet(v, k);
            if (vv === undefined || !fits(vv, pv)) {
              return false;
            }
          }
          return true;
        }
        if (p.tag === "arr") {
          return (
            v.tag === "arr" &&
            v.items.length === p.items.length &&
            p.items.every((pi, i) => fits(v.items[i] as Val, pi))
          );
        }
        return valEq(v, p);
      };
      return ok(vBool(fits(value as Val, pattern as Val)));
    }),
    host("arr/group-by-key", (args) => {
      const arr = args[0];
      const field = reqStr(args[1], "arr/group-by-key");
      if (arr?.tag !== "arr") {
        return err("arr/group-by-key: expected array");
      }
      if (field.tag !== "ok") {
        return field;
      }
      const groups = new Map<string, Val[]>();
      for (const item of arr.items) {
        const gv = item.tag === "obj" ? objGet(item, field.value) : undefined;
        const gk = gv?.tag === "str" ? gv.value : "";
        let list = groups.get(gk);
        if (list === undefined) {
          list = [];
          groups.set(gk, list);
        }
        list.push(item);
      }
      return ok(
        vObj([...groups.entries()].map(([k, items]) => [k, vArr(items)]))
      );
    }),
  ]);

/** Lifts plain JS values or host functions into `@lionlang/core` `RuntimeVal` bindings. */
export const liftHostBindings = (
  environment?: Readonly<Record<string, unknown>>
): Record<string, RuntimeVal> => {
  const out: Record<string, RuntimeVal> = { ...FACTORY_HOST_BINDINGS };
  if (!environment) {
    return out;
  }
  for (const [k, value] of Object.entries(environment)) {
    if (typeof value === "function") {
      out[k] = makeHostFn(k, (args) => {
        const jsArgs = args.map((a) => (isDataVal(a) ? valToJs(a) : null));
        try {
          return ok(
            valFromJson((value as (...a: unknown[]) => unknown)(...jsArgs))
          );
        } catch (e) {
          return err(e instanceof Error ? e.message : String(e));
        }
      });
    } else if (
      typeof value === "object" &&
      value !== null &&
      "tag" in value &&
      ((value as { tag: unknown }).tag === "host" ||
        (value as { tag: unknown }).tag === "closure" ||
        (value as { tag: unknown }).tag === "prim")
    ) {
      out[k] = value as RuntimeVal;
    } else {
      out[k] = valFromJson(value ?? null);
    }
  }
  return out;
};

/** Exact safe JS rational literal helper. */
export const numVal = (n: number): Val => vRat(ratFromNumber(n));
