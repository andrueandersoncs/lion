// Generated from specs/metrics/policy-zero-click-autonomy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Modular Lion AST policy collector forbidding manual operational-chore ui/button controls in Mission Control and enforcing zero-click Conductor wiring.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { PolicyExtensionSpec, PolicyViolationHintInput } from "./types.ts";
import { loadOpsAppProgram } from "../ops-app-loader.ts";

export const FORBIDDEN_CHORE_BUTTON_ACTIONS: readonly string[] = ["archive-run", "auto-resolve-branch", "capture-qa-video", "compact-db", "discard-research-branch", "dismiss-merge-item", "enqueue-research-merge", "hill-climb-goal", "optimize-iteration-bottleneck", "promote-candidate", "prune-branch", "prune-closed-merge-items", "queue-branch", "queue-scout-lead", "requeue-merge-item", "reset-auto-drain-breaker", "retry-run", "run-inbox-research", "run-jaz-eval", "run-merge-queue", "run-research-cycle", "run-research-digest", "run-scout-harvest", "run-self-eval", "start-worker"];

export const ALLOWED_UI_BUTTON_ACTIONS: readonly string[] = ["add-inbox-lead", "add-user-principle", "adopt-user-principle", "approve-brief", "approve-child", "approve-proposal", "approve-qa", "autofill-inbox-url", "board-ack", "board-eval", "board-eval-preset", "board-post", "board-resolve", "clear-toast", "demote-guardrail", "deny-child", "dismiss-user-principle", "enqueue-task", "expedite-task", "fail-qa", "goal-feedback", "post-board", "record-intent-signal", "reject-proposal", "release-task", "remove-inbox-lead", "select-live-worker", "select-process", "select-qa-item", "select-research-run", "select-run", "set-page", "set-page-size", "set-tab", "stop-process", "take-conductor", "toggle-user-principle", "unexpedite-task", "upsert-goal"];

export const FORBIDDEN_DEAD_CONFIG_CONTROL_IDS: readonly string[] = ["ops-w-conc", "ops-w-runner", "ops-w-timeout", "ops-w-strict", "ops-w-verify", "ops-w-drain", "ops-res-runner"];

const REQUIRED_ZERO_CLICK_MARKERS: readonly { readonly file: string; readonly label: string; readonly needle: string }[] = [{ "file": "packages/metrics/src/post-landing-closure.ts", "label": "post-done-vel-retrigger", "needle": "shouldAutoRequeueVelocityBottleneck" }, { "file": "packages/metrics/src/ops-zero-click-autonomy.ts", "label": "zero-click-conductor", "needle": "reconcileOpsZeroClickAutonomyTick" }, { "file": "packages/metrics/src/ops-server-helpers.ts", "label": "conductor-wired", "needle": "reconcileOpsZeroClickAutonomyTick" }, { "file": "packages/metrics/src/ops-server.ts", "label": "breaker-auto-reset", "needle": "resolveEffectiveAutoDrainFailures" }, { "file": "packages/metrics/src/ops-server.ts", "label": "inbox-auto-dispatch", "needle": "shouldAutoDispatchInboxResearch" }, { "file": "packages/metrics/src/ops-server.ts", "label": "max-parallelism-drain", "needle": "shouldAutoDrainWorkersAtMaxParallelism" }, { "file": "packages/metrics/ops/proofs/zero-click-autonomy.formal.lion.json", "label": "formal-proof", "needle": "zero_click:exhaustive_button_classification" }, { "file": "packages/metrics/ops/proofs/zero-click-autonomy.tla.lion.json", "label": "tla-proof", "needle": "tla:zero_click_autonomy_refines" }, { "file": "packages/metrics/ops/proofs/max-parallelism-lion-runner.formal.lion.json", "label": "max-parallelism-formal", "needle": "max_parallelism:define_then_enumerate_pool_controls" }, { "file": "packages/metrics/ops/proofs/max-parallelism-lion-runner.tla.lion.json", "label": "max-parallelism-tla", "needle": "tla:max_parallelism_pool_refines" }, { "file": "AGENTS.md", "label": "agents-zero-click", "needle": "Zero-Click" }];

const scanAppUiButtonActions = (node: unknown, out: string[]): void => {
  if (Array.isArray(node)) {
    {
      if ((node[0] === "ui/button") && (node.length > 1) && ((typeof node[1]) === "object") && (node[1] !== null)) {
        {
          const props = node[1] as Record<string, unknown>;
          const act = props["action"] as Record<string, unknown> | undefined;
          const rawType = act !== undefined ? act["type"] : undefined;
          if (Array.isArray(rawType) && (rawType[0] === "quote") && ((typeof rawType[1]) === "string")) {
            out.push((rawType[1] as string));
          } else {
            out.push("unknown");
          }
        }
      }
      for (const child of node) {
        scanAppUiButtonActions(child, out);
      }
      return;
    }
  }
  if (((typeof node) === "object") && (node !== null)) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      scanAppUiButtonActions(val, out);
    }
  }
};

