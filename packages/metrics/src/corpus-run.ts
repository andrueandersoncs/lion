/**
 * Executes capability corpus tasks against Lion with timeout bounds and result verification.
 */

import { randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelAdapter } from "@lionlang/agent/runtime";
import { type AgentRunnerKind, runAgentPromptAsync } from "./agent-runner.ts";
import type { Task } from "./capability.ts";
import {
  AGENT_PROMPT,
  type Attempt,
  attemptsOf,
  firstTryRan,
  taskText,
} from "./corpus-agents.ts";
import { type Spent, spentOf } from "./skill-eval.ts";
import { REPOSITORY } from "./sources.ts";

export interface AgentsOptions {
  /** The most the whole run may spend, in US dollars. */
  readonly budget: number;
  readonly jobs: number;
  readonly lionModelAdapter?: ModelAdapter | undefined;
  readonly maxTurns: number;
  readonly model: string;
  readonly runner?: AgentRunnerKind | undefined;
  /** The most one task's session may spend, in US dollars. */
  readonly taskBudget: number;
  readonly timeoutSeconds: number;
}

export interface Worked {
  readonly attempts: readonly Attempt[];
  readonly spent: Spent;
  readonly task: string;
}

export interface AgentsRun {
  readonly folder: string;
  readonly notRun: readonly string[];
  readonly solutions: string;
  readonly worked: readonly Worked[];
}

const DOCS = join(REPOSITORY, "packages/core/README.md");

const CLI = join(REPOSITORY, "packages/cli/dist/bin.mjs");

const TRY = join(REPOSITORY, "packages/metrics/try.ts");

const WORK = join(tmpdir(), "lion-corpus-agents");

const quotedForShell = (path: string): unknown =>
  `'${path.replaceAll("'", "'\\''")}'`;

const script = (path: string, body: string): unknown => {
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  return chmodSync(path, 493);
};

const prepare = (work: string, task: Task, attempts: string): unknown => {
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "TASK.md"), taskText(task));
  if (Object.keys(task.inputs).length > 0) {
    writeFileSync(
      join(work, "inputs.json"),
      `${JSON.stringify(task.inputs, null, 2)}\n`
    );
  }
  copyFileSync(DOCS, join(work, "LION.md"));
  script(
    join(work, "try"),
    `LION_ATTEMPTS=${quotedForShell(attempts)} exec bun ${quotedForShell(TRY)} "$(dirname "$0")"`
  );
  return script(join(work, "lion"), `exec bun ${quotedForShell(CLI)} "$@"`);
};

const session = async (
  work: string,
  options: AgentsOptions
): Promise<string> => {
  const res = await runAgentPromptAsync({
    allowedTools: ["Read", "Glob", "Grep", "Write", "Edit", "Bash"],
    cwd: work,
    disallowedTools: ["WebSearch", "WebFetch"],
    disableSlashCommands: true,
    ...(options.lionModelAdapter === undefined
      ? {}
      : { lionModelAdapter: options.lionModelAdapter }),
    maxBudgetUsd: options.taskBudget,
    maxTurns: options.maxTurns,
    model: options.model,
    noSessionPersistence: true,
    prompt: AGENT_PROMPT,
    runner: options.runner ?? "agy",
    settingSources: "project",
    timeoutSeconds: options.timeoutSeconds,
  });
  return res.rawStdout;
};

const work = async (
  task: Task,
  run: string,
  options: AgentsOptions
): Promise<Worked> => {
  const folder = join(WORK, randomUUID());
  const attempts = join(run, "attempts", `${task.id}.jsonl`);
  writeFileSync(attempts, "");
  prepare(folder, task, attempts);
  const output = await session(folder, options);
  writeFileSync(join(run, "transcripts", `${task.id}.json`), output);
  const solution = join(folder, "solution.json");
  if (existsSync(solution)) {
    copyFileSync(solution, join(run, "solutions", `${task.id}.json`));
  }
  rmSync(folder, { force: true, recursive: true });
  return {
    attempts: attemptsOf(readFileSync(attempts, "utf8")),
    spent: spentOf(output),
    task: task.id,
  };
};

export const readRun = (run: string): AgentsRun => {
  const tasks = readdirSync(join(run, "transcripts"))
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, 0 - ".json".length))
    .sort();
  return {
    folder: run,
    notRun: [],
    solutions: join(run, "solutions"),
    worked: tasks.map((task) => {
      const attempts = join(run, "attempts", `${task}.jsonl`);
      return {
        attempts: existsSync(attempts)
          ? attemptsOf(readFileSync(attempts, "utf8"))
          : [],
        spent: spentOf(
          readFileSync(join(run, "transcripts", `${task}.json`), "utf8")
        ),
        task,
      };
    }),
  };
};

export const runAgents = async (
  tasks: readonly Task[],
  out: string,
  options: AgentsOptions
): Promise<AgentsRun> => {
  if (!existsSync(CLI)) {
    throw new Error(
      `There is no ${CLI}: build the workspace first, with bunx turbo build.`
    );
  }
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const run = join(out, stamp);
  for (const part of ["attempts", "solutions", "transcripts"]) {
    mkdirSync(join(run, part), { recursive: true });
  }
  mkdirSync(WORK, { recursive: true });
  chmodSync(WORK, 192);
  const queue = [...tasks];
  const worked = [] as Worked[];
  const notRun = [] as string[];
  let spent = 0;
  let running = 0;
  const next = async () => {
    const task = queue.shift();
    if (task === undefined) {
      return;
    }
    if (spent + options.taskBudget * (running + 1) > options.budget) {
      notRun.push(task.id, ...queue.splice(0).map((each) => each.id));
      return;
    }
    running += 1;
    const done = await work(task, run, options);
    running -= 1;
    spent += done.spent.costUsd ?? options.taskBudget;
    worked.push(done);
    console.error(
      `${task.id}: ${firstTryRan(done.attempts) ? "first try ran" : "first try failed"}, ${done.attempts.length} tries, $${(done.spent.costUsd ?? 0).toFixed(2)}`
    );
    return next();
  };
  await Promise.all(
    Array.from({ length: Math.max(1, options.jobs) }, () => next())
  );
  return {
    folder: run,
    notRun,
    solutions: join(run, "solutions"),
    worked: [...worked].sort(
      (a, b) => Number(a.task > b.task) - Number(a.task < b.task)
    ),
  };
};
