/**
 * Decision #10: Active Disambiguation (`ActiveDisambiguation.lean`).
 * Sound & complete minimax distinguishing probe selection over finite hypotheses,
 * using total canonical structural outcome equality (cycle-safe, BigInt/NaN-safe,
 * and collision-free across `Val`, objects, arrays, and primitives).
 */
import { canonFields, keyCmp, type Val, valKey } from "./value.ts";

const bigGcd = (a: bigint, b: bigint): bigint => {
  let x = a < 0n ? -a : a;
  let y = b < 0n ? -b : b;
  while (y !== 0n) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
};

const denseEvery = (
  arr: readonly unknown[],
  pred: (item: unknown) => boolean
): boolean => {
  for (let i = 0; i < arr.length; i += 1) {
    if (!(i in arr && pred(arr[i]))) {
      return false;
    }
  }
  return true;
};

const isCanonVal = (
  x: unknown,
  seen = new Set<unknown>(),
  memo = new Map<object, boolean>()
): x is Val => {
  if (typeof x !== "object" || x === null || Array.isArray(x)) {
    return false;
  }
  const cached = memo.get(x);
  if (cached !== undefined) {
    return cached;
  }
  if (seen.has(x)) {
    return false;
  }
  seen.add(x);
  const o = x as Record<string, unknown>;
  const keys = Object.keys(o);
  let valid = false;
  switch (o.tag) {
    case "null":
      valid = keys.length === 1;
      break;
    case "bool":
      valid = keys.length === 2 && typeof o.value === "boolean";
      break;
    case "str":
      valid = keys.length === 2 && typeof o.value === "string";
      break;
    case "rat": {
      if (
        keys.length === 2 &&
        typeof o.value === "object" &&
        o.value !== null &&
        !Array.isArray(o.value)
      ) {
        const r = o.value as Record<string, unknown>;
        valid =
          Object.keys(r).length === 2 &&
          typeof r.num === "bigint" &&
          typeof r.den === "bigint" &&
          r.den > 0n &&
          bigGcd(r.num, r.den) === 1n;
      }
      break;
    }
    case "arr":
      valid =
        keys.length === 2 &&
        Array.isArray(o.items) &&
        denseEvery(o.items, (item) => isCanonVal(item, seen, memo));
      break;
    case "obj":
      valid =
        keys.length === 2 &&
        Array.isArray(o.fields) &&
        denseEvery(
          o.fields,
          (f) =>
            Array.isArray(f) &&
            f.length === 2 &&
            0 in f &&
            1 in f &&
            typeof f[0] === "string" &&
            isCanonVal(f[1], seen, memo)
        );
      break;
    case "adt":
      valid =
        keys.length === 3 &&
        typeof o.ctor === "string" &&
        Array.isArray(o.args) &&
        denseEvery(o.args, (arg) => isCanonVal(arg, seen, memo));
      break;
    case "hole":
      valid = keys.length === 2 && typeof o.label === "string";
      break;
    case "bel": {
      if (
        keys.length === 2 &&
        typeof o.value === "object" &&
        o.value !== null &&
        !Array.isArray(o.value)
      ) {
        const b = o.value as Record<string, unknown>;
        valid =
          Object.keys(b).length === 2 &&
          typeof b.lo === "boolean" &&
          typeof b.hi === "boolean";
      }
      break;
    }
    case "unknown":
      valid =
        keys.length === 2 && typeof o.id === "number" && Number.isFinite(o.id);
      break;
    default:
      valid = false;
      break;
  }
  seen.delete(x);
  if (valid) {
    memo.set(x, true);
  }
  return valid;
};

const memoValKey = (
  v: Val,
  memo: Map<object, string>,
  interns: KeyInterns
): string => {
  const cached = memo.get(v);
  if (cached !== undefined) {
    return cached;
  }
  let raw: string;
  switch (v.tag) {
    case "arr":
      raw = `[${v.items.map((item) => memoValKey(item, memo, interns)).join(",")}]`;
      break;
    case "obj":
      raw = `{${canonFields(v.fields)
        .map(
          ([fk, fv]) => `${JSON.stringify(fk)}:${memoValKey(fv, memo, interns)}`
        )
        .join(",")}}`;
      break;
    case "adt":
      raw = `adt:${JSON.stringify(v.ctor)}(${v.args.map((a) => memoValKey(a, memo, interns)).join(",")})`;
      break;
    default:
      raw = valKey(v);
      break;
  }
  const k = compactKey(raw, interns);
  memo.set(v, k);
  return k;
};

