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
import { evalLionSync, readJson } from "@lionlang/core";
import { Effect, Schema } from "effect";
import { runFmtCli } from "../fmt-command.ts";
import { ingestInMemory } from "../ingest.ts";

it.prop(
  "formatting preserves ordered writes, exact numbers and existing evidence",
  { n: Schema.Int },
  ({ n }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-fmt-"));
    try {
      const path = join(dir, "program.json"),
        ev = join(dir, "evidence.json");
      const fmt = (separateEvidence = false) =>
        runFmtCli({ check: false, files: [path], separateEvidence });
      const big = 9007199254740993n + 2n * BigInt(Math.abs(n));
      for (const text of [
        '["begin"]',
        '["begin","z","a"]',
        `["number/subtract",${big},${big - 1n}]`,
        JSON.stringify([
          "begin",
          ["relation", "r", ["id", "s"], { key: ["id"] }],
          ["fact", ["r", n, "z"]],
          ["fact", ["r", n, "a"]],
        ]),
      ]) {
        writeFileSync(path, text);
        fmt();
        const read = (x: string) => Effect.runSync(readJson(x));
        expect(read(readFileSync(path, "utf8"))).toEqual(read(text));
        expect(fmt().ok).toBe(true);
      }
      fmt(true);
      expect(existsSync(ev)).toBe(false);
      const source = JSON.stringify(["begin", ["fact", ["anchor", "new", n]]]);
      writeFileSync(path, source);
      const original = JSON.stringify([
        "begin",
        ["fact", ["anchor", "old", n]],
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

it.effect.prop(
  "ingestion treats strings as data and retains every integer digit",
  { n: Schema.Int },
  ({ n }) =>
    Effect.gen(function* () {
      const values = [
        { value: { nested: ["number/add", n, 1], name: "?id" } },
        { value: ["number/add", n, 1] },
      ];
      const json = JSON.stringify(values);
      // JSON.stringify serializes negative zero as 0. Compare to the actual wire input.
      const rows: { value: unknown }[] = JSON.parse(json);
      const source = yield* ingestInMemory(
        {
          relation: "rows",
          columns: ["value"],
          sources: [{ path: "nested.json" }],
        },
        { "nested.json": json }
      );
      expect(
        evalLionSync([...source.lionProgram, ["query", ["rows", "?v"]]])
      ).toEqual(rows.map(({ value }) => ({ v: value })));
      const id = 9007199254740993n + 2n * BigInt(Math.abs(n));
      for (const path of ["values.json", "values.jsonl", "values.csv"]) {
        const text = path.endsWith(".csv")
          ? `id,s\n${id},?person`
          : `{"id":${id},"s":"?person"}`;
        const { lionProgram } = yield* ingestInMemory(
          { relation: "items", columns: ["id", "s"], sources: [{ path }] },
          { [path]: text }
        );
        expect(
          JSON.stringify(
            evalLionSync([...lionProgram, ["query", ["items", "?id", "?s"]]])
          )
        ).toBe(`[{"id":${id},"s":"?person"}]`);
      }
    }),
  { arbitrary: { runs: 4 } }
);

it.prop(
  "only a missing path at a verified Git revision is an empty base, and metadata and definitions participate in diff",
  { n: Schema.Int },
  ({ n }) => {
    const dir = mkdtempSync(join(tmpdir(), "lion-diff-"));
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_"))
    );
    const binary = join(import.meta.dirname, "..", "bin.ts");
    const run = (...args: string[]) =>
      spawnSync("bun", [binary, "diff", ...args], {
        encoding: "utf8",
        cwd: dir,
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
      for (const [name, amount] of [
        ["before", 1],
        ["after", 2],
      ] as const) {
        writeFileSync(
          join(dir, `${name}.json`),
          JSON.stringify([
            "begin",
            ["define", "price", amount, { persist: true }],
            [
              "relation",
              "items",
              ["name"],
              { description: String(n) + name, certified: name === "before" },
            ],
          ])
        );
      }
      expect(run("--git-base", `missing-${n}`, "before.json").status).not.toBe(
        0
      );
      expect(run("--git-base", "HEAD", "before.json").status).toBe(0);
      const diff = run("before.json", "after.json");
      expect(JSON.parse(diff.stdout).definitions).toEqual({
        added: [["define", "price", 2, { persist: true }]],
        removed: [["define", "price", 1, { persist: true }]],
      });
      expect(JSON.parse(diff.stdout).counts).toMatchObject({
        definitionsAdded: 1,
        definitionsRemoved: 1,
        relationsChanged: 1,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  { arbitrary: { runs: 2 } }
);
