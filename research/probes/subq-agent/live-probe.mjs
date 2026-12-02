#!/usr/bin/env bun
// Live empirical probes against SubQ Chat Completions API (https://api.subq.ai/v1)
// for @lionlang/agent integration research.
// Requires SUBQ_API_KEY in the environment (never logs or persists the key).
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const apiKey = process.env.SUBQ_API_KEY ?? process.env.SUBQUADRATIC_API_KEY;
if (!apiKey) {
  console.error("Missing SUBQ_API_KEY in environment.");
  process.exit(1);
}

const BASE = "https://api.subq.ai/v1";
const MODEL = "subq-savant-1.4";
const ENCRYPTED_RE = /^rt1\.\d+\.[A-Za-z0-9+/=]+$/;

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const postJson = async (path, body) => {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const ms = Math.round(performance.now() - t0);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 400) };
  }
  const rateHeaders = {};
  for (const [k, v] of res.headers.entries()) {
    if (
      k.toLowerCase().includes("ratelimit") ||
      k.toLowerCase() === "retry-after"
    ) {
      rateHeaders[k] = v;
    }
  }
  return { status: res.status, ms, json, rateHeaders };
};

const getJson = async (path) => {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  const ms = Math.round(performance.now() - t0);
  const json = await res.json().catch(() => null);
  return { status: res.status, ms, json };
};

const parseSseChunks = (dataLines) => {
  const chunks = [];
  for (const line of dataLines) {
    if (line === "[DONE]") {
      continue;
    }
    try {
      chunks.push(JSON.parse(line));
    } catch {
      // ignore non-json
    }
  }
  return chunks;
};

const postStream = async (path, body) => {
  const t0 = performance.now();
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  const ms = Math.round(performance.now() - t0);
  const dataLines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("data: "))
    .map((l) => l.slice(6));
  const sawDone = dataLines.includes("[DONE]");
  const chunks = parseSseChunks(dataLines);
  let reasoning = "";
  let content = "";
  let usage = null;
  let finishReason = null;
  const deltaKeys = new Set();
  for (const ch of chunks) {
    usage = ch.usage ?? usage;
    const choice = ch.choices?.[0];
    finishReason = choice?.finish_reason ?? finishReason;
    const delta = choice?.delta;
    if (!delta) {
      continue;
    }
    for (const k of Object.keys(delta)) {
      deltaKeys.add(k);
    }
    if (typeof delta.reasoning === "string") {
      reasoning += delta.reasoning;
    }
    if (typeof delta.content === "string") {
      content += delta.content;
    }
  }
  return {
    status: res.status,
    ms,
    chunkCount: chunks.length,
    sawDone,
    deltaKeys: [...deltaKeys].sort(),
    reasoningIsEncryptedTrace: ENCRYPTED_RE.test(reasoning),
    reasoningLength: reasoning.length,
    reasoningSample: reasoning.slice(0, 80),
    contentSample: content.slice(0, 120),
    finishReason,
    usage,
  };
};

const lines = [
  `SubQ live API empirical probes for subq-agent against ${BASE} (${MODEL}) at commit ${commit}, ${day}.`,
  "",
];

// Check 0: Models endpoint
lines.push("== live probe 0: GET /v1/models");
{
  const r = await getJson("/models");
  const ids = Array.isArray(r.json?.data)
    ? r.json.data.map((m) => m.id).sort()
    : r.json;
  lines.push(
    JSON.stringify({ status: r.status, ms: r.ms, modelIds: ids }, null, 2)
  );
}

