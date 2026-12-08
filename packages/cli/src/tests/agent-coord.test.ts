import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  COORD_INTENT_MAX_CHARS,
  COORD_MAX_TTL_MS,
  COORD_MIN_TTL_MS,
  clampCoordTtlMs,
  classifyInteractiveEventPhase,
  coordLocksConflict,
  coordPathsOverlap,
  counterpartSpecOrTargetPath,
  decideCoordPreToolUse,
  isCoordSessionLive,
  parseCoordEnforceMode,
  shouldEmitCoordBriefing,
  summarizeIntentText,
} from "../agent-coord-kernel.ts";
import {
  ackCoordBoardFeedMessage,
  appendCoordAgentEvent,
  checkAndAcquireCoordLock,
  mergeCoordSessionsIntoPresence,
  readCoordAgentEvents,
  readCoordSnapshot,
  recordCoordBoardFeedMessage,
  recordCoordPostToolWriteActivity,
  recordCoordSessionCompletion,
  releaseCoordSessionLocks,
  resolveCoordBoardFeedMessage,
  upsertCoordSession,
} from "../agent-coord-sqlite.ts";
import { MONOREPO_WORKTREE_HOOK_PREFIX } from "../hook-install.ts";
import { HOOK_PRE_TOOL_USE_BUDGET_MS } from "../hook-kernel.ts";
import { DEFAULT_CONTRIBUTORS, runContributors } from "../hook-runner.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{1,12}$/))
);
const lockModeArb = Arbitrary.schema(Schema.Literals(["read", "write"]));
const enforceModeArb = Arbitrary.schema(
  Schema.Literals(["deny", "ask", "advisory"])
);
const statusArb = Arbitrary.schema(
  Schema.Literals(["active", "idle", "blocked", "offline"])
);
const ttlArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50_000, maximum: 5_000_000 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("verified agent-coord-kernel properties", () => {
  it.prop(
    "clampCoordTtlMs, session liveness, and PreToolUse conflict decisions uphold safety invariants",
    {
      enforceMode: enforceModeArb,
      hasConflict: boolArb,
      isWrite: boolArb,
      nowMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2000 }))
      ),
      expMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2000 }))
      ),
      status: statusArb,
      ttl: ttlArb,
    },
    ({ enforceMode, expMs, hasConflict, isWrite, nowMs, status, ttl }) => {
      const clamped = clampCoordTtlMs(ttl);
      expect(clamped).toBeGreaterThanOrEqual(COORD_MIN_TTL_MS);
      expect(clamped).toBeLessThanOrEqual(COORD_MAX_TTL_MS);

      const live = isCoordSessionLive(status, expMs, nowMs);
      expect(live).toBe(status !== "offline" && expMs > nowMs);

      const decision = decideCoordPreToolUse(isWrite, hasConflict, enforceMode);
      if (!(isWrite && hasConflict)) {
        expect(decision).toBe("allow");
      } else if (enforceMode === "deny") {
        expect(decision).toBe("deny");
      } else if (enforceMode === "ask") {
        expect(decision).toBe("ask");
      } else {
        expect(decision).toBe("allow");
      }

      expect(parseCoordEnforceMode("unknown")).toBe("deny");
      expect(parseCoordEnforceMode("ASK")).toBe("ask");
      expect(parseCoordEnforceMode("advisory")).toBe("advisory");
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "coordLocksConflict enforces mutual exclusion across exact paths, directory prefixes, and spec/target pairs without self-conflicts or read-read conflicts",
    {
      agentA: slugArb,
      agentB: slugArb,
      modName: slugArb,
      modeA: lockModeArb,
      modeB: lockModeArb,
      pkg: slugArb,
    },
    ({ agentA, agentB, modName, modeA, modeB, pkg }) => {
      const specPath = `specs/${pkg}/${modName}.lion.json`;
      const targetPath = `packages/${pkg}/src/${modName}.ts`;
      const dirPrefix = `specs/${pkg}/`;

      expect(counterpartSpecOrTargetPath(specPath)).toBe(targetPath);
      expect(counterpartSpecOrTargetPath(targetPath)).toBe(specPath);
      expect(coordPathsOverlap(dirPrefix, specPath)).toBe(true);
      expect(coordPathsOverlap(specPath, dirPrefix)).toBe(true);

      // Same agent never self-conflicts
      expect(
        coordLocksConflict(
          agentA,
          specPath,
          modeA,
          agentA,
          targetPath,
          modeB,
          1000,
          500
        )
      ).toBe(false);

      // Expired peer lock never conflicts
      expect(
        coordLocksConflict(
          agentA,
          specPath,
          "write",
          `${agentB}-peer`,
          specPath,
          "write",
          500,
          500
        )
      ).toBe(false);

      // Distinct agents on spec <-> target pair conflict iff at least one is write
      const peerId = `${agentB}-other`;
      expect(
        coordLocksConflict(
          agentA,
          specPath,
          modeA,
          peerId,
          targetPath,
          modeB,
          1000,
          500
        )
      ).toBe(modeA === "write" || modeB === "write");

      // Intent summarization stays single-line and bounded
      const summary = summarizeIntentText(
        `  line1\n\t${modName.repeat(30)}\r\nline2  `
      );
      expect(summary.length).toBeLessThanOrEqual(COORD_INTENT_MAX_CHARS);
      expect(summary).not.toContain("\n");
      expect(shouldEmitCoordBriefing(false, "h1", "h0", true)).toBe(false);
      expect(shouldEmitCoordBriefing(true, "h1", "h1", false)).toBe(false);
      expect(shouldEmitCoordBriefing(true, "h1", "h1", true)).toBe(true);
      expect(shouldEmitCoordBriefing(true, "h2", "h1", false)).toBe(true);
    },
    { arbitrary: { runs: 50 } }
  );
});

