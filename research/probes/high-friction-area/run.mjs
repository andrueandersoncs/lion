#!/usr/bin/env bun
/**
 * Live host audit for demand-pull research run `high-friction-area` (`lion://demand-pull/pull-friction-area-ai`):
 * Audits Lion's friction registry (`policy/friction/`), spec compiler (`specs/` + `spec-grammar-rules.ts`),
 * `@lionlang/agent` host boundary (`runtime.ts`, `diagnostics.ts`, `models.ts`, `dogfood-runner.ts`),
 * external CLI contracts (`specs/rex/cli-contract-kernel.lion.json`, `agent-runner.ts`), and
 * demand-pull signal routing (`research-pull-kernel.ts`) live at HEAD.
 *
 * Run from repo root:
 *   bun research/probes/high-friction-area/run.mjs [--snapshot lion-host-hfa-20261206.txt]
 */
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { buildDiagnosticBundle } from "../../../packages/agent/src/diagnostics.ts";
import { buildAgyCliArgs } from "../../../packages/agent/src/models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
} from "../../../packages/agent/src/runtime.ts";
import { classifyHealthSignalDomain } from "../../../packages/metrics/src/research-pull-kernel.ts";
import { validateSpecAst } from "../../../packages/metrics/src/spec-grammar-rules.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const INTEROP_FIXED_ARITY = {
  "??": [2, 2],
  as: [2, 2],
  "in-op": [2, 2],
  instanceof: [2, 2],
  regex: [1, 2],
  typeof: [1, 1],
};

const REDACT_NONCE_CALL_RE = /\bredactSessionNonce\s*\(/g;
const STRICT_MCP_RE = /--strict-mcp-config/;
const AGENT_RUNNER_MATCHES_SUFFIX_RE =
  /if\s*\(!\(hasSuffix\)\s*\|\|\s*matchesSuffix\)/;
const DOGFOOD_SUCCESS_BEFORE_FAIL_RE =
  /\\"subtype\\":\\"success\\"[\s\S]*?atif\.failedActs\.length\s*>\s*0/;
const DOGFOOD_SWALLOW_SEED_RE = /catch\s*\(seedErr\)\s*\{\s*undefined;\s*\}/;
const PACKAGES_TO_SCAN = ["agent", "cli", "core", "metrics", "rex", "ui"];

const repoRoot = process.cwd();
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const corePkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/core/package.json"), "utf8")
);
const cliPkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/cli/package.json"), "utf8")
);
const day = new Date().toISOString().slice(0, 10);

const walkFiles = (dir, ext, out = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, ext, out);
    } else if (entry.name.endsWith(ext)) {
      out.push(full);
    }
  }
  return out;
};

// 1. Audit policy/friction/*.json across all areas and all 11 "ai" lessons
const frictionDir = join(repoRoot, "policy/friction");
const frictionFiles = readdirSync(frictionDir)
  .filter((f) => f.endsWith(".json"))
  .sort();
let totalFrictionLessons = 0;
let openFrictionLessons = 0;
let nonAiLessons = 0;
let nonAiInvariantTargets = 0;
const aiLessons = [];
const areaCounts = new Map();

for (const ff of frictionFiles) {
  const doc = JSON.parse(readFileSync(join(frictionDir, ff), "utf8"));
  for (const form of doc) {
    if (!Array.isArray(form) || form[0] !== "fact") {
      continue;
    }
    for (const atom of form.slice(1)) {
      if (!Array.isArray(atom) || atom[0] !== "friction_lesson") {
        continue;
      }
      const id = String(atom[1]);
      const actor = String(atom[2] ?? "");
      const area = String(atom[3] ?? "general");
      const status = String(atom[4] ?? "open");
      const target = String(atom[5] ?? "");
      const probe = String(atom[6] ?? "");
      totalFrictionLessons += 1;
      areaCounts.set(area, (areaCounts.get(area) ?? 0) + 1);
      if (status !== "promoted") {
        openFrictionLessons += 1;
      }
      if (area === "ai") {
        aiLessons.push({ actor, file: ff, id, probe, status, target });
      } else {
        nonAiLessons += 1;
        if (target.startsWith("policy/invariants/")) {
          nonAiInvariantTargets += 1;
        }
      }
    }
  }
}

