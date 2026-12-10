/**
 * Thin compatibility re-export barrel for `@lionlang/core/logic/fts` backed by the unified `LexicalIndex` (`search-index.ts`) and `datomic.ts` introspection.
 */

export {
  type DescribeRelationOptions,
  dbApiError,
  describeRelation,
  type NumericBound,
  type RelationDescription,
} from "@/logic/datomic";
export {
  buildSnippet,
  type FtsSearchHit,
  LEXICAL_INDEX_CACHE as FTS_CACHE,
  type SearchRelationOptions,
  searchFulltext,
  TOKEN_RE,
  tokenizeText,
} from "@/logic/search-index";
