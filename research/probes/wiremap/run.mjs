import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { installSkills } from "../../../packages/cli/src/ast-tools.ts";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { repositoryFunctions } from "../../../packages/history/src/repo.ts";
import { buildPublicArtifactHtml } from "../../../packages/ui/src/artifact.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const walkFiles = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full));
    } else {
      out.push(full);
    }
  }
  return out;
};

// 1. Empirical symlink-escape & case-sensitivity probe on packages/history/src/repo.ts
const tmpBase = mkdtempSync(join(tmpdir(), "lion-wm-repo-probe-"));
let symlinkEscapeRead = null;
let symlinkEscapeError = null;
let dotDotBlocked = false;
try {
  const secretPath = join(tmpBase, "outside-secret.txt");
  const repoDir = join(tmpBase, "fake-repo");
  execFileSync("mkdir", ["-p", repoDir]);
  writeFileSync(secretPath, "SECRET_OUTSIDE_REPO_SENTINEL", "utf8");
  symlinkSync(secretPath, join(repoDir, "escape.txt"));

  const bindings = { ...stdlib, ...repositoryFunctions(repoDir) };
  try {
    symlinkEscapeRead = await Effect.runPromise(
      run(["repo/read", ["quote", "escape.txt"]], bindings)
    );
  } catch (err) {
    symlinkEscapeError = String(err);
  }

  try {
    await Effect.runPromise(
      run(["repo/read", ["quote", "../outside-secret.txt"]], bindings)
    );
  } catch {
    dotDotBlocked = true;
  }
} finally {
  rmSync(tmpBase, { force: true, recursive: true });
}

