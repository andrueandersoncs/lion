// Generated from specs/autofix.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Machine-applicable RFC 6902 JSON Patch quick-fixes derived from Lion static analysis (`analyze`) and Lion-written lints (`lint`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] wrapMultiGoals wraps multi-goal query (with and without options) and find forms into explicit and-conjunctions (proved: true, proof/valid?: true)
 * - [prove] replaceFix emits a single RFC 6902 replace op targeting the exact diagnostic pointer (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { analyze, flattenAnalysis } from "@/analysis/analyze";
import { applyJsonPatches as applyJsonPatchesKernel, type JsonPatchOp as AutofixJsonPatchOp, valueAtPointer } from "@/analysis/autofix-patch";
import { lint } from "@/analysis/lint";
import { stdlib } from "@/modules";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { BARE_CALL_SUGGESTION_REGEX, DID_YOU_MEAN_REGEX } from "@/errors/evaluation";

export type { JsonPatchOp } from "@/analysis/autofix-patch";

export interface AutoFix {
  readonly at: string;
  readonly message: string;
  readonly patch: readonly JsonPatchOp[];
  readonly severity: "error" | "warning";
}

export interface SuggestFixesOptions {
  /** Relations already declared in a persisted database (for lint checks). */
  readonly declared?: readonly string[];
  /** Environment bindings visible to the program (defaults to `stdlib`). */
  readonly environment?: Readonly<Record<string, unknown>>;
}

type JsonPatchOp = AutofixJsonPatchOp;

const DID_YOU_MEAN = DID_YOU_MEAN_REGEX;

const BARE_CALL_SUGGESTION = BARE_CALL_SUGGESTION_REGEX;

/** Pure immutable RFC 6902 patch applier for Lion JSON programs (verified & extracted from specs/autofix-patch.lion.json). */
export const applyJsonPatches = applyJsonPatchesKernel;

/** Builds a single RFC 6902 replace AutoFix record. */
const replaceFix = (at: string, message: string, value: unknown, severity: "error" | "warning" = "warning"): AutoFix =>
  ({ at, message, "patch": [{ "op": "replace", "path": at, value }], severity });

/** Wraps multi-goal `query` or `find` forms in an explicit `["and", ...]` conjunction. */
const wrapMultiGoals = (target: readonly unknown[]): unknown => {
  if (((target).at(0) === "query") && ((target).length >= 3)) {
    const last = (target).at(-1);
    const hasOptions = typeof (last) === "object" && (last) !== null && !Array.isArray(last);
    const goals = hasOptions ? (target).slice(1, -1) : (target).slice(1);
    if (hasOptions) {
      return ["query", ["and", ...(goals)], last];
    }
    return ["query", ["and", ...(goals)]];
  }
  if (((target).at(0) === "find") && ((target).length >= 4)) {
    return ["find", (target).at(1), ["and", ...((target).slice(2))]];
  }
  return undefined;
};

/** Maps a single lint warning at pointer `at` into a deterministic RFC 6902 quick-fix when applicable. */
const fixForLint = (program: unknown, at: string, warning: string): AutoFix | undefined => {
  const target = valueAtPointer(program, at);
  if (Array.isArray(target) && ((target).length > 0)) {
    if ((warning).includes("write [\"array/make\"")) {
      return replaceFix(at, warning, ["array/make", ...(target)]);
    }
    if ((warning).includes("wrap multiple goals in [\"and\", ...]")) {
      const wrapped = wrapMultiGoals(target);
      return wrapped === undefined ? undefined : replaceFix(at, warning, wrapped);
    }
  }
  return (warning).includes("unquoted logic variable") && (typeof (target) === "string") ? replaceFix(at, warning, ["quote", target]) : undefined;
};

/** Extracts Did-you-mean replacement fixes from a flattened static-analysis node. */
const fixFromNode = (node: ReturnType<typeof flattenAnalysis>[number]): readonly AutoFix[] => {
  if (!((typeof (node.value) === "string"))) {
    return [];
  }
  const out: AutoFix[] = [];
  const checks = [[node.diagnostic, DID_YOU_MEAN, "error"], [node.warning, BARE_CALL_SUGGESTION, "warning"]] as const;
  for (const [text, re, severity] of checks) {
    const match = text === undefined ? null : re.exec(text);
    if ((match?.[1] !== undefined) && (text !== undefined)) {
      (out).push(replaceFix(node.pointer, text, match[1], severity));
    }
  }
  return out;
};

/** Analyzes and lints `program`, returning deterministic RFC 6902 JSON Patch quick-fixes for fixable errors and warnings. */
export const suggestFixes = (program: unknown, options: SuggestFixesOptions = {  }): Effect.Effect<readonly AutoFix[]> =>
  Effect.map(lint(program, (options.declared ?? [])), ((lints) => {
  const fixes: AutoFix[] = [];
  const seen = new Set<string>();
  const push = (fix: AutoFix) => {
  const key = `${fix.at}:${JSON.stringify(fix.patch)}`;
  if (!((seen).has(key))) {
    (seen).add(key);
    (fixes).push(fix);
  }
};
  const tree = analyze((program as LionExpressionType), (options.environment ?? stdlib));
  for (const node of flattenAnalysis(tree)) {
    for (const fix of fixFromNode(node)) {
      push(fix);
    }
  }
  for (const item of lints) {
    const fix = fixForLint(program, item.at, item.warning);
    if (fix !== undefined) {
      push(fix);
    }
  }
  return fixes.sort(((a, b) => a.at.localeCompare(b.at)));
}));
