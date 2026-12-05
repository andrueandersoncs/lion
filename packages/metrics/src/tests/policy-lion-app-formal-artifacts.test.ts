import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditLionAppDirectory,
  collectLionAppFormalArtifactAtoms,
} from "../policy/lion-app-formal-artifacts.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, policyProgram } from "./policy-test-helpers.ts";

const appSlugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

describe("Goal #11 policy invariant: every Lion app ships formal specs and TLA+ models", () => {
  it.effect.prop(
    "flags missing or incomplete formal-spec.lion.json and tla-model.lion.json via Lion Datalog policy with kernel-verified proofs",
    {
      formalState: Arbitrary.schema(
        Schema.Literals(["missing", "incomplete", "valid"])
      ),
      slug: appSlugArb,
      tlaState: Arbitrary.schema(
        Schema.Literals(["missing", "incomplete", "valid"])
      ),
    },
    ({ formalState, slug, tlaState }) =>
      Effect.gen(function* () {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-app-policy-"));
        try {
          const appDir = join(tmpRoot, "packages", "demo", slug);
          mkdirSync(appDir, { recursive: true });
          writeFileSync(
            join(appDir, "app.lion.json"),
            JSON.stringify(["begin", ["quote", "ok"]])
          );

          if (formalState === "incomplete") {
            writeFileSync(
              join(appDir, "formal-spec.lion.json"),
              JSON.stringify(["begin", ["define", "x", 1]])
            );
          } else if (formalState === "valid") {
            writeFileSync(
              join(appDir, "formal-spec.lion.json"),
              JSON.stringify([
                "begin",
                ["define", "p", ["proof/prove", ["=", 1, 1]]],
                ["proof/valid?", "p"],
              ])
            );
          }

          if (tlaState === "incomplete") {
            writeFileSync(
              join(appDir, "tla-model.lion.json"),
              JSON.stringify(["begin", ["define", "y", 2]])
            );
          } else if (tlaState === "valid") {
            writeFileSync(
              join(appDir, "tla-model.lion.json"),
              JSON.stringify(["begin", ["proof/invariant", {}]])
            );
          }

          const atoms = collectLionAppFormalArtifactAtoms(tmpRoot);
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: [...atoms],
              workspacePkgs: [],
            })
          );

          const expectedApp = `packages/demo/${slug}/app.lion.json`;
          const formalHit = report.violations.find(
            (v) =>
              v.kind === "lion-app-missing-formal-spec" &&
              v.subject === expectedApp
          );
          const tlaHit = report.violations.find(
            (v) =>
              v.kind === "lion-app-missing-tla-model" &&
              v.subject === expectedApp
          );

          if (formalState === "valid") {
            expect(formalHit).toBeUndefined();
          } else {
            expect(formalHit).toBeDefined();
            expect(formalHit?.proofValid).toBe(true);
          }

          if (tlaState === "valid") {
            expect(tlaHit).toBeUndefined();
          } else {
            expect(tlaHit).toBeDefined();
            expect(tlaHit?.proofValid).toBe(true);
          }
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it("live repository passes collectLionAppFormalArtifactAtoms with zero gaps", () => {
    expect(collectLionAppFormalArtifactAtoms(REPOSITORY)).toEqual([]);
    expect(
      auditLionAppDirectory(
        "packages/metrics/ops/app.lion.json",
        join(REPOSITORY, "packages/metrics/ops")
      )
    ).toEqual([]);
  });
});
