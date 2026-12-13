import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { collectChangedDiffMutations } from "../diff-mutator.ts";
import { listChangedSpecFiles } from "../extract-batch.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  checkAll,
  summarizeMutationVerdicts,
  type Verdict,
} from "../mutation.ts";
import { REPOSITORY } from "../sources.ts";

it.effect.prop(
  "cannot summarize an incomplete mutation sample or dispatch a nonempty plan to no workers",
  { n: Schema.Int },
  ({ n }) =>
    Effect.promise(async () => {
      const gap = new Array<Verdict>(1 + Math.abs(n % 8));
      expect(() => summarizeMutationVerdicts(gap, true)).toThrow();
      await expect(
        checkAll(
          [{ file: "example.ts", name: String(n), find: "a", replace: "b" }],
          []
        )
      ).rejects.toThrow("incomplete coverage");
    })
);
it.prop(
  "inventory ignores config that strips prefixes or escapes Unicode spec names",
  { n: Schema.Int },
  ({ n }) => {
    const root = mkdtempSync(join(tmpdir(), "inventory-lion-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          cwd: root,
          env: cleanGitEnv(),
          encoding: "utf8",
        });
      git("init", "-q");
      git("config", "diff.noprefix", "true");
      git("config", "core.quotePath", "true");
      mkdirSync(join(root, "packages/m/src"), { recursive: true });
      mkdirSync(join(root, "specs"));
      const source = join(root, "packages/m/src/demo.ts");
      const spec = join(root, `specs/雪${n}.lion.json`);
      writeFileSync(source, "export const active=false;\n");
      writeFileSync(
        spec,
        JSON.stringify({
          module: "example",
          target: "packages/m/src/demo.ts",
          definitions: [],
        })
      );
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
      writeFileSync(source, "export const active=true;\n");
      expect(
        collectChangedDiffMutations(root, { baseRef: "HEAD" })
      ).toHaveLength(1);
      git("restore", "packages/m/src/demo.ts");
      writeFileSync(
        spec,
        JSON.stringify({
          module: "example2",
          target: "packages/m/src/demo.ts",
          definitions: [],
        })
      );
      expect(listChangedSpecFiles(root)).toContain(spec);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
it.prop(
  "audit mode conflicts and ranges cannot silently change the requested patch",
  { n: Schema.Int },
  ({ n }) => {
    for (const args of [
      ["--base", "HEAD..HEAD"],
      ["--base", "HEAD", "--stats"],
      ["--commit", "HEAD", "--base", "HEAD"],
      ["--replay", "--limit", `bad-${n}`],
    ]) {
      const res = spawnSync(
        "bun",
        ["packages/metrics/decision-audit.ts", ...args],
        { cwd: REPOSITORY, env: cleanGitEnv(), encoding: "utf8" }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toMatch(/Ambiguous|positive replay|rev-parse/);
    }
  },
  { arbitrary: { runs: 1 } }
);
