/**
 * `@lionlang/arch` — Living architecture verification, verbatim code-snippet
 * anchor checks, two-sided workspace Reflexion, and Datalog invariant analysis
 * built on the unified 5-in-1 `@lionlang/core` kernel.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  verifyAnchorsInRepo,
} from "./arch-ops.ts";
import type { AnchorCheckSummary } from "./arch-scan.ts";

export {
  ARCH_RULES_PROGRAM,
  type ArchEdgeInput,
  type ArchInvariantSummary,
  type ArchLayerViolation,
  type ArchViaHop,
  evaluateArchModelInvariants,
  loadArchModelIntoKernel,
} from "./arch-datalog.ts";
export {
  classifyReflexionEdgeStatus,
  effectiveSnippetCap,
  type ReflexionStatus,
  SNIPPET_MAX_CHARS,
} from "./arch-kernel.ts";
export {
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  formatCanonicalLionJson,
  type MarkdownDiffOptions,
  renderMarkdownPrDiffReport,
  splitModelAndEvidence,
  verifyAnchorsInRepo,
} from "./arch-ops.ts";
export {
  type AnchorCheckSummary,
  type AnchorProblem,
  type CodeAnchorRecord,
  cleanGitEnv,
  containsCredentialSecret,
  extractStaticImportEdges,
  extractStaticWorkspaceEdges,
  findGitRoot,
  loadGitRefFile,
  type ModeledEdge,
  type ReflexionEdge,
  resolveAnchorFileSafe,
  type StaticEdge,
  scrubCredentialSnippet,
} from "./arch-scan.ts";
export * from "./choreography.ts";

/** Verifies `.lion/model.json` and `.lion/evidence.json` anchors and workspace Reflexion for a repository root. */
export const verifyLionArchitecture = (root: string): AnchorCheckSummary => {
  const read = (name: string): unknown =>
    JSON.parse(readFileSync(join(root, ".lion", name), "utf8"));
  const model = read("model.json");
  const evidence = extractAnchorsFromJson(read("evidence.json"));
  const modeledEdges = extractModeledEdgesFromJson(model);
  if (
    !(
      evidence.length &&
      modeledEdges.length &&
      modeledEdges.some((e) => JSON.stringify(e).includes("@lionlang/core"))
    )
  ) {
    throw new Error(
      "Expected Lion workspace architecture with evidence and core edges"
    );
  }
  return verifyAnchorsInRepo({
    evidence,
    modeledEdges,
    reflexion: true,
    repoRoot: root,
    strictSecrets: true,
  });
};
