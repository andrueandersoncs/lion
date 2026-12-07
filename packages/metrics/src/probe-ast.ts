// Generated from specs/metrics/probe-ast.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure lexical AST analyzer for Lion history probe programs backed by @lionlang/core's shared scope-aware walkLionAst.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { walkLionAst } from "@lionlang/core/evaluation/ast-walk";

export interface StaticProbeCall {
  readonly arg: string | undefined;
  readonly op: string;
}

const HAS_GLOB = /[*?]/;

const LEADING_DOT_SLASH = /^\.\//;

/** Returns the longest glob-free directory prefix of a repo/files pattern. */
export const probeGlobBaseDir = (pattern: string): string => {
  const cleaned = pattern.replace(LEADING_DOT_SLASH, "");
  if (!(HAS_GLOB.test(cleaned))) {
    return cleaned.length === 0 ? "." : cleaned;
  }
  const base = [] as string[];
  for (const part of cleaned.split("/")) {
    {
      if (HAS_GLOB.test(part)) {
        break;
      }
      base.push(part);
    }
  }
  return base.length === 0 ? "." : base.join("/");
};

const staticPathArg = (term: unknown, bound: ReadonlySet<string>): string | undefined => {
  if (Array.isArray(term) && (term.length === 2) && (term[0] === "quote") && ((typeof term[1]) === "string")) {
    return term[1] as string;
  }
  if (((typeof term) === "string") && !((bound).has(term)) && !(term.startsWith("?"))) {
    return term;
  }
  return undefined;
};

/** Extracts statically resolvable probe op calls using @lionlang/core's scope-aware walkLionAst. */
export const extractStaticProbeCalls = (program: unknown, ops: ReadonlySet<string>): readonly StaticProbeCall[] => {
  const calls = [] as StaticProbeCall[];
  walkLionAst(program, ((term, ctx) => {
  if (Array.isArray(term) && ((typeof term[0]) === "string") && (ops).has(term[0]) && !((ctx.bound).has(term[0]))) {
    calls.push({ "arg": staticPathArg(term[1], ctx.bound), "op": (term[0] as string) });
  }
}));
  return calls;
};