// 2. Audit packages/cli/src/index.ts for diff, repo/*, artifact, fmt, and plugin packaging
const cliIndexSource = readFileSync(
  join(root, "packages/cli/src/index.ts"),
  "utf8"
);
const diffStart = cliIndexSource.indexOf("const diffCommand = Command.make(");
const diffEnd = cliIndexSource.indexOf("const maxStepsFlag =", diffStart);
const diffSection = cliIndexSource.slice(diffStart, diffEnd);
const cliDiffHasMarkdownFlag = /markdown|format/i.test(diffSection);
const cliDiffHasLinkFlag = /--link|Flag\.\w+\("link"\)/.test(diffSection);
const cliExposesRepoOps = /repo\/read|repositoryFunctions/.test(cliIndexSource);
const cliHasFmtCommand = /Command\.make\(\s*"fmt"/.test(cliIndexSource);
const hasClaudePluginDir = existsSync(join(root, ".claude-plugin/plugin.json"));
const hasClaudeMarketplace = existsSync(
  join(root, ".claude-plugin/marketplace.json")
);

// 3. Empirical lion skill install completeness probe
const skillTmp = mkdtempSync(join(tmpdir(), "lion-wm-skill-probe-"));
let skillRuntimeFileCount = 0;
let skillInstalledFileCount = 0;
let skillInstalledEntries = [];
try {
  const isRuntimeFile = (p) => !p.includes("/evals/");
  const researchSkillFiles = walkFiles(
    join(root, "skills/lion-research")
  ).filter(isRuntimeFile);
  const reasoningSkillFiles = walkFiles(
    join(root, "skills/lion-reasoning")
  ).filter(isRuntimeFile);
  skillRuntimeFileCount =
    researchSkillFiles.length + reasoningSkillFiles.length;
  skillInstalledEntries = installSkills({ dir: skillTmp, repoRoot: root });
  skillInstalledFileCount = walkFiles(skillTmp).length;
} finally {
  rmSync(skillTmp, { force: true, recursive: true });
}

// 4. Audit @lionlang/ui graph layout, artifact size, offline fonts, and fragment sharing
const renderRichSource = readFileSync(
  join(root, "packages/ui/src/render-rich.ts"),
  "utf8"
);
const artifactSource = readFileSync(
  join(root, "packages/ui/src/artifact.ts"),
  "utf8"
);
const artifactRuntimeBytes = statSync(
  join(root, "packages/cli/dist/artifact-runtime.js")
).size;
const artifactStylesBytes = statSync(
  join(root, "packages/cli/dist/artifact-styles.css")
).size;
const workerJsBytes = statSync(join(root, "packages/cli/dist/worker.js")).size;
const replElkFile = readdirSync(join(root, "packages/repl/dist/assets")).find(
  (f) => f.startsWith("elk-worker")
);
const replElkBytes = replElkFile
  ? statSync(join(root, "packages/repl/dist/assets", replElkFile)).size
  : 0;

const sampleArtifactHtml = buildPublicArtifactHtml({
  css: readFileSync(
    join(root, "packages/cli/dist/artifact-styles.css"),
    "utf8"
  ),
  inlineRuntimeJs: readFileSync(
    join(root, "packages/cli/dist/artifact-runtime.js"),
    "utf8"
  ),
  program: ["begin", ["fact", ["edge", "a", "b"]], "ok"],
  title: "Sample Artifact",
});
const sampleArtifactBytes = Buffer.byteLength(sampleArtifactHtml, "utf8");
const artifactUsesExternalGoogleFonts = artifactSource.includes(
  "fonts.googleapis.com"
);
const artifactSupportsFragmentShare =
  /DecompressionStream|deflate-raw|location\.hash/.test(artifactSource);
const uiGraphHasGroupRegions = /groupBox|groupRegion|region/.test(
  renderRichSource.slice(
    renderRichSource.indexOf("const computeNodeRanks"),
    renderRichSource.indexOf("const lowerGraphNodes")
  )
);
const uiGraphHasCrossingMinimization = /barycenter|crossing|sweep/i.test(
  renderRichSource
);
const uiGraphHasDiffScrubber = /Before.*After|changemode|strokeDashoffset/.test(
  renderRichSource
);
const uiGraphHasExternalBundling = /bundle/i.test(
  renderRichSource.slice(
    renderRichSource.indexOf("interface GraphNodeSpec"),
    renderRichSource.indexOf("export const lowerGraph") + 400
  )
);

// 5. Audit existing Lion architecture governance pillars
const modularPolicyInvariants = readdirSync(
  join(root, "policy/invariants")
).filter((f) => f.endsWith(".json")).length;
const specNativePolicyExists = existsSync(
  join(root, "policy/invariants/spec-native-policy.json")
);
const cliDiffHasDerivedFlag = /Flag\.Boolean\("derived"\)/.test(cliIndexSource);
const cliDiffHasApplyPreview = /Flag\.String\("apply"\)/.test(cliIndexSource);

const report = {
  commit,
  date: day,
  repo_sandbox_audit: {
    dot_dot_blocked: dotDotBlocked,
    symlink_escape_succeeded:
      symlinkEscapeRead === "SECRET_OUTSIDE_REPO_SENTINEL",
    symlink_escape_read: symlinkEscapeRead,
    symlink_escape_error: symlinkEscapeError,
    cli_exposes_repo_ops: cliExposesRepoOps,
  },
  cli_diff_and_skills_audit: {
    cli_diff_has_derived_flag: cliDiffHasDerivedFlag,
    cli_diff_has_apply_preview: cliDiffHasApplyPreview,
    cli_diff_has_markdown_format: cliDiffHasMarkdownFlag,
    cli_diff_has_link_flag: cliDiffHasLinkFlag,
    cli_has_fmt_command: cliHasFmtCommand,
    has_claude_plugin_manifest: hasClaudePluginDir,
    has_claude_marketplace_manifest: hasClaudeMarketplace,
    skill_runtime_files_total: skillRuntimeFileCount,
    skill_installed_files_total: skillInstalledFileCount,
    skill_missing_runtime_files_count:
      skillRuntimeFileCount - skillInstalledFileCount,
    skill_installed_entries: skillInstalledEntries.length,
  },
  ui_graph_and_artifact_audit: {
    artifact_runtime_bytes: artifactRuntimeBytes,
    artifact_styles_bytes: artifactStylesBytes,
    sample_standalone_artifact_bytes: sampleArtifactBytes,
    worker_js_bytes: workerJsBytes,
    repl_elk_worker_bytes: replElkBytes,
    artifact_uses_external_google_fonts: artifactUsesExternalGoogleFonts,
    artifact_supports_fragment_share: artifactSupportsFragmentShare,
    ui_graph_has_group_regions: uiGraphHasGroupRegions,
    ui_graph_has_crossing_minimization: uiGraphHasCrossingMinimization,
    ui_graph_has_diff_scrubber: uiGraphHasDiffScrubber,
    ui_graph_has_external_bundling: uiGraphHasExternalBundling,
  },
  existing_lion_governance: {
    modular_policy_invariants_count: modularPolicyInvariants,
    spec_native_policy_exists: specNativePolicyExists,
  },
};

const outText = `Lion host audit for Wiremap research run at commit ${commit}, ${day}.\n\n${JSON.stringify(report, null, 2)}\n`;
emitOrSnapshot(root, "research/sources/lion-host-wm-2026-12-04.txt", outText);
