import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  auditGeneratedArtifactsManifest,
  BIOME_GENERATED_BEGIN,
  BIOME_GENERATED_END,
  buildPreCommitDocsRegex,
  deriveBiomeGeneratedExcludes,
  GITATTRIBUTES_GENERATED_BEGIN,
  GITATTRIBUTES_GENERATED_END,
  PRECOMMIT_DOCS_BEGIN,
  PRECOMMIT_DOCS_END,
  syncBiomeGeneratedArtifacts,
  syncGeneratedArtifactsManifest,
  syncGitattributesGeneratedArtifacts,
  syncPreCommitDocsTrigger,
} from "../generated-artifacts-manifest.ts";
import {
  type GeneratedArtifactsManifest,
  readGeneratedArtifactsManifest,
} from "../generated-paths.ts";
import { load } from "../lion.ts";
import { collectGeneratedArtifactsSyncAtoms } from "../policy/generated-artifacts-sync.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(12),
    Schema.isPattern(/^[a-z][a-z0-9-]*$/)
  )
);

describe("generated-artifacts-sync modular policy invariant", () => {
  it.effect.prop(
    "synchronizes .gitattributes, biome.jsonc, and .husky/pre-commit from policy/generated-artifacts.json and flags drift or unregistered generated docs/ pages with valid why proofs",
    {
      docSlug: slugArb,
      rogueSlug: slugArb,
    },
    ({ docSlug, rogueSlug }) =>
      Effect.gen(function* () {
        const root = mkdtempSync(join(tmpdir(), "lion-gen-art-"));
        try {
          const docFile = `docs/${docSlug}.html`;
          const docPrefix = `docs/${docSlug}/`;
          const rogueFile = `docs/rogue-${rogueSlug}.html`;
          const manifest: GeneratedArtifactsManifest = {
            artifactFiles: ["docs/playground.html"],
            artifactPrefixes: ["docs/artifacts/"],
            docsFiles: ["AGENTS.md", docFile],
            docsPrefixes: [docPrefix, "guidelines/"],
            gitattributes: [
              {
                driver: "lion-generated",
                kind: "history",
                pattern: "CHANGELOG.md",
              },
              {
                driver: "lion-generated",
                kind: "docs",
                pattern: "AGENTS.md",
              },
              { driver: "lion-generated", kind: "docs", pattern: docFile },
              {
                driver: "lion-generated",
                kind: "docs",
                pattern: `${docPrefix}*.html`,
              },
              {
                driver: "lion-generated",
                kind: "docs",
                pattern: "docs/playground.html",
              },
            ],
            historyOutputs: ["CHANGELOG.md"],
            prefixes: ["docs/artifacts/", docPrefix, "guidelines/"],
            siteBundleFiles: [],
            staticFiles: [
              "AGENTS.md",
              "CHANGELOG.md",
              docFile,
              "docs/playground.html",
            ],
          };

          mkdirSync(join(root, "policy"), { recursive: true });
          mkdirSync(join(root, ".husky"), { recursive: true });
          mkdirSync(join(root, "docs"), { recursive: true });
          writeFileSync(
            join(root, "policy/generated-artifacts.json"),
            `${JSON.stringify(manifest, null, 2)}\n`
          );
          writeFileSync(
            join(root, ".gitattributes"),
            `${GITATTRIBUTES_GENERATED_BEGIN}\nstale.html merge=lion-generated\n${GITATTRIBUTES_GENERATED_END}\n`
          );
          writeFileSync(
            join(root, "biome.jsonc"),
            `{\n  "files": {\n    "includes": [\n      ${BIOME_GENERATED_BEGIN}\n      "!docs/stale.html",\n      ${BIOME_GENERATED_END}\n    ]\n  }\n}\n`
          );
          writeFileSync(
            join(root, ".husky/pre-commit"),
            `#!/bin/sh\n${PRECOMMIT_DOCS_BEGIN}\nif printf '%s\\n' "$STAGED_FILES" | grep -qE '^stale$'; then\n  DOCS_TREE=\n${PRECOMMIT_DOCS_END}\n`
          );

          // Before sync: all 3 managed files report drift
          const preSync = syncGeneratedArtifactsManifest(root, true);
          expect(preSync.ok).toBe(false);
          expect(preSync.drift).toEqual([
            ".gitattributes",
            "biome.jsonc",
            ".husky/pre-commit",
          ]);

          // After sync: 0 drift, regex matches docs-owned outputs and excludes history/artifact outputs
          const synced = syncGeneratedArtifactsManifest(root, false);
          expect(synced.ok).toBe(true);
          expect(syncGeneratedArtifactsManifest(root, true).ok).toBe(true);

          const re = new RegExp(buildPreCommitDocsRegex(manifest));
          expect(re.test(docFile)).toBe(true);
          expect(re.test(`${docPrefix}post.html`)).toBe(true);
          expect(re.test("AGENTS.md")).toBe(true);
          expect(re.test("CHANGELOG.md")).toBe(false);
          expect(re.test("docs/playground.html")).toBe(false);
          expect(re.test("docs/artifacts/demo.html")).toBe(false);

          const excludes = deriveBiomeGeneratedExcludes(manifest);
          expect(excludes).toContain(`!${docFile}`);
          expect(excludes).toContain(`!docs/${docSlug}`);
          expect(excludes).toContain("!docs/playground.html");
          expect(excludes).toContain("!docs/artifacts");

          // Pure idempotence check
          const gaOnce = syncGitattributesGeneratedArtifacts(
            `${GITATTRIBUTES_GENERATED_BEGIN}\n${GITATTRIBUTES_GENERATED_END}\n`,
            manifest
          );
          expect(syncGitattributesGeneratedArtifacts(gaOnce, manifest)).toBe(
            gaOnce
          );
          const biomeOnce = syncBiomeGeneratedArtifacts(
            `{\n      ${BIOME_GENERATED_BEGIN}\n      ${BIOME_GENERATED_END}\n}\n`,
            manifest
          );
          expect(syncBiomeGeneratedArtifacts(biomeOnce, manifest)).toBe(
            biomeOnce
          );
          const hookOnce = syncPreCommitDocsTrigger(
            `${PRECOMMIT_DOCS_BEGIN}\n${PRECOMMIT_DOCS_END}\n`,
            manifest
          );
          expect(syncPreCommitDocsTrigger(hookOnce, manifest)).toBe(hookOnce);

          // Clean repo has 0 findings
          expect(auditGeneratedArtifactsManifest(root)).toEqual([]);

          // Dropping an unregistered generated HTML file in docs/ fires the policy invariant with valid why proof
          writeFileSync(
            join(root, rogueFile),
            "<!-- Generated from Lion docs-model/ by `bun run docs`. -->\n<html></html>\n"
          );
          const atoms = collectGeneratedArtifactsSyncAtoms(root);
          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({ extraAtoms: atoms })
          );
          const hit = violationsOfKind(
            report,
            "generated-artifact-manifest-drift"
          ).find((v) => v.subject === rogueFile);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it("live repository satisfies generated-artifacts-sync with zero drift", () => {
    const manifest = readGeneratedArtifactsManifest(REPOSITORY);
    expect(manifest.docsFiles).toContain("docs/blog.html");
    expect(manifest.docsPrefixes).toContain("docs/blog/");
    expect(auditGeneratedArtifactsManifest(REPOSITORY)).toEqual([]);
  });
});
