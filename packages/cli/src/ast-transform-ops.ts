// Generated from specs/cli/ast-transform-ops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure zero-I/O Lion AST proof reattachment, pending-hole conversion, form updates, capture-avoiding symbol renaming, definition moving, 3-way JSON AST merging, and STDLIB_COSTS extracted from packages/cli/src/ast-tools.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { pathToPointer } from "@lionlang/core/analysis/analyze";

export interface NamedFormDef {
  readonly form: unknown;
  readonly name: string;
}

export interface MergeConflict {
  readonly id: string;
  readonly pointer: string;
}

export interface MergeResult {
  readonly conflicts: readonly MergeConflict[];
  readonly merged: unknown;
  readonly ok: boolean;
}

export interface FormUpdateOptions {
  readonly name?: string | undefined;
  readonly pending?: boolean | undefined;
  readonly proofs?: boolean | undefined;
}

export const STDLIB_COSTS: Readonly<Record<string, string>> = { "array/concat": "Cost: O(n + m) time and space (allocates combined array).", "array/filter": "Cost: O(n) time and space.", "array/flatMap": "Cost: O(n + m) time and space.", "array/group-by": "Cost: O(n) average time and space.", "array/head": "Cost: O(1) time and space.", "array/includes?": "Cost: O(n) linear scan.", "array/length": "Cost: O(1) time and space.", "array/make": "Cost: O(n) time and space.", "array/map": "Cost: O(n) time and space.", "array/reduce": "Cost: O(n) time, O(1) extra space.", "array/sort": "Cost: O(n log n) time, O(n) space.", "func/catch": "Cost: O(1) handler installation.", "func/hole": "Cost: O(1) static hole marker (fails if evaluated).", "func/mock": "Cost: O(m) setup over m methods, O(1) dispatch (testMode only).", "graph/cycles": "Cost: O(V + E) Tarjan SCC traversal.", "graph/dominators": "Cost: O(V * (V + E)) iterative dominator fixpoint.", "graph/influence": "Cost: O(V + E) weighted path propagation.", "graph/pageRank": "Cost: O(k * (V + E)) over k power iterations.", "graph/shortestPath": "Cost: O((V + E) log V) Dijkstra shortest path.", "number/add": "Cost: O(1) for machine integers, O(d) for d-digit exact rationals.", "number/divide": "Cost: O(d^2) exact GCD-normalized rational division.", "number/multiply": "Cost: O(d^2) exact rational multiplication.", "object/get": "Cost: O(1) average property lookup.", "object/has?": "Cost: O(1) average own-property check.", "object/keys": "Cost: O(k) over k keys.", "object/set": "Cost: O(k) shallow copy preserving immutability.", "proof/bounds": "Cost: O(c^2) linear projection / branch-and-bound over constraints.", "proof/calc": "Cost: O(s) step-by-step chain checking across s steps.", "proof/laws": "Cost: O(L) solver checks over L algebraic laws + kernel verification.", "proof/prove": "Cost: O(c) linear/omega proof search; exponential worst case on splits.", "proof/sensitivity": "Cost: O(d) over derivations for min-cut resilience.", "proof/smt": "Cost: Bounded deterministically by rlimit (default 2,000,000 units).", "proof/valid?": "Cost: O(|cert|) linear zero-solver kernel replay.", "proof/verify": "Cost: Solver attempt + O(k) deterministic fuzz/cross-check runs.", "string/concat": "Cost: O(n) total characters.", "string/includes": "Cost: O(n * m) worst case, O(n) typical.", "string/length": "Cost: O(1) UTF-16 code-unit length.", "string/matches?": "Cost: O(n) guarded against catastrophic nested-quantifier ReDoS.", "string/startsWith": "Cost: O(m) prefix length.", "time/add": "Cost: O(1) exact integer millisecond arithmetic.", "time/diff": "Cost: O(1) exact millisecond difference.", "time/parse": "Cost: O(1) fixed ISO-8601 UTC parse.", "time/virtual-clock": "Cost: O(1) schedule, O(t) advanceNext over t pending timers." };

const isProofForm = (x: unknown): boolean => {
  return Array.isArray(x) && ((typeof x[0]) === "string") && ((x[0] as string)).startsWith("proof/");
};

