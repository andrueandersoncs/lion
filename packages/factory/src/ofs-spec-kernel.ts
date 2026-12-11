// Generated from specs/factory/ofs-spec-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified Open Factory Spec v0.1 scalar, override-inheritance, resource-classification, runner-platform, webhook-auth, and scorer-threshold kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidSamplingRate holds iff rate is in [0, 100] for all integers (proved: true, proof/valid?: true)
 * - [prove] isValidScorerThresholds requires >= 2 labels, valid [0,1] bounds, and straddling scores around passingScore (proved: true, proof/valid?: true)
 * - [prove] isValidWebhookAuth enforces signatureScheme requirement for signature and exclusion for token/url-token (proved: true, proof/valid?: true)
 * - [prove] isValidRunnerPlatform enforces linux, macos, and windows mutual exclusions across all boolean flags (proved: true, proof/valid?: true)
 * - [prove] resolveClearableOverride inherits when omitted, clears when null, and overrides when non-null (proved: true, proof/valid?: true)
 * - [prove] isValidStageName, isValidCommitSha, isCredentialHeader, and classifyResourceKind handle valid and invalid inputs accurately (proved: true, proof/valid?: true)
 */

export type OfsResourceKind = "factory" | "worker" | "stage" | "automation" | "runner" | "webhook" | "scorer" | "benchmark-suite" | "benchmark-task" | "skill" | "unknown";

/** Open Factory Spec 5.3 stage name check: non-empty after trim, no slash, and not reserved ('start', 'end', or 'foreman'). */
export const isValidStageName = (name: string): boolean => {
  const trimmed = (name).trim();
  return ((trimmed).length > 0) && !((name).includes("/")) && (trimmed !== "start") && (trimmed !== "end") && (trimmed !== "foreman");
};

/** Open Factory Spec 5.8 benchmark repo ref check: exact 40-character hexadecimal commit SHA. */
export const isValidCommitSha = (sha: string): boolean =>
  ((sha).length === 40) && (Array.from((sha).toLowerCase())).every(((ch) => ("0123456789abcdef").includes(ch)));

/** Open Factory Spec 5.6 deliveryIdHeader guard: rejects credential-bearing HTTP headers. */
export const isCredentialHeader = (headerName: string): boolean => {
  const lower = ((headerName).trim()).toLowerCase();
  return (lower === "authorization") || (lower === "proxy-authorization") || (lower === "cookie") || (lower === "set-cookie") || (lower === "x-api-key");
};

/** Open Factory Spec 5.6 webhook authMode/signatureScheme rule: signature mode requires signatureScheme; token and url-token forbid it. */
export const isValidWebhookAuth = (authMode: string, hasSignatureScheme: boolean): boolean => {
  if (authMode === "signature") {
    return hasSignatureScheme === true;
  }
  if ((authMode === "token") || (authMode === "url-token")) {
    return hasSignatureScheme === false;
  }
  return false;
};

/** Open Factory Spec 5.7 scorer samplingRate bounds: inclusive [0, 100]. */
export const isValidSamplingRate = (rate: number): boolean =>
  (rate >= 0) && (rate <= 100);

/** Open Factory Spec 5.7 scorer labels and passingScore rule: at least 2 labels, 0 <= passingScore <= 1, at least one label >= passingScore, and at least one < passingScore. */
export const isValidScorerThresholds = (passingScore: number, minScore: number, maxScore: number, labelCount: number): boolean =>
  (labelCount >= 2) && (passingScore >= 0) && (passingScore <= 1) && (minScore >= 0) && (maxScore <= 1) && (minScore < passingScore) && (maxScore >= passingScore);

/** Open Factory Spec 5.5 runner platform mutual-exclusion rules for linux, macos, and windows. */
export const isValidRunnerPlatform = (os: string, hasLinuxImage: boolean, hasLinuxBlock: boolean, hasMacBlock: boolean): boolean => {
  if (os === "linux") {
    return (hasLinuxImage === true) && (hasMacBlock === false);
  }
  if (os === "macos") {
    return hasLinuxBlock === false;
  }
  if (os === "windows") {
    return (hasLinuxBlock === false) && (hasMacBlock === false);
  }
  return false;
};

/** Open Factory Spec 4 clearable field inheritance: omitted inherits parent; explicit null clears to empty string; non-null child value overrides parent. */
export const resolveClearableOverride = (childPresent: boolean, childIsNull: boolean, childValue: string, parentValue: string): string => {
  if (childPresent === false) {
    return parentValue;
  }
  if (childIsNull === true) {
    return "";
  }
  return childValue;
};

/** Classifies a normalized factory-relative file path into its Open Factory Spec v0.1 resource kind. */
export const classifyResourceKind = (relPath: string): OfsResourceKind => {
  if (relPath === "factory.yaml") {
    return "factory";
  }
  if ((relPath).startsWith("workers/") && (relPath).endsWith("/worker.md")) {
    return "worker";
  }
  if ((relPath).startsWith("stages/") && (relPath).endsWith(".md")) {
    return "stage";
  }
  if ((relPath).startsWith("automations/") && (relPath).endsWith("/automation.md")) {
    return "automation";
  }
  if ((relPath).startsWith("runners/") && (relPath).endsWith(".yaml")) {
    return "runner";
  }
  if ((relPath).startsWith("webhooks/") && (relPath).endsWith(".yaml")) {
    return "webhook";
  }
  if ((relPath).startsWith("scorers/") && (relPath).endsWith("/scorer.md")) {
    return "scorer";
  }
  if ((relPath).startsWith("benchmarks/") && (relPath).endsWith("/suite.yaml")) {
    return "benchmark-suite";
  }
  if ((relPath).startsWith("benchmarks/") && (relPath).includes("/tasks/") && (relPath).endsWith(".yaml")) {
    return "benchmark-task";
  }
  if (((relPath).startsWith("skills/") || (relPath).includes("/skills/")) && (relPath).endsWith("/SKILL.md")) {
    return "skill";
  }
  return "unknown";
};
