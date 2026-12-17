/** The host measures monotonic time and schedules wakeups. Lion decides when to stop. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { evalLionSync } from "./lion-runtime.ts";

const policy = JSON.parse(
  readFileSync(join(import.meta.dirname, "lion/worker-clock.json"), "utf8")
) as unknown[];

export interface WorkerLimits {
  readonly idleTimeoutMs?: number;
  readonly timeoutMs?: number;
}

export interface WorkerTiming {
  readonly elapsedMs: number;
  readonly idleTimeoutMs: number | null;
  readonly inherited: boolean;
  readonly lastActivityMs: number;
  readonly timeoutMs: number | null;
}

const isPositiveSafeInt = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** Reject invalid limits before spawning. A per-request cap cannot loosen the controller's cap. */
export const workerLimits = (
  ...sources: readonly {
    readonly idleTimeoutMs?: unknown;
    readonly timeoutMs?: unknown;
  }[]
): WorkerLimits => {
  const limits: { idleTimeoutMs?: number; timeoutMs?: number } = {};
  for (const key of ["idleTimeoutMs", "timeoutMs"] as const) {
    for (const source of sources) {
      const value = source[key];
      if (value === undefined) {
        continue;
      }
      if (!isPositiveSafeInt(value)) {
        throw new Error(`Expected a positive safe integer for ${key}`);
      }
      limits[key] = Math.min(limits[key] ?? value, value);
    }
  }
  return limits;
};

const clockRequest = (
  op: "limits" | "tick",
  timeoutMs: number | null,
  idleTimeoutMs: number | null,
  extra: readonly (readonly [string, number])[] = []
) =>
  Object.fromEntries([
    ["op", ["quote", op]],
    ["deadline", timeoutMs],
    ["inactivity", idleTimeoutMs],
    ...extra,
  ]);

export const effectiveTiming = (source: WorkerLimits) => {
  const limits = workerLimits(source);
  return evalLionSync([
    policy,
    clockRequest(
      "limits",
      limits.timeoutMs ?? null,
      limits.idleTimeoutMs ?? null
    ),
  ]) as Omit<WorkerTiming, "elapsedMs" | "lastActivityMs">;
};

export const workerClock = (
  limits: ReturnType<typeof effectiveTiming>,
  expire: (reason: "timeout" | "idle_timeout") => void
) => {
  const start = performance.now();
  let lastActivityMs = 0;
  let wake = 0;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const elapsed = () => Math.floor(performance.now() - start);
  const close = (): WorkerTiming => {
    closed = true;
    clearTimeout(timer);
    return { ...limits, elapsedMs: elapsed(), lastActivityMs };
  };
  // A late timer must not allow an already expired stage to renew itself.
  const check = (): boolean => {
    if (closed) {
      return false;
    }
    const now = elapsed();
    if (now < wake && timer !== undefined) {
      return true;
    }
    const next = evalLionSync([
      policy,
      clockRequest("tick", limits.timeoutMs, limits.idleTimeoutMs, [
        ["elapsed", now],
        ["quiet", now - lastActivityMs],
      ]),
    ]) as number | "timeout" | "idle_timeout";
    if (typeof next !== "number") {
      expire(next);
      return false;
    }
    // The platform clamps oversized timer delays to 1 ms. Slice the wait, never the budget.
    wake = now + Math.min(next, 0x7f_ff_ff_ff);
    clearTimeout(timer);
    timer = setTimeout(
      () => {
        timer = undefined;
        check();
      },
      Math.max(1, wake - elapsed())
    );
    return true;
  };
  return {
    check,
    close,
    activity: () => {
      lastActivityMs = elapsed();
    },
  };
};
