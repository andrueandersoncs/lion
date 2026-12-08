// Generated from specs/cli/hook-bin.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zero-core, zero-Effect standalone fast entrypoint for Lion lifecycle hooks (`dist/hook.mjs`): boots in ~15-35ms instead of ~230ms by importing only node:fs/path, hook-kernel, and hook-runner.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type HookEvent, type HookHost, isValidHookEvent, isValidHookHost } from "./hook-kernel.ts";
import { type HookRunOptions, parseHookPayloadSafe, readOptionalStdinText, runContributors } from "./hook-runner.ts";

export interface ParsedFastHookArgs {
  readonly cwd?: string | undefined;
  readonly deadlineMs?: number | undefined;
  readonly event?: string | undefined;
  readonly host: string;
  readonly payload?: string | undefined;
  readonly sessionId?: string | undefined;
}

/** Parses `hook [--host <h>] [--cwd <d>] [--session-id <s>] [--payload <p>] [--deadline-ms <n>] <event>` without loading Effect CLI. */
export const parseFastHookArgv = (argv: readonly string[]): ParsedFastHookArgs => {
  let host = "claude";
  let cwd: string | undefined;
  let sessionId: string | undefined;
  let payload: string | undefined;
  let deadlineMs: number | undefined;
  let event: string | undefined;
  let i = 0;
  if ((i < argv.length) && (argv[i] === "hook")) {
    i = 1;
  }
  while (i < argv.length) {
    {
      const tok = argv[i] ?? "";
      if (tok === "--host") {
        {
          host = argv[(i + 1)] ?? "claude";
          i += 2;
        }
      } else if (tok === "--cwd") {
        {
          cwd = argv[(i + 1)];
          i += 2;
        }
      } else if (tok === "--session-id") {
        {
          sessionId = argv[(i + 1)];
          i += 2;
        }
      } else if (tok === "--payload") {
        {
          payload = argv[(i + 1)];
          i += 2;
        }
      } else if (tok === "--deadline-ms") {
        {
          const n = Number(argv[(i + 1)]);
          if (Number.isFinite(n)) {
            deadlineMs = Math.floor(n);
          }
          i += 2;
        }
      } else {
        {
          if ((event === undefined) && !(tok.startsWith("-"))) {
            event = tok;
          }
          i += 1;
        }
      }
    }
  }
  return { cwd, deadlineMs, event, host, payload, sessionId };
};

/** Executes a Lion lifecycle hook via the lightweight zero-core/zero-Effect fast runner. */
export const runFastHookCli = async (argv: readonly string[]): Promise<number> => {
  const parsed = parseFastHookArgv(argv);
  const rawEvent = parsed.event ?? "";
  if (!(isValidHookEvent(rawEvent))) {
    {
      process.stderr.write(`Unsupported hook event: ${rawEvent}\n`);
      return 1;
    }
  }
  const rawHost = (parsed.host.trim()).toLowerCase();
  if (!(isValidHookHost(rawHost))) {
    {
      process.stderr.write(`Unsupported hook host: ${parsed.host}\n`);
      return 1;
    }
  }
  const rawPayloadText = parsed.payload !== undefined ? parsed.payload : (await readOptionalStdinText());
  const payload = parseHookPayloadSafe(rawPayloadText);
  const cwd = parsed.cwd ?? (payload.cwd ?? process.cwd());
  const baseInput = { cwd, "event": (rawEvent as HookEvent), "host": (rawHost as HookHost), payload } as Record<string, unknown>;
  if (parsed.sessionId !== undefined) {
    baseInput["sessionId"] = parsed.sessionId;
  }
  if (parsed.deadlineMs !== undefined) {
    baseInput["deadlineMs"] = parsed.deadlineMs;
  }
  const result = await runContributors(((baseInput as unknown) as HookRunOptions));
  if (result.exitCode === 2) {
    process.stderr.write(`${result.refusalReasons.join("; ")}\n`);
  }
  process.stdout.write(`${JSON.stringify(result.hostOutput)}\n`);
  return result.exitCode;
};

if (import.meta.main) {
  {
    (runFastHookCli(process.argv.slice(2))).then(((code: number) => {
  if (code !== 0) {
    process.exitCode = code;
  }
}));
  }
}
