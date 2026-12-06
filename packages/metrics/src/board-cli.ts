// Generated from specs/metrics/board-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/board-cli.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type BoardSnapshot, verifyBoardFormalModels } from "../../agent/src/board.ts";
import { createSqliteSharedBoard } from "../../agent/src/board-sqlite.ts";
import { ackCoordBoardFeedMessage, mergeCoordSessionsIntoPresence, readCoordSnapshot, recordCoordBoardFeedMessage, resolveCoordBoardFeedMessage } from "../../cli/src/agent-coord-sqlite.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { REPOSITORY } from "./sources.ts";

export interface BoardCliOptions {
  readonly ackId?: string | undefined;
  readonly agentId?: string | undefined;
  readonly author?: string | undefined;
  readonly body?: string | undefined;
  readonly byMsgId?: string | undefined;
  readonly channel?: string | undefined;
  readonly claimStatement?: string | undefined;
  readonly claimTopic?: string | undefined;
  readonly command: string;
  readonly contradictsId?: string | undefined;
  readonly expectedRevision?: number | undefined;
  readonly help: boolean;
  readonly id?: string | undefined;
  readonly json: boolean;
  readonly kind?: string | undefined;
  readonly limit?: number | undefined;
  readonly mentions: readonly string[];
  readonly note?: string | undefined;
  readonly path?: string | undefined;
  readonly program?: string | undefined;
  readonly proof?: string | undefined;
  readonly replyTo?: string | undefined;
  readonly requireProof: boolean;
  readonly resolveId?: string | undefined;
  readonly role?: string | undefined;
  readonly status?: string | undefined;
  readonly storePath?: string | undefined;
  readonly supersedesId?: string | undefined;
  readonly targetId?: string | undefined;
  readonly taskId?: string | undefined;
  readonly unknownFlags: readonly string[];
}

export const BOARD_CLI_USAGE = ((((((((((((((("Usage: bun run board <command> [arg] [options]\n\n" + "Commands:\n") + "  status                 [--channel <ch>] [--agent <id>] [--limit <n>] Show shared messaging board snapshot\n") + "  post                   --author <id> --body <text> [--channel <ch>] [--kind note|question|answer|handoff|claim|decision|blocker|proof|alert|resolution]\n") + "                         [--reply-to <id>] [--mention a,b] [--task <id>] [--path <p>] [--claim-topic <t>] [--supersedes <id>] [--contradicts <id>]\n") + "                         [--proof '<lion-json>'] [--require-proof] [--ack <id>] [--resolve <id>]\n") + "  ack <msg-id>           --agent <id> [--note <text>] Acknowledge a board message\n") + "  resolve <msg-id>       --agent <id> [--by-msg <id>] Resolve an open question, blocker, or handoff\n") + "  inbox                  --agent <id> Show derived unread @mentions for an agent\n") + "  presence               --agent <id> [--role worker|lion-agent|operator] [--status active|idle|blocked|offline] [--channel <ch>] [--task <id>]\n") + "  eval '<lion-json>'     Run read-only Datalog, why, assuming, db/search, proof/prove, proof/smt, or TLA+ over the shared board\n") + "  commit '<lion-json>'   Atomically commit board/* facts or deductive rules (host-only board/proof forbidden)\n") + "  verify                 Verify board-formal-spec.lion.json and board-tla-model.lion.json directly in Lion\n\n") + "Global options:\n") + "  --store <path>         Override shared SQLite WAL path (default: <git-common-dir>/lion-project.sqlite)\n") + "  --json                 Emit structured JSON output\n") + "  --help                 Show this help message\n";

