// Generated from specs/metrics/ops-proof-merge.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Fail-closed 3-way AST-union semantic merge driver for packages/metrics/ops/{formal-spec,tla-model}.lion.json. Unions disjoint top-level define bindings and trailing array/make check descriptors with stable dependency-order preservation and dangling-reference safety.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isOpsProofProgramPath matches formal-spec.lion.json and tla-model.lion.json while rejecting app.lion.json and arbitrary paths (proved: true, proof/valid?: true)
 * - [prove] classifyThreeWayAstMerge resolves single-side edits and identical edits deterministically and fails closed on divergent edits unless preferOurs is true (proved: true, proof/valid?: true)
 */

import { classifyThreeWayMergeConflict } from "./tooling-spine-kernel.ts";

interface OpsProofKeyedItem {
  readonly item: unknown;
  readonly key: string;
}

interface ParsedOpsProofProgram {
  readonly checks: readonly OpsProofKeyedItem[];
  readonly defines: readonly OpsProofKeyedItem[];
  readonly tailHead: "array/make" | "list";
}

export type OpsProofMergeOutcome = | { readonly conflicts: readonly []; readonly merged: string; readonly ok: true }
  | { readonly conflicts: readonly string[]; readonly merged?: undefined; readonly ok: false; readonly reason: string };

export const OPS_FORMAL_SPEC_PATH: string = "packages/metrics/ops/formal-spec.lion.json";

export const OPS_TLA_MODEL_PATH: string = "packages/metrics/ops/tla-model.lion.json";

/** Returns true for packages/metrics/ops/formal-spec.lion.json and packages/metrics/ops/tla-model.lion.json. */
export const isOpsProofProgramPath = (repoPath: string): boolean =>
  (repoPath === OPS_FORMAL_SPEC_PATH) || (repoPath === OPS_TLA_MODEL_PATH);

/** Kernel-proved 3-way AST merge resolution code: 0 = keep ours (ours==theirs or theirs==base), 1 = keep theirs (ours==base), 2 = prefer-ours conflict fallback, 3 = fail-closed conflict. */
export const classifyThreeWayAstMerge = (oursEqTheirs: boolean, theirsEqBase: boolean, oursEqBase: boolean, preferOurs: boolean): number =>
  classifyThreeWayMergeConflict(oursEqTheirs, theirsEqBase, oursEqBase, preferOurs);

const extractProofCheckName = (entry: unknown): string | undefined => {
  if (((typeof entry) !== "object") || (entry === null) || Array.isArray(entry)) {
    return undefined;
  }
  const rawName = ((entry as Record<string, unknown>))["name"];
  if (((typeof rawName) === "string") && (rawName.length > 0)) {
    return rawName;
  }
  if (Array.isArray(rawName) && (rawName.length === 2) && (rawName[0] === "quote") && ((typeof rawName[1]) === "string") && (((rawName[1] as string)).length > 0)) {
    return rawName[1] as string;
  }
  return undefined;
};

const parseOpsProofProgram = (text: string): ParsedOpsProofProgram | undefined => {
  try {
    {
      const parsed = JSON.parse(text);
      if (!(Array.isArray(parsed)) || (parsed[0] !== "begin") || (parsed.length < 2)) {
        return undefined;
      }
      const last = parsed[(parsed.length - 1)];
      if (!(Array.isArray(last)) || ((last[0] !== "array/make") && (last[0] !== "list"))) {
        return undefined;
      }
      const tailHead = last[0] as "array/make" | "list";
      const defines = [] as OpsProofKeyedItem[];
      const seenDefines = new Set<string>();
      for (let i = 1; i < parsed.length - 1; i += 1) {
        const form = parsed[i];
        if (!(Array.isArray(form)) || (form.length !== 3) || (form[0] !== "define") || ((typeof form[1]) !== "string") || (((form[1] as string)).length === 0)) {
          return undefined;
        }
        const defName = form[1] as string;
        if (seenDefines.has(defName)) {
          return undefined;
        }
        seenDefines.add(defName);
        defines.push({ "item": form, "key": defName });
      }
      const checks = [] as OpsProofKeyedItem[];
      const seenChecks = new Set<string>();
      for (let j = 1; j < last.length; j += 1) {
        const entry = last[j];
        const checkName = extractProofCheckName(entry);
        if ((checkName === undefined) || seenChecks.has(checkName)) {
          return undefined;
        }
        seenChecks.add(checkName);
        checks.push({ "item": entry, "key": checkName });
      }
      return { checks, defines, tailHead };
    }
  } catch (_parseErr) {
    return undefined;
  }
};

