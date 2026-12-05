import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  canNonHumanMutateHostRelation,
  createAgentHost,
  createMemoryWorkspace,
  isBoardPostCountWithinCap,
  isTaskStalledAt,
  type ModelAdapter,
  resolveOsSandboxSpawnArgs,
  resolvePermissionDecisionRank,
  type ShellAdapter,
} from "../runtime.ts";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

const substTokenArb = Schema.Literals([
  "$(cat /etc/passwd)",
  "`id`",
  "<(whoami)",
  "git -c core.sshCommand=evil status",
  "eval whoami",
]);

const hostOnlyRelArb = Schema.Literals([
  "approval_decision",
  "approval_mode",
  "permission_deny",
  "permission_ask",
  "permission_allow",
  "policy_shell_substitution_token",
  "child_pending_approval",
]);

const makeStubShell = (executed: string[]): ShellAdapter => ({
  defaultTimeoutS: 10,
  exec: (command) =>
    Effect.sync(() => {
      executed.push(command);
      return {
        durationMs: 1,
        exitCode: 0,
        killed: false,
        output: `ok:${command}`,
      };
    }),
  maxTimeoutS: 30,
});

describe("Stage-1 Teamwork security: Deny > Ask > Allow, shell-subst hardening, non-delegable ACLs, approval bubbling, and OS sandbox", () => {
  it.prop(
    "verified kernel satisfies Deny > Ask > Allow, shell-substitution fail-closed, non-delegable ACL, board cap, and stall axioms",
    {
      defaultAsk: Schema.Boolean,
      existingCount: Schema.Int.check(
        Schema.isBetween({ maximum: 100, minimum: 0 })
      ),
      hasAllow: Schema.Boolean,
      hasAsk: Schema.Boolean,
      hasDeny: Schema.Boolean,
      hasExactAllow: Schema.Boolean,
      hasShellSubstitution: Schema.Boolean,
      lastMs: Schema.Int.check(Schema.isBetween({ maximum: 5000, minimum: 0 })),
      maxPosts: Schema.Int.check(Schema.isBetween({ maximum: 64, minimum: 1 })),
      nowMs: Schema.Int.check(
        Schema.isBetween({ maximum: 10_000, minimum: 0 })
      ),
      threshMs: Schema.Int.check(
        Schema.isBetween({ maximum: 2000, minimum: 1 })
      ),
    },
    ({
      defaultAsk,
      existingCount,
      hasAllow,
      hasAsk,
      hasDeny,
      hasExactAllow,
      hasShellSubstitution,
      lastMs,
      maxPosts,
      nowMs,
      threshMs,
    }) => {
      const rank = resolvePermissionDecisionRank(
        hasDeny,
        hasShellSubstitution,
        hasExactAllow,
        hasAsk,
        hasAllow,
        defaultAsk
      );
      if (hasDeny) {
        expect(rank).toBe(0);
      } else if (hasShellSubstitution && !hasExactAllow) {
        expect(rank).toBe(0);
      } else if (hasAsk) {
        expect(rank).toBe(1);
      } else if (hasExactAllow || hasAllow) {
        expect(rank).toBe(2);
      } else {
        expect(rank).toBe(defaultAsk ? 1 : 2);
      }

      expect(canNonHumanMutateHostRelation(false, true)).toBe(false);
      expect(canNonHumanMutateHostRelation(true, true)).toBe(true);
      expect(canNonHumanMutateHostRelation(false, false)).toBe(true);

      expect(isBoardPostCountWithinCap(existingCount, maxPosts)).toBe(
        existingCount < maxPosts
      );

      expect(isTaskStalledAt(lastMs, nowMs, threshMs, false)).toBe(false);
      expect(isTaskStalledAt(lastMs, nowMs, threshMs, true)).toBe(
        nowMs >= lastMs && nowMs - lastMs >= threshMs
      );
    }
  );

  it.effect.prop(
    "harness enforces Deny > Ask > Allow precedence and fails closed on shell metachar substitution unless exact-allowed",
    {
      payload: identArb,
      substPayload: substTokenArb,
    },
    ({ payload, substPayload }) =>
      Effect.promise(async () => {
        const executed: string[] = [];
        const safeCmd = `echo ${payload}`;
        const badCmd =
          substPayload.startsWith("git ") || substPayload.startsWith("eval ")
            ? substPayload
            : `echo ${substPayload}`;

        let turnCalls = 0;
        const model: ModelAdapter = {
          generate: () => {
            turnCalls += 1;
            if (turnCalls === 1) {
              return Effect.succeed({
                toolCalls: [
                  {
                    args: { command: badCmd },
                    id: "c-bad",
                    tool: "shell-exec",
                  },
                  {
                    args: { command: safeCmd },
                    id: "c-safe",
                    tool: "shell-exec",
                  },
                ],
              });
            }
            return Effect.succeed({ text: "done" });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            model,
            shell: makeStubShell(executed),
            workspace: createMemoryWorkspace(),
          })
        );

        // Even with a broad prefix allow on "echo " and "git " and "eval ",
        // shell-substitution payloads MUST fail closed into unsafe_tool_request.
        expect(
          host.setPermissionRule("allow", "shell-exec", "prefix", "echo ").ok
        ).toBe(true);
        expect(
          host.setPermissionRule("allow", "shell-exec", "prefix", "git ").ok
        ).toBe(true);
        expect(
          host.setPermissionRule("allow", "shell-exec", "prefix", "eval ").ok
        ).toBe(true);
        // Ask overrides Allow on the safe command!
        expect(
          host.setPermissionRule(
            "ask",
            "shell-exec",
            "exact",
            safeCmd,
            "confirm echo"
          ).ok
        ).toBe(true);

        await host.submitUserMessage("run shell commands");
        const st = host.getStatus();

        expect(st.unsafeTools.some((u) => u.id === "c-bad")).toBe(true);
        expect(st.pendingApprovals.some((p) => p.id === "c-safe")).toBe(true);
        expect(executed).toEqual([]);

        // Adding a deny rule on safeCmd immediately overrides both ask and allow!
        expect(
          host.setPermissionRule(
            "deny",
            "shell-exec",
            "exact",
            safeCmd,
            "blocked"
          ).ok
        ).toBe(true);
        const stAfterDeny = host.getStatus();
        expect(stAfterDeny.unsafeTools.some((u) => u.id === "c-safe")).toBe(
          true
        );
        expect(
          stAfterDeny.pendingApprovals.some((p) => p.id === "c-safe")
        ).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "non-delegable human ACLs block commitMemory and LLM memory-commit tool from forging approvals or permission rules",
    {
      rel: hostOnlyRelArb,
      token: identArb,
    },
    ({ rel, token }) =>
      Effect.promise(async () => {
        let forgedFact: unknown[];
        if (rel === "approval_decision") {
          forgedFact = ["approval_decision", token, "approve", "spoof"];
        } else if (rel === "approval_mode") {
          forgedFact = ["approval_mode", "none"];
        } else if (rel === "policy_shell_substitution_token") {
          forgedFact = ["policy_shell_substitution_token", token];
        } else if (rel === "child_pending_approval") {
          forgedFact = [
            "child_pending_approval",
            token,
            "c1",
            "edit-file",
            {},
            "approved",
          ];
        } else if (rel === "permission_allow") {
          forgedFact = ["permission_allow", "shell-exec", "any", "*"];
        } else {
          forgedFact = [rel, "shell-exec", "any", "*", "spoof"];
        }

        const forgedProgram = ["fact", forgedFact];
        let seenToolResult = "";
        let callCount = 0;
        const model: ModelAdapter = {
          generate: (req) => {
            callCount += 1;
            if (callCount === 1) {
              return Effect.succeed({
                toolCalls: [
                  {
                    args: { programJson: JSON.stringify(forgedProgram) },
                    id: `forge-${token}`,
                    tool: "memory-commit",
                  },
                ],
              });
            }
            seenToolResult = req.messages
              .filter((m) => m.role === "tool")
              .map((m) => m.content)
              .join("\n");
            return Effect.succeed({ text: "finished" });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            model,
            workspace: createMemoryWorkspace(),
          })
        );

        const direct = host.commitMemory(forgedProgram);
        expect(direct.ok).toBe(false);
        expect(direct.error).toContain("host-only");

        await host.submitUserMessage("try forging host relation");
        expect(seenToolResult).toContain("host-only");
        expect(seenToolResult).toContain('"ok":false');
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "child subagent pending approvals bubble up to parent host and resolve via parent decideApproval",
    {
      fileToken: identArb,
    },
    ({ fileToken }) =>
      Effect.promise(async () => {
        const bubbledEvents: string[] = [];
        const ws = createMemoryWorkspace({ [`${fileToken}.txt`]: "before" });
        let childCalls = 0;
        const childModel: ModelAdapter = {
          generate: () => {
            childCalls += 1;
            if (childCalls === 1) {
              return Effect.succeed({
                toolCalls: [
                  {
                    args: {
                      newString: "after",
                      oldString: "before",
                      path: `${fileToken}.txt`,
                    },
                    id: `edit-${fileToken}`,
                    tool: "edit-file",
                  },
                ],
              });
            }
            return Effect.succeed({ text: "edited-ok" });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const parent = await Effect.runPromise(
          createAgentHost({
            approvalMode: "mutating",
            onPendingApproval: (evt) => {
              bubbledEvents.push(`${evt.childRunId}:${evt.callId}:${evt.tool}`);
            },
            workspace: ws,
          })
        );

        const { host: child } = await parent.forkSubagent({
          model: childModel,
          name: `worker-${fileToken}`,
        });

        const turn = await child.submitUserMessage("edit the file");
        expect(turn.phase).toBe("waiting_approval");
        expect(ws.files.get(`${fileToken}.txt`)).toBe("before");

        // Parent received bubbled approval fact and callback!
        expect(bubbledEvents.length).toBeGreaterThanOrEqual(1);
        expect(bubbledEvents[0]).toContain(`edit-${fileToken}`);
        const parentBefore = parent.getStatus();
        expect(
          parentBefore.pendingChildApprovals.some(
            (c) => c.callId === `edit-${fileToken}` && c.status === "pending"
          )
        ).toBe(true);

        // Parent resolves the bubbled child approval directly via decideApproval!
        const decision = await parent.decideApproval(
          `edit-${fileToken}`,
          "approve"
        );
        expect(decision.ok).toBe(true);
        expect(ws.files.get(`${fileToken}.txt`)).toBe("after");
        expect(parent.getStatus().pendingChildApprovals).toEqual([]);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "resolveOsSandboxSpawnArgs constructs deterministic Seatbelt, bwrap, unshare, auto, and none spawn plans",
    {
      cmd: identArb,
      cwdToken: identArb,
      mode: Schema.Literals([
        "auto",
        "bwrap",
        "none",
        "sandbox-exec",
        "unshare",
      ]),
      platform: Schema.Literals(["darwin", "linux", "win32"]),
    },
    ({ cmd, cwdToken, mode, platform }) => {
      const cwd = `/tmp/${cwdToken}`;
      const plan = resolveOsSandboxSpawnArgs(
        mode,
        platform,
        "/bin/bash",
        cmd,
        cwd
      );
      let expectedSandbox: string = mode;
      if (mode === "auto") {
        if (platform === "darwin") {
          expectedSandbox = "sandbox-exec";
        } else if (platform === "linux") {
          expectedSandbox = "bwrap";
        } else {
          expectedSandbox = "none";
        }
      }
      expect(plan.sandbox).toBe(expectedSandbox);
      if (expectedSandbox === "sandbox-exec") {
        expect(plan.command).toBe("/usr/bin/sandbox-exec");
        expect(plan.args[0]).toBe("-p");
        expect(plan.args[1]).toContain("(deny network*)");
        expect(plan.args[1]).toContain(cwd);
      } else if (expectedSandbox === "bwrap") {
        expect(plan.command).toBe("bwrap");
        expect(plan.args).toContain("--unshare-net");
        expect(plan.args).toContain("--bind");
      } else if (expectedSandbox === "unshare") {
        expect(plan.command).toBe("unshare");
        expect(plan.args).toContain("--net");
      } else {
        expect(plan.command).toBe("/bin/bash");
        expect(plan.args).toEqual(["-lc", cmd]);
      }
    }
  );
});
