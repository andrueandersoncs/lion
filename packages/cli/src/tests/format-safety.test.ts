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
import { expect, it } from "@effect/vitest";
import { encodeWire, evaluate, isDataVal, type JsonExpr } from "@lionlang/core";
import { liftWireExpr, parseExactJson } from "@lionlang/server";
import { Schema } from "effect";
import { runFmtCli } from "../fmt-command.ts";
import { ingestInMemory } from "../ingest.ts";

const evalToWire = (expr: JsonExpr): unknown => {
  const out = evaluate(liftWireExpr(expr));
  if (out.tag !== "ok" || !isDataVal(out.value)) {
    throw new Error(`Evaluation failed: ${JSON.stringify(out)}`);
  }
  return encodeWire(out.value);
};

it.prop(
  "formatting preserves ordered writes, exact numbers and existing evidence",
  { n: Schema.Int },
  ({ n }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-fmt-"));
    try {
      const path = join(dir, "program.json");
      const ev = join(dir, "evidence.json");
      const fmt = (separateEvidence = false) =>
        runFmtCli({ check: false, files: [path], separateEvidence });
      const big = 9007199254740993n + 2n * BigInt(Math.abs(n));
      for (const text of [
        '["begin"]',
        '["begin",["quote","z"],["quote","a"]]',
        `["-",${big},${big - 1n}]`,
        JSON.stringify([
          "begin",
          ["rel", "r", ["quote", ["int", "str"]]],
          ["fact", "r", n, ["quote", "z"]],
          ["fact", "r", n, ["quote", "a"]],
        ]),
      ]) {
        writeFileSync(path, text);
        fmt();
        expect(parseExactJson(readFileSync(path, "utf8"))).toEqual(
          parseExactJson(text)
        );
        expect(fmt().ok).toBe(true);
      }
      fmt(true);
      expect(existsSync(ev)).toBe(false);
      const source = JSON.stringify([
        "begin",
        ["fact", "anchor", ["quote", "new"], n],
      ]);
      writeFileSync(path, source);
      const original = JSON.stringify([
        "begin",
        ["fact", "anchor", ["quote", "old"], n],
      ]);
      writeFileSync(ev, original);
      expect(() => fmt(true)).toThrow();
      expect(readFileSync(ev, "utf8")).toBe(original);
      expect(readFileSync(path, "utf8")).toBe(source);
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  },
  { arbitrary: { runs: 5 } }
);

it.prop(
  "ingestion treats strings as data and retains every integer digit",
  { n: Schema.Int },
  ({ n }) => {
    const values = [
      { value: { name: "?id", nested: ["+", n, 1] } },
      { value: ["+", n, 1] },
    ];
    const json = JSON.stringify(values);
    const rows: { value: unknown }[] = JSON.parse(json);
    const source = ingestInMemory(
      {
        columns: ["value"],
        relation: "rows",
        sources: [{ path: "nested.json" }],
      },
      { "nested.json": json }
    );
    expect(
      evalToWire([...source.lionProgram, ["query", ["rows", "?v"]]])
    ).toEqual(rows.map(({ value }) => ({ "?v": value })));

    const id = 9007199254740993n + 2n * BigInt(Math.abs(n));
    for (const path of ["values.json", "values.jsonl", "values.csv"]) {
      const text = path.endsWith(".csv")
        ? `id,s\n${id},?person`
        : `{"id":${id},"s":"?person"}`;
      const { lionProgram } = ingestInMemory(
        { columns: ["id", "s"], relation: "items", sources: [{ path }] },
        { [path]: text }
      );
      expect(
        evalToWire([...lionProgram, ["query", ["items", "?id", "?s"]]])
      ).toEqual([{ "?id": { $rat: id.toString() }, "?s": "?person" }]);
    }
  },
  { arbitrary: { runs: 4 } }
);

it.prop(
  "only a missing path at a verified Git revision is an empty base, and schema and rule changes participate in diff",
  { n: Schema.Int },
  ({ n }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-diff-"));
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))
    );
    const binary = join(import.meta.dirname, "..", "bin.ts");
    const run = (...args: string[]) =>
      spawnSync("bun", [binary, "diff", ...args], {
        cwd: dir,
        encoding: "utf8",
        env,
      });
    try {
      for (const args of [
        ["init", "-q"],
        [
          "-c",
          "user.name=Test",
          "-c",
          "user.email=test@example.invalid",
          "commit",
          "--allow-empty",
          "-qm",
          "base",
        ],
      ]) {
        expect(spawnSync("git", args, { cwd: dir, env }).status).toBe(0);
      }
      writeFileSync(
        join(dir, "before.json"),
        JSON.stringify([
          "begin",
          ["rel", "items", ["quote", ["str"]]],
          ["rel", "tagged", ["quote", ["str"]]],
          ["rule", "r_tag", ["tagged", "?x"], ["items", "?x"]],
          ["fact", "items", ["quote", `a_${n}`]],
        ])
      );
      writeFileSync(
        join(dir, "after.json"),
        JSON.stringify([
          "begin",
          ["rel", "items", ["quote", ["any"]]],
          ["rel", "tagged", ["quote", ["str"]]],
          ["rule", "r_tag_v2", ["tagged", "?x"], ["items", "?x"]],
          ["fact", "items", ["quote", `a_${n}`]],
        ])
      );
      expect(run("--git-base", `missing-${n}`, "before.json").status).not.toBe(
        0
      );
      expect(run("--git-base", "HEAD", "before.json").status).toBe(0);
      const diff = run("before.json", "after.json");
      expect(diff.status).toBe(0);
      const parsed = JSON.parse(diff.stdout) as {
        readonly counts: {
          readonly relationsChanged: number;
          readonly rulesAdded: number;
          readonly rulesRemoved: number;
        };
      };
      expect(parsed.counts).toMatchObject({
        relationsChanged: 1,
        rulesAdded: 1,
        rulesRemoved: 1,
      });
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
