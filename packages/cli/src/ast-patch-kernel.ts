// Generated from specs/cli/ast-patch-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified structural JSON/Lion AST outline and zero-echo patch kernel built on @lionlang/core's RFC 6902 applyJsonPatches (UI node ID removal/replacement/prop-update, module spec symbol upsert/removal, and raw RFC 6902 ops).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] compareSiblingRemovalIndices orders strictly higher sibling index first (proved: true, proof/valid?: true)
 * - [prove] countPlannedPatchOps is always non-negative and zero iff all channels are non-positive (proved: true, proof/valid?: true)
 * - [prove] clampOutlineLimit always stays within [1, 500] (proved: true, proof/valid?: true)
 */

import { applyJsonPatches, type JsonPatchOp } from "@lionlang/core/analysis/autofix";

export interface UiNodeLocation {
  readonly id: string;
  readonly index: number;
  readonly kind: string;
  readonly parentPointer: string;
  readonly pointer: string;
}

export interface AstOutlineEntry {
  readonly detail?: string | undefined;
  readonly kind: string;
  readonly name: string;
  readonly pointer: string;
}

export interface CompactAstOutline {
  readonly entries: readonly AstOutlineEntry[];
  readonly fileKind: "lion-program" | "lion-spec" | "json-object" | "json-array";
  readonly text: string;
  readonly totalEntries: number;
  readonly truncated: boolean;
}

export interface StructuralPatchRequest {
  readonly ops?: readonly JsonPatchOp[] | undefined;
  readonly removeUiIds?: readonly string[] | undefined;
  readonly replaceUi?: Readonly<Record<string, unknown>> | undefined;
  readonly setUiProps?: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined;
  readonly specAddImports?: readonly Readonly<Record<string, unknown>>[] | undefined;
  readonly specAddTheorems?: readonly Readonly<Record<string, unknown>>[] | undefined;
  readonly specRemoveConstants?: readonly string[] | undefined;
  readonly specRemoveFunctions?: readonly string[] | undefined;
  readonly specRemoveTheorems?: readonly string[] | undefined;
  readonly specSetConstants?: readonly Readonly<Record<string, unknown>>[] | undefined;
  readonly specSetFunctions?: readonly Readonly<Record<string, unknown>>[] | undefined;
}

export interface StructuralPatchResult {
  readonly appliedOps: number;
  readonly errors: readonly string[];
  readonly next: unknown;
  readonly ok: boolean;
  readonly ops: readonly JsonPatchOp[];
  readonly summary: readonly string[];
}

/** Orders sibling array removal indices strictly descending so removing higher indices never shifts lower sibling indices. */
const compareSiblingRemovalIndices = (a: number, b: number): number =>
  b - a;

/** Non-negative total RFC 6902 patch count across UI, spec-symbol, and raw patch channels. */
const countPlannedPatchOps = (uiOps: number, specOps: number, rawOps: number): number =>
  ((uiOps < 0 ? 0 : uiOps) + (specOps < 0 ? 0 : specOps)) + (rawOps < 0 ? 0 : rawOps);

/** Clamps compact AST outline output entries to [1, 500] so outlining huge files never overflows context. */
const clampOutlineLimit = (rawLimit: number): number => {
  if (rawLimit < 1) {
    return 1;
  }
  if (rawLimit > 500) {
    return 500;
  }
  return rawLimit;
};

/** Appends an RFC 6902 escaped JSON Pointer segment (~ -> ~0, / -> ~1) onto a base pointer. */
const joinPointer = (base: string, segment: string): string =>
  `${base}/${(segment.replaceAll("~", "~0")).replaceAll("/", "~1")}`;

