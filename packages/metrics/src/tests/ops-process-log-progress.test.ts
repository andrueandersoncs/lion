import { spawnSync } from "node:child_process";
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
import { cleanGitEnv } from "../git-env.ts";
import { evaluate, load, newDatabase } from "../lion.ts";
import {
  DEFAULT_MERGE_REGEN_CMD,
  DEFAULT_MERGE_VALIDATE_CMD,
  formatMergeQueueProgressLine,
  labelGateCommand,
  runGitSpeculativeMergeCycle,
  splitShellGateSteps,
} from "../merge-queue-cli.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { enqueueWorkTask } from "../work-queue.ts";
import {
  DEFAULT_HEARTBEAT_SUMMARY_EVERY,
  formatWorkerHeartbeatLogLine,
  nextHeartbeatSuppressedCount,
  normalizeWorkerGateLabel,
  resolveSharedWorkerRunsDir,
  runWorkerPool,
  shouldEmitWorkerHeartbeatLog,
} from "../worker-cli.ts";
import { emitDedupedWorkerHeartbeat } from "../worker-cli-helpers.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const gateTokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,12}$/))
);

const git = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`
    );
  }
  return (res.stdout ?? "").trim();
};

describe("Managed Process Logs: merge-queue phase/gate progress and deduplicated gate-annotated worker heartbeats", () => {
  it.prop(
    "splitShellGateSteps, labelGateCommand, and formatMergeQueueProgressLine preserve gate order, atomic complex shell syntax, and structured progress format",
    {
      elapsedMs: intBetween(-500, 120_000),
      gateA: gateTokenArb,
      gateB: gateTokenArb,
      gateC: gateTokenArb,
      stepIdx: intBetween(1, 6),
    },
    ({ elapsedMs, gateA, gateB, gateC, stepIdx }) => {
      const pipeline = `bun run ${gateA} && bun run ${gateB} && bun run ${gateC}`;
      const steps = splitShellGateSteps(pipeline);
      expect(steps).toEqual([
        `bun run ${gateA}`,
        `bun run ${gateB}`,
        `bun run ${gateC}`,
      ]);
      expect(labelGateCommand(`bun run ${gateA}`)).toBe(gateA);
      expect(labelGateCommand(`bunx ${gateB}`)).toBe(gateB);
      expect(labelGateCommand("   ")).toBe("validate");

      // Complex shell expressions stay atomic so quoted/piped semantics never break
      expect(splitShellGateSteps(`echo "${gateA} && ${gateB}" | cat`)).toEqual([
        `echo "${gateA} && ${gateB}" | cat`,
      ]);
      expect(splitShellGateSteps(`bun run ${gateA}; bun run ${gateB}`)).toEqual(
        [`bun run ${gateA}; bun run ${gateB}`]
      );

      // Default Lion commands split into exact regen (4) and fast policy-gated validate (4) gates
      expect(splitShellGateSteps(DEFAULT_MERGE_REGEN_CMD).length).toBe(4);
      expect(splitShellGateSteps(DEFAULT_MERGE_VALIDATE_CMD).length).toBe(4);

      const runningLine = formatMergeQueueProgressLine(
        "validate",
        gateA,
        stepIdx,
        6,
        "running",
        elapsedMs
      );
      expect(runningLine).toBe(
        `[merge-queue] validate [${stepIdx}/6] ${gateA} (running)`
      );

      const okLine = formatMergeQueueProgressLine(
        "regen",
        gateB,
        stepIdx,
        6,
        "ok",
        Math.max(0, elapsedMs)
      );
      expect(
        okLine.startsWith(`[merge-queue] regen [${stepIdx}/6] ${gateB} (ok, `)
      ).toBe(true);
      expect(okLine.endsWith("s)")).toBe(true);
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "worker heartbeat deduplication bounds emitted lines to 1 + floor((ticks - 1) / cadence) on a steady gate and emits immediately on every gate transition",
    {
      cadence: intBetween(1, 8),
      gate1: gateTokenArb,
      gate2: gateTokenArb,
      ticksOnGate1: intBetween(1, 24),
      ticksOnGate2: intBetween(1, 24),
    },
    ({ cadence, gate1, gate2, ticksOnGate1, ticksOnGate2 }) => {
      const g1 = `verify:${gate1}`;
      const g2 = `verify:${gate2 === gate1 ? `${gate2}-next` : gate2}`;
      let lastGate = "";
      let suppressed = 0;
      let emittedGate1 = 0;
      let emittedGate2 = 0;
      const lines: string[] = [];

      for (let i = 0; i < ticksOnGate1; i += 1) {
        const emit = shouldEmitWorkerHeartbeatLog(
          lastGate,
          g1,
          suppressed,
          cadence
        );
        if (emit) {
          const supReport = lastGate === g1 ? suppressed : 0;
          lines.push(
            formatWorkerHeartbeatLogLine("worker-1", "task-x", g1, supReport)
          );
          lastGate = g1;
          suppressed = nextHeartbeatSuppressedCount(true, suppressed);
          emittedGate1 += 1;
        } else {
          suppressed = nextHeartbeatSuppressedCount(false, suppressed);
        }
        expect(suppressed).toBeGreaterThanOrEqual(0);
        expect(suppressed).toBeLessThan(cadence);
      }

      const expectedGate1 = 1 + Math.floor((ticksOnGate1 - 1) / cadence);
      expect(emittedGate1).toBe(expectedGate1);

      // First tick on new gate g2 MUST emit immediately regardless of prior suppressed count
      const firstOnG2 = shouldEmitWorkerHeartbeatLog(
        lastGate,
        g2,
        suppressed,
        cadence
      );
      expect(firstOnG2).toBe(true);

      for (let i = 0; i < ticksOnGate2; i += 1) {
        const emit = shouldEmitWorkerHeartbeatLog(
          lastGate,
          g2,
          suppressed,
          cadence
        );
        if (emit) {
          const supReport = lastGate === g2 ? suppressed : 0;
          lines.push(
            formatWorkerHeartbeatLogLine("worker-1", "task-x", g2, supReport)
          );
          lastGate = g2;
          suppressed = nextHeartbeatSuppressedCount(true, suppressed);
          emittedGate2 += 1;
        } else {
          suppressed = nextHeartbeatSuppressedCount(false, suppressed);
        }
      }

      const expectedGate2 = 1 + Math.floor((ticksOnGate2 - 1) / cadence);
      expect(emittedGate2).toBe(expectedGate2);
      expect(lines.every((l) => l.includes("[gate=verify:"))).toBe(true);
      expect(normalizeWorkerGateLabel("   ")).toBe("running");
      expect(DEFAULT_HEARTBEAT_SUMMARY_EVERY).toBe(4);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "runGitSpeculativeMergeCycle streams ordered per-phase and per-gate progress lines during single-batch regen and validation and short-circuits on failing gates",
    {
      failSecondValidate: Arbitrary.schema(Schema.Boolean),
      seed: intBetween(1, 999),
    },
    ({ failSecondValidate, seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-mq-prog-"));
        const repo = join(tmp, "repo");
        const slotDir = join(tmp, "slots");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "base.txt"), "root\n", "utf8");
          git(repo, ["add", "base.txt"]);
          git(repo, ["commit", "-m", "init"]);

          const branch = `feat/progress-${seed}`;
          git(repo, ["checkout", "-b", branch, "main"]);
          writeFileSync(join(repo, `f-${seed}.txt`), "ok\n", "utf8");
          git(repo, ["add", `f-${seed}.txt`]);
          git(repo, ["commit", "-m", "feat"]);
          git(repo, ["checkout", "main"]);

          const progressLines: string[] = [];
          const validateCmd = failSecondValidate
            ? "echo gate-1 && exit 1 && echo gate-3-never"
            : "echo gate-1 && echo gate-2";

          const report = await runGitSpeculativeMergeCycle({
            branches: [branch],
            dryRun: false,
            onProgress: (line) => {
              progressLines.push(line);
            },
            regenCmd: "echo regen-a > r1.stamp && echo regen-b > r2.stamp",
            repoRoot: repo,
            slotDir,
            targetBranch: "main",
            useDb: false,
            validateCmd,
            window: 2,
          });

          expect(
            progressLines.some((l) =>
              l.startsWith("[merge-queue] cycle: 1 candidate(s)")
            )
          ).toBe(true);
          expect(
            progressLines.some((l) =>
              l.startsWith("[merge-queue] batch: 1 branch(es):")
            )
          ).toBe(true);
          expect(
            progressLines.some(
              (l) =>
                l.includes("[merge-queue] regen [1/2]") &&
                l.includes("(running)")
            )
          ).toBe(true);
          expect(
            progressLines.some(
              (l) =>
                l.includes("[merge-queue] regen [1/2]") && l.includes("(ok,")
            )
          ).toBe(true);
          expect(
            progressLines.some(
              (l) =>
                l.includes("[merge-queue] regen [2/2]") && l.includes("(ok,")
            )
          ).toBe(true);
          expect(
            progressLines.some((l) =>
              l.includes("committed single-batch regen artifacts")
            )
          ).toBe(true);

          if (failSecondValidate) {
            expect(report.cycle.merged.length).toBe(0);
            expect(report.cycle.rejected.length).toBe(1);
            expect(
              progressLines.some(
                (l) =>
                  l.includes("[merge-queue] validate [1/3]") &&
                  l.includes("(ok,")
              )
            ).toBe(true);
            expect(
              progressLines.some(
                (l) =>
                  l.includes("[merge-queue] validate [2/3]") &&
                  l.includes("(failed,")
              )
            ).toBe(true);
            // Short-circuit: gate 3 never runs after gate 2 fails
            expect(
              progressLines.some((l) =>
                l.includes("[merge-queue] validate [3/3]")
              )
            ).toBe(false);
            expect(
              progressLines.some((l) => l.startsWith("[merge-queue] rejected:"))
            ).toBe(true);
          } else {
            expect(report.cycle.merged.length).toBe(1);
            expect(
              progressLines.some(
                (l) =>
                  l.includes("[merge-queue] validate [1/2]") &&
                  l.includes("(ok,")
              )
            ).toBe(true);
            expect(
              progressLines.some(
                (l) =>
                  l.includes("[merge-queue] validate [2/2]") &&
                  l.includes("(ok,")
              )
            ).toBe(true);
            expect(
              progressLines.some((l) => l.startsWith("[merge-queue] landed:"))
            ).toBe(true);
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "runWorkerPool annotates verification heartbeats with active gate name, streams per-gate verify progress, and deduplicates consecutive identical heartbeats",
    {
      seed: intBetween(1, 999),
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-w-hb-"));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "project.sqlite");
        const capturedStderr: string[] = [];
        const origWrite = process.stderr.write.bind(process.stderr);
        const stderrSpy = ((chunk: string | Uint8Array): boolean => {
          capturedStderr.push(String(chunk));
          return true;
        }) as typeof process.stderr.write;
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "base.txt"), "root\n", "utf8");
          git(repo, ["add", "base.txt"]);
          git(repo, ["commit", "-m", "init"]);

          const taskId = `hb-task-${seed}`;
          const setup = await openSharedQueueSession(repo, storePath);
          try {
            await enqueueWorkTask(setup.session, {
              createdAtMs: Date.now() - 1000,
              id: taskId,
              magnitude: "S",
              title: "Verify active-gate heartbeat annotation",
            });
          } finally {
            setup.close();
          }

          // Also verify direct emitDedupedWorkerHeartbeat dedup behavior on a real log file
          const directLog = join(tmp, "direct-hb.log");
          const hbState = { lastGate: "", suppressed: 0 };
          process.stderr.write = stderrSpy;
          try {
            expect(
              emitDedupedWorkerHeartbeat(
                hbState,
                "w-direct",
                taskId,
                "verify:typecheck",
                directLog,
                4
              )
            ).toBe(true);
            expect(
              emitDedupedWorkerHeartbeat(
                hbState,
                "w-direct",
                taskId,
                "verify:typecheck",
                directLog,
                4
              )
            ).toBe(false);
            expect(
              emitDedupedWorkerHeartbeat(
                hbState,
                "w-direct",
                taskId,
                "verify:typecheck",
                directLog,
                4
              )
            ).toBe(false);
            expect(
              emitDedupedWorkerHeartbeat(
                hbState,
                "w-direct",
                taskId,
                "verify:typecheck",
                directLog,
                4
              )
            ).toBe(false);
            expect(
              emitDedupedWorkerHeartbeat(
                hbState,
                "w-direct",
                taskId,
                "verify:typecheck",
                directLog,
                4
              )
            ).toBe(true);
            const directLogText = readFileSync(directLog, "utf8");
            expect(directLogText).toContain("[gate=verify:typecheck]");
            expect(directLogText).toContain("+3 suppressed");

            // End-to-end worker pool run with fast heartbeat (500ms) and multi-step validateCmd
            const poolReport = await runWorkerPool({
              concurrency: 1,
              drainMergeQueue: false,
              executeTask: (ctx) => {
                writeFileSync(
                  join(ctx.worktreeDir, `w-${seed}.txt`),
                  "ok\n",
                  "utf8"
                );
                return Promise.resolve({ ok: true, turns: 1 });
              },
              once: true,
              repoRoot: repo,
              storePath,
              targetBranch: "main",
              ttlMs: 1200,
              validateCmd: "sleep 0.7 && sleep 0.7",
              workerPrefix: "hb-worker",
            });
            expect(poolReport.completed).toBe(1);
          } finally {
            process.stderr.write = origWrite;
          }

          const stderrText = capturedStderr.join("");
          expect(stderrText).toContain(
            "[hb-worker-1] verify [1/2] sleep 0.7 (running)"
          );
          expect(stderrText).toContain(
            "[hb-worker-1] verify [1/2] sleep 0.7 (ok,"
          );
          expect(stderrText).toContain(
            "[hb-worker-1] verify [2/2] sleep 0.7 (running)"
          );
          expect(stderrText).toContain(
            "[hb-worker-1] verify [2/2] sleep 0.7 (ok,"
          );
          // No unannotated legacy `(running, lease renewed)` heartbeat flood
          expect(stderrText).not.toContain("(running, lease renewed)");

          const logFile = join(
            resolveSharedWorkerRunsDir(repo, storePath),
            `${taskId}-e1.log`
          );
          expect(existsSync(logFile)).toBe(true);
          const workerLogText = readFileSync(logFile, "utf8");
          expect(workerLogText).toContain("verify [1/2] sleep 0.7");
          expect(workerLogText).toContain("[gate=verify:sleep 0.7]");
        } finally {
          process.stderr.write = origWrite;
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "TLA+ behavioral model proves heartbeat dedup & merge-queue progress proof/invariant, catches injected silent-stall bug via proof/bmc, proves liveness under wf fairness, and passes proof/refines",
    {
      cadence: intBetween(2, 5),
    },
    ({ cadence }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const program = [
          "begin",
          // 1. Inductive invariant: heartbeat suppression stays strictly bounded (< cadence) and emitted <= ticks
          [
            "define",
            "hbInv",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "ticks"]], 0],
                    ["=", ["object/get", "s", ["quote", "emitted"]], 0],
                    ["=", ["object/get", "s", ["quote", "suppressed"]], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "ticks"]],
                      0,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "emitted"]],
                      0,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "suppressed"]],
                      0,
                    ],
                    [
                      "number/lessThan",
                      ["object/get", "s", ["quote", "suppressed"]],
                      cadence,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "emitted"]],
                      ["object/get", "s", ["quote", "ticks"]],
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Suppress duplicate tick while suppressed + 1 < cadence
                    [
                      "and",
                      [
                        "number/lessThan",
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "suppressed"]],
                          1,
                        ],
                        cadence,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "ticks"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "ticks"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "emitted"]],
                        ["object/get", "s", ["quote", "emitted"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "suppressed"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "suppressed"]],
                          1,
                        ],
                      ],
                    ],
                    // Emit rollup or gate-change tick: resets suppressed to 0 and increments emitted
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", ["quote", "ticks"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "ticks"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "emitted"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "emitted"]],
                          1,
                        ],
                      ],
                      ["=", ["object/get", "s2", ["quote", "suppressed"]], 0],
                    ],
                  ],
                ],
                vars: {
                  emitted: "value/integer?",
                  suppressed: "value/integer?",
                  ticks: "value/integer?",
                },
              },
            ],
          ],
          // 2. Injected-bug BMC: omitting cadence rollover lets suppressed reach cadence (silent stall bug)
          [
            "define",
            "hbBugBmc",
            [
              "proof/bmc",
              {
                bound: cadence + 2,
                init: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", ["quote", "suppressed"]], 0],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "=",
                    ["object/get", "s2", ["quote", "suppressed"]],
                    [
                      "number/add",
                      ["object/get", "s", ["quote", "suppressed"]],
                      1,
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThan",
                    ["object/get", "s", ["quote", "suppressed"]],
                    cadence,
                  ],
                ],
                vars: {
                  suppressed: "value/integer?",
                },
              },
            ],
          ],
          // 3. Concrete heartbeat dedup state machine [suppressed, emittedFlag] for liveness + refinement
          [
            "define",
            "concreteStep",
            [
              "lambda",
              ["s", "act"],
              [
                "begin",
                ["define", "sup", ["array/at", "s", 0]],
                ["define", "em", ["array/at", "s", 1]],
                [
                  "cond",
                  [["=", "act", ["quote", "stutter"]], "s"],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "sameGateTick"]],
                      ["=", "em", 0],
                      ["number/lessThan", "sup", cadence - 1],
                    ],
                    ["array/make", ["number/add", "sup", 1], 0],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "sameGateTick"]],
                      ["=", "em", 0],
                      ["=", "sup", cadence - 1],
                    ],
                    ["array/make", 0, 1],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "gateChangeTick"]],
                      ["=", "em", 0],
                    ],
                    ["array/make", 0, 1],
                  ],
                  ["else", null],
                ],
              ],
            ],
          ],
          [
            "define",
            "hbLive",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  ["quote", "stutter"],
                  ["quote", "sameGateTick"],
                  ["quote", "gateChangeTick"],
                ],
                init: ["array/make", ["array/make", 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 1], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 1], 1]],
                step: "concreteStep",
                wf: ["array/make", ["quote", "sameGateTick"]],
              },
            ],
          ],
          [
            "define",
            "absStep",
            [
              "lambda",
              ["a", "act"],
              [
                "cond",
                [["=", "act", ["quote", "stutter"]], "a"],
                [
                  [
                    "and",
                    ["=", "act", ["quote", "emitHeartbeat"]],
                    ["=", "a", 0],
                  ],
                  1,
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "hbRef",
            [
              "proof/refines",
              {
                abstract: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "emitHeartbeat"],
                  ],
                  init: ["array/make", 0],
                  step: "absStep",
                },
                concrete: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "sameGateTick"],
                    ["quote", "gateChangeTick"],
                  ],
                  init: ["array/make", ["array/make", 0, 0]],
                  step: "concreteStep",
                },
                map: ["lambda", ["s"], ["array/at", "s", 1]],
              },
            ],
          ],
          {
            bmcBugProved: ["object/get", "hbBugBmc", ["quote", "proved"]],
            invProved: ["object/get", "hbInv", ["quote", "proved"]],
            invValid: [
              "proof/valid?",
              ["object/get", "hbInv", ["quote", "proof"]],
            ],
            liveProved: ["object/get", "hbLive", ["quote", "proved"]],
            liveValid: ["proof/valid?", "hbLive"],
            refProved: ["object/get", "hbRef", ["quote", "proved"]],
            refValid: ["proof/valid?", "hbRef"],
          },
        ];
        const outcome = yield* evaluate(lion, program, {
          database: newDatabase(lion),
        });
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) {
          throw new Error(outcome.error);
        }
        const val = outcome.value as {
          readonly bmcBugProved: boolean;
          readonly invProved: boolean;
          readonly invValid: boolean;
          readonly liveProved: boolean;
          readonly liveValid: boolean;
          readonly refProved: boolean;
          readonly refValid: boolean;
        };
        expect(val.invProved).toBe(true);
        expect(val.invValid).toBe(true);
        // Injected bug MUST fail BMC (proved === false => counterexample found)
        expect(val.bmcBugProved).toBe(false);
        expect(val.liveProved).toBe(true);
        expect(val.liveValid).toBe(true);
        expect(val.refProved).toBe(true);
        expect(val.refValid).toBe(true);
      }),
    { arbitrary: { runs: 2 } }
  );
});
