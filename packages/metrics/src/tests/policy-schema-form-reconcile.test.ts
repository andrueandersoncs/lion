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
import { Schema } from "effect";
import { collectSchemaFormReconcileAtoms } from "../policy/schema-form-reconcile.ts";
import { REPOSITORY } from "../sources.ts";

const WIRED =
  "yield* reconcileSchemaRuleForms(session, buildSchemaForms(repoRoot, options))";

describe("policy/schema-form-reconcile modular invariant", () => {
  it("reports zero violations on the live repository", () => {
    expect(collectSchemaFormReconcileAtoms(REPOSITORY)).toEqual([]);
  });

  it.prop(
    "flags the writer-open wiring as missing whenever mcp-repo.ts loses the reconcile call, whatever else the file holds",
    {
      filler: Schema.String.check(
        Schema.isMinLength(0),
        Schema.isMaxLength(60)
      ),
    },
    ({ filler }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-pol-sfr-"));
      try {
        mkdirSync(join(dir, "packages/metrics/src/tests"), { recursive: true });
        mkdirSync(join(dir, "specs/metrics"), { recursive: true });
        const live = readFileSync(
          join(REPOSITORY, "packages/metrics/src/mcp-repo.ts"),
          "utf8"
        );
        writeFileSync(
          join(dir, "packages/metrics/src/mcp-repo.ts"),
          `${live.replaceAll(WIRED, "")}\n// ${filler.replaceAll("yield*", "")}\n`,
          "utf8"
        );
        writeFileSync(
          join(dir, "specs/metrics/mcp-repo.lion.json"),
          readFileSync(
            join(REPOSITORY, "specs/metrics/mcp-repo.lion.json"),
            "utf8"
          ),
          "utf8"
        );
        const raw = JSON.stringify(collectSchemaFormReconcileAtoms(dir));
        expect(raw).toContain("writer-open-wired");
        expect(raw).toContain("e2e-regression-test");
        expect(raw).not.toContain("reconcile-kernel");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
