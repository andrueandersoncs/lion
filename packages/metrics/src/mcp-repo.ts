/**
 * Live workspace MCP brain for Lion: preloads the repository's declarative
 * policy invariants, live workspace facts, error-message semantic rules, and
 * governed agent session working-memory relations into a `LionRuntimeSession`.
 *
 * Exposes the full Lion MCP toolset (`lion_search`, `lion_answerable`,
 * `lion_eval`, `lion_commit`, `lion_branch`, `lion_inspect`, `lion_check`, etc.)
 * plus Apache Ossie 3-file YAML ontology export of Lion's own workspace graph.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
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
    "relation",
    "contradicts",
    ["id_a", "id_b", "reason"],
    {
      certified: true,
      description:
        "Records a conflict between two session decisions until one is superseded",
      references: {
        id_a: ["session_decision", "id"],
        id_b: ["session_decision", "id"],
      },
      synonyms: ["conflicts_with", "inconsistent_with"],
    },
  ],
  [
    "relation",
    "unresolved_contradiction",
    ["id_a", "id_b", "reason"],
    {
      certified: true,
      description:
        "Contradiction between two session decisions that are both still active",
      references: {
        id_a: ["session_decision", "id"],
        id_b: ["session_decision", "id"],
      },
      synonyms: ["active_conflict", "open_contradiction"],
    },
  ],
  [
    "rule",
    ["unresolved_contradiction", "?a", "?b", "?reason"],
    ["contradicts", "?a", "?b", "?reason"],
    ["active_decision", "?a", "?_", "?_"],
    ["active_decision", "?b", "?_", "?_"],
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

const HISTORY_SCHEMA: readonly unknown[] = [
  [
    "relation",
    "history_decision",
    ["id", "title", "area", "chose"],
    {
      certified: true,
      description:
        "Recorded Lion architectural decision from history/notes/*.json",
      key: ["id"],
      synonyms: ["adr", "design_record", "project_decision"],
    },
  ],
  [
    "relation",
    "history_release",
    ["id", "pkg", "version"],
    {
      certified: true,
      description:
        "Published package version shipped by a release record in history/releases/*.json",
      synonyms: ["release", "shipped_version"],
    },
  ],
];

const RESEARCH_SUMMARY_SCHEMA: readonly unknown[] = [
  [
    "relation",
    "research_source",
    ["id", "title", "publisher", "kind"],
    {
      certified: true,
      description:
        "Primary, secondary, or tertiary research source indexed from research/model.json",
      key: ["id"],
      synonyms: ["paper", "citation", "reference_doc"],
    },
  ],
  [
    "relation",
    "research_assumption",
    ["id", "statement"],
    {
      certified: true,
      description:
        "Research hypothesis or invariant indexed from research/model.json",
      key: ["id"],
      synonyms: ["hypothesis", "research_invariant"],
    },
  ],
  [
    "relation",
    "research_lead",
    ["id", "statement"],
    {
      certified: true,
      description:
        "Research investigation thread indexed from research/model.json",
      key: ["id"],
      synonyms: ["investigation", "research_thread"],
    },
  ],
];

const q = (s: string): readonly ["quote", string] => ["quote", s];

const collectHistoryNoteAtoms = (notesDir: string): unknown[] => {
  if (!existsSync(notesDir)) {
    return [];
  }
  const atoms: unknown[] = [];
  for (const file of readdirSync(notesDir).filter((f) => f.endsWith(".json"))) {
    const id = file.slice(0, -5);
    const doc = JSON.parse(readFileSync(join(notesDir, file), "utf8")) as {
      readonly claims?: readonly {
        readonly says?: {
          readonly area?: unknown;
          readonly chose?: unknown;
          readonly decision?: unknown;
        };
      }[];
      readonly title?: unknown;
    };
    const firstDecision = doc.claims?.find(
      (c) => typeof c.says?.decision === "string"
    )?.says;
    const title = typeof doc.title === "string" ? doc.title : id;
    const area =
      typeof firstDecision?.area === "string" ? firstDecision.area : "general";
    const chose =
      typeof firstDecision?.chose === "string" ? firstDecision.chose : "";
    atoms.push(["history_decision", q(id), q(title), q(area), q(chose)]);
  }
  return atoms;
};

const collectHistoryReleaseAtoms = (releasesDir: string): unknown[] => {
  if (!existsSync(releasesDir)) {
    return [];
  }
  const atoms: unknown[] = [];
  for (const file of readdirSync(releasesDir).filter((f) =>
    f.endsWith(".json")
  )) {
    const id = file.slice(0, -5);
    const rel = JSON.parse(readFileSync(join(releasesDir, file), "utf8")) as {
      readonly ships?: readonly {
        readonly name?: unknown;
        readonly version?: unknown;
      }[];
    };
    for (const item of rel.ships ?? []) {
      if (typeof item.name === "string" && typeof item.version === "string") {
        atoms.push(["history_release", q(id), q(item.name), q(item.version)]);
      }
    }
  }
  return atoms;
};

const collectHistoryForms = (repoRoot: string): unknown[] => {
  const atoms = [
    ...collectHistoryNoteAtoms(join(repoRoot, "history/notes")),
    ...collectHistoryReleaseAtoms(join(repoRoot, "history/releases")),
  ];
  return [...HISTORY_SCHEMA, ...(atoms.length > 0 ? [["fact", ...atoms]] : [])];
};

const extractResearchAtom = (raw: unknown): unknown | undefined => {
  if (!Array.isArray(raw) || typeof raw[0] !== "string") {
    return undefined;
  }
  const unwrap = (v: unknown): string => {
    if (Array.isArray(v) && v[0] === "quote" && typeof v[1] === "string") {
      return v[1];
    }
    return typeof v === "string" ? v : "";
  };
  if (raw[0] === "source" && raw.length >= 6) {
    return [
      "research_source",
      q(unwrap(raw[1])),
      q(unwrap(raw[3])),
      q(unwrap(raw[4])),
      q(unwrap(raw[5])),
    ];
  }
  if (raw[0] === "assumption" && raw.length >= 3) {
    return ["research_assumption", q(unwrap(raw[1])), q(unwrap(raw[2]))];
  }
  if (raw[0] === "lead" && raw.length >= 3) {
    return ["research_lead", q(unwrap(raw[1])), q(unwrap(raw[2]))];
  }
  return undefined;
};

const collectResearchForms = (repoRoot: string): unknown[] => {
  const modelPath = join(repoRoot, "research/model.json");
  if (!existsSync(modelPath)) {
    return [...RESEARCH_SUMMARY_SCHEMA];
  }
  const program = JSON.parse(readFileSync(modelPath, "utf8")) as unknown;
  const atoms: unknown[] = [];
  if (Array.isArray(program)) {
    for (const form of program) {
      if (Array.isArray(form) && form[0] === "fact") {
        for (const raw of form.slice(1)) {
          const mapped = extractResearchAtom(raw);
          if (mapped !== undefined) {
            atoms.push(mapped);
          }
        }
      }
    }
  }
  return [
    ...RESEARCH_SUMMARY_SCHEMA,
    ...(atoms.length > 0 ? [["fact", ...atoms]] : []),
  ];
};

export interface RepoBrainOptions {
  readonly includeHistory?: boolean;
  readonly includeMessageRules?: boolean;
  readonly includePolicyFacts?: boolean;
  readonly includeResearch?: boolean;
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
    if (options.includeHistory !== false) {
      seedForms.push(...collectHistoryForms(repoRoot));
    }
    if (options.includeResearch !== false) {
      seedForms.push(...collectResearchForms(repoRoot));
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
