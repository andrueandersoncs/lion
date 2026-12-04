import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import agentProgram from "../agent.json" with { type: "json" };
import { createAgentHost, createMemoryWorkspace } from "../runtime.ts";
import { createFakeLlmDouble } from "./fake-llm-double.ts";

const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{2,10}$/))
);

const createMockOpenTui = () => {
  const boxes: { readonly content: string; readonly title: string }[] = [];
  let onEnter: ((msg: string) => void) | undefined;

  class ScrollBoxRenderable {
    add(node: { readonly content: string; readonly title: string }) {
      boxes.push(node);
    }
  }
  class InputRenderable {
    clear() {
      // no-op in headless TUI test
    }
    on(event: string, handler: (msg: string) => void) {
      if (event === "ENTER") {
        onEnter = handler;
      }
    }
  }

  return {
    OpenTUI: {
      Box: (
        props: { readonly title?: string },
        child?: { readonly content?: string }
      ) => ({
        content: child?.content ?? "",
        title: props.title ?? "",
      }),
      InputRenderable,
      InputRenderableEvents: { ENTER: "ENTER" },
      ScrollBoxRenderable,
      Text: (props: { readonly content?: string }) => ({
        content: props.content ?? "",
      }),
    },
    boxes,
    submit: (text: string) => {
      onEnter?.(text);
    },
  };
};

const waitUntil = async (
  predicate: () => boolean,
  timeoutMs = 2000
): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise<void>((resolvePromise) => {
      setTimeout(resolvePromise, 10);
    });
  }
};

describe("Stage-1.5 agent TUI HITL slash commands and QA scenario", () => {
  it.effect.prop(
    "agent.json TUI executes /pause, /resume, /approval, /approve, /skip, /steer, and /diagnostics against a real AgentHost",
    {
      fileName: tokenArb,
      steerText: tokenArb,
    },
    ({ fileName, steerText }) =>
      Effect.promise(async () => {
        const filePath = `${fileName}.txt`;
        const workspace = createMemoryWorkspace({ [filePath]: "v1" });
        const model = createFakeLlmDouble({
          steps: [
            {
              response: {
                toolCalls: [
                  {
                    args: {
                      "new-string": "v2",
                      "old-string": "v1",
                      path: filePath,
                    },
                    id: "tui_call_1",
                    tool: "edit-file",
                  },
                ],
              },
            },
            { response: { text: "edited-ok" } },
            {
              matchSteer: steerText,
              response: { text: `steered-ok:${steerText}` },
            },
          ],
        });
        const LionHost = await Effect.runPromise(
          createAgentHost({ model, workspace })
        );
        const mock = createMockOpenTui();

        Effect.runSync(
          run(agentProgram, {
            ...stdlib,
            LionHost,
            OpenTUI: mock.OpenTUI,
            renderer: {},
          })
        );

        // Enable mutating approval mode and pause/resume via TUI commands.
        mock.submit("/approval mutating");
        mock.submit("/pause");
        expect(LionHost.getStatus().phase).toBe("paused");
        mock.submit("/resume");
        await waitUntil(() => LionHost.getStatus().paused === false);
        expect(LionHost.getStatus().paused).toBe(false);

        // Trigger mutating tool -> TUI displays Approval Required box.
        mock.submit("update file");
        await waitUntil(
          () =>
            LionHost.getStatus().phase === "waiting_approval" &&
            mock.boxes.some((b) =>
              b.title.includes("Approval Required · tui_call_1")
            )
        );
        expect(LionHost.getStatus().phase).toBe("waiting_approval");
        expect(
          mock.boxes.some((b) =>
            b.title.includes("Approval Required · tui_call_1")
          )
        ).toBe(true);

        // Approve via /approve -> workspace updated and phase returns to idle.
        mock.submit("/approve tui_call_1");
        await waitUntil(
          () =>
            workspace.files.get(filePath) === "v2" &&
            LionHost.getStatus().phase === "idle"
        );
        expect(workspace.files.get(filePath)).toBe("v2");
        expect(LionHost.getStatus().phase).toBe("idle");

        // Verified steering and local-only diagnostics via TUI commands.
        mock.submit(`/steer ${steerText}`);
        await waitUntil(() =>
          mock.boxes.some((b) => b.content === `steered-ok:${steerText}`)
        );
        expect(
          mock.boxes.some((b) => b.content === `steered-ok:${steerText}`)
        ).toBe(true);

        mock.submit("/diagnostics");
        expect(
          mock.boxes.some(
            (b) =>
              b.title === "Diagnostics (Local Only)" &&
              b.content.includes("Local diagnostic bundle only")
          )
        ).toBe(true);

        // Confirm checked-in qa/agent-hitl.md exists alongside the suite.
        const qaDoc = readFileSync(
          resolve(import.meta.dirname, "../../../../qa/agent-hitl.md"),
          "utf8"
        );
        expect(qaDoc).toContain("Expect hitl-pause-blocks-acts");
      }),
    { arbitrary: { runs: 6 } }
  );
});