/** Reattaches proof/* forms from oldForm onto newForm when both are begin forms and newForm omits proofs. */
export const reattachHiddenProofs = (oldForm: unknown, newForm: unknown): unknown => {
  if (Array.isArray(oldForm) && (oldForm[0] === "begin") && Array.isArray(newForm) && (newForm[0] === "begin")) {
    {
      const oldProofs = [] as unknown[];
      for (let i = 1; i < oldForm.length; i += 1) {
        {
          const item = oldForm[i];
          if (isProofForm(item)) {
            oldProofs.push(item);
          }
        }
      }
      let hasNewProofs = false;
      for (let i = 1; i < newForm.length; i += 1) {
        if (isProofForm(newForm[i])) {
          {
            hasNewProofs = true;
            break;
          }
        }
      }
      if ((oldProofs.length > 0) && !(hasNewProofs)) {
        return ["begin", ...(newForm.slice(1)), ...(oldProofs)];
      }
    }
  }
  return newForm;
};

export const arityOfDefine = (form: unknown): number | undefined => {
  if (Array.isArray(form) && (form[0] === "define") && Array.isArray(form[2]) && (((form[2] as unknown[]))[0] === "lambda") && Array.isArray(((form[2] as unknown[]))[1])) {
    return ((((form[2] as unknown[]))[1] as unknown[])).length;
  }
  return undefined;
};

const convertBrokenCallsToPendingHoles = (node: unknown, fnName: string, expectedArity: number, counter: number[]): unknown => {
  if (Array.isArray(node)) {
    {
      if (node[0] === "quote") {
        return node;
      }
      if ((node[0] === fnName) && ((node.length - 1) !== expectedArity)) {
        {
          const nextCount = (counter[0] ?? 0) + 1;
          (counter)[0] = nextCount;
          return ["func/hole", `pending_${nextCount}`, null, ["quote", { "was": node, "why": `call to ${fnName}: expects ${expectedArity} argument(s), got ${node.length - 1}` }]];
        }
      }
      const mapped = [] as unknown[];
      for (const item of node) {
        mapped.push(convertBrokenCallsToPendingHoles(item, fnName, expectedArity, counter));
      }
      return mapped;
    }
  }
  if ((node !== null) && ((typeof node) === "object")) {
    {
      const entries = [] as [string, unknown][];
      for (const pair of Object.entries((node as Record<string, unknown>))) {
        entries.push([pair[0], convertBrokenCallsToPendingHoles(pair[1], fnName, expectedArity, counter)]);
      }
      return Object.fromEntries(entries);
    }
  }
  return node;
};

export const inferredFormName = (form: unknown): string | undefined => {
  if (!(Array.isArray(form))) {
    return undefined;
  }
  const head = form[0];
  if (((head === "define") || (head === "relation") || (head === "schema")) && ((typeof form[1]) === "string")) {
    return form[1] as string;
  }
  return undefined;
};

/** Updates or appends a top-level form in place, optionally reattaching hidden proofs and converting broken calls on arity change into pending func/hole markers. */
export const applyFormUpdate = (forms: unknown[], defs: readonly NamedFormDef[], incomingForm: unknown, options: FormUpdateOptions): number => {
  const targetName = options.name ?? inferredFormName(incomingForm);
  let idx = -1;
  if ((targetName !== undefined) && (targetName.length > 0)) {
    for (let i = 0; i < defs.length; i += 1) {
      if (((defs[i] as NamedFormDef)).name === targetName) {
        {
          idx = i;
          break;
        }
      }
    }
  }
  if (idx < 0) {
    {
      forms.push(incomingForm);
      return 0;
    }
  }
  const oldForm = forms[idx];
  const mergedForm = options.proofs === true ? incomingForm : reattachHiddenProofs(oldForm, incomingForm);
  (forms)[idx] = mergedForm;
  const oldArity = arityOfDefine(oldForm);
  const newArity = arityOfDefine(mergedForm);
  if (!(((options.pending === true) && (targetName !== undefined) && (targetName.length > 0) && (oldArity !== undefined) && (newArity !== undefined) && (oldArity !== newArity)))) {
    return 0;
  }
  const counter = [0] as number[];
  for (let i = 0; i < forms.length; i += 1) {
    if (i !== idx) {
      (forms)[i] = convertBrokenCallsToPendingHoles(forms[i], targetName, newArity, counter);
    }
  }
  return counter[0] ?? 0;
};

