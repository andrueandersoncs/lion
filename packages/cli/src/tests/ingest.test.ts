import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";

import {
  DIAGNOSTIC_KINDS,
  evaluateIngestionFindings,
  type FindingKind,
  findingCategoryOf,
  ingestInMemory,
  LOSS_KINDS,
  type RawFindingInput,
} from "../ingest.ts";

const ALL_KINDS: readonly FindingKind[] = [...LOSS_KINDS, ...DIAGNOSTIC_KINDS];

const kindArb = Arbitrary.schema(
  Schema.Literals(ALL_KINDS as readonly [FindingKind, ...FindingKind[]])
);
const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{1,8}$/))
);
const boolArb = Arbitrary.schema(Schema.Boolean);
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
);

const rawFindingSchema = Schema.Struct({
  detail: Schema.String.check(Schema.isPattern(/^[a-z0-9 ]{1,12}$/)),
  kind: Schema.Literals(ALL_KINDS as readonly [FindingKind, ...FindingKind[]]),
  question: Schema.String.check(Schema.isPattern(/^[a-z]{2,8}$/)),
  source: Schema.String.check(Schema.isPattern(/^[a-z]{2,8}$/)),
  where: Schema.String.check(Schema.isPattern(/^[a-z0-9/]{2,10}$/)),
});

const rawFindingArb = Arbitrary.schema(rawFindingSchema);
const rawFindingsArb = Arbitrary.schema(
  Schema.Array(rawFindingSchema).check(Schema.isMaxLength(8))
);

describe("Declarative CLI ingestion completeness findings", () => {
  it.effect.prop(
    "partitions loss vs diagnostic kinds strictly and sorts canonically regardless of assertion order",
    {
      findings: rawFindingsArb,
    },
    ({ findings }) =>
      Effect.gen(function* () {
        const forward = yield* evaluateIngestionFindings({
          rawFindings: findings as readonly RawFindingInput[],
        });
        const reversed = yield* evaluateIngestionFindings({
          rawFindings: [...findings].reverse() as readonly RawFindingInput[],
        });

        expect(forward.findings).toEqual(reversed.findings);
        expect(forward.ok).toBe(forward.lossCount === 0);
        expect(forward.quiet).toBe(forward.findings.length === 0);
        expect(forward.lossCount + forward.diagnosticCount).toBe(
          forward.findings.length
        );
        for (const f of forward.findings) {
          expect(f.category).toBe(findingCategoryOf(f.kind));
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "emits an unchecked diagnostic iff a declared check sits under an absent optional ('any') landmark",
    {
      checkName: tokenArb,
      hasSite: boolArb,
      landmarkName: tokenArb,
    },
    ({ checkName, hasSite, landmarkName }) =>
      Effect.gen(function* () {
        const report = yield* evaluateIngestionFindings({
          checks: [
            {
              name: checkName,
              reason: "optional landmark had no matched site",
              underLandmark: landmarkName,
            },
          ],
          landmarks: [{ card: "any", name: landmarkName, parent: "root" }],
          landmarkSites: hasSite
            ? [{ name: landmarkName, path: `${landmarkName}/present.json` }]
            : [],
        });

        expect(report.ok).toBe(true);
        expect(report.lossCount).toBe(0);
        const unchecked = report.findings.filter((f) => f.kind === "unchecked");
        if (hasSite) {
          expect(unchecked).toHaveLength(0);
          expect(report.quiet).toBe(true);
        } else {
          expect(unchecked).toHaveLength(1);
          expect(unchecked[0]?.category).toBe("diagnostic");
          expect(unchecked[0]?.where).toBe(checkName);
          expect(unchecked[0]?.source).toBe(landmarkName);
          expect(report.quiet).toBe(false);
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "retains all valid rows non-abortingly alongside unreadable, missing, unread, unbacked, and contested findings",
    {
      badLines: smallIntArb,
      goodRows: smallIntArb,
      includeUnreadFile: boolArb,
      kindSample: kindArb,
    },
    ({ badLines, goodRows, includeUnreadFile, kindSample: _kindSample }) =>
      Effect.gen(function* () {
        const lines: string[] = [];
        for (let i = 0; i < goodRows; i += 1) {
          lines.push(JSON.stringify({ id: `row_${String(i)}`, score: i + 1 }));
        }
        // Contested duplicate key with conflicting score
        lines.push(JSON.stringify({ id: "row_0", score: 9999 }));
        // Unbacked row missing required column `score`
        lines.push(JSON.stringify({ id: "missing_score" }));
        // Unreadable malformed JSON lines
        for (let i = 0; i < badLines; i += 1) {
          lines.push(`{broken json line ${String(i)}`);
        }

        const files: Record<string, string> = {
          "attempts.jsonl": lines.join("\n"),
        };
        if (includeUnreadFile) {
          files["stray-extra.log"] = "unexpected stray artifact";
        }

        const report = yield* ingestInMemory(
          {
            columns: ["id", "score"],
            key: ["id"],
            relation: "attempt_row",
            requiredColumns: ["id", "score"],
            sources: [
              { format: "jsonl", path: "attempts.jsonl" },
              { format: "json", path: "absent.json" },
            ],
          },
          files
        );

        // Every valid row is retained without aborting!
        expect(report.rows).toHaveLength(goodRows);
        expect(report.ok).toBe(false);
        expect(report.quiet).toBe(false);

        const byKind = (k: FindingKind) =>
          report.findings.filter((f) => f.kind === k);
        expect(byKind("missing")).toHaveLength(1);
        expect(byKind("unreadable")).toHaveLength(badLines);
        expect(byKind("unbacked")).toHaveLength(1);
        expect(byKind("contested")).toHaveLength(1);
        expect(byKind("unread")).toHaveLength(includeUnreadFile ? 1 : 0);

        // Generated Lion program evaluates cleanly and stores rows + ingest_finding facts
        const db = new LogicDatabase();
        yield* run(report.lionProgram, stdlib, { database: db });
        const storedRows = (yield* run(
          ["find", "?id", ["attempt_row", "?id", "?_"]],
          stdlib,
          { database: db }
        )) as readonly string[];
        const storedFindings = (yield* run(
          [
            "find",
            "?k",
            ["ingest_finding", "?k", "?_", "?_", "?_", "?_", "?_"],
          ],
          stdlib,
          { database: db }
        )) as readonly string[];
        expect(storedRows).toHaveLength(goodRows);
        expect(storedFindings.length).toBeGreaterThanOrEqual(4);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "flags missing required landmarks ('one' or 'at-least-one') as loss while accepting present sites",
    {
      card: Arbitrary.schema(Schema.Literals(["one", "at-least-one"])),
      hasSite: boolArb,
      landmarkName: tokenArb,
      rf: rawFindingArb,
    },
    ({ card, hasSite, landmarkName, rf: _rf }) =>
      Effect.gen(function* () {
        const report = yield* evaluateIngestionFindings({
          landmarks: [{ card, name: landmarkName, parent: "root" }],
          landmarkSites: hasSite
            ? [{ name: landmarkName, path: `${landmarkName}/index.json` }]
            : [],
        });

        expect(report.ok).toBe(hasSite);
        expect(report.quiet).toBe(hasSite);
        expect(report.lossCount).toBe(hasSite ? 0 : 1);
      }),
    { arbitrary: { runs: 20 } }
  );
});