const aiHumanLessons = aiLessons.filter((l) => l.actor === "human").length;
const aiAgentLessons = aiLessons.filter((l) => l.actor === "agent").length;
const aiInvariantTargets = aiLessons.filter((l) =>
  l.target.startsWith("policy/invariants/")
).length;
const aiHistoryNoteTargets = aiLessons.filter((l) =>
  l.target.startsWith("history/notes/")
).length;
const highFrictionAreasCount = Array.from(areaCounts.values()).filter(
  (c) => c >= 4
).length;

// 2. Scan all specs/**/*.lion.json for fixed-arity interop anomalies + test validateSpecAst live
const allSpecs = walkFiles(join(repoRoot, "specs"), ".lion.json").sort();
const interopAnomalies = [];
const visitSpecExpr = (node, relFile) => {
  if (!Array.isArray(node)) {
    if (node !== null && typeof node === "object") {
      for (const val of Object.values(node)) {
        visitSpecExpr(val, relFile);
      }
    }
    return;
  }
  if (node.length === 0 || node[0] === "quote") {
    return;
  }
  const head = node[0];
  if (typeof head === "string" && Object.hasOwn(INTEROP_FIXED_ARITY, head)) {
    const [min, max] = INTEROP_FIXED_ARITY[head];
    const argc = node.length - 1;
    if (argc < min || argc > max) {
      interopAnomalies.push({ argc, file: relFile, head });
    }
  }
  for (let i = 1; i < node.length; i += 1) {
    visitSpecExpr(node[i], relFile);
  }
};

for (const absSpec of allSpecs) {
  const relSpec = absSpec.slice(repoRoot.length + 1);
  const parsed = JSON.parse(readFileSync(absSpec, "utf8"));
  for (const fn of parsed.functions ?? []) {
    visitSpecExpr(fn.body, relSpec);
  }
  for (const c of parsed.constants ?? []) {
    visitSpecExpr(c.value, relSpec);
  }
}

const syntheticThreeArgNullishSpec = {
  description: "Synthetic probe spec testing 3-arg ?? and 2-arg typeof",
  functions: [
    {
      body: [
        "begin",
        ["define", "v", ["??", "a", "b", "c"]],
        ["define", "t", ["typeof", "v", "extra"]],
        ["return", "t"],
      ],
      export: true,
      name: "probeArity",
      params: [
        ["a", "string | undefined"],
        ["b", "string | undefined"],
        ["c", "string"],
      ],
      returns: "string",
    },
  ],
  module: "probe-arity",
  target: "packages/metrics/src/probe-arity.ts",
};
const syntheticErrors = validateSpecAst(
  syntheticThreeArgNullishSpec,
  new Map()
);

// 3. Live AgentHost tool-call ID collision probe across turns with a non-CLI ModelAdapter
let adapterTurn = 0;
const reusedCallAdapter = {
  generate: () =>
    Effect.succeed(
      (() => {
        adapterTurn += 1;
        if (adapterTurn === 1) {
          return {
            content: "",
            toolCalls: [
              { args: { path: "a.txt" }, id: "call_1", tool: "read-file" },
            ],
          };
        }
        if (adapterTurn === 2) {
          return {
            content: "",
            toolCalls: [
              { args: { path: "b.txt" }, id: "call_1", tool: "read-file" },
            ],
          };
        }
        return { content: "done" };
      })()
    ),
};
const ws = createMemoryWorkspace({ "a.txt": "alpha", "b.txt": "beta" });
const host = await Effect.runPromise(
  createAgentHost({
    maxToolSteps: 6,
    model: reusedCallAdapter,
    workspace: ws,
  })
);
let collisionThrew = false;
let turn2BFileRead = false;
let turn2DisambiguatedId = "";
try {
  await host.submitUserMessage("Read a.txt then b.txt");
  const atif = host.exportAtif();
  const rawAtif = JSON.stringify(atif);
  turn2BFileRead = rawAtif.includes("beta");
  const turn2Step = atif.steps.find(
    (s) =>
      Array.isArray(s.toolCalls) &&
      s.toolCalls.some((tc) => tc.args?.path === "b.txt")
  );
  turn2DisambiguatedId = turn2Step?.toolCalls?.[0]?.id ?? "";
} catch {
  collisionThrew = true;
}

