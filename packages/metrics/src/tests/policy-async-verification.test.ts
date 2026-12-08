import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { collectAsyncVerificationAtoms } from "../policy/async-verification.ts";
import { REPOSITORY } from "../sources.ts";

describe("policy/async-verification modular invariant", () => {
  it("reports zero violations on the live repository (zero git hooks + full Mission Control async verification wiring)", () => {
    expect(existsSync(join(REPOSITORY, ".husky"))).toBe(false);
    expect(collectAsyncVerificationAtoms(REPOSITORY)).toEqual([]);
  });

  it.prop(
    "detects reintroduced forbidden git hook paths across arbitrary hook file payloads",
    {
      payload: Schema.String.check(
        Schema.isMinLength(1),
        Schema.isMaxLength(40)
      ),
    },
    ({ payload }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-pol-av-"));
      try {
        mkdirSync(join(dir, ".husky"), { recursive: true });
        writeFileSync(join(dir, ".husky/pre-commit"), payload, "utf8");
        writeFileSync(
          join(dir, "package.json"),
          JSON.stringify({ devDependencies: { husky: "^9.1.7" } }),
          "utf8"
        );
        const atoms = collectAsyncVerificationAtoms(dir);
        const raw = JSON.stringify(atoms);
        expect(raw).toContain("forbidden-git-hook");
        expect(raw).toContain("forbidden-husky-dep");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it("detects missing required wiring markers in a minimal copy", () => {
    const dir = mkdtempSync(join(tmpdir(), "lion-pol-av-miss-"));
    try {
      cpSync(join(REPOSITORY, "package.json"), join(dir, "package.json"));
      const atoms = collectAsyncVerificationAtoms(dir);
      expect(atoms.length).toBeGreaterThan(0);
      expect(JSON.stringify(atoms)).toContain("ops-ui-overview-card");
      mkdirSync(join(dir, "packages/metrics/ops/tabs"), { recursive: true });
      writeFileSync(
        join(dir, "packages/metrics/ops/tabs/overview.lion.json"),
        '["begin"]\n',
        "utf8"
      );
      const atomsMissingMarker = collectAsyncVerificationAtoms(dir);
      expect(JSON.stringify(atomsMissingMarker)).toContain(
        "ops-async-verify-card"
      );
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });
});
