/**
 * Watchable, human-interruptible ShellAdapter backed by Superlogical Rex panes with secret-free env scrubbing, --shell=none execution, and bounded concurrent subagent panes.
 */

import { Effect } from "effect";
import { createRexClient, type RexClient } from "./client.ts";
import { filterSafeSubprocessEnv } from "./host-security.ts";
import {
  canAllocateSubagentPane,
  REX_MAX_SUBAGENT_PANES,
} from "./protocol-kernel.ts";
import {
  clampRexShellTimeoutS,
  computeRexCommandTimeoutMs,
  REX_DEFAULT_MAX_TIMEOUT_S,
} from "./supervision-kernel.ts";

export interface RexShellExecResult {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly killed: boolean;
  readonly output: string;
}

export interface RexShellAdapterOptions {
  readonly client?: RexClient;
  readonly cwd?: string;
  readonly defaultTimeoutS?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extraAllowlist?: readonly string[];
  readonly keepOpenOnFailure?: boolean;
  readonly maxSubagentPanes?: number;
  readonly maxTimeoutS?: number;
  readonly preExec?: (command: string) => string | undefined;
  readonly remoteHost?: string;
  readonly sessionLabel?: string;
}

export interface RexSubagentPaneHandle {
  readonly blockId: string;
  readonly label: string;
  readonly sessionId: string;
}

export interface RexShellAdapter {
  readonly activeSubagentPanes: () => readonly RexSubagentPaneHandle[];
  readonly closeSubagentPane: (blockId: string) => Promise<boolean>;
  readonly defaultTimeoutS: number;
  readonly exec: (
    command: string,
    timeoutS: number
  ) => Effect.Effect<RexShellExecResult, Error>;
  readonly maxSubagentPanes: number;
  readonly maxTimeoutS: number;
  readonly openSubagentPane: (
    subagentId: string,
    argv: readonly string[]
  ) => Promise<RexSubagentPaneHandle>;
  readonly preExec?: (command: string) => string | undefined;
  readonly sessionLabel: string;
}

interface RexRunJsonShape {
  readonly block_ids?: readonly string[];
  readonly exit_code?: number;
  readonly session_id?: string;
}

export const filterRexSafeEnv = (
  env: Readonly<Record<string, string | undefined>>,
  extraAllowlist?: readonly string[]
): Readonly<Record<string, string>> =>
  filterSafeSubprocessEnv(env, {
    ...(extraAllowlist === undefined ? {} : { extraAllowlist }),
    allowLionPrefix: true,
    inherit: "core",
  });

export const buildSafeRexRunArgs = (params: {
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly focus?: boolean;
  readonly keepOpen?: boolean;
  readonly label: string;
  readonly sessionLabel: string;
  readonly wait?: boolean;
}): readonly string[] => {
  const args = [
    "run",
    "-s",
    params.sessionLabel,
    "--label",
    params.label,
    "--shell=none",
    "--json",
  ] as string[];
  if (params.cwd) {
    args.push("-c");
    args.push(params.cwd);
  }
  if (params.focus === false) {
    args.push("--focus=false");
  }
  if (params.keepOpen) {
    args.push("--keep-open");
  }
  if (params.wait) {
    args.push("--wait");
  }
  args.push("--");
  for (const a of params.argv) {
    args.push(a);
  }
  return args;
};

