// Generated from specs/history/ts-closure.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Thin delegating facade for TypeScript AST-based local relative import and star re-export closure resolution hosted in @lionlang/metrics/src/ts-module-graph.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { collectExportsWithStarReExports as collectExportsWithStarReExportsImpl, collectLocalSpecifiers as collectLocalSpecifiersImpl, resolveLocalTsClosure as resolveLocalTsClosureImpl, resolveRelativeTsFile as resolveRelativeTsFileImpl } from "../../metrics/src/ts-module-graph.ts";

/** Resolves a relative TS/TSX import or re-export specifier within the repository and package scope boundary. */
export const resolveRelativeTsFile = resolveRelativeTsFileImpl;

/** Extracts static module specifiers from top-level TypeScript import and export declarations. */
export const collectLocalSpecifiers = collectLocalSpecifiersImpl;

/** Resolves the deterministic, cycle-safe local relative TypeScript import and re-export closure starting at entryPath. */
export const resolveLocalTsClosure = resolveLocalTsClosureImpl;

/** Collects sorted public TypeScript exports from entryPath, following local relative export * from re-exports transitively. */
export const collectExportsWithStarReExports = collectExportsWithStarReExportsImpl;
