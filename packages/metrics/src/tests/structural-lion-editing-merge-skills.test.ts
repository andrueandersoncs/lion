/**
 * Property-based tests for dogfooding Lion's 12 structural AST editing,
 * semantic merge-file, doc, and skill CLI subcommands across .gitattributes,
 * merge-driver installation, worker prompts, ATIF telemetry, modular policy,
 * and auto-discovered Mission Control formal/TLA+ proofs.
 */
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { extractAtifBounceTelemetry } from "../agent-runner.ts";
import { cleanGitEnv } from "../git-env.ts";
import {
  installLionMergeFileDriver,
  installMergeDriver,
  LION_MERGE_FILE_DRIVER_NAME,
} from "../merge-driver.ts";
import { discoverOpsProofPaths } from "../ops-ui.ts";
import {
  collectStructuralEditingMergeSkillsAtoms,
  REQUIRED_AGENT_STRUCTURAL_TOOLS,
  REQUIRED_STRUCTURAL_CLI_COMMANDS,
} from "../policy/structural-lion-editing-merge-skills.ts";
import { REPOSITORY } from "../sources.ts";
import { buildWorkerPrompt } from "../worker-cli-helpers.ts";

const IDENT_RE = /^[a-z][a-z0-9_]{2,9}$/;
const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(IDENT_RE))
);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 99, minimum: 1 }))
);

