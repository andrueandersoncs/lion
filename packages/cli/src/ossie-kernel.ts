// Generated from specs/cli/ossie-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure YAML scalar/keyword classification kernel for @lionlang/cli OSSIE export/import.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isYamlKeyword recognizes reserved YAML boolean/null tokens case-insensitively and accepts normal identifiers (proved: true, proof/valid?: true)
 * - [prove] isYamlScalar classifies primitives vs arrays and objects (proved: true, proof/valid?: true)
 */

/** True iff lowercased text is a YAML 1.1/1.2 reserved boolean/null keyword. */
export const isYamlKeyword = (text: string): boolean => {
  const lower = (text).toLowerCase();
  return (lower === "false") || (lower === "no") || (lower === "null") || (lower === "off") || (lower === "on") || (lower === "true") || (lower === "yes") || (lower === "~");
};

/** Returns true iff value is null, undefined, string, number, or boolean. */
export const isYamlScalar = (value: unknown): boolean =>
  ((value) === null) || ((value) === undefined) || (typeof (value) === "string") || (typeof (value) === "number" && Number.isFinite(value)) || (typeof (value) === "boolean");
