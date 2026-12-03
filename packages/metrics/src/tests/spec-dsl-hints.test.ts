import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { scaffoldVerifiedKernel } from "../../extract.ts";
import { verifyAndExtractSpec } from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  isValidKernelSpecSlug,
  SPEC_DSL_CHEATSHEET,
  specTheoremFailureHint,
} from "../spec-dsl-hints.ts";

const NAME_RE = /^[a-z][a-z0-9-]{1,10}$/;
const pkgArb = Arbitrary.schema(
  Schema.Literals(["agent", "cli", "history", "metrics", "repl", "ui"])
);
const nameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(NAME_RE))
);

describe("extract --scaffold-kernel and verified Spec DSL hints", () => {
  it.prop(
    "specTheoremFailureHint returns targeted hints for all common Lion Spec DSL mistakes",
    {
      noise: nameArb,
    },
    ({ noise }) => {
      expect(SPEC_DSL_CHEATSHEET).toContain("cond");
      expect(SPEC_DSL_CHEATSHEET).toContain("number/greaterThanOrEqualTo");
      expect(
        specTheoremFailureHint(`["if","${noise}",1,2] is not a call`)
      ).toContain("cond");
      expect(
        specTheoremFailureHint(
          'Nothing is bound to "number/greaterThanOrEqual".'
        )
      ).toContain("number/greaterThanOrEqualTo");
      expect(
        specTheoremFailureHint('Nothing is bound to "number/lessThanOrEqual".')
      ).toContain("number/lessThanOrEqualTo");
      expect(specTheoremFailureHint("Expected number")).toContain("goal");
      expect(
        specTheoremFailureHint('"string/includes" takes a string as argument 2')
      ).toContain("quote");
      expect(specTheoremFailureHint(`unrelated-${noise}`)).toBe("");
      expect(isValidKernelSpecSlug("ui", `${noise}-kernel`)).toBe(true);
      expect(isValidKernelSpecSlug("../ui", `${noise}-kernel`)).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "scaffoldVerifiedKernel creates a starter verified-kernel spec that verifies with proof/valid?=true and refuses to overwrite",
    {
      name: nameArb,
      pkg: pkgArb,
    },
    ({ name, pkg }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-scaffold-kernel-"));
        try {
          const slug = `${pkg}/${name}-kernel`;
          const created = scaffoldVerifiedKernel(root, slug);
          expect(created.ok).toBe(true);
          expect(created.specPath).toBe(
            `specs/${pkg}/${name}-kernel.lion.json`
          );

          const second = scaffoldVerifiedKernel(root, slug);
          expect(second.ok).toBe(false);
          expect(second.message).toContain("refusing to overwrite");

          const specPath = created.specPath ?? "";
          const spec = JSON.parse(
            readFileSync(join(root, specPath), "utf8")
          ) as LionModuleSpec;
          const lion = yield* load(join(REPOSITORY, CORE));
          const res = yield* verifyAndExtractSpec(lion, spec, specPath, root);
          expect(res.ok).toBe(true);
          expect(res.theorems.length).toBeGreaterThanOrEqual(1);
          expect(res.theorems.every((t) => t.proved && t.proofValid)).toBe(
            true
          );
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
