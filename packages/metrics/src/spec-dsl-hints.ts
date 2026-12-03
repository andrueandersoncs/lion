// Generated from specs/metrics/spec-dsl-hints.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Lion spec DSL dialect hints, failure diagnostics, and starter verified-kernel spec scaffolding for `bun run extract`.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] specTheoremFailureHint detects if-form, greaterThanOrEqual, lessThanOrEqual, and theorem-shape errors (proved: true, proof/valid?: true)
 * - [prove] isValidKernelSpecSlug rejects empty segments, path traversal, and embedded slashes (proved: true, proof/valid?: true)
 * - [prove] kernelSpecPathFor and kernelTargetPathFor construct matching spec and target paths (proved: true, proof/valid?: true)
 */

/** Concise 1-line cheatsheet of Lion verified-kernel spec & prover dialect rules. */
export const SPEC_DSL_CHEATSHEET: string = "Spec DSL: use [\"cond\", [test, then], [\"else\", alt]] (no \"if\"), number/greaterThanOrEqualTo & number/lessThanOrEqualTo, theorem field \"goal\" (not \"statement\"), [\"quote\", [...]] for \"in\" domains, and zero runtimeOnly in verified-kernel.";

/** Maps a Lion prover/extractor theorem error message to an actionable Lion Spec DSL fix hint (or empty string when no dialect typo is detected). */
export const specTheoremFailureHint = (errorText: string): string => {
  if ((errorText).includes("[\"if\",") && (errorText).includes("is not a call")) {
    return "Lion has no \"if\" form in verified-kernel specs: use [\"cond\", [test, then], [\"else\", fallback]].";
  }
  if ((errorText).includes("\"number/greaterThanOrEqual\"")) {
    return "Use \"number/greaterThanOrEqualTo\" (not \"number/greaterThanOrEqual\").";
  }
  if ((errorText).includes("\"number/lessThanOrEqual\"")) {
    return "Use \"number/lessThanOrEqualTo\" (not \"number/lessThanOrEqual\").";
  }
  if ((errorText).includes("Expected number")) {
    return "Check theorem shape: verified-kernel theorems use { \"name\": \"...\", \"goal\": [...] } (not \"statement\"/\"quantified\"), and string literals inside \"in\" lists need [\"quote\", [...]].";
  }
  if ((errorText).includes("takes a string as argument")) {
    return "A bare string matched a Lion binding name (such as a stdlib function): wrap the literal string in [\"quote\", \"...\"] inside the theorem goal.";
  }
  return "";
};

/** Returns true iff a package/name argument to --scaffold-kernel has non-empty pkg and name segments without path traversal. */
export const isValidKernelSpecSlug = (pkg: string, name: string): boolean =>
  (pkg !== "") && (name !== "") && !((pkg).includes("..")) && !((name).includes("..")) && !((pkg).includes("/")) && !((name).includes("/"));

/** Computes the canonical specs/<pkg>/<name>.lion.json path for a scaffolded outer verified-kernel spec. */
export const kernelSpecPathFor = (pkg: string, name: string): string =>
  `${"specs/"}${pkg}${"/"}${name}${".lion.json"}`;

/** Computes the canonical packages/<pkg>/src/<name>.ts target path for a scaffolded verified-kernel spec. */
export const kernelTargetPathFor = (pkg: string, name: string): string =>
  `${"packages/"}${pkg}${"/src/"}${name}${".ts"}`;
