/**
 * Canonical Lion value algebra, 4-valued epistemic bilattice (`Bel`), and
 * unified Value-as-Schema (`fits`) corresponding to `CanonicalData.lean` and
 * `Bilattice.lean`.
 */
import {
  parseRational,
  type Rational,
  rat,
  ratCmp,
  ratEq,
  ratFromNumber,
  ratIsInt,
  ratLe,
  ratToString,
} from "./rational.ts";

/* ── 1. Four-Valued Epistemic Bilattice (Bel) ──────────────────────────── */

export interface Bel {
  readonly hi: boolean;
  readonly lo: boolean;
}

export const BEL_T: Bel = Object.freeze({ lo: true, hi: true });
export const BEL_F: Bel = Object.freeze({ lo: false, hi: false });
export const BEL_U: Bel = Object.freeze({ lo: false, hi: true });
export const BEL_C: Bel = Object.freeze({ lo: true, hi: false });

export const belConsistent = (b: Bel): boolean => !b.lo || b.hi;
/** Sound certification (`EffectWP.certifiesSafe`: `b.lo ∧ b.hi`), rejecting both holes (`BEL_U`) and conflicts (`BEL_C`). */
export const belCertifies = (b: Bel): boolean => b.lo && b.hi;
export const belNot = (b: Bel): Bel => ({ lo: !b.hi, hi: !b.lo });
export const belAnd = (a: Bel, b: Bel): Bel => ({
  lo: a.lo && b.lo,
  hi: a.hi && b.hi,
});
export const belOr = (a: Bel, b: Bel): Bel => ({
  lo: a.lo || b.lo,
  hi: a.hi || b.hi,
});
/** Epistemic precision join (`EffectWP.joinK`: `T ⊔_k F = C`). */
export const belJoinK = (a: Bel, b: Bel): Bel => ({
  lo: a.lo || b.lo,
  hi: a.hi && b.hi,
});
export const belMeetK = (a: Bel, b: Bel): Bel => ({
  lo: a.lo && b.lo,
  hi: a.hi || b.hi,
});
export const belLeK = (a: Bel, b: Bel): boolean =>
  (!a.lo || b.lo) && (!b.hi || a.hi);
export const belLeT = (a: Bel, b: Bel): boolean =>
  (!a.lo || b.lo) && (!a.hi || b.hi);

/* ── 2. Canonical Key Order & Sorted-Deduplicated Records ──────────────── */

export const keyCmp = (a: string, b: string): -1 | 0 | 1 => {
  let ia = 0;
  let ib = 0;
  while (ia < a.length && ib < b.length) {
    const ca = a.codePointAt(ia) as number;
    const cb = b.codePointAt(ib) as number;
    if (ca < cb) {
      return -1;
    }
    if (ca > cb) {
      return 1;
    }
    ia += ca > 0xff_ff ? 2 : 1;
    ib += cb > 0xff_ff ? 2 : 1;
  }
  if (ia < a.length) {
    return 1;
  }
  if (ib < b.length) {
    return -1;
  }
  return 0;
};

/** First-write-wins key-sorted deduplication matching `CanonicalData.canonFields`. */
export const canonFields = <V>(
  entries: readonly (readonly [string, V])[]
): readonly (readonly [string, V])[] => {
  const seen = new Map<string, V>();
  for (const [k, v] of entries) {
    if (!seen.has(k)) {
      seen.set(k, v);
    }
  }
  return [...seen.entries()].sort(([a], [b]) => keyCmp(a, b));
};

/* ── 3. Canonical Lion Values ──────────────────────────────────────────── */

export type Val =
  | { readonly tag: "null" }
  | { readonly tag: "bool"; readonly value: boolean }
  | { readonly tag: "rat"; readonly value: Rational }
  | { readonly tag: "str"; readonly value: string }
  | { readonly tag: "arr"; readonly items: readonly Val[] }
  | {
      readonly tag: "obj";
      readonly fields: readonly (readonly [string, Val])[];
    }
  | {
      readonly tag: "adt";
      readonly ctor: string;
      readonly args: readonly Val[];
    }
  | { readonly tag: "unknown"; readonly id: number }
  | { readonly tag: "hole"; readonly label: string }
  | { readonly tag: "bel"; readonly value: Bel };

export const V_NULL: Val = Object.freeze({ tag: "null" });
export const V_TRUE: Val = Object.freeze({ tag: "bool", value: true });
export const V_FALSE: Val = Object.freeze({ tag: "bool", value: false });
export const vBool = (b: boolean): Val => (b ? V_TRUE : V_FALSE);
export const vRat = (r: Rational): Val => ({ tag: "rat", value: r });
export const vStr = (s: string): Val => ({ tag: "str", value: s });
export const vArr = (items: readonly Val[]): Val => ({ tag: "arr", items });
export const vObj = (fields: readonly (readonly [string, Val])[]): Val => ({
  tag: "obj",
  fields: canonFields(fields),
});
export const vAdt = (ctor: string, args: readonly Val[] = []): Val => ({
  tag: "adt",
  ctor,
  args,
});
const SKOLEM_BRANDS = new WeakMap<Val, string>();

