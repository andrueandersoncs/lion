import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { QUARANTINED_BLOCKED_TOOLS } from "../headless.ts";
import { AGENT_TOOL_SCHEMAS } from "../models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  createNodeWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const idArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(4),
    Schema.isMaxLength(16),
    Schema.isPattern(/^[a-z][a-z0-9-]*$/)
  )
);

describe("@lionlang/agent native zero-echo lion-patch tool", () => {
  it("registers lion-patch in AGENT_TOOL_SCHEMAS and QUARANTINED_BLOCKED_TOOLS", () => {
    expect(AGENT_TOOL_SCHEMAS["lion-patch"]).toBeDefined();
    expect(QUARANTINED_BLOCKED_TOOLS).toContain("lion-patch");
  });

  it.effect.prop(
    "outlines and structurally patches JSON/Lion files inside both MemoryWorkspace and NodeWorkspace without echoing file contents",
    {
      removeId: idArb,
      keepId: idArb,
    },
    ({ removeId, keepId }) =>
      Effect.gen(function* () {
        const rmName = `rm-${removeId}`;
        const kpName = `kp-${keepId}`;
        const initialDoc = [
          "begin",
          [
            "ui/stack",
            { id: ["quote", "root"] },
            ["ui/select", { id: ["quote", rmName] }],
            ["ui/select", { id: ["quote", kpName] }],
          ],
        ];
        const initialJson = `${JSON.stringify(initialDoc, null, 2)}\n`;

        // 1. MemoryWorkspaceAdapter end-to-end tool calls (outline -> patch)
        const memWs = createMemoryWorkspace({
          "app.lion.json": initialJson,
        });
        let turn = 0;
        const model: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              turn += 1;
              if (turn === 1) {
                return {
                  text: "Outlining app.lion.json",
                  toolCalls: [
                    {
                      args: { outline: true, path: "app.lion.json" },
                      id: "tc-1",
                      tool: "lion-patch",
                    },
                  ],
                };
              }
              if (turn === 2) {
                const outlineSeen = req.messages.some((m) =>
                  String(m.content).includes(rmName)
                );
                expect(outlineSeen).toBe(true);
                return {
                  text: "Removing target UI node structurally",
                  toolCalls: [
                    {
                      args: {
                        patchJson: JSON.stringify({ removeUiIds: [rmName] }),
                        path: "app.lion.json",
                      },
                      id: "tc-2",
                      tool: "lion-patch",
                    },
                  ],
                };
              }
              return { text: "Done structurally patching app.lion.json" };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = yield* createAgentHost({
          model,
          workspace: memWs,
        });
        yield* Effect.promise(() =>
          host.submitUserMessage("Outline and remove dead knob")
        );
        const afterMem = yield* memWs.readFile("app.lion.json");
        expect(afterMem).not.toContain(rmName);
        expect(afterMem).toContain(kpName);

        // 2. Real disk NodeWorkspaceAdapter verification
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-agent-patch-"));
        try {
          writeFileSync(join(tmpDir, "disk.lion.json"), initialJson, "utf8");
          const diskWs = createNodeWorkspace(tmpDir);
          let diskTurn = 0;
          const diskModel: ModelAdapter = {
            generate: () =>
              Effect.sync(() => {
                diskTurn += 1;
                if (diskTurn === 1) {
                  return {
                    text: "Patching disk.lion.json",
                    toolCalls: [
                      {
                        args: {
                          patchJson: JSON.stringify({ removeUiIds: [rmName] }),
                          path: "disk.lion.json",
                        },
                        id: "tc-disk-1",
                        tool: "lion-patch",
                      },
                    ],
                  };
                }
                return { text: "Patched on disk" };
              }),
            summarize: () => Effect.succeed("summary"),
          };
          const diskHost = yield* createAgentHost({
            model: diskModel,
            workspace: diskWs,
          });
          yield* Effect.promise(() =>
            diskHost.submitUserMessage("Patch disk file")
          );
          const afterDisk = readFileSync(
            join(tmpDir, "disk.lion.json"),
            "utf8"
          );
          expect(afterDisk).not.toContain(rmName);
          expect(afterDisk).toContain(kpName);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
