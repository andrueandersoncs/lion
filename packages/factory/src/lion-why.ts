/**
 * Pure provenance helpers converting `@lionlang/core` `WhyExplanation` trees
 * into display/proof structures and extracting grounded supporting base facts.
 */

import type { WhyExplanation } from "@lionlang/core";
import { valToJs } from "./lion-bindings.ts";

/** Converts a `@lionlang/core` `WhyExplanation` into a canonical JSON explanation tree. */
export const whyExplanationToUiTree = (
  w: WhyExplanation
): Readonly<Record<string, unknown>> => {
  const atom = [w.atom.rel, ...w.atom.args.map(valToJs)];
  switch (w.kind) {
    case "base":
      return { fact: atom, given: true, valid: true };
    case "derived":
      return {
        because: w.premises.map(whyExplanationToUiTree),
        fact: atom,
        rule: w.ruleId,
        valid: true,
        ...(w.absentNegs.length > 0 ? { absentNegs: w.absentNegs } : {}),
      };
    case "absent":
      return { absent: atom, reason: w.reason, valid: false };
    case "undecided":
      return { reason: w.reason, undecided: atom, valid: false };
    default: {
      const _exhaustive: never = w;
      return _exhaustive;
    }
  }
};

/** Extracts all leaf ground base-fact tuples from a `whyExplanationToUiTree` tree. */
export const extractWhyBaseFacts = (
  tree: unknown,
  out: (readonly unknown[])[] = []
): readonly (readonly unknown[])[] => {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) {
    return out;
  }
  const rec = tree as Record<string, unknown>;
  if (rec.given === true && Array.isArray(rec.fact)) {
    out.push(rec.fact);
    return out;
  }
  if (Array.isArray(rec.because)) {
    for (const child of rec.because) {
      extractWhyBaseFacts(child, out);
    }
  }
  return out;
};

/** Checks whether a `whyExplanationToUiTree` tree represents a valid positive derivation. */
export const isWhyTreeDerived = (tree: unknown): boolean => {
  if (typeof tree !== "object" || tree === null || Array.isArray(tree)) {
    return false;
  }
  const rec = tree as Record<string, unknown>;
  if (rec.given === true && Array.isArray(rec.fact)) {
    return true;
  }
  if (Array.isArray(rec.fact) && Array.isArray(rec.because)) {
    return rec.because.every(isWhyTreeDerived);
  }
  return false;
};
