/**
 * Canonical JSON utilities, deterministic Lion S-expression formatter, and
 * collision-safe lossless wire codec for the 5-in-1 kernel.
 */
import type { JsonExpr } from "./eval-context.ts";
import { parseRational, ratFromNumber, ratToString } from "./rational.ts";
import {
  canonFields,
  keyCmp,
  V_NULL,
  type Val,
  vAdt,
  vArr,
  vBel,
  vBool,
  vHole,
  vObj,
  vRat,
  vStr,
  vUnknown,
} from "./value.ts";

export const isPlainObject = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" &&
  x !== null &&
  !Array.isArray(x) &&
  (Object.getPrototypeOf(x) === Object.prototype ||
    Object.getPrototypeOf(x) === null);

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

const sortJsonDeep = (x: unknown): unknown => {
  if (Array.isArray(x)) {
    return x.map(sortJsonDeep);
  }
  if (isPlainObject(x)) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(x).sort(keyCmp)) {
      const v = x[k];
      if (v !== undefined) {
        setOwnProp(out, k, sortJsonDeep(v));
      }
    }
    return out;
  }
  return x;
};

/** Deterministic key-sorted JSON stringification (canonical Unicode code-point key order). */
export const canonicalSortedJson = (x: unknown): string =>
  JSON.stringify(sortJsonDeep(x));

/* ── Lossless Collision-Safe JSON Wire Codec ───────────────────────────── */

const WIRE_TAGS = new Set([
  "$rat",
  "$adt",
  "$unknown",
  "$hole",
  "$bel",
  "$escaped",
]);

const needsEscape = (fields: readonly (readonly [string, Val])[]): boolean =>
  fields.some(([k]) => WIRE_TAGS.has(k));

/**
 * Losslessly encodes any canonical `Val` into a plain JSON value.
 * Objects containing reserved `$`-tag keys are wrapped in `{"$escaped": {...}}`
 * so `decodeWire(encodeWire(v))` is exact (`valEq`) for ALL values.
 */
export const encodeWire = (v: Val): unknown => {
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
      return v.items.map(encodeWire);
    case "obj": {
      const sorted = canonFields(v.fields);
      const inner: Record<string, unknown> = {};
      for (const [k, fv] of sorted) {
        setOwnProp(inner, k, encodeWire(fv));
      }
      return needsEscape(sorted) ? { $escaped: inner } : inner;
    }
    case "adt":
      return { $adt: v.ctor, args: v.args.map(encodeWire) };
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

/** Losslessly decodes a wire-encoded JSON value back to a canonical `Val`. */
export const decodeWire = (x: unknown): Val => {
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
    return vArr(x.map(decodeWire));
  }
  if (isPlainObject(x)) {
    const keys = Object.keys(x);
    if (keys.length === 1 && "$escaped" in x && isPlainObject(x.$escaped)) {
      const inner = x.$escaped;
      return vObj(
        Object.entries(inner).map(([k, fv]) => [k, decodeWire(fv)] as const)
      );
    }
    if (keys.length === 1 && "$rat" in x && typeof x.$rat === "string") {
      return vRat(parseRational(x.$rat));
    }
    if (
      keys.length === 2 &&
      "$adt" in x &&
      typeof x.$adt === "string" &&
      Array.isArray(x.args)
    ) {
      return vAdt(x.$adt, x.args.map(decodeWire));
    }
    if (
      keys.length === 1 &&
      "$unknown" in x &&
      typeof x.$unknown === "number"
    ) {
      return vUnknown(x.$unknown);
    }
    if (keys.length === 1 && "$hole" in x && typeof x.$hole === "string") {
      return vHole(x.$hole);
    }
    if (
      keys.length === 1 &&
      "$bel" in x &&
      Array.isArray(x.$bel) &&
      x.$bel.length === 2 &&
      typeof x.$bel[0] === "boolean" &&
      typeof x.$bel[1] === "boolean"
    ) {
      return vBel({ lo: x.$bel[0], hi: x.$bel[1] });
    }
    return vObj(
      Object.entries(x).map(([k, fv]) => [k, decodeWire(fv)] as const)
    );
  }
  throw new TypeError(`Unsupported wire JSON value: ${typeof x}`);
};

