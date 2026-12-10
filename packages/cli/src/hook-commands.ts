/**
 * Effect CLI subcommands `lion hook <event>` and `lion hooks <install|check|uninstall>` for composable multi-host agent hook execution and ownership-safe installation.
 */

import { Console, Effect, Option } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { toUserError } from "./ast-commands.ts";
import {
  ALL_HOOK_HOSTS,
  checkHooks,
  installHooks,
  uninstallHooks,
} from "./hook-install.ts";
import {
  type HookEvent,
  type HookHost,
  isValidHookEvent,
  isValidHookHost,
} from "./hook-kernel.ts";
import {
  parseHookPayloadSafe,
  readOptionalStdinText,
  runContributors,
} from "./hook-runner.ts";

const resolveHostFilter = (hostArg: string): readonly HookHost[] => {
  const norm = hostArg.trim().toLowerCase();
  if (norm === "all") {
    return ALL_HOOK_HOSTS;
  }
  if (isValidHookHost(norm)) {
    return [norm as HookHost];
  }
  throw new Error(
    `Unsupported hook host: ${hostArg} (expected all, claude, codex, or antigravity)`
  );
};

const hookEventArg = Argument.String("event").pipe(
  Argument.withDescription(
    "Lifecycle hook event (SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop, SubagentStop)"
  ),
  Argument.optional
);

const hookHostFlag = Flag.String("host").pipe(
  Flag.withDescription("Agent host adapter (claude, codex, or antigravity)"),
  Flag.withDefault("claude")
);

const hookCwdFlag = Flag.String("cwd").pipe(
  Flag.withDescription("Repository working directory"),
  Flag.optional
);

const hookSessionFlag = Flag.String("session-id").pipe(
  Flag.withDescription(
    "Optional session identifier for once-per-session deduplication and Antigravity spooling"
  ),
  Flag.optional
);

const hookPayloadFlag = Flag.String("payload").pipe(
  Flag.withDescription(
    "Optional inline JSON hook payload (defaults to reading stdin when piped)"
  ),
  Flag.optional
);

const hookDeadlineFlag = Flag.Int("deadline-ms").pipe(
  Flag.withDescription("Optional execution deadline override in milliseconds"),
  Flag.optional
);

const hooksHostFilterFlag = Flag.String("host").pipe(
  Flag.withDescription(
    "Target agent host (all, claude, codex, or antigravity)"
  ),
  Flag.withDefault("all")
);

const hooksCommandPrefixFlag = Flag.String("command").pipe(
  Flag.withDescription("Override CLI command prefix written into hook configs"),
  Flag.optional
);

const hooksDryRunFlag = Flag.Boolean("dry-run").pipe(
  Flag.withDescription("Preview config updates without writing to disk"),
  Flag.withDefault(false)
);

