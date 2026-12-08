// Generated from specs/metrics/ops-proof-cache.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Cross-worker SHA-256 content-hash cache with @lionlang/core source fingerprinting, atomic temp+rename persistence, and single-flight lockfile deduplication (with dead-PID/TTL reclamation) for Mission Control formal-spec.lion.json and tla-model.lion.json verification.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldServeCachedProof is fail-closed under force, disabled, key mismatch, or invalid payload (proved: true, proof/valid?: true)
 * - [prove] decideProofLockAction acquires unlocked, waits on live non-stale holder, and reclaims dead or stale locks (proved: true, proof/valid?: true)
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computePackageSrcHash } from "./dist-hash.ts";
import { REPOSITORY } from "./sources.ts";

export interface OpsProofCheckEntry {
  readonly detail: string;
  readonly holds: boolean;
  readonly kind: string;
  readonly name: string;
  readonly valid: boolean;
}

export interface OpsProofCacheOptions {
  readonly cacheDir?: string | undefined;
  readonly coreHash?: string | undefined;
  readonly disableDiskCache?: boolean | undefined;
  readonly force?: boolean | undefined;
  readonly lockStaleMs?: number | undefined;
  readonly maxEntries?: number | undefined;
  readonly pollMs?: number | undefined;
  readonly waitTimeoutMs?: number | undefined;
}

export interface OpsProofCacheLookup {
  readonly cacheKey: string;
  readonly hit: boolean;
  readonly results?: readonly OpsProofCheckEntry[] | undefined;
}

export const OPS_PROOF_CACHE_VERSION: number = 1;

export const DEFAULT_OPS_PROOF_LOCK_STALE_MS: number = 180_000;

export const DEFAULT_OPS_PROOF_WAIT_TIMEOUT_MS: number = 120_000;

export const DEFAULT_OPS_PROOF_POLL_MS: number = 100;

export const DEFAULT_OPS_PROOF_MAX_ENTRIES: number = 512;

const CACHED_CORE_HASHES: Map<string, string> = new Map<string, string>();

const MEMORY_PROOF_CACHE: Map<string, readonly OpsProofCheckEntry[]> = new Map<string, readonly OpsProofCheckEntry[]>();

const SLEEP_WAIT_BUFFER: Int32Array = new Int32Array(new SharedArrayBuffer(4));

/** Kernel-proved gate returning true iff a cached proof result may be served (not forced, disk cache enabled, exact content+core key match, and valid well-formed proof array). */
export const shouldServeCachedProof = (force: boolean, disabled: boolean, keyMatches: boolean, entryValid: boolean): boolean =>
  !(force) && !(disabled) && keyMatches && entryValid;

/** Kernel-proved single-flight lock decision: 0 = acquire (no lock), 1 = wait (live non-stale holder), 2 = reclaim_stale (dead holder or age >= staleThresholdMs). */
export const decideProofLockAction = (lockExists: boolean, holderAlive: boolean, lockAgeMs: number, staleThresholdMs: number): number => {
  if (!(lockExists)) {
    return 0;
  }
  if (!(holderAlive) || (lockAgeMs >= staleThresholdMs)) {
    return 2;
  }
  return 1;
};

/** Resolves the user-scoped cross-worker disk cache directory (overrideDir > LION_OPS_PROOF_CACHE_DIR > tmpdir per-UID directory). */
export const resolveOpsProofCacheDir = (overrideDir: string | undefined = undefined): string => {
  if ((overrideDir !== undefined) && ((overrideDir.trim()).length > 0)) {
    return overrideDir.trim();
  }
  const envDir = process.env.LION_OPS_PROOF_CACHE_DIR;
  if (((typeof envDir) === "string") && ((envDir.trim()).length > 0)) {
    return envDir.trim();
  }
  const uid = (typeof process.getuid) === "function" ? String(process.getuid()) : "local";
  return join(tmpdir(), `lion-ops-proof-cache-v${OPS_PROOF_CACHE_VERSION}-${uid}`);
};

/** Returns true when disk caching is disabled by explicit option or LION_OPS_PROOF_NO_CACHE=1. */
export const isOpsProofDiskCacheDisabled = (overrideDisable: boolean | undefined = undefined): boolean =>
  (overrideDisable === true) || (process.env.LION_OPS_PROOF_NO_CACHE === "1");