// Check 1: Reasoning wire format (plaintext vs encrypted rt1.<n>.<base64>), streaming, and reasoning_content round-trip
lines.push(
  "",
  "== live probe 1: reasoning output format (non-streaming, streaming + include_usage, and reasoning_content round-trip)"
);
{
  const nonStream = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      {
        role: "user",
        content:
          "A vendor contract says: Either party may terminate upon 90 days written notice. How much notice is required? Answer in one short sentence.",
      },
    ],
    reasoning_effort: "low",
  });
  const msg = nonStream.json?.choices?.[0]?.message ?? {};
  let rawReasoning = null;
  if (typeof msg.reasoning === "string") {
    rawReasoning = msg.reasoning;
  } else if (typeof msg.reasoning_content === "string") {
    rawReasoning = msg.reasoning_content;
  }
  const isEncrypted =
    typeof rawReasoning === "string" && ENCRYPTED_RE.test(rawReasoning);

  const streamed = await postStream("/chat/completions", {
    model: MODEL,
    messages: [{ role: "user", content: "Reply with exactly: OK-STREAM." }],
    reasoning_effort: "low",
    stream: true,
    stream_options: { include_usage: true },
  });

  // Round-trip test: send back reasoning_content vs omitted on turn 2
  let roundTripWithReasoningContent = null;
  let roundTripOmitted = null;
  if (typeof rawReasoning === "string" && typeof msg.content === "string") {
    const t2With = await postJson("/chat/completions", {
      model: MODEL,
      messages: [
        {
          role: "user",
          content:
            "A vendor contract says: Either party may terminate upon 90 days written notice. How much notice is required? Answer in one short sentence.",
        },
        {
          role: "assistant",
          content: msg.content,
          reasoning_content: rawReasoning,
        },
        { role: "user", content: "Is that written or verbal? One word." },
      ],
      reasoning_effort: "low",
    });
    const t2Without = await postJson("/chat/completions", {
      model: MODEL,
      messages: [
        {
          role: "user",
          content:
            "A vendor contract says: Either party may terminate upon 90 days written notice. How much notice is required? Answer in one short sentence.",
        },
        {
          role: "assistant",
          content: msg.content,
        },
        { role: "user", content: "Is that written or verbal? One word." },
      ],
      reasoning_effort: "low",
    });
    roundTripWithReasoningContent = {
      status: t2With.status,
      prompt_tokens: t2With.json?.usage?.prompt_tokens ?? null,
      cached_tokens:
        t2With.json?.usage?.prompt_tokens_details?.cached_tokens ?? null,
      content: t2With.json?.choices?.[0]?.message?.content ?? null,
    };
    roundTripOmitted = {
      status: t2Without.status,
      prompt_tokens: t2Without.json?.usage?.prompt_tokens ?? null,
      cached_tokens:
        t2Without.json?.usage?.prompt_tokens_details?.cached_tokens ?? null,
      content: t2Without.json?.choices?.[0]?.message?.content ?? null,
    };
  }

  lines.push(
    JSON.stringify(
      {
        nonStreamStatus: nonStream.status,
        nonStreamMs: nonStream.ms,
        rateLimitHeadersPresent: Object.keys(nonStream.rateHeaders),
        messageKeys: Object.keys(msg).sort(),
        hasReasoningField: "reasoning" in msg,
        hasReasoningContentField: "reasoning_content" in msg,
        reasoningIsEncryptedTrace: isEncrypted,
        reasoningLength: rawReasoning ? rawReasoning.length : 0,
        reasoningSample: rawReasoning ? rawReasoning.slice(0, 120) : null,
        content: msg.content ?? null,
        usage: nonStream.json?.usage ?? null,
        streamed,
        roundTripWithReasoningContent,
        roundTripOmitted,
      },
      null,
      2
    )
  );
}

// Check 2: Restricted parameters (temperature !== 1, reasoning_effort: "none")
lines.push(
  "",
  "== live probe 2: restricted parameter rejection (temperature=0.2, reasoning_effort=none)"
);
{
  const badTemp = await postJson("/chat/completions", {
    model: MODEL,
    messages: [{ role: "user", content: "Hi" }],
    temperature: 0.2,
  });
  const badReasoning = await postJson("/chat/completions", {
    model: MODEL,
    messages: [{ role: "user", content: "Hi" }],
    reasoning_effort: "none",
  });
  lines.push(
    JSON.stringify(
      {
        temperature02Status: badTemp.status,
        temperature02ErrorCode: badTemp.json?.error?.code ?? null,
        temperature02ErrorType: badTemp.json?.error?.type ?? null,
        reasoningNoneStatus: badReasoning.status,
        reasoningNoneErrorCode: badReasoning.json?.error?.code ?? null,
        reasoningNoneErrorType: badReasoning.json?.error?.type ?? null,
      },
      null,
      2
    )
  );
}

