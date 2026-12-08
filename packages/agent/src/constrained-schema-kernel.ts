// Generated from specs/agent/constrained-schema-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion kernel governing opt-in Draft 2020-12 lionProgramJsonSchema constrained decoding across agent providers so constrained decoding stays strictly opt-in and never enables on providers lacking clean tools+schema support.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] opt-out strictly disables constrained decoding for every provider class (proved: true, proof/valid?: true)
 * - [prove] unsupported providers never enable constrained decoding even when opted in (proved: true, proof/valid?: true)
 * - [prove] supported providers enable constrained decoding iff opted in and dialect defaults fail-closed to query (proved: true, proof/valid?: true)
 */

/** Returns true iff the agent model provider cleanly supports Draft 2020-12 tools+schema constrained decoding (agy or subq). */
export const providerSupportsConstrainedLionSchema = (provider: string): boolean =>
  (provider === "agy") || (provider === "subq");

/** Resolves opt-in constrained decoding mode: returns disabled-opt-out when not explicitly requested, disabled-provider-unsupported when the provider lacks tools+schema support, and enabled iff both opted in and supported. */
export const resolveConstrainedLionSchemaMode = (optIn: boolean, provider: string): "enabled" | "disabled-opt-out" | "disabled-provider-unsupported" => {
  if (!(optIn)) {
    return "disabled-opt-out";
  }
  if (providerSupportsConstrainedLionSchema(provider)) {
    return "enabled";
  }
  return "disabled-provider-unsupported";
};

/** Normalizes requested Lion JSON schema dialect into full or fail-closed read-only query mode. */
export const normalizeConstrainedSchemaDialect = (mode: string): "full" | "query" =>
  mode === "full" ? "full" : "query";