/** Computes and memoizes the SHA-256 content hash of packages/core/src so any proof-kernel or evaluator change immediately invalidates cached verdicts. */
export const computeCoreVerifierFingerprint = (repoRoot: string = REPOSITORY): string => {
  const localCoreDir = join(repoRoot, "packages/core");
  const coreDir = existsSync(join(localCoreDir, "src")) ? localCoreDir : join(REPOSITORY, "packages/core");
  const cached = CACHED_CORE_HASHES.get(coreDir);
  if (cached !== undefined) {
    return cached;
  }
  const digest = computePackageSrcHash(coreDir);
  CACHED_CORE_HASHES.set(coreDir, digest);
  return digest;
};

/** Computes a deterministic SHA-256 cache key over cache schema version, @lionlang/core source hash, and exact Lion program bytes. */
export const computeOpsProofCacheKey = (programBytes: string, coreHash: string): string => {
  const hash = createHash("sha256");
  hash.update(`ops-proof-v${OPS_PROOF_CACHE_VERSION}\u0000`);
  hash.update(coreHash);
  hash.update("\u0000");
  hash.update(programBytes);
  return hash.digest("hex");
};

/** Validates that a decoded cache payload is a non-empty array of well-typed OpsProofCheckEntry records. */
export const isValidOpsProofCheckArray = (value: unknown): boolean => {
  if (!(Array.isArray(value)) || (value.length === 0)) {
    return false;
  }
  for (const item of value) {
    if (((typeof item) !== "object") || (item === null)) {
      return false;
    }
    const rec = item as Record<string, unknown>;
    if (((typeof rec["name"]) !== "string") || ((typeof rec["kind"]) !== "string") || ((typeof rec["detail"]) !== "string") || ((typeof rec["holds"]) !== "boolean") || ((typeof rec["valid"]) !== "boolean")) {
      return false;
    }
  }
  return true;
};

/** Clears in-process memoized proof entries (primarily for tests verifying cross-worker disk cache hits). */
export const clearOpsProofMemoryCache = (): void => {
  MEMORY_PROOF_CACHE.clear();
  return;
};

const sleepSyncMs = (ms: number): void => {
  const bounded = ms < 1 ? 1 : ms;
  Atomics.wait(SLEEP_WAIT_BUFFER, 0, 0, bounded);
  return;
};

/** Checks whether a lock-holding process ID is still alive via signal 0 (treating EPERM as alive). */
export const isLockHolderPidAlive = (pid: number): boolean => {
  if (!(Number.isInteger(pid)) || (pid <= 0)) {
    return false;
  }
  try {
    {
      process.kill(pid, 0);
      return true;
    }
  } catch (err) {
    {
      const code = ((err as { readonly code?: string }))?.code;
      return code === "EPERM";
    }
  }
};

const pruneOpsProofCacheDir = (cacheDir: string, maxEntries: number): void => {
  try {
    {
      const files = [] as { readonly mtimeMs: number; readonly path: string }[];
      for (const name of readdirSync(cacheDir)) {
        if (name.endsWith(".json") && !(name.includes(".tmp."))) {
          {
            const full = join(cacheDir, name);
            try {
              files.push({ "mtimeMs": (statSync(full)).mtimeMs, "path": full });
            } catch (_statErr) {
              {

              }
            }
          }
        }
      }
      if (files.length <= maxEntries) {
        return;
      }
      files.sort(((a: { readonly mtimeMs: number }, b: { readonly mtimeMs: number }) => a.mtimeMs - b.mtimeMs));
      const excess = files.length - maxEntries;
      for (let i = 0; i < excess; i += 1) {
        const entry = files[i];
        if (entry !== undefined) {
          try {
            rmSync(entry.path, { "force": true });
          } catch (_rmErr) {
            {

            }
          }
        }
      }
    }
  } catch (_pruneErr) {
    {

    }
  }
};

