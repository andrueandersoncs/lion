/**
 * In-process UTC cron scheduler and cooldown-deduplicated local scout intake
 * for the solo, local-first Lion Software Factory daemon.
 */

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import type {
  CreateFactoryTaskInput,
  FactoryOrchestrator,
  LiveFactoryTask,
} from "./factory-types.ts";
import { runImprovement } from "./improvement.ts";
import { parseFrontmatterMarkdown } from "./yaml-frontmatter.ts";

export interface ScheduledAutomation {
  readonly automationName: string;
  readonly cron: string;
  readonly displayName: string;
  readonly prompt: string;
  readonly scheduleName: string;
  readonly worker?: string;
}

export interface FactoryScheduler {
  readonly enqueueScoutFinding: (
    findingKey: string,
    input: CreateFactoryTaskInput,
    now?: Date
  ) => Promise<{
    readonly deduplicated: boolean;
    readonly skippedCircuitBreaker?: boolean;
    readonly task?: LiveFactoryTask;
  }>;
  readonly listSchedules: () => readonly ScheduledAutomation[];
  readonly observe: (
    now?: Date,
    start?: boolean,
    enqueue?: boolean
  ) => ReturnType<typeof runImprovement>;
  readonly start: (intervalMs?: number) => void;
  readonly stop: () => void;
  readonly tick: (now?: Date) => Promise<readonly string[]>;
}

interface PersistedSchedulerState {
  readonly lastFiredMinute: Record<string, string>;
  readonly scoutLastSeenMs: Record<string, number>;
}

const DEFAULT_SCOUT_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

const matchesCronField = (
  field: string,
  value: number,
  min: number,
  max: number
): boolean => {
  const parts = field.split(",");
  for (const raw of parts) {
    const part = raw.trim();
    if (part === "*") {
      return true;
    }
    if (part.startsWith("*/")) {
      const step = Number(part.slice(2));
      if (Number.isInteger(step) && step > 0 && (value - min) % step === 0) {
        return true;
      }
      continue;
    }
    const rangeStep = part.split("/");
    const rangePart = rangeStep[0] ?? "";
    const step = rangeStep[1] === undefined ? 1 : Number(rangeStep[1]);
    if (!Number.isInteger(step) || step <= 0) {
      continue;
    }
    if (rangePart.includes("-")) {
      const [aStr, bStr] = rangePart.split("-");
      const a = Number(aStr);
      const b = Number(bStr);
      if (
        Number.isInteger(a) &&
        Number.isInteger(b) &&
        a >= min &&
        b <= max &&
        value >= a &&
        value <= b &&
        (value - a) % step === 0
      ) {
        return true;
      }
      continue;
    }
    const exact = Number(rangePart);
    if (
      Number.isInteger(exact) &&
      exact >= min &&
      exact <= max &&
      value === exact
    ) {
      return true;
    }
  }
  return false;
};

/** Evaluates a standard 5-field UTC cron expression (`min hour dom month dow`) against `date`. */
export const matchesCronExpression = (expr: string, date: Date): boolean => {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) {
    return false;
  }
  const [minF, hourF, domF, monF, dowF] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];
  return (
    matchesCronField(minF, date.getUTCMinutes(), 0, 59) &&
    matchesCronField(hourF, date.getUTCHours(), 0, 23) &&
    matchesCronField(domF, date.getUTCDate(), 1, 31) &&
    matchesCronField(monF, date.getUTCMonth() + 1, 1, 12) &&
    matchesCronField(dowF, date.getUTCDay(), 0, 6)
  );
};