export const formatBoardStatusHuman = (snap: BoardSnapshot): string => {
  const lines: string[] = [`Lion Shared Messaging Board (${snap.storePath ?? "memory"}, rev=${snap.revision})`, `  messages=${snap.stats.totalMessages} | open=${snap.stats.openItems} (blockers=${snap.stats.openBlockers}) | activeClaims=${snap.stats.activeClaims} | verifiedProofs=${snap.stats.verifiedProofs} | contradictions=${snap.stats.unresolvedContradictions} | agents=${snap.stats.activeAgents}`];
  if (snap.presence.length > 0) {
    {
      lines.push("  Active agents:");
      for (const p of snap.presence.slice(0, 12)) {
        {
          lines.push(`    ${p.agentId} [${p.role} · ${p.status} · #${p.channel}]${p.taskId.length > 0 ? `: ${p.taskId}` : ""}`);
        }
      }
    }
  }
  if (snap.contradictions.some(((c) => c.unresolved))) {
    {
      lines.push("  Unresolved contradictions:");
      for (const c of snap.contradictions) {
        {
          if (c.unresolved) {
            {
              lines.push(`    ! ${c.idA} <-> ${c.idB}: ${c.reason}`);
            }
          }
        }
      }
    }
  }
  if (snap.openItems.length > 0) {
    {
      lines.push("  Open items:");
      for (const item of snap.openItems.slice(0, 10)) {
        {
          lines.push(`    [${item.kind}] ${item.msgId} (#${item.channel}, by ${item.author}${item.taskId.length > 0 ? `, task=${item.taskId}` : ""}): ${item.body}`);
        }
      }
    }
  }
  if (snap.messages.length > 0) {
    {
      lines.push("  Recent messages:");
      for (const m of snap.messages.slice(0, 12)) {
        {
          const proofTag = m.proof !== undefined ? (m.proof.holds && m.proof.valid ? ` [proof:verified:${m.proof.engine}]` : ` [proof:failed:${m.proof.engine}]`) : "";
          const resolvedTag = m.resolved ? " [resolved]" : "";
          lines.push(`    ${m.id} #${m.channel} (${m.author} · ${m.kind})${proofTag}${resolvedTag}: ${m.body}`);
        }
      }
    }
  }
  return `${lines.join("\n")}\n`;
};

export const loadBoardBriefingForWorker = async (repoRoot: string, storePath: string | undefined, agentId: string, taskId: string): Promise<string> => {
  try {
    {
      const resolved = resolveSharedProjectDbPath(repoRoot, storePath);
      const board = createSqliteSharedBoard({ "storePath": resolved });
      const snap = await board.snapshot({ agentId, "limit": 15 });
      const lines: string[] = [`\n\n## Shared Lion Messaging Board (rev ${snap.revision})`, "Communicate with peer agents, subagents, and Mission Control via `bun run board` (or `board-post`/`board-eval`/`board-commit` tools in `--runner lion`, or `lion_eval`/`lion_commit` via MCP `lion-workspace`). Attach Lion `proof/prove` or `proof/smt` certificates with `--proof '<lion-json>'`."];
      if (snap.inbox.length > 0) {
        {
          lines.push(`Unread @mentions for ${agentId} (${snap.inbox.length}):`);
          for (const item of snap.inbox.slice(0, 5)) {
            {
              lines.push(`- ${item.msgId} (#${item.channel}, from ${item.author}, ${item.kind}): ${item.body}`);
            }
          }
        }
      }
      const taskOpen = snap.openItems.filter(((i) => (i.taskId === taskId) || (i.kind === "blocker")));
      if (taskOpen.length > 0) {
        {
          lines.push(`Open blockers/handoffs (${taskOpen.length}):`);
          for (const item of taskOpen.slice(0, 5)) {
            {
              lines.push(`- [${item.kind}] ${item.msgId} (by ${item.author}): ${item.body}`);
            }
          }
        }
      }
      const unresolved = snap.contradictions.filter(((c) => c.unresolved));
      if (unresolved.length > 0) {
        {
          lines.push(`Unresolved claim contradictions (${unresolved.length}):`);
          for (const c of unresolved.slice(0, 4)) {
            {
              lines.push(`- ${c.idA} vs ${c.idB}: ${c.reason}`);
            }
          }
        }
      }
      try {
        const coord = readCoordSnapshot(resolved);
        const otherPeers = coord.sessions.filter(((p) => (p.agentId !== agentId) && (p.agentId !== `worker:${agentId}`)));
        if (otherPeers.length > 0) {
          lines.push(`Active peer sessions (${otherPeers.length}):`);
          for (const p of otherPeers.slice(0, 8)) {
            {
              const pLocks = (coord.locks.filter(((l) => l.agentId === p.agentId))).map(((l) => l.path));
              const lockTxt = pLocks.length > 0 ? ` | locks: ${(pLocks.slice(0, 4)).join(", ")}` : "";
              lines.push(`- ${p.agentId} [${p.host}, branch=${p.branch}]${p.intent.length > 0 ? `: ${p.intent}` : ""}${lockTxt}`);
            }
          }
        }
      } catch (_coordBriefErr) {
        {

        }
      }
      return `${lines.join("\n")}\n`;
    }
  } catch (_err) {
    {
      return "";
    }
  }
};

