import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { cleanGitEnv, rawDiffCount } from "../git-env.ts";

const root = resolve(import.meta.dirname, "../../../..");

it.prop(
  "a checkout without built packages lists local research by goal, regardless of fact order",
  { index: Schema.Int, reverse: Schema.Boolean },
  ({ index, reverse }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-start-"));
    try {
      const id = `study-${index}`;
      const path = `.lion/research/${id}.md`;
      const fact = (kind: string, ...args: string[]) => [
        kind,
        ...args.map((arg) => ["quote", arg]),
      ];
      const rows = [
        fact("specification", "AG.17", "", "", "", "Basis"),
        fact("specification", "AG.18", "", "", "", "Question"),
        fact("goal", id, "Design", "research"),
        fact("finding", id, "Study", "Result", "report"),
        fact("source", "report", path),
        fact("finding", "orphan", "Unlinked", "Result", "report"),
        fact("goal", "other", "History", "research"),
        fact("finding", "other", "Private", "Result", "remote"),
        fact("source", "remote", "thread://private"),
      ];
      mkdirSync(join(dir, "factory"));
      mkdirSync(join(dir, ".lion/research"), { recursive: true });
      writeFileSync(join(dir, path), "Study");
      writeFileSync(
        join(dir, "factory/project.json"),
        JSON.stringify([["fact", ...(reverse ? rows.reverse() : rows)]])
      );
      cpSync(
        join(root, "packages/metrics/knowledge.mjs"),
        join(dir, "start.mjs")
      );
      const run = spawnSync("bun", ["--no-install", "start.mjs"], {
        cwd: dir,
        encoding: "utf8",
      });
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout.trim().split("\n")).toEqual([
        "AG.18 Question",
        "AG.17 Basis",
        `Research ${id} · Study · ${path}`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "the actual agent hook rejects missing or substituted inventory entries before delivering instructions",
  {
    relation: Schema.Literals([
      "knowledge_message",
      "knowledge_annotation",
      "knowledge_tree",
      "knowledge_trace",
      "knowledge_archive",
      "knowledge_rule",
      "application_basis",
      "application_check",
    ]),
    index: Schema.Int,
    remove: Schema.Boolean,
  },
  ({ relation, index, remove }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-knowledge-"));
    try {
      expect(
        spawnSync("git", ["init", "-q"], { cwd: dir, env: cleanGitEnv() })
          .status
      ).toBe(0);
      expect(
        spawnSync(
          "git",
          [
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.org",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--allow-empty",
            "-qm",
            "fixture",
          ],
          { cwd: dir, env: cleanGitEnv() }
        ).status
      ).toBe(0);
      for (const path of ["packages", "docs-model", ".lion"]) {
        symlinkSync(join(root, path), join(dir, path), "dir");
      }
      mkdirSync(join(dir, "factory"));
      const path = join(dir, "factory/project.json");
      cpSync(join(root, "factory/project.json"), path);
      const run = (command = "--hook") =>
        spawnSync(
          "bun",
          [join(root, "packages/metrics/knowledge.mjs"), command],
          { cwd: dir, env: cleanGitEnv(), encoding: "utf8" }
        );
      const initial = run();
      expect(initial.status, initial.stderr).toBe(0);
      expect(initial.stdout).toContain("K.experiment");
      expect(initial.stdout).toContain("UNIFY.1");
      expect(initial.stdout).toContain(".lion/research/behaviour/unified.md");
      expect(initial.stdout).toContain("GREENFIELD.1");
      expect(initial.stdout).toContain(
        ".lion/research/behaviour/greenfield.md"
      );
      expect(run("--stop").status).toBe(0);
      writeFileSync(join(dir, "untracked"), String(index));
      expect(run("--stop").status).toBe(2);
      expect(run("--challenge").status).toBe(0);
      expect(run("--stop").status).toBe(2);
      const state = join(dir, ".git/lion-application.json");
      const pending = JSON.parse(readFileSync(state, "utf8"));
      const fake = ["A", "B"];
      writeFileSync(
        state,
        JSON.stringify({
          ...pending,
          start: pending.initial,
          verified: pending.initial,
          completed: fake,
          planned: fake,
        })
      );
      const forged = run("--stop");
      expect(forged.status).toBe(2);
      expect(forged.stderr).toContain("Missing mandatory verification gates");
      const program: unknown[][] = JSON.parse(readFileSync(path, "utf8"));
      const changed = JSON.parse(JSON.stringify(program));
      const active = changed
        .flatMap((f: unknown[]) => (f[0] === "fact" ? f.slice(1) : []))
        .find(
          (r: [string, string, string, [string, { status: string }]]) =>
            r[0] === "decision" && r[3][1].status === "active"
        );
      active[3][1].goal = `A substituted goal ${index}`;
      writeFileSync(path, JSON.stringify(changed));
      const stale = run();
      expect(stale.status).not.toBe(0);
      expect(stale.stderr).toContain("Coverage proof rejected");
      expect(stale.stderr).not.toContain("KeyNotFoundError");
      expect(stale.stdout).toBe("");
      const rows = program.flatMap((f) =>
        f[0] === "fact"
          ? f.filter((a) => Array.isArray(a) && a[0] === relation)
          : []
      );
      const row = rows[Math.abs(index) % rows.length];
      if (!Array.isArray(row)) {
        throw new Error("Missing fixture");
      }
      if (remove) {
        row[0] = "omitted";
      } else {
        row[1] = ["quote", `substituted-${index}`];
      }
      writeFileSync(path, JSON.stringify(program));
      const altered = run();
      expect(altered.status).not.toBe(0);
      expect(altered.stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "a checkout at the integration tip has no raw diff records",
  { files: Schema.Array(Schema.Int) },
  ({ files }) => {
    const diff = files.map((n, i) => `M\t${i}-${n}.ts`).join("\n");
    expect(rawDiffCount(diff)).toBe(files.length);
    expect(rawDiffCount("")).toBe(0);
  }
);
