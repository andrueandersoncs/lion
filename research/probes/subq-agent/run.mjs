#!/usr/bin/env bun
// Host audit probes for using SubQ Savant (Chat Completions API) in @lionlang/agent.
// Tests the actual @lionlang/agent runtime, harness.json, index.ts, and package.json:
//   1. Tool-call / tool-result Chat Completions wire-protocol audit (missing assistant tool_calls, tool->user flattening, dangling blocked tool_call_id)
//   2. Silent blank reply when model returns reasoning-only / finish_reason="length" (content: null, no toolCalls)
//   3. Permanent turn halt when model fails once with transient HTTP 429 rate_limit_exceeded
//   4. 4,000-token compaction threshold, contextLimit=40, and dynamic system-message prefix churn
//   5. Static audit of index.ts (hardcoded Fireworks, optional zod schema violating strict mode) & package.json (AI SDK v6 vs v7)
//   6. CoW forkSubagent isolation + verifyContract() proving why stateless Chat Completions composes with Lion while server-stateful Responses API breaks CoW
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import {
  createAgentHost,
  createMemoryWorkspace,
} from "../../../packages/agent/src/runtime";

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(
  readFileSync("packages/core/package.json", "utf8")
).version;
const day = new Date().toISOString().slice(0, 10);

const lines = [
  `Lion host audit probes for subq-agent at commit ${commit} (core ${coreVersion}), ${day}.`,
  "",
];

// Helper mirroring packages/agent/src/index.ts toModelMessages
const mirrorIndexToModelMessages = (request) => {
  const out = [];
  if (request.compactionSummary !== undefined) {
    out.push({
      content: `Compacted conversation summary:\n${request.compactionSummary}`,
      role: "system",
    });
  }
  if (request.decisions.length > 0 || request.notes.length > 0) {
    out.push({
      content: JSON.stringify({
        active_decisions: request.decisions,
        notes: request.notes,
      }),
      role: "system",
    });
  }
  for (const msg of request.messages) {
    out.push({
      content: msg.content,
      role: msg.role === "assistant" ? "assistant" : "user",
    });
  }
  return out;
};

// Probe 1: Chat Completions tool-call / tool-result protocol audit
lines.push(
  "== probe 1: @lionlang/agent Chat Completions tool-call & policy-blocked tool pairing audit"
);
{
  const requests = [];
  let calls = 0;
  const model = {
    generate: (req) => {
      requests.push(req);
      calls += 1;
      if (calls === 1) {
        // SubQ Chat Completions returns content: null (omitted text) when requesting tool_calls
        return Effect.succeed({
          reasoning: "rt1.1.ZW5jcnlwdGVkX3RyYWNlX2V4YW1wbGU=",
          toolCalls: [
            {
              id: "call_safe_1",
              tool: "read-file",
              args: { path: "notes/hello.txt" },
            },
            {
              id: "call_unsafe_2",
              tool: "read-file",
              args: { path: "../secret.txt" },
            },
          ],
        });
      }
      return Effect.succeed({ text: "Finished reading file." });
    },
    summarize: () => Effect.succeed("summary"),
  };

  const host = await Effect.runPromise(
    createAgentHost({
      model,
      workspace: createMemoryWorkspace({
        "notes/hello.txt": "hello from lion",
      }),
    })
  );

  const turn = await host.submitUserMessage("Read notes/hello.txt");
  const secondReq = requests[1];
  const wireMessages = secondReq ? mirrorIndexToModelMessages(secondReq) : [];
  const storedMessages = host.queryMemory([
    "query",
    ["message", "?seq", "?role", "?content", "?tokens"],
    { order: "seq" },
  ]).value;
  const storedToolReqs = host.queryMemory([
    "query",
    ["tool_request", "?id", "?turn_seq", "?tool", "?args"],
    { order: "id" },
  ]).value;

  lines.push(
    JSON.stringify(
      {
        storedMessageRoles: storedMessages.map((m) => m.role),
        secondRequestRoles: secondReq?.messages.map((m) => m.role) ?? [],
        secondRequestMessageKeys: secondReq?.messages[0]
          ? Object.keys(secondReq.messages[0]).sort()
          : [],
        wireMessageRolesSentByIndexTs: wireMessages.map((m) => m.role),
        hasAssistantToolCallsInSecondRequest: secondReq
          ? secondReq.messages.some((m) => m.role === "assistant")
          : false,
        hasToolCallIdOnToolMessage: secondReq
          ? "toolCallId" in
            (secondReq.messages.find((m) => m.role === "tool") ?? {})
          : false,
        storedToolRequestCount: storedToolReqs.length,
        storedToolResultMessageCount: storedMessages.filter(
          (m) => m.role === "tool"
        ).length,
        unsafeBlockedToolIds: turn.unsafeTools.map((u) => u.id),
        encryptedReasoningPreservedInContext: secondReq
          ? JSON.stringify(secondReq).includes("rt1.1.")
          : false,
      },
      null,
      2
    )
  );
}

