/**
 * Durable Lion host runtime for `@lionlang/agent`:
 * - Journaled in-memory (or custom store) `JournaledDatabase` for structured
 *   agent memory (`agent_note`, `agent_decision`, `supersedes`, `active_decision`)
 * - Counterfactual `assuming` previews that never mutate journal state
 * - Static `analyze` + declarative `lint` + RFC 6902 `suggestFixes` / `applyJsonPatches`
 */
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  applyJsonPatches,
  type JsonPatchOp,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { relationBindings } from "@lionlang/core/logic/database";
import {
  type JournaledDatabase,
  type JournalStore,
  MemoryJournalStore,
  openJournal,
} from "@lionlang/core/logic/journal";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";

const AGENT_MEMORY_SCHEMA: readonly unknown[] = [
  "begin",
  [
    "relation",
    "agent_note",
    ["id", "topic", "content"],
    {
      certified: true,
      description:
        "Structured note recorded by the Lion agent during a session",
      key: ["id"],
      synonyms: ["note", "fact", "memory"],
    },
  ],
  [
    "relation",
    "agent_decision",
    ["id", "topic", "choice"],
    {
      certified: true,
      description: "Design or tool choice recorded by the Lion agent",
      key: ["id"],
      synonyms: ["decision", "choice"],
    },
  ],
  [
    "relation",
    "supersedes",
    ["newer_id", "older_id"],
    {
      certified: true,
      description: "Marks a newer agent decision as superseding an older one",
      references: {
        newer_id: ["agent_decision", "id"],
        older_id: ["agent_decision", "id"],
      },
    },
  ],
  [
    "relation",
    "active_decision",
    ["id", "topic", "choice"],
    {
      certified: true,
      description: "Agent decisions currently in force (not superseded)",
      references: {
        id: ["agent_decision", "id"],
      },
    },
  ],
  [
    "rule",
    ["active_decision", "?id", "?topic", "?choice"],
    ["agent_decision", "?id", "?topic", "?choice"],
    ["not", ["supersedes", "?_", "?id"]],
  ],
];

const parseJsonIfString = (input: unknown): unknown =>
  typeof input === "string" ? (JSON.parse(input) as unknown) : input;

export interface AgentCheckResult {
  readonly diagnostics: readonly {
    readonly at: string;
    readonly message: string;
    readonly source: "analyze" | "lint";
  }[];
  readonly ok: boolean;
  readonly patched?: unknown;
  readonly patches: readonly JsonPatchOp[];
}

export interface AgentHost {
  readonly checkLion: (
    programOrJson: unknown,
    applyFixes?: boolean
  ) => AgentCheckResult;
  readonly commitMemory: (programOrJson: unknown) => {
    readonly error?: string;
    readonly ok: boolean;
    readonly revision: number;
    readonly value?: unknown;
  };
  readonly journal: JournaledDatabase;
  readonly previewAssuming: (
    changesOrJson: unknown,
    goalOrJson: unknown
  ) => {
    readonly error?: string;
    readonly ok: boolean;
    readonly revision: number;
    readonly value?: unknown;
  };
  readonly queryMemory: (programOrJson: unknown) => {
    readonly error?: string;
    readonly ok: boolean;
    readonly revision: number;
    readonly value?: unknown;
  };
}

/** Creates a journaled Lion host bound into `agent.json`. */
export const createAgentHost = (
  store: JournalStore = new MemoryJournalStore()
): Effect.Effect<AgentHost, unknown> =>
  Effect.gen(function* () {
    const journal = yield* openJournal(store, stdlib);
    if (journal.revision === 0) {
      yield* journal.commit(AGENT_MEMORY_SCHEMA);
    }

    const checkLion = (
      programOrJson: unknown,
      applyFixes = false
    ): AgentCheckResult => {
      const program = parseJsonIfString(programOrJson);
      const declared = [...journal.database.relations.keys()];
      const env = { ...stdlib, ...relationBindings(journal.database) };
      const analyzed = flattenAnalysis(
        analyze(program as LionExpressionType, env)
      ).filter(
        (node) => node.diagnostic !== undefined || node.warning !== undefined
      );
      const linted = Effect.runSync(lint(program, declared, journal.database));
      const diagnostics = [
        ...analyzed.map((d) => ({
          at: d.pointer,
          message: d.diagnostic ?? d.warning ?? "Analysis diagnostic",
          source: "analyze" as const,
        })),
        ...linted.map((w) => ({
          at: w.at,
          message: w.warning,
          source: "lint" as const,
        })),
      ];
      const fixes = Effect.runSync(
        suggestFixes(program, { declared, environment: env })
      );
      const patches = fixes.flatMap((fix) => fix.patch);
      return {
        diagnostics,
        ok: diagnostics.length === 0,
        ...(applyFixes && patches.length > 0
          ? { patched: applyJsonPatches(program, patches) }
          : {}),
        patches,
      };
    };

    const commitMemory = (programOrJson: unknown) => {
      try {
        const program = parseJsonIfString(programOrJson);
        const committed = Effect.runSync(journal.commit(program));
        return {
          ok: true,
          revision: committed.revision,
          value: committed.value,
        };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    };

    const queryMemory = (programOrJson: unknown) => {
      try {
        const program = parseJsonIfString(programOrJson);
        const value = Effect.runSync(
          run(program, stdlib, { database: journal.database })
        );
        return { ok: true, revision: journal.revision, value };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    };

    const previewAssuming = (changesOrJson: unknown, goalOrJson: unknown) => {
      try {
        const rawChanges = parseJsonIfString(changesOrJson);
        const changes = Array.isArray(rawChanges) ? rawChanges : [rawChanges];
        const goal = parseJsonIfString(goalOrJson);
        const value = Effect.runSync(
          run(["assuming", ...changes, goal], stdlib, {
            database: journal.database,
          })
        );
        return { ok: true, revision: journal.revision, value };
      } catch (err) {
        return {
          error: err instanceof Error ? err.message : String(err),
          ok: false,
          revision: journal.revision,
        };
      }
    };

    return {
      checkLion,
      commitMemory,
      journal,
      previewAssuming,
      queryMemory,
    };
  });
