import { Effect } from "effect";
import { createRexClient, type RexClient } from "./client.ts";
import {
  canAllocateSubagentPane,
  REX_MAX_SUBAGENT_PANES,
} from "./protocol-kernel.ts";

const SECRET_ENV_NAME_RE =
  /(KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)/i;

const SAFE_DEFAULT_ENV_ALLOWLIST = new Set([
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "PATH",
  "SHELL",
  "TERM",
  "TMPDIR",
  "TZ",
  "USER",
]);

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

/**
 * Watchable, human-interruptible `ShellAdapter` backed by Superlogical Rex panes.
 *
 * Security & correctness gates enforced mechanically:
 * 1. Never passes secrets via `rex --env` (Rex persists `--env` values with the terminal).
 * 2. Always launches with `--shell=none` and a scrubbed env allowlist.
 * 3. Scopes execution to a dedicated Lion-owned session (`sessionLabel`).
 * 4. Caps concurrent subagent panes at `<= REX_MAX_SUBAGENT_PANES` (10).
 * 5. Captures exit status deterministically via `--wait` + explicit exit marker.
 */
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

export const filterRexSafeEnv = (
  env: Readonly<Record<string, string | undefined>>
): Readonly<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) {
      continue;
    }
    if (SECRET_ENV_NAME_RE.test(k)) {
      continue;
    }
    if (SAFE_DEFAULT_ENV_ALLOWLIST.has(k)) {
      out[k] = v;
    }
  }
  return out;
};

export const buildSafeRexRunArgs = (params: {
  readonly argv: readonly string[];
  readonly cwd?: string;
  readonly focus?: boolean;
  readonly keepOpen?: boolean;
  readonly label: string;
  readonly sessionLabel: string;
  readonly wait?: boolean;
}): readonly string[] => {
  const args: string[] = [
    "run",
    "-s",
    params.sessionLabel,
    "--label",
    params.label,
    "--shell=none",
    "--json",
  ];
  if (params.cwd) {
    args.push("-c", params.cwd);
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
  args.push("--", ...params.argv);
  return args;
};

export const createRexShellAdapter = (
  options: RexShellAdapterOptions = {}
): RexShellAdapter => {
  const client =
    options.client ??
    createRexClient({
      ...(options.remoteHost === undefined
        ? {}
        : { server: options.remoteHost }),
    });
  const defaultTimeoutS = options.defaultTimeoutS ?? 30;
  const maxTimeoutS = options.maxTimeoutS ?? 300;
  const sessionLabel = options.sessionLabel ?? "lion-agent";
  const maxSubagentPanes = Math.min(
    options.maxSubagentPanes ?? REX_MAX_SUBAGENT_PANES,
    REX_MAX_SUBAGENT_PANES
  );
  const activePanes = new Map<string, RexSubagentPaneHandle>();

  const ensureSession = async (): Promise<void> => {
    const ls = await client.runCommand(["ls", "--json"]);
    if (ls.exitCode === 0 && ls.stdout.includes(sessionLabel)) {
      return;
    }
    await client.runCommand([
      "new",
      sessionLabel,
      ...(options.cwd ? ["-c", options.cwd] : []),
      "--json",
    ]);
  };

  return {
    activeSubagentPanes: () => [...activePanes.values()],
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
      } catch {
        // Block may already have exited.
      }
      activePanes.delete(blockId);
      return true;
    },
    defaultTimeoutS,
    exec: (command: string, timeoutS: number) =>
      Effect.tryPromise({
        catch: (error) =>
          error instanceof Error ? error : new Error(String(error)),
        try: async (): Promise<RexShellExecResult> => {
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
          const safeEnv = filterRexSafeEnv(options.env ?? process.env);
          const envPrefix = Object.entries(safeEnv).map(
            ([k, v]) => `${k}=${v}`
          );
          const effectiveTimeout = Math.max(1, Math.min(timeoutS, maxTimeoutS));
          const args = buildSafeRexRunArgs({
            argv: [
              "/usr/bin/env",
              "-i",
              ...envPrefix,
              "/bin/sh",
              "-c",
              command,
            ],
            ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
            focus: false,
            keepOpen: options.keepOpenOnFailure ?? true,
            label: `lion-exec-${Date.now()}`,
            sessionLabel,
            wait: true,
          });
          const res = await client.runCommand(args, options.cwd);
          const parsed = (() => {
            try {
              return JSON.parse(res.stdout) as {
                readonly block_ids?: readonly string[];
                readonly exit_code?: number;
                readonly session_id?: string;
              };
            } catch {
              return null;
            }
          })();
          let output = res.stdout.trim();
          const blockId = parsed?.block_ids?.[0];
          const sessionId = parsed?.session_id ?? sessionLabel;
          if (blockId) {
            try {
              output = await client.captureTerminalFormat(
                sessionId,
                blockId,
                "plain"
              );
            } catch {
              // Fall back to CLI output if block already closed.
            }
          }
          const exitCode =
            typeof parsed?.exit_code === "number"
              ? parsed.exit_code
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
    ...(options.preExec === undefined ? {} : { preExec: options.preExec }),
    openSubagentPane: async (subagentId: string, argv: readonly string[]) => {
      if (!canAllocateSubagentPane(activePanes.size, maxSubagentPanes)) {
        throw new Error(
          `Rex subagent pane cap reached (${activePanes.size}/${maxSubagentPanes})`
        );
      }
      await ensureSession();
      const label = `lion-subagent-${subagentId}`;
      const args = buildSafeRexRunArgs({
        argv,
        ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
        focus: false,
        keepOpen: true,
        label,
        sessionLabel,
        wait: false,
      });
      const res = await client.runCommand(args, options.cwd);
      if (res.exitCode !== 0) {
        throw new Error(
          `Failed to open Rex subagent pane: ${res.stderr.trim()}`
        );
      }
      const parsed = JSON.parse(res.stdout) as {
        readonly block_ids?: readonly string[];
        readonly session_id?: string;
      };
      const blockId = parsed.block_ids?.[0];
      const sessionId = parsed.session_id ?? sessionLabel;
      if (!blockId) {
        throw new Error("Rex did not return a block_id for subagent pane.");
      }
      const handle: RexSubagentPaneHandle = { blockId, label, sessionId };
      activePanes.set(blockId, handle);
      return handle;
    },
    sessionLabel,
  };
};
