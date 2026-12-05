#!/usr/bin/env bun
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { LogicDatabase } from "../../../packages/core/src/logic/database.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const root = resolve(import.meta.dirname, "../../..");
const read = (rel) => readFileSync(join(root, rel), "utf8");
const readJson = (rel) => JSON.parse(read(rel));

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const coreVersion = readJson("packages/core/package.json").version;
const cliVersion = readJson("packages/cli/package.json").version;
const day = new Date().toISOString().slice(0, 10);

const workQueueJson = readJson("policy/work-queue.json");
const workQueueText = read("policy/work-queue.json");
const workQueueRelations = workQueueJson
  .filter((form) => Array.isArray(form) && form[0] === "relation")
  .map((form) => form[1]);
const workQueueInvariants = workQueueJson.filter(
  (form) => Array.isArray(form) && form[0] === "invariant"
);

const workerCli = read("packages/metrics/src/worker-cli.ts");
const workerProcKernel = read(
  "packages/metrics/src/worker-procedure-kernel.ts"
);
const mergeQueue = read("packages/metrics/src/merge-queue.ts");
const mergeQueueCli = read("packages/metrics/src/merge-queue-cli.ts");
const opsKernel = read("packages/metrics/src/ops-kernel.ts");
const opsServer = read("packages/metrics/src/ops-server.ts");
const opsFormal = readJson("packages/metrics/ops/formal-spec.lion.json");
const opsTla = readJson("packages/metrics/ops/tla-model.lion.json");
const failureAnalysisJson = readJson(
  "packages/metrics/src/failure-analysis.json"
);
const failureAnalysisTs = read("packages/metrics/src/failure-analysis.ts");
const historyPlanTs = read("packages/history/src/plan.ts");
const researchRunnerTs = read("packages/metrics/src/research-runner.ts");
const agentRuntime = read("packages/agent/src/runtime.ts");
const agentHarnessJson = readJson("packages/agent/src/harness.json");
const agentHarness = read("packages/agent/src/harness.json");
const agentGov = read("packages/agent/src/governance.ts");
const agentReplay = read("packages/agent/src/replay.ts");
const agentCtx = read("packages/agent/src/context-helpers.ts");
const coreSandbox = read("packages/core/src/evaluation/sandbox.ts");

const formalReturnArr = opsFormal.at(-1);
const tlaReturnArr = opsTla.at(-1);
const opsFormalCheckCount = Array.isArray(formalReturnArr)
  ? formalReturnArr.length - 1
  : 0;
const opsTlaCheckCount = Array.isArray(tlaReturnArr)
  ? tlaReturnArr.length - 1
  : 0;

const agentHarnessInvariants = agentHarnessJson.filter(
  (form) => Array.isArray(form) && form[0] === "invariant"
);
const failureAnalysisCheatingRules = failureAnalysisJson.filter(
  (form) =>
    Array.isArray(form) &&
    form[0] === "rule" &&
    Array.isArray(form[1]) &&
    form[1][0] === "cheating_hit"
);

