import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { vi } from "vitest";
import { acpOutcome, runAcpStage } from "../acp-client.ts";
import { buildWorkerEnv } from "../harness.ts";
import { evalLionSync } from "../lion-runtime.ts";
import { effectiveTiming, workerClock, workerLimits } from "../worker-clock.ts";

// Real ACP pipes, with only the controller's clock advanced. Each message lets
// the test advance time before the next server event, without fixed sleeps.
const peer = `
let buffer = "";
const send = (row) => console.log(JSON.stringify({ jsonrpc: "2.0", ...row }));
process.stdin.on("data", chunk => {
  buffer += chunk;
  const lines = buffer.split("\\n");
  buffer = lines.pop();
  for (const line of lines) {
    const { method, id, params } = JSON.parse(line);
    if (method === "session/prompt") {
      if(params.prompt[0].text==="noise"){
        for(const used of [1,2,3]) {
          send({method:"session/update",params:{sessionId:"other",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text:"forged"}}}});
          send({method:"session/update",params:{sessionId:"test",update:{sessionUpdate:"usage_update",used}}});
        }
      } else if (params.prompt[0].text==="tools"){
        for(const status of ["in_progress","completed","completed"]){
          send({method:"session/update",params:{sessionId:"test",update:{sessionUpdate:"tool_call_update",status}}});
          send({method:"session/update",params:{sessionId:"test",update:{sessionUpdate:"usage_update",used:2}}});
        }
      }else for (const text of ["a","b","c"]) {
        send({method:"session/update", params:{sessionId:"test",update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
      }
      send({id,result:{stopReason:"end_turn"}});
    } else if (method === "session/new" && params.configOptions) {
      send({id,result:{sessionId:"test",modes:{currentModeId:"agent"},
        configOptions:params.configOptions.map(({configId,value})=>({id:configId,currentValue:value}))}});
    } else if (method === "session/close") {
      process.exit(0);
    } else {
      send({id,result:{sessionId:"test"}});
    }
  }
});`;

it.effect.prop(
  "keeps a responsive ACP stage past ten minutes but enforces an explicit elapsed limit",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const tick = 300_001 + Math.abs(n % 10_000);
      vi.useFakeTimers({
        toFake: ["performance", "setTimeout", "clearTimeout"],
      });
      try {
        const run = (
          timeoutMs?: number,
          prompt = "test",
          provider: "codex" | "antigravity" = "antigravity"
        ) =>
          runAcpStage({
            acpCommand: { command: "bun", args: ["-e", peer] },
            cwd: process.cwd(),
            env: buildWorkerEnv(),
            onMessage: () => {
              vi.advanceTimersByTime(tick);
            },
            onUsage: () => {
              vi.advanceTimersByTime(tick);
            },
            prompt,
            modelId: "fixture",
            provider,
            ...(timeoutMs === undefined ? {} : { timeoutMs }),
          });
        expect(await run()).toMatchObject({
          ok: true,
          stopReason: "end_turn",
          timing: {
            inherited: true,
            timeoutMs: null,
            idleTimeoutMs: 600_000,
            elapsedMs: 3 * tick,
            lastActivityMs: 2 * tick,
          },
        });
        expect(await run(undefined, "tools")).toMatchObject({
          ok: true,
          stopReason: "end_turn",
        });
        for (const [prompt, timeoutMs, stopReason] of [
          ["test", undefined, "end_turn"],
          ["noise", undefined, "idle_timeout"],
          ["tools", 2 * tick, "timeout"],
        ] as const) {
          expect(
            acpOutcome(await run(timeoutMs, prompt, "codex"))
          ).toMatchObject({ provider: "codex", stopReason });
        }
        const quiet = await run(undefined, "noise");
        expect(acpOutcome(quiet)).toMatchObject({
          ok: false,
          stopReason: "idle_timeout",
          faultKind: "harness",
          timing: { elapsedMs: 600_000, lastActivityMs: 0 },
        });
        expect(quiet.output).not.toContain("forged");
        expect(quiet.output).toContain("[acp:error] idle_timeout");
        expect(await run(2 * tick)).toMatchObject({
          ok: false,
          stopReason: "timeout",
        });
      } finally {
        vi.useRealTimers();
      }
    }),
  { arbitrary: { runs: 3 } }
);