const scanAppDeadConfigControls = (node: unknown, out: string[]): void => {
  if (Array.isArray(node)) {
    {
      if (((node[0] === "ui/select") || (node[0] === "ui/toggle")) && (node.length > 1) && ((typeof node[1]) === "object") && (node[1] !== null)) {
        {
          const props = node[1] as Record<string, unknown>;
          const rawId = props["id"];
          if (Array.isArray(rawId) && (rawId[0] === "quote") && ((typeof rawId[1]) === "string")) {
            {
              const cid = rawId[1] as string;
              if (FORBIDDEN_DEAD_CONFIG_CONTROL_IDS.includes(cid)) {
                out.push(cid);
              }
            }
          }
          if ((node[0] === "ui/select") && (JSON.stringify((props["options"] ?? null))).includes("\"agy\"")) {
            out.push("legacy-agy-runner-option");
          }
        }
      }
      for (const child of node) {
        scanAppDeadConfigControls(child, out);
      }
      return;
    }
  }
  if (((typeof node) === "object") && (node !== null)) {
    for (const val of Object.values((node as Record<string, unknown>))) {
      scanAppDeadConfigControls(val, out);
    }
  }
};

/** Audits packages/metrics/ops/app.lion.json AST for zero operational-chore ui/button controls and verifies all zero-click autonomy Conductor wiring markers. */
export const collectZeroClickAutonomyAtoms = (repoRoot: string): readonly unknown[] => {
  const atoms = [] as unknown[];
  const root = resolve(repoRoot);
  const appFile = join(root, "packages/metrics/ops/app.lion.json");
  if (existsSync(appFile)) {
    try {
      {
        const parsed = loadOpsAppProgram(root);
        const actions = [] as string[];
        scanAppUiButtonActions(parsed, actions);
        const seenBad = new Set<string>();
        for (const actType of actions) {
          {
            const isChore = FORBIDDEN_CHORE_BUTTON_ACTIONS.includes(actType);
            const isAllowed = ALLOWED_UI_BUTTON_ACTIONS.includes(actType);
            const cls = isChore ? "autonomous_chore" : (isAllowed ? "allowed" : "unknown");
            if ((isChore || !(isAllowed)) && !(seenBad.has(actType))) {
              {
                seenBad.add(actType);
                atoms.push(["zero_click_autonomy_problem", ["quote", "packages/metrics/ops/app.lion.json"], ["quote", "forbidden-chore-button"], ["quote", `manual ui/button action "${actType}" (${cls}) must run autonomously without clicking`]]);
              }
            }
          }
        }
        const deadControls = [] as string[];
        scanAppDeadConfigControls(parsed, deadControls);
        const seenDead = new Set<string>();
        for (const dc of deadControls) {
          if (!(seenDead.has(dc))) {
            {
              seenDead.add(dc);
              atoms.push(["zero_click_autonomy_problem", ["quote", "packages/metrics/ops/app.lion.json"], ["quote", "forbidden-dead-config-control"], ["quote", `dead operational config control "${dc}" violates always-max-parallelism + Lion Agent runner + zero-timeout policy`]]);
            }
          }
        }
      }
    } catch (_parseErr) {
      atoms.push(["zero_click_autonomy_problem", ["quote", "packages/metrics/ops/app.lion.json"], ["quote", "parse-error"], ["quote", "failed to parse app.lion.json"]]);
    }
  }
  for (const chk of REQUIRED_ZERO_CLICK_MARKERS) {
    {
      const full = join(root, chk.file);
      if (!(existsSync(full))) {
        atoms.push(["zero_click_autonomy_problem", ["quote", chk.file], ["quote", chk.label], ["quote", "required file is missing"]]);
        continue;
      }
      const src = readFileSync(full, "utf8");
      if (!(src.includes(chk.needle))) {
        atoms.push(["zero_click_autonomy_problem", ["quote", chk.file], ["quote", chk.label], ["quote", `missing required marker "${chk.needle}"`]]);
      }
    }
  }
  return atoms;
};

export const ZERO_CLICK_AUTONOMY_EXTENSION: PolicyExtensionSpec = { "collectAtoms": ((repoRoot) => collectZeroClickAutonomyAtoms(repoRoot)), "formatHint": ((violation: PolicyViolationHintInput) => violation.kind === "zero-click-autonomy" ? `Eliminate manual operational-chore buttons and keep zero-click autonomy wired in ${violation.subject} (${violation.detail}).` : undefined), "name": "zero-click-autonomy" };
