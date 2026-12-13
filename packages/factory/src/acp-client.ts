/** ACP v1 over stdio. Each stage owns its child, session, settings and cancellation handle. */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { isRecord } from "./ofs-emit.ts";
import { requireCondition } from "./plan-world.ts";
import {
  type AcpPermissionOption,
  acpWorkerMode,
  buildAcpSpawnArgs,
  isAcpSuccessStopReason,
  selectAcpPermissionOptionForRole,
} from "./runtime-kernel.ts";

import {
  effectiveTiming,
  type WorkerLimits,
  type WorkerTiming,
  workerClock,
} from "./worker-clock.ts";

export interface AcpServerCommand {
  readonly args: readonly string[];
  readonly command: string;
}

export interface AcpSessionUpdateSummary {
  readonly text: string;
  readonly totalTokens?: number;
}

export interface AcpActiveSessionHandle {
  readonly cancel: () => void;
  readonly child: ChildProcess;
}

export interface AcpSettings {
  readonly modelId?: string;
  readonly provider?: "antigravity" | "codex";
  readonly reasoningLevel?: string;
}

export interface AcpStageRunParams extends AcpSettings, WorkerLimits {
  readonly acpCommand?: AcpServerCommand;
  readonly addDirs?: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly mcpServers?: readonly unknown[];
  readonly modeId?: string;
  readonly onHandle?: (handle: AcpActiveSessionHandle) => void;
  readonly onMessage?: (text: string) => void;
  readonly onText?: (chunk: string) => void;
  readonly onUsage?: (totalTokens: number) => void;
  readonly prompt: string;
  readonly readOnly?: boolean;
}

export interface AcpStageRunOutput extends AcpSettings {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly output: string;
  readonly sessionId?: string;
  readonly stopReason: string;
  readonly timing: WorkerTiming;
  readonly totalTokens?: number;
}

/** Share the same terminal classification across benchmark and durable workers. */
export const acpOutcome = (result: AcpStageRunOutput, passed = result.ok) => {
  const { stopReason } = result;
  const faultKind = [
    "spawn_error",
    "rpc_error",
    "closed_early",
    "timeout",
    "idle_timeout",
  ].includes(stopReason)
    ? ("harness" as const)
    : ("model" as const);
  return {
    ...result,
    ok: passed,
    ...(passed ? {} : { faultKind }),
  };
};

interface PendingRpc {
  readonly method: string;
  readonly reject: (err: Error) => void;
  readonly resolve: (result: Record<string, unknown>) => void;
}

/** Formats one ACP `session/update` payload into concise streaming worker output. */
export const formatAcpSessionUpdate = (
  update: Readonly<Record<string, unknown>>
): AcpSessionUpdateSummary => {
  const kind = String(update.sessionUpdate ?? "");
  if (kind === "agent_message_chunk") {
    const content = (update.content ?? {}) as Record<string, unknown>;
    if (content.type === "text" && typeof content.text === "string") {
      return { text: content.text };
    }
    return { text: "" };
  }
  if (kind === "tool_call_update") {
    const status = String(update.status ?? "");
    if (status !== "completed" && status !== "failed") {
      return { text: "" };
    }
    const name = String(update.name ?? update.kind ?? "tool");
    const args = (update.args ?? {}) as Record<string, unknown>;
    const singleLine = (s: string): string =>
      s.replaceAll(/\s*\n\s*/g, " ").trim();
    const detail =
      typeof args.CommandLine === "string"
        ? ` $ ${singleLine(args.CommandLine)}`
        : typeof args.Path === "string"
          ? ` ${singleLine(args.Path)}`
          : typeof update.title === "string" && update.title.length > 0
            ? ` ${singleLine(update.title)}`
            : "";
    const suffix = status === "failed" ? " ERROR" : "";
    return { text: `\n[acp:tool:${name}]${detail}${suffix}\n` };
  }
  if (kind === "usage_update") {
    const used = update.used;
    return typeof used === "number"
      ? { text: "", totalTokens: used }
      : { text: "" };
  }
  return { text: "" };
};

const macCodex =
  "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex";

/** Resolve the pinned adapter from Factory itself, even when the worker checkout is at another revision. */
const codexCommand = (): AcpServerCommand => ({
  command: process.execPath,
  args: [
    createRequire(import.meta.url).resolve("@agentclientprotocol/codex-acp"),
  ],
});