it.prop(
  "applies the earliest cap at exact equality, ignores late activity, and clears every timer",
  { n: Schema.Int },
  ({ n }) => {
    const period = 5 + Math.abs(n % 100_000);
    vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
    try {
      for (const wait of [period, 2 ** 31 + period]) {
        const reasons: string[] = [];
        const clock = workerClock(
          effectiveTiming({ timeoutMs: wait + period, idleTimeoutMs: wait }),
          (reason) => {
            reasons.push(reason);
            clock.close();
          }
        );
        expect(clock.check()).toBe(true);
        vi.advanceTimersByTime(period - 1);
        clock.activity();
        vi.advanceTimersByTime(wait - 1);
        expect(reasons).toEqual([]);
        vi.advanceTimersByTime(1);
        expect(reasons).toEqual(["idle_timeout"]);
        expect(clock.check()).toBe(false);
      }
      const stopped: string[] = [];
      const clock = workerClock(
        effectiveTiming({ timeoutMs: period, idleTimeoutMs: period }),
        (reason) => stopped.push(reason)
      );
      clock.check();
      vi.advanceTimersByTime(period);
      expect(stopped).toEqual(["timeout"]);
      clock.close();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  },
  { arbitrary: { runs: 8 } }
);

it.prop(
  "rejects malformed limits and never lets a stage loosen a controller budget",
  { n: Schema.Int },
  ({ n }) => {
    const v = Math.abs(n) + 1;
    for (const key of ["timeoutMs", "idleTimeoutMs"]) {
      for (const bad of [
        null,
        0,
        -v,
        v + 0.5,
        Number.MAX_SAFE_INTEGER + 1,
        Number.POSITIVE_INFINITY,
        String(v),
      ]) {
        expect(() => workerLimits({ [key]: bad })).toThrow(key);
      }
      expect(workerLimits({ [key]: v }, { [key]: v + 1 })).toEqual({
        [key]: v,
      });
      expect(workerLimits({ [key]: v + 1 }, { [key]: v })).toEqual({
        [key]: v,
      });
    }
  },
  { arbitrary: { runs: 6 } }
);

it.effect.prop(
  "cancels even during setup and discards the scheduled wakeup",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const stopped = await runAcpStage({
        acpCommand: { command: "bun", args: ["-e", peer] },
        cwd: process.cwd(),
        env: buildWorkerEnv(),
        onHandle: ({ cancel }) => {
          cancel();
          cancel();
        },
        prompt: String(n),
      });
      expect(stopped).toMatchObject({ ok: false, stopReason: "cancelled" });
      expect(stopped.output).not.toContain("[acp:error]");
    }),
  { arbitrary: { runs: 2 } }
);

const program = (name: string) =>
  JSON.parse(
    readFileSync(join(import.meta.dirname, "../lion", `${name}.json`), "utf8")
  ) as unknown[];
const policy = program("worker-clock");
const model = program("worker-clock-model");
it.prop(
  "checks the two-tick model against the runtime clock at arbitrary time scales",
  { n: Schema.Int },
  ({ n }) => {
    const unit = Math.abs(n) + 1;
    const tick = (total: number | null, elapsed: number, quiet: number) =>
      evalLionSync([
        policy,
        [
          "quote",
          {
            deadline: total,
            elapsed,
            inactivity: 2 * unit,
            op: "tick",
            quiet,
          },
        ],
      ]);
    expect(tick(null, 4 * unit, 0)).toBe(2 * unit);
    expect(tick(null, 4 * unit, unit)).toBe(unit);
    expect(tick(null, 4 * unit, 2 * unit)).toBe("idle_timeout");
    expect(tick(4 * unit, 4 * unit, 2 * unit)).toBe("timeout");
    expect(tick(4 * unit, 3 * unit, 0)).toBe(unit);
    expect(evalLionSync(model)).toMatchObject({
      safe: true,
      bounded: true,
      silent: true,
      refinement: true,
      valid: true,
      lower: 0,
      upper: 2,
      premature: { proved: false, depth: 2 },
    });
  },
  { arbitrary: { runs: 3 } }
);

it.effect.prop(
  "preserves split UTF-8 messages and rejects a malformed frame before an otherwise valid completion",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const received: string[] = [];
      const message = `🦁${n}`;
      const frame = JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "test",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: message },
          },
        },
      });
      const run = (line: string, fixture = peer) =>
        runAcpStage({
          acpCommand: {
            command: "bun",
            args: [
              "-e",
              fixture
                .replace('on("data", chunk =>', 'on("data", async chunk =>')
                .replace(
                  'if(params.prompt[0].text==="noise"){',
                  `const bytes=Buffer.from(${JSON.stringify(line)}); const at=bytes.indexOf(240)+${1 + Math.abs(n % 3)};process.stdout.write(bytes.subarray(0,at));await Bun.sleep(10);process.stdout.write(bytes.subarray(at));if(params.prompt[0].text==="noise"){`
                ),
            ],
          },
          cwd: process.cwd(),
          env: buildWorkerEnv(),
          onMessage: (t) => received.push(t),
          modelId: "fixture",
          prompt: "test",
        });
      expect((await run(`${frame}\n`)).ok).toBe(true);
      expect(received[0]).toBe(message);
      expect(
        await run(
          `${frame}\n`,
          peer.replace('stopReason:"end_turn"', 'stopReason:["end_turn"]')
        )
      ).toMatchObject({ ok: false, stopReason: "rpc_error" });
      expect(await run(`${frame.slice(0, -1)}\n`)).toMatchObject({
        ok: false,
        stopReason: "rpc_error",
      });
    }),
  { arbitrary: { runs: 3 } }
);
