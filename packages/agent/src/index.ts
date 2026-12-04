import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
// biome-ignore lint/performance/noNamespaceImport: Intentionally importing everything to passthrough to Lion
import * as OpenTUI from "@opentui/core";
import { Effect } from "effect";
import agent from "./agent.json";
import { resolveAgentModelFromEnv } from "./models.ts";
import { createAgentHost, createNodeWorkspace } from "./runtime.ts";

const resolved = resolveAgentModelFromEnv();

const renderer = await OpenTUI.createCliRenderer({ exitOnCtrlC: true });
const LionHost = await Effect.runPromise(
  createAgentHost({
    autoCompactMode: resolved.autoCompactMode,
    compactThreshold: resolved.compactThreshold,
    contextLimit: resolved.contextLimit,
    ...(resolved.contextWindow === undefined
      ? {}
      : { contextWindow: resolved.contextWindow }),
    model: resolved.model,
    ...(resolved.pricingPerMillionTokens === undefined
      ? {}
      : { pricingPerMillionTokens: resolved.pricingPerMillionTokens }),
    systemPrompt: resolved.systemPrompt,
    workspace: createNodeWorkspace(),
  })
);

const node = Effect.runSync(
  run(agent, {
    ...stdlib,
    LionHost,
    OpenTUI,
    renderer,
  })
);

renderer.root.add(node);
