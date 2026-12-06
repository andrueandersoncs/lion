import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
// biome-ignore lint/performance/noNamespaceImport: Intentionally importing everything to passthrough to Lion
import * as OpenTUI from "@opentui/core";
import { Effect } from "effect";
import agent from "./agent.json";
import {
  createSqliteSharedBoard,
  resolveDefaultBoardDbPath,
} from "./board-sqlite.ts";
import { isHeadlessCliInvocation, runHeadlessAgentCli } from "./headless.ts";
import { resolveAgentModelFromEnv } from "./models.ts";
import {
  createAgentHost,
  createNodeWorkspace,
  resolveDefaultAgentShellAdapter,
} from "./runtime.ts";

const cliArgs = process.argv.slice(2);
if (isHeadlessCliInvocation(cliArgs)) {
  const exitCode = await runHeadlessAgentCli(cliArgs);
  process.exit(exitCode);
}

const resolved = resolveAgentModelFromEnv();
const defaultRexShell = resolveDefaultAgentShellAdapter({ argv: cliArgs });
const agentId = process.env.LION_AGENT_ID?.trim() || "lion-agent-tui";
const sharedBoard =
  process.env.LION_BOARD_EPHEMERAL === "1"
    ? undefined
    : createSqliteSharedBoard({ storePath: resolveDefaultBoardDbPath() });

const renderer = await OpenTUI.createCliRenderer({ exitOnCtrlC: true });
const LionHost = await Effect.runPromise(
  createAgentHost({
    agentId,
    autoCompactMode: resolved.autoCompactMode,
    ...(sharedBoard === undefined ? {} : { board: sharedBoard }),
    compactThreshold: resolved.compactThreshold,
    contextLimit: resolved.contextLimit,
    ...(resolved.contextWindow === undefined
      ? {}
      : { contextWindow: resolved.contextWindow }),
    model: resolved.model,
    ...(resolved.pricingPerMillionTokens === undefined
      ? {}
      : { pricingPerMillionTokens: resolved.pricingPerMillionTokens }),
    ...(defaultRexShell === undefined ? {} : { shell: defaultRexShell }),
    systemPrompt: resolved.systemPrompt,
    workspace: createNodeWorkspace(),
  })
);
if (sharedBoard !== undefined) {
  await sharedBoard
    .setPresence({
      agentId,
      channel: "general",
      role: "lion-agent",
      status: "active",
    })
    .catch(() => undefined);
}

const node = Effect.runSync(
  run(agent, { ...stdlib, LionHost, OpenTUI, renderer })
);

renderer.root.add(node);
