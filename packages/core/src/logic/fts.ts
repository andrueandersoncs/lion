// Generated from specs/fts.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Thin compatibility re-export barrel for `@lionlang/core/logic/fts` backed by the unified `LexicalIndex` (`search-index.ts`) and `datomic.ts` introspection.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export { dbApiError, describeRelation, type DescribeRelationOptions, type NumericBound, type RelationDescription } from "@/logic/datomic";
export { buildSnippet, type FtsSearchHit, LEXICAL_INDEX_CACHE as FTS_CACHE, searchFulltext, type SearchRelationOptions, TOKEN_RE, tokenizeText } from "@/logic/search-index";
