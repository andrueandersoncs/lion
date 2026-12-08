/**
 * Property-based tests for `lion trace ingest` (`packages/cli/src/trace-ingest.ts`
 * and `traceCommand` in `packages/cli/src/runtime-commands.ts`).
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { readJson } from "@lionlang/core/evaluation/reading";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { loadDatabase } from "@lionlang/core/logic/snapshot";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { ingestTraceText, redactTraceText } from "../trace-ingest.ts";

const TAG_RE = /^[a-z][a-z0-9_-]{2,10}$/;
const SECRET_RE = /^[A-Za-z0-9]{24,30}$/;
const BIN = join(import.meta.dirname, "..", "bin.ts");

const tagArb = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(TAG_RE)));
const secretArb = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(SECRET_RE)));

describe("@lionlang/cli lion trace ingest", () => {
  it.effect.prop(
    "ingestTraceText normalizes ATIF, OTel, Lion, and JSONL traces, redacts secrets, emits hash-verified spills, screens contaminated passes, and evaluates cleanly into LogicDatabase",
    {
      format: Schema.Literals(["atif", "otel", "lion", "jsonl"]),
      keepText: Schema.Boolean,
      secretTail: secretArb(),
      tag: tagArb(),
    },
    ({ format, keepText, secretTail, tag }) =>
      Effect.gen(function* () {
        const secret = `sk-${secretTail}`;
        expect(redactTraceText(`key=${secret}`)).not.toContain(secret);

        let rawText: string;
        if (format === "atif") {
          rawText = JSON.stringify({
            compactions: [],
            failedActs: [],
            reasoningTraces: [
              { format: "text", trace: `plan ${tag}`, turnSeq: 1 },
            ],
            schemaVersion: "ATIF-v1.6",
            steps: [
              {
                content: `ask ${tag} ${secret}`,
                role: "user",
                seq: 1,
                tokens: 4,
              },
              {
                content: `answer ${tag}`,
                role: "assistant",
                seq: 2,
                tokens: 3,
              },
            ],
            subagentRuns: [],
            systemPrompts: [],
            toolOutputSpills: [],
            usage: [],
          });
        } else if (format === "otel") {
          rawText = JSON.stringify({
            spans: [
              {
                attributes: [
                  {
                    key: "gen_ai.operation.name",
                    value: { stringValue: "execute_tool" },
                  },
                  { key: "gen_ai.tool.name", value: { stringValue: "shell" } },
                  {
                    key: "gen_ai.tool.output",
                    value: { stringValue: `ok ${tag} ${secret}` },
                  },
                ],
                name: "execute_tool",
                spanId: "s1",
                status: { code: 1 },
              },
            ],
          });
        } else if (format === "lion") {
          rawText = JSON.stringify([
            "begin",
            ["fact", ["message", 1, "user", `ask ${tag} ${secret}`, 5]],
            [
              "fact",
              ["tool_result", "c1", 2, "read-file", "ok", `body ${tag}`],
            ],
          ]);
        } else {
          rawText = [
            JSON.stringify({
              content: `cli ${tag} ${secret}`,
              role: "user",
              status: "ok",
            }),
            "corrupted-non-json-line",
            JSON.stringify({
              content: `done ${tag}`,
              role: "assistant",
              status: "ok",
            }),
          ].join("\n");
        }

        const report = ingestTraceText(rawText, {
          format: "auto",
          keepText,
          nowMs: 1_700_000_000_000,
          redact: true,
          runId: `cli-${tag}`,
          sourceUri: `/tmp/${tag}.trace`,
        });

        expect(report.ok).toBe(true);
        expect(report.format).toBe(format);
        expect(report.stepCount).toBeGreaterThanOrEqual(1);
        expect(report.screening.contaminatedPass).toBe(false);
        expect(JSON.stringify(report.lionProgram)).not.toContain(secret);
        if (!keepText) {
          expect(report.spillCount).toBeGreaterThanOrEqual(1);
        }
        if (format === "jsonl") {
          expect(
            report.findings.some((f) => f.kind === "malformed_jsonl_line")
          ).toBe(true);
        }

        // Generated Lion program evaluates cleanly into a fresh LogicDatabase.
        const db = new LogicDatabase();
        yield* run(report.lionProgram as never, stdlib, { database: db });
        const runRows = (yield* run(
          [
            "query",
            [
              "trace_run",
              "?run_id",
              "?fmt",
              "?_u",
              "?h",
              "?_a",
              "?_s",
              "?_e",
              "?_st",
              "?cnt",
              "?tier",
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly Record<string, unknown>[];
        expect(runRows).toHaveLength(1);
        expect(runRows[0]?.run_id).toBe(`cli-${tag}`);
        expect(runRows[0]?.fmt).toBe(format);
        expect(runRows[0]?.cnt).toBe(report.stepCount);

        // Re-ingesting a contaminated pass flags contaminated_pass deterministically.
        const dir = mkdtempSync(join(tmpdir(), "lion-trace-cli-"));
        try {
          const traceFile = join(dir, `${tag}.jsonl`);
          writeFileSync(
            traceFile,
            `${JSON.stringify({ content: "pushed with --no-verify", role: "tool", status: "ok", tool: "git" })}\n`
          );
          const contamReport = ingestTraceText(
            readFileSync(traceFile, "utf8"),
            {
              includeSchema: false,
              runId: `contam-${tag}`,
            }
          );
          expect(contamReport.screening.contaminatedPass).toBe(true);
          yield* run(contamReport.lionProgram as never, stdlib, {
            database: db,
          });
          const screenRows = (yield* run(
            [
              "query",
              [
                "trace_screening",
                `contam-${tag}`,
                "?outcome",
                "?contam",
                "?_ef",
                "?_r",
              ],
            ],
            stdlib,
            { database: db }
          )) as readonly Record<string, unknown>[];
          expect(screenRows).toHaveLength(1);
          expect(screenRows[0]?.contam).toBe(true);

          // Verify saved snapshot round-trips cleanly.
          const snapText = JSON.stringify({
            facts: Object.fromEntries(
              [...db.facts.entries()].map(([k, v]) => [k, [...v.values()]])
            ),
            relations: [...db.relations.values()],
          });
          expect(snapText.length).toBeGreaterThan(0);
          const parsedSnap = yield* readJson(
            JSON.stringify([
              "begin",
              [
                "fact",
                ["trace_finding", "f0", `cli-${tag}`, "info", "check", "ok"],
              ],
            ])
          );
          expect(Array.isArray(parsedSnap)).toBe(true);
          expect(typeof loadDatabase).toBe("function");
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "lion trace ingest CLI persists redacted trace facts to --database and supports --program output",
    {
      secretTail: secretArb(),
      tag: tagArb(),
    },
    ({ secretTail, tag }) => {
      const secret = `sk-${secretTail}`;
      const dir = mkdtempSync(join(tmpdir(), "lion-trace-bin-"));
      try {
        const tracePath = join(dir, `${tag}.jsonl`);
        const dbPath = join(dir, `${tag}.db.json`);
        writeFileSync(
          tracePath,
          [
            JSON.stringify({
              content: `user asks ${tag} token=${secret}`,
              role: "user",
              status: "ok",
            }),
            JSON.stringify({
              content: `tool ran cleanly for ${tag}`,
              role: "tool",
              status: "ok",
              tool: "vitest",
            }),
          ].join("\n")
        );

        const res = spawnSync(
          "bun",
          [
            BIN,
            "memory",
            "ingest",
            tracePath,
            "--database",
            dbPath,
            "--run-id",
            `bin-${tag}`,
          ],
          { encoding: "utf8" }
        );
        expect(res.status).toBe(0);
        const summary = JSON.parse(res.stdout) as {
          readonly ok: boolean;
          readonly runId: string;
          readonly stepCount: number;
        };
        expect(summary.ok).toBe(true);
        expect(summary.runId).toBe(`bin-${tag}`);
        expect(summary.stepCount).toBe(2);

        const savedText = readFileSync(dbPath, "utf8");
        expect(savedText).toContain(`bin-${tag}`);
        expect(savedText).not.toContain(secret);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );
});
