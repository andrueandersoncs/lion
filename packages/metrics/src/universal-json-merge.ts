/**
 * Universal commutative, fail-closed 3-way structural AST merger for all Lion programs (['begin', ...], including trailing ['array/make', ...] proof suites), Lion spec modules (specs/**\/*.lion.json), keyed JSON arrays, and plain JSON object trees repo-wide.
 */

import {
  ARTIFACT_OUTPUT_FILES,
  GENERATED_PREFIXES,
  STATIC_GENERATED_FILES,
} from "./generated-paths.ts";
import type { SemanticMergeResult } from "./semantic-merge-engines.ts";
import {
  chooseBlockMergeOrder,
  classifyJsonMergeShape,
  isUniversalLionJsonMergeCandidate,
  resolveThreeWayKeyedOutcome,
} from "./universal-json-merge-kernel.ts";

export interface JsonMergeValueResult {
  readonly error?: string | undefined;
  readonly ok: boolean;
  readonly value?: unknown;
}

export interface KeyedJsonEntry {
  readonly key: string;
  readonly value: unknown;
}

export interface ParsedLionBeginProgram {
  readonly decls: readonly KeyedJsonEntry[];
  readonly hasSingleFactBlock: boolean;
  readonly hasTrailing: boolean;
  readonly trailing?: unknown;
}

const LION_DECL_HEADS: ReadonlySet<string> = new Set([
  "define",
  "relation",
  "schema",
  "fact",
  "rule",
  "invariant",
]);

const ITEM_KEY_FIELDS: readonly string[] = [
  "name",
  "id",
  "case",
  "slug",
  "key",
  "topic",
  "from",
];

const EXTRA_GENERATED_JSON_PATHS: ReadonlySet<string> = new Set([
  "policy/spec-targets.json",
  "packages/metrics/src/affected-map.json",
]);

const isPlainJsonObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Deterministic key-sorted JSON serialization so plain object key order never triggers false conflicts. */
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) {
    return `[${(value.map((item: unknown) => canonicalJson(item))).join(",")}]`;
  }
  if (isPlainJsonObject(value)) {
    const keys = Object.keys(value).sort();
    const parts = keys.map(
      (k: string) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`
    );
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
};

const compareStrings = (a: string, b: string): number => {
  const minLen = a.length < b.length ? a.length : b.length;
  for (let i = 0; i < minLen; i += 1) {
    const diff = a.charCodeAt(i) - b.charCodeAt(i);
    if (diff !== 0) {
      return diff;
    }
  }
  return a.length - b.length;
};

const unwrapLionString = (value: unknown): string | undefined => {
  if (typeof value === "string") {
    return value;
  }
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    value[0] === "quote" &&
    typeof value[1] === "string"
  ) {
    return value[1] as string;
  }
  return undefined;
};

const extractItemKey = (item: unknown): string | undefined => {
  if (!isPlainJsonObject(item)) {
    return undefined;
  }
  for (const field of ITEM_KEY_FIELDS) {
    const raw = unwrapLionString(item[field]);
    if (raw !== undefined && raw.length > 0) {
      return `${field}:${raw}`;
    }
  }
  return undefined;
};

const extractKeyedArrayEntries = (
  items: readonly unknown[],
  explicitField?: string
): readonly KeyedJsonEntry[] | undefined => {
  const seen = new Set<string>();
  const out = [] as KeyedJsonEntry[];
  for (const item of items) {
    const key =
      explicitField === undefined
        ? extractItemKey(item)
        : isPlainJsonObject(item)
          ? unwrapLionString(item[explicitField])
          : undefined;
    if (key === undefined || key.length === 0 || seen.has(key)) {
      return undefined;
    }
    seen.add(key);
    out.push({ key, value: item });
  }
  return out;
};

const isLionArrayMake = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value) && value.length > 0 && value[0] === "array/make";

const isLionBeginProgram = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value) && value.length > 0 && value[0] === "begin";

const isLionSpecObject = (value: unknown): value is Record<string, unknown> =>
  isPlainJsonObject(value) &&
  typeof value["module"] === "string" &&
  typeof value["target"] === "string";

const mergeKeyedEntries = (
  baseEntries: readonly KeyedJsonEntry[] | undefined,
  oursEntries: readonly KeyedJsonEntry[],
  theirsEntries: readonly KeyedJsonEntry[],
  label: string,
  preserveBlockOrder: boolean,
  mergePair?: (
    baseVal: unknown,
    oursVal: unknown,
    theirsVal: unknown,
    pathLabel: string
  ) => JsonMergeValueResult
): {
  readonly entries?: readonly KeyedJsonEntry[] | undefined;
  readonly error?: string | undefined;
  readonly ok: boolean;
} => {
  const baseMap = new Map<string, unknown>();
  const oursMap = new Map<string, unknown>();
  const theirsMap = new Map<string, unknown>();
  if (baseEntries !== undefined) {
    for (const e of baseEntries) {
      baseMap.set(e.key, e.value);
    }
  }
  for (const e of oursEntries) {
    oursMap.set(e.key, e.value);
  }
  for (const e of theirsEntries) {
    theirsMap.set(e.key, e.value);
  }
  const merged = [] as KeyedJsonEntry[];
  const handled = new Set<string>();
  if (baseEntries !== undefined) {
    for (const be of baseEntries) {
      const k = be.key;
      handled.add(k);
      const hasO = oursMap.has(k);
      const hasT = theirsMap.has(k);
      const oVal = oursMap.get(k);
      const tVal = theirsMap.get(k);
      const bCan = canonicalJson(be.value);
      const oCan = hasO ? canonicalJson(oVal) : "";
      const tCan = hasT ? canonicalJson(tVal) : "";
      const outcome = resolveThreeWayKeyedOutcome(
        true,
        hasO,
        hasT,
        hasO && oCan === bCan,
        hasT && tCan === bCan,
        hasO && hasT ? oCan === tCan : !(hasO || hasT)
      );
      if (outcome === "keep-ours") {
        merged.push({ key: k, value: oVal });
      }
      if (outcome === "take-theirs") {
        merged.push({ key: k, value: tVal });
      }
      if (outcome === "conflict") {
        if (hasO && hasT && mergePair !== undefined) {
          const nested = mergePair(be.value, oVal, tVal, `${label}.${k}`);
          if (nested.ok) {
            merged.push({ key: k, value: nested.value });
            continue;
          }
          return { error: nested.error, ok: false };
        }
        return {
          error: `universal-lion-json conflict at ${label}[${k}]: divergent edits`,
          ok: false,
        };
      }
    }
  }
  const oursOnly = [] as KeyedJsonEntry[];
  const theirsOnly = [] as KeyedJsonEntry[];
  const bothAdded = [] as KeyedJsonEntry[];
  for (const oe of oursEntries) {
    const k = oe.key;
    if (handled.has(k)) {
      continue;
    }
    handled.add(k);
    if (theirsMap.has(k)) {
      const tVal = theirsMap.get(k);
      if (canonicalJson(oe.value) === canonicalJson(tVal)) {
        bothAdded.push(oe);
      } else {
        return {
          error: `universal-lion-json conflict at ${label}[${k}]: both sides added divergent entries`,
          ok: false,
        };
      }
    } else {
      oursOnly.push(oe);
    }
  }
  for (const te of theirsEntries) {
    const k = te.key;
    if (handled.has(k)) {
      continue;
    }
    handled.add(k);
    theirsOnly.push(te);
  }
  bothAdded.sort((a: KeyedJsonEntry, b: KeyedJsonEntry) =>
    compareStrings(a.key, b.key)
  );
  if (preserveBlockOrder) {
    {
      const oFirst = oursOnly[0];
      const tFirst = theirsOnly[0];
      if (oFirst !== undefined && tFirst !== undefined) {
        const order = chooseBlockMergeOrder(
          compareStrings(oFirst.key, tFirst.key)
        );
        if (order === "ours-first") {
          for (const e of oursOnly) {
            merged.push(e);
          }
          for (const e of theirsOnly) {
            merged.push(e);
          }
        } else {
          for (const e of theirsOnly) {
            merged.push(e);
          }
          for (const e of oursOnly) {
            merged.push(e);
          }
        }
      } else {
        for (const e of oursOnly) {
          merged.push(e);
        }
        for (const e of theirsOnly) {
          merged.push(e);
        }
      }
    }
    for (const e of bothAdded) {
      merged.push(e);
    }
  } else {
    const allAdded = oursOnly.concat(theirsOnly).concat(bothAdded);
    allAdded.sort((a: KeyedJsonEntry, b: KeyedJsonEntry) =>
      compareStrings(a.key, b.key)
    );
    for (const e of allAdded) {
      merged.push(e);
    }
  }
  return { entries: merged, ok: true };
};

const mergeStringSetThreeWay = (
  baseArr: readonly string[],
  oursArr: readonly string[],
  theirsArr: readonly string[]
): readonly string[] => {
  const bSet = new Set<string>(baseArr);
  const oSet = new Set<string>(oursArr);
  const tSet = new Set<string>(theirsArr);
  const all = new Set<string>(baseArr.concat(oursArr).concat(theirsArr));
  const out = [] as string[];
  for (const item of all) {
    const inB = bSet.has(item);
    const inO = oSet.has(item);
    const inT = tSet.has(item);
    const outcome = resolveThreeWayKeyedOutcome(
      inB,
      inO,
      inT,
      inO === inB,
      inT === inB,
      inO === inT
    );
    if (outcome === "keep-ours" || outcome === "take-theirs") {
      out.push(item);
    }
  }
  out.sort(compareStrings);
  return out;
};

const mergeSpecImportEntry = (
  baseVal: unknown,
  oursVal: unknown,
  theirsVal: unknown,
  pathLabel: string
): JsonMergeValueResult => {
  if (!(isPlainJsonObject(oursVal) && isPlainJsonObject(theirsVal))) {
    return {
      error: `universal-lion-json conflict at ${pathLabel}: invalid import entry`,
      ok: false,
    };
  }
  const bObj = isPlainJsonObject(baseVal) ? baseVal : {};
  const merged = {} as Record<string, unknown>;
  const allKeys = Array.from(
    new Set<string>(
      Object.keys(bObj)
        .concat(Object.keys(oursVal))
        .concat(Object.keys(theirsVal))
    )
  ).sort(compareStrings);
  for (const k of allKeys) {
    if (k === "names" || k === "typeNames") {
      const bList = Array.isArray(bObj[k])
        ? (bObj[k] as readonly string[])
        : ([] as readonly string[]);
      const oList = Array.isArray(oursVal[k])
        ? (oursVal[k] as readonly string[])
        : ([] as readonly string[]);
      const tList = Array.isArray(theirsVal[k])
        ? (theirsVal[k] as readonly string[])
        : ([] as readonly string[]);
      const mergedSet = mergeStringSetThreeWay(bList, oList, tList);
      if (mergedSet.length > 0) {
        merged[k] = mergedSet;
      }
      continue;
    }
    const sub = mergeJsonValueThreeWay(
      bObj[k],
      oursVal[k],
      theirsVal[k],
      `${pathLabel}.${k}`
    );
    if (!sub.ok) {
      return sub;
    }
    if (sub.value !== undefined) {
      merged[k] = sub.value;
    }
  }
  return { ok: true, value: merged };
};

const mergePlainObjectThreeWay = (
  baseObj: Record<string, unknown> | undefined,
  oursObj: Record<string, unknown>,
  theirsObj: Record<string, unknown>,
  pathLabel: string
): JsonMergeValueResult => {
  const toEntries = (obj: Record<string, unknown>) =>
    Object.keys(obj).map((k: string) => ({ key: k, value: obj[k] }));
  const res = mergeKeyedEntries(
    baseObj === undefined ? undefined : toEntries(baseObj),
    toEntries(oursObj),
    toEntries(theirsObj),
    pathLabel,
    false,
    mergeJsonValueThreeWay
  );
  if (!res.ok || res.entries === undefined) {
    return { error: res.error, ok: false };
  }
  const out = {} as Record<string, unknown>;
  for (const entry of res.entries) {
    out[entry.key] = entry.value;
  }
  return { ok: true, value: out };
};

const mergeLionArrayMake = (
  baseExpr: readonly unknown[] | undefined,
  oursExpr: readonly unknown[],
  theirsExpr: readonly unknown[],
  pathLabel: string
): JsonMergeValueResult => {
  const bItems = baseExpr === undefined ? undefined : baseExpr.slice(1);
  const oItems = oursExpr.slice(1);
  const tItems = theirsExpr.slice(1);
  const bKeyed =
    bItems === undefined ? undefined : extractKeyedArrayEntries(bItems);
  const oKeyed = extractKeyedArrayEntries(oItems);
  const tKeyed = extractKeyedArrayEntries(tItems);
  if (
    (bItems === undefined || bKeyed !== undefined) &&
    oKeyed !== undefined &&
    tKeyed !== undefined
  ) {
    const res = mergeKeyedEntries(
      bKeyed,
      oKeyed,
      tKeyed,
      pathLabel,
      true,
      mergeJsonValueThreeWay
    );
    if (!res.ok || res.entries === undefined) {
      return { error: res.error, ok: false };
    }
    return {
      ok: true,
      value: (["array/make"] as unknown[]).concat(
        res.entries.map((e: KeyedJsonEntry) => e.value)
      ),
    };
  }
  const toCanEntries = (arr: readonly unknown[]) => {
    const seen = new Set<string>();
    const out = [] as KeyedJsonEntry[];
    for (const item of arr) {
      const k = canonicalJson(item);
      if (seen.has(k)) {
        return undefined;
      }
      seen.add(k);
      out.push({ key: k, value: item });
    }
    return out;
  };
  const bCan = bItems === undefined ? undefined : toCanEntries(bItems);
  const oCan = toCanEntries(oItems);
  const tCan = toCanEntries(tItems);
  if (
    (bItems === undefined || bCan !== undefined) &&
    oCan !== undefined &&
    tCan !== undefined
  ) {
    const res = mergeKeyedEntries(bCan, oCan, tCan, pathLabel, true);
    if (!res.ok || res.entries === undefined) {
      return { error: res.error, ok: false };
    }
    return {
      ok: true,
      value: (["array/make"] as unknown[]).concat(
        res.entries.map((e: KeyedJsonEntry) => e.value)
      ),
    };
  }
  return {
    error: `universal-lion-json conflict at ${pathLabel}: non-keyed array/make divergence`,
    ok: false,
  };
};

const mergeJsonValueThreeWay = (
  baseVal: unknown,
  oursVal: unknown,
  theirsVal: unknown,
  pathLabel: string
): JsonMergeValueResult => {
  const oCan = canonicalJson(oursVal);
  const tCan = canonicalJson(theirsVal);
  if (oCan === tCan) {
    return { ok: true, value: oursVal };
  }
  if (baseVal !== undefined) {
    const bCan = canonicalJson(baseVal);
    if (oCan === bCan) {
      return { ok: true, value: theirsVal };
    }
    if (tCan === bCan) {
      return { ok: true, value: oursVal };
    }
  }
  if (
    isPlainJsonObject(oursVal) &&
    isPlainJsonObject(theirsVal) &&
    (baseVal === undefined || isPlainJsonObject(baseVal))
  ) {
    return mergePlainObjectThreeWay(
      isPlainJsonObject(baseVal) ? baseVal : undefined,
      oursVal,
      theirsVal,
      pathLabel
    );
  }
  if (
    isLionArrayMake(oursVal) &&
    isLionArrayMake(theirsVal) &&
    (baseVal === undefined || isLionArrayMake(baseVal))
  ) {
    return mergeLionArrayMake(
      isLionArrayMake(baseVal) ? baseVal : undefined,
      oursVal,
      theirsVal,
      pathLabel
    );
  }
  if (
    Array.isArray(oursVal) &&
    Array.isArray(theirsVal) &&
    (baseVal === undefined || Array.isArray(baseVal))
  ) {
    const bArr = Array.isArray(baseVal) ? baseVal : undefined;
    const bKeyed =
      bArr === undefined ? undefined : extractKeyedArrayEntries(bArr);
    const oKeyed = extractKeyedArrayEntries(oursVal);
    const tKeyed = extractKeyedArrayEntries(theirsVal);
    if (
      (bArr === undefined || bKeyed !== undefined) &&
      oKeyed !== undefined &&
      tKeyed !== undefined
    ) {
      const res = mergeKeyedEntries(
        bKeyed,
        oKeyed,
        tKeyed,
        pathLabel,
        false,
        mergeJsonValueThreeWay
      );
      if (!res.ok || res.entries === undefined) {
        return { error: res.error, ok: false };
      }
      return {
        ok: true,
        value: res.entries.map((e: KeyedJsonEntry) => e.value),
      };
    }
  }
  return {
    error: `universal-lion-json conflict at ${pathLabel}: divergent edits`,
    ok: false,
  };
};

const parseLionBeginProgram = (
  prog: readonly unknown[]
): ParsedLionBeginProgram | undefined => {
  const forms = prog.slice(1);
  let factCount = 0;
  for (const f of forms) {
    if (Array.isArray(f) && f[0] === "fact") {
      factCount += 1;
    }
  }
  const singleFactBlock = factCount === 1;
  let hasTrailing = false;
  let trailing = undefined as unknown;
  let declForms = forms;
  if (forms.length > 0) {
    const last = forms[forms.length - 1];
    const lastIsDecl =
      Array.isArray(last) &&
      typeof last[0] === "string" &&
      LION_DECL_HEADS.has(last[0] as string);
    if (!lastIsDecl) {
      hasTrailing = true;
      trailing = last;
      declForms = forms.slice(0, forms.length - 1);
    }
  }
  const seen = new Set<string>();
  const decls = [] as KeyedJsonEntry[];
  for (const form of declForms) {
    const head = Array.isArray(form) ? form[0] : undefined;
    const key =
      (head === "define" || head === "relation" || head === "schema") &&
      typeof (form as readonly unknown[])[1] === "string"
        ? `${head as string}:${(form as readonly unknown[])[1] as string}`
        : head === "fact" && singleFactBlock
          ? "fact-block:0"
          : `form:${canonicalJson(form)}`;
    if (seen.has(key)) {
      return undefined;
    }
    seen.add(key);
    decls.push({ key, value: form });
  }
  return { decls, hasSingleFactBlock: singleFactBlock, hasTrailing, trailing };
};

const mergeFactBlockForms = (
  baseVal: unknown,
  oursVal: unknown,
  theirsVal: unknown,
  pathLabel: string
): JsonMergeValueResult => {
  if (
    !(Array.isArray(oursVal) && Array.isArray(theirsVal)) ||
    oursVal[0] !== "fact" ||
    theirsVal[0] !== "fact"
  ) {
    return {
      error: `universal-lion-json conflict at ${pathLabel}: divergent fact block`,
      ok: false,
    };
  }
  const toAtomEntries = (atoms: readonly unknown[]) =>
    atoms.map((a: unknown) => ({ key: canonicalJson(a), value: a }));
  const bAtoms =
    Array.isArray(baseVal) && baseVal[0] === "fact"
      ? toAtomEntries(baseVal.slice(1))
      : undefined;
  const oAtoms = toAtomEntries(oursVal.slice(1));
  const tAtoms = toAtomEntries(theirsVal.slice(1));
  const res = mergeKeyedEntries(bAtoms, oAtoms, tAtoms, pathLabel, false);
  if (!res.ok || res.entries === undefined) {
    return { error: res.error, ok: false };
  }
  return {
    ok: true,
    value: (["fact"] as unknown[]).concat(
      res.entries.map((e: KeyedJsonEntry) => e.value)
    ),
  };
};

const mergeLionBeginPrograms = (
  baseProg: readonly unknown[] | undefined,
  oursProg: readonly unknown[],
  theirsProg: readonly unknown[]
): JsonMergeValueResult => {
  const bParsed =
    baseProg === undefined ? undefined : parseLionBeginProgram(baseProg);
  const oParsed = parseLionBeginProgram(oursProg);
  const tParsed = parseLionBeginProgram(theirsProg);
  if (
    oParsed === undefined ||
    tParsed === undefined ||
    (baseProg !== undefined && bParsed === undefined)
  ) {
    return {
      error:
        "universal-lion-json: duplicate top-level symbol in Lion begin program",
      ok: false,
    };
  }
  const declRes = mergeKeyedEntries(
    bParsed?.decls,
    oParsed.decls,
    tParsed.decls,
    "begin",
    true,
    (bv: unknown, ov: unknown, tv: unknown, pl: string) =>
      Array.isArray(ov) && ov[0] === "fact"
        ? mergeFactBlockForms(bv, ov, tv, pl)
        : {
            error: `universal-lion-json conflict at ${pl}: divergent Lion declaration`,
            ok: false,
          }
  );
  if (!declRes.ok || declRes.entries === undefined) {
    return { error: declRes.error, ok: false };
  }
  const out = (["begin"] as unknown[]).concat(
    declRes.entries.map((e: KeyedJsonEntry) => e.value)
  );
  const bHasT = bParsed?.hasTrailing === true;
  const oHasT = oParsed.hasTrailing;
  const tHasT = tParsed.hasTrailing;
  if (bHasT || oHasT || tHasT) {
    const tOutcome = resolveThreeWayKeyedOutcome(
      bHasT,
      oHasT,
      tHasT,
      bHasT &&
        oHasT &&
        canonicalJson(oParsed.trailing) === canonicalJson(bParsed?.trailing),
      bHasT &&
        tHasT &&
        canonicalJson(tParsed.trailing) === canonicalJson(bParsed?.trailing),
      oHasT === tHasT
        ? !oHasT ||
            canonicalJson(oParsed.trailing) === canonicalJson(tParsed.trailing)
        : false
    );
    if (tOutcome === "keep-ours") {
      out.push(oParsed.trailing);
    }
    if (tOutcome === "take-theirs") {
      out.push(tParsed.trailing);
    }
    if (tOutcome === "conflict") {
      if (oHasT && tHasT) {
        const trRes = mergeJsonValueThreeWay(
          bHasT ? bParsed?.trailing : undefined,
          oParsed.trailing,
          tParsed.trailing,
          "begin.trailing"
        );
        if (!trRes.ok) {
          return trRes;
        }
        out.push(trRes.value);
      } else {
        return {
          error:
            "universal-lion-json conflict at begin.trailing: edit vs delete",
          ok: false,
        };
      }
    }
  }
  return { ok: true, value: out };
};

const mergeLionSpecModule = (
  baseObj: Record<string, unknown> | undefined,
  oursObj: Record<string, unknown>,
  theirsObj: Record<string, unknown>
): JsonMergeValueResult => {
  const mergeSpecField = (
    bv: unknown,
    ov: unknown,
    tv: unknown,
    pl: string
  ) => {
    const fieldName = pl.slice(pl.lastIndexOf(".") + 1);
    if (fieldName === "imports" && Array.isArray(ov) && Array.isArray(tv)) {
      const bImp = Array.isArray(bv)
        ? extractKeyedArrayEntries(bv, "from")
        : undefined;
      const oImp = extractKeyedArrayEntries(ov, "from");
      const tImp = extractKeyedArrayEntries(tv, "from");
      if (
        (bv === undefined || bImp !== undefined) &&
        oImp !== undefined &&
        tImp !== undefined
      ) {
        const impRes = mergeKeyedEntries(
          bImp,
          oImp,
          tImp,
          pl,
          false,
          mergeSpecImportEntry
        );
        if (!impRes.ok || impRes.entries === undefined) {
          return { error: impRes.error, ok: false };
        }
        return {
          ok: true,
          value: impRes.entries.map((e: KeyedJsonEntry) => e.value),
        };
      }
    }
    if (
      (fieldName === "constants" ||
        fieldName === "functions" ||
        fieldName === "theorems") &&
      Array.isArray(ov) &&
      Array.isArray(tv)
    ) {
      const bArr = Array.isArray(bv)
        ? extractKeyedArrayEntries(bv, "name")
        : undefined;
      const oArr = extractKeyedArrayEntries(ov, "name");
      const tArr = extractKeyedArrayEntries(tv, "name");
      if (
        (bv === undefined || bArr !== undefined) &&
        oArr !== undefined &&
        tArr !== undefined
      ) {
        const arrRes = mergeKeyedEntries(bArr, oArr, tArr, pl, true);
        if (!arrRes.ok || arrRes.entries === undefined) {
          return { error: arrRes.error, ok: false };
        }
        return {
          ok: true,
          value: arrRes.entries.map((e: KeyedJsonEntry) => e.value),
        };
      }
    }
    return mergeJsonValueThreeWay(bv, ov, tv, pl);
  };
  const toEntries = (obj: Record<string, unknown>) =>
    Object.keys(obj).map((k: string) => ({ key: k, value: obj[k] }));
  const res = mergeKeyedEntries(
    baseObj === undefined ? undefined : toEntries(baseObj),
    toEntries(oursObj),
    toEntries(theirsObj),
    "spec",
    false,
    mergeSpecField
  );
  if (!res.ok || res.entries === undefined) {
    return { error: res.error, ok: false };
  }
  const out = {} as Record<string, unknown>;
  for (const entry of res.entries) {
    out[entry.key] = entry.value;
  }
  return { ok: true, value: out };
};

/** Returns true iff repoPath is a deterministic generated JSON artifact that must remain on the sentinel regeneration path instead of handwritten semantic merging. */
export const isGeneratedJsonArtifactPath = (repoPath: string): boolean =>
  STATIC_GENERATED_FILES.has(repoPath) ||
  ARTIFACT_OUTPUT_FILES.includes(repoPath) ||
  EXTRA_GENERATED_JSON_PATHS.has(repoPath) ||
  GENERATED_PREFIXES.some((p: string) => repoPath.startsWith(p));

/** Matches all *.lion.json and non-generated handwritten *.json files repo-wide using the formally verified kernel admission predicate. */
export const isUniversalLionJsonPath = (repoPath: string): boolean =>
  isUniversalLionJsonMergeCandidate(
    repoPath,
    isGeneratedJsonArtifactPath(repoPath)
  );

/** Commutative, idempotent, fail-closed 3-way structural AST merger for Lion ['begin', ...] programs (including trailing ['array/make', ...] proof suites), Lion spec modules (specs/**\/*.lion.json), keyed JSON arrays, and plain JSON object trees. */
export const mergeUniversalLionJson = (
  baseText: string | undefined,
  oursText: string,
  theirsText: string
): SemanticMergeResult => {
  if (oursText === theirsText) {
    return { conflicts: [] as readonly [], merged: oursText, ok: true };
  }
  if (baseText !== undefined && oursText === baseText) {
    return { conflicts: [] as readonly [], merged: theirsText, ok: true };
  }
  if (baseText !== undefined && theirsText === baseText) {
    return { conflicts: [] as readonly [], merged: oursText, ok: true };
  }
  let baseVal = undefined as unknown;
  let oursVal = undefined as unknown;
  let theirsVal = undefined as unknown;
  try {
    if (baseText !== undefined && baseText.trim().length > 0) {
      baseVal = JSON.parse(baseText);
    }
    oursVal = JSON.parse(oursText);
    theirsVal = JSON.parse(theirsText);
  } catch (parseErr) {
    const parseMsg = `universal-lion-json invalid JSON: ${String(parseErr)}`;
    return { conflicts: [parseMsg], ok: false, reason: parseMsg };
  }
  const shape = classifyJsonMergeShape(
    isLionBeginProgram(oursVal) &&
      isLionBeginProgram(theirsVal) &&
      (baseVal === undefined || isLionBeginProgram(baseVal)),
    isLionSpecObject(oursVal) &&
      isLionSpecObject(theirsVal) &&
      (baseVal === undefined || isLionSpecObject(baseVal)),
    Array.isArray(oursVal) &&
      Array.isArray(theirsVal) &&
      (baseVal === undefined || Array.isArray(baseVal)),
    isPlainJsonObject(oursVal) &&
      isPlainJsonObject(theirsVal) &&
      (baseVal === undefined || isPlainJsonObject(baseVal))
  );
  let res = {
    error: "universal-lion-json: incompatible root JSON shapes",
    ok: false,
  } as JsonMergeValueResult;
  if (shape === "lion-program") {
    res = mergeLionBeginPrograms(
      baseVal as readonly unknown[] | undefined,
      oursVal as readonly unknown[],
      theirsVal as readonly unknown[]
    );
  }
  if (shape === "lion-spec") {
    res = mergeLionSpecModule(
      baseVal as Record<string, unknown> | undefined,
      oursVal as Record<string, unknown>,
      theirsVal as Record<string, unknown>
    );
  }
  if (shape === "keyed-array" || shape === "json-object") {
    res = mergeJsonValueThreeWay(baseVal, oursVal, theirsVal, "$");
  }
  if (!res.ok) {
    const conflictMsg = res.error ?? "universal-lion-json conflict";
    return { conflicts: [conflictMsg], ok: false, reason: conflictMsg };
  }
  return {
    conflicts: [] as readonly [],
    merged: `${JSON.stringify(res.value, null, 2)}\n`,
    ok: true,
  };
};