interface KeyInterns {
  readonly canonMemo: Map<object, boolean>;
  readonly fns: Map<object, number>;
  readonly keys: Map<string, number>;
  readonly symbols: Map<symbol, number>;
  readonly valKeyMemo: Map<object, string>;
}

const internId = <K>(map: Map<K, number>, key: K): number => {
  const found = map.get(key);
  if (found !== undefined) {
    return found;
  }
  const id = map.size;
  map.set(key, id);
  return id;
};

const compactKey = (raw: string, interns: KeyInterns): string =>
  raw.length <= 64 ? raw : `#${internId(interns.keys, raw)}`;

const structuralKeyInner = (
  o: unknown,
  ancestors: Map<object, number>,
  acyclicMemo: Map<object, string>,
  interns: KeyInterns
): { readonly hasCycle: boolean; readonly key: string } => {
  if (o === null) {
    return { hasCycle: false, key: "null" };
  }
  const t = typeof o;
  if (t === "string") {
    return { hasCycle: false, key: `s:${JSON.stringify(o)}` };
  }
  if (t === "number") {
    if (Number.isNaN(o)) {
      return { hasCycle: false, key: "n:NaN" };
    }
    if (Object.is(o, -0)) {
      return { hasCycle: false, key: "n:0" };
    }
    return { hasCycle: false, key: `n:${String(o)}` };
  }
  if (t === "boolean") {
    return { hasCycle: false, key: `b:${String(o)}` };
  }
  if (t === "bigint") {
    return { hasCycle: false, key: `bi:${(o as bigint).toString()}` };
  }
  if (t === "undefined") {
    return { hasCycle: false, key: "undef" };
  }
  if (t === "symbol") {
    return {
      hasCycle: false,
      key: `sym:${internId(interns.symbols, o as symbol)}`,
    };
  }
  if (t === "function") {
    return {
      hasCycle: false,
      key: `fn:${internId(interns.fns, o as object)}`,
    };
  }
  const obj = o as object;
  const ancDepth = ancestors.get(obj);
  if (ancDepth !== undefined) {
    return { hasCycle: true, key: `@cycle:${ancestors.size - ancDepth}` };
  }
  const memo = acyclicMemo.get(obj);
  if (memo !== undefined) {
    return { hasCycle: false, key: memo };
  }
  if (isCanonVal(obj, new Set(), interns.canonMemo)) {
    const key = compactKey(
      `v:${memoValKey(obj, interns.valKeyMemo, interns)}`,
      interns
    );
    acyclicMemo.set(obj, key);
    return { hasCycle: false, key };
  }
  if (obj instanceof Date) {
    const ms = obj.getTime();
    return { hasCycle: false, key: `date:${Number.isNaN(ms) ? "NaN" : ms}` };
  }
  if (obj instanceof RegExp) {
    return {
      hasCycle: false,
      key: `re:${JSON.stringify(obj.source)}/${obj.flags}`,
    };
  }
  if (obj instanceof ArrayBuffer) {
    return {
      hasCycle: false,
      key: `buf:ArrayBuffer:${Array.from(new Uint8Array(obj)).join(",")}`,
    };
  }
  if (
    typeof SharedArrayBuffer !== "undefined" &&
    obj instanceof SharedArrayBuffer
  ) {
    return {
      hasCycle: false,
      key: `buf:SharedArrayBuffer:${Array.from(new Uint8Array(obj)).join(",")}`,
    };
  }
  if (ArrayBuffer.isView(obj)) {
    const bytes = new Uint8Array(obj.buffer, obj.byteOffset, obj.byteLength);
    const ctorName =
      (obj.constructor as { readonly name?: string } | undefined)?.name ??
      "View";
    return {
      hasCycle: false,
      key: `buf:${ctorName}:${Array.from(bytes).join(",")}`,
    };
  }
  ancestors.set(obj, ancestors.size);
  let hasCycle = false;
  let key: string;
  try {
    if (Array.isArray(obj)) {
      const parts: string[] = [];
      for (let i = 0; i < obj.length; i += 1) {
        if (i in obj) {
          const r = structuralKeyInner(obj[i], ancestors, acyclicMemo, interns);
          hasCycle ||= r.hasCycle;
          parts.push(r.key);
        } else {
          parts.push("hole");
        }
      }
      key = `[${parts.join(",")}]`;
    } else if (obj instanceof Set) {
      const parts: string[] = [];
      for (const item of obj) {
        const r = structuralKeyInner(item, ancestors, acyclicMemo, interns);
        hasCycle ||= r.hasCycle;
        parts.push(r.key);
      }
      key = `set:[${parts.sort(keyCmp).join(",")}]`;
    } else if (obj instanceof Map) {
      const parts: string[] = [];
      for (const [mk, mv] of obj) {
        const rk = structuralKeyInner(mk, ancestors, acyclicMemo, interns);
        const rv = structuralKeyInner(mv, ancestors, acyclicMemo, interns);
        hasCycle ||= rk.hasCycle || rv.hasCycle;
        parts.push(`${rk.key}=>${rv.key}`);
      }
      key = `map:[${parts.sort(keyCmp).join(",")}]`;
    } else {
      const rec = obj as Record<string, unknown>;
      const keys = Object.keys(rec).sort(keyCmp);
      const parts: string[] = [];
      for (const k of keys) {
        const r = structuralKeyInner(rec[k], ancestors, acyclicMemo, interns);
        hasCycle ||= r.hasCycle;
        parts.push(`${JSON.stringify(k)}:${r.key}`);
      }
      const prefix =
        obj instanceof Error
          ? `err:${JSON.stringify(obj.name)}:${JSON.stringify(obj.message)}:`
          : "";
      key = `${prefix}{${parts.join(",")}}`;
    }
  } finally {
    ancestors.delete(obj);
  }
  const finalKey = hasCycle ? key : compactKey(key, interns);
  if (!hasCycle) {
    acyclicMemo.set(obj, finalKey);
  }
  return { hasCycle, key: finalKey };
};