export const vUnknown = (id: number): Val => {
  if (!Number.isSafeInteger(id)) {
    throw new RangeError(`Invalid unknown id: ${id}`);
  }
  return { tag: "unknown", id };
};

/** Internal non-forgeable factory for DB-minted existential Skolems (not exported from `@lionlang/core`). */
export const vSkolem = (id: number, termKey: string): Val => {
  const v = Object.freeze(vUnknown(id));
  SKOLEM_BRANDS.set(v, termKey);
  return v;
};

/** Returns the non-forgeable Skolem brand of a DB-minted `vUnknown`, or `undefined` for foreign literals. */
export const getSkolemBrand = (v: Val): string | undefined =>
  v.tag === "unknown" ? SKOLEM_BRANDS.get(v) : undefined;
export const vHole = (label = "_"): Val => ({ tag: "hole", label });
export const vBel = (value: Bel): Val => ({ tag: "bel", value });

const TAG_RANK: Record<Val["tag"], number> = {
  null: 0,
  bool: 1,
  rat: 2,
  str: 3,
  arr: 4,
  obj: 5,
  adt: 6,
  unknown: 7,
  hole: 8,
  bel: 9,
};

export const canonVal = (v: Val): Val => {
  switch (v.tag) {
    case "rat":
      return { tag: "rat", value: rat(v.value.num, v.value.den) };
    case "arr":
      return { tag: "arr", items: v.items.map(canonVal) };
    case "obj":
      return {
        tag: "obj",
        fields: canonFields(
          v.fields.map(([k, fv]) => [k, canonVal(fv)] as const)
        ),
      };
    case "adt":
      return { tag: "adt", ctor: v.ctor, args: v.args.map(canonVal) };
    case "null":
    case "bool":
    case "str":
    case "unknown":
    case "hole":
    case "bel":
      return v;
    default: {
      const _exhaustive: never = v;
      return _exhaustive;
    }
  }
};

/** Returns true if `v` is or recursively contains any typed `hole`. */
export const containsHole = (v: Val): boolean => {
  switch (v.tag) {
    case "hole":
      return true;
    case "arr":
      return v.items.some(containsHole);
    case "obj":
      return v.fields.some(([, fv]) => containsHole(fv));
    case "adt":
      return v.args.some(containsHole);
    case "null":
    case "bool":
    case "rat":
    case "str":
    case "unknown":
    case "bel":
      return false;
    default: {
      const _exhaustive: never = v;
      return _exhaustive;
    }
  }
};

export const valCmp = (a: Val, b: Val): -1 | 0 | 1 => {
  if (a.tag !== b.tag) {
    return TAG_RANK[a.tag] < TAG_RANK[b.tag] ? -1 : 1;
  }
  switch (a.tag) {
    case "null":
      return 0;
    case "bool": {
      const bv = (b as Extract<Val, { tag: "bool" }>).value;
      return a.value === bv ? 0 : a.value ? 1 : -1;
    }
    case "rat":
      return ratCmp(a.value, (b as Extract<Val, { tag: "rat" }>).value);
    case "str":
      return keyCmp(a.value, (b as Extract<Val, { tag: "str" }>).value);
    case "arr": {
      const bi = (b as Extract<Val, { tag: "arr" }>).items;
      const len = Math.min(a.items.length, bi.length);
      for (let i = 0; i < len; i++) {
        const c = valCmp(a.items[i] as Val, bi[i] as Val);
        if (c !== 0) {
          return c;
        }
      }
      return a.items.length === bi.length
        ? 0
        : a.items.length < bi.length
          ? -1
          : 1;
    }
    case "obj": {
      const af = canonFields(a.fields);
      const bf = canonFields((b as Extract<Val, { tag: "obj" }>).fields);
      const len = Math.min(af.length, bf.length);
      for (let i = 0; i < len; i++) {
        const [ak, av] = af[i] as readonly [string, Val];
        const [bk, bv] = bf[i] as readonly [string, Val];
        const kc = keyCmp(ak, bk);
        if (kc !== 0) {
          return kc;
        }
        const vc = valCmp(av, bv);
        if (vc !== 0) {
          return vc;
        }
      }
      return af.length === bf.length ? 0 : af.length < bf.length ? -1 : 1;
    }
    case "adt": {
      const bo = b as Extract<Val, { tag: "adt" }>;
      const tc = keyCmp(a.ctor, bo.ctor);
      if (tc !== 0) {
        return tc;
      }
      return valCmp(vArr(a.args), vArr(bo.args));
    }
    case "unknown": {
      const ab = getSkolemBrand(a);
      const bb = getSkolemBrand(b);
      if (ab !== bb) {
        if (ab === undefined) {
          return -1;
        }
        if (bb === undefined) {
          return 1;
        }
        return keyCmp(ab, bb);
      }
      const bi = (b as Extract<Val, { tag: "unknown" }>).id;
      return a.id === bi ? 0 : a.id < bi ? -1 : 1;
    }
    case "hole":
      return keyCmp(a.label, (b as Extract<Val, { tag: "hole" }>).label);
    case "bel": {
      const bv = (b as Extract<Val, { tag: "bel" }>).value;
      const ar = (a.value.lo ? 2 : 0) + (a.value.hi ? 1 : 0);
      const br = (bv.lo ? 2 : 0) + (bv.hi ? 1 : 0);
      return ar === br ? 0 : ar < br ? -1 : 1;
    }
    default: {
      const _exhaustive: never = a;
      return _exhaustive;
    }
  }
};