const hooksInstallSubcommand = Command.make(
  "install",
  {
    command: hooksCommandPrefixFlag,
    cwd: hookCwdFlag,
    dryRun: hooksDryRunFlag,
    host: hooksHostFilterFlag,
  },
  (args) =>
    Effect.gen(function* () {
      const hosts = yield* Effect.try({
        catch: toUserError,
        try: () => resolveHostFilter(args.host),
      });
      const cwd = Option.getOrUndefined(args.cwd) ?? process.cwd();
      const commandPrefix = Option.getOrUndefined(args.command);
      const res = yield* Effect.try({
        catch: toUserError,
        try: () =>
          installHooks({
            cwd,
            dryRun: args.dryRun,
            hosts,
            ...(commandPrefix === undefined ? {} : { commandPrefix }),
          }),
      });
      return yield* Console.log(JSON.stringify(res, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Install Lion hooks into Claude Code, Codex, and/or Antigravity configs with ownership-safe merging"
  )
);

const hooksCheckSubcommand = Command.make(
  "check",
  {
    command: hooksCommandPrefixFlag,
    cwd: hookCwdFlag,
    host: hooksHostFilterFlag,
  },
  (args) =>
    Effect.gen(function* () {
      const hosts = yield* Effect.try({
        catch: toUserError,
        try: () => resolveHostFilter(args.host),
      });
      const cwd = Option.getOrUndefined(args.cwd) ?? process.cwd();
      const commandPrefix = Option.getOrUndefined(args.command);
      const res = yield* Effect.try({
        catch: toUserError,
        try: () =>
          checkHooks({
            cwd,
            hosts,
            ...(commandPrefix === undefined ? {} : { commandPrefix }),
          }),
      });
      yield* Console.log(JSON.stringify(res, null, 2));
      if (!res.inSync) {
        return yield* Effect.fail(
          new Error(
            "Hook configurations have drifted from expected Lion hook definitions."
          )
        );
      }
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Verify Claude Code, Codex, and/or Antigravity hook configs match expected Lion hook entries without drift"
  )
);

const hooksUninstallSubcommand = Command.make(
  "uninstall",
  { cwd: hookCwdFlag, dryRun: hooksDryRunFlag, host: hooksHostFilterFlag },
  (args) =>
    Effect.gen(function* () {
      const hosts = yield* Effect.try({
        catch: toUserError,
        try: () => resolveHostFilter(args.host),
      });
      const cwd = Option.getOrUndefined(args.cwd) ?? process.cwd();
      const res = yield* Effect.try({
        catch: toUserError,
        try: () => uninstallHooks({ cwd, dryRun: args.dryRun, hosts }),
      });
      return yield* Console.log(JSON.stringify(res, null, 2));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withDescription(
    "Remove ONLY Lion-owned hook entries from Claude Code, Codex, and/or Antigravity configs while preserving user hooks"
  )
);

export const hookCommand = Command.make(
  "hook",
  {
    cwd: hookCwdFlag,
    deadlineMs: hookDeadlineFlag,
    event: hookEventArg,
    host: hookHostFlag,
    payload: hookPayloadFlag,
    sessionId: hookSessionFlag,
  },
  (args) =>
    Effect.gen(function* () {
      const rawEventOpt = Option.getOrUndefined(args.event);
      if (rawEventOpt === undefined) {
        return yield* Effect.fail(
          new Error(
            "Specify a hook event (SessionStart, PreInvocation, PreToolUse, PostToolUse, Stop, SubagentStop) or subcommand (install, check, uninstall)"
          )
        );
      }
      const rawEvent = rawEventOpt;
      if (!isValidHookEvent(rawEvent)) {
        return yield* Effect.fail(
          new Error(`Unsupported hook event: ${rawEvent}`)
        );
      }
      const rawHost = args.host.trim().toLowerCase();
      if (!isValidHookHost(rawHost)) {
        return yield* Effect.fail(
          new Error(`Unsupported hook host: ${args.host}`)
        );
      }
      const inlinePayload = Option.getOrUndefined(args.payload);
      const rawPayloadText =
        inlinePayload === undefined
          ? yield* Effect.tryPromise({
              catch: toUserError,
              try: () => readOptionalStdinText(),
            })
          : inlinePayload;
      const payload = parseHookPayloadSafe(rawPayloadText);
      const cwd =
        Option.getOrUndefined(args.cwd) ?? payload.cwd ?? process.cwd();
      const sessionId = Option.getOrUndefined(args.sessionId);
      const deadlineMs = Option.getOrUndefined(args.deadlineMs);
      const result = yield* Effect.tryPromise({
        catch: toUserError,
        try: () =>
          runContributors({
            cwd,
            event: rawEvent as HookEvent,
            host: rawHost as HookHost,
            payload,
            ...(sessionId === undefined ? {} : { sessionId }),
            ...(deadlineMs === undefined ? {} : { deadlineMs }),
          }),
      });
      if (result.exitCode === 2) {
        process.exitCode = 2;
        yield* Console.error(result.refusalReasons.join("; "));
      }
      return yield* Console.log(JSON.stringify(result.hostOutput));
    }).pipe(Effect.mapError(toUserError))
).pipe(
  Command.withSubcommands([
    hooksInstallSubcommand,
    hooksCheckSubcommand,
    hooksUninstallSubcommand,
  ]),
  Command.withDescription(
    "Run or manage composable multi-host Lion agent hooks (hook <event> | hook install|check|uninstall)"
  )
);