const outcomeKey = (o: unknown, interns: KeyInterns): string =>
  structuralKeyInner(o, new Map<object, number>(), new Map(), interns).key;

export interface Hypothesis<P, O> {
  readonly id: string;
  readonly predict: (probe: P) => O;
}

export interface Observation<P, O> {
  readonly outcome: O;
  readonly probe: P;
}

export type DisambiguationResult<P, O> =
  | { readonly status: "inconsistent" }
  | { readonly status: "resolved"; readonly winner: Hypothesis<P, O> }
  | {
      readonly status: "probe";
      readonly probe: P;
      readonly witnessPair: readonly [string, string];
      readonly worstCaseRemaining: number;
    }
  | {
      readonly status: "indistinguishable";
      readonly remaining: readonly Hypothesis<P, O>[];
    };

/**
 * Filters to hypotheses consistent with `observations` and selects the minimax
 * distinguishing probe guaranteed to strictly reduce worst-case ambiguity.
 */
export const findDistinguishingProbe = <P, O>(
  hypotheses: readonly Hypothesis<P, O>[],
  probes: readonly P[],
  observations: readonly Observation<P, O>[]
): DisambiguationResult<P, O> => {
  const interns: KeyInterns = {
    canonMemo: new Map(),
    fns: new Map(),
    keys: new Map(),
    symbols: new Map(),
    valKeyMemo: new Map(),
  };
  const consistent = hypotheses.filter((h) =>
    observations.every(
      (obs) =>
        outcomeKey(h.predict(obs.probe), interns) ===
        outcomeKey(obs.outcome, interns)
    )
  );
  if (consistent.length === 0) {
    return { status: "inconsistent" };
  }
  if (consistent.length === 1) {
    return { status: "resolved", winner: consistent[0] as Hypothesis<P, O> };
  }

  let bestProbe: P | undefined;
  let bestWorst = consistent.length;
  let bestPair: readonly [string, string] | undefined;

  for (const probe of probes) {
    const buckets = new Map<string, string[]>();
    for (const h of consistent) {
      const k = outcomeKey(h.predict(probe), interns);
      let list = buckets.get(k);
      if (list === undefined) {
        list = [];
        buckets.set(k, list);
      }
      list.push(h.id);
    }
    if (buckets.size <= 1) {
      continue;
    }
    let worst = 0;
    for (const b of buckets.values()) {
      if (b.length > worst) {
        worst = b.length;
      }
    }
    if (worst < bestWorst) {
      bestWorst = worst;
      bestProbe = probe;
      const keys = [...buckets.keys()];
      const b0 = buckets.get(keys[0] as string) as string[];
      const b1 = buckets.get(keys[1] as string) as string[];
      bestPair = [b0[0] as string, b1[0] as string];
    }
  }

  if (bestProbe !== undefined && bestPair !== undefined) {
    return {
      status: "probe",
      probe: bestProbe,
      witnessPair: bestPair,
      worstCaseRemaining: bestWorst,
    };
  }
  return { status: "indistinguishable", remaining: consistent };
};
