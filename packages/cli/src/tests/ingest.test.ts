import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  DatalogEngine,
  defaultEnv,
  encodeWire,
  isDataVal,
  KernelState,
  runEval,
} from "@lionlang/core";
import { liftWireExpr } from "@lionlang/server";
import { Arbitrary, Schema } from "effect";
import {
  ingestCsvText,
  ingestFromDirectory,
  ingestInMemory,
} from "../ingest.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/))
);
const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
);

describe("Lean declarative CLI ingestion", () => {
  it.prop(
    "ingests JSON, JSONL, and CSV inputs deterministically into canonical 5-in-1 Lion relations while capturing rejects",
    { id: identArb, qty: intArb },
    ({ id, qty }) => {
      const jsonReport = ingestInMemory(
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

      const db = new DatalogEngine();
      const env = defaultEnv();
      const state = new KernelState({ db });
      const loadRes = runEval(liftWireExpr(jsonReport.lionProgram), env, state);
      expect(loadRes.tag).toBe("ok");

      const queryRes = runEval(["query", ["order", "?id", "?qty"]], env, state);
      expect(queryRes.tag).toBe("ok");
      if (queryRes.tag === "ok" && isDataVal(queryRes.value)) {
        expect(encodeWire(queryRes.value)).toEqual([
          { "?id": id, "?qty": qty },
        ]);
      }

      const csvText = `id,qty\n${id},${qty}\n`;
      const csvReport = ingestCsvText(csvText, {
        key: ["id"],
        relation: "csv_order",
      });
      expect(csvReport.ok).toBe(true);
      expect(csvReport.rows).toHaveLength(1);
      expect(csvReport.lionProgram[1]).toEqual([
        "rel",
        "csv_order",
        ["quote", ["any", "any"]],
      ]);
    },
    { arbitrary: { runs: 20 } }
  );

  it("walks a directory manifest and runs `lion ingest` into a --database file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lion-ingest-"));
    try {
      await mkdir(join(dir, "sub"), { recursive: true });
      await writeFile(
        join(dir, "sub", "items.jsonl"),
        `${JSON.stringify({ id: "a", score: 10 })}\n${JSON.stringify({ id: "b", score: 20 })}\n`,
        "utf8"
      );
      const report = await ingestFromDirectory(
        {
          columns: ["id", "score"],
          key: ["id"],
          relation: "item",
          sources: [{ format: "jsonl", path: "sub/items.jsonl" }],
        },
        dir
      );
      expect(report.ok).toBe(true);
      expect(report.rows).toHaveLength(2);

      const csvPath = join(dir, "rows.csv");
      const dbPath = join(dir, "out.json");
      await writeFile(csvPath, "id,score\nalpha,42\n", "utf8");
      const cliRes = spawnSync(
        "bun",
        [BIN, "ingest", csvPath, "--relation", "scores", "--database", dbPath],
        { encoding: "utf8" }
      );
      expect(cliRes.status).toBe(0);
      expect(JSON.parse(cliRes.stdout)).toMatchObject({
        ok: true,
        rowsIngested: 1,
      });

      const qRes = spawnSync(
        "bun",
        [BIN, "--database", dbPath, "-e", '["query",["scores","?id","?s"]]'],
        { encoding: "utf8" }
      );
      expect(qRes.status).toBe(0);
      expect(JSON.parse(qRes.stdout)).toEqual([{ "?id": "alpha", "?s": 42 }]);
    } finally {
      await rm(dir, { force: true, recursive: true });
    }
  });
});
