// Generated from specs/sf-quote.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lion `quote` special form returning unevaluated AST literals.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] quote returns literal values unchanged (proved: true, proof/valid?: true)
 */

import type { Compiled } from "@/evaluation/compiled";
import type { QuoteFormSchema } from "@/schemas/evaluation";

/** Gives what it quotes, as it is written. */
export const compileQuote =
  ([_, args]: typeof QuoteFormSchema.Type): Compiled =>
  () =>
    args;
