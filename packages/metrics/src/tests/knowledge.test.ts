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

const root = resolve(import.meta.dirname, "../../../..");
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
    ]),
    index: Schema.Int,
    remove: Schema.Boolean,
  },
  ({ relation, index, remove }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-knowledge-"));
    try {
      for (const path of ["packages", "docs-model", ".lion"]) {
        symlinkSync(join(root, path), join(dir, path), "dir");
      }
      mkdirSync(join(dir, "factory"));
      const path = join(dir, "factory/project.json");
      cpSync(join(root, "factory/project.json"), path);
      const run = () =>
        spawnSync(
          "bun",
          [join(root, "packages/metrics/knowledge.mjs"), "--hook"],
          { cwd: dir, encoding: "utf8" }
        );
      const initial = run();
      expect(initial.status).toBe(0);
      expect(initial.stdout).toContain("K.experiment");
      const program: unknown[][] = JSON.parse(readFileSync(path, "utf8"));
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