/** Looks up a cached proof result for exact (coreHash, programBytes) in memory first and then in the shared cross-worker disk cache directory. */
export const readCachedOpsProofProgram = (programBytes: string, repoRoot: string = REPOSITORY, options: OpsProofCacheOptions | undefined = undefined): OpsProofCacheLookup => {
  const coreHash = options?.coreHash ?? computeCoreVerifierFingerprint(repoRoot);
  const cacheKey = computeOpsProofCacheKey(programBytes, coreHash);
  const force = options?.force === true;
  const disabled = isOpsProofDiskCacheDisabled(options?.disableDiskCache);
  if (force) {
    return { cacheKey, "hit": false };
  }
  const memHit = MEMORY_PROOF_CACHE.get(cacheKey);
  if (memHit !== undefined) {
    return { cacheKey, "hit": true, "results": memHit };
  }
  if (disabled) {
    return { cacheKey, "hit": false };
  }
  const cachePath = join(resolveOpsProofCacheDir(options?.cacheDir), `${cacheKey}.json`);
  if (!(existsSync(cachePath))) {
    return { cacheKey, "hit": false };
  }
  try {
    {
      const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as Record<string, unknown>;
      const keyMatches = (parsed["version"] === OPS_PROOF_CACHE_VERSION) && (parsed["cacheKey"] === cacheKey);
      const rawChecks = parsed["checks"];
      const entryValid = isValidOpsProofCheckArray(rawChecks);
      if (shouldServeCachedProof(force, disabled, keyMatches, entryValid)) {
        {
          const checks = rawChecks as readonly OpsProofCheckEntry[];
          MEMORY_PROOF_CACHE.set(cacheKey, checks);
          return { cacheKey, "hit": true, "results": checks };
        }
      }
      return { cacheKey, "hit": false };
    }
  } catch (_readErr) {
    return { cacheKey, "hit": false };
  }
};

/** Atomically persists a verified OpsProofCheckEntry[] payload to <cacheDir>/<cacheKey>.json via temp-file + renameSync and prunes excess old entries. */
export const writeCachedOpsProofProgram = (cacheKey: string, coreHash: string, checks: readonly OpsProofCheckEntry[], options: OpsProofCacheOptions | undefined = undefined): boolean => {
  if (!(isValidOpsProofCheckArray(checks))) {
    return false;
  }
  MEMORY_PROOF_CACHE.set(cacheKey, checks);
  if (isOpsProofDiskCacheDisabled(options?.disableDiskCache)) {
    return false;
  }
  const cacheDir = resolveOpsProofCacheDir(options?.cacheDir);
  const cachePath = join(cacheDir, `${cacheKey}.json`);
  const tmpPath = `${cachePath}.tmp.${process.pid}.${Date.now()}.${((Math.random()).toString(16)).slice(2)}`;
  try {
    {
      mkdirSync(cacheDir, { "mode": 448, "recursive": true });
      const payload = JSON.stringify({ cacheKey, checks, coreHash, "version": OPS_PROOF_CACHE_VERSION, "writtenAtMs": Date.now() });
      writeFileSync(tmpPath, payload, { "encoding": "utf8", "mode": 384 });
      renameSync(tmpPath, cachePath);
      pruneOpsProofCacheDir(cacheDir, (options?.maxEntries ?? DEFAULT_OPS_PROOF_MAX_ENTRIES));
      return true;
    }
  } catch (_writeErr) {
    {
      try {
        rmSync(tmpPath, { "force": true });
      } catch (_cleanErr) {
        {

        }
      }
      return false;
    }
  }
};

const readLockMetadata = (lockPath: string): { readonly createdAtMs: number; readonly pid: number } | undefined => {
  try {
    {
      const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as Record<string, unknown>;
      const pid = parsed["pid"];
      const createdAtMs = parsed["createdAtMs"];
      if (((typeof pid) === "number") && ((typeof createdAtMs) === "number")) {
        return { createdAtMs, pid };
      }
      return undefined;
    }
  } catch (_lockReadErr) {
    return undefined;
  }
};

const tryAcquireProofLock = (lockPath: string): boolean => {
  try {
    {
      writeFileSync(lockPath, JSON.stringify({ "createdAtMs": Date.now(), "pid": process.pid }), { "encoding": "utf8", "flag": "wx", "mode": 384 });
      return true;
    }
  } catch (_lockErr) {
    return false;
  }
};