const writeTempFile = (root: string, rel: string, content: string) => {
  const full = join(root, rel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
};

describe("structural Lion editing, lion merge-file driver, worker prompts, and Mission Control proofs", () => {
  it.prop(
    "installMergeDriver configures merge.lion-merge-file.driver and git merges disjoint Lion JSON definitions cleanly while flagging divergent edits as func/hole conflicts",
    {
      conflictSameDef: Arbitrary.schema(Schema.Boolean),
      oursSym: identArb,
      oursVal: smallIntArb,
      theirsSym: identArb,
      theirsVal: smallIntArb,
    },
    ({ conflictSameDef, oursSym, oursVal, theirsSym, theirsVal }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-merge-file-driver-"));
      const env = cleanGitEnv();
      const git = (...args: string[]) =>
        spawnSync("git", args, { cwd: root, encoding: "utf8", env });
      try {
        expect(git("init", "-q", "-b", "main").status).toBe(0);
        git("config", "user.email", "test@example.com");
        git("config", "user.name", "Test");
        git("config", "commit.gpgsign", "false");

        const cliBin = join(REPOSITORY, "packages/cli/src/bin.ts");
        expect(installMergeDriver(root, undefined, env)).toBe(true);
        expect(
          installLionMergeFileDriver(
            root,
            `bun run ${cliBin} ast merge-file %O %A %B --out %A`,
            env
          )
        ).toBe(true);

        const cfg = git(
          "config",
          "--local",
          `merge.${LION_MERGE_FILE_DRIVER_NAME}.driver`
        );
        expect(cfg.status).toBe(0);
        expect(cfg.stdout).toContain("merge-file %O %A %B --out %A");

        writeTempFile(
          root,
          ".gitattributes",
          "prog.json merge=lion-merge-file\n"
        );
        const baseProg = ["begin", ["define", "shared_base", 10]];
        writeTempFile(
          root,
          "prog.json",
          `${JSON.stringify(baseProg, null, 2)}\n`
        );
        expect(git("add", "-A").status).toBe(0);
        expect(git("commit", "-q", "-m", "base").status).toBe(0);

        const symO = `ours_${oursSym}`;
        const symT = `theirs_${theirsSym}`;
        expect(git("checkout", "-q", "-b", "feature").status).toBe(0);
        const featureProg = conflictSameDef
          ? ["begin", ["define", "shared_base", oursVal + 100]]
          : [
              "begin",
              ["define", "shared_base", 10],
              ["define", symT, theirsVal],
            ];
        writeTempFile(
          root,
          "prog.json",
          `${JSON.stringify(featureProg, null, 2)}\n`
        );
        expect(git("add", "prog.json").status).toBe(0);
        expect(git("commit", "-q", "-m", "feature").status).toBe(0);

        expect(git("checkout", "-q", "main").status).toBe(0);
        const mainProg = conflictSameDef
          ? ["begin", ["define", "shared_base", theirsVal + 300]]
          : ["begin", ["define", "shared_base", 10], ["define", symO, oursVal]];
        writeTempFile(
          root,
          "prog.json",
          `${JSON.stringify(mainProg, null, 2)}\n`
        );
        expect(git("add", "prog.json").status).toBe(0);
        expect(git("commit", "-q", "-m", "main").status).toBe(0);

        const mergeRes = git("merge", "--no-edit", "feature");
        const mergedText = readFileSync(join(root, "prog.json"), "utf8");
        if (conflictSameDef) {
          expect(mergeRes.status).not.toBe(0);
          expect(mergedText).toContain("func/hole");
        } else {
          expect(mergeRes.status).toBe(0);
          expect(mergedText).toContain(symO);
          expect(mergedText).toContain(symT);
        }
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "buildWorkerPrompt surfaces structural Lion AST/doc/skill workflows and extractAtifBounceTelemetry tracks structural reads before edits",
    {
      taskSlug: identArb,
    },
    ({ taskSlug }) => {
      const prompt = buildWorkerPrompt(
        `res-${taskSlug}`,
        `Implement ${taskSlug}`,
        "worker-1",
        1,
        `worker/res-${taskSlug}-e1`,
        "M"
      );
      expect(prompt).toContain("lion-view");
      expect(prompt).toContain("lion-edit");
      expect(prompt).toContain("lion doc");
      expect(prompt).toContain("lion skill");
      expect(prompt).toContain("edit-file");

      const telemetry = extractAtifBounceTelemetry({
        agent: "lion-agent",
        schema_version: "ATIF-v1.6",
        session_id: "s1",
        steps: [
          {
            content: "",
            role: "assistant",
            seq: 1,
            toolCalls: [
              {
                args: { path: "specs/x.lion.json" },
                id: "c1",
                tool: "lion-view",
              },
            ],
          },
          {
            content: "",
            role: "assistant",
            seq: 2,
            toolCalls: [
              {
                args: { path: "specs/x.lion.json" },
                id: "c2",
                tool: "lion-edit",
              },
            ],
          },
        ],
        usage: [],
      } as unknown as Parameters<typeof extractAtifBounceTelemetry>[0]);
      expect(telemetry.queriedBeforeFirstEdit).toBe(true);
      expect(telemetry.toolCalls.map((t) => t.name)).toEqual([
        "lion-view",
        "lion-edit",
      ]);
    },
    { arbitrary: { runs: 25 } }
  );

  it("passes modular policy audit and Mission Control formal + TLA+ proof shards with 100% kernel validity", () => {
    expect(REQUIRED_AGENT_STRUCTURAL_TOOLS.length).toBe(8);
    expect(REQUIRED_STRUCTURAL_CLI_COMMANDS.length).toBe(12);
    const gaps = collectStructuralEditingMergeSkillsAtoms(REPOSITORY);
    expect(gaps).toEqual([]);

    const discovered = discoverOpsProofPaths(REPOSITORY);
    const formalPath = join(
      REPOSITORY,
      "packages/metrics/ops/proofs/structural-lion-editing-merge-skills.formal.lion.json"
    );
    const tlaPath = join(
      REPOSITORY,
      "packages/metrics/ops/proofs/structural-lion-editing-merge-skills.tla.lion.json"
    );
    expect(discovered).toContain(formalPath);
    expect(discovered).toContain(tlaPath);

    for (const proofFile of [formalPath, tlaPath]) {
      const prog = JSON.parse(readFileSync(proofFile, "utf8"));
      const rows = Effect.runSync(run(prog, stdlib)) as readonly {
        readonly holds: boolean;
        readonly name: string;
        readonly valid: boolean;
      }[];
      expect(rows.length).toBeGreaterThanOrEqual(4);
      for (const row of rows) {
        expect(row.holds, `holds failed for ${row.name}`).toBe(true);
        expect(row.valid, `proof/valid? failed for ${row.name}`).toBe(true);
      }
    }
  });
});