const pathExistsInJson = (root: unknown, pointer: string): boolean => {
  if (pointer === "") {
    return true;
  }
  const segs = ((pointer.split("/")).slice(1)).map(((s) => (s.replaceAll("~1", "/")).replaceAll("~0", "~")));
  let cur: unknown = root;
  for (const seg of segs) {
    {
      if (Array.isArray(cur)) {
        {
          const idx = Number(seg);
          if (!(Number.isInteger(idx)) || (idx < 0) || (idx >= cur.length)) {
            return false;
          }
          cur = cur[idx];
        }
      } else if (isRecord(cur) && Object.hasOwn(cur, seg)) {
        cur = cur[seg];
      } else {
        return false;
      }
    }
  }
  return true;
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  (v !== null) && ((typeof v) === "object") && !(Array.isArray(v));

const extractUiNodeId = (node: unknown): { readonly id: string; readonly kind: string } | undefined => {
  if (!(Array.isArray(node)) || (node.length < 2)) {
    return undefined;
  }
  const head = node[0];
  if (((typeof head) !== "string") || !(head.startsWith("ui/"))) {
    return undefined;
  }
  const props = node[1];
  if (!(isRecord(props))) {
    return undefined;
  }
  const rawId = props["id"];
  const id = (typeof rawId) === "string" ? rawId : (Array.isArray(rawId) && (rawId.length === 2) && (rawId[0] === "quote") && ((typeof rawId[1]) === "string") ? (rawId[1] as string) : "");
  if (id.length === 0) {
    return undefined;
  }
  return { id, "kind": head };
};

const collectUiNodes = (node: unknown, pointer: string, parentPointer: string, index: number, out: UiNodeLocation[]): void => {
  const matched = extractUiNodeId(node);
  if (matched !== undefined) {
    out.push({ "id": matched.id, index, "kind": matched.kind, parentPointer, pointer });
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i += 1) {
      collectUiNodes(node[i], `${pointer}/${i}`, pointer, i, out);
    }
    return;
  }
  if (isRecord(node)) {
    for (const entry of Object.entries(node)) {
      {
        const k = entry[0];
        const v = entry[1];
        collectUiNodes(v, joinPointer(pointer, k), pointer, -1, out);
      }
    }
  }
};

const isAncestorPointer = (ancestor: string, candidate: string): boolean =>
  (ancestor === candidate) || candidate.startsWith(`${ancestor}/`);

const planNamedArraySectionOps = (root: Record<string, unknown>, section: string, upserts: readonly Readonly<Record<string, unknown>>[], removals: readonly string[], keyField: string, ops: JsonPatchOp[], summary: string[], errors: string[]): void => {
  if ((upserts.length === 0) && (removals.length === 0)) {
    return;
  }
  const rawArr = root[section];
  const arr = Array.isArray(rawArr) ? rawArr : ([] as unknown[]);
  if (!(Array.isArray(rawArr)) && (upserts.length > 0)) {
    ops.push({ "op": ("add" as "add"), "path": `/${section}`, "value": [] });
  }
  const indexByName = new Map<string, number>();
  for (let i = 0; i < arr.length; i += 1) {
    {
      const item = arr[i];
      if (isRecord(item) && ((typeof item[keyField]) === "string")) {
        indexByName.set((item[keyField] as string), i);
      }
    }
  }
  const removeIndices = [] as number[];
  for (const rmName of removals) {
    {
      const found = indexByName.get(rmName);
      if (found === undefined) {
        errors.push(`Section /${section} has no entry with ${keyField}="${rmName}"`);
      } else {
        removeIndices.push(found);
        summary.push(`remove /${section}/${rmName}`);
      }
    }
  }
  for (const idx of removeIndices.sort(compareSiblingRemovalIndices)) {
    ops.push({ "op": ("remove" as "remove"), "path": `/${section}/${idx}` });
  }
  const removedSet = new Set<string>(removals);
  for (const entry of upserts) {
    {
      const k = entry[keyField];
      if (((typeof k) !== "string") || (k.length === 0)) {
        errors.push(`Upsert for /${section} missing string field ${keyField}`);
      } else {
        const existing = indexByName.get(k);
        if ((existing !== undefined) && !(removedSet.has(k))) {
          const shift = (removeIndices.filter(((ri) => ri < existing))).length;
          ops.push({ "op": ("replace" as "replace"), "path": `/${section}/${existing - shift}`, "value": entry });
          summary.push(`replace /${section}/${k}`);
        } else {
          ops.push({ "op": ("add" as "add"), "path": `/${section}/-`, "value": entry });
          summary.push(`add /${section}/${k}`);
        }
      }
    }
  }
};