/** Evaluates a single Lion formal-spec or tla-model program with cross-worker SHA-256 content-hash caching and atomic single-flight lockfile deduplication so concurrent Vitest workers never redundantly re-verify unchanged programs. */
export const runCachedOpsProofProgram = (programBytes: string, evaluate: () => readonly OpsProofCheckEntry[], repoRoot: string = REPOSITORY, options: OpsProofCacheOptions | undefined = undefined): readonly OpsProofCheckEntry[] => {
  const coreHash = options?.coreHash ?? computeCoreVerifierFingerprint(repoRoot);
  const force = options?.force === true;
  const disabled = isOpsProofDiskCacheDisabled(options?.disableDiskCache);
  const lookup = readCachedOpsProofProgram(programBytes, repoRoot, { "cacheDir": options?.cacheDir, coreHash, "disableDiskCache": disabled, force });
  if (lookup.hit && (lookup.results !== undefined)) {
    return lookup.results;
  }
  const cacheKey = lookup.cacheKey;
  if (disabled || force) {
    {
      const direct = evaluate();
      writeCachedOpsProofProgram(cacheKey, coreHash, direct, options);
      return direct;
    }
  }
  const cacheDir = resolveOpsProofCacheDir(options?.cacheDir);
  try {
    mkdirSync(cacheDir, { "mode": 448, "recursive": true });
  } catch (_mkdirErr) {
    return evaluate();
  }
  const lockPath = join(cacheDir, `${cacheKey}.lock`);
  const staleThresholdMs = options?.lockStaleMs ?? DEFAULT_OPS_PROOF_LOCK_STALE_MS;
  const pollMs = options?.pollMs ?? DEFAULT_OPS_PROOF_POLL_MS;
  const deadlineMs = Date.now() + (options?.waitTimeoutMs ?? DEFAULT_OPS_PROOF_WAIT_TIMEOUT_MS);
  while (Date.now() < deadlineMs) {
    if (tryAcquireProofLock(lockPath)) {
      try {
        {
          const recheck = readCachedOpsProofProgram(programBytes, repoRoot, { cacheDir, coreHash, "disableDiskCache": false, "force": false });
          if (recheck.hit && (recheck.results !== undefined)) {
            return recheck.results;
          }
          const computed = evaluate();
          writeCachedOpsProofProgram(cacheKey, coreHash, computed, options);
          return computed;
        }
      } catch (_evalErr) {
        {
          try {
            rmSync(lockPath, { "force": true });
          } catch (_rmLockErr) {
            {

            }
          }
          throw _evalErr;
        }
      } finally {
        try {
          rmSync(lockPath, { "force": true });
        } catch (_finallyRmErr) {
          {

          }
        }
      }
    }
    const waitHit = readCachedOpsProofProgram(programBytes, repoRoot, { cacheDir, coreHash, "disableDiskCache": false, "force": false });
    if (waitHit.hit && (waitHit.results !== undefined)) {
      return waitHit.results;
    }
    const meta = readLockMetadata(lockPath);
    if (existsSync(lockPath)) {
      {
        let ageMs: number = staleThresholdMs;
        if (meta !== undefined) {
          ageMs = Date.now() - meta.createdAtMs;
        } else {
          try {
            ageMs = Date.now() - (statSync(lockPath)).mtimeMs;
          } catch (_lockStatErr) {
            {

            }
          }
        }
        const holderAlive = meta === undefined ? (ageMs < 1000) : isLockHolderPidAlive(meta.pid);
        const action = decideProofLockAction(true, holderAlive, ageMs, staleThresholdMs);
        if (action === 2) {
          {
            try {
              rmSync(lockPath, { "force": true });
            } catch (_reclaimErr) {
              {

              }
            }
            continue;
          }
        }
      }
    }
    sleepSyncMs(pollMs);
  }
  const finalHit = readCachedOpsProofProgram(programBytes, repoRoot, { cacheDir, coreHash, "disableDiskCache": false, "force": false });
  if (finalHit.hit && (finalHit.results !== undefined)) {
    return finalHit.results;
  }
  const fallback = evaluate();
  writeCachedOpsProofProgram(cacheKey, coreHash, fallback, options);
  return fallback;
};
