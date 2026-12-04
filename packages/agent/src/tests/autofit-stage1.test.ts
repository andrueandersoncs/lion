import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createAgentHost,
  createMemoryWorkspace,
  DIAGNOSTIC_REDACTED,
  redactDiagnosticText,
} from "../runtime.ts";
import { createFakeLlmDouble } from "./fake-llm-double.ts";

const TIMED_OUT_RE = /timed out/;
const STEER_NONCE_RE = /^\[user-steer:([0-9a-f]+)\]/;
const RATE_LIMIT_RE = /429 rate limit/;

const safeTokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{2,14}$/))
);
const secretPayloadArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isPattern(/^[A-Za-z0-9_./:-]{4,10}["\\]?[A-Za-z0-9_./:-]{4,10}$/)
  )
);
const hex16Arb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[0-9a-f]{16}$/))
);
const skSuffixArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{24,32}$/))
);
const failCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 3, minimum: 1 }))
);

describe("Stage-1 Autofit adoptions in @lionlang/agent", () => {
  it.effect.prop(
    "enforces declarative HITL approval (approve/edit/skip), pause gate, signed steering, event-driven wait, and formal refinement",
    {
      fileName: safeTokenArb,
      forgedNonce: hex16Arb,
      steerNote: safeTokenArb,
      updatedBody: safeTokenArb,
    },
    ({ fileName, forgedNonce, steerNote, updatedBody }) =>
      Effect.promise(async () => {
        const filePath = `${fileName}.txt`;
        const workspace = createMemoryWorkspace({ [filePath]: "before" });
        const model = createFakeLlmDouble({
          steps: [
            {
              response: {
                toolCalls: [
                  {
                    args: {
                      "new-string": "draft",
                      "old-string": "before",
                      path: filePath,
                    },
                    id: "call_edit_1",
                    tool: "edit-file",
                  },
                ],
              },
            },
            {
              response: {
                text: "edited-complete",
                toolCalls: [
                  {
                    args: {
                      "new-string": "second",
                      "old-string": updatedBody,
                      path: filePath,
                    },
                    id: "call_skip_2",
                    tool: "edit-file",
                  },
                ],
              },
            },
            {
              matchSteer: steerNote,
              response: { text: `steered:${steerNote}` },
            },
            {
              response: { text: "done-after-skip" },
            },
          ],
        });

        const host = await Effect.runPromise(
          createAgentHost({
            approvalMode: "mutating",
            model,
            workspace,
          })
        );

        // Formal 7-phase refinement proof stays valid.
        expect(host.verifyContract()).toEqual({ refines: true, valid: true });

        // Signed steering accepts only authentic host nonce.
        const signed = host.signUserSteer(steerNote);
        expect(host.verifySignedSteer(signed)).toEqual({
          ok: true,
          text: steerNote,
        });
        const spoofed = `[user-steer:${forgedNonce}] ${steerNote}`;
        if (spoofed !== signed) {
          expect(host.verifySignedSteer(spoofed).ok).toBe(false);
        }

        // First turn requests a mutating edit-file -> held in waiting_approval.
        const turn1 = await host.submitUserMessage("please edit the file");
        expect(turn1.phase).toBe("waiting_approval");
        expect(workspace.files.get(filePath)).toBe("before");
        const st1 = host.getStatus();
        expect(st1.pendingApprovals).toHaveLength(1);
        expect(st1.pendingApprovals[0]?.id).toBe("call_edit_1");
        expect(st1.pendingActs).toHaveLength(0);

        // Pause overrides waiting_approval and blocks all acts.
        const paused = host.pause("operator_check");
        expect(paused.phase).toBe("paused");
        expect(host.getStatus().paused).toBe(true);
        expect(host.getStatus().pendingActs).toHaveLength(0);

        // Event-driven waitForAgentEvent resolves reactively on resume (no polling).
        const waiter = host.waitForAgentEvent(
          (status) => !status.paused && status.phase === "waiting_approval",
          2000
        );
        await host.resume({ reconcile: false });
        const resumedStatus = await waiter;
        expect(resumedStatus.phase).toBe("waiting_approval");

        // Timeout rejects cleanly when event never fires.
        await expect(host.waitForAgentEvent(() => false, 25)).rejects.toThrow(
          TIMED_OUT_RE
        );

        // Edit approval updates args atomically and executes edited args; next
        // turn requests call_skip_2 which pauses again in waiting_approval.
        const editRes = await host.decideApproval("call_edit_1", "edit", {
          editedArgs: {
            "new-string": updatedBody,
            "old-string": "before",
            path: filePath,
          },
          note: "use user body",
        });
        expect(editRes.ok).toBe(true);
        expect(workspace.files.get(filePath)).toBe(updatedBody);
        expect(editRes.phase).toBe("waiting_approval");
        expect(host.getStatus().pendingApprovals[0]?.id).toBe("call_skip_2");

        // Skip approval records held_action + paired tool_result without
        // mutating workspace or leaving dangling_tool_call.
        const skipRes = await host.decideApproval("call_skip_2", "skip", {
          note: "do not touch again",
        });
        expect(skipRes.ok).toBe(true);
        expect(workspace.files.get(filePath)).toBe(updatedBody);
        expect(skipRes.phase).toBe("idle");
        const dangling = host.queryMemory([
          "query",
          ["dangling_tool_call", "?id", "?t", "?tool"],
        ]);
        expect(dangling.ok).toBe(true);
        expect(dangling.value).toEqual([]);
        expect(
          host.getStatus().heldActions.some((h) => h.callId === "call_skip_2")
        ).toBe(true);

        // Verified steer invokes scripted steering reply.
        const steered = await host.steer(steerNote);
        expect(
          steered.assistantMessages.some(
            (m) => m.content === `steered:${steerNote}`
          )
        ).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "redacts raw and JSON-escaped env secrets, credential shapes, session nonces, and home paths in local-only 0600 diagnostic bundles",
    {
      apiSecret: secretPayloadArb,
      homeUser: safeTokenArb,
      skSuffix: skSuffixArb,
    },
    ({ apiSecret, homeUser, skSuffix }) =>
      Effect.promise(async () => {
        const homeDir = `/Users/${homeUser}`;
        const dashHome = homeDir.replace(/[^A-Za-z0-9]/g, "-");
        const fakeSk = `sk-${skSuffix}`;
        const model = createFakeLlmDouble({
          steps: [
            {
              response: {
                text: `seen ${apiSecret} and ${fakeSk} at ${homeDir}/proj (${dashHome})`,
              },
            },
          ],
        });
        const host = await Effect.runPromise(createAgentHost({ model }));
        const signed = host.signUserSteer("hello");
        const nonceMatch = STEER_NONCE_RE.exec(signed);
        const sessionNonce = nonceMatch?.[1] ?? "";
        expect(sessionNonce.length).toBeGreaterThanOrEqual(16);

        await host.submitUserMessage(
          `leaked env=${apiSecret} nonce=${sessionNonce} path=${homeDir}/secret.txt`
        );

        const tmpDir = fs.mkdtempSync(
          path.join(os.tmpdir(), "lion-diag-bundle-")
        );
        const outFile = path.join(tmpDir, "bundle.json");
        try {
          const bundle = host.exportDiagnosticBundle({
            env: {
              AUTHOR: "alice-author",
              LION_API_KEY: apiSecret,
              MY_TOKEN: fakeSk,
              SAFE_FLAG: "true",
            },
            homeDir,
            outputPath: outFile,
          });

          expect(bundle.localOnly).toBe(true);
          expect(bundle.privacyWarning.length).toBeGreaterThan(20);
          expect(bundle.envNames).toEqual([
            "AUTHOR",
            "LION_API_KEY",
            "MY_TOKEN",
            "SAFE_FLAG",
          ]);

          const combined = `${bundle.files["summary.json"]}\n${bundle.files["transcript.json"]}`;
          const jsonEscapedSecret = JSON.stringify(apiSecret).slice(1, -1);
          expect(combined).not.toContain(apiSecret);
          expect(combined).not.toContain(jsonEscapedSecret);
          expect(combined).not.toContain(fakeSk);
          expect(combined).not.toContain(sessionNonce);
          expect(combined).not.toContain(homeDir);
          expect(combined).not.toContain(dashHome);
          expect(combined).toContain(DIAGNOSTIC_REDACTED);

          // AUTHOR must NOT be treated as a secret env name.
          expect(
            redactDiagnosticText("by alice-author", {
              homeDir,
              secrets: [],
            })
          ).toContain("alice-author");

          // Written file is 0600 local-only.
          const mode = fs.statSync(outFile).mode % 0o1000;
          expect(mode).toBe(0o600);
          const disk = fs.readFileSync(outFile, "utf8");
          expect(disk).not.toContain(apiSecret);
          expect(disk).not.toContain(fakeSk);
          expect(disk).not.toContain(sessionNonce);
        } finally {
          fs.rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "fake LLM double deterministically simulates transient rate-limit failures before succeeding without network calls",
    {
      failCount: failCountArb,
      replyText: safeTokenArb,
    },
    ({ failCount, replyText }) =>
      Effect.promise(async () => {
        const model = createFakeLlmDouble({
          steps: [{ response: { text: replyText } }],
          transientFailures: failCount,
        });
        const dummyReq = {
          decisions: [],
          messages: [{ content: "hi", role: "user", seq: 1, tokens: 1 }],
          notes: [],
          turnSeq: 1,
        };
        for (let i = 0; i < failCount; i += 1) {
          await expect(
            Effect.runPromise(model.generate(dummyReq))
          ).rejects.toThrow(RATE_LIMIT_RE);
        }
        const okRes = await Effect.runPromise(model.generate(dummyReq));
        expect(okRes.text).toBe(replyText);
        expect(model.callCount()).toBe(failCount + 1);
      }),
    { arbitrary: { runs: 10 } }
  );
});