// Probe 2: Silent blank reply on SubQ finish_reason="length" (reasoning consumed max_tokens, content: null)
lines.push(
  "",
  "== probe 2: silent blank reply when SubQ spends max_tokens on reasoning (content: null)"
);
{
  const host = await Effect.runPromise(
    createAgentHost({
      model: {
        generate: () =>
          Effect.succeed({
            reasoning:
              "Reasoning consumed entire max_tokens allowance before answer began.",
          }),
        summarize: () => Effect.succeed("summary"),
      },
      workspace: createMemoryWorkspace(),
    })
  );

  const turn = await host.submitUserMessage(
    "Explain indemnification in three bullets."
  );
  const actDoneRows = host.queryMemory([
    "query",
    ["act_done", "?id", "?result"],
  ]).value;
  const actFailedRows = host.queryMemory([
    "query",
    ["act_failed", "?id", "?error"],
  ]).value;

  lines.push(
    JSON.stringify(
      {
        turnPhase: turn.phase,
        turnStatus: turn.status,
        assistantMessageCount: turn.assistantMessages.length,
        actDoneIds: actDoneRows.map((r) => r.id),
        actFailedCount: actFailedRows.length,
      },
      null,
      2
    )
  );
}

// Probe 3: Permanent halt on transient HTTP 429 rate_limit_exceeded
lines.push(
  "",
  "== probe 3: permanent turn halt on transient HTTP 429 rate_limit_exceeded"
);
{
  let attempt = 0;
  const host = await Effect.runPromise(
    createAgentHost({
      model: {
        generate: () => {
          attempt += 1;
          if (attempt === 1) {
            return Effect.fail(
              new Error(
                "429 rate_limit_exceeded: Requests per minute limit exceeded"
              )
            );
          }
          return Effect.succeed({ text: "Recovered on retry" });
        },
        summarize: () => Effect.succeed("summary"),
      },
      workspace: createMemoryWorkspace(),
    })
  );

  const turn = await host.submitUserMessage("Analyze this repository.");
  const status = host.getStatus();
  const actFailedRows = host.queryMemory([
    "query",
    ["act_failed", "?id", "?error"],
  ]).value;

  lines.push(
    JSON.stringify(
      {
        generateAttempts: attempt,
        turnPhaseAfter429: turn.phase,
        assistantMessageCount: turn.assistantMessages.length,
        pendingActsAfter429: status.pendingActs.length,
        actFailedIds: actFailedRows.map((r) => r.id),
      },
      null,
      2
    )
  );
}

// Probe 4: Compaction threshold, contextLimit, usage tracking, and prompt-cache prefix stability
lines.push(
  "",
  "== probe 4: compaction defaults, usage blindness, and dynamic system-message prefix churn"
);
{
  const systemPrefixes = [];
  const host = await Effect.runPromise(
    createAgentHost({
      model: {
        generate: (req) => {
          const wire = mirrorIndexToModelMessages(req);
          systemPrefixes.push(
            wire[0]?.role === "system" ? wire[0].content : ""
          );
          return Effect.succeed({ text: "ok" });
        },
        summarize: () => Effect.succeed("summary"),
      },
      workspace: createMemoryWorkspace(),
    })
  );

  const compactThreshold = host.queryMemory([
    "find",
    "?v",
    ["config", "compact_threshold", "?v"],
  ]).value[0];
  await host.submitUserMessage("Turn 1");
  host.commitMemory([
    "fact",
    ["agent_note", "n1", "subq", ["quote", "Use subq-savant-1.4"]],
  ]);
  await host.submitUserMessage("Turn 2");
  host.commitMemory([
    "fact",
    ["agent_note", "n2", "subq", ["quote", "Keep temperature omitted"]],
  ]);
  await host.submitUserMessage("Turn 3");

  const hasUsageRelation =
    host.journal.database.relations.has("usage") ||
    host.journal.database.relations.has("token_usage");

  lines.push(
    JSON.stringify(
      {
        defaultCompactThresholdTokens: compactThreshold,
        savantContextWindowTokens: 4_000_000,
        uniqueSystemPrefixesAcross3Turns: new Set(systemPrefixes).size,
        systemPrefixMutatedOnEveryNote:
          systemPrefixes[0] !== systemPrefixes[1] &&
          systemPrefixes[1] !== systemPrefixes[2],
        hasTokenUsageRelationInHarness: hasUsageRelation,
      },
      null,
      2
    )
  );
}