/** Produces a compact 1-line-per-symbol / 1-line-per-UI-node outline with RFC 6902 pointers for Lion specs, Lion programs, or arbitrary JSON files. */
export const buildCompactAstOutline = (root: unknown, maxItems = 250): CompactAstOutline => {
  const limit = clampOutlineLimit(Math.floor(maxItems));
  const entries = [] as AstOutlineEntry[];
  let fileKind = "json-object" as "lion-program" | "lion-spec" | "json-object" | "json-array";
  if (isRecord(root) && ((typeof root["module"]) === "string")) {
    fileKind = "lion-spec";
    const fns = root["functions"];
    if (Array.isArray(fns)) {
      for (let i = 0; i < fns.length; i += 1) {
        {
          const fn = fns[i];
          if (isRecord(fn) && ((typeof fn["name"]) === "string")) {
            entries.push({ "detail": (fn["export"] === true ? "export" : "private"), "kind": "fn", "name": (fn["name"] as string), "pointer": `/functions/${i}` });
          }
        }
      }
    }
    const consts = root["constants"];
    if (Array.isArray(consts)) {
      for (let i = 0; i < consts.length; i += 1) {
        {
          const c = consts[i];
          if (isRecord(c) && ((typeof c["name"]) === "string")) {
            entries.push({ "detail": (c["export"] === true ? "export" : "private"), "kind": "const", "name": (c["name"] as string), "pointer": `/constants/${i}` });
          }
        }
      }
    }
    const thms = root["theorems"];
    if (Array.isArray(thms)) {
      for (let i = 0; i < thms.length; i += 1) {
        {
          const t = thms[i];
          if (isRecord(t) && ((typeof t["name"]) === "string")) {
            entries.push({ "kind": "theorem", "name": (t["name"] as string), "pointer": `/theorems/${i}` });
          }
        }
      }
    }
  } else if (Array.isArray(root)) {
    fileKind = root[0] === "begin" ? "lion-program" : "json-array";
    if (fileKind === "lion-program") {
      for (let i = 1; i < root.length; i += 1) {
        {
          const form = root[i];
          if (Array.isArray(form) && (form.length >= 2)) {
            const h = form[0];
            if (((h === "define") || (h === "relation") || (h === "schema")) && ((typeof form[1]) === "string")) {
              entries.push({ "kind": (h as string), "name": (form[1] as string), "pointer": `/${i}` });
            }
          }
        }
      }
    }
    const uiNodes = [] as UiNodeLocation[];
    collectUiNodes(root, "", "", -1, uiNodes);
    for (const u of uiNodes) {
      entries.push({ "kind": u.kind, "name": u.id, "pointer": u.pointer });
    }
  } else if (isRecord(root)) {
    for (const k of Object.keys(root)) {
      entries.push({ "kind": "key", "name": k, "pointer": joinPointer("", k) });
    }
  }
  const totalEntries = entries.length;
  const truncated = totalEntries > limit;
  const visible = entries.slice(0, limit);
  const lines = visible.map(((e) => `${e.pointer}  ${e.kind}  ${e.name}${e.detail ? ` (${e.detail})` : ""}`));
  if (truncated) {
    lines.push(`... truncated (${limit}/${totalEntries} entries)`);
  }
  return { "entries": visible, fileKind, "text": lines.join("\n"), totalEntries, truncated };
};