// 4. Live diagnostic redaction probe: 8-digit numeric nonce in extraSecrets + prod callers of redactSessionNonce
const shortNumericNonce = "12345678";
const longNumericNonce = "123456789012";
const bundle = buildDiagnosticBundle({
  env: {},
  extraSecrets: [shortNumericNonce, longNumericNonce],
  metadata: { nonceA: shortNumericNonce, nonceB: longNumericNonce },
  transcript: [
    { content: `nonceA=${shortNumericNonce} nonceB=${longNumericNonce}` },
  ],
});
const bundleText = `${bundle.files["summary.json"]}\n${bundle.files["transcript.json"]}`;
const shortNumericExtraSecretLeaked = bundleText.includes(shortNumericNonce);
const longNumericExtraSecretRedacted = !bundleText.includes(longNumericNonce);

let redactSessionNonceProdCallers = 0;
for (const pkg of PACKAGES_TO_SCAN) {
  const srcDir = join(repoRoot, "packages", pkg, "src");
  for (const absFile of walkFiles(srcDir, ".ts")) {
    if (absFile.includes("/tests/") || absFile.endsWith(".test.ts")) {
      continue;
    }
    const text = readFileSync(absFile, "utf8");
    const matches = text.match(REDACT_NONCE_CALL_RE);
    if (matches !== null) {
      redactSessionNonceProdCallers += matches.length;
    }
  }
}

// 5. External AI CLI contract fragmentation & dogfood-runner telemetry audit
const cliContractKernels = allSpecs
  .map((f) => f.slice(repoRoot.length + 1))
  .filter((f) => f.endsWith("cli-contract-kernel.lion.json"));
const modelsAgyArgsSameEffort = buildAgyCliArgs(
  "gemini-4-neon-medium",
  "medium",
  "hello"
);
const modelsPassesEffortOnMatchingSuffix =
  modelsAgyArgsSameEffort.includes("--effort");
const agentRunnerSrc = readFileSync(
  join(repoRoot, "packages/metrics/src/agent-runner.ts"),
  "utf8"
);
const agentRunnerPassesEffortOnMatchingSuffix =
  AGENT_RUNNER_MATCHES_SUFFIX_RE.test(agentRunnerSrc);
const agentRunnerClaudeUsesStrictMcp = STRICT_MCP_RE.test(agentRunnerSrc);
const dogfoodRunnerSrc = readFileSync(
  join(repoRoot, "packages/agent/src/dogfood-runner.ts"),
  "utf8"
);
const dogfoodEmitsSuccessBeforeFailedActCheck =
  DOGFOOD_SUCCESS_BEFORE_FAIL_RE.test(dogfoodRunnerSrc);
const dogfoodSwallowsSeedMemoryErrors =
  DOGFOOD_SWALLOW_SEED_RE.test(dogfoodRunnerSrc);

// 6. Demand-pull domain routing check for "ai"
const routedDomainForAiArea = classifyHealthSignalDomain(
  "ai",
  "High-friction area: ai (11 lessons) Investigate recurring ai failure classes"
);

// 7. Policy invariants inventory
const policyInvariantsCount = readdirSync(
  join(repoRoot, "policy/invariants")
).filter((f) => f.endsWith(".json")).length;