const collectFreeSymbols = (node: unknown, bound: ReadonlySet<string>, out: Set<string>): void => {
  if ((typeof node) === "string") {
    {
      if (!(bound.has(node))) {
        out.add(node);
      }
      return;
    }
  }
  if (Array.isArray(node)) {
    {
      if (node.length === 0) {
        return;
      }
      const head = node[0];
      if (head === "quote") {
        return;
      }
      if ((head === "lambda") && (node.length >= 3) && Array.isArray(node[1])) {
        {
          const innerBound = new Set<string>(bound);
          for (const p of node[1] as readonly unknown[]) {
            if ((typeof p) === "string") {
              innerBound.add(p);
            }
          }
          for (let i = 2; i < node.length; i += 1) {
            collectFreeSymbols(node[i], innerBound, out);
          }
          return;
        }
      }
      for (const child of node) {
        collectFreeSymbols(child, bound, out);
      }
      return;
    }
  }
  if (((typeof node) === "object") && (node !== null)) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      collectFreeSymbols(val, bound, out);
    }
  }
  return;
};

const orderDefinesByDependencies = (entries: readonly OpsProofKeyedItem[]): readonly OpsProofKeyedItem[] | undefined => {
  const indexByKey = new Map<string, number>();
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (e !== undefined) {
      indexByKey.set(e.key, i);
    }
  }
  const emptyBound = new Set<string>();
  const inDegree = [] as number[];
  const dependents = [] as number[][];
  for (let i = 0; i < entries.length; i += 1) {
    inDegree.push(0);
    dependents.push([]);
  }
  let needsReorder: boolean = false;
  for (let i = 0; i < entries.length; i += 1) {
    const e = entries[i];
    if (e === undefined) {
      continue;
    }
    const form = e.item as readonly unknown[];
    const refs = new Set<string>();
    collectFreeSymbols(form[2], emptyBound, refs);
    for (const sym of refs) {
      const depIdx = indexByKey.get(sym);
      if ((depIdx !== undefined) && (depIdx !== i)) {
        {
          if (depIdx > i) {
            needsReorder = true;
          }
          const depList = dependents[depIdx];
          if (depList !== undefined) {
            depList.push(i);
          }
          inDegree[i] = (inDegree[i] ?? 0) + 1;
        }
      }
    }
  }
  if (!(needsReorder)) {
    return entries;
  }
  const ready = [] as number[];
  for (let i = 0; i < entries.length; i += 1) {
    if (inDegree[i] === 0) {
      ready.push(i);
    }
  }
  const ordered = [] as OpsProofKeyedItem[];
  while (ready.length > 0) {
    ready.sort(((a: number, b: number) => a - b));
    const cur = ready.shift();
    if (cur === undefined) {
      break;
    }
    const curEntry = entries[cur];
    if (curEntry !== undefined) {
      ordered.push(curEntry);
    }
    for (const nextIdx of dependents[cur] ?? []) {
      const nextDeg = (inDegree[nextIdx] ?? 0) - 1;
      inDegree[nextIdx] = nextDeg;
      if (nextDeg === 0) {
        ready.push(nextIdx);
      }
    }
  }
  if (ordered.length !== entries.length) {
    return undefined;
  }
  return ordered;
};

const mergeKeyedAstList = (kindPrefix: string, baseEntries: readonly OpsProofKeyedItem[], oursEntries: readonly OpsProofKeyedItem[], theirsEntries: readonly OpsProofKeyedItem[], preferOurs: boolean): { readonly conflicts: readonly string[]; readonly merged: readonly OpsProofKeyedItem[] } => {
  const baseMap = new Map<string, string>();
  for (const e of baseEntries) {
    baseMap.set(e.key, JSON.stringify(e.item));
  }
  const oursMap = new Map<string, OpsProofKeyedItem>();
  for (const e of oursEntries) {
    oursMap.set(e.key, e);
  }
  const theirsMap = new Map<string, OpsProofKeyedItem>();
  for (const e of theirsEntries) {
    theirsMap.set(e.key, e);
  }
  const orderedKeys = new Set<string>();
  for (const e of baseEntries) {
    orderedKeys.add(e.key);
  }
  for (const e of oursEntries) {
    orderedKeys.add(e.key);
  }
  for (const e of theirsEntries) {
    orderedKeys.add(e.key);
  }
  const merged = [] as OpsProofKeyedItem[];
  const conflicts = [] as string[];
  for (const key of orderedKeys) {
    const baseSer = baseMap.get(key);
    const oursEntry = oursMap.get(key);
    const theirsEntry = theirsMap.get(key);
    const oursSer = oursEntry === undefined ? undefined : JSON.stringify(oursEntry.item);
    const theirsSer = theirsEntry === undefined ? undefined : JSON.stringify(theirsEntry.item);
    const code = classifyThreeWayAstMerge((oursSer === theirsSer), (theirsSer === baseSer), (oursSer === baseSer), preferOurs);
    if (code === 0) {
      if (oursEntry !== undefined) {
        merged.push(oursEntry);
      }
    } else if (code === 1) {
      if (theirsEntry !== undefined) {
        merged.push(theirsEntry);
      }
    } else if (code === 2) {
      {
        const picked = oursEntry ?? theirsEntry;
        if (picked !== undefined) {
          merged.push(picked);
        }
      }
    } else {
      conflicts.push(`${kindPrefix}:${key}`);
    }
  }
  return { conflicts, merged };
};