export const runAcpStage = (
  params: AcpStageRunParams
): Promise<AcpStageRunOutput> => {
  const provider = params.provider ?? "antigravity";
  const codex = provider === "codex";
  const modelId = params.modelId?.trim();
  const level = params.reasoningLevel;
  requireCondition(codex || provider === "antigravity", "Unknown ACP provider");
  requireCondition(!codex || modelId, "Codex requires a model");
  requireCondition(
    level === undefined || (codex && level.trim()),
    "Invalid ACP reasoning level"
  );
  const expectedMode = acpWorkerMode(codex, params.readOnly === true);
  const modeId = params.modeId ?? expectedMode;
  requireCondition(
    !codex || modeId === expectedMode,
    "Incompatible Codex mode"
  );
  const { command: cmd, args } =
    params.acpCommand ??
    (codex
      ? codexCommand()
      : {
          command: "agy",
          args: buildAcpSpawnArgs(params.addDirs ?? []),
        });
  const env = { ...params.env };
  if (codex) {
    for (const key of Object.keys(env)) {
      if (key.startsWith("AGY_")) {
        delete env[key];
      }
    }
    env.INITIAL_AGENT_MODE = modeId;
    if (process.platform === "darwin" && existsSync(macCodex)) {
      env.CODEX_PATH = macCodex;
    }
  }
  const limits = effectiveTiming(params);

  return new Promise<AcpStageRunOutput>((resolveRun) => {
    const child = spawn(cmd, args, {
      cwd: params.cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const pending = new Map<number, PendingRpc>();
    let nextId = 1;
    let sessionId: string | undefined;
    let resolvedModelId = modelId;
    let reasoningLevel = level;
    let totalTokens: number | undefined;
    let output = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let stdoutBuf = "";
    let settled = false;

    const append = (chunk: string): void => {
      if (chunk.length === 0) {
        return;
      }
      output += chunk;
      params.onText?.(chunk);
    };

    const writeMsg = (msg: Record<string, unknown>): void => {
      if (
        child.stdin !== null &&
        !child.stdin.destroyed &&
        child.stdin.writable
      ) {
        child.stdin.write(`${JSON.stringify(msg)}\n`);
      }
    };

    const requestRpc = (
      method: string,
      rpcParams: Record<string, unknown>
    ): Promise<Record<string, unknown>> =>
      new Promise((resolveReq, rejectReq) => {
        const id = nextId;
        nextId += 1;
        pending.set(id, { method, reject: rejectReq, resolve: resolveReq });
        writeMsg({ id, jsonrpc: "2.0", method, params: rpcParams });
      });

    const rejectAllPending = (reason: string): void => {
      for (const p of pending.values()) {
        p.reject(new Error(reason));
      }
      pending.clear();
    };

    const finish = (stopReason: string, exitCode = 1, ok = false): void => {
      if (settled) {
        return;
      }
      settled = true;
      const timing = clock.close();
      rejectAllPending("ACP session closed");
      try {
        child.stdin?.end();
      } catch {
        // Ignore stream shutdown errors.
      }
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
      }
      resolveRun({
        durationMs: timing.elapsedMs,
        timing,
        exitCode,
        ok,
        output,
        provider,
        stopReason,
        ...(resolvedModelId === undefined ? {} : { modelId: resolvedModelId }),
        ...(reasoningLevel === undefined ? {} : { reasoningLevel }),
        ...(sessionId === undefined ? {} : { sessionId }),
        ...(totalTokens === undefined ? {} : { totalTokens }),
      });
    };

    const stop = (
      stopReason: "cancelled" | "timeout" | "idle_timeout"
    ): void => {
      if (settled) {
        return;
      }
      if (sessionId !== undefined) {
        writeMsg({
          jsonrpc: "2.0",
          method: "session/cancel",
          params: { sessionId },
        });
      }
      if (stopReason !== "cancelled") {
        append(`\n[acp:error] ${stopReason} ${JSON.stringify(limits)}\n`);
      }
      finish(stopReason);
    };
    const clock = workerClock(limits, stop);
    clock.check();
    params.onHandle?.({ cancel: () => stop("cancelled"), child });

    const handleInboundMessage = (line: string): void => {
      if (!clock.check()) {
        return;
      }
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        return;
      }
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        finish("rpc_error");
        return;
      }
      if (
        !msg ||
        typeof msg !== "object" ||
        Array.isArray(msg) ||
        msg.jsonrpc !== "2.0" ||
        (typeof msg.method !== "string" && msg.id === undefined)
      ) {
        finish("rpc_error");
        return;
      }
      // 1. Response to one of our client->server JSON-RPC requests
      if (
        typeof msg.id === "number" &&
        msg.method === undefined &&
        pending.has(msg.id)
      ) {
        const waiter = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error !== undefined && msg.error !== null) {
          const errObj = msg.error as Record<string, unknown>;
          waiter?.reject(
            new Error(
              `ACP RPC error (${String(errObj.code ?? "unknown")}): ${String(errObj.message ?? "failed")}`
            )
          );
        } else {
          if (waiter?.method !== "session/prompt") {
            clock.activity();
          }
          waiter?.resolve((msg.result ?? {}) as Record<string, unknown>);
        }
        return;
      }

      // 2. Inbound server->client permission request
      if (msg.method === "session/request_permission" && msg.id !== undefined) {
        const reqParams = (msg.params ?? {}) as Record<string, unknown>;
        const opts = Array.isArray(reqParams.options)
          ? (reqParams.options as AcpPermissionOption[])
          : [];
        const chosen = selectAcpPermissionOptionForRole(
          opts,
          codex || params.readOnly === true
        );
        writeMsg({
          id: msg.id,
          jsonrpc: "2.0",
          result:
            chosen === null
              ? { outcome: { outcome: "cancelled" } }
              : { outcome: { optionId: chosen, outcome: "selected" } },
        });
        return;
      }

      // 3. Streaming server->client `session/update` notifications
      if (msg.method === "session/update") {
        const updParams = (msg.params ?? {}) as Record<string, unknown>;
        if (typeof updParams.sessionId !== "string") {
          finish("rpc_error");
          return;
        }
        if (!sessionId || updParams.sessionId !== sessionId) {
          return;
        }
        const update = (updParams.update ?? {}) as Record<string, unknown>;
        if (
          typeof update.sessionUpdate !== "string" ||
          (update.sessionUpdate === "agent_message_chunk" &&
            (!update.content ||
              typeof update.content !== "object" ||
              !("type" in update.content) ||
              update.content.type !== "text" ||
              !("text" in update.content) ||
              typeof update.content.text !== "string"))
        ) {
          finish("rpc_error");
          return;
        }
        const summary = formatAcpSessionUpdate(update);
        // Protocol activity can show responsiveness, never correctness.
        const content = update.content as { text?: unknown } | undefined;
        if (
          ((update.sessionUpdate === "agent_message_chunk" ||
            update.sessionUpdate === "agent_thought_chunk") &&
            typeof content?.text === "string" &&
            content.text.trim()) ||
          (update.sessionUpdate === "tool_call" &&
            typeof update.toolCallId === "string" &&
            update.toolCallId.trim()) ||
          (update.sessionUpdate === "tool_call_update" &&
            ["in_progress", "completed", "failed"].includes(
              String(update.status)
            ))
        ) {
          clock.activity();
        }
        if (summary.totalTokens !== undefined) {
          totalTokens = summary.totalTokens;
          params.onUsage?.(summary.totalTokens);
        }
        if (update.sessionUpdate === "agent_message_chunk") {
          params.onMessage?.(summary.text);
        }
        append(summary.text);
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      if (settled) {
        return;
      }
      try {
        stdoutBuf += decoder.decode(chunk, { stream: true });
      } catch {
        finish("rpc_error");
        return;
      }
      const lines = stdoutBuf.split("\n");
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        handleInboundMessage(line);
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      if (settled) {
        return;
      }
      const txt = chunk.toString("utf8");
      if (txt.trim().length > 0) {
        append(txt);
      }
    });

    child.once("error", (err) => {
      if (settled) {
        return;
      }
      append(`\n[acp:spawn-error] ${provider} (${cmd}): ${err.message}\n`);
      finish("spawn_error");
    });

    child.once("close", (code) => {
      if (settled) {
        return;
      }
      try {
        stdoutBuf += decoder.decode();
      } catch {
        finish("rpc_error");
        return;
      }
      if (stdoutBuf.trim().length > 0) {
        handleInboundMessage(stdoutBuf);
        stdoutBuf = "";
      }
      if (!settled) {
        finish("closed_early", code ?? 1);
      }
    });

    const driveProtocol = async (): Promise<void> => {
      if (settled) {
        return;
      }
      const initRes = await requestRpc("initialize", {
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: "lion-factory", version: "0.1.0" },
        protocolVersion: 1,
      });
      const agentInfo = (initRes.agentInfo ?? {}) as Record<string, unknown>;
      const serverName = String(agentInfo.name ?? provider);
      const serverVersion = String(agentInfo.version ?? "");

      const configOptions = [
        { configId: "model", value: modelId },
        ...(level === undefined
          ? []
          : [{ configId: "reasoning_effort", value: level }]),
        { configId: "mode", value: modeId },
      ];
      const newRes = await requestRpc("session/new", {
        cwd: resolve(params.cwd),
        ...(codex
          ? {
              configOptions,
              additionalDirectories: (params.addDirs ?? []).map((dir) =>
                resolve(params.cwd, dir)
              ),
            }
          : {}),
        mcpServers: params.mcpServers ?? [],
      });
      const sid = newRes.sessionId;
      if (typeof sid !== "string" || !sid.trim()) {
        throw new Error("ACP session/new returned empty sessionId");
      }
      sessionId = sid;

      if (codex) {
        // The adapter skips stale or unsupported initial values. Verify the ACK before sending task data.
        const options = newRes.configOptions;
        requireCondition(
          Array.isArray(options),
          "Codex returned no configOptions"
        );
        const current = (key: string): unknown => {
          const matches = options.filter((o) => isRecord(o) && o.id === key);
          return matches.length === 1 ? matches[0].currentValue : undefined;
        };
        for (const { configId, value } of configOptions) {
          requireCondition(
            current(configId) === value,
            `Codex did not confirm ${configId}=${value}`
          );
        }
        requireCondition(
          isRecord(newRes.modes) && newRes.modes.currentModeId === modeId,
          "Codex did not confirm the active mode"
        );
        const effort = current("reasoning_effort");
        if (typeof effort === "string") {
          reasoningLevel = effort;
        }
      } else {
        const models = newRes.models;
        if (modelId) {
          await requestRpc("session/set_model", { modelId, sessionId: sid });
        } else if (
          isRecord(models) &&
          typeof models.currentModelId === "string"
        ) {
          resolvedModelId = models.currentModelId;
        }
        await requestRpc("session/set_mode", { modeId, sessionId: sid });
      }

      append(
        `[acp:init] provider=${provider} server="${serverName}${serverVersion.length > 0 ? ` ${serverVersion}` : ""}" session=${sid.slice(0, 8)} mode=${modeId}${reasoningLevel ? ` effort=${reasoningLevel}` : ""}${resolvedModelId === undefined ? "" : ` model=${resolvedModelId}`}\n`
      );

      const promptRes = await requestRpc("session/prompt", {
        prompt: [{ text: params.prompt, type: "text" }],
        sessionId: sid,
      });

      const stopReason = promptRes.stopReason;
      if (typeof stopReason !== "string") {
        finish("rpc_error");
        return;
      }
      const usage = (promptRes.usage ?? {}) as Record<string, unknown>;
      if (typeof usage.totalTokens === "number") {
        totalTokens = usage.totalTokens;
        params.onUsage?.(usage.totalTokens);
      }
      const ok = isAcpSuccessStopReason(stopReason);
      append(
        `\n[acp:result] stopReason=${stopReason}${totalTokens === undefined ? "" : ` tokens=${totalTokens}`}\n`
      );

      // The prompt has a terminal result. A missing close acknowledgement must
      // never discard it or extend its runtime.
      writeMsg({
        id: nextId,
        jsonrpc: "2.0",
        method: "session/close",
        params: { sessionId: sid },
      });

      finish(stopReason, ok ? 0 : 1, ok);
    };

    driveProtocol().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!settled) {
        append(`\n[acp:error] ${msg}\n`);
        finish("rpc_error");
      }
    });
  });
};