export const stringifyWire = (v: Val): string => JSON.stringify(encodeWire(v));

export const parseWire = (text: string): Val => decodeWire(JSON.parse(text));

/* ── Canonical Lion JSON S-Expression Formatter ────────────────────────── */

const MAX_WIDTH = 80;

const HEADER_ARGS = new Map<string, number>([
  ["fn", 1],
  ["if", 1],
  ["match", 1],
  ["rel", 1],
  ["fact", 1],
  ["retract", 1],
  ["rule", 2],
  ["adt", 1],
  ["perform", 1],
  ["store/commit", 1],
]);

const formatInline = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : formatInline(item))).join(", ")}]`;
  }
  if (isPlainObject(value)) {
    const parts: string[] = [];
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        parts.push(`${JSON.stringify(k)}: ${formatInline(v)}`);
      }
    }
    return `{${parts.join(", ")}}`;
  }
  return JSON.stringify(value);
};

const headerCountFor = (head: string, arr: readonly unknown[]): number => {
  const fixed = HEADER_ARGS.get(head);
  if (fixed !== undefined) {
    return fixed;
  }
  if (head.startsWith("ui/") && arr.length >= 2 && isPlainObject(arr[1])) {
    return 1;
  }
  return 0;
};

const formatNode = (
  value: unknown,
  indent: number,
  startCol = indent
): string => {
  const inline = formatInline(value);
  if (inline.length + startCol <= MAX_WIDTH) {
    return inline;
  }
  const pad = " ".repeat(indent);

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return "[]";
    }
    const head = value[0];
    if (typeof head === "string") {
      const childIndent = indent + 2;
      const childPad = " ".repeat(childIndent);
      const maxHeader = Math.min(headerCountFor(head, value), value.length - 1);
      let firstLine = `[${JSON.stringify(head)}`;
      let bodyStart = 1;
      for (let i = 1; i <= maxHeader; i += 1) {
        const argInline = formatInline(value[i]);
        if (startCol + firstLine.length + 2 + argInline.length <= MAX_WIDTH) {
          firstLine += `, ${argInline}`;
          bodyStart = i + 1;
        } else {
          break;
        }
      }
      if (bodyStart >= value.length) {
        return `${firstLine}]`;
      }
      const rest = value
        .slice(bodyStart)
        .map((item) => `${childPad}${formatNode(item, childIndent)}`);
      return `${firstLine},\n${rest.join(",\n")}]`;
    }
    if (startCol !== indent) {
      const childIndent = indent + 2;
      const childPad = " ".repeat(childIndent);
      const items = value.map(
        (item) => `${childPad}${formatNode(item, childIndent)}`
      );
      return `[\n${items.join(",\n")}\n${pad}]`;
    }
    const itemIndent = indent + 1;
    const itemPad = " ".repeat(itemIndent);
    const items = value.map((item, idx) => {
      const rendered = formatNode(item, itemIndent);
      return idx === 0 ? rendered : `${itemPad}${rendered}`;
    });
    return `[${items.join(",\n")}]`;
  }

  if (isPlainObject(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) {
      return "{}";
    }
    const childIndent = indent + 2;
    const childPad = " ".repeat(childIndent);
    const lines = entries.map(([k, v]) => {
      const keyStr = `${JSON.stringify(k)}: `;
      return `${childPad}${keyStr}${formatNode(v, childIndent, childIndent + keyStr.length)}`;
    });
    return `{\n${lines.join(",\n")}\n${pad}}`;
  }
  return inline;
};

/** Deterministic, idempotent S-expression pretty-printer for Lion JSON programs. */
export const formatLionProgram = (expr: JsonExpr): string =>
  `${formatNode(expr, 0)}\n`;
