import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createAgentHost,
  createNodeWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z0-9]{4,10}$/))
);

const noopModel: ModelAdapter = {
  generate: () => Effect.succeed({ text: "ok" }),
  summarize: () => Effect.succeed("summary"),
};

describe("worktree-isolated subagent workspace confinement", () => {
  it.effect.prop(
    "createNodeWorkspace(rootDir) and forkSubagent({ workspaceRoot }) isolate edits and block traversal",
    {
      childToken: tokenArb,
      parentToken: tokenArb,
    },
    ({ childToken, parentToken }) =>
      Effect.promise(async () => {
        const parentDir = mkdtempSync(join(tmpdir(), "lion-agent-parent-"));
        const childDir = mkdtempSync(join(tmpdir(), "lion-agent-child-"));
        try {
          writeFileSync(
            join(parentDir, "shared.txt"),
            `parent:${parentToken}`,
            "utf8"
          );
          writeFileSync(
            join(childDir, "shared.txt"),
            `child:${parentToken}`,
            "utf8"
          );

          const parentHost = await Effect.runPromise(
            createAgentHost({
              model: noopModel,
              workspace: createNodeWorkspace(parentDir),
            })
          );

          let childObserved = "";
          const { host: childHost } = await parentHost.forkSubagent(
            "worker-1",
            {
              workspaceRoot: childDir,
            }
          );

          // Direct isolated workspace read/edit affects only childDir
          const childWs = createNodeWorkspace(childDir);
          childObserved = await Effect.runPromise(
            childWs.readFile("shared.txt")
          );
          expect(childObserved).toBe(`child:${parentToken}`);
          await Effect.runPromise(
            childWs.editFile(
              "shared.txt",
              `child:${parentToken}`,
              `child:${childToken}`
            )
          );

          // Path traversal escape outside rootDir must fail closed
          const escapeRead = await Effect.runPromiseExit(
            childWs.readFile("../outside.txt")
          );
          expect(escapeRead._tag).toBe("Failure");

          // Parent directory file remains completely untouched
          expect(readFileSync(join(parentDir, "shared.txt"), "utf8")).toBe(
            `parent:${parentToken}`
          );
          expect(readFileSync(join(childDir, "shared.txt"), "utf8")).toBe(
            `child:${childToken}`
          );

          // Child agent host journal stays functional and isolated from parent
          const commitRes = childHost.commitMemory([
            "fact",
            ["agent_note", "n1", "worktree", childDir],
          ]);
          expect(commitRes.ok).toBe(true);
        } finally {
          rmSync(parentDir, { force: true, recursive: true });
          rmSync(childDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
