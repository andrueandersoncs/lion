import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { UNIFIED_SMT_PROOF_SPINE_EXTENSION } from "../policy/unified-smt-proof-spine.ts";
import { formatPolicyHint } from "../policy.ts";
import { REPOSITORY } from "../sources.ts";

const fileSubjectArb = Arbitrary.schema(
  Schema.Literals([
    "packages/core/src/logic/smt.ts",
    "packages/core/src/logic/solver.ts",
    "packages/core/src/logic/bmc.ts",
    "packages/core/src/logic/symbolic-obligations.ts",
    "packages/core/src/logic/proof.ts",
  ])
);

describe("policy/invariants/unified-smt-proof-spine", () => {
  it.prop(
    "passes with zero violations on the live repository and formats actionable hints",
    { subject: fileSubjectArb },
    ({ subject }) => {
      expect(UNIFIED_SMT_PROOF_SPINE_EXTENSION.name).toBe(
        "unified-smt-proof-spine"
      );
      expect(
        UNIFIED_SMT_PROOF_SPINE_EXTENSION.collectAtoms(REPOSITORY, [])
      ).toEqual([]);
      const hint = formatPolicyHint({
        detail: "missing marker smt-lazy-trichotomy",
        kind: "unified-smt-proof-spine",
        subject,
      });
      expect(hint).toContain(subject);
      expect(
        formatPolicyHint({
          detail: "other",
          kind: "unrelated-policy",
          subject,
        })
      ).toBeUndefined();
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "flags missing lazy DPLL(T) disequality markers or proof shards in synthetic repos",
    {
      dropIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
      ),
    },
    ({ dropIdx }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-pol-smt-spine-"));
      try {
        mkdirSync(join(dir, "packages/core/src/logic"), { recursive: true });
        if (dropIdx !== 0) {
          writeFileSync(
            join(dir, "packages/core/src/logic/smt.ts"),
            "export const stub = true;\n",
            "utf8"
          );
        }
        const atoms = UNIFIED_SMT_PROOF_SPINE_EXTENSION.collectAtoms(dir, []);
        expect(atoms.length).toBeGreaterThanOrEqual(8);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 6 } }
  );
});
