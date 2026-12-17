/**
 * CLI tests for `lion bundle` and automatic multi-file import resolution in
 * `lion` and `lion check`.
 */

import { spawnSync } from "node:child_process";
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
import { Arbitrary, Schema } from "effect";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/))
);
const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 1 }))
);

describe("lion bundle and multi-file import linking", () => {
  it.prop(
    "bundles diamond imports, preserves exact large integers, and auto-links in lion and lion check",
    { n: intArb, rel: slugArb },
    ({ n, rel }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-cli-bundle-"));
      try {
        mkdirSync(join(dir, "rules"), { recursive: true });
        writeFileSync(
          join(dir, "rules", "schema.json"),
          JSON.stringify(["rel", rel, ["quote", ["str", "int"]]]),
          "utf8"
        );
        writeFileSync(
          join(dir, "rules", "a.json"),
          `["begin",["import","./schema.json"],["fact","${rel}",["quote","exact"],9007199254740993]]`,
          "utf8"
        );
        writeFileSync(
          join(dir, "rules", "b.json"),
          JSON.stringify([
            "begin",
            ["import", "./schema.json"],
            ["fact", rel, ["quote", "n"], n],
          ]),
          "utf8"
        );
        const entry = join(dir, "main.json");
        writeFileSync(
          entry,
          JSON.stringify([
            "begin",
            ["import", "./rules/a.json"],
            ["import", "./rules/b.json"],
            ["query", [rel, "?id", "?val"]],
          ]),
          "utf8"
        );

        const outFile = join(dir, "dist.json");
        const bundled = spawnSync(
          "bun",
          [BIN, "bundle", entry, "--out", outFile, "--pretty"],
          { encoding: "utf8" }
        );
        expect(bundled.status).toBe(0);
        const rawBundled = readFileSync(outFile, "utf8");
        expect(rawBundled).toContain("9007199254740993");

        const checked = spawnSync("bun", [BIN, "check", entry], {
          encoding: "utf8",
        });
        expect(checked.status).toBe(0);

        const evaluated = spawnSync("bun", [BIN, entry], { encoding: "utf8" });
        expect(evaluated.status).toBe(0);
        expect(evaluated.stdout).toContain("9007199254740993");
        expect(evaluated.stdout).toContain(String(n));
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 4 } }
  );

  it("fails cleanly on circular and missing imports", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-cli-bundle-err-"));
    try {
      const aPath = join(dir, "a.json");
      const bPath = join(dir, "b.json");
      writeFileSync(aPath, JSON.stringify(["begin", ["import", "./b.json"]]));
      writeFileSync(bPath, JSON.stringify(["begin", ["import", "./a.json"]]));

      const cyc = spawnSync("bun", [BIN, "bundle", aPath], {
        encoding: "utf8",
      });
      expect(cyc.status).not.toBe(0);
      expect(cyc.stderr + cyc.stdout).toContain("Circular import");

      const checkCyc = spawnSync("bun", [BIN, "check", aPath], {
        encoding: "utf8",
      });
      expect(checkCyc.status).not.toBe(0);
      expect(checkCyc.stdout).toContain("Circular import");

      const missingPath = join(dir, "missing.json");
      writeFileSync(
        missingPath,
        JSON.stringify(["begin", ["import", "./nope.json"]])
      );
      const miss = spawnSync("bun", [BIN, "bundle", missingPath], {
        encoding: "utf8",
      });
      expect(miss.status).not.toBe(0);
      expect(miss.stderr + miss.stdout).toContain("Failed to load module");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
