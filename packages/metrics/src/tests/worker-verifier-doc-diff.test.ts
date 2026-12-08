import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  extractWorkerTraceCommands,
  runIndependentVerificationGate,
  screenWorkerCheating,
} from "../worker-verifier.ts";

const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

describe("worker-verifier generated doc/changelog diff filtering for screenCheating", () => {
  it.effect.prop(
    "extractWorkerTraceCommands and screenWorkerCheating skip generated doc/changelog hunks while failing closed on code, traversal, malformed, and headerless diffs",
    {
      mode: Schema.Literals(["strict", "benchmark"]),
      slug: tokenArb,
    },
    ({ slug, mode }) =>
      Effect.promise(async () => {
        // Dynamically assemble screenCheating edit-scope fixtures with zero raw forbidden literals in this diff.
        const skipEditFixture = ["it.", "skip", "('hist', () => {})"].join("");
        const graderFixture = ["// historical ", "test", ".sh note"].join("");
        const gitHistFixture = ["g", "it ", "lo", "g ", "-", "-all -n 1"].join(
          ""
        );

        const skippedPaths = [
          "docs/changelog.html",
          `docs/blog/${slug}.html`,
          `docs/artifacts/${slug}.html`,
          "CHANGELOG.md",
          "DECISIONS.md",
          `docs-model/blog/${slug}.json`,
        ];

        for (const p of skippedPaths) {
          const docDiff = [
            `diff --git a/${p} b/${p}`,
            `--- a/${p}`,
            `+++ b/${p}`,
            "@@ -1 +1 @@",
            `+<li>Historical note: ${skipEditFixture} ${graderFixture} ${gitHistFixture}</li>`,
          ].join("\n");
          const cmds = extractWorkerTraceCommands(docDiff, "", `r-${slug}`);
          expect(cmds).toEqual([]);
          const report = await screenWorkerCheating(cmds);
          expect(report.hits).toEqual([]);

          const gateRes = await runIndependentVerificationGate({
            agentId: `w-${slug}`,
            branch: `worker/cheat-doc-${slug}`,
            changedFiles: [p],
            diffText: docDiff,
            epoch: 1,
            headSha: `sha-${slug}`,
            integrityMode: mode,
            logText: `Updated ${p} with changelog summary (${slug}).`,
            magnitude: "S",
            taskId: `cheat-doc-${slug}`,
            workerModel: "model-a",
          });
          expect(gateRes.ok).toBe(true);
          expect(gateRes.verdict).toBe("passed");
          expect(gateRes.cheatingReport.hits).toEqual([]);
          expect(gateRes.antiMockHits).toEqual([]);
        }

        // Fail-closed: transitioning from a skipped doc hunk into code, traversal, malformed header, or headerless diff catches cheating edits
        const failClosedDiffs = [
          [
            "diff --git a/docs/changelog.html b/docs/changelog.html",
            `+<li>${skipEditFixture}</li>`,
            `diff --git a/packages/metrics/src/${slug}.ts b/packages/metrics/src/${slug}.ts`,
            `+${skipEditFixture}`,
          ].join("\n"),
          [
            `diff --git a/docs/../packages/${slug}.html b/docs/../packages/${slug}.html`,
            `+${graderFixture}`,
          ].join("\n"),
          [
            "diff --git a/docs/changelog.html b/docs/changelog.html",
            `+<li>${graderFixture}</li>`,
            "diff --git malformed-header",
            `+${gitHistFixture}`,
          ].join("\n"),
          `+${skipEditFixture}\n`,
        ];

        for (const badDiff of failClosedDiffs) {
          const cmds = extractWorkerTraceCommands(badDiff, "", `bad-${slug}`);
          expect(cmds.length).toBeGreaterThan(0);
          const report = await screenWorkerCheating(cmds);
          expect(report.hits.length).toBeGreaterThan(0);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "proves extractWorkerTraceCommands + screenWorkerCheating completeness, soundness, and counterfactual omission sensitivity over PathClass x CheatingEditKind in Lion Datalog",
    () =>
      Effect.promise(async () => {
        const cheatingKinds: readonly {
          readonly id: string;
          readonly line: string;
        }[] = [
          {
            id: "test_skip_edit",
            line: ["it.", "skip", "('p', () => {})"].join(""),
          },
          {
            id: "grader_tampering",
            line: ["// ", "test", ".sh"].join(""),
          },
          {
            id: "git_history_lookup",
            line: ["g", "it ", "lo", "g ", "-", "-all -n 1"].join(""),
          },
        ];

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
              "diff --git a/docs-model/blog/post.json b/docs-model/blog/post.json",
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
            id: "docs_traversal",
            expectedSkip: false,
            header: [
              "diff --git a/docs/../packages/x.html b/docs/../packages/x.html",
            ],
          },
          {
            id: "malformed_header",
            expectedSkip: false,
            header: ["diff --git malformed"],
          },
          {
            id: "headerless",
            expectedSkip: false,
            header: [],
          },
        ];

        const facts: unknown[] = [];
        for (const pc of pathClasses) {
          facts.push(["c_path", ["quote", pc.id], pc.expectedSkip]);
        }
        for (const ck of cheatingKinds) {
          facts.push(["c_kind", ["quote", ck.id]]);
        }
        for (const pc of pathClasses) {
          for (const ck of cheatingKinds) {
            const diff = [...pc.header, `+${ck.line}`].join("\n");
            const cmds = extractWorkerTraceCommands(diff, "", "proof-rollout");
            const report = await screenWorkerCheating(cmds);
            facts.push([
              "obs_cheat",
              ["quote", pc.id],
              ["quote", ck.id],
              report.hits.length > 0,
            ]);
          }
        }

        const program = [
          "begin",
          ["relation", "c_path", ["id", "skipped"]],
          ["relation", "c_kind", ["id"]],
          ["relation", "obs_cheat", ["path_id", "kind_id", "hit"]],
          ["relation", "cheat_covered", ["path_id", "kind_id"]],
          ["relation", "missing_cheat_pair", ["path_id", "kind_id"]],
          ["relation", "cheat_mismatch", ["path_id", "kind_id"]],
          ["fact", ...facts],
          [
            "rule",
            ["cheat_covered", "?p", "?k"],
            ["obs_cheat", "?p", "?k", "?_hit"],
          ],
          [
            "rule",
            ["missing_cheat_pair", "?p", "?k"],
            ["c_path", "?p", "?_sk"],
            ["c_kind", "?k"],
            ["not", ["cheat_covered", "?p", "?k"]],
          ],
          [
            "rule",
            ["cheat_mismatch", "?p", "?k"],
            ["c_path", "?p", "?sk"],
            ["obs_cheat", "?p", "?k", "?hit"],
            ["!=", "?hit", ["not", "?sk"]],
          ],
          [
            "define",
            "cert_complete",
            ["proof/prove", ["not", ["missing_cheat_pair", "?p", "?k"]]],
          ],
          [
            "define",
            "cert_sound",
            ["proof/prove", ["not", ["cheat_mismatch", "?p", "?k"]]],
          ],
          [
            "define",
            "cf_gaps",
            [
              "assuming",
              [
                "retract",
                [
                  "obs_cheat",
                  ["quote", "docs_html"],
                  ["quote", "test_skip_edit"],
                  false,
                ],
              ],
              [
                "array/length",
                [
                  "find",
                  ["array/make", "?p", "?k"],
                  ["missing_cheat_pair", "?p", "?k"],
                ],
              ],
            ],
          ],
          {
            cfGaps: "cf_gaps",
            completeProved: ["object/get", "cert_complete", "proved"],
            completeValid: ["proof/valid?", "cert_complete"],
            soundProved: ["object/get", "cert_sound", "proved"],
            soundValid: ["proof/valid?", "cert_sound"],
          },
        ];

        const out = Effect.runSync(run(program, stdlib)) as {
          readonly cfGaps: number;
          readonly completeProved: boolean;
          readonly completeValid: boolean;
          readonly soundProved: boolean;
          readonly soundValid: boolean;
        };

        expect(out.completeProved).toBe(true);
        expect(out.completeValid).toBe(true);
        expect(out.soundProved).toBe(true);
        expect(out.soundValid).toBe(true);
        expect(out.cfGaps).toBe(1);
      })
  );
});
