import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { CLI_SUBCOMMAND_REGISTRY } from "../../../packages/cli/src/index.ts";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { LogicDatabase } from "../../../packages/core/src/logic/database.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const tracked = execFileSync("git", ["ls-files"], {
  cwd: root,
  encoding: "utf8",
})
  .trim()
  .split("\n")
  .filter(Boolean);

const liveTopDirs = [
  ...new Set(
    tracked.map((f) => (f.includes("/") ? f.split("/")[0] : "<root>"))
  ),
].sort();
const livePackages = readdirSync(join(root, "packages"), {
  withFileTypes: true,
})
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const liveCliCmds = CLI_SUBCOMMAND_REGISTRY.map((c) => c.name);
const liveCoreMods = readdirSync(join(root, "packages/core/src/modules"))
  .filter(
    (f) => f.endsWith(".ts") && f !== "index.ts" && !f.endsWith("-kernel.ts")
  )
  .map((f) => f.replace(".ts", ""))
  .sort();

// Ground the Lion proof against LIVE filesystem/registry facts (zero hardcoding):
const proofProgram = JSON.parse(
  readFileSync(
    join(root, "research/probes/df-comprehensiveness-proof.json"),
    "utf8"
  )
);
const db = new LogicDatabase();
const liveResult = Effect.runSync(run(proofProgram, stdlib, { database: db }));

// Inject live-discovered dirs, packages, CLI subcommands, core modules, and ALL tracked files,
// then re-prove zero unaccounted items against LIVE HEAD!
const liveFacts = [
  ...liveTopDirs.map((d) => ["repo_top_dir", ["quote", d]]),
  ...livePackages.map((p) => ["repo_package", ["quote", p]]),
  ...liveCliCmds.map((c) => ["cli_subcommand", ["quote", c]]),
  ...liveCoreMods.map((m) => ["core_module", ["quote", m]]),
  ...tracked.map((f) => [
    "repo_file",
    ["quote", f],
    ["quote", f.includes("/") ? f.split("/")[0] : "<root>"],
  ]),
];

const liveGroundCheck = Effect.runSync(
  run(
    [
      "begin",
      ["relation", "repo_file", ["path", "top_dir"], { key: ["path"] }],
      ["relation", "unaccounted_repo_file", ["path"]],
      [
        "rule",
        ["unaccounted_repo_file", "?f"],
        ["repo_file", "?f", "?d"],
        ["not", ["dir_audit", "?d", "?_", "?_"]],
      ],
      ["fact", ...liveFacts],
      [
        "define",
        "p_live_dirs",
        ["proof/prove", ["not", ["unchecked_top_dir", "?d"]]],
      ],
      [
        "define",
        "p_live_pkgs",
        ["proof/prove", ["not", ["unchecked_package", "?p"]]],
      ],
      [
        "define",
        "p_live_cli",
        ["proof/prove", ["not", ["unchecked_cli_subcommand", "?c"]]],
      ],
      [
        "define",
        "p_live_mods",
        ["proof/prove", ["not", ["unchecked_core_module", "?m"]]],
      ],
      [
        "define",
        "p_live_files",
        ["proof/prove", ["not", ["unaccounted_repo_file", "?f"]]],
      ],
      {
        live_dirs_valid: ["proof/valid?", "p_live_dirs"],
        live_pkgs_valid: ["proof/valid?", "p_live_pkgs"],
        live_cli_valid: ["proof/valid?", "p_live_cli"],
        live_mods_valid: ["proof/valid?", "p_live_mods"],
        live_files_valid: ["proof/valid?", "p_live_files"],
        live_files_total: [
          "array/length",
          ["find", "?f", ["repo_file", "?f", "?_"]],
        ],
        live_files_unaccounted: [
          "array/length",
          ["find", "?f", ["unaccounted_repo_file", "?f"]],
        ],
        live_all_5_grounded_proofs_valid_count: [
          "number/add",
          ["cond", [["proof/valid?", "p_live_dirs"], 1], ["else", 0]],
          [
            "number/add",
            ["cond", [["proof/valid?", "p_live_pkgs"], 1], ["else", 0]],
            [
              "number/add",
              ["cond", [["proof/valid?", "p_live_cli"], 1], ["else", 0]],
              [
                "number/add",
                ["cond", [["proof/valid?", "p_live_mods"], 1], ["else", 0]],
                ["cond", [["proof/valid?", "p_live_files"], 1], ["else", 0]],
              ],
            ],
          ],
        ],
      },
    ],
    stdlib,
    { database: db }
  )
);

