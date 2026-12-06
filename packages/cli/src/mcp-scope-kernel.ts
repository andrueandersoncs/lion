// Generated from specs/cli/mcp-scope-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for domain-scoped MCP subgraph isolation (db/filter boundary semantics) and ui://lion/arch/<scope> interactive MCP App resource URI validation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isUiResourceUri accepts clean ui://lion/arch/<domain> URIs and rejects traversal, queries, spaces, and non-ui schemes (proved: true, proof/valid?: true)
 * - [prove] parseUiResourceScope extracts domain scope cleanly for valid URIs and empty string for invalid URIs (proved: true, proof/valid?: true)
 * - [prove] isScopedNodeVisible hides nodes outside scopeDomain while exposing every node for all or empty scope (proved: true, proof/valid?: true)
 * - [prove] classifyScopedEdge and isScopedEdgeAllowed allow internal and boundary-stub edges while strictly denying unrelated cross-domain edges (proved: true, proof/valid?: true)
 */

export type ScopedEdgeDecision = "allow_internal" | "allow_boundary_stub" | "deny";

export const MCP_UI_RESOURCE_PREFIX: string = "ui://lion/arch/";

export const MCP_UI_MIME_TYPE: string = "text/html+mcp";

/** Returns true iff uri is a clean ui://lion/arch/<scope> resource URI without traversal, query, fragment, backslash, or whitespace. */
export const isUiResourceUri = (uri: string): boolean =>
  (uri).startsWith(MCP_UI_RESOURCE_PREFIX) && ((uri).length > (MCP_UI_RESOURCE_PREFIX).length) && !((uri).includes("..")) && !((uri).includes(" ")) && !((uri).includes("?")) && !((uri).includes("#")) && !((uri).includes("\\"));

/** Extracts the domain scope slug from a valid ui://lion/arch/<scope> URI, or returns empty string if invalid. */
export const parseUiResourceScope = (uri: string): string =>
  isUiResourceUri(uri) ? (uri).slice((MCP_UI_RESOURCE_PREFIX).length) : "";

/** Returns true iff a node in nodeDomain is visible under scopeDomain (all or empty shows every domain; otherwise exact match). */
export const isScopedNodeVisible = (nodeDomain: string, scopeDomain: string): boolean =>
  (scopeDomain === "") || (scopeDomain === "all") || (nodeDomain === scopeDomain);

/** Classifies a directed edge under domain scoping: internal (both endpoints in scope), boundary stub (exactly one endpoint in scope), or deny (neither endpoint in scope, zero-leak isolation). */
export const classifyScopedEdge = (fromDomain: string, toDomain: string, scopeDomain: string): ScopedEdgeDecision => {
  if ((scopeDomain === "") || (scopeDomain === "all")) {
    return "allow_internal";
  }
  if ((fromDomain === scopeDomain) && (toDomain === scopeDomain)) {
    return "allow_internal";
  }
  if ((fromDomain === scopeDomain) || (toDomain === scopeDomain)) {
    return "allow_boundary_stub";
  }
  return "deny";
};

/** Returns true iff an edge is permitted under domain scoping (either internal or an explicit read-only boundary stub). */
export const isScopedEdgeAllowed = (fromDomain: string, toDomain: string, scopeDomain: string): boolean =>
  classifyScopedEdge(fromDomain, toDomain, scopeDomain) !== "deny";