/** Atomically plans and applies zero-echo UI node, spec-symbol, and RFC 6902 JSON Patch mutations against any Lion or JSON AST. */
export const applyStructuralPatch = (root: unknown, request: StructuralPatchRequest): StructuralPatchResult => {
  const uiOps = [] as JsonPatchOp[];
  const specOps = [] as JsonPatchOp[];
  const rawOps = request.ops ? request.ops : ([] as readonly JsonPatchOp[]);
  const errors = [] as string[];
  const summary = [] as string[];
  const removeUiIds = request.removeUiIds ? request.removeUiIds : ([] as readonly string[]);
  const replaceUi = request.replaceUi ? request.replaceUi : {  };
  const setUiProps = request.setUiProps ? request.setUiProps : {  };
  const replaceKeys = Object.keys(replaceUi);
  const propKeys = Object.keys(setUiProps);
  if ((removeUiIds.length > 0) || (replaceKeys.length > 0) || (propKeys.length > 0)) {
    const uiNodes = [] as UiNodeLocation[];
    collectUiNodes(root, "", "", -1, uiNodes);
    const byId = new Map<string, UiNodeLocation>();
    for (const u of uiNodes) {
      byId.set(u.id, u);
    }
    for (const rid of replaceKeys) {
      {
        const loc = byId.get(rid);
        if (loc === undefined) {
          errors.push(`UI node id not found for replace: ${rid}`);
        } else {
          uiOps.push({ "op": ("replace" as "replace"), "path": loc.pointer, "value": replaceUi[rid] });
          summary.push(`replace ui#${rid} (${loc.pointer})`);
        }
      }
    }
    for (const pid of propKeys) {
      {
        const loc = byId.get(pid);
        if (loc === undefined) {
          errors.push(`UI node id not found for setUiProps: ${pid}`);
        } else {
          for (const propEntry of Object.entries((setUiProps[pid] ?? {  }))) {
            {
              const pk = propEntry[0];
              const pv = propEntry[1];
              uiOps.push({ "op": ("replace" as "replace"), "path": joinPointer(`${loc.pointer}/1`, pk), "value": pv });
              summary.push(`set ui#${pid}.${pk}`);
            }
          }
        }
      }
    }
    const removeLocs = [] as UiNodeLocation[];
    for (const rmId of removeUiIds) {
      {
        const loc = byId.get(rmId);
        if (loc === undefined) {
          errors.push(`UI node id not found for remove: ${rmId}`);
        } else {
          removeLocs.push(loc);
        }
      }
    }
    const prunedRemoveLocs = removeLocs.filter(((cand) => !(removeLocs.some(((other) => (other.pointer !== cand.pointer) && isAncestorPointer(other.pointer, cand.pointer))))));
    const sortedRemovals = ([...(prunedRemoveLocs)]).sort(((a, b) => a.parentPointer === b.parentPointer ? compareSiblingRemovalIndices(a.index, b.index) : ((b.pointer.split("/")).length - (a.pointer.split("/")).length)));
    for (const loc of sortedRemovals) {
      {
        uiOps.push({ "op": ("remove" as "remove"), "path": loc.pointer });
        summary.push(`remove ui#${loc.id} (${loc.pointer})`);
      }
    }
  }
  if (isRecord(root)) {
    planNamedArraySectionOps(root, "functions", (request.specSetFunctions ? request.specSetFunctions : []), (request.specRemoveFunctions ? request.specRemoveFunctions : []), "name", specOps, summary, errors);
    planNamedArraySectionOps(root, "constants", (request.specSetConstants ? request.specSetConstants : []), (request.specRemoveConstants ? request.specRemoveConstants : []), "name", specOps, summary, errors);
    planNamedArraySectionOps(root, "theorems", (request.specAddTheorems ? request.specAddTheorems : []), (request.specRemoveTheorems ? request.specRemoveTheorems : []), "name", specOps, summary, errors);
    planNamedArraySectionOps(root, "imports", (request.specAddImports ? request.specAddImports : []), [], "from", specOps, summary, errors);
  }
  for (const op of rawOps) {
    {
      if ((op.op === "remove") && !(pathExistsInJson(root, op.path))) {
        errors.push(`RFC 6902 remove path does not exist: ${op.path}`);
      } else {
        summary.push(`${op.op} ${op.path}`);
      }
    }
  }
  const allOps = [...(uiOps), ...(specOps), ...(rawOps)];
  const plannedCount = countPlannedPatchOps(uiOps.length, specOps.length, rawOps.length);
  if (errors.length > 0) {
    return { "appliedOps": 0, errors, "next": root, "ok": false, "ops": allOps, summary };
  }
  const next = plannedCount === 0 ? root : applyJsonPatches(root, allOps);
  return { "appliedOps": plannedCount, "errors": [], next, "ok": true, "ops": allOps, summary };
};
