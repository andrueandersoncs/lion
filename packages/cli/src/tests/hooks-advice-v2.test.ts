import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { HOOK_PRE_TOOL_USE_BUDGET_MS } from "../hook-kernel.ts";
import { DEFAULT_CONTRIBUTORS, runContributors } from "../hook-runner.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9-]{2,10}$/))
);

describe("v2 .lion/advice.json PreToolUse fast advice hook", () => {
  it.effect.prop(
    "v2 .lion/advice.json PreToolUse lookup stays under 10ms, enforces LCA arrow scope & 4 verified classes, suppresses canonical home/tests, and never loads TypeScript",
    {
      family: slugArb,
      session: slugArb,
    },
    ({ family, session }) =>
      Effect.promise(async () => {
        // Hook runner must never import TypeScript compiler at runtime
        const runnerSrc = readFileSync(
          join(import.meta.dirname, "../hook-runner.ts"),
          "utf8"
        );
        expect(runnerSrc).not.toContain('from "typescript"');

        const dir = mkdtempSync(join(tmpdir(), "lion-advice-v2-"));
        try {
          mkdirSync(join(dir, ".lion"), { recursive: true });
          const members = [
            `LION_TOKEN_${family}_ONE`,
            `LION_TOKEN_${family}_TWO`,
            `LION_TOKEN_${family}_THREE`,
          ];
          writeFileSync(
            join(dir, ".lion", "advice.json"),
            JSON.stringify({
              arrows: [
                {
                  commits: 2,
                  directionality: 1,
                  externalWrap: false,
                  files: 3,
                  forward: 3,
                  from: "packages/demo/src/legacy-helper",
                  reverse: 0,
                  sameSymbol: true,
                  scope: "packages/demo/src",
                  to: "packages/demo/src/modern-helper",
                },
              ],
              generatedAt: "2026-12-05T00:00:00.000Z",
              head: "abcdef123456",
              importsOf: {
                "packages/demo/src/consumer.ts": [
                  "packages/demo/src/target.ts",
                ],
              },
              items: [],
              restatements: [
                {
                  adviceClass: "hand-list",
                  bits: 42,
                  canonicalHome: "packages/demo/src/canonical.ts",
                  family: `hand-list:${family}`,
                  files: [
                    "packages/demo/src/canonical.ts",
                    "packages/demo/src/dup.ts",
                  ],
                  members,
                  message: `Mirrors [hand-list]: reuse from packages/demo/src/canonical.ts (${family})`,
                },
                {
                  adviceClass: "raw-literal",
                  bits: 99,
                  canonicalHome: "packages/demo/src/noise.ts",
                  family: `raw:${family}`,
                  files: ["packages/demo/src/noise.ts"],
                  members: ["UNVERIFIED_CLASS_SHOULD_NEVER_FIRE"],
                  message: "should never fire",
                },
              ],
              version: 2,
            }),
            "utf8"
          );

          // 1. Inside LCA scope with retired import -> fires advisory (exit 0) under 10ms
          const inScope = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: 'import { foo } from "./legacy-helper.ts";\n',
                file_path: "packages/demo/src/new-feature.ts",
              },
            },
            sessionId: `${session}-arrow`,
          });
          expect(inScope.exitCode).toBe(0);
          expect(inScope.emittedContext).toContain("modern-helper");
          expect(inScope.diagnostics[0]?.status).toBe("ok");

          // Median warm v2 snapshot lookup stays within the 10ms PreToolUse budget even under parallel CI load
          const v2ArrowSamples: number[] = [];
          for (let i = 0; i < 5; i += 1) {
            const sample = await runContributors({
              contributors: DEFAULT_CONTRIBUTORS,
              cwd: dir,
              event: "PreToolUse",
              host: "claude",
              payload: {
                tool_input: {
                  content: 'import { foo } from "./legacy-helper.ts";\n',
                  file_path: "packages/demo/src/new-feature.ts",
                },
              },
              persistSession: false,
            });
            expect(sample.emittedContext).toContain("modern-helper");
            v2ArrowSamples.push(sample.durationMs);
          }
          v2ArrowSamples.sort((a, b) => a - b);
          expect(v2ArrowSamples[2]).toBeLessThanOrEqual(
            HOOK_PRE_TOOL_USE_BUDGET_MS
          );

          // 2. Outside LCA scope -> silent
          const outScope = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: 'import { foo } from "./legacy-helper.ts";\n',
                file_path: "packages/other/src/new-feature.ts",
              },
            },
            sessionId: `${session}-out`,
          });
          expect(outScope.exitCode).toBe(0);
          expect(outScope.emittedContext).toBe("");

          // 3. Verified hand-list restatement fires on non-canonical file, deduplicates on repeat, silent on canonical home & test files
          const handListHit = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/other.ts",
              },
            },
            sessionId: `${session}-hl`,
          });
          expect(handListHit.exitCode).toBe(0);
          expect(handListHit.emittedContext).toContain(family);
          expect(handListHit.diagnostics[0]?.status).toBe("ok");

          const v2HandListSamples: number[] = [];
          for (let i = 0; i < 5; i += 1) {
            const sample = await runContributors({
              contributors: DEFAULT_CONTRIBUTORS,
              cwd: dir,
              event: "PreToolUse",
              host: "claude",
              payload: {
                tool_input: {
                  content: `const xs = ${JSON.stringify(members)};`,
                  file_path: "packages/demo/src/other.ts",
                },
              },
              persistSession: false,
            });
            expect(sample.emittedContext).toContain(family);
            v2HandListSamples.push(sample.durationMs);
          }
          v2HandListSamples.sort((a, b) => a - b);
          expect(v2HandListSamples[2]).toBeLessThanOrEqual(
            HOOK_PRE_TOOL_USE_BUDGET_MS
          );

          const handListRepeat = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/other2.ts",
              },
            },
            sessionId: `${session}-hl`,
          });
          expect(handListRepeat.exitCode).toBe(0);
          expect(handListRepeat.emittedContext).toBe("");

          const onCanonical = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/canonical.ts",
              },
            },
            sessionId: `${session}-canon`,
          });
          expect(onCanonical.emittedContext).toBe("");

          const onTestFile = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: `const xs = ${JSON.stringify(members)};`,
                file_path: "packages/demo/src/tests/other.test.ts",
              },
            },
            sessionId: `${session}-test`,
          });
          expect(onTestFile.emittedContext).toBe("");

          // 4. Unverified raw-literal class is strictly rejected
          const unverified = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: {
                content: 'const x = "UNVERIFIED_CLASS_SHOULD_NEVER_FIRE";',
                file_path: "packages/demo/src/other.ts",
              },
            },
            sessionId: `${session}-raw`,
          });
          expect(unverified.emittedContext).toBe("");

          // 5. Unsupported snapshot version -> silent
          writeFileSync(
            join(dir, ".lion", "advice.json"),
            JSON.stringify({
              items: [{ family, message: "old" }],
              version: 99,
            }),
            "utf8"
          );
          const badVer = await runContributors({
            contributors: DEFAULT_CONTRIBUTORS,
            cwd: dir,
            event: "PreToolUse",
            host: "claude",
            payload: {
              tool_input: { file_path: "packages/demo/src/other.ts" },
            },
            sessionId: `${session}-ver`,
          });
          expect(badVer.exitCode).toBe(0);
          expect(badVer.emittedContext).toBe("");
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
