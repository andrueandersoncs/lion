import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
  extractAnchorsFromJson,
  extractModeledEdgesFromJson,
  verifyAnchorsInRepo,
} from "../../../packages/cli/src/arch-ops.ts";
import { collectPackageBoundaryCounts } from "../../../packages/metrics/src/policy/outer-host-boundary.ts";
import { UI_KINDS } from "../../../packages/ui/src/types.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const walkFiles = (dir, pred, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name)
  )) {
    if (
      entry.name === "node_modules" ||
      entry.name === "dist" ||
      entry.name === ".output" ||
      entry.name === ".cache" ||
      entry.name === ".turbo"
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, pred, out);
    } else if (entry.isFile() && pred(full, entry.name)) {
      out.push(full);
    }
  }
  return out;
};

const lineCount = (p) => readFileSync(p, "utf8").split("\n").length;
const isTestPath = (rel) =>
  rel.endsWith(".test.ts") ||
  rel.endsWith(".test.tsx") ||
  rel.includes("/tests/") ||
  rel.includes("/e2e/");

// 1. Package-level spec extraction (files & LOC)
const boundaryCounts = collectPackageBoundaryCounts(root);
const allPkgTs = walkFiles(
  join(root, "packages"),
  (full, name) =>
    (name.endsWith(".ts") || name.endsWith(".tsx")) &&
    !name.endsWith(".d.ts") &&
    !isTestPath(relative(root, full).replaceAll("\\", "/")) &&
    ![
      "vitest.config.ts",
      "tsdown.config.ts",
      "vite.config.ts",
      "playwright.config.ts",
    ].includes(name)
);

let totalGenFiles = 0;
let totalUnextractedFiles = 0;
let totalGenLoc = 0;
let totalHandwrittenLoc = 0;
let stage0SeedLoc = 0;
let coreHostLoc = 0;
const monolithsGe500 = [];

for (const c of boundaryCounts) {
  totalGenFiles += c.generated;
  totalUnextractedFiles += c.total - c.generated;
}

for (const file of allPkgTs) {
  const rel = relative(root, file).replaceAll("\\", "/");
  const text = readFileSync(file, "utf8");
  const lines = text.split("\n").length;
  const isGen = text.startsWith("// Generated from specs/");
  if (isGen) {
    totalGenLoc += lines;
  } else {
    totalHandwrittenLoc += lines;
    if (
      rel === "packages/metrics/src/extract-ts-core.ts" ||
      rel === "packages/metrics/src/extract-ts-barrel.ts"
    ) {
      stage0SeedLoc += lines;
    } else if (rel.startsWith("packages/core/")) {
      coreHostLoc += lines;
    } else if (lines >= 500) {
      monolithsGe500.push({ rel, lines });
    }
  }
}
monolithsGe500.sort((a, b) => b.lines - a.lines);
const totalPkgFiles = totalGenFiles + totalUnextractedFiles;
const totalPkgLoc = totalGenLoc + totalHandwrittenLoc;
const monolithsGe500Loc = monolithsGe500.reduce((acc, m) => acc + m.lines, 0);

// 2. Pure Lion runtime apps & specs theorems & TLA+ models
const specFiles = walkFiles(join(root, "specs"), (_f, n) =>
  n.endsWith(".lion.json")
);
let specsWithTheorems = 0;
let specsZeroTheorems = 0;
let verifiedKernelSpecs = 0;
let verifiedKernelWithTheorems = 0;
let compiledModuleSpecs = 0;
let compiledModuleWithTheorems = 0;
let specsWithTlaTheorems = 0;
let totalSpecTheorems = 0;
for (const sf of specFiles) {
  const parsed = JSON.parse(readFileSync(sf, "utf8"));
  const tier = parsed.tier ?? "compiled-module";
  const ths = Array.isArray(parsed.theorems) ? parsed.theorems : [];
  totalSpecTheorems += ths.length;
  if (ths.length > 0) {
    specsWithTheorems += 1;
  } else {
    specsZeroTheorems += 1;
  }
  if (tier === "verified-kernel") {
    verifiedKernelSpecs += 1;
    if (ths.length > 0) {
      verifiedKernelWithTheorems += 1;
    }
  } else {
    compiledModuleSpecs += 1;
    if (ths.length > 0) {
      compiledModuleWithTheorems += 1;
    }
  }
  const thsJson = JSON.stringify(ths);
  if (
    thsJson.includes("proof/invariant") ||
    thsJson.includes("proof/bmc") ||
    thsJson.includes("proof/liveness") ||
    thsJson.includes("proof/refines")
  ) {
    specsWithTlaTheorems += 1;
  }
}

