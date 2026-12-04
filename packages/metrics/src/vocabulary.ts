// Generated from specs/metrics/vocabulary.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Extracts distinct error message literals and language vocabulary counts from @lionlang/core.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createSourceFile, forEachChild, isNoSubstitutionTemplateLiteral, isStringLiteral, isTemplateExpression, type Node, ScriptTarget } from "typescript";
import type { Lion } from "./lion.ts";
import type { Source } from "./sources.ts";

export interface Vocabulary {
  /** Error classes the evaluator exports. */
  readonly errors: number;
  /** Special forms; undefined for a version that does not list them. */
  readonly forms: number | undefined;
  /** Functions of the standard library. */
  readonly functions: number;
  /**
   * Distinct messages the evaluator can answer a program with instead of a
   * value. Nearly every one states a rule the program broke, so the count
   * follows how many rules there are to break.
   */
  readonly messages: number;
}

const MESSAGE_WORDS = 4;

const WHITESPACE = /\s+/;

const isMessage = (text: string): boolean =>
  ((text.trim()).split(WHITESPACE)).length >= MESSAGE_WORDS;

const literalText = (node: Node): string | undefined => {
  if (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return isTemplateExpression(node) ? ([node.head.text, ...(node.templateSpans.map(((span) => span.literal.text)))]).join("…") : undefined;
};

const collect = (node: Node, found: Set<string>): void => {
  const text = literalText(node);
  if ((text !== undefined) && isMessage(text)) {
    {
      found.add(text);
    }
  }
  forEachChild(node, ((child) => collect(child, found)));
};

export const messagesIn = (sources: readonly Source[]): string[] => {
  const found = new Set<string>();
  for (const source of sources) {
    collect(createSourceFile(source.path, source.text, ScriptTarget.Latest, true), found);
  }
  return ([...(found)]).sort();
};

export const vocabularyOf = (lion: Lion, sources: readonly Source[]): Vocabulary =>
  ({ "errors": lion.errors.length, "forms": lion.forms?.length, "functions": ((Object.values(lion.stdlib)).filter(((value) => (typeof value) === "function"))).length, "messages": (messagesIn(sources)).length });