const renameLambda = (program: readonly unknown[], oldName: string, newName: string, shadowed: ReadonlySet<string>): unknown[] => {
  const nextShadow = new Set<string>();
  for (const s of shadowed) {
    nextShadow.add(s);
  }
  const params = program[1];
  let mappedParams = params as unknown;
  if ((typeof params) === "string") {
    nextShadow.add((params as string));
  } else if (Array.isArray(params)) {
    {
      const outParams = [] as unknown[];
      for (const p of params) {
        if ((typeof p) === "string") {
          {
            nextShadow.add((p as string));
            outParams.push(p);
          }
        } else if (Array.isArray(p) && ((typeof p[0]) === "string")) {
          {
            nextShadow.add((p[0] as string));
            if (p.length >= 2) {
              outParams.push([p[0], renameSymbol(p[1], oldName, newName, shadowed)]);
            } else {
              outParams.push(p);
            }
          }
        } else {
          outParams.push(p);
        }
      }
      mappedParams = outParams;
    }
  }
  const mappedBody = renameSymbol(program[2], oldName, newName, nextShadow);
  if (program.length >= 4) {
    return ["lambda", mappedParams, mappedBody, renameSymbol(program[3], oldName, newName, shadowed)];
  }
  return ["lambda", mappedParams, mappedBody];
};

/** Capture-avoiding symbol renamer across Lion JSON AST forms. */
export const renameSymbol = (program: unknown, oldName: string, newName: string, shadowed?: ReadonlySet<string>): unknown => {
  const seenShadow = shadowed ?? new Set<string>();
  if ((typeof program) === "string") {
    return (program === oldName) && !(seenShadow.has(oldName)) ? newName : program;
  }
  if (Array.isArray(program)) {
    {
      if ((program.length === 0) || (program[0] === "quote")) {
        return program;
      }
      if ((program[0] === "lambda") && (program.length >= 3)) {
        return renameLambda(program, oldName, newName, seenShadow);
      }
      const mapped = [] as unknown[];
      for (const item of program) {
        mapped.push(renameSymbol(item, oldName, newName, seenShadow));
      }
      return mapped;
    }
  }
  if ((program !== null) && ((typeof program) === "object")) {
    {
      const entries = [] as [string, unknown][];
      for (const pair of Object.entries((program as Record<string, unknown>))) {
        entries.push([pair[0], renameSymbol(pair[1], oldName, newName, seenShadow)]);
      }
      return Object.fromEntries(entries);
    }
  }
  return program;
};

/** Moves a named top-level definition from srcProgram to dstProgram using the caller-provided extractDefs helper. */
export const moveDefinitionWithExtract = (srcProgram: unknown, name: string, dstProgram: unknown, extractDefs: (program: unknown) => readonly NamedFormDef[]): { readonly dst: unknown; readonly ok: boolean; readonly src: unknown } => {
  const srcForms = (Array.isArray(srcProgram) && (srcProgram[0] === "begin") ? srcProgram.slice(1) : [srcProgram]) as unknown[];
  const defs = extractDefs(srcProgram);
  let idx = -1;
  for (let i = 0; i < defs.length; i += 1) {
    if (((defs[i] as NamedFormDef)).name === name) {
      {
        idx = i;
        break;
      }
    }
  }
  if (idx === -1) {
    return { "dst": dstProgram, "ok": false, "src": srcProgram };
  }
  const spliced = srcForms.splice(idx, 1);
  const moved = spliced[0];
  const dstForms = (Array.isArray(dstProgram) && (dstProgram[0] === "begin") ? dstProgram.slice(1) : [dstProgram]) as unknown[];
  dstForms.push(moved);
  const nextDst = dstForms.length === 1 ? dstForms[0] : ["begin", ...(dstForms)];
  const nextSrc = srcForms.length === 1 ? srcForms[0] : ["begin", ...(srcForms)];
  return { "dst": nextDst, "ok": true, "src": nextSrc };
};

const deepEq = (a: unknown, b: unknown): boolean => {
  return JSON.stringify(a) === JSON.stringify(b);
};

const isBeginForm = (v: unknown): boolean => {
  return Array.isArray(v) && (v[0] === "begin");
};

const isPlainRecord = (v: unknown): boolean => {
  return (v !== null) && ((typeof v) === "object") && !(Array.isArray(v));
};

