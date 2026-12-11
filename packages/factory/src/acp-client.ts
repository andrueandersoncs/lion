/**
 * Agent Client Protocol (ACP) JSON-RPC 2.0 over stdio client for Google Antigravity (`agy acp`).
 * Implements the full ACP lifecycle:
 *   initialize -> session/new -> session/set_model -> session/set_mode -> session/prompt
 *   with live `session/update` streaming, `session/request_permission` auto-approval,
 *   graceful `session/cancel` on stop, and `session/close` teardown.
 */

import { type ChildProcess, spawn } from "node:child_process";
import { isAcpSuccessStopReason } from "./runtime-kernel.ts";

export interface AcpServerCommand {
  readonly args: readonly string[];
  readonly command: string;
}

export interface AcpPermissionOption {
  readonly kind?: string;
  readonly name?: string;
  readonly optionId?: string;
}

export interface AcpSessionUpdateSummary {
  readonly text: string;
  readonly totalTokens?: number;
}

export interface AcpActiveSessionHandle {
  readonly cancel: () => void;
  readonly child: ChildProcess;
}

export interface AcpStageRunParams {
  readonly acpCommand?: AcpServerCommand;
  readonly addDirs?: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly modeId?: string;
  readonly modelId?: string;
  readonly onHandle?: (handle: AcpActiveSessionHandle) => void;
  readonly onText?: (chunk: string) => void;
  readonly onUsage?: (totalTokens: number) => void;
  readonly prompt: string;
  readonly timeoutMs?: number;
}

export interface AcpStageRunOutput {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly modelId?: string;
  readonly ok: boolean;
  readonly output: string;
  readonly sessionId?: string;
  readonly stopReason: string;
  readonly totalTokens?: number;
}

interface PendingRpc {
  readonly reject: (err: Error) => void;
  readonly resolve: (result: Record<string, unknown>) => void;
}

/** Builds canonical CLI arguments for spawning `agy acp` with sandbox and extra worktree dirs. */
export const buildAcpSpawnArgs = (
  addDirs: readonly string[] = []
): readonly string[] => {
  const args = [
    "acp",
    "--stdio",
    "--sandbox",
    "--dangerously-skip-permissions",
  ];
  for (const dir of addDirs) {
    const trimmed = dir.trim();
    if (trimmed.length > 0) {
      args.push("--add-dir", trimmed);
    }
  }
  return args;
};

/** Selects the safest auto-allow optionId for an inbound ACP `session/request_permission` request. */
export const selectAcpPermissionOption = (
  options: readonly AcpPermissionOption[]
): string | null => {
  const allowAlways = options.find(
    (o) => o.kind === "allow_always" && typeof o.optionId === "string"
  );
  if (allowAlways?.optionId !== undefined) {
    return allowAlways.optionId;
  }
  const allowOnce = options.find(
    (o) => o.kind === "allow_once" && typeof o.optionId === "string"
  );
  if (allowOnce?.optionId !== undefined) {
    return allowOnce.optionId;
  }
  const first = options.find((o) => typeof o.optionId === "string");
  return first?.optionId ?? null;
};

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