export const valEq = (a: Val, b: Val): boolean => valCmp(a, b) === 0;

/** Canonical deterministic serialization string usable as map/ZSet key. */
export const valKey = (v: Val): string => {
  switch (v.tag) {
    case "null":
      return "null";
    case "bool":
      return v.value ? "true" : "false";
    case "rat":
      return `q:${ratToString(v.value)}`;
    case "str":
      return `s:${JSON.stringify(v.value)}`;
    case "arr":
      return `[${v.items.map(valKey).join(",")}]`;
    case "obj":
      return `{${canonFields(v.fields)
        .map(([k, fv]) => `${JSON.stringify(k)}:${valKey(fv)}`)
        .join(",")}}`;
    case "adt":
      return `adt:${JSON.stringify(v.ctor)}(${v.args.map(valKey).join(",")})`;
    case "unknown": {
      const brand = getSkolemBrand(v);
      return brand === undefined ? `u:${v.id}` : `sk:${v.id}:${brand}`;
    }
    case "hole":
      return `hole:${JSON.stringify(v.label)}`;
    case "bel":
      return `bel:${v.value.lo ? 1 : 0}${v.value.hi ? 1 : 0}`;
    default: {
      const _exhaustive: never = v;
      return _exhaustive;
    }
  }
};

export const objGet = (v: Val, key: string): Val | undefined => {
  if (v.tag !== "obj") {
    return undefined;
  }
  for (const [k, fv] of v.fields) {
    if (k === key) {
      return fv;
    }
  }
  return undefined;
};

export const objSet = (v: Val, key: string, val: Val): Val => {
  if (v.tag !== "obj") {
    throw new TypeError(`Expected obj, got ${v.tag}`);
  }
  const rest = v.fields.filter(([k]) => k !== key);
  return vObj([[key, val], ...rest]);
};

export const valFromJson = (x: unknown): Val => {
  if (x === null) {
    return V_NULL;
  }
  if (typeof x === "boolean") {
    return vBool(x);
  }
  if (typeof x === "number") {
    return vRat(ratFromNumber(x));
  }
  if (typeof x === "bigint") {
    return vRat({ num: x, den: 1n });
  }
  if (typeof x === "string") {
    return vStr(x);
  }
  if (Array.isArray(x)) {
    return vArr(x.map(valFromJson));
  }
  if (typeof x === "object") {
    const rec = x as Record<string, unknown>;
    if ("$rat" in rec && typeof rec.$rat === "string") {
      return vRat(parseRational(rec.$rat));
    }
    if (
      "$adt" in rec &&
      typeof rec.$adt === "string" &&
      Array.isArray(rec.args)
    ) {
      return vAdt(rec.$adt, rec.args.map(valFromJson));
    }
    if ("$unknown" in rec && typeof rec.$unknown === "number") {
      return vUnknown(rec.$unknown);
    }
    if ("$hole" in rec && typeof rec.$hole === "string") {
      return vHole(rec.$hole);
    }
    if (
      "$bel" in rec &&
      Array.isArray(rec.$bel) &&
      rec.$bel.length === 2 &&
      typeof rec.$bel[0] === "boolean" &&
      typeof rec.$bel[1] === "boolean"
    ) {
      return vBel({ lo: rec.$bel[0], hi: rec.$bel[1] });
    }
    const entries = Object.entries(rec).map(
      ([k, fv]) => [k, valFromJson(fv)] as const
    );
    return vObj(entries);
  }
  throw new TypeError(`Unsupported JSON value: ${typeof x}`);
};

const setOwnProp = (
  obj: Record<string, unknown>,
  key: string,
  value: unknown
): void => {
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
};

