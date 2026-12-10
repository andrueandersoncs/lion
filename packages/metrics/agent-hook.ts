/**
 * CLI entrypoint for AI-agent PreToolUse / PostToolUse hooks (`.claude/settings.json`).
 *
 * Usage:
 *   bun run packages/metrics/agent-hook.ts --pre-edit [--file <path>]
 *   bun run packages/metrics/agent-hook.ts --post-edit [--file <path>]
 */

import { readFileSync } from "node:fs";
import {
  checkGeneratedFileEdit,
  checkPostEditFeedback,
} from "./src/agent-hook.ts";
import { assertKnownFlags, readArguments } from "./src/report.ts";
import { REPOSITORY } from "./src/sources.ts";

const readTargetFileFromStdin = (): string | undefined => {
  if (process.stdin.isTTY) {
    return undefined;
  }
  try {
    const raw = readFileSync(0, "utf8").trim();
    if (raw.length === 0) {
      return undefined;
    }
    const payload = JSON.parse(raw) as {
      readonly file_path?: unknown;
      readonly path?: unknown;
      readonly tool_input?: {
        readonly file_path?: unknown;
        readonly path?: unknown;
      };
    };
    const candidate =
      payload.tool_input?.file_path ??
      payload.tool_input?.path ??
      payload.file_path ??
      payload.path;
    return typeof candidate === "string" && candidate.length > 0
      ? candidate
      : undefined;
  } catch {
    return undefined;
  }
};

const args = readArguments(process.argv.slice(2), ["file"]);
assertKnownFlags("agent-hook", args, ["file", "post-edit", "pre-edit"]);

const targetFile = args.option("file") ?? readTargetFileFromStdin();
if (targetFile === undefined) {
  process.exit(0);
}

if (args.flag("pre-edit")) {
  const decision = checkGeneratedFileEdit(REPOSITORY, targetFile);
  if (!decision.allowed) {
    console.error(decision.reason);
    process.exit(2);
  }
} else if (args.flag("post-edit")) {
  const notices = checkPostEditFeedback(REPOSITORY, targetFile);
  for (const notice of notices) {
    console.error(`[lion-hook:${notice.kind}] ${notice.message}`);
  }
}
