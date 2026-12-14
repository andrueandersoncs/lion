/** The controller binds a policy question to one signoff round. Saving
 * the policy never calls approveGate or schedules a worker. */
import {
  observeTaskRevision,
  recordLiveTaskIntent,
  runGitSync,
} from "./factory-exec.ts";
import type { FactoryOrchestrator, LiveFactoryTask } from "./factory-types.ts";
import { resolveBrief, saveBrief, workerBrief } from "./intent-brief.ts";
import { digest, requireCondition } from "./plan-world.ts";
import type { FactoryRuntime } from "./runtime.ts";

const policyBinding = (task: LiveFactoryTask, name: string, revision: number) =>
  digest([
    task.id,
    revision,
    task.headSha,
    task.stage,
    name,
    task.stageRuns.at(-1)?.startedAt,
  ]);
export const pendingPolicy = async (
  task: LiveFactoryTask,
  name: string,
  path: string | undefined
) => {
  const run = task.stageRuns.at(-1);
  const prior = task.gate;
  const previous = prior?.intent;
  const revised = prior?.decision === "revise" && previous !== undefined;
  const feedback = revised ? prior.feedback : undefined;
  const replacement = feedback ? workerBrief(feedback).intentBrief : undefined;
  const brief = revised
    ? (replacement ?? (previous === "invalid" ? "invalid" : previous.brief))
    : run?.intentBrief;
  const round = {
    openedRevision: task.revision,
    ...(feedback ? { feedback } : {}),
  };
  if (brief === undefined) {
    return {};
  }
  if (brief === "invalid" || !path) {
    return { ...round, intent: "invalid" as const };
  }
  try {
    return {
      ...round,
      intent: await resolveBrief(
        path,
        brief,
        policyBinding(task, name, task.revision)
      ),
    };
  } catch {
    return { ...round, intent: "invalid" as const };
  }
};

export async function verifyMergePolicy(
  task: LiveFactoryTask,
  path: string | undefined
) {
  const policy = task.gate?.intent;
  if (policy !== undefined) {
    requireCondition(
      path && policy !== "invalid" && policy.selected,
      "Missing policy before merge"
    );
    const latest = await resolveBrief(path, policy.brief, task.headSha);
    requireCondition(
      latest.selected === policy.selected,
      "Policy changed before merge"
    );
  }
}
export function createGateHandler({
  repoRoot,
  projectDbPath,
  requireTask,
  ensureRuntime,
  persistAndBroadcast,
  syncRuntimeState,
  runTaskUntilPauseInternal,
}: {
  readonly repoRoot: string;
  readonly projectDbPath: string | undefined;
  readonly requireTask: (id: string) => LiveFactoryTask;
  readonly ensureRuntime: (task: LiveFactoryTask) => Promise<FactoryRuntime>;
  readonly persistAndBroadcast: (task: LiveFactoryTask) => void;
  readonly syncRuntimeState: (
    task: LiveFactoryTask,
    rt: FactoryRuntime
  ) => Promise<void>;
  readonly runTaskUntilPauseInternal: FactoryOrchestrator["runTaskUntilPause"];
}): FactoryOrchestrator["decideGate"] {
  return async (taskId, input) => {
    const task = requireTask(taskId);
    const gate = task.gate;
    requireCondition(
      gate?.gateName &&
        gate.decision === "pending" &&
        task.status === "waiting_gate",
      "No pending gate"
    );
    const { gateName, intent } = gate;
    const path = projectDbPath;
    const binding = policyBinding(
      task,
      gateName,
      gate.openedRevision ?? task.revision
    );
    const current = () =>
      requireTask(taskId) === task &&
      task.gate === gate &&
      task.status === "waiting_gate" &&
      task.headSha === gate.requiredSha &&
      binding ===
        policyBinding(task, gateName, gate.openedRevision ?? task.revision) &&
      observeTaskRevision(task) === task;
    if (input.decision === "answer") {
      requireCondition(
        path &&
          intent &&
          intent !== "invalid" &&
          intent.id === input.id &&
          !intent.selected &&
          current(),
        "No current policy question"
      );
      const branch = runGitSync(repoRoot, [
        "rev-parse",
        "--abbrev-ref",
        "HEAD",
      ]);
      requireCondition(branch.ok, "Missing controller revision");
      const sessionId = `factory:${digest(taskId)}`;
      const selected = await saveBrief(
        path,
        intent.brief,
        binding,
        input,
        {
          session: {
            sessionId,
            sourceTool: "factory",
            sourcePath: sessionId,
            startedAt: task.createdAt,
            cwd: repoRoot,
            gitBranch: branch.stdout.trim(),
          },
          locator: `${gateName}@${gate.requiredSha}`,
        },
        current
      );
      task.gate = { ...gate, intent: selected };
      task.intervened = true;
      persistAndBroadcast(task);
      return task;
    }
    requireCondition(
      input.decision === "approved" || input.decision === "revise",
      "Unknown gate decision"
    );
    if (intent !== undefined && input.decision === "revise" && input.feedback) {
      const correction = workerBrief(input.feedback).intentBrief;
      requireCondition(
        correction !== "invalid",
        "Expected one complete replacement brief"
      );
      requireCondition(
        !correction || input.recordIntent !== true,
        "A proposed revision cannot be a saved guardrail"
      );
      requireCondition(
        !correction ||
          intent === "invalid" ||
          correction.domain === intent.brief.domain,
        "Keep the policy domain when revising the question"
      );
    }
    const rt = await ensureRuntime(task);
    if (intent !== undefined && input.decision === "approved") {
      requireCondition(
        path && intent !== "invalid" && intent.selected,
        "Resolve or revise the policy question first"
      );
      const fresh = await resolveBrief(path, intent.brief, binding);
      requireCondition(
        current() &&
          fresh.selected === intent.selected &&
          fresh.id === intent.id,
        "Policy has changed"
      );
    }
    requireCondition(task.gate === gate, "Gate has changed");
    if (gateName !== "loop_limit_reached" && gateName !== "budget_exhausted") {
      await rt.approveGate(taskId, gateName, task.headSha, input.decision);
    }
    task.intervened = true;
    task.gate = {
      ...(intent === undefined ? {} : { intent }),
      decidedAt: new Date().toISOString(),
      decision: input.decision,
      ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
      gateName,
      requiredSha: task.headSha,
      stage: task.stage,
    };
    await syncRuntimeState(task, rt);
    if (
      input.recordIntent === true &&
      input.feedback !== undefined &&
      input.feedback.trim().length > 0
    ) {
      await recordLiveTaskIntent({
        projectDbPath,
        locator: `gate:${taskId}:${gateName}`,
        sourceKind: "gate_answer",
        task,
        text: input.feedback,
      });
    }
    if (input.decision === "approved") {
      runTaskUntilPauseInternal(taskId).catch(() => undefined);
    }
    return task;
  };
}
