import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseSubagentInvokeArgs } from "../meta-optimize.ts";
import {
  agentStep,
  createAgentHost,
  createNodeWorkspace,
  type ModelAdapter,
  makeWorkflowBindings,
  parallel,
  phase,
  pipeline,
  runDeclarativeWorkflow,
  WORKFLOW_COMBINATOR_BINDINGS,
} from "../runtime.ts";
import { sanitizedGitEnv } from "../subagent-worktree.ts";

const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

const initTempGitRepo = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const env = sanitizedGitEnv();
  execFileSync("git", ["init", "-q"], { cwd: dir, env });
  execFileSync("git", ["config", "user.email", "test@lionlang.dev"], {
    cwd: dir,
    env,
  });
  execFileSync("git", ["config", "user.name", "Lion Test"], { cwd: dir, env });
  writeFileSync(join(dir, "README.md"), "# initial\n", "utf8");
  execFileSync("git", ["add", "README.md"], { cwd: dir, env });
  execFileSync("git", ["commit", "-q", "-m", "initial"], { cwd: dir, env });
  return dir;
};

describe("Stage-1 Adoption 3: Declarative Lion JSON workflows and model-selectable subagent worktree isolation", () => {
  it.effect.prop(
    "evaluates phase, parallel, and pipeline combinators with returnSchema checks and workflow/* outer bindings (0 core LOC)",
    {
      a: tokenArb,
      b: tokenArb,
    },
    ({ a, b }) =>
      Effect.promise(async () => {
        const model: ModelAdapter = {
          generate: (req) => {
            const prompt = req.messages.at(-1)?.content ?? "";
            if (prompt.includes("BAD_SCHEMA")) {
              return Effect.succeed({ text: JSON.stringify({ wrong: true }) });
            }
            if (prompt.includes("SYNTH")) {
              return Effect.succeed({
                text: JSON.stringify({ combined: `${a}+${b}`, ok: true }),
              });
            }
            if (prompt.includes(`STEP_${a}`)) {
              return Effect.succeed({ text: JSON.stringify({ tag: a }) });
            }
            return Effect.succeed({ text: JSON.stringify({ tag: b }) });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(createAgentHost({ model }));

        const wf = pipeline(
          [
            phase(
              "fanout",
              parallel(
                [
                  agentStep({ id: "w1", task: `STEP_${a}` }),
                  agentStep({ id: "w2", task: `STEP_${b}` }),
                ],
                { maxConcurrency: 2 }
              ),
              ["schema/arrayOf", { tag: "value/string?" }]
            ),
            phase("synth", agentStep({ id: "w3", task: "SYNTH" }), {
              combined: "value/string?",
              ok: "value/boolean?",
            }),
          ],
          { combined: "value/string?", ok: "value/boolean?" }
        );

        const res = await runDeclarativeWorkflow(host, wf);
        expect(res.ok).toBe(true);
        expect(res.schemaValid).toBe(true);
        expect(res.output).toEqual({ combined: `${a}+${b}`, ok: true });

        // Failing returnSchema check MUST fail closed!
        const badRes = await runDeclarativeWorkflow(
          host,
          phase("bad", agentStep({ id: "w-bad", task: "BAD_SCHEMA" }), {
            requiredKey: "value/string?",
          })
        );
        expect(badRes.ok).toBe(false);
        expect(badRes.schemaValid).toBe(false);

        // Outer workflow/* bindings expose all 5 combinator primitives
        const bindings = makeWorkflowBindings(host);
        for (const name of WORKFLOW_COMBINATOR_BINDINGS) {
          expect(typeof bindings[name]).toBe("function");
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "subagent-invoke workspaceMode=worktree isolates edits, commits WIP on cleanup, preserves parent repo, and leaks zero worktrees",
    {
      token: tokenArb,
    },
    ({ token }) =>
      Effect.promise(async () => {
        // Verify parseSubagentInvokeArgs parses workspaceMode cleanly
        const parsedWt = parseSubagentInvokeArgs({
          task: `do ${token}`,
          workspaceMode: "worktree",
        });
        expect(parsedWt.workspaceMode).toBe("worktree");
        const parsedInherit = parseSubagentInvokeArgs({
          task: `do ${token}`,
          workspaceMode: "inherit",
        });
        expect(parsedInherit.workspaceMode).toBe("inherit");

        const repoDir = initTempGitRepo("lion-subagent-wt-test-");
        try {
          let calls = 0;
          const childModel: ModelAdapter = {
            generate: () => {
              calls += 1;
              if (calls === 1) {
                return Effect.succeed({
                  toolCalls: [
                    {
                      args: {
                        content: `isolated-${token}\n`,
                        path: `sub-${token}.txt`,
                      },
                      id: `w-${token}`,
                      tool: "write-file",
                    },
                  ],
                });
              }
              return Effect.succeed({ text: `wrote sub-${token}.txt` });
            },
            summarize: () => Effect.succeed("summary"),
          };

          const host = await Effect.runPromise(
            createAgentHost({
              model: childModel,
              workspace: createNodeWorkspace(repoDir),
              workspaceRoot: repoDir,
            })
          );

          const res = await host.invokeSubagent({
            name: `wt-${token}`,
            task: `write isolated file ${token}`,
            workspaceMode: "worktree",
          });

          expect(res.ok).toBe(true);
          expect(res.worktreeBranch).toContain("subagent/");
          expect(res.wipSaved).toBe(true);

          // Parent working tree stays completely untouched!
          expect(existsSync(join(repoDir, `sub-${token}.txt`))).toBe(false);
          expect(readFileSync(join(repoDir, "README.md"), "utf8")).toBe(
            "# initial\n"
          );

          // Zero leaked worktrees remain (only the main repo worktree)
          const env = sanitizedGitEnv();
          const wtList = execFileSync(
            "git",
            ["worktree", "list", "--porcelain"],
            {
              cwd: repoDir,
              encoding: "utf8",
              env,
            }
          );
          const wtCount = wtList
            .split("\n")
            .filter((line) => line.startsWith("worktree ")).length;
          expect(wtCount).toBe(1);

          // WIP commit was preserved on the subagent branch!
          const branchContent = execFileSync(
            "git",
            ["show", `${res.worktreeBranch}:sub-${token}.txt`],
            { cwd: repoDir, encoding: "utf8", env }
          );
          expect(branchContent).toBe(`isolated-${token}\n`);
        } finally {
          rmSync(repoDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
