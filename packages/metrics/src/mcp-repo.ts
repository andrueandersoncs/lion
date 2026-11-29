/**
 * Live workspace MCP brain for Lion: preloads the repository's declarative
 * policy invariants, live workspace facts, error-message semantic rules, and
 * governed agent session working-memory relations into a `LionRuntimeSession`.
 *
 * Exposes the full Lion MCP toolset (`lion_search`, `lion_answerable`,
 * `lion_eval`, `lion_commit`, `lion_branch`, `lion_inspect`, `lion_check`, etc.)
 * plus Apache Ossie 3-file YAML ontology export of Lion's own workspace graph.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import {
  handleMcpRequest,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type LionMcpOptions,
  LionRuntimeSession,
} from "../../cli/src/mcp.ts";
import {
  exportOssieBundle,
  OSSIE_EXPORT_FILES,
  type OssieBundle,
} from "../../cli/src/ossie.ts";
import { load } from "./lion.ts";
import {
  collectRepoFacts,
  factsToLionAtoms,
  loadPolicyProgram,
} from "./policy.ts";
import { CORE, REPOSITORY } from "./sources.ts";

/**
 * Governed session working-memory schema for AI coding agents working in Lion.
 *
 * Enforces an explicit completion invariant: no `session_task` may be marked
 * `"done"` unless a matching `session_verification(task_id, proof)` fact exists.
 */
export const SESSION_MEMORY_PROGRAM: readonly unknown[] = [
  "begin",
  [
    "relation",
    "session_task",
    ["id", "title", "status"],
    {
      certified: true,
      description:
        "Tracked engineering task in the current AI coding session with status pending, in_progress, or done",
      key: ["id"],
      synonyms: ["todo", "work_item", "task", "step"],
    },
  ],
  [
    "relation",
    "session_verification",
    ["task_id", "proof"],
    {
      certified: true,
      description:
        "Concrete verification evidence (command output, test run, or recording) backing a session task",
      references: {
        task_id: ["session_task", "id"],
      },
      synonyms: ["evidence", "test_proof", "verification"],
    },
  ],
  [
    "relation",
    "session_constraint",
    ["id", "rule_text", "source"],
    {
      certified: true,
      description:
        "Active repository or user constraint that must be preserved during the session",
      key: ["id"],
      synonyms: ["constraint", "requirement", "guardrail"],
    },
  ],
  [
    "relation",
    "session_decision",
    ["id", "topic", "choice"],
    {
      certified: true,
      description:
        "Design or implementation choice recorded during the coding session",
      key: ["id"],
      synonyms: ["choice", "adr", "design_decision"],
    },
  ],
  [
    "relation",
    "supersedes",
    ["newer_id", "older_id"],
    {
      certified: true,
      description:
        "Records that a newer session decision supersedes an earlier decision",
      references: {
        newer_id: ["session_decision", "id"],
        older_id: ["session_decision", "id"],
      },
      synonyms: ["replaces", "overrides"],
    },
  ],
  [
    "relation",
    "active_decision",
    ["id", "topic", "choice"],
    {
      certified: true,
      description:
        "Session decisions currently in force (not superseded by any newer decision)",
      references: {
        id: ["session_decision", "id"],
      },
      synonyms: ["current_decision"],
    },
  ],
  [
    "rule",
    ["active_decision", "?id", "?topic", "?choice"],
    ["session_decision", "?id", "?topic", "?choice"],
    ["not", ["supersedes", "?_", "?id"]],
  ],
  [
    "invariant",
    [
      "and",
      ["session_task", "?id", "?_", "done"],
      ["not", ["session_verification", "?id", "?_"]],
    ],
    { assert: "none" },
  ],
];

export interface RepoBrainOptions {
  readonly includeMessageRules?: boolean;
  readonly includePolicyFacts?: boolean;
  readonly mcpOptions?: LionMcpOptions;
  readonly repoRoot?: string;
}

const buildSeedProgram = (
  repoRoot: string,
  options: RepoBrainOptions
): Effect.Effect<readonly unknown[], unknown> =>
  Effect.gen(function* () {
    const seedForms: unknown[] = [
      loadPolicyProgram(repoRoot),
      SESSION_MEMORY_PROGRAM,
    ];
    if (options.includeMessageRules !== false) {
      const msgRulesPath = join(
        repoRoot,
        "packages/metrics/src/message-rules.json"
      );
      seedForms.push(JSON.parse(readFileSync(msgRulesPath, "utf8")) as unknown);
    }
    if (options.includePolicyFacts !== false) {
      const lion = yield* load(join(repoRoot, CORE));
      const atoms = factsToLionAtoms(collectRepoFacts(repoRoot, lion));
      if (atoms.length > 0) {
        seedForms.push(["fact", ...atoms]);
      }
    }
    return ["begin", ...seedForms];
  });

const checkSeedResponse = (
  res: JsonRpcResponse | undefined
): Effect.Effect<void, Error> => {
  if (res?.error) {
    return Effect.fail(
      new Error(`Failed to seed repo brain: ${res.error.message}`)
    );
  }
  const result = res?.result as
    | { readonly isError?: boolean; readonly content?: { text?: string }[] }
    | undefined;
  if (result?.isError) {
    return Effect.fail(
      new Error(
        `Failed to commit repo brain seed: ${result.content?.[0]?.text ?? "unknown error"}`
      )
    );
  }
  return Effect.void;
};

/**
 * Opens a `LionRuntimeSession` preloaded with Lion's governed workspace models:
 * policy invariants + live repo facts, message-rule ontology, and session
 * working-memory relations with the completion invariant.
 */
export const openRepoBrain = (
  options: RepoBrainOptions = {}
): Effect.Effect<LionRuntimeSession, unknown> =>
  Effect.gen(function* () {
    const repoRoot = options.repoRoot ?? REPOSITORY;
    const session = yield* LionRuntimeSession.create(options.mcpOptions ?? {});

    // Only seed an empty store so reopening an existing WAL preserves commits.
    if (session.revision === 0) {
      const program = yield* buildSeedProgram(repoRoot, options);
      const res = yield* handleMcpRequest(session, {
        id: "seed",
        jsonrpc: "2.0",
        method: "tools/call",
        params: {
          arguments: { program },
          name: "lion_commit",
        },
      });
      yield* checkSeedResponse(res);
    }

    return session;
  });

/** Helper to invoke an MCP tool directly against a `LionRuntimeSession`. */
export const callRepoTool = (
  session: LionRuntimeSession,
  name: string,
  args: Record<string, unknown> = {}
): Effect.Effect<JsonRpcResponse | undefined> =>
  handleMcpRequest(session, {
    id: `call-${name}`,
    jsonrpc: "2.0",
    method: "tools/call",
    params: { arguments: args, name },
  } as JsonRpcRequest);

/**
 * Exports the unified workspace brain ontology as an Apache Ossie 3-file YAML
 * bundle (`concepts.yaml`, `relationships.yaml`, `properties.yaml`).
 */
export const exportRepoOssie = (
  session: LionRuntimeSession,
  outputDir?: string
): OssieBundle => {
  const bundle = exportOssieBundle(session.database, {
    includeInferredFks: true,
    modelName: "Lion Workspace & Session Ontology",
  });
  if (outputDir !== undefined) {
    mkdirSync(outputDir, { recursive: true });
    for (const file of OSSIE_EXPORT_FILES) {
      writeFileSync(join(outputDir, file), bundle[file], "utf8");
    }
  }
  return bundle;
};
