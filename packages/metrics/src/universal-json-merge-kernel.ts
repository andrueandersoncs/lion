// Generated from specs/metrics/universal-json-merge-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for Lion's universal commutative fail-closed 3-way Lion/JSON AST merge engine: shape classification, 3-way keyed entry resolution, block-order commutativity, repository path admission, and merge-driver fail-closed fallback.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] resolveThreeWayKeyedOutcome is idempotent when ours equals theirs and never returns conflict (proved: true, proof/valid?: true)
 * - [prove] resolveThreeWayKeyedOutcome fails closed on all two-sided divergent edits and edit-vs-delete conflicts (proved: true, proof/valid?: true)
 * - [prove] resolveThreeWayKeyedOutcome symmetrically preserves disjoint single-sided additions and single-sided updates (proved: true, proof/valid?: true)
 * - [prove] chooseBlockMergeOrder flips strictly under negation for non-zero key comparisons ensuring commutative block ordering (proved: true, proof/valid?: true)
 * - [prove] decideJsonDriverFallback never routes a non-generated file without a semantic rule to generated-sentinel (proved: true, proof/valid?: true)
 * - [prove] isUniversalLionJsonMergeCandidate admits specs, ops proofs, and registries while rejecting generated artifacts, tsconfigs, and non-JSON files (proved: true, proof/valid?: true)
 */

export type BlockMergeOrder = "ours-first" | "theirs-first";

export type JsonDriverAction = "semantic-merge" | "generated-sentinel" | "fail-closed";

export type ThreeWayKeyOutcome = "keep-ours" | "take-theirs" | "delete" | "conflict";

export type UniversalJsonMergeShape = "lion-program" | "lion-spec" | "keyed-array" | "json-object" | "opaque";

/** Classifies a parsed JSON/Lion AST into one of five disjoint structural merge shapes with deterministic precedence (lion-program > lion-spec > keyed-array > json-object > opaque). */
export const classifyJsonMergeShape = (isLionProgram: boolean, isLionSpec: boolean, isKeyedArray: boolean, isPlainObject: boolean): UniversalJsonMergeShape => {
  if (isLionProgram) {
    return "lion-program";
  }
  if (isLionSpec) {
    return "lion-spec";
  }
  if (isKeyedArray) {
    return "keyed-array";
  }
  if (isPlainObject) {
    return "json-object";
  }
  return "opaque";
};

/** Formally verified fail-closed 3-way resolution for a single keyed entry (symbol, import, function, theorem, proof item, or object field). Convergent edits always succeed; two-sided divergent edits and edit-vs-delete always fail closed with "conflict". */
export const resolveThreeWayKeyedOutcome = (basePresent: boolean, oursPresent: boolean, theirsPresent: boolean, oursEqBase: boolean, theirsEqBase: boolean, oursEqTheirs: boolean): ThreeWayKeyOutcome => {
  if (oursEqTheirs) {
    if (oursPresent) {
      return "keep-ours";
    }
    return "delete";
  }
  if (!(basePresent)) {
    if (oursPresent && !(theirsPresent)) {
      return "keep-ours";
    }
    if (!(oursPresent) && theirsPresent) {
      return "take-theirs";
    }
    return "conflict";
  }
  if (!(oursPresent) && !(theirsPresent)) {
    return "delete";
  }
  if (!(oursPresent)) {
    if (theirsEqBase) {
      return "delete";
    }
    return "conflict";
  }
  if (!(theirsPresent)) {
    if (oursEqBase) {
      return "delete";
    }
    return "conflict";
  }
  if (oursEqBase) {
    return "take-theirs";
  }
  if (theirsEqBase) {
    return "keep-ours";
  }
  return "conflict";
};

/** Chooses commutative relative placement of two disjoint added declaration blocks using lexicographic comparison of their leading keys (cmp <= 0 -> ours-first, cmp > 0 -> theirs-first), preserving intra-branch evaluation order while ensuring merge(B, O, T) === merge(B, T, O). */
export const chooseBlockMergeOrder = (cmp: number): BlockMergeOrder =>
  cmp <= 0 ? "ours-first" : "theirs-first";

/** Returns true iff repoPath should be routed through the universal structural Lion/JSON 3-way AST merger: admits all non-generated *.lion.json and strict handwritten *.json files while excluding deterministic generated artifacts, JSONC tsconfigs, lockfiles, and build/cache trees. */
export const isUniversalLionJsonMergeCandidate = (repoPath: string, isGeneratedArtifact: boolean): boolean =>
  !(isGeneratedArtifact) && (((repoPath).endsWith(".json")) && (!(repoPath === "package-lock.json") && (!((repoPath).endsWith("/package-lock.json")) && (!((repoPath).startsWith("node_modules/")) && (!((repoPath).includes("/node_modules/")) && (!((repoPath).startsWith("dist/")) && (!((repoPath).includes("/dist/")) && (!((repoPath).startsWith(".turbo/")) && (!((repoPath).includes("/.turbo/")) && (!(repoPath === "tsconfig.json") && (!((repoPath).endsWith("/tsconfig.json")) && (!((repoPath).startsWith("tsconfig.")) && !((repoPath).includes("/tsconfig."))))))))))))));

/** Governs merge-generated.ts dispatch so non-generated handwritten files can NEVER silently fall into resolveGeneratedMerge (which keeps %A): semantic rules run semantic-merge, known deterministic generated artifacts run generated-sentinel, and everything else fails closed. */
export const decideJsonDriverFallback = (hasSemanticRule: boolean, isGeneratedArtifact: boolean): JsonDriverAction => {
  if (hasSemanticRule) {
    return "semantic-merge";
  }
  if (isGeneratedArtifact) {
    return "generated-sentinel";
  }
  return "fail-closed";
};
