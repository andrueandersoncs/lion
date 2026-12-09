/**
 * Property-based and integration tests for Lion's live workspace MCP brain (`bun run mcp:repo`).
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { serveMcpStdio, startLionServer } from "@lionlang/cli/runtime";
import { openStoreFromSpec, SqliteObjectStore } from "@lionlang/cli/storage";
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

        // History decisions & releases are loaded and queryable
        const histRes = yield* callRepoTool(session, "lion_eval", {
          program: [
            "query",
            ["history_release", "?id", "@lionlang/core", "0.23.0"],
          ],
        });
        const histOut = parseToolJson(histRes);
        expect(histOut.isError).toBe(false);
        expect(
          (histOut.payload as { readonly value: unknown[] }).value.length
        ).toBeGreaterThan(0);

        // Research sources are loaded when research/model.json is present
        const resSearch = yield* callRepoTool(session, "lion_search", {
          query: "design_record paper hypothesis",
        });
        const resHits = (
          parseToolJson(resSearch).payload as {
            readonly hits: readonly { readonly name: string }[];
          }
        ).hits.map((h) => h.name);
        expect(resHits).toContain("history_decision");
        expect(resHits).toContain("research_source");
        expect(resHits).toContain("research_assumption");

        // Apache Ossie 3-file YAML export + lossless round-trip
        const bundle = exportRepoOssie(session);
        expect(bundle["semantic_model.yaml"]).toContain("session_task");
        expect(bundle["semantic_model.yaml"]).toContain("policy_violation");
        expect(bundle["semantic_model.yaml"]).toContain("stated");
        expect(bundle["ontology.yaml"]).toContain("session_verification");
        const imported = importOssieBundle(bundle);
        expect(imported.relations.length).toBeGreaterThan(20);
      })
  );

  it.effect.prop(
    "enforces session completion invariant, tracks unresolved contradictions, and resolves them on supersede",
    { taskId: taskIdArb },
    ({ taskId }) =>
      Effect.gen(function* () {
        const session = yield* openRepoBrain({
          includeHistory: false,
          includeMessageRules: false,
          includePolicyFacts: false,
          includeResearch: false,
        });

        // Attempting to mark a task done without verification MUST fail
        const badCommit = yield* callRepoTool(session, "lion_commit", {
          program: [
            "fact",
            ["session_task", ["quote", taskId], "Ship feature", "done"],
          ],
        });
        expect(parseToolJson(badCommit).isError).toBe(true);

        // Committing task + verification + two contradicting active decisions
        const conflictCommit = yield* callRepoTool(session, "lion_commit", {
          program: [
            "fact",
            ["session_task", ["quote", taskId], "Ship feature", "done"],
            ["session_verification", ["quote", taskId], "vitest passed 5/5"],
            ["session_decision", "d1", "storage", "json"],
            ["session_decision", "d2", "storage", "lsm-spine"],
            ["contradicts", "d1", "d2", "mutually exclusive storage engines"],
          ],
        });
        expect(parseToolJson(conflictCommit).isError).toBe(false);

        // Both d1 and d2 are active, so unresolved_contradiction must fire
        const openConflict = yield* callRepoTool(session, "lion_eval", {
          program: [
            "query",
            ["unresolved_contradiction", "?a", "?b", "?reason"],
          ],
        });
        expect(
          (parseToolJson(openConflict).payload as { readonly value: unknown[] })
            .value
        ).toEqual([
          { a: "d1", b: "d2", reason: "mutually exclusive storage engines" },
        ]);

        // Superseding d1 with d2 resolves the contradiction and leaves only d2 active
        const resolveCommit = yield* callRepoTool(session, "lion_commit", {
          program: ["fact", ["supersedes", "d2", "d1"]],
        });
        expect(parseToolJson(resolveCommit).isError).toBe(false);

        const afterResolve = yield* callRepoTool(session, "lion_eval", {
          program: [
            "query",
            ["unresolved_contradiction", "?a", "?b", "?reason"],
          ],
        });
        expect(
          (parseToolJson(afterResolve).payload as { readonly value: unknown[] })
            .value
        ).toEqual([]);

        const activeRes = yield* callRepoTool(session, "lion_eval", {
          program: ["query", ["active_decision", "?id", "?topic", "?choice"]],
        });
        const active = parseToolJson(activeRes);
        expect(active.isError).toBe(false);
        expect((active.payload as { readonly value: unknown }).value).toEqual([
          { choice: "lsm-spine", id: "d2", topic: "storage" },
        ]);
      }),
    { arbitrary: { runs: 10 } }
  );

  it("exports serveMcpStdio and startLionServer from @lionlang/cli/runtime and migrates mcp-repo CLI off relative ../cli/src/* imports", () => {
    expect(typeof serveMcpStdio).toBe("function");
    expect(typeof startLionServer).toBe("function");
    expect(typeof openStoreFromSpec).toBe("function");
    expect(typeof SqliteObjectStore).toBe("function");

    const repoRoot = resolve(import.meta.dirname, "../../../..");
    const specRaw = readFileSync(
      resolve(repoRoot, "specs/metrics/mcp-repo-cli.lion.json"),
      "utf8"
    );
    const spec = JSON.parse(specRaw) as {
      readonly imports: readonly {
        readonly from: string;
        readonly names: readonly string[];
      }[];
    };
    expect(spec.imports.some((imp) => imp.from.includes("../cli/src/"))).toBe(
      false
    );
    const runtimeImport = spec.imports.find(
      (imp) => imp.from === "@lionlang/cli/runtime"
    );
    expect(runtimeImport?.names).toEqual(["serveMcpStdio", "startLionServer"]);
    const storageImport = spec.imports.find(
      (imp) => imp.from === "@lionlang/cli/storage"
    );
    expect(storageImport?.names).toEqual([
      "openStoreFromSpec",
      "SqliteObjectStore",
    ]);

    const generated = readFileSync(
      resolve(repoRoot, "packages/metrics/mcp-repo.ts"),
      "utf8"
    );
    expect(generated).not.toContain("../cli/src/");
    expect(generated).toContain(
      'import { serveMcpStdio, startLionServer } from "@lionlang/cli/runtime";'
    );
    expect(generated).toContain(
      'import { openStoreFromSpec, SqliteObjectStore } from "@lionlang/cli/storage";'
    );
  });
});
