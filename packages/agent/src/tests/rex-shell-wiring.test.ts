import { describe, expect, it } from "@effect/vitest";
import { createRexClient } from "@lionlang/rex";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createAgentHost,
  createAgentRexShellAdapter,
  isRexShellAdapter,
  type ModelAdapter,
  resolveDefaultAgentShellAdapter,
  type WorkspaceAdapter,
} from "../runtime.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const noopWorkspace: WorkspaceAdapter = {
  editFile: () => Effect.succeed("ok"),
  readDirectory: () => Effect.succeed([]),
  readFile: () => Effect.succeed(""),
};

const echoModel: ModelAdapter = {
  generate: () => Effect.succeed({ text: "ok" }),
  summarize: () => Effect.succeed("summary"),
};

describe("@lionlang/agent RexShellAdapter wiring and subagent inheritance", () => {
  it.effect.prop(
    "resolveDefaultAgentShellAdapter gates on --rex/$REX_BLOCK/$REX_SERVER with zero-cost no-op fallback in headless CI and forwards timeoutMs + extraAllowlist",
    {
      hasRexBlock: pick([true, false]),
      hasRexFlag: pick([true, false]),
      timeoutS: int(20, 600),
    },
    ({ hasRexBlock, hasRexFlag, timeoutS }) =>
      Effect.promise(async () => {
        const env: Record<string, string | undefined> = {
          HOME: "/tmp/home",
          LION_API_KEY: "top-secret-key",
          LION_TASK_ID: "agent-task-1",
          PATH: "/usr/bin:/bin",
          ...(hasRexBlock ? { REX_BLOCK: "blk-agent-1" } : {}),
        };

        const observedTimeouts: (number | undefined)[] = [];
        const observedArgs: (readonly string[])[] = [];
        const mockClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          runner: (_bin, args, opts) => {
            observedArgs.push(args);
            observedTimeouts.push(opts?.timeoutMs);
            return Promise.resolve({
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                block_ids: ["blk-1"],
                exit_code: 0,
                session_id: "lion-agent",
              }),
            });
          },
        });

        // Without Rex binary and without client -> always undefined (no-op fallback)
        const noBinAdapter = resolveDefaultAgentShellAdapter({
          argv: hasRexFlag ? ["--rex"] : [],
          env: {
            ...env,
            PATH: "/nonexistent-dir-only",
            REX_BIN: "/nonexistent/rex",
          },
        });
        if (!(hasRexFlag || hasRexBlock)) {
          expect(noBinAdapter).toBeUndefined();
        }

        const resolved = resolveDefaultAgentShellAdapter({
          argv: hasRexFlag ? ["--rex"] : [],
          client: mockClient,
          env,
          extraAllowlist: ["CI"],
        });

        const shouldActivate = hasRexFlag || hasRexBlock;
        if (!shouldActivate) {
          expect(resolved).toBeUndefined();
          expect(isRexShellAdapter(resolved)).toBe(false);
          return;
        }

        expect(resolved).toBeDefined();
        expect(isRexShellAdapter(resolved)).toBe(true);
        if (!resolved) {
          return;
        }
        const execRes = await Effect.runPromise(
          resolved.exec("echo agent", timeoutS)
        );
        expect(execRes.exitCode).toBe(0);
        const runIdx = observedArgs.findIndex((a) => a.includes("run"));
        expect(runIdx).toBeGreaterThanOrEqual(0);
        expect(observedTimeouts[runIdx]).toBe(timeoutS * 1000);
        const runArgv = observedArgs[runIdx] ?? [];
        expect(runArgv).toContain("LION_TASK_ID=agent-task-1");
        expect(runArgv.some((a) => a.includes("LION_API_KEY"))).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "forkSubagent with workspaceRoot preserves parent RexShellAdapter semantics",
    {
      labelSeed: int(1, 500),
    },
    ({ labelSeed }) =>
      Effect.promise(async () => {
        const mockClient = createRexClient({
          binary: "/usr/local/bin/rex-mock",
          runner: () =>
            Promise.resolve({
              exitCode: 0,
              stderr: "",
              stdout: JSON.stringify({
                block_ids: ["blk-sub"],
                exit_code: 0,
                session_id: `lion-agent-${labelSeed}`,
              }),
            }),
        });
        const parentShell = createAgentRexShellAdapter({
          client: mockClient,
          sessionLabel: `lion-agent-${labelSeed}`,
        });
        expect(isRexShellAdapter(parentShell)).toBe(true);

        const host = await Effect.runPromise(
          createAgentHost({
            model: echoModel,
            osc7501: false,
            shell: parentShell,
            workspace: noopWorkspace,
          })
        );
        const forked = await host.forkSubagent({
          workspaceRoot: "/tmp",
        });
        const turn = await forked.host.submitUserMessage("hello");
        expect(turn.status).toBe("idle");
        expect(turn.assistantMessages.at(-1)?.content).toBe("ok");
      }),
    { arbitrary: { runs: 5 } }
  );
});