export const runBoardCli = async (options: BoardCliOptions, repoRoot: string = REPOSITORY): Promise<void> => {
  if (options.unknownFlags.length > 0) {
    {
      console.error(`Unknown option(s): ${options.unknownFlags.join(", ")}`);
      console.error(BOARD_CLI_USAGE);
      process.exit(2);
    }
  }
  if (options.help || (options.command.length === 0)) {
    {
      process.stdout.write(BOARD_CLI_USAGE);
      return;
    }
  }
  if (options.command === "verify") {
    {
      const checks = verifyBoardFormalModels();
      const failed = checks.filter(((c) => !(c.holds) || !(c.valid)));
      if (options.json) {
        {
          process.stdout.write(`${JSON.stringify({ checks, "ok": (failed.length === 0) }, null, 2)}\n`);
        }
      } else {
        {
          for (const c of checks) {
            {
              process.stdout.write(`[${c.holds && c.valid ? "PASS" : "FAIL"}] ${c.name} (${c.kind}): ${c.detail}\n`);
            }
          }
        }
      }
      if (failed.length > 0) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  const resolvedStore = resolveSharedProjectDbPath(repoRoot, options.storePath);
  const board = createSqliteSharedBoard({ "storePath": resolvedStore });
  if (options.command === "status") {
    {
      const snap = await board.snapshot({ ...((options.agentId !== undefined ? { "agentId": options.agentId } : {  })), ...((options.channel !== undefined ? { "channel": options.channel } : {  })), ...((options.limit !== undefined ? { "limit": options.limit } : {  })) });
      let statusSnap = snap;
      try {
        const coord = readCoordSnapshot(resolvedStore);
        const merged = mergeCoordSessionsIntoPresence(snap.presence, coord.sessions);
        statusSnap = { ...(snap), "presence": merged.presence, "stats": { ...(snap.stats), "activeAgents": merged.activeAgents } };
      } catch (_statusCoordErr) {
        {

        }
      }
      if (options.json) {
        {
          process.stdout.write(`${JSON.stringify(statusSnap, null, 2)}\n`);
        }
      } else {
        {
          process.stdout.write(formatBoardStatusHuman(statusSnap));
        }
      }
      return;
    }
  }
  if (options.command === "inbox") {
    {
      const agentId = ((options.agentId ?? "")).trim();
      if (agentId.length === 0) {
        {
          throw new Error("bun run board inbox requires --agent <id>.");
        }
      }
      const snap = await board.snapshot({ agentId, "limit": (options.limit ?? 50) });
      if (options.json) {
        {
          process.stdout.write(`${JSON.stringify({ agentId, "inbox": snap.inbox, "revision": snap.revision }, null, 2)}\n`);
        }
      } else {
        {
          process.stdout.write(`Inbox for ${agentId} (${snap.inbox.length} unread, rev=${snap.revision}):\n`);
          for (const item of snap.inbox) {
            {
              process.stdout.write(`  ${item.msgId} #${item.channel} (${item.author} · ${item.kind}): ${item.body}\n`);
            }
          }
        }
      }
      return;
    }
  }
  if (options.command === "post") {
    {
      const author = (((options.author ?? options.agentId) ?? "operator")).trim();
      const body = (((options.body ?? options.targetId) ?? "")).trim();
      const res = await board.post({ ...((options.ackId !== undefined ? { "ackMessageId": options.ackId } : {  })), author, body, ...((options.channel !== undefined ? { "channel": options.channel } : {  })), ...((options.claimStatement !== undefined ? { "claimStatement": options.claimStatement } : {  })), ...((options.claimTopic !== undefined ? { "claimTopic": options.claimTopic } : {  })), ...((options.contradictsId !== undefined ? { "contradictsId": options.contradictsId } : {  })), ...((options.id !== undefined ? { "id": options.id } : {  })), ...((options.kind !== undefined ? { "kind": options.kind } : {  })), ...((options.mentions.length > 0 ? { "mentions": options.mentions } : {  })), ...((options.path !== undefined ? { "path": options.path } : {  })), ...((options.proof !== undefined ? { "proofProgramJson": options.proof } : {  })), ...((options.replyTo !== undefined ? { "replyTo": options.replyTo } : {  })), "requireValidProof": options.requireProof, ...((options.resolveId !== undefined ? { "resolveMessageId": options.resolveId } : {  })), ...((options.supersedesId !== undefined ? { "supersedesId": options.supersedesId } : {  })), ...((options.taskId !== undefined ? { "taskId": options.taskId } : {  })) });
      if (res.ok) {
        try {
          recordCoordBoardFeedMessage(resolvedStore, { author, body, "channel": (options.channel ?? "general"), "kind": (options.kind ?? "note"), "mentions": options.mentions, "msgId": (res.messageId ?? `msg-${Date.now()}`), "path": (options.path ?? ""), "taskId": (options.taskId ?? "") });
        } catch (_postFeedErr) {
          {

          }
        }
      }
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!(res.ok)) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  if (options.command === "ack") {
    {
      const msgId = (((options.targetId ?? options.ackId) ?? "")).trim();
      const agentId = (((options.agentId ?? options.author) ?? "")).trim();
      if ((msgId.length === 0) || (agentId.length === 0)) {
        {
          throw new Error("bun run board ack <msg-id> requires --agent <id>.");
        }
      }
      const res = await board.ack({ agentId, msgId, ...((options.note !== undefined ? { "note": options.note } : {  })) });
      if (res.ok) {
        try {
          ackCoordBoardFeedMessage(resolvedStore, msgId, agentId);
        } catch (_ackFeedErr) {
          {

          }
        }
      }
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!(res.ok)) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  if (options.command === "resolve") {
    {
      const msgId = (((options.targetId ?? options.resolveId) ?? "")).trim();
      const resolvedBy = (((options.agentId ?? options.author) ?? "operator")).trim();
      if (msgId.length === 0) {
        {
          throw new Error("bun run board resolve <msg-id> requires a message ID.");
        }
      }
      const res = await board.resolve({ msgId, ...((options.byMsgId !== undefined ? { "resolutionMsgId": options.byMsgId } : {  })), resolvedBy });
      if (res.ok) {
        try {
          resolveCoordBoardFeedMessage(resolvedStore, msgId);
        } catch (_resFeedErr) {
          {

          }
        }
      }
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!(res.ok)) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  if (options.command === "presence") {
    {
      const agentId = (((options.agentId ?? options.author) ?? "")).trim();
      if (agentId.length === 0) {
        {
          throw new Error("bun run board presence requires --agent <id>.");
        }
      }
      const res = await board.setPresence({ agentId, ...((options.channel !== undefined ? { "channel": options.channel } : {  })), "role": options.role ?? "worker", ...((options.status !== undefined ? { "status": options.status } : {  })), ...((options.taskId !== undefined ? { "taskId": options.taskId } : {  })) });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!(res.ok)) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  if (options.command === "eval") {
    {
      const prog = (((options.program ?? options.targetId) ?? "")).trim();
      if (prog.length === 0) {
        {
          throw new Error("bun run board eval requires a Lion JSON expression.");
        }
      }
      const res = await board.eval(prog);
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!(res.ok)) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  if (options.command === "commit") {
    {
      const prog = (((options.program ?? options.targetId) ?? "")).trim();
      if (prog.length === 0) {
        {
          throw new Error("bun run board commit requires a Lion JSON mutation program.");
        }
      }
      const res = await board.commit(prog, { ...((options.expectedRevision !== undefined ? { "expectedRevision": options.expectedRevision } : {  })) });
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
      if (!(res.ok)) {
        {
          process.exit(1);
        }
      }
      return;
    }
  }
  throw new Error(`Unknown board command "${options.command}". Run bun run board --help.`);
};
