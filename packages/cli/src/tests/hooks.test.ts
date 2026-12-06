import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  ALL_HOOK_HOSTS,
  checkHooks,
  installHooks,
  mergeHostHookSettings,
  uninstallHooks,
  uninstallHostHookSettings,
} from "../hook-install.ts";
import {
  classifyHookExitCode,
  classifyHookOutcome,
  defaultEventDeadlineMs,
  deriveStopHookActive,
  effectiveContextCharLimit,
  HOOK_CLAUDE_CONTEXT_CHAR_LIMIT,
  HOOK_CODEX_CONTEXT_CHAR_LIMIT,
  HOOK_PRE_TOOL_USE_BUDGET_MS,
  isOwnLionHookCommand,
  shouldSpoolAntigravityContext,
  truncateContextToLimit,
} from "../hook-kernel.ts";
import {
  antigravitySpoolFilePath,
  DEFAULT_CONTRIBUTORS,
  type HookContributor,
  runContributors,
} from "../hook-runner.ts";

const hostArb = Arbitrary.schema(
  Schema.Literals(["claude", "codex", "antigravity"])
);
const advisoryEventArb = Arbitrary.schema(
  Schema.Literals([
    "SessionStart",
    "PreInvocation",
    "PreToolUse",
    "PostToolUse",
    "Stop",
  ])
);
const allEventArb = Arbitrary.schema(
  Schema.Literals([
    "SessionStart",
    "PreInvocation",
    "PreToolUse",
    "PostToolUse",
    "Stop",
    "SubagentStop",
  ])
);
const boolArb = Arbitrary.schema(Schema.Boolean);
const execNumArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))
);
const tokenCapArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4000 }))
);
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,12}$/))
);

const CLI_PKG_DIR = resolve(import.meta.dirname, "../..");
const CLI_BIN_PATH = join(CLI_PKG_DIR, "dist", "bin.mjs");
const HOOK_TLA_PATH = join(CLI_PKG_DIR, "hook-protocol-tla.lion.json");

describe("verified hook-kernel properties", () => {
  it.prop(
    "advisory events never exit 2 or refuse while SubagentStop fails closed iff enforcing failure without stopHookActive",
    {
      enforcesFail: boolArb,
      event: allEventArb,
      execNum: execNumArb,
      hasContext: boolArb,
      host: hostArb,
      stopFlag: boolArb,
    },
    ({ enforcesFail, event, execNum, hasContext, host, stopFlag }) => {
      const stopActive = deriveStopHookActive(host, stopFlag, execNum);
      if (host === "antigravity" && execNum > 0) {
        expect(stopActive).toBe(true);
      } else {
        expect(stopActive).toBe(stopFlag);
      }

      const exitCode = classifyHookExitCode(event, enforcesFail, stopActive);
      const outcome = classifyHookOutcome(
        host,
        event,
        enforcesFail,
        stopActive,
        hasContext
      );

      if (event === "SubagentStop" && enforcesFail && !stopActive) {
        expect(exitCode).toBe(2);
        expect(outcome).toBe("refuse");
      } else {
        expect(exitCode).toBe(0);
        expect(outcome).not.toBe("refuse");
      }

      if (
        shouldSpoolAntigravityContext(host, event) &&
        hasContext &&
        outcome !== "refuse"
      ) {
        expect(outcome).toBe("spooled");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "effectiveContextCharLimit and truncateContextToLimit strictly respect Codex 4000, Claude 9500, and token caps",
    {
      host: hostArb,
      maxTokens: tokenCapArb,
      repeatCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1200 }))
      ),
    },
    ({ host, maxTokens, repeatCount }) => {
      const limit = effectiveContextCharLimit(host, maxTokens);
      expect(limit).toBeLessThanOrEqual(maxTokens * 4);
      if (host === "codex") {
        expect(limit).toBeLessThanOrEqual(HOOK_CODEX_CONTEXT_CHAR_LIMIT);
      } else {
        expect(limit).toBeLessThanOrEqual(HOOK_CLAUDE_CONTEXT_CHAR_LIMIT);
      }

      const text = "abcdefghij".repeat(repeatCount);
      const truncated = truncateContextToLimit(text, limit);
      expect(truncated.length).toBeLessThanOrEqual(limit);
      if (text.length <= limit) {
        expect(truncated).toBe(text);
      }
      expect(defaultEventDeadlineMs("PreToolUse")).toBeLessThanOrEqual(
        HOOK_PRE_TOOL_USE_BUDGET_MS
      );
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "isOwnLionHookCommand accepts only Lion hook invocations and never matches foreign formatters or third-party hooks",
    {
      event: allEventArb,
      foreignTool: slugArb,
      host: hostArb,
    },
    ({ event, foreignTool, host }) => {
      expect(isOwnLionHookCommand(`lion hook --host ${host} ${event}`)).toBe(
        true
      );
      expect(
        isOwnLionHookCommand(
          `bun packages/cli/dist/bin.mjs hook --host ${host} ${event}`
        )
      ).toBe(true);
      expect(isOwnLionHookCommand(`lion hook-antigravity ${event}`)).toBe(true);
      expect(
        isOwnLionHookCommand("bun fix --skip=correctness/noUnusedImports")
      ).toBe(false);
      expect(
        isOwnLionHookCommand(`${foreignTool} hook --host ${host} ${event}`)
      ).toBe(false);
      expect(isOwnLionHookCommand(`lion check ${foreignTool}.json`)).toBe(
        false
      );
    },
    { arbitrary: { runs: 40 } }
  );
});

