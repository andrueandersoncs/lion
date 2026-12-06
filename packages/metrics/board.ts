// Generated from specs/metrics/board-entry.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/board.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type BoardCliOptions, runBoardCli } from "./src/board-cli.ts";
import { parseOptionalNum, readArguments } from "./src/report.ts";

export const KNOWN_BOARD_FLAGS: readonly string[] = ["help", "json", "require-proof"];

export const parseBoardArgs = (argv: readonly string[]): BoardCliOptions => {
  const args = readArguments(argv, ["ack", "agent", "author", "body", "by-msg", "channel", "claim-statement", "claim-topic", "contradicts", "expected-rev", "id", "kind", "limit", "mention", "note", "path", "program", "proof", "reply-to", "resolve", "role", "status", "store", "supersedes", "task"]);
  const mentions: string[] = [] as string[];
  for (const entry of args.optionAll("mention")) {
    {
      for (const part of entry.split(",")) {
        {
          const trimmed = part.trim();
          if (trimmed.length > 0) {
            {
              mentions.push(trimmed);
            }
          }
        }
      }
    }
  }
  return { "ackId": args.option("ack"), "agentId": args.option("agent"), "author": args.option("author"), "body": args.option("body"), "byMsgId": args.option("by-msg"), "channel": args.option("channel"), "claimStatement": args.option("claim-statement"), "claimTopic": args.option("claim-topic"), "command": (args.rest[0] ?? ""), "contradictsId": args.option("contradicts"), "expectedRevision": parseOptionalNum(args.option("expected-rev")), "help": args.flag("help"), "id": args.option("id"), "json": args.flag("json"), "kind": args.option("kind"), "limit": parseOptionalNum(args.option("limit")), mentions, "note": args.option("note"), "path": args.option("path"), "program": args.option("program"), "proof": args.option("proof"), "replyTo": args.option("reply-to"), "requireProof": args.flag("require-proof"), "resolveId": args.option("resolve"), "role": args.option("role"), "status": args.option("status"), "storePath": args.option("store"), "supersedesId": args.option("supersedes"), "targetId": args.rest[1], "taskId": args.option("task"), "unknownFlags": args.unknownFlags(KNOWN_BOARD_FLAGS) };
};

if (import.meta.main) {
  ((async () => await runBoardCli(parseBoardArgs(process.argv.slice(2)))))();
}