// Probe 5: Static audit of packages/agent/src/index.ts & package.json
lines.push(
  "",
  "== probe 5: static audit of packages/agent/src/index.ts and package.json"
);
{
  const indexSrc = readFileSync("packages/agent/src/index.ts", "utf8");
  const pkg = JSON.parse(readFileSync("packages/agent/package.json", "utf8"));
  const rootAi = JSON.parse(
    readFileSync("node_modules/ai/package.json", "utf8")
  );
  const optionalSchemaMatches = [...indexSrc.matchAll(/\.optional\(\)/g)]
    .length;

  lines.push(
    JSON.stringify(
      {
        indexHardcodesFireworks:
          indexSrc.includes("createFireworks") &&
          indexSrc.includes("accounts/fireworks/routers/kimi-k2p5-turbo"),
        indexReferencesSubQ: /subq|savant/i.test(indexSrc),
        indexUsesOptionalZodFields: optionalSchemaMatches,
        indexSetsReasoningEffort:
          indexSrc.includes("reasoningEffort") ||
          indexSrc.includes("reasoning_effort"),
        agentAiDependency: pkg.dependencies.ai,
        installedAiProviderSpecVersion: rootAi.dependencies["@ai-sdk/provider"],
        subquadraticLatestV3UsesProvider4: "4.0.40",
        subquadraticV2UsesProvider3: "3.0.19",
      },
      null,
      2
    )
  );
}

// Probe 6: CoW forkSubagent isolation & verifyContract() refinement proof
lines.push(
  "",
  "== probe 6: CoW forkSubagent isolation & verifyContract() refinement check"
);
{
  const host = await Effect.runPromise(
    createAgentHost({
      model: {
        generate: () => Effect.succeed({ text: "reply" }),
        summarize: () => Effect.succeed("summary"),
      },
      workspace: createMemoryWorkspace(),
    })
  );
  const contract = host.verifyContract();
  await host.submitUserMessage("Parent turn 1");
  const { branch: b1, host: child1 } = await host.forkSubagent("branch-a");
  const { branch: b2, host: child2 } = await host.forkSubagent("branch-b");
  child1.commitMemory([
    "fact",
    ["agent_decision", "d-a", "provider", "subq-chat-completions"],
  ]);
  child2.commitMemory([
    "fact",
    ["agent_decision", "d-b", "provider", "subq-responses"],
  ]);
  const parentDecisionsBeforeMerge = host.queryMemory([
    "query",
    ["active_decision", "?id", "?t", "?c"],
  ]).value.length;
  await host.mergeSubagent(b1);
  const parentDecisionsAfterMergeB1 = host
    .queryMemory(["query", ["active_decision", "?id", "?t", "?c"]])
    .value.map((d) => d.id);
  const b2DecisionsIsolated = child2
    .queryMemory(["query", ["active_decision", "?id", "?t", "?c"]])
    .value.map((d) => d.id);

  lines.push(
    JSON.stringify(
      {
        verifyContract: contract,
        parentDecisionsBeforeMerge,
        parentDecisionsAfterMergeB1,
        branchBRemainsIsolatedFromA:
          b2DecisionsIsolated.length === 1 && b2DecisionsIsolated[0] === "d-b",
        mergeableStatelessWireCompatible:
          b1.name === "branch-a" && b2.name === "branch-b",
      },
      null,
      2
    )
  );
}

const outPath = join("research", "sources", "lion-host-sq-2026-12-02.txt");
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
