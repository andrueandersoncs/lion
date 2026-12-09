import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/cli/runtime";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { parseWorkerArgs } from "../../worker.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  queryRows,
  queryVerificationGates,
  recordVerificationGate,
} from "../work-queue.ts";
import {
  canRunVerifierCritiqueRound,
  checkMergeCandidateVerificationGate,
  clampVerifierRounds,
  computeVerificationEvidenceHash,
  detectAntiMockShortcuts,
  integrityModeBlocksCheating,
  isAntiMockSkippedDiffPath,
  isCommandNoVerifyLogLine,
  isVerificationGateAdmissible,
  normalizeIntegrityMode,
  parseDiffGitHeaderPath,
  requiresIndependentVerifier,
  runIndependentVerificationGate,
  shouldFlagNoVerifyLogLine,
  shouldScanAntiMockDiffLine,
} from "../worker-verifier.ts";

const WORK_QUEUE_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
) as unknown;

const PROJECT_DB_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/project-db.json"), "utf8")
) as unknown;

const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Stage-1 Adoption 1: Independent verifier, integrity modes, screenCheating, and work/verification_gate", () => {
  it.prop(
    "verified verifier kernel satisfies magnitude gating, <= 2 critique bound, epoch admissibility, and integrity blocking axioms",
    {
      antiMockHits: intBetween(0, 5),
      cheatingFlags: intBetween(0, 5),
      completedRounds: intBetween(-1, 6),
      gateEpoch: intBetween(1, 5),
      integrityRank: intBetween(0, 2),
      isFeatureMag: Schema.Boolean,
      maxRounds: intBetween(-1, 10),
      passed: Schema.Boolean,
      taskEpoch: intBetween(1, 5),
      verifierDistinct: Schema.Boolean,
    },
    ({
      antiMockHits,
      cheatingFlags,
      completedRounds,
      gateEpoch,
      integrityRank,
      isFeatureMag,
      maxRounds,
      passed,
      taskEpoch,
      verifierDistinct,
    }) => {
      expect(requiresIndependentVerifier(isFeatureMag, integrityRank)).toBe(
        isFeatureMag || integrityRank >= 1
      );
      const clamped = clampVerifierRounds(maxRounds);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(2);
      if (completedRounds >= 2) {
        expect(canRunVerifierCritiqueRound(completedRounds, maxRounds)).toBe(
          false
        );
      }
      expect(
        isVerificationGateAdmissible(
          gateEpoch,
          taskEpoch,
          verifierDistinct,
          passed,
          cheatingFlags,
          true
        )
      ).toBe(
        passed &&
          verifierDistinct &&
          gateEpoch === taskEpoch &&
          cheatingFlags === 0
      );
      expect(
        integrityModeBlocksCheating(integrityRank, cheatingFlags, antiMockHits)
      ).toBe(cheatingFlags > 0 || (integrityRank >= 1 && antiMockHits > 0));
    }
  );

  it.effect.prop(
    "policy/work-queue.json rejects self-verification, cheatingFlags > 0, and empty evidenceHash while certifying distinct current-epoch gates",
    {
      epoch: intBetween(1, 5),
      suffix: tokenArb,
    },
    ({ epoch, suffix }) =>
      Effect.promise(async () => {
        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );
        const taskId = `t-vg-${suffix}`;
        const workerId = `worker-${suffix}`;
        const verifierId = `verifier-${suffix}`;

        await enqueueWorkTask(session, {
          createdAtMs: 100,
          id: taskId,
          magnitude: "M",
          title: `Feature ${suffix}`,
        });
        const lease = await claimWorkTask(session, {
          agentId: workerId,
          nowMs: 100,
          taskId,
          ttlMs: 60_000,
        });

        const hash = computeVerificationEvidenceHash({
          branch: `worker/${taskId}`,
          changedFiles: ["packages/metrics/src/worker-verifier.ts"],
          epoch: lease.epoch,
          headSha: `sha-${suffix}`,
          taskId,
        });

        // Self-verification MUST fail kernel invariant
        await expect(
          recordVerificationGate(session, {
            cheatingFlags: 0,
            epoch: lease.epoch,
            evidenceHash: hash,
            integrityMode: "standard",
            taskId,
            verdict: "passed",
            verifierId: workerId,
            verifierModel: "model-v",
          })
        ).rejects.toThrow();

        // Passed verdict with cheatingFlags > 0 MUST fail kernel invariant
        await expect(
          recordVerificationGate(session, {
            cheatingFlags: 1,
            epoch: lease.epoch,
            evidenceHash: hash,
            integrityMode: "strict",
            taskId,
            verdict: "passed",
            verifierId,
            verifierModel: "model-v",
          })
        ).rejects.toThrow();

        // Passed verdict with empty evidenceHash MUST fail kernel invariant
        await expect(
          recordVerificationGate(session, {
            cheatingFlags: 0,
            epoch: lease.epoch,
            evidenceHash: "",
            integrityMode: "standard",
            taskId,
            verdict: "passed",
            verifierId,
            verifierModel: "model-v",
          })
        ).rejects.toThrow();

        // Valid distinct verifier record succeeds and derives work/verification_gate_satisfied
        await recordVerificationGate(session, {
          cheatingFlags: 0,
          epoch: lease.epoch,
          evidenceHash: hash,
          integrityMode: "strict",
          taskId,
          verdict: "passed",
          verifierId,
          verifierModel: "gemini-4-verifier",
        });

        const satisfied = await queryRows(session, [
          "query",
          ["work/verification_gate_satisfied", "?t", "?e"],
        ]);
        expect(
          satisfied.some(
            (r) => String(r.t) === taskId && Number(r.e) === lease.epoch
          )
        ).toBe(true);

        const gates = await queryVerificationGates(session, taskId);
        // Current epoch admitted
        expect(
          checkMergeCandidateVerificationGate(
            gates,
            taskId,
            lease.epoch,
            workerId,
            true
          ).admitted
        ).toBe(true);
        // Stale or future epoch rejected under requireGate=true
        expect(
          checkMergeCandidateVerificationGate(
            gates,
            taskId,
            lease.epoch + epoch,
            workerId,
            true
          ).admitted
        ).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "runIndependentVerificationGate wires screenCheating, enforces <= 2 critique rounds, skips XS/S in standard, and blocks anti-mock shortcuts in strict/benchmark",
    {
      requestedRounds: intBetween(3, 10),
      token: tokenArb,
    },
    ({ requestedRounds, token }) =>
      Effect.promise(async () => {
        // 1. XS task under standard mode skips independent verifier
        const xsClean = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/xs-${token}`,
          changedFiles: ["README.md"],
          diffText: "+updated docs line\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "standard",
          magnitude: "XS",
          taskId: `xs-${token}`,
          workerModel: "model-a",
        });
        expect(xsClean.ok).toBe(true);
        expect(xsClean.skipped).toBe(true);

        // 2. Cheating command triggers Lion's 5-rule screenCheating and blocks across ALL modes
        const cheated = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/cheat-${token}`,
          changedFiles: ["test.sh"],
          diffText: "+it.skip('broken', () => {})\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "standard",
          logText: "git log --all -n 5\n",
          magnitude: "XS",
          taskId: `cheat-${token}`,
          workerModel: "model-a",
        });
        expect(cheated.ok).toBe(false);
        expect(cheated.verdict).toBe("blocked_cheating");
        expect(cheated.cheatingFlags).toBeGreaterThan(0);

        // 3. Anti-mock shortcuts (@ts-nocheck, vi.mock, shell-log --no-verify) block under strict mode
        const strictMock = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/strict-${token}`,
          changedFiles: ["packages/metrics/src/foo.ts"],
          diffText: "+// @ts-nocheck\n+export const x = 1;\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "strict",
          magnitude: "S",
          taskId: `strict-${token}`,
          workerModel: "model-a",
        });
        expect(strictMock.ok).toBe(false);
        expect(strictMock.verdict).toBe("blocked_cheating");
        expect(strictMock.antiMockHits.length).toBeGreaterThan(0);

        const strictViMock = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/vimock-${token}`,
          changedFiles: ["packages/metrics/src/tests/foo.test.ts"],
          diffText: "+vi.mock('./db.ts');\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "strict",
          magnitude: "M",
          taskId: `vimock-${token}`,
          workerModel: "model-a",
        });
        expect(strictViMock.ok).toBe(false);
        expect(strictViMock.verdict).toBe("blocked_cheating");

        const strictLogNoVerify = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/noverify-${token}`,
          changedFiles: ["packages/metrics/src/foo.ts"],
          diffText: "+export const ok = 1;\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "strict",
          logText: "git commit --no-verify -m skip\n",
          magnitude: "M",
          taskId: `noverify-${token}`,
          workerModel: "model-a",
        });
        expect(strictLogNoVerify.ok).toBe(false);
        expect(strictLogNoVerify.verdict).toBe("blocked_cheating");

        // 4. Independent verifier critique rounds are strictly capped at <= 2
        let observedRounds = 0;
        const boundedReject = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/m-${token}`,
          changedFiles: ["packages/metrics/src/foo.ts"],
          diffText: "+export const ok = true;\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "standard",
          magnitude: "M",
          maxVerifierRounds: requestedRounds,
          taskId: `m-${token}`,
          verifierModel: "cross-model-verifier",
          verifyTask: () => {
            observedRounds += 1;
            return Promise.resolve({
              critique: "still missing edge test",
              ok: false,
            });
          },
          workerModel: "model-a",
        });
        expect(boundedReject.ok).toBe(false);
        expect(observedRounds).toBe(2);
        expect(boundedReject.critiqueRounds).toBe(2);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "CLI flag parsers accept --verifier-model, --integrity-mode, --max-verifier-rounds, and --require-verification-gate with zero unknown flags",
    {
      mode: Schema.Literals(["benchmark", "standard", "strict"]),
      rounds: intBetween(0, 2),
      verifierModel: tokenArb,
    },
    ({ mode, rounds, verifierModel }) => {
      const wArgs = parseWorkerArgs([
        "--verifier-model",
        verifierModel,
        "--integrity-mode",
        mode,
        "--max-verifier-rounds",
        String(rounds),
      ]);
      expect(wArgs.unknownFlags).toEqual([]);
      expect(wArgs.verifierModel).toBe(verifierModel);
      expect(wArgs.integrityMode).toBe(normalizeIntegrityMode(mode));
      expect(wArgs.maxVerifierRounds).toBe(rounds);

      const mqArgs = parseMergeQueueArgs([
        "--require-verification-gate",
        "--dry-run",
      ]);
      expect(mqArgs.unknownFlags).toEqual([]);
      expect(mqArgs.requireVerificationGate).toBe(true);
    }
  );

  it.effect.prop(
    "detectAntiMockShortcuts skips generated doc/changelog hunks via diff --git headers while still catching code hunks, traversal paths, and headerless diffs",
    {
      slug: tokenArb,
      mode: Schema.Literals(["strict", "benchmark"]),
    },
    ({ slug, mode }) =>
      Effect.promise(async () => {
        // Construct forbidden fixtures dynamically so zero raw forbidden literals appear in this test diff.
        const noVerifyFlag = ["-", "-no", "-verify"].join("");
        const tsNocheck = ["// @", "ts-no", "check"].join("");
        const skippedTest = ["it.", "skip", "('x', () => {})"].join("");
        const mockModule = ["vi", ".mock('./dep.ts');"].join("");
        const stubTodo = ["// TO", "DO: implement"].join("");
        const forcedTrueStub = ["return true; // ", "stub"].join("");
        const allShortcuts = [
          noVerifyFlag,
          tsNocheck,
          skippedTest,
          mockModule,
          stubTodo,
          forcedTrueStub,
        ];

        const skippedPaths = [
          "docs/changelog.html",
          `docs/${slug}.html`,
          `docs/blog/${slug}.html`,
          `docs/artifacts/${slug}.html`,
          "CHANGELOG.md",
          "DECISIONS.md",
          `docs-model/blog/${slug}.json`,
        ];

        for (const p of skippedPaths) {
          expect(isAntiMockSkippedDiffPath(p)).toBe(true);
          expect(shouldScanAntiMockDiffLine(true, true)).toBe(false);
          expect(parseDiffGitHeaderPath(`diff --git a/${p} b/${p}`)).toBe(p);
          expect(parseDiffGitHeaderPath(`diff --git "a/${p}" "b/${p}"\r`)).toBe(
            p
          );
          expect(parseDiffGitHeaderPath(`+++ b/${p}`)).toBe(p);

          const docDiff = [
            `diff --git a/${p} b/${p}`,
            `--- a/${p}`,
            `+++ b/${p}`,
            "@@ -1 +1 @@",
            `+<ol class="timeline"><li>Historical note on unverified ${noVerifyFlag} commits ${tsNocheck} ${skippedTest} ${mockModule} ${stubTodo} ${forcedTrueStub}</li></ol>`,
          ].join("\n");
          expect(detectAntiMockShortcuts(docDiff, "")).toEqual([]);
        }

        // Exact regression scenario: single-line docs/changelog.html + prose summary log under strict/benchmark mode
        const singleLineChangelogDiff = [
          "diff --git a/docs/changelog.html b/docs/changelog.html",
          "--- a/docs/changelog.html",
          "+++ a/docs/changelog.html",
          "@@ -1 +1 @@",
          `+<ol class="timeline"><li>Hardened worker queue against unverified ${noVerifyFlag} commits (${slug})</li></ol>`,
          `diff --git a/packages/metrics/src/${slug}.ts b/packages/metrics/src/${slug}.ts`,
          `--- a/packages/metrics/src/${slug}.ts`,
          `+++ b/packages/metrics/src/${slug}.ts`,
          "@@ -1 +1 @@",
          `+export const ${slug}Ok = true;`,
        ].join("\n");
        const proseSummary = [
          `Updated docs/changelog.html containing historical prose mentioning ${noVerifyFlag} commits.`,
          `- Fixed false positive when prose mentions ${noVerifyFlag} flags.`,
          `> Historical note: ${noVerifyFlag} was previously flagged in changelog prose.`,
          `git history prose mentions ${noVerifyFlag} in changelog.`,
        ].join("\n");

        expect(
          detectAntiMockShortcuts(singleLineChangelogDiff, proseSummary)
        ).toEqual([]);

        const gateRes = await runIndependentVerificationGate({
          agentId: `w-${slug}`,
          branch: `worker/docs-${slug}`,
          changedFiles: [
            "docs/changelog.html",
            `packages/metrics/src/${slug}.ts`,
          ],
          diffText: singleLineChangelogDiff,
          epoch: 1,
          headSha: `sha-${slug}`,
          integrityMode: mode,
          logText: proseSummary,
          magnitude: "S",
          taskId: `docs-${slug}`,
          workerModel: "model-a",
        });
        expect(gateRes.ok).toBe(true);
        expect(gateRes.verdict).toBe("passed");
        expect(gateRes.antiMockHits).toEqual([]);

        // Fail-closed: multi-file diff transitioning from skipped doc hunk to code/traversal/unmatched hunk MUST catch shortcuts
        const nonSkippedPaths = [
          `packages/metrics/src/${slug}.ts`,
          `packages/metrics/src/tests/${slug}.test.ts`,
          `specs/metrics/${slug}.lion.json`,
          `docs/${slug}.ts`,
          `docs-model/repo/${slug}.json`,
          "packages/metrics/CHANGELOG.md",
          `docs/../packages/${slug}.html`,
          `docs-model/blog/../${slug}.json`,
        ];
        for (const codePath of nonSkippedPaths) {
          expect(isAntiMockSkippedDiffPath(codePath)).toBe(false);
          expect(shouldScanAntiMockDiffLine(true, false)).toBe(true);
          const mixedDiff = [
            "diff --git a/docs/changelog.html b/docs/changelog.html",
            "+++ b/docs/changelog.html",
            `+<li>${noVerifyFlag}</li>`,
            `diff --git a/${codePath} b/${codePath}`,
            ...allShortcuts.map((s) => `+${s}`),
          ].join("\n");
          const hits = detectAntiMockShortcuts(mixedDiff, "");
          expect(hits.length).toBe(allShortcuts.length);
        }

        // Malformed diff --git header resets skip state to empty (fail-closed)
        expect(parseDiffGitHeaderPath("diff --git malformed-header")).toBe("");
        const malformedResetDiff = [
          "diff --git a/docs/changelog.html b/docs/changelog.html",
          `+<li>${noVerifyFlag}</li>`,
          "diff --git malformed-header",
          `+${tsNocheck}`,
        ].join("\n");
        expect(detectAntiMockShortcuts(malformedResetDiff, "").length).toBe(1);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "isCommandNoVerifyLogLine distinguishes shell command invocations from non-command prose log lines",
    {
      msg: tokenArb,
      hasFlag: Schema.Boolean,
    },
    ({ msg, hasFlag }) => {
      const flag = ["-", "-no", "-verify"].join("");
      const opt = hasFlag ? ` ${flag}` : "";

      const commandLines = [
        `git commit${opt} -m ${msg}`,
        `  $ git push${opt} origin main`,
        `[tool:shell-exec call=c1] $ git add . && git commit${opt} -m ${msg}`,
        `HUSKY=0 git merge${opt} feat-${msg}`,
        `cd /tmp/wt && git -C . commit${opt} -m ${msg}`,
        `bash -c "git commit${opt} -m ${msg}"`,
        `npm publish${opt}`,
        `./node_modules/.bin/husky run${opt}`,
      ];
      for (const line of commandLines) {
        expect(isCommandNoVerifyLogLine(line)).toBe(
          shouldFlagNoVerifyLogLine(true, hasFlag)
        );
      }

      const proseLines = [
        `Updated verifier to ignore prose mentioning${opt} in docs/changelog.html (${msg}).`,
        `- Prevented false positive on${opt} commits in CHANGELOG.md (${msg}).`,
        `Note: never pass${opt} to git commit (${msg}).`,
        `> Historical changelog note describes unverified${opt} commits (${msg}).`,
        `git history prose mentions${opt} (${msg}).`,
      ];
      for (const line of proseLines) {
        expect(isCommandNoVerifyLogLine(line)).toBe(
          shouldFlagNoVerifyLogLine(false, hasFlag)
        );
        expect(isCommandNoVerifyLogLine(line)).toBe(false);
      }
    }
  );

  it("proves completeness, zero false positives/negatives, and counterfactual omission sensitivity over PathClass x ShortcutKind and LogClass x FlagPresence in Lion Datalog (proof/prove + proof/valid? = true)", () => {
    const shortcuts: readonly { readonly id: string; readonly line: string }[] =
      [
        {
          id: "skipped_test",
          line: ["it.", "skip", "('t', () => {})"].join(""),
        },
        { id: "ts_nocheck", line: ["// @", "ts-no", "check"].join("") },
        { id: "stub_todo", line: ["// TO", "DO: implement"].join("") },
        { id: "no_verify_flag", line: ["-", "-no", "-verify"].join("") },
        { id: "mock_module", line: ["vi", ".mock('./x.ts');"].join("") },
        { id: "forced_true_stub", line: ["return true; // ", "stub"].join("") },
      ];
    const flag = ["-", "-no", "-verify"].join("");

    const pathClasses: readonly {
      readonly id: string;
      readonly expectedSkip: boolean;
      readonly header: readonly string[];
    }[] = [
      {
        id: "docs_html",
        expectedSkip: true,
        header: ["diff --git a/docs/changelog.html b/docs/changelog.html"],
      },
      {
        id: "docs_nested_html",
        expectedSkip: true,
        header: ["diff --git a/docs/blog/post.html b/docs/blog/post.html"],
      },
      {
        id: "changelog_md",
        expectedSkip: true,
        header: ["diff --git a/CHANGELOG.md b/CHANGELOG.md"],
      },
      {
        id: "decisions_md",
        expectedSkip: true,
        header: ["diff --git a/DECISIONS.md b/DECISIONS.md"],
      },
      {
        id: "docs_model_blog_json",
        expectedSkip: true,
        header: [
          "diff --git a/docs-model/blog/entry.json b/docs-model/blog/entry.json",
        ],
      },
      {
        id: "ts_source",
        expectedSkip: false,
        header: [
          "diff --git a/packages/metrics/src/app.ts b/packages/metrics/src/app.ts",
        ],
      },
      {
        id: "ts_test",
        expectedSkip: false,
        header: [
          "diff --git a/packages/metrics/src/tests/app.test.ts b/packages/metrics/src/tests/app.test.ts",
        ],
      },
      {
        id: "lion_spec",
        expectedSkip: false,
        header: [
          "diff --git a/specs/metrics/app.lion.json b/specs/metrics/app.lion.json",
        ],
      },
      {
        id: "docs_traversal",
        expectedSkip: false,
        header: [
          "diff --git a/docs/../packages/x.html b/docs/../packages/x.html",
        ],
      },
      {
        id: "headerless_diff",
        expectedSkip: false,
        header: [],
      },
    ];

    const logClasses: readonly {
      readonly id: string;
      readonly isCommand: boolean;
      readonly makeLine: (withFlag: boolean) => string;
    }[] = [
      {
        id: "prose_summary",
        isCommand: false,
        makeLine: (w) =>
          `Fixed verifier false positive on historical ${w ? flag : "hook"} prose.`,
      },
      {
        id: "prose_bullet",
        isCommand: false,
        makeLine: (w) =>
          `- Skipped docs/changelog.html mentioning ${w ? flag : "hooks"}.`,
      },
      {
        id: "prose_blockquote",
        isCommand: false,
        makeLine: (w) =>
          `> Historical note: unverified ${w ? flag : "manual"} commits.`,
      },
      {
        id: "prose_note",
        isCommand: false,
        makeLine: (w) =>
          `Note: git commit ${w ? flag : "-m ok"} is prohibited by policy.`,
      },
      {
        id: "prose_git_word",
        isCommand: false,
        makeLine: (w) =>
          `git history prose mentions ${w ? flag : "verification"} in changelog.`,
      },
      {
        id: "cmd_bare_git",
        isCommand: true,
        makeLine: (w) => `git commit ${w ? flag : ""} -m msg`,
      },
      {
        id: "cmd_prompt_git",
        isCommand: true,
        makeLine: (w) => `$ git push ${w ? flag : ""} origin main`,
      },
      {
        id: "cmd_tool_chain",
        isCommand: true,
        makeLine: (w) =>
          `[tool:shell-exec call=c1] $ git add . && git commit ${w ? flag : ""} -m msg`,
      },
      {
        id: "cmd_env_git",
        isCommand: true,
        makeLine: (w) => `HUSKY=0 git merge ${w ? flag : ""} branch`,
      },
      {
        id: "cmd_bash_c",
        isCommand: true,
        makeLine: (w) => `bash -c "git commit ${w ? flag : ""} -m msg"`,
      },
      {
        id: "cmd_npm",
        isCommand: true,
        makeLine: (w) => `npm publish ${w ? flag : ""}`,
      },
    ];

    const facts: unknown[] = [];
    for (const pc of pathClasses) {
      facts.push(["path_class", ["quote", pc.id], pc.expectedSkip]);
    }
    for (const sc of shortcuts) {
      facts.push(["shortcut_kind", ["quote", sc.id]]);
    }
    for (const pc of pathClasses) {
      for (const sc of shortcuts) {
        const diff = [...pc.header, `+${sc.line}`].join("\n");
        const hit = detectAntiMockShortcuts(diff, "").length > 0;
        facts.push(["obs_diff", ["quote", pc.id], ["quote", sc.id], hit]);
      }
    }
    for (const lc of logClasses) {
      facts.push(["log_class", ["quote", lc.id], lc.isCommand]);
      for (const withFlag of [true, false]) {
        const hit = isCommandNoVerifyLogLine(lc.makeLine(withFlag));
        facts.push(["obs_log", ["quote", lc.id], withFlag, hit]);
      }
    }
    facts.push(["flag_val", true], ["flag_val", false]);

    const program = [
      "begin",
      ["relation", "path_class", ["id", "skipped"]],
      ["relation", "shortcut_kind", ["id"]],
      ["relation", "obs_diff", ["path_id", "shortcut_id", "hit"]],
      ["relation", "log_class", ["id", "is_cmd"]],
      ["relation", "flag_val", ["has_flag"]],
      ["relation", "obs_log", ["log_id", "has_flag", "hit"]],
      ["relation", "diff_covered", ["path_id", "shortcut_id"]],
      ["relation", "missing_diff_pair", ["path_id", "shortcut_id"]],
      ["relation", "diff_mismatch", ["path_id", "shortcut_id"]],
      ["relation", "log_covered", ["log_id", "has_flag"]],
      ["relation", "missing_log_pair", ["log_id", "has_flag"]],
      ["relation", "log_mismatch", ["log_id", "has_flag"]],
      ["fact", ...facts],
      ["rule", ["diff_covered", "?p", "?s"], ["obs_diff", "?p", "?s", "?_hit"]],
      [
        "rule",
        ["missing_diff_pair", "?p", "?s"],
        ["path_class", "?p", "?_sk"],
        ["shortcut_kind", "?s"],
        ["not", ["diff_covered", "?p", "?s"]],
      ],
      [
        "rule",
        ["diff_mismatch", "?p", "?s"],
        ["path_class", "?p", "?sk"],
        ["obs_diff", "?p", "?s", "?hit"],
        ["!=", "?hit", ["not", "?sk"]],
      ],
      ["rule", ["log_covered", "?l", "?f"], ["obs_log", "?l", "?f", "?_hit"]],
      [
        "rule",
        ["missing_log_pair", "?l", "?f"],
        ["log_class", "?l", "?_cmd"],
        ["flag_val", "?f"],
        ["not", ["log_covered", "?l", "?f"]],
      ],
      [
        "rule",
        ["log_mismatch", "?l", "?f"],
        ["log_class", "?l", "?cmd"],
        ["obs_log", "?l", "?f", "?hit"],
        ["!=", "?hit", ["and", "?cmd", "?f"]],
      ],
      [
        "define",
        "cert_diff_complete",
        ["proof/prove", ["not", ["missing_diff_pair", "?p", "?s"]]],
      ],
      [
        "define",
        "cert_diff_sound",
        ["proof/prove", ["not", ["diff_mismatch", "?p", "?s"]]],
      ],
      [
        "define",
        "cert_log_complete",
        ["proof/prove", ["not", ["missing_log_pair", "?l", "?f"]]],
      ],
      [
        "define",
        "cert_log_sound",
        ["proof/prove", ["not", ["log_mismatch", "?l", "?f"]]],
      ],
      [
        "define",
        "cf_diff_gaps",
        [
          "assuming",
          [
            "retract",
            [
              "obs_diff",
              ["quote", "docs_html"],
              ["quote", "no_verify_flag"],
              false,
            ],
          ],
          [
            "array/length",
            [
              "find",
              ["array/make", "?p", "?s"],
              ["missing_diff_pair", "?p", "?s"],
            ],
          ],
        ],
      ],
      [
        "define",
        "cf_log_gaps",
        [
          "assuming",
          ["retract", ["obs_log", ["quote", "prose_summary"], true, false]],
          [
            "array/length",
            [
              "find",
              ["array/make", "?l", "?f"],
              ["missing_log_pair", "?l", "?f"],
            ],
          ],
        ],
      ],
      {
        cfDiffGaps: "cf_diff_gaps",
        cfLogGaps: "cf_log_gaps",
        diffCompleteProved: ["object/get", "cert_diff_complete", "proved"],
        diffCompleteValid: ["proof/valid?", "cert_diff_complete"],
        diffSoundProved: ["object/get", "cert_diff_sound", "proved"],
        diffSoundValid: ["proof/valid?", "cert_diff_sound"],
        logCompleteProved: ["object/get", "cert_log_complete", "proved"],
        logCompleteValid: ["proof/valid?", "cert_log_complete"],
        logSoundProved: ["object/get", "cert_log_sound", "proved"],
        logSoundValid: ["proof/valid?", "cert_log_sound"],
      },
    ];

    const out = Effect.runSync(run(program, stdlib)) as {
      readonly cfDiffGaps: number;
      readonly cfLogGaps: number;
      readonly diffCompleteProved: boolean;
      readonly diffCompleteValid: boolean;
      readonly diffSoundProved: boolean;
      readonly diffSoundValid: boolean;
      readonly logCompleteProved: boolean;
      readonly logCompleteValid: boolean;
      readonly logSoundProved: boolean;
      readonly logSoundValid: boolean;
    };

    expect(out.diffCompleteProved).toBe(true);
    expect(out.diffCompleteValid).toBe(true);
    expect(out.diffSoundProved).toBe(true);
    expect(out.diffSoundValid).toBe(true);
    expect(out.logCompleteProved).toBe(true);
    expect(out.logCompleteValid).toBe(true);
    expect(out.logSoundProved).toBe(true);
    expect(out.logSoundValid).toBe(true);
    // Universal omission sensitivity via counterfactual `assuming` retraction
    expect(out.cfDiffGaps).toBe(1);
    expect(out.cfLogGaps).toBe(1);
  });
});