// Measure the 5 newly discovered dogfooding gap areas directly at HEAD
const nonTestPkgTs = tracked.filter(
  (f) =>
    f.startsWith("packages/") &&
    (f.endsWith(".ts") || f.endsWith(".tsx")) &&
    !f.endsWith(".d.ts") &&
    !f.includes("/tests/") &&
    !f.endsWith(".test.ts") &&
    !f.includes("/e2e/")
);
const outerProdTs = nonTestPkgTs.filter(
  (f) =>
    !(
      f.startsWith("packages/core/") ||
      f.endsWith("efficacy.ts") ||
      f.endsWith("grid-cases.ts") ||
      f.endsWith("mutations.ts") ||
      f.endsWith("render-readme.ts") ||
      f.endsWith("research-audit.ts")
    )
);
const countOuterHits = (needle, skipPrefix = "") =>
  outerProdTs.filter(
    (f) =>
      !(skipPrefix && f.startsWith(skipPrefix)) &&
      readFileSync(join(root, f), "utf8").includes(needle)
  ).length;

const agentModelsText = readFileSync(
  join(root, "packages/agent/src/models.ts"),
  "utf8"
);
const gitattributesText = readFileSync(join(root, ".gitattributes"), "utf8");
const ciYmlText = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
const cliVersion = JSON.parse(
  readFileSync(join(root, "packages/cli/package.json"), "utf8")
).version;
const pluginVersion = JSON.parse(
  readFileSync(join(root, ".claude-plugin/plugin.json"), "utf8")
).version;
const qaFilesCount = tracked.filter((f) => f.startsWith("qa/")).length;

const lines = [
  `Lion dogfooding live-grounded comprehensiveness audit at commit ${commit}, ${day}.`,
  "",
  "== 1. Live-grounded universe verification (zero hardcoding, proof/valid? = true)",
  `live_top_dirs_count: ${liveTopDirs.length}`,
  `live_packages_count: ${livePackages.length}`,
  `live_cli_subcommands_count: ${liveCliCmds.length}`,
  `live_core_modules_count: ${liveCoreMods.length}`,
  `live_tracked_files_total: ${liveGroundCheck.live_files_total}`,
  `live_tracked_files_unaccounted: ${liveGroundCheck.live_files_unaccounted}`,
  `live_all_5_grounded_proofs_valid_count: ${liveGroundCheck.live_all_5_grounded_proofs_valid_count}`,
  `standalone_proof_universe_items_total: ${liveResult.universe_items_total}`,
  `standalone_proof_all_10_valid_count: ${liveResult.all_10_proofs_valid_count}`,
  `standalone_proof_comprehensive: ${liveResult.comprehensive}`,
  `capabilities_total: ${liveResult.total_caps}`,
  `capabilities_already_dogfooded: ${liveResult.caps_already_dogfooded}`,
  `capabilities_gap_covered_by_candidates: ${liveResult.caps_gap_covered_by_candidates}`,
  `capabilities_guardrail_excluded: ${liveResult.caps_guardrail_excluded}`,
  `capabilities_justified_external_or_host: ${liveResult.caps_justified_external_or_host}`,
  `total_stage1_dogfooding_candidates: ${liveResult.total_adopt_candidates}`,
  "",
  "== 2. Newly uncovered gaps from full universe enumeration (5 additional initiatives)",
  `agent_exposes_structural_lion_edit_tools: ${agentModelsText.includes('"lion-edit"')}`,
  `gitattributes_uses_lion_merge_file: ${gitattributesText.includes("lion merge-file")}`,
  `proof_envelope_outer_callers: ${countOuterHits("createProofEnvelope", "packages/cli/src/")}`,
  `lion_program_json_schema_outer_callers: ${countOuterHits("lionProgramJsonSchema", "packages/cli/src/")}`,
  `ui_browser_oracle_outer_callers: ${countOuterHits("verifyBrowserSnapshots", "packages/ui/src/")}`,
  `ui_grid_smt_outer_callers: ${countOuterHits("verifyGridCellFitSmt", "packages/ui/src/")}`,
  `profile_evaluation_outer_callers: ${countOuterHits("profileEvaluation", "packages/cli/src/")}`,
  `query_stats_true_outer_callers: ${countOuterHits("stats: true", "packages/cli/src/")}`,
  `suggest_fixes_outer_callers: ${countOuterHits("suggestFixes", "packages/cli/src/")}`,
  `qa_scenario_files_count: ${qaFilesCount}`,
  `ci_runs_quality_proof: ${ciYmlText.includes("quality")}`,
  `ci_tests_python_client: ${ciYmlText.includes("pytest")}`,
  `claude_plugin_version_matches_cli: ${pluginVersion === cliVersion} (plugin ${pluginVersion} vs cli ${cliVersion})`,
];

emitOrSnapshot(
  root,
  `research/sources/lion-host-df-comp-${day}.txt`,
  `${lines.join("\n")}\n`
);
