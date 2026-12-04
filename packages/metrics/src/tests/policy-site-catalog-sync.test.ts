/**
 * Property-based tests for modular `site-catalog-sync` policy invariant
 * (`packages/metrics/src/policy/site-catalog-sync.ts` +
 * `policy/invariants/site-catalog-sync.json`).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectSiteCatalogSyncAtoms,
  readSiteCatalogEntries,
  siteCatalogSyncExtension,
} from "../policy/site-catalog-sync.ts";
import { evaluateRepoPolicy, formatPolicyHint } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

describe("modular policy extension: site-catalog-sync", () => {
  it.effect.prop(
    "flags missing example, missing/orphan artifacts, and missing playground/index/docs links with valid why proofs while passing when synchronized",
    {
      hasArtifact: Schema.Boolean,
      hasDocsLink: Schema.Boolean,
      hasExample: Schema.Boolean,
      hasIndexLinks: Schema.Boolean,
      hasOrphan: Schema.Boolean,
      hasPlayground: Schema.Boolean,
      slug: identArb,
    },
    ({
      hasArtifact,
      hasDocsLink,
      hasExample,
      hasIndexLinks,
      hasOrphan,
      hasPlayground,
      slug,
    }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-site-sync-"));
        try {
          mkdirSync(join(root, "specs/site-runtime"), { recursive: true });
          mkdirSync(join(root, "packages/examples"), { recursive: true });
          mkdirSync(join(root, "docs/artifacts"), { recursive: true });

          const id = `${slug}-app`;
          const htmlSlug = `${id}.html`;
          const exampleFile = `${id}.json`;
          writeFileSync(
            join(root, "specs/site-runtime/site-catalog.lion.json"),
            JSON.stringify({
              constants: [
                {
                  name: "ARTIFACT_SPECS",
                  value: [
                    "array/make",
                    {
                      exampleFile: ["quote", exampleFile],
                      group: ["quote", "flagship"],
                      id: ["quote", id],
                      slug: ["quote", htmlSlug],
                    },
                  ],
                },
              ],
            })
          );

          if (hasExample) {
            writeFileSync(join(root, "packages/examples", exampleFile), "[]");
          }
          if (hasArtifact) {
            writeFileSync(join(root, "docs/artifacts", htmlSlug), "<html/>");
          }
          if (hasOrphan) {
            writeFileSync(
              join(root, "docs/artifacts", `orphan-${slug}.html`),
              "<html/>"
            );
          }
          writeFileSync(
            join(root, "docs/playground.html"),
            hasPlayground ? `{"id":"${id}"}` : "{}"
          );
          writeFileSync(
            join(root, "docs/index.html"),
            hasIndexLinks
              ? `<a href="playground.html#preset=${id}"></a><a href="artifacts/${htmlSlug}"></a>`
              : "<main></main>"
          );
          writeFileSync(
            join(root, "docs/docs.html"),
            hasDocsLink ? `<a href="./artifacts/${htmlSlug}"></a>` : "<main/>"
          );

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({
              extraAtoms: siteCatalogSyncExtension.collectAtoms(root, []),
            })
          );
          const kinds = new Set(report.violations.map((v) => v.kind));
          expect(kinds.has("site-catalog-missing-example")).toBe(!hasExample);
          expect(kinds.has("site-catalog-missing-artifact")).toBe(!hasArtifact);
          expect(kinds.has("site-catalog-orphan-artifact")).toBe(hasOrphan);
          expect(kinds.has("site-catalog-missing-in-playground")).toBe(
            !hasPlayground
          );
          expect(kinds.has("site-catalog-missing-on-index")).toBe(
            !hasIndexLinks
          );
          expect(kinds.has("site-catalog-missing-in-docs")).toBe(!hasDocsLink);
          for (const v of report.violations) {
            expect(v.proofValid).toBe(true);
            expect((formatPolicyHint(v) ?? "").length).toBeGreaterThan(10);
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "live repository site catalog is 100% synchronized across examples, artifacts, playground, index, and docs",
    {
      dummy: Arbitrary.schema(Schema.Literals([0])),
    },
    () =>
      Effect.gen(function* () {
        const entries = readSiteCatalogEntries(REPOSITORY);
        expect(entries.length).toBeGreaterThanOrEqual(20);
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: collectSiteCatalogSyncAtoms(REPOSITORY),
          })
        );
        expect(
          report.violations.filter((v) => v.kind.startsWith("site-catalog-"))
        ).toEqual([]);
      }),
    { arbitrary: { runs: 1 } }
  );
});
