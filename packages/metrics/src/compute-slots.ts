// Generated from specs/metrics/compute-slots.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Cross-worktree compute-slot admission capping concurrent Vitest and tsc worker pools across parallel agent worktrees.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeSlotCapForCpus always returns an integer in [1, 4] (proved: true, proof/valid?: true)
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { dirname, join } from "node:path";
import { allocateSlotsByProgress, type FleetWorkerSummary, type ProgressSlotAllocation } from "./fleet-orchestrator.ts";

export interface ComputeSlotLease {
  readonly activeSlots: number;
  readonly maxSlots: number;
  readonly release: () => void;
  readonly slotIndex: number;
}

export interface AcquireComputeSlotOptions {
  readonly label?: string;
  readonly maxSlots?: number;
  readonly staleMs?: number;
  readonly waitTimeoutMs?: number;
}

const DEFAULT_STALE_MS = 600_000;

const DEFAULT_WAIT_TIMEOUT_MS = 60_000;

/** Pure bounded default compute-slot cap from host core count (1..4). */
export const computeSlotCapForCpus = (cpuCount: number): number =>
  Math.max(1, Math.min(4, Math.floor((Math.max(1, cpuCount) / 3))));

/** Selects a per-package vitest --maxWorkers budget across package concurrency, host 1m load, and active cross-worktree compute slots. */
export const selectVitestMaxWorkers = (cpuCount: number, packageConcurrency: number, envValue?: string, load1m?: number, activeComputeSlots?: number): number | undefined => {
  const parsed = envValue ? Number(envValue) : Number.NaN;
  if (Number.isFinite(parsed) && (parsed >= 1)) {
    return Math.floor(parsed);
  }
  const safePackages = Math.max(1, Math.floor(packageConcurrency));
  const safeCpus = Math.max(1, Math.floor(cpuCount));
  const slots = Math.max(1, Math.floor((activeComputeSlots ?? 1)));
  const overloaded = (load1m !== undefined) && Number.isFinite(load1m) && (load1m >= safeCpus);
  if ((safePackages <= 1) && !(overloaded) && (slots <= 1)) {
    return undefined;
  }
  return Math.max(1, Math.floor((safeCpus / Math.max((safePackages * slots), (overloaded ? 2 : 1)))));
};

/** Resolves the shared compute-slot directory next to a shared reach map or fallback out/ path. */
export const resolveComputeSlotDir = (sharedMapPath: string | undefined, repoRoot: string): string =>
  join(dirname((sharedMapPath ?? join(repoRoot, "out", "map.json"))), "lion-compute-slots");

/** Default concurrent heavy-validation slots for a host with cpuCount cores. */
export const defaultMaxComputeSlots = (cpuCount: number = (cpus()).length, envValue: string | undefined = process.env.LION_COMPUTE_SLOTS): number => {
  if ((envValue !== undefined) && (envValue !== "")) {
    {
      const parsed = Number(envValue);
      if (Number.isFinite(parsed) && (parsed >= 1)) {
        return Math.floor(parsed);
      }
    }
  }
  return computeSlotCapForCpus(cpuCount);
};

const isPidAlive = (pid: number): boolean => {
  if (!(Number.isInteger(pid)) || (pid <= 0)) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    {
      const code = ((error as { readonly code?: string } | null))?.code;
      return code === "EPERM";
    }
  }
};

const isSlotStale = (slotPath: string, staleMs: number, nowMs: number): boolean => {
  try {
    const metaPath = join(slotPath, "owner.json");
    if (existsSync(metaPath)) {
      {
        const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { readonly pid?: number; readonly startedAtMs?: number };
        if (((typeof meta.pid) === "number") && !(isPidAlive(meta.pid))) {
          return true;
        }
        if (((typeof meta.startedAtMs) === "number") && ((nowMs - meta.startedAtMs) > staleMs)) {
          return true;
        }
        return false;
      }
    }
    return (nowMs - (statSync(slotPath)).mtimeMs) > Math.min(staleMs, 15_000);
  } catch (err) {
    {
      return false;
    }
  }
};