/** Loads all `schedule/cron_fired` automations declared under `factory/automations/`. */
export const parseAutomationSchedules = (
  factoryDir: string
): readonly ScheduledAutomation[] => {
  const autoRoot = join(resolve(factoryDir), "automations");
  if (!existsSync(autoRoot)) {
    return [];
  }
  const out: ScheduledAutomation[] = [];
  for (const entry of readdirSync(autoRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const mdPath = join(autoRoot, entry.name, "automation.md");
    if (!existsSync(mdPath)) {
      continue;
    }
    const doc = parseFrontmatterMarkdown(readFileSync(mdPath, "utf8"));
    const displayName =
      typeof doc.frontmatter.displayName === "string" &&
      doc.frontmatter.displayName.trim().length > 0
        ? doc.frontmatter.displayName.trim()
        : entry.name;
    const triggers = Array.isArray(doc.frontmatter.triggers)
      ? (doc.frontmatter.triggers as readonly Record<string, unknown>[])
      : [];
    for (const trig of triggers) {
      if (trig.provider !== "schedule" || trig.event !== "cron_fired") {
        continue;
      }
      const sched = trig.schedule as Record<string, unknown> | undefined;
      if (sched === undefined || typeof sched.cron !== "string") {
        continue;
      }
      const workerName =
        typeof doc.frontmatter.worker === "string" &&
        doc.frontmatter.worker.trim().length > 0
          ? doc.frontmatter.worker.trim()
          : undefined;
      out.push({
        automationName: entry.name,
        cron: sched.cron.trim(),
        displayName,
        prompt: doc.body.trim(),
        scheduleName:
          typeof sched.name === "string" && sched.name.trim().length > 0
            ? sched.name.trim()
            : entry.name,
        ...(workerName === undefined ? {} : { worker: workerName }),
      });
    }
  }
  return out;
};

const minuteStamp = (d: Date): string =>
  `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}T${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

/** Creates a durable in-process cron scheduler and cooldown-deduplicated scout intake for a local factory. */
export const createFactoryScheduler = (options: {
  readonly autoStart?: boolean;
  readonly cooldownMs?: number;
  readonly factoryDir: string;
  readonly orchestrator: FactoryOrchestrator;
  readonly stateFile: string;
  readonly projectDbPath?: string;
}): FactoryScheduler => {
  const autoStart = options.autoStart !== false;
  const factoryDir = resolve(options.factoryDir);
  const stateFile = resolve(options.stateFile);
  const cooldownMs = options.cooldownMs ?? DEFAULT_SCOUT_COOLDOWN_MS;
  let timer: ReturnType<typeof setInterval> | null = null;

  const loadState = (): PersistedSchedulerState => {
    if (!existsSync(stateFile)) {
      return { lastFiredMinute: {}, scoutLastSeenMs: {} };
    }
    try {
      const parsed = JSON.parse(
        readFileSync(stateFile, "utf8")
      ) as Partial<PersistedSchedulerState>;
      return {
        lastFiredMinute: { ...(parsed.lastFiredMinute ?? {}) },
        scoutLastSeenMs: { ...(parsed.scoutLastSeenMs ?? {}) },
      };
    } catch {
      return { lastFiredMinute: {}, scoutLastSeenMs: {} };
    }
  };

  const state = loadState();

  const saveState = (): void => {
    try {
      mkdirSync(dirname(stateFile), { recursive: true });
      writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf8");
    } catch {
      // Best-effort persistence.
    }
  };

  const busy = new Set<string>();
  const runTick = async (now = new Date()): Promise<readonly string[]> => {
    if (options.orchestrator.getMetrics().circuitBreakerOpen) {
      return [];
    }
    const stamp = minuteStamp(now);
    const schedules = parseAutomationSchedules(factoryDir);
    const fired: string[] = [];
    for (const sched of schedules) {
      const key = `${sched.automationName}:${sched.scheduleName}`;
      if (state.lastFiredMinute[key] === stamp) {
        continue;
      }
      if (!matchesCronExpression(sched.cron, now)) {
        continue;
      }
      if (sched.automationName === "health-scout") {
        await scheduler.observe(now);
      } else {
        await options.orchestrator.createTask({
          autoStart,
          goal:
            sched.prompt.length > 0
              ? sched.prompt
              : `Execute scheduled automation ${sched.displayName}.`,
          ...(sched.worker === undefined
            ? {}
            : { initialWorker: sched.worker }),
          recordIntent: false,
          sourceAutomation: sched.automationName,
          title: sched.displayName,
        });
      }
      state.lastFiredMinute[key] = stamp;
      saveState();
      fired.push(sched.automationName);
    }
    return fired;
  };

  let ticking = false;
  const tick = async (now = new Date()) => {
    if (ticking) {
      return [];
    }
    ticking = true;
    try {
      return await runTick(now);
    } finally {
      ticking = false;
    }
  };
  const scheduler: FactoryScheduler = {
    observe: (now = new Date(), start = autoStart, enqueue = true) =>
      runImprovement({
        factoryDir,
        log: join(dirname(stateFile), "improvement.jsonl"),
        now,
        autoStart: start,
        enqueue,
        scheduler,
        orchestrator: options.orchestrator,
        ...(options.projectDbPath
          ? { projectDbPath: options.projectDbPath }
          : {}),
        cooling: (name) =>
          now.getTime() -
            (state.scoutLastSeenMs[name] ?? Number.NEGATIVE_INFINITY) <
          cooldownMs,
      }),
    enqueueScoutFinding: async (findingKey, input, now = new Date()) => {
      if (options.orchestrator.getMetrics().circuitBreakerOpen) {
        return { deduplicated: false, skippedCircuitBreaker: true };
      }
      const normKey = findingKey.trim();
      const lastMs = state.scoutLastSeenMs[normKey];
      const nowMs = now.getTime();
      if (
        busy.has(normKey) ||
        (lastMs !== undefined && nowMs - lastMs < cooldownMs)
      ) {
        return { deduplicated: true };
      }
      busy.add(normKey);
      try {
        const task = await options.orchestrator.createTask({
          ...input,
          findingKey: normKey,
          sourceAutomation: input.sourceAutomation ?? "health-scout",
        });
        state.scoutLastSeenMs[normKey] = nowMs;
        saveState();
        return { deduplicated: false, task };
      } finally {
        busy.delete(normKey);
      }
    },

    listSchedules: () => parseAutomationSchedules(factoryDir),

    start: (intervalMs = 30_000) => {
      if (timer !== null) {
        return;
      }
      timer = setInterval(() => {
        tick().catch(() => undefined);
      }, intervalMs);
      timer.unref?.();
    },

    stop: () => {
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },

    tick,
  };
  return scheduler;
};
