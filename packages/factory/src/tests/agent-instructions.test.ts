import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { methodRevision } from "../engineering.ts";
import { assembleStagePrompt } from "../factory-prompts.ts";
import { buildInitialFactoryTask } from "../factory-types.ts";
import {
  copyDb,
  evalLionSync,
  loadFactoryDb,
  queryDb,
  quoteFactExpr,
} from "../lion-runtime.ts";

const root = resolve(import.meta.dirname, "../../../..");
const factoryDir = join(root, "factory");
const file = join(factoryDir, "project.json");
const read = (name: string) => readFileSync(name, "utf8");
const checkpoint = loadFactoryDb(JSON.parse(read(file)));
const prompt = (
  path: string,
  paths: string[],
  stage = "implement",
  worker = "implementer",
  risk: "low" | "high" = "low",
  id = "fixture",
  changedFiles: string[] = []
) => {
  const task = buildInitialFactoryTask({
    id,
    input: { title: "Test", goal: "Verify the proof.", targetPaths: paths },
    baseSha: "base",
    branch: null,
    worktreePath: null,
  });
  task.riskTier = risk;
  task.changedFiles = changedFiles;
  return assembleStagePrompt({
    stage,
    worker,
    task,
    taskId: id,
    title: task.title,
    goal: task.goal,
    factoryDir,
    projectDbPath: path,
    baseSha: "base",
    headSha: "head",
    gitDiff: "",
    priorOutputs: [],
  });
};
describe("Project instructions", () => {
  it.effect.prop(
    "publishes every approved rule once in both entry points and links its review, check and work",
    { guide: Schema.Literals(["AGENTS.md", "CLAUDE.md"]) },
    ({ guide }) =>
      Effect.sync(() => {
        const db = checkpoint;
        const md = read(join(root, guide));
        const rows = queryDb(db, [
          "agent_instruction",
          "?id",
          "?order",
          "?statement",
        ]);
        expect(rows.map((row) => row.id)).toEqual(
          expect.arrayContaining(["AG.17", "AG.18"])
        );
        expect(rows.length).toBeGreaterThanOrEqual(18);
        for (const r of rows) {
          expect(md.split(`${r.id} ${r.statement}`)).toHaveLength(2);
          expect(
            queryDb(db, [
              "and",
              ["specification_check", ["quote", r.id], "?pass", "?fail"],
              [
                "register_link",
                ["quote", r.id],
                ["quote", "references"],
                "?ref",
              ],
              ["register_entry", "?ref", ["quote", "task"], "?task"],
              ["task", "?task", "?_"],
            ])
          ).not.toEqual([]);
        }
        const review = queryDb(db, [
          "agent_review",
          "?id",
          "?review",
          "?work",
          "?goal",
          "?status",
          "?pass",
          "?fail",
        ]);
        expect(new Set(review.map((r) => r.id))).toEqual(
          new Set(rows.map((r) => r.id))
        );
        expect(
          review.every(
            (r) => r.review && r.goal && r.status && r.pass !== r.fail
          )
        ).toBe(true);
        const pending = queryDb(
          db,
          ["agent_pending", "?id", "?position", "?goal"],
          { order: "position" }
        );
        const next = queryDb(db, ["agent_next", "?id", "?goal"]);
        expect(next).toEqual(
          pending.slice(0, 1).map(({ id, goal }) => ({ id, goal }))
        );
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "includes every unscoped guardrail past 32 and uses reviewed component boundaries",
    { extra: Schema.Int, match: Schema.Boolean },
    ({ extra, match }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-context-"));
        try {
          const path = join(dir, "project.json");
          const count = 33 + Math.abs(extra % 9);
          const data = JSON.parse(read(file)) as unknown[];
          data.push(
            ...Array.from({ length: count }, (_, i) =>
              quoteFactExpr([
                "intent_record",
                `control-${i}`,
                "session",
                `control-${i}`,
                "factory",
                "must",
                "Verify the project.",
                "user_explicit",
                9000,
                "2026-12-14",
                false,
              ])
            )
          );
          writeFileSync(path, JSON.stringify(data));
          const result = await prompt(path, [
            match
              ? "packages/ui/src/index.ts"
              : "packages/ui-fake/src/index.ts",
          ]);
          for (let i = 0; i < count; i++) {
            expect(result).toContain(`control-${i} `);
          }
          expect(result.includes("intent_0d893dcdc730")).toBe(match);
          expect(result).toContain("intent_30bee4dc9643");
          expect(result).toContain("intent_4c8a9e2b1d70");
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "uses task, stage, worker and risk without sharing an earlier request",
    { review: Schema.Boolean },
    ({ review }) =>
      Effect.promise(async () => {
        const result = await prompt(
          file,
          ["packages/core/src/index.ts"],
          review ? "review" : "triage",
          review ? "reviewer" : "triage",
          review ? "high" : "low",
          review ? "DB.0" : "fixture"
        );
        expect(result).toContain("AG.17 ");
        expect(result).toContain("AG.18 ");
        expect(result.includes("AG.11 ")).toBe(review);
        expect(result.includes("C23 ")).toBe(review);
        expect(result.includes("AG.1 ")).toBe(!review);
        expect(result.includes("AG.8 ")).toBe(review);
        expect(result).not.toContain("intent_0d893dcdc730");
        const unknown = await prompt(file, []);
        expect(unknown).toContain("intent_0d893dcdc730");
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "matches full Lion selection, merges changed paths and retains uncertain cases",
    {
      risk: Schema.Literals(["high", "low"]),
      path: Schema.Literals([
        "packages/ui",
        "packages/ui/src/index.ts",
        "packages/ui-fake/file.ts",
        "factory/project.json",
      ]),
    },
    ({ risk, path }) =>
      Effect.promise(async () => {
        const observed = "packages/core/src/logic/index.ts";
        const result = await prompt(
          file,
          [path],
          "implement",
          "implementer",
          risk,
          "fixture",
          [observed]
        );
        const probeDb = copyDb(checkpoint);
        evalLionSync(
          [
            "begin",
            quoteFactExpr([
              "agent_request",
              "fixture",
              "implement",
              "implementer",
              risk,
            ]),
            quoteFactExpr(["agent_path", "fixture", path]),
            quoteFactExpr(["agent_path", "fixture", observed]),
          ],
          { database: probeDb }
        );
        const wanted = queryDb(
          probeDb,
          ["agent_prompt", ["quote", "fixture"], "?id", "?body"],
          { order: "id" }
        ) as readonly { id: string; body: string }[];
        const block = result
          .split("## Applicable project instructions\n")[1]
          ?.split("\n\n")[0];
        expect(block).toEqual(
          wanted.map((r) => `- ${r.id} ${r.body}`).join("\n")
        );
        expect(block).toContain("5.2×9.4 ");
        expect(block?.includes("AG.11 ")).toBe(risk === "high");
        expect(block?.includes("intent_0d893dcdc730")).toBe(
          path === "packages/ui" || path.startsWith("packages/ui/")
        );
        expect(block?.includes("C23 ")).toBe(path === "factory/project.json");
        const uncertain = await prompt(file, [path, "../outside"]);
        expect(uncertain).toContain("intent_acp_providers");
        expect(uncertain).not.toContain("intent_1f35754be1f2");
      }),
    { arbitrary: { runs: 4 } }
  );
  it.effect.prop(
    "blocks a matched requirement or assessment whose text was lost",
    { cell: Schema.Boolean },
    ({ cell }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-content-"));
        try {
          const path = join(dir, "project.json");
          const data = JSON.parse(read(file)) as unknown[];
          const edited = data.filter(
            (form) =>
              !(
                Array.isArray(form) &&
                form[0] === "rule" &&
                Array.isArray(form[2]) &&
                form[2][0] === "agent_content" &&
                Array.isArray(form[3]) &&
                form[3][0] === (cell ? "assessment_cell" : "specification")
              )
          );
          expect(edited).toHaveLength(data.length - 1);
          writeFileSync(path, JSON.stringify(edited));
          await expect(
            prompt(path, ["factory/project.json", "packages/core/src/logic/"])
          ).rejects.toThrow("agent_omission");
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
  it.effect.prop(
    "rejects missing obligations and forged requests and invalidates stale prompt evidence",
    {
      scope: Schema.Literals(["global", "matched"]),
    },
    ({ scope }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-omission-"));
        try {
          const path = join(dir, "project.json");
          const task = buildInitialFactoryTask({
            id: "test",
            input: { title: "Test", goal: "Review the proof." },
            baseSha: "base",
            branch: null,
            worktreePath: null,
          });
          const data = JSON.parse(read(file)) as unknown[];
          const edited = data.filter(
            (form) =>
              !(
                Array.isArray(form) &&
                form[0] === "rule" &&
                Array.isArray(form[2]) &&
                form[2][0] === "agent_prompt" &&
                Array.isArray(form[3]) &&
                form[3][0] ===
                  (scope === "global" ? "agent_request" : "agent_match")
              )
          );
          writeFileSync(path, JSON.stringify(edited));
          expect(methodRevision(task, path)).not.toBe(
            methodRevision(task, file)
          );
          await expect(prompt(path, ["factory/project.json"])).rejects.toThrow(
            "agent_omission"
          );
          writeFileSync(
            path,
            JSON.stringify([
              ...data,
              quoteFactExpr(["agent_path", "fixture", "factory/project.json"]),
            ])
          );
          await expect(prompt(path, [])).rejects.toThrow(
            "derived for each request"
          );
        } finally {
          rmSync(dir, { recursive: true, force: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
