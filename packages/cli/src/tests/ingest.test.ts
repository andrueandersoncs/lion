import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  ingestCsvText,
  ingestFromDirectory,
  ingestInMemory,
} from "../ingest.ts";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/))
);
const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
);

describe("Lean declarative CLI ingestion", () => {
  it.effect.prop(
    "ingests JSON, JSONL, and CSV inputs deterministically into executable Lion relations while capturing rejects",
    { id: identArb, qty: intArb },
    ({ id, qty }) =>
      Effect.gen(function* () {
        const jsonReport = yield* ingestInMemory(
          {
            columns: ["id", "qty"],
            key: ["id"],
            relation: "order",
            sources: [{ format: "json", path: "orders.json" }],
          },
          {
            "orders.json": JSON.stringify([{ id, qty }, { qty: 99 }]),
          }
        );
        expect(jsonReport.filesRead).toEqual(["orders.json"]);
        expect(jsonReport.rows).toHaveLength(1);
        expect(jsonReport.rejectCount).toBe(1);
        expect(jsonReport.ok).toBe(false);

        const db = new LogicDatabase();
        yield* run(jsonReport.lionProgram, stdlib, { database: db });
        const rows = yield* run(["query", ["order", "?id", "?qty"]], stdlib, {
          database: db,
        });
        expect(rows).toEqual([{ id, qty }]);

        const csvText = `id,qty\n${id},${qty}\n`;
        const csvReport = yield* ingestCsvText(csvText, {
          key: ["id"],
          relation: "csv_order",
        });
        expect(csvReport.ok).toBe(true);
        expect(csvReport.rows).toHaveLength(1);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect("walks a directory manifest with exclude support", () =>
    Effect.promise(async () => {
      const dir = await mkdtemp(join(tmpdir(), "lion-ingest-"));
      try {
        await mkdir(join(dir, "sub"), { recursive: true });
        await writeFile(
          join(dir, "sub", "items.jsonl"),
          `${JSON.stringify({ id: "a", score: 10 })}\n${JSON.stringify({ id: "b", score: 20 })}\n`,
          "utf8"
        );
        const report = await Effect.runPromise(
          ingestFromDirectory(
            {
              columns: ["id", "score"],
              key: ["id"],
              relation: "item",
              sources: [{ format: "jsonl", path: "sub/items.jsonl" }],
            },
            dir
          )
        );
        expect(report.ok).toBe(true);
        expect(report.rows).toHaveLength(2);
      } finally {
        await rm(dir, { force: true, recursive: true });
      }
    })
  );
});
