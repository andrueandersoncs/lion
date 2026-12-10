/**
 * Public entry point for `@lionlang/arch`: living architecture anchor verification,
 * static import Reflexion, share-fragment encoding, HTML artifact rendering, and UI commands.
 */

export {
  type AnchorCliOptions,
  buildAnchorCommand,
  buildArtifactCommand,
  buildDiffSharePayload,
  buildFmtCommand,
  type DiffRenderCliOptions,
  type FmtCliOptions,
  type FmtCliResult,
  formatDiffCliOutput,
  loadGitBaseText,
  runAnchorCheckCli,
  runFmtCli,
} from "./arch-commands.ts";
export {
  classifyReflexionEdgeStatus,
  effectiveSnippetCap,
  isDeclarativeCommutativeHead,
  SNIPPET_MAX_CHARS,
} from "./arch-kernel.ts";
export {
  type AnchorCheckSummary,
  type AnchorProblem,
  type CodeAnchorRecord,
  canonicalizeDeclarativeForm,
  cleanGitEnv,
  containsCredentialSecret,
  decodeShareFragment,
  encodeShareFragment,
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  extractStaticImportEdges,
  extractStaticWorkspaceEdges,
  findGitRoot,
  formatCanonicalLionJson,
  loadGitRefFile,
  type MarkdownDiffOptions,
  projectArchitectureModelToGraph,
  type ReflexionEdge,
  renderMarkdownPrDiffReport,
  resolveAnchorFileSafe,
  type ShareFragmentResult,
  scrubCredentialSnippet,
  splitModelAndEvidence,
  verifyAnchorsInRepo,
} from "./arch-ops.ts";
export { uiCommand } from "./ui-commands.ts";