describe("cross-agent hook coordination lifecycle over shared SQLite DB", () => {
  it.effect.prop(
    "auto-registers presence, injects live peer & board deltas, hard-denies conflicting spec/target edits under 10ms, and releases locks on Stop",
    {
      fileStem: slugArb,
      sessA: slugArb,
      sessB: slugArb,
    },
    ({ fileStem, sessA, sessB }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-coord-e2e-"));
        const dbPath = join(dir, "shared-lion-project.sqlite");
        const prevEnv = process.env.LION_PROJECT_DB;
        const prevMode = process.env.LION_COORD_LOCK_MODE;
        try {
          process.env.LION_PROJECT_DB = dbPath;
          Reflect.deleteProperty(process.env, "LION_COORD_LOCK_MODE");
          mkdirSync(join(dir, ".lion"), { recursive: true });
          writeFileSync(join(dir, ".lion", "conventions.md"), "test", "utf8");

          const convA = `conv-a-${sessA}`;
          const convB = `conv-b-${sessB}`;
          const specRel = `specs/cli/${fileStem}.lion.json`;
          const targetRel = `packages/cli/src/${fileStem}.ts`;

          // 1. Agent A starts on Antigravity -> registers presence silently (no peers yet)
          const startA = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "SessionStart",
            host: "antigravity",
            payload: {
              conversationId: convA,
              lastUserInput: `Implementing ${fileStem} feature`,
            },
          });
          expect(startA.exitCode).toBe(0);

          // 2. Agent A edits spec -> acquires write lock cleanly without permission override
          const lockA = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "antigravity",
            payload: {
              conversationId: convA,
              toolCall: {
                args: { Path: join(dir, specRel) },
                name: "edit_file",
              },
            },
          });
          expect(lockA.exitCode).toBe(0);
          expect(lockA.preToolDecision).toBeUndefined();
          expect(lockA.hostOutput).toEqual({ decision: "allow" });

          // 3. Agent B starts on Antigravity -> automatically receives Agent A's presence + lock in injectSteps
          const startB = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "SessionStart",
            host: "antigravity",
            payload: {
              conversationId: convB,
              lastUserInput: `Auditing ${fileStem}`,
            },
          });
          expect(startB.exitCode).toBe(0);
          expect(startB.emittedContext).toContain("[Lion Peer Coordination]");
          expect(startB.emittedContext).toContain(`antigravity:${convA}`);
          expect(startB.emittedContext).toContain(specRel);
          expect(startB.hostOutput).toEqual({
            injectSteps: [
              {
                systemMessage: {
                  systemMessage: startB.emittedContext,
                },
              },
            ],
          });

          // 4. Unchanged PreInvocation for Agent B stays silent (zero context spam)
          const quietB = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreInvocation",
            host: "antigravity",
            payload: {
              conversationId: convB,
              lastUserInput: `Continuing ${fileStem}`,
            },
          });
          expect(quietB.emittedContext).toBe("");
          expect(quietB.hostOutput).toEqual({});

          // 5. Agent B attempts to edit generated TS counterpart -> hard denied on Antigravity AND Claude (exit 0)
          const denyAgy = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "antigravity",
            payload: {
              conversationId: convB,
              toolCall: {
                args: { Path: join(dir, targetRel) },
                name: "edit_file",
              },
            },
          });
          expect(denyAgy.exitCode).toBe(0);
          expect(denyAgy.preToolDecision).toBe("deny");
          expect(denyAgy.hostOutput).toMatchObject({
            decision: "deny",
          });
          expect(String(denyAgy.hostOutput.reason)).toContain(
            `antigravity:${convA}`
          );
          expect(String(denyAgy.hostOutput.reason)).toContain(
            "bun run board post"
          );

          // Claude peer also gets structured permissionDecision: "deny"
          const denyClaude = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              session_id: `claude-${sessB}`,
              tool_input: { file_path: targetRel },
              tool_name: "Edit",
            },
          });
          expect(denyClaude.exitCode).toBe(0);
          expect(denyClaude.hostOutput).toMatchObject({
            hookSpecificOutput: {
              hookEventName: "PreToolUse",
              permissionDecision: "deny",
            },
          });

          // Median warm PreToolUse lock check stays within 10ms budget
          const samples: number[] = [];
          for (let i = 0; i < 5; i += 1) {
            const s = await runContributors({
              contributors: DEFAULT_CONTRIBUTORS,
              cwd: dir,
              event: "PreToolUse",
              host: "antigravity",
              payload: {
                conversationId: convA,
                toolCall: {
                  args: { Path: join(dir, specRel) },
                  name: "edit_file",
                },
              },
              persistSession: false,
            });
            expect(s.preToolDecision).toBeUndefined();
            samples.push(s.durationMs);
          }
          samples.sort((a, b) => a - b);
          expect(samples[2]).toBeLessThanOrEqual(HOOK_PRE_TOOL_USE_BUDGET_MS);

          // 6. Agent A posts a board message mentioning Agent B -> Agent B sees it immediately on next PreInvocation
          const msgId = `msg-${fileStem}`;
          recordCoordBoardFeedMessage(dbPath, {
            author: `antigravity:${convA}`,
            body: `Handing off ${fileStem} to you`,
            channel: "general",
            kind: "handoff",
            mentions: [`antigravity:${convB}`],
            msgId,
          });
          const msgDeltaB = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreInvocation",
            host: "antigravity",
            payload: { conversationId: convB },
          });
          expect(msgDeltaB.emittedContext).toContain(msgId);
          expect(msgDeltaB.emittedContext).toContain(
            `Handing off ${fileStem} to you`
          );

          // Ack + resolve clears urgent message
          ackCoordBoardFeedMessage(dbPath, msgId, `antigravity:${convB}`);
          resolveCoordBoardFeedMessage(dbPath, msgId);

          // 7. Agent A stops -> releases write lock -> Agent B edit now allowed
          const stopA = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "Stop",
            host: "antigravity",
            payload: { conversationId: convA },
          });
          expect(stopA.exitCode).toBe(0);

          const allowB = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "antigravity",
            payload: {
              conversationId: convB,
              toolCall: {
                args: { Path: join(dir, targetRel) },
                name: "edit_file",
              },
            },
          });
          expect(allowB.preToolDecision).toBeUndefined();
          expect(allowB.hostOutput).toEqual({ decision: "allow" });

          // 8. Unified presence merger combines live coord sessions with board presence cleanly
          upsertCoordSession(dbPath, {
            agentId: "worker:worker-1",
            branch: "worker/test-e1",
            host: "worker",
            intent: `Running ${fileStem}`,
            status: "active",
            taskId: `task-${fileStem}`,
            worktree: "wt-1",
          });
          const snap = readCoordSnapshot(dbPath);
          const merged = mergeCoordSessionsIntoPresence([], snap.sessions);
          expect(merged.activeAgents).toBeGreaterThanOrEqual(2);
          expect(
            merged.presence.some((p) => p.agentId === "worker:worker-1")
          ).toBe(true);

          // Direct lock release helper clears session locks cleanly
          checkAndAcquireCoordLock(dbPath, {
            agentId: "worker:worker-1",
            branch: "worker/test-e1",
            mode: "write",
            path: "packages/metrics/src/other.ts",
          });
          releaseCoordSessionLocks(dbPath, "worker:worker-1", "offline");
          const afterRelease = readCoordSnapshot(dbPath);
          expect(
            afterRelease.locks.some((l) => l.agentId === "worker:worker-1")
          ).toBe(false);
        } finally {
          if (prevEnv === undefined) {
            Reflect.deleteProperty(process.env, "LION_PROJECT_DB");
          } else {
            process.env.LION_PROJECT_DB = prevEnv;
          }
          if (prevMode === undefined) {
            Reflect.deleteProperty(process.env, "LION_COORD_LOCK_MODE");
          } else {
            process.env.LION_COORD_LOCK_MODE = prevMode;
          }
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "classifyInteractiveEventPhase never attributes PreToolUse pre-tool wait gaps to a tool name and preserves PostToolUse tool attribution",
    {
      eventKind: Arbitrary.schema(
        Schema.Literals([
          "PreToolUse",
          "PostToolUse",
          "PreInvocation",
          "SessionStart",
          "Stop",
          "",
        ])
      ),
      relPath: slugArb,
      toolName: Arbitrary.schema(
        Schema.Literals(["write_file", "edit_file", "run_command", ""])
      ),
    },
    ({ eventKind, relPath, toolName }) => {
      const pathOrTool = toolName.length > 0 ? `${toolName}:${relPath}.ts` : "";
      const phase = classifyInteractiveEventPhase(eventKind, pathOrTool);
      if (eventKind === "PreToolUse") {
        expect(phase).toBe("turn");
      } else if (toolName.length > 0) {
        expect(phase).toBe(toolName);
      } else if (eventKind.length > 0) {
        expect(phase).toBe(eventKind);
      } else {
        expect(phase).toBe("turn");
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "write_file interactive attribution separates pre-tool turn latency from PreToolUse->PostToolUse execution, atomic PostToolUse preserves peer lock safety, and fast-path hook prefix avoids git forks",
    {
      fileStem: slugArb,
      preGapMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 5000, maximum: 90_000 }))
      ),
      writeMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 500 }))
      ),
    },
    ({ fileStem, preGapMs, writeMs }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-write-file-speed-"));
        const dbPath = join(dir, "lion-project.sqlite");
        const prevEnv = process.env.LION_PROJECT_DB;
        try {
          process.env.LION_PROJECT_DB = dbPath;
          mkdirSync(join(dir, ".lion"), { recursive: true });
          const agentId = `antigravity:sess-${fileStem}`;
          const t0 = 1_700_000_000_000;

          upsertCoordSession(dbPath, {
            agentId,
            branch: "main",
            host: "antigravity",
            nowMs: t0,
            status: "active",
            worktree: "wt",
          });
          appendCoordAgentEvent(dbPath, {
            agentId,
            branch: "main",
            eventKind: "PreInvocation",
            host: "antigravity",
            pathOrTool: "",
            recordedAtMs: t0 + 100,
          });
          appendCoordAgentEvent(dbPath, {
            agentId,
            branch: "main",
            eventKind: "PreToolUse",
            host: "antigravity",
            pathOrTool: `write_file:packages/cli/src/${fileStem}.ts`,
            recordedAtMs: t0 + 100 + preGapMs,
          });
          appendCoordAgentEvent(dbPath, {
            agentId,
            branch: "main",
            eventKind: "PostToolUse",
            host: "antigravity",
            pathOrTool: `write_file:packages/cli/src/${fileStem}.ts`,
            recordedAtMs: t0 + 100 + preGapMs + writeMs,
          });

          const comp = recordCoordSessionCompletion(dbPath, {
            branch: "main",
            completedAtMs: t0 + 100 + preGapMs + writeMs + 20,
            sessionId: agentId,
            sessionKind: "interactive_session",
            startedAtMs: t0,
          });
          expect(comp).toBeDefined();
          // Pre-tool wait belongs to turn, NEVER misattributed to write_file
          expect(comp?.slowestLoop).toBe("interactive_session");
          expect(comp?.slowestPhase).toBe("turn");
          expect(comp?.slowestDurationMs).toBe(preGapMs);

          // When write_file itself is slower than the pre-tool turn wait, write_file IS selected with exact PreToolUse->PostToolUse duration
          const slowAgentId = `antigravity:slow-${fileStem}`;
          upsertCoordSession(dbPath, {
            agentId: slowAgentId,
            branch: "main",
            host: "antigravity",
            nowMs: t0,
            status: "active",
            worktree: "wt",
          });
          appendCoordAgentEvent(dbPath, {
            agentId: slowAgentId,
            branch: "main",
            eventKind: "PreToolUse",
            host: "antigravity",
            pathOrTool: `write_file:packages/cli/src/${fileStem}.ts`,
            recordedAtMs: t0 + 50,
          });
          appendCoordAgentEvent(dbPath, {
            agentId: slowAgentId,
            branch: "main",
            eventKind: "PostToolUse",
            host: "antigravity",
            pathOrTool: `write_file:packages/cli/src/${fileStem}.ts`,
            recordedAtMs: t0 + 50 + writeMs + 2000,
          });
          const slowComp = recordCoordSessionCompletion(dbPath, {
            branch: "main",
            completedAtMs: t0 + 50 + writeMs + 2010,
            sessionId: slowAgentId,
            sessionKind: "interactive_session",
            startedAtMs: t0,
          });
          expect(slowComp?.slowestPhase).toBe("write_file");
          expect(slowComp?.slowestDurationMs).toBe(writeMs + 2000);

          // Single-transaction PostToolUse activity refreshes heartbeat + lock and respects peer locks
          const lockPath = `packages/cli/src/${fileStem}.ts`;
          recordCoordPostToolWriteActivity(
            dbPath,
            {
              agentId,
              branch: "main",
              host: "antigravity",
              nowMs: t0 + 5000,
              status: "active",
              worktree: "wt",
            },
            {
              acquireOnFree: true,
              agentId,
              branch: "main",
              mode: "write",
              nowMs: t0 + 5000,
              path: lockPath,
            }
          );
          const snapAfter = readCoordSnapshot(dbPath, t0 + 5001);
          expect(
            snapAfter.locks.some(
              (l) => l.agentId === agentId && l.path === lockPath
            )
          ).toBe(true);
          // Peer attempting PostToolUse write activity on locked path does not steal lock
          recordCoordPostToolWriteActivity(
            dbPath,
            {
              agentId: slowAgentId,
              branch: "main",
              host: "antigravity",
              nowMs: t0 + 5002,
              status: "active",
              worktree: "wt",
            },
            {
              acquireOnFree: true,
              agentId: slowAgentId,
              branch: "main",
              mode: "write",
              nowMs: t0 + 5002,
              path: lockPath,
            }
          );
          const snapPeer = readCoordSnapshot(dbPath, t0 + 5003);
          expect(
            snapPeer.locks.some(
              (l) => l.agentId === slowAgentId && l.path === lockPath
            )
          ).toBe(false);

          // Warm PreToolUse + PostToolUse on write_file complete with zero contributor timeouts and log events
          const preRes = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "antigravity",
            payload: {
              conversationId: `conv-${fileStem}`,
              toolCall: {
                args: {
                  Content: "const ok = true;\n",
                  Path: join(dir, `packages/cli/src/new-${fileStem}.ts`),
                },
                name: "write_file",
              },
            },
            persistSession: false,
          });
          expect(preRes.exitCode).toBe(0);
          expect(preRes.diagnostics.every((d) => d.status === "ok")).toBe(true);
          expect(
            readCoordAgentEvents(dbPath, 20).some(
              (e) =>
                e.eventKind === "PreToolUse" &&
                e.pathOrTool.startsWith("write_file:")
            )
          ).toBe(true);

          // Fast-path hook prefix checks local dist/hook.mjs before invoking git rev-parse
          expect(MONOREPO_WORKTREE_HOOK_PREFIX).toContain(
            "if [ -f packages/cli/dist/hook.mjs ]; then exec bun packages/cli/dist/hook.mjs"
          );
        } finally {
          if (prevEnv === undefined) {
            Reflect.deleteProperty(process.env, "LION_PROJECT_DB");
          } else {
            process.env.LION_PROJECT_DB = prevEnv;
          }
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