/** Executes one isolated factory worker stage over Antigravity ACP (`agy acp --stdio`). */
export const runAcpStage = (
  params: AcpStageRunParams
): Promise<AcpStageRunOutput> => {
  const cmd = params.acpCommand?.command ?? "agy";
  const args =
    params.acpCommand?.args ?? buildAcpSpawnArgs(params.addDirs ?? []);
  const timeoutMs = params.timeoutMs ?? 600_000;
  const startedMs = Date.now();

  return new Promise<AcpStageRunOutput>((resolveRun) => {
    const child = spawn(cmd, args, {
      cwd: params.cwd,
      env: params.env,
      stdio: ["pipe", "pipe", "pipe"],
    });

    const pending = new Map<number, PendingRpc>();
    let nextId = 1;
    let sessionId: string | undefined;
    let resolvedModelId: string | undefined = params.modelId;
    let totalTokens: number | undefined;
    let output = "";
    let stdoutBuf = "";
    let settled = false;
    let cancelled = false;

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
        pending.set(id, { reject: rejectReq, resolve: resolveReq });
        writeMsg({ id, jsonrpc: "2.0", method, params: rpcParams });
      });

    const rejectAllPending = (reason: string): void => {
      for (const p of pending.values()) {
        p.reject(new Error(reason));
      }
      pending.clear();
    };

    const finish = (res: Omit<AcpStageRunOutput, "durationMs">): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      rejectAllPending("ACP session closed");
      try {
        child.stdin?.end();
      } catch {
        // Ignore stream shutdown errors.
      }
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
      }
      resolveRun({ ...res, durationMs: Date.now() - startedMs });
    };

    const cancel = (): void => {
      cancelled = true;
      if (sessionId !== undefined) {
        writeMsg({
          jsonrpc: "2.0",
          method: "session/cancel",
          params: { sessionId },
        });
      }
      if (child.exitCode === null && !child.killed) {
        child.kill("SIGTERM");
      }
    };

    params.onHandle?.({ cancel, child });

    const timer = setTimeout(() => {
      append(`\n[acp:error] Timed out after ${timeoutMs}ms\n`);
      cancel();
      finish({
        exitCode: 1,
        ...(resolvedModelId === undefined ? {} : { modelId: resolvedModelId }),
        ok: false,
        output,
        ...(sessionId === undefined ? {} : { sessionId }),
        stopReason: "timeout",
        ...(totalTokens === undefined ? {} : { totalTokens }),
      });
    }, timeoutMs);

    const handleInboundMessage = (line: string): void => {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        return;
      }
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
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
        const chosen = selectAcpPermissionOption(opts);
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
        const update = (updParams.update ?? {}) as Record<string, unknown>;
        const summary = formatAcpSessionUpdate(update);
        if (summary.totalTokens !== undefined) {
          totalTokens = summary.totalTokens;
          params.onUsage?.(summary.totalTokens);
        }
        append(summary.text);
      }
    };

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split("\n");
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        handleInboundMessage(line);
      }
    });

    child.stderr?.on("data", (chunk: Buffer) => {
      const txt = chunk.toString("utf8");
      if (txt.trim().length > 0) {
        append(txt);
      }
    });

    child.once("error", (err) => {
      append(
        `\n[acp:spawn-error] ${err.message}\nEnsure Antigravity CLI (\`agy acp\`) is installed: https://antigravity.google/docs/cli/acp\n`
      );
      finish({
        exitCode: 1,
        ...(resolvedModelId === undefined ? {} : { modelId: resolvedModelId }),
        ok: false,
        output,
        ...(sessionId === undefined ? {} : { sessionId }),
        stopReason: "spawn_error",
        ...(totalTokens === undefined ? {} : { totalTokens }),
      });
    });

    child.once("close", (code) => {
      if (stdoutBuf.trim().length > 0) {
        handleInboundMessage(stdoutBuf);
        stdoutBuf = "";
      }
      if (!settled) {
        finish({
          exitCode: cancelled ? 1 : (code ?? 1),
          ...(resolvedModelId === undefined
            ? {}
            : { modelId: resolvedModelId }),
          ok: false,
          output,
          ...(sessionId === undefined ? {} : { sessionId }),
          stopReason: cancelled ? "cancelled" : "closed_early",
          ...(totalTokens === undefined ? {} : { totalTokens }),
        });
      }
    });

    const driveProtocol = async (): Promise<void> => {
      const initRes = await requestRpc("initialize", {
        clientCapabilities: {
          fs: { readTextFile: false, writeTextFile: false },
          terminal: false,
        },
        clientInfo: { name: "lion-factory", version: "0.1.0" },
        protocolVersion: 1,
      });
      const agentInfo = (initRes.agentInfo ?? {}) as Record<string, unknown>;
      const serverName = String(agentInfo.name ?? "Antigravity ACP Server");
      const serverVersion = String(agentInfo.version ?? "");

      const newRes = await requestRpc("session/new", {
        cwd: params.cwd,
        mcpServers: [],
      });
      const sid = String(newRes.sessionId ?? "");
      if (sid.length === 0) {
        throw new Error("ACP session/new returned empty sessionId");
      }
      sessionId = sid;

      const modelsObj = (newRes.models ?? {}) as Record<string, unknown>;
      if (params.modelId !== undefined && params.modelId.trim().length > 0) {
        await requestRpc("session/set_model", {
          modelId: params.modelId.trim(),
          sessionId: sid,
        });
        resolvedModelId = params.modelId.trim();
      } else if (typeof modelsObj.currentModelId === "string") {
        resolvedModelId = modelsObj.currentModelId;
      }

      const modeId = params.modeId ?? "auto";
      await requestRpc("session/set_mode", {
        modeId,
        sessionId: sid,
      });

      append(
        `[acp:init] server="${serverName}${serverVersion.length > 0 ? ` ${serverVersion}` : ""}" session=${sid.slice(0, 8)} mode=${modeId}${resolvedModelId === undefined ? "" : ` model=${resolvedModelId}`}\n`
      );

      const promptRes = await requestRpc("session/prompt", {
        prompt: [{ text: params.prompt, type: "text" }],
        sessionId: sid,
      });

      const stopReason = String(promptRes.stopReason ?? "unknown");
      const usage = (promptRes.usage ?? {}) as Record<string, unknown>;
      if (typeof usage.totalTokens === "number") {
        totalTokens = usage.totalTokens;
        params.onUsage?.(usage.totalTokens);
      }
      const ok = !cancelled && isAcpSuccessStopReason(stopReason);
      append(
        `\n[acp:result] stopReason=${stopReason}${totalTokens === undefined ? "" : ` tokens=${totalTokens}`}\n`
      );

      try {
        await requestRpc("session/close", { sessionId: sid });
      } catch {
        // Best-effort clean ACP close.
      }

      finish({
        exitCode: ok ? 0 : 1,
        ...(resolvedModelId === undefined ? {} : { modelId: resolvedModelId }),
        ok,
        output,
        sessionId: sid,
        stopReason,
        ...(totalTokens === undefined ? {} : { totalTokens }),
      });
    };

    driveProtocol().catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (!settled) {
        append(`\n[acp:error] ${msg}\n`);
        finish({
          exitCode: 1,
          ...(resolvedModelId === undefined
            ? {}
            : { modelId: resolvedModelId }),
          ok: false,
          output,
          ...(sessionId === undefined ? {} : { sessionId }),
          stopReason: cancelled ? "cancelled" : "rpc_error",
          ...(totalTokens === undefined ? {} : { totalTokens }),
        });
      }
    });
  });
};
