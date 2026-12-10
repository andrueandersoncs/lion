import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  checkAndAcquireCoordLock,
  recordCoordBoardFeedMessage,
  upsertCoordSession,
} from "../../../cli/src/agent-coord-sqlite.ts";
import { installHooks } from "../../../cli/src/hook-install.ts";
import { formatBoardStatusHuman } from "../board-cli.ts";
import { collectOpsBoardFromSession } from "../ops-board.ts";
import {
  auditAntigravityHooksJson,
  collectAgentHookSchemaAtoms,
} from "../policy/agent-hook-schema.ts";
import { formatPolicyHint } from "../policy.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,12}$/))
);

describe("agent-hook-schema modular policy gate", () => {
  it.prop(
    "detects legacy Claude-style .agents/hooks.json, Write|Edit matchers, and non-worktree-safe bare commands while passing installed configs",
    {
      slug: slugArb,
    },
    ({ slug }) => {
      // 1. Legacy Claude schema in .agents/hooks.json is rejected
      const legacy = JSON.stringify({
        hooks: {
          PreToolUse: [
            {
              hooks: [
                {
                  command:
                    "bun packages/cli/dist/bin.mjs hook --host antigravity PreToolUse",
                  type: "command",
                },
              ],
              matcher: "Write|Edit",
            },
          ],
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
      });
      const legacyIssues = auditAntigravityHooksJson(legacy);
      expect(
        legacyIssues.some((i) => i.includes("legacy-claude-hooks-key"))
      ).toBe(true);
      expect(
        legacyIssues.some((i) => i.includes("missing-named-lion-hook"))
      ).toBe(true);

      // 2. Named lion hook with Claude Write|Edit matcher & nested SessionStart & bare command is rejected
      const wrongInner = JSON.stringify({
        lion: {
          PostToolUse: [
            {
              hooks: [
                {
                  command:
                    "bun packages/cli/dist/bin.mjs hook --host antigravity PostToolUse",
                  type: "command",
                },
              ],
              matcher: "Write|Edit",
            },
          ],
          PreInvocation: [
            { command: "lion hook PreInvocation", type: "command" },
          ],
          PreToolUse: [
            {
              hooks: [{ command: "lion hook PreToolUse", type: "command" }],
              matcher: "Write|Edit",
            },
          ],
          SessionStart: [
            {
              hooks: [{ command: "lion hook SessionStart", type: "command" }],
            },
          ],
          Stop: [{ command: "lion hook Stop", type: "command" }],
        },
      });
      const innerIssues = auditAntigravityHooksJson(wrongInner);
      expect(innerIssues.some((i) => i.includes("nested-non-tool-event"))).toBe(
        true
      );
      expect(innerIssues.some((i) => i.includes("claude-tool-matcher"))).toBe(
        true
      );
      expect(
        innerIssues.some((i) => i.includes("non-worktree-safe-command"))
      ).toBe(true);

      // 3. Freshly installed Claude hooks pass with 0 atoms; .agents/hooks.json is forbidden
      const dir = mkdtempSync(join(tmpdir(), `lion-hook-policy-${slug}-`));
      try {
        mkdirSync(join(dir, "packages", "cli"), { recursive: true });
        writeFileSync(
          join(dir, "packages", "cli", "package.json"),
          '{"name":"@lionlang/cli"}\n',
          "utf8"
        );
        installHooks({ cwd: dir, hosts: ["claude"] });
        const atoms = collectAgentHookSchemaAtoms(dir);
        expect(atoms).toEqual([]);

        installHooks({ cwd: dir, hosts: ["antigravity"] });
        const forbiddenAtoms = collectAgentHookSchemaAtoms(dir);
        expect(forbiddenAtoms).toContainEqual([
          "agent_hook_schema_problem",
          ["quote", ".agents/hooks.json"],
          ["quote", "forbidden"],
          [
            "quote",
            "Antigravity hooks are permanently removed; delete .agents/hooks.json",
          ],
        ]);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }

      // Live repo itself is clean and hint formats cleanly
      expect(collectAgentHookSchemaAtoms(REPOSITORY)).toEqual([]);
      expect(
        formatPolicyHint({
          detail: "schema: drift",
          kind: "agent-hook-schema-problem",
          subject: ".agents/hooks.json",
        })
      ).toContain("hook install");
    },
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "collectOpsBoardFromSession and formatBoardStatusHuman surface live interactive hook sessions from shared lion-project.sqlite",
    {
      branchSlug: slugArb,
      sessSlug: slugArb,
    },
    ({ branchSlug, sessSlug }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-ops-coord-"));
        const storePath = join(dir, "lion-project.sqlite");
        try {
          const handle = await openSharedQueueSession(REPOSITORY, storePath, {
            readOnly: false,
          });
          try {
            const agentId = `antigravity:${sessSlug}`;
            upsertCoordSession(storePath, {
              agentId,
              branch: branchSlug,
              host: "antigravity",
              intent: `Coordinating ${branchSlug}`,
              status: "active",
              worktree: branchSlug,
            });
            checkAndAcquireCoordLock(storePath, {
              agentId,
              branch: branchSlug,
              mode: "write",
              path: "specs/cli/hook-runner.lion.json",
            });
            recordCoordBoardFeedMessage(storePath, {
              author: agentId,
              body: `Started work on ${branchSlug}`,
              channel: "general",
              kind: "note",
              mentions: ["all"],
              msgId: `msg-${sessSlug}`,
            });

            const boardSnap = collectOpsBoardFromSession(
              handle.session,
              storePath
            );
            expect(boardSnap.stats.activeAgents).toBeGreaterThanOrEqual(1);
            expect(
              boardSnap.presence.some(
                (p) =>
                  p.agentId === agentId &&
                  p.channel === branchSlug &&
                  p.role === "antigravity"
              )
            ).toBe(true);

            const rendered = formatBoardStatusHuman(boardSnap);
            expect(rendered).toContain("Active agents:");
            expect(rendered).toContain(agentId);
          } finally {
            await handle.close();
          }
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