const mergeBeginForms = (b: readonly unknown[], o: readonly unknown[], t: readonly unknown[], path: readonly (string | number)[], extractDefs: (program: unknown) => readonly NamedFormDef[], conflicts: MergeConflict[], seqCounter: number[]): unknown[] => {
  const bDefs = extractDefs(b);
  const oDefs = extractDefs(o);
  const tDefs = extractDefs(t);
  const bMap = new Map<string, unknown>();
  for (const d of bDefs) {
    bMap.set(d.name, d.form);
  }
  const oMap = new Map<string, unknown>();
  for (const d of oDefs) {
    oMap.set(d.name, d.form);
  }
  const tMap = new Map<string, unknown>();
  for (const d of tDefs) {
    tMap.set(d.name, d.form);
  }
  const orderSet = new Set<string>();
  for (const d of oDefs) {
    orderSet.add(d.name);
  }
  for (const d of tDefs) {
    orderSet.add(d.name);
  }
  const order = [...(orderSet)] as string[];
  const mergedForms = [] as unknown[];
  for (let i = 0; i < order.length; i += 1) {
    {
      const name = order[i] as string;
      const bf = bMap.get(name);
      const ofVal = oMap.get(name);
      const tf = tMap.get(name);
      if ((ofVal === undefined) && (tf !== undefined)) {
        if ((bf === undefined) || !(deepEq(bf, tf))) {
          mergedForms.push(tf);
        }
      } else if ((tf === undefined) && (ofVal !== undefined)) {
        if ((bf === undefined) || !(deepEq(bf, ofVal))) {
          mergedForms.push(ofVal);
        }
      } else {
        mergedForms.push(mergeAstNode(bf, ofVal, tf, [...(path), (i + 1)], extractDefs, conflicts, seqCounter));
      }
    }
  }
  return ["begin", ...(mergedForms)];
};

const mergeAstNode = (b: unknown, o: unknown, t: unknown, path: readonly (string | number)[], extractDefs: (program: unknown) => readonly NamedFormDef[], conflicts: MergeConflict[], seqCounter: number[]): unknown => {
  if (deepEq(o, t)) {
    return o;
  }
  if (deepEq(b, o)) {
    return t;
  }
  if (deepEq(b, t)) {
    return o;
  }
  if (isBeginForm(b) && isBeginForm(o) && isBeginForm(t)) {
    return mergeBeginForms((b as readonly unknown[]), (o as readonly unknown[]), (t as readonly unknown[]), path, extractDefs, conflicts, seqCounter);
  }
  if (Array.isArray(b) && Array.isArray(o) && Array.isArray(t) && (b.length === o.length) && (b.length === t.length)) {
    {
      const outArr = [] as unknown[];
      for (let i = 0; i < b.length; i += 1) {
        outArr.push(mergeAstNode(b[i], o[i], t[i], [...(path), i], extractDefs, conflicts, seqCounter));
      }
      return outArr;
    }
  }
  if (isPlainRecord(b) && isPlainRecord(o) && isPlainRecord(t)) {
    {
      const bRec = b as Record<string, unknown>;
      const oRec = o as Record<string, unknown>;
      const tRec = t as Record<string, unknown>;
      const keys = new Set<string>();
      for (const k of Object.keys(bRec)) {
        keys.add(k);
      }
      for (const k of Object.keys(oRec)) {
        keys.add(k);
      }
      for (const k of Object.keys(tRec)) {
        keys.add(k);
      }
      const entries = [] as [string, unknown][];
      for (const k of keys) {
        entries.push([k, mergeAstNode(bRec[k], oRec[k], tRec[k], [...(path), k], extractDefs, conflicts, seqCounter)]);
      }
      return Object.fromEntries(entries);
    }
  }
  const nextSeq = (seqCounter[0] ?? 0) + 1;
  (seqCounter)[0] = nextSeq;
  const id = `conflict_${nextSeq}`;
  conflicts.push({ id, "pointer": pathToPointer(path) });
  return ["func/hole", id, null, ["quote", { "base": b, "ours": o, "theirs": t }]];
};

/** 3-way semantic JSON AST merger emitting typed func/hole conflict markers on genuine divergence. */
export const mergeJsonAstWithExtract = (base: unknown, ours: unknown, theirs: unknown, extractDefs: (program: unknown) => readonly NamedFormDef[]): MergeResult => {
  const conflicts = [] as MergeConflict[];
  const seqCounter = [0] as number[];
  const merged = mergeAstNode(base, ours, theirs, [], extractDefs, conflicts, seqCounter);
  return { conflicts, merged, "ok": (conflicts.length === 0) };
};