export const createRexShellAdapter = (
  options: RexShellAdapterOptions = {}
): RexShellAdapter => {
  const client =
    options.client ??
    createRexClient(
      options.remoteHost === undefined ? {} : { server: options.remoteHost }
    );
  const defaultTimeoutS = options.defaultTimeoutS ?? 30;
  const maxTimeoutS = options.maxTimeoutS ?? REX_DEFAULT_MAX_TIMEOUT_S;
  const sessionLabel = options.sessionLabel ?? "lion-agent";
  const maxSubagentPanes = Math.min(
    options.maxSubagentPanes ?? REX_MAX_SUBAGENT_PANES,
    REX_MAX_SUBAGENT_PANES
  );
  const activePanes = new Map<string, RexSubagentPaneHandle>();
  const ensureSession = async () => {
    const ls = await client.runCommand(["ls", "--json"]);
    if (ls.exitCode === 0 && ls.stdout.includes(sessionLabel)) {
      return;
    }
    const newArgs = ["new", sessionLabel] as string[];
    if (options.cwd) {
      newArgs.push("-c");
      newArgs.push(options.cwd);
    }
    newArgs.push("--json");
    await client.runCommand(newArgs);
  };
  const adapterObj = {
    activeSubagentPanes: () => Array.from(activePanes.values()),
    closeSubagentPane: async (blockId: string) => {
      const handle = activePanes.get(blockId);
      if (!handle) {
        return false;
      }
      try {
        await client.callApi("block.close", {
          block_id: handle.blockId,
          session_id: handle.sessionId,
        });
      } catch (err) {}
      activePanes.delete(blockId);
      return true;
    },
    defaultTimeoutS,
    exec: (command: string, timeoutS: number) =>
      Effect.tryPromise({
        catch: (error) =>
          error instanceof Error ? error : new Error(String(error)),
        try: async () => {
          const startedAt = Date.now();
          if (command.trim().length === 0) {
            return {
              durationMs: 0,
              exitCode: 1,
              killed: false,
              output: "Empty command rejected.",
            };
          }
          await ensureSession();
          const safeEnv = filterRexSafeEnv(
            options.env ?? process.env,
            options.extraAllowlist
          );
          const envPrefix = Object.entries(safeEnv).map(
            (kv) => `${kv[0]}=${kv[1]}`
          );
          const effectiveTimeout = clampRexShellTimeoutS(timeoutS, maxTimeoutS);
          const effectiveTimeoutMs = computeRexCommandTimeoutMs(
            timeoutS,
            maxTimeoutS
          );
          const argv = ["/usr/bin/env", "-i"] as string[];
          for (const ep of envPrefix) {
            argv.push(ep);
          }
          argv.push("/bin/sh");
          argv.push("-c");
          argv.push(command);
          const runParams = {
            argv,
            focus: false,
            keepOpen: options.keepOpenOnFailure ?? true,
            label: `lion-exec-${Date.now()}`,
            sessionLabel,
            wait: true,
          } as Record<string, unknown>;
          if (options.cwd !== undefined) {
            runParams.cwd = options.cwd;
          }
          const args = buildSafeRexRunArgs(
            runParams as unknown as Parameters<typeof buildSafeRexRunArgs>[0]
          );
          const res = await client.runCommand(
            args,
            options.cwd,
            effectiveTimeoutMs
          );
          let parsed = null as RexRunJsonShape | null;
          try {
            parsed = JSON.parse(res.stdout) as RexRunJsonShape;
          } catch (err) {
            parsed = null;
          }
          let output = res.stdout.trim();
          const blockId =
            parsed && parsed.block_ids ? parsed.block_ids[0] : undefined;
          const sessionId =
            (parsed ? parsed.session_id : undefined) ?? sessionLabel;
          if (blockId) {
            try {
              output = await client.captureTerminalFormat(
                sessionId,
                blockId,
                "text"
              );
            } catch (err) {}
          }
          const exitCode =
            parsed && typeof parsed.exit_code === "number"
              ? (parsed.exit_code as number)
              : res.exitCode;
          const killed =
            res.stderr.toLowerCase().includes("timed out") ||
            effectiveTimeout <= 0;
          return {
            durationMs: Date.now() - startedAt,
            exitCode,
            killed,
            output,
          };
        },
      }),
    maxSubagentPanes,
    maxTimeoutS,
    openSubagentPane: async (subagentId: string, argv: readonly string[]) => {
      if (!canAllocateSubagentPane(activePanes.size, maxSubagentPanes)) {
        throw new Error(
          `Rex subagent pane cap reached (${activePanes.size}/${maxSubagentPanes})`
        );
      }
      await ensureSession();
      const label = `lion-subagent-${subagentId}`;
      const paneParams = {
        argv,
        focus: false,
        keepOpen: true,
        label,
        sessionLabel,
        wait: false,
      } as Record<string, unknown>;
      if (options.cwd !== undefined) {
        paneParams.cwd = options.cwd;
      }
      const args = buildSafeRexRunArgs(
        paneParams as unknown as Parameters<typeof buildSafeRexRunArgs>[0]
      );
      const res = await client.runCommand(args, options.cwd);
      if (res.exitCode !== 0) {
        throw new Error(
          `Failed to open Rex subagent pane: ${res.stderr.trim()}`
        );
      }
      const parsed = JSON.parse(res.stdout) as RexRunJsonShape;
      const blockId = parsed.block_ids ? parsed.block_ids[0] : undefined;
      const sessionId = parsed.session_id ?? sessionLabel;
      if (!blockId) {
        throw new Error("Rex did not return a block_id for subagent pane.");
      }
      const handle = { blockId, label, sessionId };
      activePanes.set(blockId, handle);
      return handle;
    },
    sessionLabel,
  } as Record<string, unknown>;
  if (options.preExec !== undefined) {
    adapterObj.preExec = options.preExec;
  }
  return adapterObj as unknown as RexShellAdapter;
};