/** Fail-closed 3-way AST-union semantic merge driver for packages/metrics/ops/{formal-spec,tla-model}.lion.json. Unions disjoint top-level define bindings and trailing array/make check descriptors while rejecting same-name divergences, dangling deleted-define references, and define cycles. */
export const mergeOpsProofProgramJson = (baseText: string | undefined, oursText: string, theirsText: string, options: { readonly preferOursOnConflict?: boolean | undefined } | undefined = undefined): OpsProofMergeOutcome => {
  const base = baseText === undefined ? undefined : parseOpsProofProgram(baseText);
  const ours = parseOpsProofProgram(oursText);
  const theirs = parseOpsProofProgram(theirsText);
  if (((baseText !== undefined) && (base === undefined)) || (ours === undefined) || (theirs === undefined)) {
    return { "conflicts": [], "ok": false, "reason": "invalid ops proof program Lion JSON structure" };
  }
  if (oursText === theirsText) {
    return { "conflicts": [], "merged": oursText, "ok": true };
  }
  if ((baseText !== undefined) && (oursText === baseText)) {
    return { "conflicts": [], "merged": theirsText, "ok": true };
  }
  if ((baseText !== undefined) && (theirsText === baseText)) {
    return { "conflicts": [], "merged": oursText, "ok": true };
  }
  if ((ours.tailHead !== theirs.tailHead) || ((base !== undefined) && (base.tailHead !== ours.tailHead))) {
    return { "conflicts": ["<tail-head>"], "ok": false, "reason": "conflicting trailing collector head in ops proof program" };
  }
  const preferOurs = options?.preferOursOnConflict === true;
  const defRes = mergeKeyedAstList("define", (base === undefined ? [] : base.defines), ours.defines, theirs.defines, preferOurs);
  const checkRes = mergeKeyedAstList("check", (base === undefined ? [] : base.checks), ours.checks, theirs.checks, preferOurs);
  const conflicts = [...(defRes.conflicts), ...(checkRes.conflicts)];
  if (conflicts.length > 0) {
    return { conflicts, "ok": false, "reason": `conflicting edits to ops proof program key(s): ${conflicts.join(", ")}` };
  }
  if (base !== undefined) {
    {
      const survivingDefs = new Set<string>();
      for (const d of defRes.merged) {
        survivingDefs.add(d.key);
      }
      const deletedDefs = new Set<string>();
      for (const bd of base.defines) {
        if (!(survivingDefs.has(bd.key))) {
          deletedDefs.add(bd.key);
        }
      }
      if (deletedDefs.size > 0) {
        {
          const emptyBound = new Set<string>();
          const allRefs = new Set<string>();
          for (const d of defRes.merged) {
            const form = d.item as readonly unknown[];
            collectFreeSymbols(form[2], emptyBound, allRefs);
          }
          for (const c of checkRes.merged) {
            collectFreeSymbols(c.item, emptyBound, allRefs);
          }
          const dangling = [] as string[];
          for (const delKey of deletedDefs) {
            if (allRefs.has(delKey)) {
              dangling.push(`deleted-define-referenced:${delKey}`);
            }
          }
          if (dangling.length > 0) {
            return { "conflicts": dangling, "ok": false, "reason": `merged ops proof program references deleted define(s): ${dangling.join(", ")}` };
          }
        }
      }
    }
  }
  const orderedDefs = orderDefinesByDependencies(defRes.merged);
  if (orderedDefs === undefined) {
    return { "conflicts": ["define-cycle"], "ok": false, "reason": "cyclic define dependencies after merging ops proof program" };
  }
  const mergedDoc = ["begin"] as unknown[];
  for (const d of orderedDefs) {
    mergedDoc.push(d.item);
  }
  const tailForm = [ours.tailHead] as unknown[];
  for (const c of checkRes.merged) {
    tailForm.push(c.item);
  }
  mergedDoc.push(tailForm);
  return { "conflicts": [], "merged": `${JSON.stringify(mergedDoc, null, 2)}\n`, "ok": true };
};