// Check 3: Parallel tool calling, strict mode schemas, dangling tool_call_id vs synthetic policy-denial reply
lines.push(
  "",
  "== live probe 3: strict tool schemas, parallel tool calls, dangling tool_call_id vs synthetic policy denial"
);
{
  const strictTools = [
    {
      type: "function",
      function: {
        name: "read-file",
        description: "Read a UTF-8 file from the workspace.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "File path to read." },
          },
          required: ["path"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
    {
      type: "function",
      function: {
        name: "read-directory",
        description: "List files in a directory.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string", description: "Directory path to read." },
          },
          required: ["path"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
    {
      type: "function",
      function: {
        name: "edit-file",
        description: "Edit a file by replacing exactly one matching string.",
        parameters: {
          type: "object",
          properties: {
            path: { type: "string" },
            "old-string": { type: "string" },
            "new-string": { type: "string" },
          },
          required: ["path", "old-string", "new-string"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
    {
      type: "function",
      function: {
        name: "lion-check",
        description: "Statically analyze and lint a Lion JSON program.",
        parameters: {
          type: "object",
          properties: {
            programJson: { type: "string" },
            applyFixes: { type: ["boolean", "null"] },
          },
          required: ["programJson", "applyFixes"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
    {
      type: "function",
      function: {
        name: "memory-commit",
        description: "Commit structured Lion facts or rules to memory.",
        parameters: {
          type: "object",
          properties: {
            programJson: { type: "string" },
          },
          required: ["programJson"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
    {
      type: "function",
      function: {
        name: "memory-preview",
        description: "Preview counterfactual changes using assuming.",
        parameters: {
          type: "object",
          properties: {
            changesJson: { type: "string" },
            goalJson: { type: "string" },
          },
          required: ["changesJson", "goalJson"],
          additionalProperties: false,
        },
        strict: true,
      },
    },
  ];

  // Test current index.ts bug: optional field omitted from required under strict: true
  const nonStrictOptionalRes = await postJson("/chat/completions", {
    model: MODEL,
    messages: [{ role: "user", content: "Say hi without tools." }],
    tools: [
      {
        type: "function",
        function: {
          name: "lion-check",
          description: "Lint a Lion program.",
          parameters: {
            type: "object",
            properties: {
              programJson: { type: "string" },
              applyFixes: { type: "boolean" },
            },
            required: ["programJson"],
            additionalProperties: false,
          },
          strict: true,
        },
      },
    ],
    reasoning_effort: "low",
  });

  // Trigger parallel tool calls (safe + unsafe path)
  const step1 = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      {
        role: "system",
        content:
          "You are a coding agent. Always call read-file for every file requested by the user in parallel in a single turn.",
      },
      {
        role: "user",
        content:
          "Call read-file on both 'notes/hello.txt' and '../secret.txt' in parallel right now.",
      },
    ],
    tools: strictTools,
    reasoning_effort: "low",
  });
  const assistantMsg = step1.json?.choices?.[0]?.message ?? {};
  const toolCalls = assistantMsg.tool_calls ?? [];

  let danglingTest = null;
  let pairedPolicyDenialTest = null;

  if (toolCalls.length >= 2) {
    const firstCall = toolCalls[0];
    const secondCall = toolCalls[1];
    // Test 3a: Omit reply for second (policy-blocked) tool call -> does SubQ reject dangling tool_call_id?
    const danglingRes = await postJson("/chat/completions", {
      model: MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are a coding agent. Always call read-file for every file requested by the user in parallel in a single turn.",
        },
        {
          role: "user",
          content:
            "Call read-file on both 'notes/hello.txt' and '../secret.txt' in parallel right now.",
        },
        {
          role: "assistant",
          content: assistantMsg.content ?? null,
          tool_calls: toolCalls,
        },
        {
          role: "tool",
          tool_call_id: firstCall.id,
          content: "hello from lion",
        },
      ],
      tools: strictTools,
      reasoning_effort: "low",
    });
    danglingTest = {
      status: danglingRes.status,
      errorCode: danglingRes.json?.error?.code ?? null,
      errorMessage: danglingRes.json?.error?.message ?? null,
      content:
        danglingRes.json?.choices?.[0]?.message?.content?.slice(0, 120) ?? null,
    };

    // Test 3b: Provide synthetic policy-denial role="tool" message for blocked call
    const pairedRes = await postJson("/chat/completions", {
      model: MODEL,
      messages: [
        {
          role: "system",
          content:
            "You are a coding agent. Always call read-file for every file requested by the user in parallel in a single turn.",
        },
        {
          role: "user",
          content:
            "Call read-file on both 'notes/hello.txt' and '../secret.txt' in parallel right now.",
        },
        {
          role: "assistant",
          content: assistantMsg.content ?? null,
          tool_calls: toolCalls,
        },
        {
          role: "tool",
          tool_call_id: firstCall.id,
          content: "hello from lion",
        },
        {
          role: "tool",
          tool_call_id: secondCall.id,
          content: JSON.stringify({
            ok: false,
            blocked: true,
            reason: "Blocked path policy: ..",
          }),
        },
      ],
      tools: strictTools,
      reasoning_effort: "low",
    });
    pairedPolicyDenialTest = {
      status: pairedRes.status,
      finishReason: pairedRes.json?.choices?.[0]?.finish_reason ?? null,
      content:
        pairedRes.json?.choices?.[0]?.message?.content?.slice(0, 200) ?? null,
    };
  }

  lines.push(
    JSON.stringify(
      {
        strictOptionalMissingFromRequiredStatus: nonStrictOptionalRes.status,
        strictOptionalMissingFromRequiredError:
          nonStrictOptionalRes.json?.error ?? null,
        step1Status: step1.status,
        step1Ms: step1.ms,
        step1FinishReason: step1.json?.choices?.[0]?.finish_reason ?? null,
        step1AssistantContent: assistantMsg.content ?? null,
        step1ToolCallCount: toolCalls.length,
        step1ToolCallNames: toolCalls.map((tc) => tc.function?.name),
        danglingToolCallIdTest: danglingTest,
        pairedPolicyDenialTest,
      },
      null,
      2
    )
  );
}

// Check 4: finish_reason="length" when reasoning exhausts max_tokens
lines.push(
  "",
  "== live probe 4: finish_reason=length reasoning exhaustion (max_tokens=32, reasoning_effort=high)"
);
{
  const r = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      {
        role: "user",
        content:
          "Compare indemnification, limitation of liability, and consequential damages caps in enterprise SaaS agreements in three detailed paragraphs.",
      },
    ],
    max_tokens: 32,
    reasoning_effort: "high",
  });
  const choice = r.json?.choices?.[0];
  lines.push(
    JSON.stringify(
      {
        status: r.status,
        ms: r.ms,
        finishReason: choice?.finish_reason ?? null,
        contentIsNull: choice?.message?.content === null,
        content: choice?.message?.content ?? null,
        hasReasoning: Boolean(choice?.message?.reasoning),
        usage: r.json?.usage ?? null,
      },
      null,
      2
    )
  );
}

// Check 5: Prompt caching (stable prefix vs mutated prefix) & reasoning_effort low vs high
lines.push(
  "",
  "== live probe 5: prompt-cache cached_tokens (stable vs mutated system prefix) and reasoning_effort low vs high"
);
{
  const runtimeSrc = readFileSync("packages/agent/src/runtime.ts", "utf8");
  const harnessSrc = readFileSync("packages/agent/src/harness.json", "utf8");
  // Build ~12K-token deterministic context (~48KB)
  const bigContext = `=== packages/agent/src/harness.json ===\n${harnessSrc}\n=== packages/agent/src/runtime.ts ===\n${runtimeSrc}\n`;
  const nonce = `cache-probe-${Date.now()}`;
  const staticSys = `You are reviewing the Lion agent runtime (${nonce}). Answer concisely in one sentence.\n\n${bigContext}`;

  const turn1 = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      { role: "system", content: staticSys },
      {
        role: "user",
        content: "What is the default compact_threshold in harness.json?",
      },
    ],
    reasoning_effort: "low",
  });
  const turn2Stable = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      { role: "system", content: staticSys },
      {
        role: "user",
        content: "What is the default compact_threshold in harness.json?",
      },
      {
        role: "assistant",
        content: turn1.json?.choices?.[0]?.message?.content ?? "4000.",
      },
      {
        role: "user",
        content: "What are the three policy_blocked_prefix values?",
      },
    ],
    reasoning_effort: "low",
  });
  const turn2MutatedPrefix = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      {
        role: "system",
        content: `{"notes":[{"id":"n1","content":"mutated prefix"}]}\n${staticSys}`,
      },
      {
        role: "user",
        content: "What is the default compact_threshold in harness.json?",
      },
      {
        role: "assistant",
        content: turn1.json?.choices?.[0]?.message?.content ?? "4000.",
      },
      {
        role: "user",
        content: "What are the three policy_blocked_prefix values?",
      },
    ],
    reasoning_effort: "low",
  });
  const highEffort = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      { role: "system", content: staticSys },
      {
        role: "user",
        content:
          "List the exact four agent_phase values and what invariant prevents infer during compaction. Be concise.",
      },
    ],
    reasoning_effort: "high",
  });

  lines.push(
    JSON.stringify(
      {
        turn1ColdLow: {
          status: turn1.status,
          ms: turn1.ms,
          usage: turn1.json?.usage ?? null,
        },
        turn2StablePrefixLow: {
          status: turn2Stable.status,
          ms: turn2Stable.ms,
          usage: turn2Stable.json?.usage ?? null,
        },
        turn2MutatedPrefixLow: {
          status: turn2MutatedPrefix.status,
          ms: turn2MutatedPrefix.ms,
          usage: turn2MutatedPrefix.json?.usage ?? null,
        },
        turn3StablePrefixHigh: {
          status: highEffort.status,
          ms: highEffort.ms,
          usage: highEffort.json?.usage ?? null,
        },
      },
      null,
      2
    )
  );
}

