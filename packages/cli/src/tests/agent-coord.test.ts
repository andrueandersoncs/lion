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
  checkAndAcquireCoordLock,
  mergeCoordSessionsIntoPresence,
  readCoordPolicyFires,
  readCoordSnapshot,
  recordCoordBoardFeedMessage,
  recordCoordPolicyRun,
  releaseCoordSessionLocks,
  resolveCoordBoardFeedMessage,
  upsertCoordSession,
} from "../agent-coord-sqlite.ts";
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
    "the policy fire ledger counts every run under * and each kind once per run that reported it, however often the run repeats it",
    {
      runs: Arbitrary.schema(
        Schema.Array(
          Schema.Array(Schema.Literals(["kind-a", "kind-b", "kind-c"]))
        )
      ),
    },
    ({ runs }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-policy-fires-"));
      try {
        const dbPath = join(dir, "fires.sqlite");
        for (const [i, kinds] of runs.entries()) {
          recordCoordPolicyRun(dbPath, kinds, 1000 + i);
        }
        const ledger = new Map(
          readCoordPolicyFires(dbPath).map((r) => [r.kind, r])
        );
        expect(ledger.get("*")?.fires ?? 0).toBe(runs.length);
        for (const kind of ["kind-a", "kind-b", "kind-c"]) {
          const expected = runs.filter((r) => r.includes(kind as never)).length;
          expect(ledger.get(kind)?.fires ?? 0).toBe(expected);
          if (expected > 0) {
            const first = runs.findIndex((r) => r.includes(kind as never));
            expect(ledger.get(kind)?.firstFiredMs).toBe(1000 + first);
          }
        }
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );
});
