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
  readTraceFilePath,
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
          expect(toolRes.hostOutput).toEqual(
            toolEvent === "PreToolUse" ? { decision: "allow" } : {}
          );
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
            injectSteps: [
              {
                systemMessage: {
                  systemMessage: `spool-msg:${note}`,
                },
              },
            ],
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

          mkdirSync(join(dir, ".agents"), { recursive: true });
          writeFileSync(
            join(dir, ".agents", "hooks.json"),
            JSON.stringify(
              {
                customAudit: {
                  Stop: [{ command: foreignCommand, type: "command" }],
                },
                hooks: {
                  SessionStart: [
                    {
                      hooks: [
                        {
                          command:
                            "bun packages/cli/dist/bin.mjs hook --host antigravity SessionStart",
                          type: "command",
                        },
                      ],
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
          expect(first.results[2]?.preservedForeignHooks).toBe(1);

          // Antigravity hooks.json uses native named `lion` schema, removes legacy Lion-only `hooks`, and keeps user's `customAudit`
          const agyInstalled = JSON.parse(
            readFileSync(join(dir, ".agents", "hooks.json"), "utf8")
          ) as Record<string, unknown>;
          expect(agyInstalled.hooks).toBeUndefined();
          expect(agyInstalled.customAudit).toEqual({
            Stop: [{ command: foreignCommand, type: "command" }],
          });
          const lionAgy = agyInstalled.lion as Record<string, unknown[]>;
          expect(Array.isArray(lionAgy.SessionStart)).toBe(true);
          expect(
            (lionAgy.SessionStart?.[0] as Record<string, unknown> | undefined)
              ?.hooks
          ).toBeUndefined();
          expect(
            (lionAgy.PreToolUse?.[0] as Record<string, unknown> | undefined)
              ?.matcher
          ).toContain("edit_file");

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
    "packages/cli/hook-protocol-tla.lion.json proves all 11 formal & TLA+ checks and CLI SubagentStop exits 2 / 0 as verified",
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
        expect(rows.length).toBe(11);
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
    "SessionStart injects budgeted .lion/lexicon.json with project silencing and PostToolUse appends confined read traces to .lion/cache/traces/",
    {
      host: hostArb,
      readTool: Schema.Literals(["Read", "read_file", "view_file"]),
    },
    ({ host, readTool }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-hook-lexicon-trace-"));
        try {
          mkdirSync(join(dir, ".lion"), { recursive: true });
          writeFileSync(
            join(dir, ".lion", "lexicon.json"),
            JSON.stringify({
              terms: [
                {
                  definition: "Project-owned canonical settled concept",
                  lastNamedAt: 200,
                  name: "ReachMap",
                  protected: true,
                  rejected: ["legacyMap"],
                },
              ],
              toolDefaults: [
                {
                  definition:
                    "Verbose tool default that must stay silenced when project terms exist",
                  lastNamedAt: 50,
                  name: "ToolNoise",
                },
              ],
            })
          );

          const startRes = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "SessionStart",
            host,
            persistSession: true,
            sessionId: "lex-trace-sess",
          });
          expect(startRes.exitCode).toBe(0);
          expect(startRes.emittedContext).toContain("Project Lexicon:");
          expect(startRes.emittedContext).toContain("ReachMap");
          expect(startRes.emittedContext).not.toContain("ToolNoise");
          expect(startRes.emittedContext.length).toBeLessThanOrEqual(
            effectiveContextCharLimit(host, 2000)
          );

          // Confined file read appends to gitignored .lion/cache/traces/
          const readRes = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PostToolUse",
            host,
            payload: {
              file_path: "packages/metrics/src/vocabulary.ts",
              tool_name: readTool,
            },
            persistSession: true,
            sessionId: "lex-trace-sess",
          });
          expect(readRes.exitCode).toBe(0);
          const traceFile = readTraceFilePath(dir, "lex-trace-sess");
          expect(existsSync(traceFile)).toBe(true);
          const lines = readFileSync(traceFile, "utf8").trim().split("\n");
          expect(lines.length).toBe(1);
          expect(JSON.parse(lines[0] ?? "{}")).toMatchObject({
            kind: "read",
            path: "packages/metrics/src/vocabulary.ts",
            sessionId: "lex-trace-sess",
          });

          // Escaping path is never recorded
          await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PostToolUse",
            host,
            payload: {
              file_path: "../../etc/passwd",
              tool_name: readTool,
            },
            persistSession: true,
            sessionId: "lex-trace-sess",
          });
          const afterEscapeLines = readFileSync(traceFile, "utf8")
            .trim()
            .split("\n");
          expect(afterEscapeLines.length).toBe(1);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