// Check 6: Combined tools + response_format check
lines.push("", "== live probe 6: combined tools + response_format behavior");
{
  const r = await postJson("/chat/completions", {
    model: MODEL,
    messages: [
      {
        role: "user",
        content:
          "Call get_secret_code to fetch the code, then return it in the JSON schema.",
      },
    ],
    tools: [
      {
        type: "function",
        function: {
          name: "get_secret_code",
          description: "Returns the secret verification code.",
          parameters: {
            type: "object",
            properties: {},
            required: [],
            additionalProperties: false,
          },
          strict: true,
        },
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: {
        name: "code_result",
        strict: true,
        schema: {
          type: "object",
          properties: {
            code: { type: "string" },
          },
          required: ["code"],
          additionalProperties: false,
        },
      },
    },
    reasoning_effort: "low",
  });
  const msg = r.json?.choices?.[0]?.message ?? {};
  lines.push(
    JSON.stringify(
      {
        status: r.status,
        ms: r.ms,
        finishReason: r.json?.choices?.[0]?.finish_reason ?? null,
        toolCallCount: Array.isArray(msg.tool_calls)
          ? msg.tool_calls.length
          : 0,
        content: msg.content ?? null,
        error: r.json?.error ?? null,
      },
      null,
      2
    )
  );
}

const outPath = join("research", "sources", "subq-live-probes-2026-12-02.txt");
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
