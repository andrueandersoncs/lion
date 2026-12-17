import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  buildAcpSpawnArgs,
  createFactoryOrchestrator,
  diffFactoryTrees,
  formatAcpSessionUpdate,
  loadFactoryConfigSnapshot,
  openIntentDatabase,
  selectAcpPermissionOption,
  verifyFactoryTree,
} from "../index.ts";
import { refreshGuardrailsSnapshot } from "../studio-snapshot.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
const REPO_FACTORY_DIR = resolve(REPO_ROOT, "factory");
const REPO_INTENT_DB = resolve(REPO_FACTORY_DIR, "project.json");

const workerSlugArb = Arbitrary.schema(
  Schema.Literals([
    "architect",
    "foreman",
    "implementer",
    "reviewer",
    "triage",
    "verifier",
  ])
);

const dirEntrySchema = Schema.Literals([
  "",
  "   ",
  "/tmp/worktree-a",
  "  /repo/extra  ",
  "\t\n",
]);

const permKindSchema = Schema.Literals([
  "allow_always",
  "allow_once",
  "reject_once",
  "custom",
]);

describe("Lion Software Factory ACP kernel, resource budgets, worker rigor alignment, and fast guardrail reload", () => {
  it.prop(
    "buildAcpSpawnArgs always enforces --stdio and --sandbox and trims non-empty --add-dir pairs",
    [Schema.Array(dirEntrySchema)],
    ([dirs]) => {
      const args = buildAcpSpawnArgs(dirs);
      expect(args.slice(0, 4)).toEqual([
        "acp",
        "--stdio",
        "--sandbox",
        "--dangerously-skip-permissions",
      ]);
      const expectedNonEmpty = dirs
        .map((d) => d.trim())
        .filter((d) => d.length > 0);
      expect(args.length).toBe(4 + expectedNonEmpty.length * 2);
      for (let i = 0; i < expectedNonEmpty.length; i += 1) {
        expect(args[4 + i * 2]).toBe("--add-dir");
        expect(args[5 + i * 2]).toBe(expectedNonEmpty[i]);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "selectAcpPermissionOption strictly prioritizes allow_always > allow_once > first string optionId > null",
    [
      Schema.Array(
        Schema.Struct({
          hasId: Schema.Boolean,
          kind: permKindSchema,
          tag: Schema.Literals(["a", "b", "c", "d"]),
        })
      ),
    ],
    ([items]) => {
      const options = items.map((itItem, idx) => ({
        kind: itItem.kind,
        ...(itItem.hasId ? { optionId: `${itItem.tag}-${idx}` } : {}),
      }));
      const actual = selectAcpPermissionOption(options);
      const expected =
        options.find(
          (o) => o.kind === "allow_always" && typeof o.optionId === "string"
        )?.optionId ??
        options.find(
          (o) => o.kind === "allow_once" && typeof o.optionId === "string"
        )?.optionId ??
        options.find((o) => typeof o.optionId === "string")?.optionId ??
        null;
      expect(actual).toBe(expected);
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "enforces cooperative ResourceAccount budgets fail-closed on verifyFactoryTree and openIntentDatabase",
    [Arbitrary.schema(Schema.Literals(["aborted_signal", "tiny_step_cap"]))],
    ([mode]) =>
      Effect.promise(async () => {
        const ac = new AbortController();
        if (mode === "aborted_signal") {
          ac.abort();
        }
        const limits =
          mode === "aborted_signal" ? { signal: ac.signal } : { maxSteps: 1 };

        await expect(
          verifyFactoryTree(REPO_FACTORY_DIR, { limits })
        ).rejects.toThrow();

        await expect(
          openIntentDatabase(REPO_INTENT_DB, { limits })
        ).rejects.toThrow();
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "all 6 factory worker prompts align with guidelines/rigor.md and guidelines/analysis.md (and reviewer/verifier enforce the 5-point Trace Litmus Test)",
    [workerSlugArb],
    ([slug]) => {
      const body = readFileSync(
        join(REPO_FACTORY_DIR, "workers", slug, "worker.md"),
        "utf8"
      );
      expect(body).toContain("guidelines/rigor.md");
      expect(body).toContain("guidelines/analysis.md");
      if (slug === "reviewer" || slug === "verifier") {
        expect(body).toContain("Trace Litmus Test");
        for (const criterion of [
          "freshness",
          "discrimination",
          "provenance",
          "falsification",
          "completeness",
        ]) {
          expect(body).toContain(criterion);
        }
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "refreshGuardrailsSnapshot updates guardrails without recomputing OFS stages/workers",
    [
      Arbitrary.schema(
        Schema.Literals([
          "Always check trace freshness before handoff",
          "Never skip property tests on runtime kernels",
        ])
      ),
    ],
    ([stmt]) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-gr-refresh-"));
        try {
          const tempIntentDb = join(tmpDir, "project.json");
          copyFileSync(REPO_INTENT_DB, tempIntentDb);
          const base = await loadFactoryConfigSnapshot({
            factoryDir: REPO_FACTORY_DIR,
            projectDbPath: tempIntentDb,
          });
          const handle = await openIntentDatabase(tempIntentDb);
          const now = new Date().toISOString();
          await handle.recordIntent(
            {
              cwd: "lion",
              gitBranch: "test",
              sessionId: "test:refresh",
              sourcePath: "test:refresh",
              sourceTool: "factory",
              startedAt: now,
            },
            {
              excerpt: stmt,
              locator: "test:1",
              polarity: "must",
              recordedAt: now,
              revision: 1,
              scope: "factory",
              sessionId: "test:refresh",
              sourceFile: "test:refresh",
              sourceKind: "user_explicit",
              statement: stmt,
              tags: ["test"],
              topic: `test:${now}`,
            }
          );
          handle.saveToFile(tempIntentDb);

          const refreshed = await refreshGuardrailsSnapshot(base, tempIntentDb);
          expect(refreshed.guardrails.length).toBe(base.guardrails.length + 1);
          expect(refreshed.ofsReport).toBe(base.ofsReport);
          expect(refreshed.stages).toBe(base.stages);
          expect(refreshed.workers).toBe(base.workers);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "formatAcpSessionUpdate ignores malformed or non-text agent_message_chunk payloads",
    [
      Arbitrary.schema(
        Schema.Literals(["image_with_text", "text_with_number", "empty_obj"])
      ),
    ],
    ([variant]) => {
      const content =
        variant === "image_with_text"
          ? { text: "should-not-emit", type: "image" }
          : variant === "text_with_number"
            ? { text: 42, type: "text" }
            : {};
      expect(
        formatAcpSessionUpdate({
          content,
          sessionUpdate: "agent_message_chunk",
        }).text
      ).toBe("");
    },
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "Intent DB redacts secrets appearing in statement-only OR excerpt-only and boots cleanly on non-existent snapshot paths",
    [
      Arbitrary.schema(
        Schema.Literals(["secret_in_statement_only", "secret_in_excerpt_only"])
      ),
    ],
    ([mode]) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-secret-side-"));
        try {
          const missingPath = join(tmpDir, "missing-project.json");
          const handle = await openIntentDatabase(missingPath);
          const fakeSecret = "ghp_1234567890abcdef1234567890abcdef1234";
          const now = new Date().toISOString();
          const id = await handle.recordIntent(
            {
              cwd: "lion",
              gitBranch: "test",
              sessionId: `sec:${mode}`,
              sourcePath: "test",
              sourceTool: "factory",
              startedAt: now,
            },
            {
              excerpt:
                mode === "secret_in_excerpt_only"
                  ? `token=${fakeSecret}`
                  : "clean excerpt",
              locator: "test:1",
              polarity: "must_not",
              recordedAt: now,
              revision: 1,
              scope: "factory",
              sessionId: `sec:${mode}`,
              sourceFile: "test",
              sourceKind: "user_explicit",
              statement:
                mode === "secret_in_statement_only"
                  ? `Never leak ${fakeSecret}`
                  : "Clean guardrail statement",
              tags: ["security"],
              topic: `sec:${mode}`,
            }
          );
          const rows = await handle.queryIntents([
            "intent_record",
            ["quote", id],
            "?_",
            "?_",
            "?_",
            "?_",
            "?stmt",
            "?_",
            "?_",
            "?_",
            "?flagged",
          ]);
          expect(rows).toEqual([{ flagged: true, stmt: "[REDACTED_SECRET]" }]);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "FactoryOrchestrator creates nested runtime directories and clears activeStageRunning/autoRunning flags on crash recovery",
    [Arbitrary.schema(Schema.Literals(["task-rec-a", "task-rec-b"]))],
    ([taskId]) => {
      const tmpDir = mkdtempSync(join(tmpdir(), "lion-orch-rec-"));
      try {
        const nestedRuntime = join(tmpDir, "deep", "nested", "factory");
        const orch1 = createFactoryOrchestrator({
          factoryDir: REPO_FACTORY_DIR,
          repoRoot: REPO_ROOT,
          runtimeDir: nestedRuntime,
        });
        orch1.dispose();

        mkdirSync(nestedRuntime, { recursive: true });
        writeFileSync(
          join(nestedRuntime, "tasks.json"),
          JSON.stringify([
            {
              activeStageRunning: true,
              autoRunning: true,
              baseSha: "111111111111",
              branch: `factory/${taskId}`,
              createdAt: "2026-12-11T14:00:00.000Z",
              envelopeHash: null,
              gate: null,
              gitDiff: "",
              gitStatus: "",
              goal: "Recover after crash",
              harness: "agy-acp",
              headSha: "111111111111",
              id: taskId,
              mergeAuthorized: false,
              mergedAt: null,
              mergedSha: null,
              proposedActs: [],
              revision: 1,
              stage: "implement",
              stageRuns: [],
              status: "running",
              title: "Crash recovery",
              traceReport: null,
              updatedAt: "2026-12-11T14:00:00.000Z",
              worktreePath: null,
            },
          ]),
          "utf8"
        );

        const orch2 = createFactoryOrchestrator({
          factoryDir: REPO_FACTORY_DIR,
          repoRoot: REPO_ROOT,
          runtimeDir: nestedRuntime,
        });
        try {
          expect(existsSync(join(nestedRuntime, "tasks.json"))).toBe(false);
          expect(existsSync(join(nestedRuntime, "project.journal"))).toBe(true);
          const recovered = orch2.getTask(taskId);
          expect(recovered?.activeStageRunning).toBe(false);
          expect(recovered?.autoRunning).toBe(false);
        } finally {
          orch2.dispose();
        }
      } finally {
        rmSync(tmpDir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "diffFactoryTrees handles zero-assertion self-diffs cleanly without emitting empty fact forms",
    [Arbitrary.schema(Schema.Literals([REPO_FACTORY_DIR]))],
    ([dir]) =>
      Effect.promise(async () => {
        const diff = await diffFactoryTrees(dir, dir);
        expect(diff.gainedViolations).toEqual([]);
        expect(diff.lostViolations).toEqual([]);
        expect(diff.secretPermissionChanges).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );
});