const standaloneFormalSpecs = walkFiles(
  join(root, "packages"),
  (_f, n) => n === "formal-spec.lion.json"
).map((f) => relative(root, f).replaceAll("\\", "/"));
const standaloneTlaModels = walkFiles(
  join(root, "packages"),
  (_f, n) => n === "tla-model.lion.json"
).map((f) => relative(root, f).replaceAll("\\", "/"));

const pkgPureLionRuntime = walkFiles(join(root, "packages"), (full, name) => {
  const rel = relative(root, full).replaceAll("\\", "/");
  if (
    !name.endsWith(".json") ||
    name === "package.json" ||
    name === "tsconfig.json" ||
    rel.includes("/tests/") ||
    rel.includes("/corpus/") ||
    rel.includes("/suites/") ||
    rel.startsWith("packages/examples/")
  ) {
    return false;
  }
  try {
    const parsed = JSON.parse(readFileSync(full, "utf8"));
    return Array.isArray(parsed) && parsed[0] === "begin";
  } catch {
    return false;
  }
}).map((f) => relative(root, f).replaceAll("\\", "/"));

const exampleJsonFiles = walkFiles(join(root, "packages/examples"), (_f, n) => {
  if (!n.endsWith(".json") || n === "package.json" || n === "tsconfig.json") {
    return false;
  }
  return true;
});
let examplesBoth = 0;
let examplesProofOnly = 0;
let examplesNeither = 0;
let examplesWithUi = 0;
for (const ef of exampleJsonFiles) {
  const raw = readFileSync(ef, "utf8");
  const hasProof =
    raw.includes("proof/prove") ||
    raw.includes("proof/smt") ||
    raw.includes("proof/bounds") ||
    raw.includes("proof/valid?");
  const hasTla =
    raw.includes("proof/invariant") ||
    raw.includes("proof/bmc") ||
    raw.includes("proof/liveness") ||
    raw.includes("proof/refines");
  if (raw.includes('"ui/')) {
    examplesWithUi += 1;
  }
  if (hasProof && hasTla) {
    examplesBoth += 1;
  } else if (hasProof || hasTla) {
    examplesProofOnly += 1;
  } else {
    examplesNeither += 1;
  }
}

// 3. UI & Site Dogfooding Audit
const uiKindsCount = UI_KINDS.length;

const uiCompileText = readFileSync(
  join(root, "packages/ui/src/compile.ts"),
  "utf8"
);
const staticRenderersMatch = uiCompileText.match(
  /const STATIC_HTML_RENDERERS[\s\S]*?=\s*\{([\s\S]*?)\n\};/
);
const staticHtmlRenderersCount = staticRenderersMatch
  ? (staticRenderersMatch[1].match(/^\s{2}[a-z0-9_]+:/gm) ?? []).length
  : 0;