describe("composable hook-runner isolation, deduplication, Antigravity spool, and SubagentStop gates", () => {
  it.effect.prop(
    "isolates advisory contributor throws, executes alwaysCommits even on error, and preserves priority ordering",
    {
      event: advisoryEventArb,
      host: hostArb,
      session: slugArb,
    },
    ({ event, host, session }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-hook-iso-"));
        try {
          const order: string[] = [];
          let commitRan = false;
          let alwaysCommitRan = false;
          const secondOkContributor: HookContributor = {
            events: [event],
            id: "second-ok",
            priority: 20,
            run: () => {
              order.push("second-ok");
              return {
                alwaysCommit: () => {
                  alwaysCommitRan = true;
                },
                commit: () => {
                  commitRan = true;
                },
                context: `advice-${session}`,
                dedupeKey: `k:${session}`,
              };
            },
          };
          const contributors: readonly HookContributor[] = [
            secondOkContributor,
            {
              events: [event],
              id: "first-throws",
              priority: 5,
              run: () => {
                order.push("first-throws");
                throw new Error("boom advisory failure");
              },
            },
          ];

          const res = await runContributors({
            contributors,
            cwd: dir,
            deadlineMs: 200,
            event,
            host,
            sessionId: session,
          });

          expect(order).toEqual(["first-throws", "second-ok"]);
          expect(res.exitCode).toBe(0);
          expect(res.outcome).not.toBe("refuse");
          expect(alwaysCommitRan).toBe(true);
          expect(commitRan).toBe(false);
          expect(res.diagnostics[0]?.status).toBe("error");
          expect(res.diagnostics[1]?.status).toBe("ok");

          // Second call in same session deduplicates k:<session>
          const second = await runContributors({
            contributors: [secondOkContributor],
            cwd: dir,
            deadlineMs: 200,
            event,
            host,
            sessionId: session,
          });
          expect(second.dedupedKeys).toContain(`k:${session}`);
          expect(second.emittedContext).toBe("");
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "spools Antigravity tool-time context to .pending and flushes atomically on PreInvocation",
    {
      note: slugArb,
      session: slugArb,
      toolEvent: Arbitrary.schema(
        Schema.Literals(["PreToolUse", "PostToolUse"])
      ),
    },
    ({ note, session, toolEvent }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-hook-agy-"));
        try {
          const toolContrib: HookContributor = {
            events: [toolEvent],
            id: "agy-tool-advice",
            priority: 10,
            run: () => ({
              context: `spool-msg:${note}`,
              dedupeKey: `agy:${note}`,
            }),
          };

          const toolRes = await runContributors({
            contributors: [toolContrib],
            cwd: dir,
            deadlineMs: 200,
            event: toolEvent,
            host: "antigravity",
            sessionId: session,
          });

          expect(toolRes.exitCode).toBe(0);
          expect(toolRes.outcome).toBe("spooled");
          expect(toolRes.emittedContext).toBe("");
          expect(toolRes.hostOutput).toEqual({});
          expect(toolRes.spooledContext).toContain(`spool-msg:${note}`);
          const spoolPath = antigravitySpoolFilePath(dir, session);
          expect(existsSync(spoolPath)).toBe(true);

          const flushRes = await runContributors({
            contributors: [],
            cwd: dir,
            deadlineMs: 200,
            event: "PreInvocation",
            host: "antigravity",
            sessionId: session,
          });

          expect(flushRes.exitCode).toBe(0);
          expect(flushRes.outcome).toBe("advised");
          expect(flushRes.emittedContext).toContain(`spool-msg:${note}`);
          expect(flushRes.hostOutput).toEqual({
            additionalContext: `spool-msg:${note}`,
          });
          expect(existsSync(spoolPath)).toBe(false);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "SubagentStop fails closed (exit 2) on enforcing failure or throw and clears on stop_hook_active or Antigravity executionNum > 0",
    {
      execNum: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
      host: hostArb,
      reasonSlug: slugArb,
    },
    ({ execNum, host, reasonSlug }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-hook-stop-"));
        try {
          const failingEnforcer: HookContributor = {
            enforces: true,
            events: ["SubagentStop"],
            id: "enforcing-boundary-gate",
            priority: 10,
            run: () => ({
              reason: `broken:${reasonSlug}`,
              refuse: true,
            }),
          };

          const throwingEnforcer: HookContributor = {
            enforces: true,
            events: ["SubagentStop"],
            id: "enforcing-throw-gate",
            priority: 10,
            run: () => {
              throw new Error(`crash:${reasonSlug}`);
            },
          };

          const refused = await runContributors({
            contributors: [failingEnforcer],
            cwd: dir,
            event: "SubagentStop",
            host,
            payload: { continuationActive: false, executionNum: 0 },
          });
          expect(refused.exitCode).toBe(2);
          expect(refused.outcome).toBe("refuse");
          expect(refused.hostOutput).toEqual({
            decision: "block",
            reason: `broken:${reasonSlug}`,
          });

          const throwRefused = await runContributors({
            contributors: [throwingEnforcer],
            cwd: dir,
            event: "SubagentStop",
            host,
          });
          expect(throwRefused.exitCode).toBe(2);
          expect(throwRefused.outcome).toBe("refuse");

          const released = await runContributors({
            contributors: [failingEnforcer],
            cwd: dir,
            event: "SubagentStop",
            host,
            payload: { stop_hook_active: true },
          });
          expect(released.exitCode).toBe(0);
          expect(released.outcome).toBe("allow");

          // Antigravity specifically derives stop_hook_active from executionNum > 0
          const agyReleased = await runContributors({
            contributors: [failingEnforcer],
            cwd: dir,
            event: "SubagentStop",
            host: "antigravity",
            payload: { continuationActive: false, executionNum: execNum },
          });
          expect(agyReleased.stopHookActive).toBe(true);
          expect(agyReleased.exitCode).toBe(0);
          expect(agyReleased.outcome).toBe("allow");

          // Timeout isolation: slow enforcing SubagentStop contributor aborts & fails closed (exit 2)
          let sawAbort = false;
          const slowEnforcer: HookContributor = {
            enforces: true,
            events: ["SubagentStop"],
            id: "slow-enforcer",
            priority: 5,
            run: (ctx) =>
              new Promise((resolveRun) => {
                ctx.signal.addEventListener("abort", () => {
                  sawAbort = true;
                  resolveRun(undefined);
                });
              }),
            timeoutMs: 15,
          };
          const timedOut = await runContributors({
            contributors: [slowEnforcer],
            cwd: dir,
            deadlineMs: 50,
            event: "SubagentStop",
            host,
          });
          expect(sawAbort).toBe(true);
          expect(timedOut.diagnostics[0]?.status).toBe("timeout");
          expect(timedOut.exitCode).toBe(2);
          expect(timedOut.outcome).toBe("refuse");
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "default PreToolUse snapshot advice reads only precomputed .lion/advice.json under 10ms and caps Codex start context at 4000 chars",
    {
      family: slugArb,
      session: slugArb,
    },
    ({ family, session }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-hook-fast-"));
        try {
          // Cold repo -> silent and fast (< 10ms)
          const cold = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: { tool_input: { file_path: "src/app.ts" } },
            sessionId: session,
          });
          expect(cold.exitCode).toBe(0);
          expect(cold.emittedContext).toBe("");
          expect(cold.diagnostics[0]?.status).toBe("ok");

          // Warm snapshot -> matches file, deduplicates on second edit
          mkdirSync(join(dir, ".lion"), { recursive: true });
          writeFileSync(
            join(dir, ".lion", "advice.json"),
            JSON.stringify({
              items: [
                {
                  family,
                  files: ["src/app.ts"],
                  message: `reuse helper from ${family}`,
                },
              ],
            }),
            "utf8"
          );

          const warm = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: { tool_input: { file_path: "src/app.ts" } },
            sessionId: session,
          });
          expect(warm.exitCode).toBe(0);
          expect(warm.emittedContext).toBe(`reuse helper from ${family}`);
          expect(warm.diagnostics[0]?.status).toBe("ok");

          // Median warm lookup stays within the 10ms PreToolUse budget without flaking on single-iteration OS jitter
          const warmSamples: number[] = [];
          for (let i = 0; i < 5; i += 1) {
            const sample = await runContributors({
              contributors: DEFAULT_CONTRIBUTORS,
              cwd: dir,
              event: "PreToolUse",
              host: "claude",
              payload: { tool_input: { file_path: "src/app.ts" } },
              persistSession: false,
            });
            expect(sample.emittedContext).toBe(`reuse helper from ${family}`);
            warmSamples.push(sample.durationMs);
          }
          warmSamples.sort((a, b) => a - b);
          expect(warmSamples[2]).toBeLessThanOrEqual(
            HOOK_PRE_TOOL_USE_BUDGET_MS
          );

          // Codex SessionStart cap <= 4000 chars even with huge contributor output
          const bigStart = await runContributors({
            contributors: [
              {
                events: ["SessionStart"],
                id: "large-context",
                priority: 1,
                run: () => ({ context: "x".repeat(12_000) }),
              },
            ],
            cwd: dir,
            event: "SessionStart",
            host: "codex",
            persistSession: false,
          });
          expect(bigStart.emittedContext.length).toBeLessThanOrEqual(
            HOOK_CODEX_CONTEXT_CHAR_LIMIT
          );
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("ownership-safe multi-host hook installation and drift checks", () => {
  it.effect.prop(
    "install -> check -> idempotent re-install -> uninstall preserves all foreign hooks and unrelated settings across all 3 hosts",
    {
      customKey: slugArb,
      foreignCmd: slugArb,
    },
    ({ customKey, foreignCmd }) =>
      Effect.promise(() => {
        const dir = mkdtempSync(join(tmpdir(), "lion-hook-install-"));
        try {
          mkdirSync(join(dir, ".claude"), { recursive: true });
          const foreignCommand = `bun run ${foreignCmd}`;
          writeFileSync(
            join(dir, ".claude", "settings.json"),
            JSON.stringify(
              {
                [customKey]: true,
                hooks: {
                  PostToolUse: [
                    {
                      hooks: [{ command: foreignCommand, type: "command" }],
                      matcher: "Write|Edit",
                    },
                  ],
                },
              },
              null,
              2
            ),
            "utf8"
          );

          const first = installHooks({
            commandPrefix: "lion",
            cwd: dir,
            hosts: ALL_HOOK_HOSTS,
          });
          expect(first.results.every((r) => r.written)).toBe(true);
          expect(first.results[0]?.preservedForeignHooks).toBe(1);

          const checked = checkHooks({
            commandPrefix: "lion",
            cwd: dir,
            hosts: ALL_HOOK_HOSTS,
          });
          expect(checked.inSync).toBe(true);

          // Idempotent re-install changes nothing
          const second = installHooks({
            commandPrefix: "lion",
            cwd: dir,
            hosts: ALL_HOOK_HOSTS,
          });
          expect(second.results.every((r) => !r.changed)).toBe(true);

          // Verify pure merge + uninstall round-trip
          const claudeRaw = JSON.parse(
            readFileSync(join(dir, ".claude", "settings.json"), "utf8")
          ) as Record<string, unknown>;
          expect(claudeRaw[customKey]).toBe(true);
          const mergedAgain = mergeHostHookSettings(
            claudeRaw,
            "claude",
            "lion"
          );
          expect(mergedAgain.preservedForeignHooks).toBe(1);

          const uninstalled = uninstallHooks({
            cwd: dir,
            hosts: ALL_HOOK_HOSTS,
          });
          expect(uninstalled.results[0]?.preservedForeignHooks).toBe(1);
          const afterClaude = JSON.parse(
            readFileSync(join(dir, ".claude", "settings.json"), "utf8")
          ) as {
            readonly hooks: Record<string, unknown>;
            readonly [k: string]: unknown;
          };
          expect(afterClaude[customKey]).toBe(true);
          expect(JSON.stringify(afterClaude.hooks)).toContain(foreignCommand);
          expect(JSON.stringify(afterClaude.hooks)).not.toContain(
            "lion hook --host claude"
          );

          const pureCleaned = uninstallHostHookSettings(claudeRaw);
          expect(pureCleaned.preservedForeignHooks).toBe(1);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
        return Promise.resolve();
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("Lion TLA+ hook behavioral model and live CLI binary contract", () => {
  it.effect.prop(
    "packages/cli/hook-protocol-tla.lion.json proves all 7 formal & TLA+ checks and CLI SubagentStop exits 2 / 0 as verified",
    {
      host: hostArb,
    },
    ({ host }) =>
      Effect.gen(function* () {
        const src = readFileSync(HOOK_TLA_PATH, "utf8");
        const program = yield* readJson(src);
        const rows = (yield* run(program, stdlib)) as readonly {
          readonly holds: boolean;
          readonly kind: string;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(rows.length).toBe(7);
        for (const row of rows) {
          expect(row.holds, `TLA+ check ${row.name} holds`).toBe(true);
          expect(row.valid, `TLA+ check ${row.name} valid`).toBe(true);
        }

        if (existsSync(CLI_BIN_PATH)) {
          const dir = mkdtempSync(join(tmpdir(), "lion-hook-bin-"));
          try {
            const failRun = spawnSync(
              "bun",
              [
                CLI_BIN_PATH,
                "hook",
                "SubagentStop",
                "--host",
                host,
                "--cwd",
                dir,
                "--payload",
                JSON.stringify({ gateFailed: true }),
              ],
              { encoding: "utf8" }
            );
            expect(failRun.status).toBe(2);
            expect(JSON.parse(failRun.stdout.trim())).toMatchObject({
              decision: "block",
            });

            const releaseRun = spawnSync(
              "bun",
              [
                CLI_BIN_PATH,
                "hook",
                "SubagentStop",
                "--host",
                host,
                "--cwd",
                dir,
                "--payload",
                JSON.stringify({ gateFailed: true, stop_hook_active: true }),
              ],
              { encoding: "utf8" }
            );
            expect(releaseRun.status).toBe(0);
            expect(JSON.parse(releaseRun.stdout.trim())).toEqual({});
          } finally {
            rmSync(dir, { force: true, recursive: true });
          }
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "v2 .lion/advice.json PreToolUse lookup stays under 10ms, enforces LCA arrow scope & 4 verified classes, suppresses canonical home/tests, and never loads TypeScript",
    {
      family: slugArb,
      session: slugArb,
    },
    ({ family, session }) =>
      Effect.promise(async () => {
        // Hook runner must never import TypeScript compiler at runtime
        const runnerSrc = readFileSync(
          join(import.meta.dirname, "../hook-runner.ts"),
          "utf8"
        );
        expect(runnerSrc).not.toContain('from "typescript"');

        const dir = mkdtempSync(join(tmpdir(), "lion-advice-v2-"));
        try {
          mkdirSync(join(dir, ".lion"), { recursive: true });
          const members = [
            `LION_TOKEN_${family}_ONE`,
            `LION_TOKEN_${family}_TWO`,
            `LION_TOKEN_${family}_THREE`,
          ];
          writeFileSync(
            join(dir, ".lion", "advice.json"),
            JSON.stringify({
              arrows: [
                {
                  commits: 2,
                  directionality: 1,
                  externalWrap: false,
                  files: 3,
                  forward: 3,
                  from: "packages/demo/src/legacy-helper",
                  reverse: 0,
                  sameSymbol: true,
                  scope: "packages/demo/src",
                  to: "packages/demo/src/modern-helper",
                },
              ],
              generatedAt: "2026-12-05T00:00:00.000Z",
              head: "abcdef123456",
              importsOf: {
                "packages/demo/src/consumer.ts": [
                  "packages/demo/src/target.ts",
                ],
              },
              items: [],
              restatements: [
                {
                  adviceClass: "hand-list",
                  bits: 42,
                  canonicalHome: "packages/demo/src/canonical.ts",
                  family: `hand-list:${family}`,
                  files: [
                    "packages/demo/src/canonical.ts",
                    "packages/demo/src/dup.ts",
                  ],
                  members,
                  message: `Mirrors [hand-list]: reuse from packages/demo/src/canonical.ts (${family})`,
                },
                {
                  adviceClass: "raw-literal",
                  bits: 99,
                  canonicalHome: "packages/demo/src/noise.ts",
                  family: `raw:${family}`,
                  files: ["packages/demo/src/noise.ts"],
                  members: ["UNVERIFIED_CLASS_SHOULD_NEVER_FIRE"],
                  message: "should never fire",
                },
              ],
              version: 2,
            }),
            "utf8"
          );

          // 1. Inside LCA scope with retired import -> fires advisory (exit 0) under 10ms
          const inScope = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: 'import { foo } from "./legacy-helper.ts";\n',
                file_path: "packages/demo/src/new-feature.ts",
              },
            },
            sessionId: `${session}-arrow`,
          });
          expect(inScope.exitCode).toBe(0);
          expect(inScope.emittedContext).toContain("modern-helper");
          expect(inScope.diagnostics[0]?.status).toBe("ok");

          // Median warm v2 snapshot lookup stays within the 10ms PreToolUse budget even under parallel CI load
          const v2ArrowSamples: number[] = [];
          for (let i = 0; i < 5; i += 1) {
            const sample = await runContributors({
              contributors: DEFAULT_CONTRIBUTORS,
              cwd: dir,
              event: "PreToolUse",
              host: "claude",
              payload: {
                tool_input: {
                  content: 'import { foo } from "./legacy-helper.ts";\n',
                  file_path: "packages/demo/src/new-feature.ts",
                },
              },
              persistSession: false,
            });
            expect(sample.emittedContext).toContain("modern-helper");
            v2ArrowSamples.push(sample.durationMs);
          }
          v2ArrowSamples.sort((a, b) => a - b);
          expect(v2ArrowSamples[2]).toBeLessThanOrEqual(
            HOOK_PRE_TOOL_USE_BUDGET_MS
          );

          // 2. Outside LCA scope -> silent
          const outScope = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: 'import { foo } from "./legacy-helper.ts";\n',
                file_path: "packages/other/src/new-feature.ts",
              },
            },
            sessionId: `${session}-out`,
          });
          expect(outScope.exitCode).toBe(0);
          expect(outScope.emittedContext).toBe("");

          // 3. Verified hand-list restatement fires on non-canonical file, deduplicates on repeat, silent on canonical home & test files
          const handListHit = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/other.ts",
              },
            },
            sessionId: `${session}-hl`,
          });
          expect(handListHit.exitCode).toBe(0);
          expect(handListHit.emittedContext).toContain(family);
          expect(handListHit.diagnostics[0]?.status).toBe("ok");

          const v2HandListSamples: number[] = [];
          for (let i = 0; i < 5; i += 1) {
            const sample = await runContributors({
              contributors: DEFAULT_CONTRIBUTORS,
              cwd: dir,
              event: "PreToolUse",
              host: "claude",
              payload: {
                tool_input: {
                  content: `const xs = ${JSON.stringify(members)};`,
                  file_path: "packages/demo/src/other.ts",
                },
              },
              persistSession: false,
            });
            expect(sample.emittedContext).toContain(family);
            v2HandListSamples.push(sample.durationMs);
          }
          v2HandListSamples.sort((a, b) => a - b);
          expect(v2HandListSamples[2]).toBeLessThanOrEqual(
            HOOK_PRE_TOOL_USE_BUDGET_MS
          );

          const handListRepeat = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/other2.ts",
              },
            },
            sessionId: `${session}-hl`,
          });
          expect(handListRepeat.exitCode).toBe(0);
          expect(handListRepeat.emittedContext).toBe("");

          const onCanonical = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/canonical.ts",
              },
            },
            sessionId: `${session}-canon`,
          });
          expect(onCanonical.emittedContext).toBe("");

          const onTestFile = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/tests/other.test.ts",
              },
            },
            sessionId: `${session}-test`,
          });
          expect(onTestFile.emittedContext).toBe("");

          // 4. Unverified raw-literal class is strictly rejected
          const unverified = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: 'const x = "UNVERIFIED_CLASS_SHOULD_NEVER_FIRE";',
                file_path: "packages/demo/src/other.ts",
              },
            },
            sessionId: `${session}-raw`,
          });
          expect(unverified.emittedContext).toBe("");

          // 5. Unsupported snapshot version -> silent
          writeFileSync(
            join(dir, ".lion", "advice.json"),
            JSON.stringify({
              items: [{ family, message: "old" }],
              version: 99,
            }),
            "utf8"
          );
          const badVer = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: { file_path: "packages/demo/src/other.ts" },
            },
            sessionId: `${session}-ver`,
          });
          expect(badVer.exitCode).toBe(0);
          expect(badVer.emittedContext).toBe("");
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
