/**
 * CLI workflows: `--eval` / `-e`, stdin `-`, `check --database`, `--bind` /
 * `--bind-file`, atomic multi-file `--database`, `--read-only`, `inspect`,
 * `diff`, `holes`, `schema`, and 5-in-1 kernel forms (`prove`, `verify`,
 * `check-system`, `disambiguate`, `why`, `query`, `assuming`).
 */

import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const between = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("lion CLI --eval, stdin, check, inspect, diff, holes, schema, and 5-in-1 forms", () => {
  it.prop(
    "--eval, -e, and stdin (-) produce the same JSON output as evaluating a file",
    { a: between(-100, 100), b: between(-100, 100) },
    ({ a, b }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-cli-eval-"));
      try {
        const program = JSON.stringify({
          joined: [
            "str/join",
            ["list", ["quote", "a"], ["quote", "b"]],
            ["quote", "-"],
          ],
          sum: ["+", a, b],
        });
        const file = join(folder, "prog.json");
        writeFileSync(file, program);

        const fromFile = spawnSync("bun", [BIN, file], { encoding: "utf8" });
        const fromEval = spawnSync("bun", [BIN, "--eval", program], {
          encoding: "utf8",
        });
        const fromShort = spawnSync("bun", [BIN, "-e", program], {
          encoding: "utf8",
        });
        const fromStdin = spawnSync("bun", [BIN, "-"], {
          encoding: "utf8",
          input: program,
        });

        expect(fromFile.status).toBe(0);
        expect(fromEval.status).toBe(0);
        expect(fromShort.status).toBe(0);
        expect(fromStdin.status).toBe(0);
        expect(fromEval.stdout).toBe(fromFile.stdout);
        expect(fromShort.stdout).toBe(fromFile.stdout);
        expect(fromStdin.stdout).toBe(fromFile.stdout);
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "lion check --database validates against the saved database's relations without altering the file",
    {
      arity: between(1, 3),
      got: between(0, 4),
    },
    ({ arity, got }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-cli-check-"));
      try {
        const dbPath = join(folder, "store.json");
        const colSchemas = Array.from({ length: arity }, () => "int");
        const dbContent = `${JSON.stringify([
          "begin",
          ["rel", "edge", ["quote", colSchemas]],
        ])}\n`;
        writeFileSync(dbPath, dbContent);

        const args = Array.from({ length: got }, (_, at) => at);
        const program = JSON.stringify(["query", ["edge", ...args]]);
        const checked = spawnSync(
          "bun",
          [BIN, "check", "--database", dbPath, "-e", program],
          { encoding: "utf8" }
        );

        expect(readFileSync(dbPath, "utf8")).toBe(dbContent);

        const parsed = JSON.parse(checked.stdout) as {
          readonly at: string;
          readonly error?: string;
        }[];
        if (got === arity) {
          expect(checked.status).toBe(0);
          expect(parsed).toEqual([]);
        } else {
          expect(checked.status).not.toBe(0);
          expect(parsed[0]?.at).toBe("/1");
          expect(parsed[0]?.error).toContain(`"edge" takes ${arity} argument`);
        }
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "--bind and --bind-file inject exact JSON data into both lion and lion check, with --bind overriding --bind-file",
    {
      cents: between(1, 99),
      extra: between(-50, 50),
      tag: Arbitrary.schema(Schema.Literals(["a=b", "ok", "x=1"])),
    },
    ({ cents, extra, tag }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-cli-bind-"));
      try {
        const dataPath = join(folder, "input.json");
        writeFileSync(
          dataPath,
          JSON.stringify({ items: [extra, 10], label: tag })
        );

        const program = JSON.stringify({
          exact: ["=", ["+", "price", 0.2], (cents + 20) / 100],
          label: ["get", "cfg", ["quote", "label"]],
          over: "override",
          total: ["+", ["nth", ["get", "cfg", ["quote", "items"]], 0], "bonus"],
        });

        const ran = spawnSync(
          "bun",
          [
            BIN,
            "--bind-file",
            `cfg=${dataPath}`,
            "--bind-file",
            `override=${dataPath}`,
            "-b",
            `price=${(cents / 100).toFixed(2)}`,
            "--bind",
            `bonus=${extra}`,
            "--bind",
            `override=${JSON.stringify(tag)}`,
            "-e",
            program,
          ],
          { encoding: "utf8" }
        );
        expect(ran.status).toBe(0);
        expect(JSON.parse(ran.stdout)).toEqual({
          exact: true,
          label: tag,
          over: tag,
          total: extra * 2,
        });

        const checked = spawnSync(
          "bun",
          [
            BIN,
            "check",
            "--bind-file",
            `cfg=${dataPath}`,
            "--bind",
            `bonus=${extra}`,
            "-e",
            JSON.stringify([
              "+",
              "bonus",
              ["len", ["get", "cfg", ["quote", "items"]]],
            ]),
          ],
          { encoding: "utf8" }
        );
        expect(checked.status).toBe(0);
        expect(JSON.parse(checked.stdout)).toEqual([]);

        const bad = spawnSync(
          "bun",
          [BIN, "--bind", "__proto__=1", "-e", "1"],
          {
            encoding: "utf8",
          }
        );
        expect(bad.status).not.toBe(0);
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 8 } }
  );

  it.prop(
    "multi-file execution matches sequential runs atomically, read-only queries skip rewriting --database, --read-only discards mutations, and lion inspect summarizes metadata",
    {
      count: between(1, 4),
      offset: between(1, 20),
    },
    ({ count, offset }) => {
      const folder = mkdtempSync(join(tmpdir(), "lion-cli-kb-"));
      try {
        const step1 = join(folder, "01-schema.json");
        const step2 = join(folder, "02-facts.json");
        const step3 = join(folder, "03-query.json");
        const badStep = join(folder, "04-bad.json");
        const multiDb = join(folder, "multi.json");
        const seqDb = join(folder, "seq.json");

        writeFileSync(
          step1,
          JSON.stringify([
            "begin",
            ["rel", "node", ["quote", ["str", "int"]]],
            ["rel", "high", ["quote", ["str"]]],
            [
              "rule",
              "r_high",
              ["high", "?id"],
              ["node", "?id", "?s"],
              ["when", [">", "?s", offset]],
            ],
            ["quote", "framed"],
          ])
        );
        const facts = Array.from({ length: count }, (_, i) => [
          "fact",
          "node",
          ["quote", `n${i}`],
          offset + i,
        ]);
        writeFileSync(step2, JSON.stringify(["begin", ...facts]));
        writeFileSync(step3, JSON.stringify(["query", ["high", "?id"]]));
        writeFileSync(
          badStep,
          JSON.stringify([
            "fact",
            "node",
            ["quote", "bad"],
            ["quote", "not-int"],
          ])
        );

        const multi = spawnSync(
          "bun",
          [BIN, step1, step2, step3, "--database", multiDb],
          { encoding: "utf8" }
        );
        expect(multi.status).toBe(0);

        for (const s of [step1, step2]) {
          const r = spawnSync("bun", [BIN, s, "--database", seqDb], {
            encoding: "utf8",
          });
          expect(r.status).toBe(0);
        }
        const seqLast = spawnSync("bun", [BIN, step3, "--database", seqDb], {
          encoding: "utf8",
        });
        expect(seqLast.status).toBe(0);
        expect(multi.stdout).toBe(seqLast.stdout);
        expect(readFileSync(multiDb, "utf8")).toBe(readFileSync(seqDb, "utf8"));

        // Read-only query does not rewrite the database file.
        const beforeStat = statSync(multiDb);
        const beforeBytes = readFileSync(multiDb, "utf8");
        const roQuery = spawnSync("bun", [BIN, step3, "--database", multiDb], {
          encoding: "utf8",
        });
        expect(roQuery.status).toBe(0);
        expect(statSync(multiDb).mtimeMs).toBe(beforeStat.mtimeMs);
        expect(readFileSync(multiDb, "utf8")).toBe(beforeBytes);

        // --read-only executes mutations in memory without touching disk.
        const whatIf = spawnSync(
          "bun",
          [
            BIN,
            "--read-only",
            "--database",
            multiDb,
            "-e",
            JSON.stringify([
              "begin",
              ["fact", "node", ["quote", "temp"], offset + 100],
              ["query", ["high", "?id"]],
            ]),
          ],
          { encoding: "utf8" }
        );
        expect(whatIf.status).toBe(0);
        const whatIfRows = JSON.parse(whatIf.stdout) as readonly {
          readonly "?id": string;
        }[];
        expect(whatIfRows.map((r) => r["?id"])).toContain("temp");
        expect(readFileSync(multiDb, "utf8")).toBe(beforeBytes);

        // Atomic failure: if a later step fails schema validation, database stays unchanged.
        const failed = spawnSync(
          "bun",
          [BIN, step2, badStep, "--database", multiDb],
          { encoding: "utf8" }
        );
        expect(failed.status).not.toBe(0);
        expect(readFileSync(multiDb, "utf8")).toBe(beforeBytes);

        // lion inspect reports relations, rules, Merkle root, and --derived row counts.
        const inspected = spawnSync(
          "bun",
          [BIN, "inspect", multiDb, "--derived"],
          { encoding: "utf8" }
        );
        expect(inspected.status).toBe(0);
        const summary = JSON.parse(inspected.stdout) as {
          readonly calmMonotone: boolean;
          readonly counts: {
            readonly derivedFacts: number;
            readonly facts: number;
            readonly relations: number;
            readonly rules: number;
          };
          readonly merkleRoot: string;
          readonly relations: readonly {
            readonly arity: number;
            readonly facts: number;
            readonly name: string;
            readonly rows?: number;
            readonly rules: number;
          }[];
        };
        expect(summary.calmMonotone).toBe(true);
        expect(summary.merkleRoot.length).toBe(64);
        expect(summary.counts).toMatchObject({
          facts: count,
          relations: 2,
          rules: 1,
        });
        expect(summary.relations).toEqual([
          {
            arity: 1,
            facts: 0,
            name: "high",
            rows: count - 1,
            rules: 1,
            schemas: ["str"],
          },
          {
            arity: 2,
            facts: count,
            name: "node",
            rows: count,
            rules: 0,
            schemas: ["str", "int"],
          },
        ]);
        expect(readFileSync(multiDb, "utf8")).toBe(beforeBytes);
      } finally {
        rmSync(folder, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "lion diff reports exact base and --derived deltas across two files or --apply/--eval and formats markdown",
    {
      addedValue: between(10, 50),
      baseCount: between(2, 5),
    },
    ({ addedValue, baseCount }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-cli-diff-"));
      try {
        const dbBefore = join(dir, "before.json");
        const dbAfter = join(dir, "after.json");
        const setup = join(dir, "setup.json");
        const update = join(dir, "update.json");

        const initialFacts = Array.from({ length: baseCount }, (_, i) => [
          "fact",
          "item",
          ["quote", `k${i}`],
          i + 1,
        ]);
        writeFileSync(
          setup,
          JSON.stringify([
            "begin",
            ["rel", "item", ["quote", ["str", "int"]]],
            ["rel", "big", ["quote", ["str"]]],
            ...initialFacts,
            [
              "rule",
              "r_big",
              ["big", "?id"],
              ["item", "?id", "?v"],
              ["when", [">", "?v", 2]],
            ],
          ])
        );
        writeFileSync(
          update,
          JSON.stringify([
            "begin",
            ["fact", "item", ["quote", "k_new"], addedValue],
            ["retract", "item", ["quote", "k0"], 1],
          ])
        );

        expect(
          spawnSync("bun", [BIN, setup, "--database", dbBefore], {
            encoding: "utf8",
          }).status
        ).toBe(0);
        expect(
          spawnSync("bun", [BIN, setup, update, "--database", dbAfter], {
            encoding: "utf8",
          }).status
        ).toBe(0);

        const beforeDisk = readFileSync(dbBefore, "utf8");

        const selfDiff = spawnSync(
          "bun",
          [BIN, "diff", dbBefore, dbBefore, "--derived"],
          { encoding: "utf8" }
        );
        expect(selfDiff.status).toBe(0);
        const selfJson = JSON.parse(selfDiff.stdout) as {
          counts: Record<string, number>;
        };
        expect(selfJson.counts.factsAdded).toBe(0);
        expect(selfJson.counts.factsRemoved).toBe(0);
        expect(selfJson.counts.derivedAdded).toBe(0);
        expect(selfJson.counts.derivedRemoved).toBe(0);

        const fileDiff = spawnSync(
          "bun",
          [BIN, "diff", dbBefore, dbAfter, "--derived"],
          { encoding: "utf8" }
        );
        const previewDiff = spawnSync(
          "bun",
          [BIN, "diff", dbBefore, "--apply", update, "--derived"],
          { encoding: "utf8" }
        );
        expect(fileDiff.status).toBe(0);
        expect(previewDiff.status).toBe(0);
        expect(previewDiff.stdout).toBe(fileDiff.stdout);
        expect(readFileSync(dbBefore, "utf8")).toBe(beforeDisk);

        const parsed = JSON.parse(fileDiff.stdout) as {
          counts: Record<string, number>;
          derived: Record<string, { added: unknown[][]; removed: unknown[][] }>;
          facts: Record<string, { added: unknown[][]; removed: unknown[][] }>;
        };
        expect(parsed.facts.item).toEqual({
          added: [["k_new", addedValue]],
          removed: [["k0", 1]],
        });
        expect(parsed.derived.big).toEqual({
          added: [["k_new"]],
          removed: [],
        });
        expect(parsed.counts.factsAdded).toBe(1);
        expect(parsed.counts.factsRemoved).toBe(1);
        expect(parsed.counts.derivedAdded).toBe(2);
        expect(parsed.counts.derivedRemoved).toBe(1);

        const revDiff = spawnSync(
          "bun",
          [BIN, "diff", dbAfter, dbBefore, "--derived"],
          { encoding: "utf8" }
        );
        expect(revDiff.status).toBe(0);
        const rev = JSON.parse(revDiff.stdout) as typeof parsed;
        expect(rev.facts.item).toEqual({
          added: parsed.facts.item?.removed,
          removed: parsed.facts.item?.added,
        });
        expect(rev.derived.big).toEqual({
          added: parsed.derived.big?.removed,
          removed: parsed.derived.big?.added,
        });

        const mdDiff = spawnSync(
          "bun",
          [BIN, "diff", dbBefore, dbAfter, "--derived", "--format", "markdown"],
          { encoding: "utf8" }
        );
        expect(mdDiff.status).toBe(0);
        expect(mdDiff.stdout).toContain("## Lion Database Diff");
        expect(mdDiff.stdout).toContain("| Facts | 1 | 1 | 0 |");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );

  it("executes 5-in-1 kernel forms (prove, verify, check-system, disambiguate, assuming, why) plus holes and schema commands", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-cli-5in1-"));
    try {
      // 1. prove + verify (SAT UNSAT)
      const satProg = JSON.stringify([
        "let",
        [
          [
            "p",
            [
              "prove",
              [
                "quote",
                {
                  cnf: [[1], [-1]],
                  kind: "sat",
                },
              ],
            ],
          ],
        ],
        {
          proof: "p",
          verified: ["verify", ["get", "p", ["quote", "certId"]]],
        },
      ]);
      const satRes = spawnSync("bun", [BIN, "-e", satProg], {
        encoding: "utf8",
      });
      expect(satRes.status).toBe(0);
      const satJson = JSON.parse(satRes.stdout) as {
        readonly proof: { readonly status: string };
        readonly verified: { readonly ok: boolean };
      };
      expect(satJson.proof.status).toBe("unsat");
      expect(satJson.verified.ok).toBe(true);

      // 2. check-system (safety)
      const sysProg = JSON.stringify([
        "check-system",
        [
          "quote",
          {
            kind: "safety",
            prop: ["s0", "s1"],
            sys: {
              init: ["s0"],
              states: ["s0", "s1"],
              step: { s0: ["s1"], s1: ["s0"] },
            },
          },
        ],
      ]);
      const sysRes = spawnSync("bun", [BIN, "-e", sysProg], {
        encoding: "utf8",
      });
      expect(sysRes.status).toBe(0);
      expect(
        (JSON.parse(sysRes.stdout) as { readonly status: string }).status
      ).toBe("safe");

      // 3. disambiguate
      const disambigProg = JSON.stringify([
        "disambiguate",
        [
          "quote",
          {
            hypotheses: {
              h1: { p1: "a", p2: "x" },
              h2: { p1: "b", p2: "x" },
            },
            observations: [],
            probes: ["p1", "p2"],
          },
        ],
      ]);
      const disambigRes = spawnSync("bun", [BIN, "-e", disambigProg], {
        encoding: "utf8",
      });
      expect(disambigRes.status).toBe(0);
      expect(JSON.parse(disambigRes.stdout)).toMatchObject({
        probe: "p1",
        status: "probe",
      });

      // 4. assuming + why
      const assumingProg = JSON.stringify([
        "begin",
        ["rel", "edge", ["quote", ["str", "str"]]],
        ["rel", "reach", ["quote", ["str", "str"]]],
        ["rule", "r1", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
        [
          "assuming",
          [["edge", ["quote", "a"], ["quote", "b"]]],
          ["why", ["reach", ["quote", "a"], ["quote", "b"]]],
        ],
      ]);
      const assumingRes = spawnSync("bun", [BIN, "-e", assumingProg], {
        encoding: "utf8",
      });
      expect(assumingRes.status).toBe(0);
      expect(JSON.parse(assumingRes.stdout)).toMatchObject({
        kind: "derived",
        ruleId: "r1",
      });

      // 5. holes + --incomplete
      const holeFile = join(dir, "with-hole.json");
      writeFileSync(
        holeFile,
        JSON.stringify(["let", [["x", 10]], ["if", true, "x", ["hole", "rhs"]]])
      );
      const holesRes = spawnSync("bun", [BIN, "holes", holeFile, "--live"], {
        encoding: "utf8",
      });
      expect(holesRes.status).toBe(0);
      const holesJson = JSON.parse(holesRes.stdout) as {
        readonly holes: readonly { readonly label: string }[];
        readonly live: {
          readonly complete: boolean;
          readonly outcome: { readonly tag: string; readonly value: number };
        };
      };
      expect(holesJson.holes.map((h) => h.label)).toEqual(["rhs"]);
      expect(holesJson.live.complete).toBe(false);
      expect(holesJson.live.outcome).toEqual({ tag: "ok", value: 10 });

      const incRes = spawnSync("bun", [BIN, "--incomplete", holeFile], {
        encoding: "utf8",
      });
      expect(incRes.status).toBe(0);
      expect(
        (JSON.parse(incRes.stdout) as { readonly complete: boolean }).complete
      ).toBe(false);

      // 6. schema command
      const schemaRes = spawnSync(
        "bun",
        [BIN, "schema", "--mode", "query", "--strict"],
        { encoding: "utf8" }
      );
      expect(schemaRes.status).toBe(0);
      const schemaJson = JSON.parse(schemaRes.stdout) as {
        readonly $schema: string;
        readonly title: string;
      };
      expect(schemaJson.$schema).toBe(
        "https://json-schema.org/draft/2020-12/schema"
      );
      expect(schemaJson.title).toContain("query");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