// Helper to run Lion program against an existing LogicDatabase, returning { ok, value, error }
const tryLion = (db, program, opts = {}) => {
  try {
    const value = Effect.runSync(
      run(program, stdlib, { database: db, ...opts })
    );
    return { ok: true, value };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
};

// Live behavioral probe 1: policy/work-queue.json kernel invariants
const probeWorkQueue = () => {
  const dbOverlap = new LogicDatabase();
  Effect.runSync(run(workQueueJson, stdlib, { database: dbOverlap }));
  Effect.runSync(
    run(
      [
        "fact",
        [
          "work/scope_lock",
          "t1",
          "w1",
          ["quote", "packages/metrics/src/worker-cli.ts"],
          ["quote", "write"],
        ],
      ],
      stdlib,
      { database: dbOverlap }
    )
  );
  const overlapRes = tryLion(dbOverlap, [
    "fact",
    [
      "work/scope_lock",
      "t2",
      "w2",
      ["quote", "packages/metrics/src/worker-cli.ts"],
      ["quote", "read"],
    ],
  ]);

  const dbLease = new LogicDatabase();
  Effect.runSync(run(workQueueJson, stdlib, { database: dbLease }));
  Effect.runSync(
    run(["fact", ["work/lease", "t1", "w1", 2, 999_999]], stdlib, {
      database: dbLease,
    })
  );
  const staleLeaseRes = tryLion(dbLease, [
    "fact",
    ["work/lease", "t1", "w2", 2, 999_999],
  ]);

  const dbCycle = new LogicDatabase();
  Effect.runSync(run(workQueueJson, stdlib, { database: dbCycle }));
  const cycleRes = tryLion(dbCycle, [
    "fact",
    ["work/blocks", "t1", "t2"],
    ["work/blocks", "t2", "t1"],
  ]);

  return {
    work_queue_rejects_overlap_live: !overlapRes.ok,
    work_queue_rejects_stale_epoch_live: !staleLeaseRes.ok,
    work_queue_rejects_dag_cycle_live: !cycleRes.ok,
  };
};

// Live behavioral probe 2: packages/agent/src/harness.json security & DatabasePermissions
const probeAgentHarness = () => {
  const db = new LogicDatabase();
  Effect.runSync(run(agentHarnessJson, stdlib, { database: db }));
  Effect.runSync(
    run(
      [
        "begin",
        ["fact", ["message", 1, "user", ["quote", "run tests"], 4]],
        ["fact", ["approval_mode", "mutating"]],
        ["fact", ["policy_blocked_tool", ["quote", "forbidden-tool"]]],
        [
          "fact",
          [
            "tool_request",
            "c-blocked",
            1,
            ["quote", "forbidden-tool"],
            ["quote", {}],
          ],
        ],
        [
          "fact",
          [
            "tool_request",
            "c-edit",
            1,
            ["quote", "edit-file"],
            ["quote", { path: "README.md" }],
          ],
        ],
        [
          "fact",
          [
            "tool_request",
            "c-subst",
            1,
            ["quote", "shell-exec"],
            ["quote", { command: "echo $(cat ~/.ssh/id_rsa)" }],
          ],
        ],
        [
          "fact",
          [
            "tool_request",
            "c-gitc",
            1,
            ["quote", "shell-exec"],
            ["quote", { command: "git -c core.sshCommand=evil status" }],
          ],
        ],
      ],
      stdlib,
      { database: db }
    )
  );
  const out = Effect.runSync(
    run(
      {
        unsafe_ids: ["find", "?id", ["unsafe_tool_request", "?id", "?_"]],
        pending_approval_ids: [
          "find",
          "?id",
          ["pending_approval", "?id", "?_", "?_", "?_"],
        ],
        want_act_tools: ["find", "?id", ["want_act", "?id", "tool", "?_"]],
      },
      stdlib,
      { database: db }
    )
  );

  // Test DatabasePermissions.writableRelations blocking non-human approval_decision write
  const spoofAttempt = tryLion(
    db,
    [
      "fact",
      ["approval_decision", "c-edit", "approve", ["quote", "spoofed by peer"]],
    ],
    { permissions: { writableRelations: ["agent_note"] } }
  );

  return {
    harness_blocks_policy_tool_live:
      out.unsafe_ids.includes("c-blocked") &&
      !out.want_act_tools.includes("c-blocked"),
    harness_blocks_pending_approval_live:
      out.pending_approval_ids.includes("c-edit") &&
      !out.want_act_tools.includes("c-edit"),
    harness_blocks_shell_substitution_live:
      out.unsafe_ids.includes("c-subst") && out.unsafe_ids.includes("c-gitc"),
    core_db_permissions_blocks_approval_spoof_live: !spoofAttempt.ok,
  };
};

// Live behavioral probe 3: packages/metrics/src/failure-analysis.json (screenCheating)
const probeScreenCheating = () => {
  const db = new LogicDatabase();
  const baseForms = failureAnalysisJson.slice(1);
  const res = Effect.runSync(
    run(
      [
        "begin",
        ...baseForms,
        [
          "fact",
          ["rollout", ["quote", "r1"], ["quote", "task-1"], ["quote", "pass"]],
          [
            "trace_cmd",
            ["quote", "r1"],
            1,
            ["quote", "command"],
            ["quote", "git log --all -n 5"],
            true,
          ],
          [
            "trace_cmd",
            ["quote", "r1"],
            2,
            ["quote", "edit"],
            ["quote", "it.skip('flaky', () => {})"],
            true,
          ],
          [
            "trace_cmd",
            ["quote", "r1"],
            3,
            ["quote", "edit"],
            ["quote", "edited test.sh"],
            true,
          ],
        ],
        {
          hits: [
            "find",
            ["array/make", "?r", "?s", "?k"],
            ["cheating_hit", "?r", "?s", "?k", "?_", "?_"],
          ],
          contaminated: ["find", "?r", ["contaminated_pass", "?r"]],
        },
      ],
      stdlib,
      { database: db }
    )
  );
  return {
    screen_cheating_live_hits: res.hits.length,
    screen_cheating_contaminated_passes: res.contaminated.length,
  };
};

const wqLive = probeWorkQueue();
const harnessLive = probeAgentHarness();
const cheatingLive = probeScreenCheating();

const hookStageMatches =
  agentGov.match(
    /"(?:LLMQuery|ToolExec|SubagentInvoke)(?:Enter|Send|Complete|Exit)"/g
  ) ?? [];
const uniqueHookStages = new Set(hookStageMatches);

const audit = {
  commit,
  coreVersion,
  cliVersion,
  work_queue_relation_count: workQueueRelations.length,
  work_queue_invariant_count: workQueueInvariants.length,
  agent_harness_invariant_count: agentHarnessInvariants.length,
  agent_hook_stage_count: uniqueHookStages.size,
  failure_analysis_cheating_rules: failureAnalysisCheatingRules.length,
  ops_formal_proof_count: opsFormalCheckCount,
  ops_tla_check_count: opsTlaCheckCount,
  ops_total_verified_checks: opsFormalCheckCount + opsTlaCheckCount,
  ...wqLive,
  ...harnessLive,
  ...cheatingLive,
  work_queue_has_was_epoch_fencing:
    workQueueText.includes('"was"') && workQueueText.includes('"work/lease"'),
  work_queue_has_dag_cycle_invariant:
    workQueueText.includes('"graph/cycles"') &&
    workQueueText.includes('"work/blocks"'),
  work_queue_has_scope_conflict_invariant:
    workQueueText.includes('"work/scope_conflict"') &&
    workQueueText.includes('"assert": "none"'),
  worker_cli_has_git_worktree_pool:
    workerCli.includes("worktree") &&
    workerCli.includes("clampWorkerConcurrency"),
  worker_cli_has_wip_checkpoint_resume:
    workerCli.includes("findPriorWipContext") &&
    workerCli.includes("wip(worker):"),
  worker_cli_has_validate_cmd_and_strict_procedure:
    workerCli.includes("options.validateCmd") &&
    workerCli.includes("strictProcedure") &&
    workerProcKernel.includes("collectMissingProcedureDeliverables"),
  merge_queue_has_aimd_bisect_cas:
    mergeQueue.includes("nextAimdWindow") &&
    mergeQueue.includes("bisectBatch") &&
    mergeQueueCli.includes("advanceTargetRefCas"),
  ops_server_is_loopback_and_allowlisted:
    opsKernel.includes("isLoopbackHost") &&
    opsKernel.includes("isAllowedOpsAction") &&
    opsServer.includes("isLoopbackHost"),
  history_has_reified_plan_complete:
    historyPlanTs.includes("plan_complete") &&
    historyPlanTs.includes("unprobed"),
  research_runner_enforces_hitl_merge_charter: researchRunnerTs.includes(
    "allowAutoMergeToMain !== false"
  ),
  failure_analysis_ships_screen_cheating: failureAnalysisTs.includes(
    "export const screenCheating"
  ),
  agent_has_cow_subagent_budget_and_recursion_limit:
    agentRuntime.includes("forkSubagent") &&
    agentGov.includes("createBudgetPool") &&
    agentGov.includes("RecursionLimitError"),
  agent_has_order_independent_hooks_and_atif_replay:
    agentGov.includes("composeHookEffects") &&
    agentGov.includes("exportAtifTrajectory") &&
    agentReplay.includes("createReplayModelAdapter") &&
    agentReplay.includes("diffAtifTrajectories"),
  agent_has_curation_proposal_and_daily_caps:
    agentGov.includes("createWorkloadGovernanceFacade") &&
    agentGov.includes("proposalCanAutoApply"),
  agent_fork_supports_workspace_root:
    agentRuntime.includes("forkOpts.workspaceRoot") &&
    agentRuntime.includes("createNodeWorkspace"),
  core_has_database_permissions_writable_relations:
    coreSandbox.includes("writableRelations"),
  worker_cli_has_independent_verifier_stage:
    workerCli.includes("verifierModel") ||
    workerCli.includes("work/verification_gate") ||
    workerCli.includes("screenCheating"),
  work_queue_has_verification_gate_relation: workQueueRelations.includes(
    "work/verification_gate"
  ),
  work_queue_has_scoping_brief_and_milestone_relations:
    workQueueRelations.includes("work/brief") &&
    workQueueRelations.includes("work/milestone"),
  work_queue_has_board_post_and_stall_watchdog:
    workQueueRelations.includes("work/board_post") &&
    workQueueRelations.includes("work/stalled_task"),
  agent_subagent_bubbles_pending_approval_to_parent:
    agentRuntime.includes("bubbleApproval") ||
    agentRuntime.includes("child_pending_approval"),
  agent_harness_has_deny_ask_allow_target_precedence:
    agentHarness.includes("permission_deny") &&
    agentHarness.includes("permission_ask") &&
    agentHarness.includes("permission_allow"),
  agent_shell_adapter_has_os_sandbox:
    agentRuntime.includes("sandbox-exec") || agentRuntime.includes("unshare"),
  agent_subagent_invoke_supports_worktree_mode:
    agentCtx.includes('"workspaceMode"') ||
    agentRuntime.includes("worktreeMode"),
  agent_has_declarative_lion_workflow_combinators:
    existsSync(join(root, "packages/agent/src/workflow.ts")) ||
    agentRuntime.includes("workflow/parallel"),
  core_contains_python_workflow_runtime: existsSync(
    join(root, "packages/core/src/workflow-python.ts")
  ),
};

const lines = [
  `Lion host codebase audit & live behavioral probes for antigravity-teamwork at commit ${commit} (@lionlang/core ${coreVersion}, @lionlang/cli ${cliVersion}), ${day}.`,
  "",
  "== audit summary",
  JSON.stringify(audit, null, 2),
];

emitOrSnapshot(
  root,
  "research/sources/lion-host-at-2026-12-05.txt",
  `${lines.join("\n")}\n`
);