/** Reclaims dead-PID/stale slots in slotDir and returns the live active slot count. */
export const countActiveComputeSlots = (slotDir: string, staleMs: number = DEFAULT_STALE_MS, nowMs: number = Date.now()): number => {
  if (!(existsSync(slotDir))) {
    return 0;
  }
  let live = 0;
  for (const entry of readdirSync(slotDir)) {
    if (!(entry.startsWith("slot-"))) {
      continue;
    }
    const full = join(slotDir, entry);
    if (isSlotStale(full, staleMs, nowMs)) {
      {
        rmSync(full, { "force": true, "recursive": true });
        continue;
      }
    }
    live += 1;
  }
  return live;
};

/** Reclaims dead-PID/stale slots in slotDir and returns the number of live slots owned by the specified label (e.g. merge-queue). */
export const countActiveLabeledComputeSlots = (slotDir: string, label: string, staleMs: number = DEFAULT_STALE_MS, nowMs: number = Date.now()): number => {
  if (!(existsSync(slotDir))) {
    return 0;
  }
  let live = 0;
  for (const entry of readdirSync(slotDir)) {
    if (!(entry.startsWith("slot-"))) {
      continue;
    }
    const full = join(slotDir, entry);
    if (isSlotStale(full, staleMs, nowMs)) {
      {
        rmSync(full, { "force": true, "recursive": true });
        continue;
      }
    }
    try {
      const metaPath = join(full, "owner.json");
      if (!(existsSync(metaPath))) {
        continue;
      }
      const meta = JSON.parse(readFileSync(metaPath, "utf8")) as { readonly label?: string };
      if (meta.label === label) {
        live += 1;
      }
    } catch (readErr) {
      undefined;
    }
  }
  return live;
};

/** Acquires one bounded cross-worktree compute slot under slotDir. */
export const acquireComputeSlot = async (slotDir: string, options: AcquireComputeSlotOptions = {  }): Promise<ComputeSlotLease> => {
  const maxSlots = Math.max(1, Math.floor((options.maxSlots ?? defaultMaxComputeSlots())));
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const waitTimeoutMs = options.waitTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
  mkdirSync(slotDir, { "recursive": true });
  const deadline = Date.now() + waitTimeoutMs;
  let backoffMs = 25;
  while (true) {
    const now = Date.now();
    for (let idx = 0; idx < maxSlots; idx += 1) {
      const slotPath = join(slotDir, `slot-${idx}`);
      try {
        mkdirSync(slotPath);
        writeFileSync(join(slotPath, "owner.json"), JSON.stringify({ "label": (options.label ?? "lion-worker"), "pid": process.pid, "startedAtMs": now }));
        let released = false;
        return { "activeSlots": countActiveComputeSlots(slotDir, staleMs, now), maxSlots, "release": (() => {
  if (!(released)) {
    {
      released = true;
      rmSync(slotPath, { "force": true, "recursive": true });
    }
  }
}), "slotIndex": idx };
      } catch (err) {
        if (isSlotStale(slotPath, staleMs, now)) {
          rmSync(slotPath, { "force": true, "recursive": true });
        }
      }
    }
    if (Date.now() >= deadline) {
      return { "activeSlots": countActiveComputeSlots(slotDir, staleMs), maxSlots, "release": (() => undefined), "slotIndex": -1 };
    }
    await new Promise<void>(((resolve) => setTimeout(resolve, backoffMs)));
    backoffMs = Math.min(250, (backoffMs * 2));
  }
};

/** Runs fn while holding a bounded cross-worktree compute slot. */
export const withComputeSlot = async <T>(slotDir: string, fn: (lease: ComputeSlotLease) => Promise<T>, options: AcquireComputeSlotOptions = {  }): Promise<T> => {
  const lease = await acquireComputeSlot(slotDir, options);
  try {
    const out = await fn(lease);
    lease.release();
    return out;
  } catch (error) {
    {
      lease.release();
      throw error;
    }
  }
};

/** DuoDiscover Stage 2A progress-weighted true-evaluation compute-slot allocator: routes scarce validation slots toward workers confirming gains while capping total slots <= totalSlots. */
export const allocateByProgress = (workers: readonly FleetWorkerSummary[], totalSlots: number): readonly ProgressSlotAllocation[] =>
  allocateSlotsByProgress(workers, totalSlots);
