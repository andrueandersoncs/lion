import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  clampRexShellTimeoutS,
  computeRexCommandTimeoutMs,
  computeSupervisionProgress,
  createRexClient,
  createRexShellAdapter,
  filterRexSafeEnv,
  matchesRexEnvAllowlistEntry,
  REX_DEFAULT_MAX_TIMEOUT_S,
  shouldEnableRexSupervision,
} from "../index.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const here = dirname(fileURLToPath(import.meta.url));
const supervisionDir = join(here, "..", "..", "supervision");

interface ProofReportEntry {
  readonly detail: string;
  readonly holds: boolean;
  readonly kind: string;
  readonly name: string;
  readonly valid: boolean;
}

describe("@lionlang/rex timeout forwarding, env allowlist, and Lion formal/TLA+ supervision models", () => {
  it.effect.prop(
    "RexClient.runCommand and RexShellAdapter.exec forward per-call timeoutMs up to 600s without 15s truncation",
    {
      clientDefaultMs: int(5000, 30_000),
      maxTimeoutS: int(60, REX_DEFAULT_MAX_TIMEOUT_S),
      requestedS: int(16, 700),
    },
    ({ clientDefaultMs, maxTimeoutS, requestedS }) =>
      Effect.promise(async () => {
        const observedTimeouts: (number | undefined)[] = [];
        const observedArgs: (readonly string[])[] = [];
        const mockClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          runner: (_bin, args, opts) => {
            observedArgs.push(args);
            observedTimeouts.push(opts?.timeoutMs);
            return Promise.resolve({
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                block_ids: ["b-1"],
                exit_code: 0,
                session_id: "lion-agent",
              }),
            });
          },
          timeoutMs: clientDefaultMs,
        });

        // Direct per-call override on RexClient.runCommand
        const directMs = requestedS * 1000;
        await mockClient.runCommand(["ls", "--json"], undefined, directMs);
        expect(observedTimeouts.at(-1)).toBe(directMs);
        expect(observedTimeouts.at(-1)).toBeGreaterThan(15_000);

        // Fallback to client default when omitted
        await mockClient.runCommand(["ls", "--json"]);
        expect(observedTimeouts.at(-1)).toBe(clientDefaultMs);

        // RexShellAdapter.exec computes clamped timeout in ms and forwards it to client.runCommand
        const adapter = createRexShellAdapter({
          client: mockClient,
          env: {
            HOME: "/Users/dev",
            LION_API_KEY: "must-never-leak",
            LION_TASK_ID: "task-42",
            PATH: "/usr/bin:/bin",
            CUSTOM_FLAG: "yes",
          },
          extraAllowlist: ["CUSTOM_*", "LION_API_KEY"],
          maxTimeoutS,
          sessionLabel: "lion-agent",
        });

        const res = await Effect.runPromise(
          adapter.exec("echo hi", requestedS)
        );
        expect(res.exitCode).toBe(0);
        expect(res.killed).toBe(false);

        const expectedMs = computeRexCommandTimeoutMs(requestedS, maxTimeoutS);
        const runCallIdx = observedArgs.findIndex((a) => a.includes("run"));
        expect(runCallIdx).toBeGreaterThanOrEqual(0);
        expect(observedTimeouts[runCallIdx]).toBe(expectedMs);
        expect(expectedMs).toBeGreaterThan(15_000);

        // Verify env forwarding inside /usr/bin/env -i argv
        const runArgv = observedArgs[runCallIdx] ?? [];
        expect(runArgv).toContain("LION_TASK_ID=task-42");
        expect(runArgv).toContain("CUSTOM_FLAG=yes");
        expect(runArgv.some((arg) => arg.includes("LION_API_KEY"))).toBe(false);
      }),
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "filterRexSafeEnv preserves non-secret LION_* and extraAllowlist keys while unconditionally blocking secrets",
    {
      customKey: pick(["CI", "NODE_ENV", "BUN_INSTALL", "MYAPP_MODE"]),
      lionKey: pick([
        "LION_PROJECT_DB",
        "LION_TASK_ID",
        "LION_WORKER_ID",
        "LION_NO_OSC",
      ]),
      secretKey: pick([
        "LION_API_KEY",
        "LION_SECRET",
        "LION_AUTH_TOKEN",
        "ANTHROPIC_API_KEY",
        "AWS_SECRET_ACCESS_KEY",
        "DB_PASSWORD",
        "SESSION_COOKIE",
        "SSH_PRIVATE_KEY",
      ]),
      valSeed: int(1, 9999),
    },
    ({ customKey, lionKey, secretKey, valSeed }) => {
      const env: Record<string, string> = {
        HOME: "/tmp/home",
        PATH: "/usr/bin",
        UNLISTED_VAR: `drop-${valSeed}`,
        [customKey]: `custom-${valSeed}`,
        [lionKey]: `lion-${valSeed}`,
        [secretKey]: `secret-${valSeed}`,
      };

      // Default call preserves core + non-secret LION_*, drops unlisted & secrets
      const defaultSafe = filterRexSafeEnv(env);
      expect(defaultSafe.HOME).toBe("/tmp/home");
      expect(defaultSafe[lionKey]).toBe(`lion-${valSeed}`);
      expect(defaultSafe[customKey]).toBeUndefined();
      expect(defaultSafe.UNLISTED_VAR).toBeUndefined();
      expect(defaultSafe[secretKey]).toBeUndefined();

      // Explicit extraAllowlist allows exact & wildcard non-secret keys, NEVER secrets
      const prefixPat = `${customKey.slice(0, 2)}*`;
      const expandedSafe = filterRexSafeEnv(env, [
        customKey,
        prefixPat,
        secretKey,
        "*",
      ]);
      expect(expandedSafe[customKey]).toBe(`custom-${valSeed}`);
      expect(expandedSafe[lionKey]).toBe(`lion-${valSeed}`);
      expect(expandedSafe[secretKey]).toBeUndefined();
      expect(matchesRexEnvAllowlistEntry(customKey, customKey)).toBe(true);
      expect(matchesRexEnvAllowlistEntry(customKey, prefixPat)).toBe(true);
      expect(matchesRexEnvAllowlistEntry(customKey, "")).toBe(false);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "supervision kernel clamping, progress bounds, and headless-CI gating invariants hold universally",
    {
      completed: int(-10, 50),
      maxS: int(-5, 900),
      reqS: int(-20, 1000),
      rexBlock: pick(["", "blk-1"]),
      rexFlag: pick([true, false]),
      rexServer: pick(["", "/tmp/rex.sock"]),
      total: int(-5, 40),
    },
    ({ completed, maxS, reqS, rexBlock, rexFlag, rexServer, total }) => {
      const clamped = clampRexShellTimeoutS(reqS, maxS);
      const effectiveMax = Math.max(1, maxS);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(effectiveMax);
      expect(clampRexShellTimeoutS(clamped, maxS)).toBe(clamped);
      expect(computeRexCommandTimeoutMs(reqS, maxS)).toBe(clamped * 1000);

      const pct = computeSupervisionProgress(completed, total);
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
      expect(Number.isInteger(pct)).toBe(true);
      if (total <= 0 || completed <= 0) {
        expect(pct).toBe(0);
      } else if (completed >= total) {
        expect(pct).toBe(100);
      }

      const enabled = shouldEnableRexSupervision(rexFlag, rexBlock, rexServer);
      expect(enabled).toBe(
        rexFlag || rexBlock.length > 0 || rexServer.length > 0
      );
      if (!rexFlag && rexBlock === "" && rexServer === "") {
        expect(enabled).toBe(false);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "pure-Lion supervision app, formal-spec (prove/smt/bounds), and TLA+ model (invariant/neg-BMC/liveness/refines) all verify with proof/valid? = true",
    {
      checkIdx: int(0, 5),
    },
    ({ checkIdx }) => {
      const appProg = JSON.parse(
        readFileSync(join(supervisionDir, "supervision.lion.json"), "utf8")
      );
      const appRes = Effect.runSync(run(appProg, stdlib)) as {
        readonly example_timeout_ms_60s: number;
        readonly example_timeout_ms_600s: number;
        readonly headless_ci_violations: readonly string[];
        readonly supervised_surfaces: readonly string[];
      };
      expect(appRes.example_timeout_ms_60s).toBe(60_000);
      expect(appRes.example_timeout_ms_600s).toBe(600_000);
      expect(appRes.headless_ci_violations).toEqual([]);
      expect(appRes.supervised_surfaces.length).toBe(4);

      const formalProg = JSON.parse(
        readFileSync(join(supervisionDir, "formal-spec.lion.json"), "utf8")
      );
      const formalRes = Effect.runSync(
        run(formalProg, stdlib)
      ) as readonly ProofReportEntry[];
      expect(formalRes.length).toBe(8);
      for (const entry of formalRes) {
        expect(entry.holds).toBe(true);
        expect(entry.valid).toBe(true);
      }

      const tlaProg = JSON.parse(
        readFileSync(join(supervisionDir, "tla-model.lion.json"), "utf8")
      );
      const tlaRes = Effect.runSync(
        run(tlaProg, stdlib)
      ) as readonly ProofReportEntry[];
      expect(tlaRes.length).toBe(6);
      const sampled = tlaRes[checkIdx % tlaRes.length] as ProofReportEntry;
      expect(sampled.holds).toBe(true);
      expect(sampled.valid).toBe(true);
      for (const entry of tlaRes) {
        expect(entry.holds).toBe(true);
        expect(entry.valid).toBe(true);
      }
    },
    { arbitrary: { runs: 2 } }
  );
});
