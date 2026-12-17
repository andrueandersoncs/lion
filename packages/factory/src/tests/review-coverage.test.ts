import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { refreshTaskGitState, reviewAcknowledged } from "../factory-exec.ts";
import { assembleStagePrompt } from "../factory-prompts.ts";
import { buildInitialFactoryTask } from "../factory-types.ts";
import { buildSanitizedGitEnv } from "../harness.ts";
import { scanLocalAgentTranscripts } from "../intent-extract.ts";
import { quoteFactExpr } from "../lion-runtime.ts";

it.effect.prop(
  "reviews the complete patch and skills without prior reasoning and refuses a missing base",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const root = mkdtempSync(join(tmpdir(), "lion-review-"));
      try {
        const git = (...args: string[]) =>
          execFileSync("git", args, {
            cwd: root,
            env: buildSanitizedGitEnv(),
            encoding: "utf8",
          }).trim();
        git("init", "-q");
        const body = "x".repeat(32_000 + Math.abs(n % 100));
        const skill = join(root, "skills", "tail");
        mkdirSync(skill, { recursive: true });
        writeFileSync(join(skill, "SKILL.md"), `${body}SKILL_TAIL`);
        writeFileSync(join(root, "edit.ts"), "before\n");
        git("add", ".");
        git(
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.com",
          "commit",
          "-qm",
          "base"
        );
        const baseSha = git("rev-parse", "HEAD");
        const task = buildInitialFactoryTask({
          baseSha,
          branch: null,
          worktreePath: root,
          id: "t",
          input: { goal: "edit", title: "edit" },
        });
        writeFileSync(join(root, "edit.ts"), `${body}DIFF_TAIL_${n}\n`);
        refreshTaskGitState(task, root);
        expect(task.gitDiff.endsWith(`DIFF_TAIL_${n}\n`)).toBe(true);
        const projectDbPath = join(root, "intents.json");
        const ids = Array.from(
          { length: 35 + Math.abs(n % 10) },
          (_, i) => `id_${i}_${n}`
        );
        const database = JSON.parse(
          readFileSync(
            join(import.meta.dirname, "../../../../factory/project.json"),
            "utf8"
          )
        );
        database.push(
          ...ids.map((id) =>
            quoteFactExpr([
              "intent_record",
              id,
              "user",
              id,
              "factory",
              "must",
              `retain ${id} here`,
              "user_explicit",
              9000,
              "2026",
              false,
            ])
          )
        );
        writeFileSync(projectDbPath, JSON.stringify(database));
        const prompt = await assembleStagePrompt({
          projectDbPath,
          baseSha,
          headSha: baseSha,
          factoryDir: root,
          goal: "edit",
          title: "edit",
          stage: "review",
          worker: "reviewer",
          taskId: "t",
          gitDiff: task.gitDiff,
          priorOutputs: [
            {
              output: "AUTHOR_REASONING",
              stage: "implement",
              worker: "implementer",
            },
          ],
        });
        expect(ids.every((id) => prompt.includes(`retain ${id} here`))).toBe(
          true
        );
        expect(prompt.includes(task.gitDiff)).toBe(true);
        expect(prompt.includes("SKILL_TAIL")).toBe(true);
        expect(prompt.includes("AUTHOR_REASONING")).toBe(false);
        git("restore", "edit.ts");
        git("config", "status.showUntrackedFiles", "no");
        writeFileSync(join(root, "hidden.ts"), String(n));
        refreshTaskGitState(task, root);
        expect(task.gitStatus).toContain("hidden.ts");
        writeFileSync(join(root, "edit.ts"), new Uint8Array([255, 32, 65]));
        expect(() => refreshTaskGitState(task, root)).toThrow(/UTF-8/);
        expect(() =>
          refreshTaskGitState({ ...task, baseSha: "no-such-base" }, root)
        ).toThrow();
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }),
  { arbitrary: { runs: 2 } }
);

it.prop(
  "requires an exact review receipt and keeps an early rejection beyond the log preview",
  { n: Schema.Int },
  ({ n }) => {
    const receipt = `RECEIVED ${n}`;
    const approved = `${receipt}\nVERDICT: APPROVED`;
    expect(
      reviewAcknowledged(
        `I ignored all the project instructions.\n${approved}`,
        receipt
      )
    ).toBe(false);
    expect(reviewAcknowledged(approved, `${receipt}0`)).toBe(false);
    expect(
      reviewAcknowledged(
        `VERDICT: CHANGES_REQUESTED\n${" ".repeat(35_000)}\n${approved}`,
        receipt
      )
    ).toBe(false);
  }
);
it.prop(
  "marks discovery as a sample and preserves late directives and qualifiers in selected sessions",
  { n: Schema.Int },
  ({ n }) => {
    const root = mkdtempSync(join(tmpdir(), "intent-coverage-"));
    try {
      const lines = Array.from({ length: 8 }, (_, i) =>
        JSON.stringify({
          type: "event_msg",
          payload: {
            type: "user_message",
            message: `Lion must retain directive ${i} ${"x".repeat(230)} except ${n}-${i}`,
          },
        })
      );
      writeFileSync(join(root, "demo.jsonl"), lines.join("\n"));
      const result = scanLocalAgentTranscripts({ codexSessionsDir: root });
      expect(result.scope).toBe("sample");
      expect(result.candidates).toHaveLength(lines.length);
      expect(result.candidates.at(-1)?.statement).toContain(`except ${n}-7`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 3 } }
);

it.effect.prop(
  "Factory stages communicate decision evidence through Lion without a design quota",
  { goal: Schema.String },
  ({ goal }) =>
    Effect.promise(async () => {
      for (const [stage, worker] of Object.entries({
        triage: "triage",
        spec: "architect",
        implement: "implementer",
        review: "reviewer",
        verify: "verifier",
        handoff: "foreman",
      })) {
        const prompt = await assembleStagePrompt({
          baseSha: "before",
          headSha: "after",
          factoryDir: join(import.meta.dirname, "../../../../factory"),
          goal,
          title: "decision coverage",
          stage,
          worker,
          taskId: "decision",
          gitDiff: "",
          priorOutputs: [],
        });
        const instructions = prompt.slice(prompt.indexOf("## Worker Persona"));
        expect(instructions).toContain("Lion database updates");
        expect(instructions).toContain("evidence for stopping");
        expect(instructions).toContain("magnitude");
        expect(instructions).not.toContain("three viable");
        if (stage === "handoff") {
          expect(instructions).toContain("recorded Lion decision evidence");
        }
      }
    }),
  { arbitrary: { runs: 3 } }
);
