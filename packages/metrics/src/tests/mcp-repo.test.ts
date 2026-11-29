/**
 * Property-based and integration tests for Lion's live workspace MCP brain (`bun run mcp:repo`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { importOssieBundle } from "../../../cli/src/ossie.ts";
import { callRepoTool, exportRepoOssie, openRepoBrain } from "../mcp-repo.ts";

const taskIdArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^t[a-z0-9]{1,8}$/))
);

const parseToolJson = (
  response: unknown
): { isError: boolean; payload: unknown } => {
  const res = response as {
    readonly result?: {
      readonly content?: readonly { readonly text?: string }[];
      readonly isError?: boolean;
    };
  };
  const text = res?.result?.content?.[0]?.text ?? "{}";
  try {
    return {
      isError: res?.result?.isError === true,
      payload: JSON.parse(text) as unknown,
    };
  } catch {
    return {
      isError: res?.result?.isError === true,
      payload: text,
    };
  }
};

describe("Lion workspace MCP brain (mcp:repo)", () => {
  it.effect(
    "answers ontology search, answerability, join paths, and Apache Ossie export over live repo models",
    () =>
      Effect.gen(function* () {
        const session = yield* openRepoBrain();

        // Semantic search via synonyms ("todo", "verification")
        const searchRes = yield* callRepoTool(session, "lion_search", {
          query: "todo verification",
        });
        const search = parseToolJson(searchRes);
        expect(search.isError).toBe(false);
        const hits = (
          search.payload as {
            readonly hits: readonly { readonly name: string }[];
          }
        ).hits;
        const relNames = hits.map((m) => m.name);
        expect(relNames).toContain("session_task");
        expect(relNames).toContain("session_verification");

        // Pre-flight answerability check
        const ansRes = yield* callRepoTool(session, "lion_answerable", {
          question: "which error_message is unread or violation in core",
        });
        const ans = parseToolJson(ansRes);
        expect(ans.isError).toBe(false);
        const answerable = ans.payload as {
          readonly answerable: boolean;
          readonly coverage: number;
          readonly matchedConcepts: readonly string[];
        };
        expect(answerable.answerable).toBe(true);
        expect(answerable.coverage).toBeGreaterThan(0);

        // Policy invariant query through MCP
        const evalRes = yield* callRepoTool(session, "lion_eval", {
          program: ["query", ["policy_violation", "?k", "?s", "?d"]],
        });
        const evalOut = parseToolJson(evalRes);
        expect(evalOut.isError).toBe(false);
        expect((evalOut.payload as { readonly value: unknown }).value).toEqual(
          []
        );

        // Apache Ossie 3-file YAML export + lossless round-trip
        const bundle = exportRepoOssie(session);
        expect(bundle["semantic_model.yaml"]).toContain("session_task");
        expect(bundle["semantic_model.yaml"]).toContain("policy_violation");
        expect(bundle["semantic_model.yaml"]).toContain("stated");
        expect(bundle["ontology.yaml"]).toContain("session_verification");
        const imported = importOssieBundle(bundle);
        expect(imported.relations.length).toBeGreaterThan(20);
      }),
    { timeout: 30_000 }
  );

  it.effect.prop(
    "enforces session completion invariant: done requires session_verification, and supersedes hides old decisions",
    { taskId: taskIdArb },
    ({ taskId }) =>
      Effect.gen(function* () {
        const session = yield* openRepoBrain({
          includeMessageRules: false,
          includePolicyFacts: false,
        });

        // Attempting to mark a task done without verification MUST fail
        const badCommit = yield* callRepoTool(session, "lion_commit", {
          program: [
            "fact",
            ["session_task", ["quote", taskId], "Ship feature", "done"],
          ],
        });
        expect(parseToolJson(badCommit).isError).toBe(true);

        // Committing task + verification together MUST succeed
        const goodCommit = yield* callRepoTool(session, "lion_commit", {
          program: [
            "begin",
            [
              "fact",
              ["session_task", ["quote", taskId], "Ship feature", "done"],
              ["session_verification", ["quote", taskId], "vitest passed 5/5"],
              ["session_decision", "d1", "storage", "json"],
              ["session_decision", "d2", "storage", "lsm-spine"],
              ["supersedes", "d2", "d1"],
            ],
          ],
        });
        expect(parseToolJson(goodCommit).isError).toBe(false);

        // Only active (non-superseded) decision d2 should be derived
        const activeRes = yield* callRepoTool(session, "lion_eval", {
          program: ["query", ["active_decision", "?id", "?topic", "?choice"]],
        });
        const active = parseToolJson(activeRes);
        expect(active.isError).toBe(false);
        expect((active.payload as { readonly value: unknown }).value).toEqual([
          { choice: "lsm-spine", id: "d2", topic: "storage" },
        ]);
      }),
    { arbitrary: { runs: 10 }, timeout: 30_000 }
  );
});