export const valToJson = (v: Val): unknown => {
  switch (v.tag) {
    case "null":
      return null;
    case "bool":
      return v.value;
    case "rat":
      if (
        v.value.den === 1n &&
        v.value.num >= -9007199254740991n &&
        v.value.num <= 9007199254740991n
      ) {
        return Number(v.value.num);
      }
      return { $rat: ratToString(v.value) };
    case "str":
      return v.value;
    case "arr":
      return v.items.map(valToJson);
    case "obj": {
      const out: Record<string, unknown> = {};
      for (const [k, fv] of canonFields(v.fields)) {
        setOwnProp(out, k, valToJson(fv));
      }
      return out;
    }
    case "adt":
      return { $adt: v.ctor, args: v.args.map(valToJson) };
    case "unknown":
      return { $unknown: v.id };
    case "hole":
      return { $hole: v.label };
    case "bel":
      return { $bel: [v.value.lo, v.value.hi] };
    default: {
      const _exhaustive: never = v;
      return _exhaustive;
    }
  }
};

/* ── 4. Unified Value-as-Schema (`fits`) ───────────────────────────────── */

export type Schema =
  | { readonly tag: "any" }
  | { readonly tag: "null" }
  | { readonly tag: "bool" }
  | { readonly tag: "int" }
  | { readonly tag: "rat" }
  | { readonly tag: "str" }
  | { readonly tag: "range"; readonly lo: Rational; readonly hi: Rational }
  | { readonly tag: "lit"; readonly value: Val }
  | { readonly tag: "arr"; readonly elem: Schema }
  | {
      readonly tag: "obj";
      readonly fields: readonly (readonly [string, Schema])[];
      readonly optionalFields?: readonly (readonly [string, Schema])[];
    }
  | {
      readonly tag: "adt";
      readonly ctor: string;
      readonly args: readonly Schema[];
    }
  | { readonly tag: "and"; readonly left: Schema; readonly right: Schema }
  | { readonly tag: "or"; readonly left: Schema; readonly right: Schema }
  | { readonly tag: "not"; readonly inner: Schema }
  | { readonly tag: "enum"; readonly values: readonly Val[] };

const fitsNoHole = (v: Val, s: Schema): boolean => {
  switch (s.tag) {
    case "any":
      return true;
    case "null":
      return v.tag === "null";
    case "bool":
      return v.tag === "bool";
    case "int":
      return v.tag === "rat" && ratIsInt(v.value);
    case "rat":
      return v.tag === "rat";
    case "str":
      return v.tag === "str";
    case "range":
      return v.tag === "rat" && ratLe(s.lo, v.value) && ratLe(v.value, s.hi);
    case "lit":
      return valEq(v, s.value);
    case "arr":
      return (
        v.tag === "arr" && v.items.every((item) => fitsNoHole(item, s.elem))
      );
    case "obj":
      if (v.tag !== "obj") {
        return false;
      }
      if (
        !s.fields.every(([k, fs]) => {
          const fv = objGet(v, k);
          return fv !== undefined && fitsNoHole(fv, fs);
        })
      ) {
        return false;
      }
      if (s.optionalFields !== undefined) {
        return s.optionalFields.every(([k, fs]) => {
          const fv = objGet(v, k);
          return fv === undefined || fitsNoHole(fv, fs);
        });
      }
      return true;
    case "adt":
      return (
        v.tag === "adt" &&
        v.ctor === s.ctor &&
        v.args.length === s.args.length &&
        v.args.every((arg, i) => fitsNoHole(arg, s.args[i] as Schema))
      );
    case "and":
      return fitsNoHole(v, s.left) && fitsNoHole(v, s.right);
    case "or":
      return fitsNoHole(v, s.left) || fitsNoHole(v, s.right);
    case "not":
      return !fitsNoHole(v, s.inner);
    case "enum":
      return s.values.some((cand) => valEq(v, cand));
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
};

/** Single canonical `fits` relation shared by plain code, `match`, relations, and logic. */
export const fits = (v: Val, s: Schema): boolean =>
  !containsHole(v) && fitsNoHole(v, s);

export const fitsRow = (
  row: readonly Val[],
  cols: readonly Schema[]
): boolean =>
  row.length === cols.length && row.every((v, i) => fits(v, cols[i] as Schema));

export const ratEqVal = (a: Val, b: Val): boolean =>
  a.tag === "rat" && b.tag === "rat" && ratEq(a.value, b.value);

export const canonObjMap = (
  fields: readonly (readonly [string, Val])[]
): Map<string, Val> => {
  const m = new Map<string, Val>();
  for (const [k, v] of fields) {
    if (!m.has(k)) {
      m.set(k, v);
    }
  }
  return m;
};

export const valChildren = (v: Val): readonly Val[] =>
  v.tag === "arr"
    ? v.items
    : v.tag === "adt"
      ? v.args
      : v.tag === "obj"
        ? [...canonObjMap(v.fields).values()]
        : [];