const docsPages = walkFiles(join(root, "docs-model/pages"), (_f, n) =>
  n.endsWith(".json")
);
let docsHtmlBlocks = 0;
let docsUiBlocks = 0;
let docsExampleBlocks = 0;
for (const dp of docsPages) {
  const raw = readFileSync(dp, "utf8");
  docsHtmlBlocks += (
    raw.match(/"doc_block",\s*"[^"]+",\s*\d+,\s*"html"/g) ?? []
  ).length;
  docsUiBlocks += (raw.match(/"doc_block",\s*"[^"]+",\s*\d+,\s*"ui"/g) ?? [])
    .length;
  docsExampleBlocks += (
    raw.match(/"doc_block",\s*"[^"]+",\s*\d+,\s*"example"/g) ?? []
  ).length;
}

const explorerHtmlLoc = lineCount(
  join(root, "skills/lion-research/assets/explorer.html")
);
const explorerJsLoc = lineCount(
  join(root, "skills/lion-research/assets/explorer.js")
);
const explorerBuildLoc = lineCount(
  join(root, "skills/lion-research/scripts/build-explorer.mjs")
);
const replEditorLoc = lineCount(
  join(root, "packages/repl/src/editor/editor.ts")
);
const agentJsonText = readFileSync(
  join(root, "packages/agent/src/agent.json"),
  "utf8"
);
const agentUsesOpenTui = agentJsonText.includes("OpenTUI");
const agentPkgJson = JSON.parse(
  readFileSync(join(root, "packages/agent/package.json"), "utf8")
);
const agentHasExportsField = agentPkgJson.exports !== undefined;
const agentHasBinField = agentPkgJson.bin !== undefined;
const opsUiUsesRelativeUiImport = readFileSync(
  join(root, "packages/metrics/src/ops-ui.ts"),
  "utf8"
).includes("../../ui/src/");
const constellationLoc = lineCount(join(root, "docs/constellation.js"));
const docsHtmlFiles = walkFiles(join(root, "docs"), (_f, n) =>
  n.endsWith(".html")
);
const constellationRefs = docsHtmlFiles.filter((f) =>
  readFileSync(f, "utf8").includes("constellation.js")
).length;
const improvementHtmlExists = existsSync(join(root, "docs/improvement.html"));
const skillsJsFiles = walkFiles(
  join(root, "skills"),
  (_f, n) => n.endsWith(".js") || n.endsWith(".mjs")
);
const skillsJsLoc = skillsJsFiles.reduce((acc, f) => acc + lineCount(f), 0);

// 4. Agent, TypeSafe AI & Rex Dogfooding Audit
const countWorkspaceImports = (pkgName, skipDirPrefix) => {
  let count = 0;
  for (const file of allPkgTs) {
    const rel = relative(root, file).replaceAll("\\", "/");
    if (rel.startsWith(skipDirPrefix)) {
      continue;
    }
    const text = readFileSync(file, "utf8");
    if (
      text.includes(`from "${pkgName}"`) ||
      text.includes(`from "${pkgName}/`)
    ) {
      count += 1;
    }
  }
  return count;
};

const agentWorkspaceImports = countWorkspaceImports(
  "@lionlang/agent",
  "packages/agent/"
);
const typesafeAiWorkspaceImports = countWorkspaceImports(
  "@lionlang/typesafe-ai",
  "packages/typesafe-ai/"
);
const rexImportsInMetrics = allPkgTs.filter((f) => {
  const rel = relative(root, f).replaceAll("\\", "/");
  if (!rel.startsWith("packages/metrics/")) {
    return false;
  }
  const text = readFileSync(f, "utf8");
  return text.includes('"@lionlang/rex"') || text.includes('"@lionlang/rex/');
}).length;

const agentRunnerText = readFileSync(
  join(root, "packages/metrics/src/agent-runner.ts"),
  "utf8"
);
const agentRunnerSupportsLionAgent = agentRunnerText.includes('"lion-agent"');
const isEditToolMissesEditFile = !agentRunnerText.includes('"edit-file"');
const corpusRunHardcodesClaude = readFileSync(
  join(root, "packages/metrics/src/corpus-run.ts"),
  "utf8"
).includes('spawn("claude"');
const skillEvalHardcodesClaude = readFileSync(
  join(root, "packages/metrics/skill-eval.ts"),
  "utf8"
).includes('spawn("claude"');
const jazMetaHardcodesClaude = readFileSync(
  join(root, "packages/metrics/src/jaz-eval-cli.ts"),
  "utf8"
).includes("invokeClaudeOnce");
const agentIndexUnconditionalTui = readFileSync(
  join(root, "packages/agent/src/index.ts"),
  "utf8"
).includes("createCliRenderer");
const agentModelsText = readFileSync(
  join(root, "packages/agent/src/models.ts"),
  "utf8"
);
const agentHasWriteFileTool = agentModelsText.includes('"write-file"');

const understudyProdCallers = allPkgTs.filter((f) => {
  const rel = relative(root, f).replaceAll("\\", "/");
  if (rel.startsWith("packages/typesafe-ai/")) {
    return false;
  }
  const text = readFileSync(f, "utf8");
  return (
    text.includes("createUnderstudyProxy") ||
    text.includes("createShadowSystemOneProxy")
  );
}).length;

const antiSlopProdCallers = allPkgTs.filter((f) => {
  const rel = relative(root, f).replaceAll("\\", "/");
  if (rel.endsWith("research-triage-kernel.ts")) {
    return false;
  }
  return readFileSync(f, "utf8").includes("evaluateAntiSlopGate");
}).length;

const rexClientText = readFileSync(
  join(root, "packages/rex/src/client.ts"),
  "utf8"
);
const rexShellAdapterText = readFileSync(
  join(root, "packages/rex/src/shell-adapter.ts"),
  "utf8"
);
const rexRunCommandTakesTimeout = /runCommand\([^)]*timeout/.test(
  rexClientText
);
const rexClientDefaultTimeout15s =
  rexClientText.includes("15_000") || rexClientText.includes("15000");
const rexShellAdapterComputesEffectiveTimeout =
  rexShellAdapterText.includes("effectiveTimeout");

// 5. Search, DB, Server, Language & Tooling Dogfooding Audit
const vectorAnnProdCallers = allPkgTs.filter((f) => {
  const rel = relative(root, f).replaceAll("\\", "/");
  if (
    rel.startsWith("packages/cli/src/vector-ann") ||
    rel === "packages/metrics/src/mutations.ts"
  ) {
    return false;
  }
  const text = readFileSync(f, "utf8");
  return text.includes("vector-ann") || text.includes("VectorAnnIndex");
}).length;

const coreRepoModelFiles = [
  "policy/project-db.json",
  "policy/work-queue.json",
  "policy/repo-invariants.json",
  "docs-model/schema.json",
  "history/core.json",
  "research/steps/00-core.json",
  "research/steps/01-frame.src.json",
];
let fulltextRelationsInRepoModels = 0;
for (const rel of coreRepoModelFiles) {
  const raw = readFileSync(join(root, rel), "utf8");
  fulltextRelationsInRepoModels += (raw.match(/"fulltext"\s*:/g) ?? []).length;
}

const BENCH_OR_DOC_FIXTURES = new Set([
  "packages/metrics/src/efficacy.ts",
  "packages/metrics/src/grid-cases.ts",
  "packages/metrics/src/research-audit.ts",
  "packages/metrics/src/mutations.ts",
  "packages/site-runtime/build-docs.ts",
  "packages/site-runtime/src/render-readme.ts",
]);
const toolingTs = allPkgTs.filter((f) => {
  const rel = relative(root, f).replaceAll("\\", "/");
  if (BENCH_OR_DOC_FIXTURES.has(rel)) {
    return false;
  }
  return (
    rel.startsWith("packages/metrics/") ||
    rel.startsWith("packages/history/") ||
    rel.startsWith("packages/site-runtime/")
  );
});
const countToolingMatches = (needle) =>
  toolingTs.filter((f) => readFileSync(f, "utf8").includes(needle)).length;

const dbAsOfTooling = countToolingMatches("db/as-of");
const dbSinceTooling = countToolingMatches("db/since");
const dbPullTooling = countToolingMatches("db/pull");
const watchQueryTooling = countToolingMatches("watchQuery");
const quantityTooling = countToolingMatches("quantity/");
const proofSensitivityTooling = countToolingMatches("proof/sensitivity");

const projectDbPermissionsProdCallers = allPkgTs.filter((f) => {
  const rel = relative(root, f).replaceAll("\\", "/");
  if (rel === "packages/metrics/src/mcp-repo.ts") {
    return false;
  }
  return readFileSync(f, "utf8").includes("projectDbPermissionsForRole");
}).length;

const duplicateHttpServers = [
  "packages/metrics/src/ops-server.ts",
  "packages/rex/src/bridge.ts",
  "packages/cli/src/ui-commands.ts",
].filter((rel) =>
  readFileSync(join(root, rel), "utf8").includes("createServer(")
).length;

const utcMacroBytes =
  statSync(join(root, "skills/lion-research/assets/utc-minutes.json")).size +
  statSync(join(root, "skills/lion-research/assets/utc-text.json")).size;

const rootPkgJson = readFileSync(join(root, "package.json"), "utf8");
const preCommitText = readFileSync(join(root, ".husky/pre-commit"), "utf8");
const ciYmlPath = join(root, ".github/workflows/ci.yml");
const ciYmlText = existsSync(ciYmlPath) ? readFileSync(ciYmlPath, "utf8") : "";
const lionFmtEnforced =
  rootPkgJson.includes("lion fmt") ||
  preCommitText.includes("lion fmt") ||
  ciYmlText.includes("lion fmt");
const lionVerifyEnforced =
  rootPkgJson.includes("lion verify") ||
  preCommitText.includes("lion verify") ||
  ciYmlText.includes("lion verify");

const loopText = readFileSync(
  join(root, "packages/metrics/src/loop.ts"),
  "utf8"
);
const loopRegexCount = (
  loopText.match(/const [A-Z0-9_]+(?::\s*RegExp)?\s*=\s*\//g) ?? []
).length;

const modelJson = JSON.parse(
  readFileSync(join(root, ".lion/model.json"), "utf8")
);
const evidenceJson = JSON.parse(
  readFileSync(join(root, ".lion/evidence.json"), "utf8")
);
const archSummary = verifyAnchorsInRepo({
  evidence: extractAnchorsFromJson(evidenceJson),
  modeledEdges: extractModeledEdgesFromJson(modelJson),
  reflexion: true,
  repoRoot: root,
  strictSecrets: true,
});
const livingArchPolicyText = readFileSync(
  join(root, "packages/metrics/src/policy/living-arch-and-hook-hygiene.ts"),
  "utf8"
);
const livingArchChecksDatalogViolations =
  livingArchPolicyText.includes("layer_violation") ||
  livingArchPolicyText.includes("in_cycle");

const lines = [
  `Lion monorepo dogfooding empirical audit at commit ${commit}, ${day}.`,
  "",
  "== 1. Spec extraction vs handwritten LOC across all 11 packages",
  `non_test_ts_files_total: ${totalPkgFiles}`,
  `spec_generated_files: ${totalGenFiles}`,
  `unextracted_files: ${totalUnextractedFiles}`,
  `file_extraction_percent: ${((totalGenFiles * 100) / totalPkgFiles).toFixed(2)}%`,
  `non_test_ts_loc_total: ${totalPkgLoc}`,
  `spec_generated_loc: ${totalGenLoc}`,
  `handwritten_ts_loc: ${totalHandwrittenLoc}`,
  `loc_extraction_percent: ${((totalGenLoc * 100) / totalPkgLoc).toFixed(2)}%`,
  `stage0_seed_loc: ${stage0SeedLoc}`,
  `core_host_boundary_loc: ${coreHostLoc}`,
  `irreducible_core_and_stage0_loc: ${stage0SeedLoc + coreHostLoc}`,
  `outer_monoliths_ge_500_loc_count: ${monolithsGe500.length}`,
  `outer_monoliths_ge_500_loc_sum: ${monolithsGe500Loc}`,
  `outer_monoliths_top5: ${monolithsGe500
    .slice(0, 5)
    .map((m) => `${m.rel} (${m.lines}L)`)
    .join(", ")}`,
  `skills_handwritten_js_files: ${skillsJsFiles.length}`,
  `skills_handwritten_js_loc: ${skillsJsLoc}`,
  "",
  "== 2. Pure Lion runtime apps, spec theorems, and Goal #11 TLA+ models",
  `pure_lion_runtime_files_in_packages: ${pkgPureLionRuntime.length}`,
  `standalone_formal_spec_files: ${standaloneFormalSpecs.length} (${standaloneFormalSpecs.join(", ")})`,
  `standalone_tla_model_files: ${standaloneTlaModels.length} (${standaloneTlaModels.join(", ")})`,
  `specs_total: ${specFiles.length}`,
  `specs_with_theorems: ${specsWithTheorems}`,
  `specs_with_zero_theorems: ${specsZeroTheorems}`,
  `specs_verified_kernel_with_theorems: ${verifiedKernelWithTheorems} of ${verifiedKernelSpecs}`,
  `specs_compiled_module_with_theorems: ${compiledModuleWithTheorems} of ${compiledModuleSpecs}`,
  `specs_total_theorems: ${totalSpecTheorems}`,
  `specs_with_tla_or_bmc_theorems: ${specsWithTlaTheorems}`,
  `examples_json_total: ${exampleJsonFiles.length}`,
  `examples_with_both_proof_and_tla: ${examplesBoth}`,
  `examples_with_proof_only: ${examplesProofOnly}`,
  `examples_with_neither_proof_nor_tla: ${examplesNeither}`,
  `examples_with_lion_ui: ${examplesWithUi}`,
  "",
  "== 3. @lionlang/ui, site, explorer, REPL, and TUI dogfooding",
  `ui_kinds_total: ${uiKindsCount}`,
  `compile_to_html_static_renderers: ${staticHtmlRenderersCount}`,
  `docs_model_raw_html_blocks: ${docsHtmlBlocks}`,
  `docs_model_ui_blocks: ${docsUiBlocks}`,
  `docs_model_example_blocks: ${docsExampleBlocks}`,
  `skills_research_explorer_html_js_loc: ${explorerHtmlLoc + explorerJsLoc} (html ${explorerHtmlLoc} + js ${explorerJsLoc}; builder ${explorerBuildLoc})`,
  `repl_handwritten_editor_ts_loc: ${replEditorLoc}`,
  `agent_tui_uses_opentui_directly: ${agentUsesOpenTui}`,
  `ops_ui_uses_relative_ui_import_workaround: ${opsUiUsesRelativeUiImport}`,
  `docs_constellation_orphan_loc: ${constellationLoc} (html_refs: ${constellationRefs})`,
  `docs_improvement_html_exists: ${improvementHtmlExists}`,
  "",
  "== 4. @lionlang/agent, @lionlang/typesafe-ai, and @lionlang/rex dogfooding",
  `agent_workspace_package_imports: ${agentWorkspaceImports}`,
  `agent_pkg_has_exports: ${agentHasExportsField}`,
  `agent_pkg_has_bin: ${agentHasBinField}`,
  `agent_index_unconditional_opentui: ${agentIndexUnconditionalTui}`,
  `agent_has_write_file_tool: ${agentHasWriteFileTool}`,
  `agent_runner_supports_lion_agent: ${agentRunnerSupportsLionAgent}`,
  `agent_runner_is_edit_tool_misses_edit_file: ${isEditToolMissesEditFile}`,
  `corpus_run_hardcodes_claude_spawn: ${corpusRunHardcodesClaude}`,
  `skill_eval_hardcodes_claude_spawn: ${skillEvalHardcodesClaude}`,
  `jaz_eval_meta_proposer_hardcodes_claude: ${jazMetaHardcodesClaude}`,
  `research_anti_slop_gate_prod_callers: ${antiSlopProdCallers}`,
  `typesafe_ai_external_workspace_imports: ${typesafeAiWorkspaceImports}`,
  `typesafe_ai_understudy_prod_callers: ${understudyProdCallers}`,
  `rex_imports_in_metrics: ${rexImportsInMetrics}`,
  `rex_run_command_accepts_timeout_param: ${rexRunCommandTakesTimeout}`,
  `rex_client_default_timeout_15s: ${rexClientDefaultTimeout15s}`,
  `rex_shell_adapter_computes_effective_timeout: ${rexShellAdapterComputesEffectiveTimeout}`,
  "",
  "== 5. Search, DB, HTTP/SSE servers, language features, and CLI gates",
  `vector_ann_prod_callers: ${vectorAnnProdCallers}`,
  `fulltext_relations_in_repo_models: ${fulltextRelationsInRepoModels}`,
  `tooling_uses_db_as_of: ${dbAsOfTooling}`,
  `tooling_uses_db_since: ${dbSinceTooling}`,
  `tooling_uses_db_pull: ${dbPullTooling}`,
  `tooling_uses_watch_query: ${watchQueryTooling}`,
  `tooling_uses_quantity_units: ${quantityTooling}`,
  `tooling_uses_proof_sensitivity: ${proofSensitivityTooling}`,
  `project_db_permissions_prod_callers: ${projectDbPermissionsProdCallers}`,
  `duplicate_http_servers_outside_cli_server: ${duplicateHttpServers}`,
  `legacy_utc_macro_assets_bytes: ${utcMacroBytes}`,
  `lion_fmt_enforced_in_scripts_hooks_or_ci: ${lionFmtEnforced}`,
  `lion_verify_enforced_in_scripts_hooks_or_ci: ${lionVerifyEnforced}`,
  `loop_ts_stdout_scraping_regexes: ${loopRegexCount}`,
  `lion_arch_live_ok: ${archSummary.ok} (anchors: ${archSummary.checkedAnchors}, reflexion_edges: ${archSummary.reflexion.length}, problems: ${archSummary.problems.length})`,
  `living_arch_policy_evaluates_datalog_layer_violations: ${livingArchChecksDatalogViolations}`,
];

emitOrSnapshot(
  root,
  `research/sources/lion-host-df-${day}.txt`,
  `${lines.join("\n")}\n`
);