const lines = [
  `Lion high-friction-area host audit, run with @lionlang/cli ${cliPkg.version} built at commit ${commit} (core ${corePkg.version}), ${day}.`,
  "",
  "=== 1. Friction Registry Audit (policy/friction/*.json) ===",
  `friction_files_count: ${frictionFiles.length}`,
  `total_friction_lessons: ${totalFrictionLessons}`,
  `open_friction_lessons: ${openFrictionLessons}`,
  `high_friction_areas_ge4: ${highFrictionAreasCount}`,
  `ai_friction_lessons: ${aiLessons.length}`,
  `ai_human_lessons: ${aiHumanLessons}`,
  `ai_agent_lessons: ${aiAgentLessons}`,
  `ai_invariant_targets: ${aiInvariantTargets}`,
  `ai_history_note_targets: ${aiHistoryNoteTargets}`,
  `non_ai_friction_lessons: ${nonAiLessons}`,
  `non_ai_invariant_targets: ${nonAiInvariantTargets}`,
  `ai_lesson_ids: ${aiLessons.map((l) => l.id).join(", ")}`,
  "",
  "=== 2. Spec Compiler Fixed-Arity Interop Audit (specs/**/*.lion.json) ===",
  `total_lion_specs_scanned: ${allSpecs.length}`,
  `live_3arg_nullish_spec_anomalies: ${interopAnomalies.length}`,
  `live_3arg_nullish_files: ${Array.from(new Set(interopAnomalies.map((a) => a.file))).join(", ")}`,
  `validateSpecAst_errors_on_3arg_nullish_and_2arg_typeof: ${syntheticErrors.length}`,
  `silent_nullish_drop_accepted_by_validator: ${syntheticErrors.length === 0}`,
  "",
  "=== 3. Live AgentHost Tool-Call ID Reuse Probe (packages/agent/src/runtime.ts) ===",
  `non_cli_adapter_turns_invoked: ${adapterTurn}`,
  `reused_tool_call_id_turn2_b_file_read: ${turn2BFileRead}`,
  `reused_tool_call_id_turn2_disambiguated_id: ${turn2DisambiguatedId}`,
  `reused_tool_call_id_threw: ${collisionThrew}`,
  "",
  "=== 4. Live Diagnostic Secret/Nonce Redaction Probe (packages/agent/src/diagnostics.ts) ===",
  `short_8digit_numeric_extra_secret_leaked: ${shortNumericExtraSecretLeaked}`,
  `long_12digit_numeric_extra_secret_redacted: ${longNumericExtraSecretRedacted}`,
  `redact_session_nonce_prod_callers: ${redactSessionNonceProdCallers}`,
  "",
  "=== 5. External AI CLI Contract & Dogfood Runner Audit ===",
  `total_policy_invariants: ${policyInvariantsCount}`,
  `cli_contract_kernel_specs_count: ${cliContractKernels.length}`,
  `cli_contract_kernel_specs: ${cliContractKernels.join(", ")}`,
  `models_ts_passes_effort_on_matching_suffix: ${modelsPassesEffortOnMatchingSuffix}`,
  `agent_runner_passes_effort_on_matching_suffix: ${agentRunnerPassesEffortOnMatchingSuffix}`,
  `agy_effort_contract_diverges_between_models_and_agent_runner: ${modelsPassesEffortOnMatchingSuffix !== agentRunnerPassesEffortOnMatchingSuffix}`,
  `agent_runner_claude_uses_strict_mcp_config: ${agentRunnerClaudeUsesStrictMcp}`,
  `dogfood_emits_success_before_failed_act_check: ${dogfoodEmitsSuccessBeforeFailedActCheck}`,
  `dogfood_swallows_seed_memory_errors: ${dogfoodSwallowsSeedMemoryErrors}`,
  "",
  "=== 6. Demand-Pull Signal Routing Audit (research-pull-kernel.ts) ===",
  `classified_domain_for_ai_area: ${routedDomainForAiArea}`,
  `ai_area_misrouted_away_from_ai_agents_neurosymbolic: ${routedDomainForAiArea !== "ai_agents_neurosymbolic"}`,
];

emitOrSnapshot(
  repoRoot,
  "research/sources/lion-host-hfa-20261206.txt",
  `${lines.join("\n")}\n`
);
