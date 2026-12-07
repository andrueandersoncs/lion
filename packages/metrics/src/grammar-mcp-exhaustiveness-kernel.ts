// Generated from specs/metrics/grammar-mcp-exhaustiveness-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel checking JSON Schema $defs reference resolution, grammar single-source option/form coverage, and MCP handler argument schema exhaustiveness.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isDanglingDefsRef catches unresolved #/$defs/ references and ignores resolved or non-defs refs (proved: true, proof/valid?: true)
 * - [prove] isUndeclaredHandlerArg holds if and only if readByHandler is true and declaredInSchema is false (proved: true, proof/valid?: true)
 * - [prove] isSchemaSurfaceMissing holds if and only if requiredBySource is true and presentInSchema is false (proved: true, proof/valid?: true)
 */

/** Returns true iff ref points into #/$defs/ while the target definition key is absent from $defs. */
export const isDanglingDefsRef = (ref: string, hasDef: boolean): boolean =>
  (ref).startsWith("#/$defs/") && !(hasDef);

/** Returns true iff an MCP tool handler reads an argument property that is missing from the tool's declared inputSchema.properties. */
export const isUndeclaredHandlerArg = (readByHandler: boolean, declaredInSchema: boolean): boolean =>
  readByHandler && !(declaredInSchema);

/** Returns true iff a canonical grammar form or option required by single-source tables is absent from the emitted JSON Schema. */
export const isSchemaSurfaceMissing = (requiredBySource: boolean, presentInSchema: boolean): boolean =>
  requiredBySource && !(presentInSchema);
