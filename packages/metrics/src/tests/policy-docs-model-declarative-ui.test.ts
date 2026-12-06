/**
 * Property-based tests for the docs-model-declarative-ui modular policy invariant.
 */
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
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectDocsModelDeclarativeUiAtoms,
  DEFAULT_BLOG_BLOCK_KINDS,
  docsModelDeclarativeUiExtension,
  extractAllowedBlogBlockKinds,
  findInvalidBlogBlocks,
  findRawHtmlDocBlocks,
} from "../policy/docs-model-declarative-ui.ts";
import {
  evaluateRepoPolicy,
  extractReleaseGuidesFromModel,
  extractStdlibEntriesFromModel,
  formatPolicyHint,
  type GuaranteeErrorFact,
  type GuaranteeLimitFact,
  parseDocGuarantees,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts as baseEmptyFacts,
  identArb,
  policyProgram,
} from "./policy-test-helpers.ts";

const REPO_ROOT = join(import.meta.dirname, "../../../..");

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <T>(items: readonly T[]): Arbitrary.Arbitrary<T> =>
  Arbitrary.map(int(0, items.length - 1), (idx) => items[idx] as T);

describe("docs-model-declarative-ui policy extension", () => {
  it.prop(
    "detects every raw html doc_block seq while accepting declarative ui, code, example, and docs-map blocks",
    {
      badSeqA: int(1, 20),
      badSeqB: int(21, 50),
      goodKind: pick(["ui", "code", "example", "docs-map"] as const),
      pageId: pick(["overview", "cli", "standard-library", "guarantees"]),
    },
    ({ badSeqA, badSeqB, goodKind, pageId }) => {
      const cleanDoc = JSON.stringify([
        "begin",
        ["fact", ["doc_page", pageId, "reference", 1, "Title", "Summary"]],
        [
          "fact",
          [
            "doc_block",
            pageId,
            badSeqA,
            goodKind,
            [
              "quote",
              {
                name: "ok",
                program: ["ui/prose", ["quote", { text: ["ok"] }]],
              },
            ],
          ],
        ],
      ]);
      expect(findRawHtmlDocBlocks(cleanDoc)).toEqual([]);

      const dirtyDoc = JSON.stringify([
        "begin",
        ["fact", ["doc_page", pageId, "reference", 1, "Title", "Summary"]],
        [
          "fact",
          [
            "doc_block",
            pageId,
            badSeqB,
            "html",
            ["quote", { html: "<p>raw</p>" }],
          ],
        ],
        [
          "fact",
          [
            "doc_block",
            pageId,
            badSeqA,
            "html",
            ["quote", { html: "<h2>raw</h2>" }],
          ],
        ],
        [
          "fact",
          [
            "doc_block",
            pageId,
            badSeqB + 1,
            goodKind,
            ["quote", { name: "ok" }],
          ],
        ],
      ]);
      expect(findRawHtmlDocBlocks(dirtyDoc)).toEqual([badSeqA, badSeqB]);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "reports zero raw html or invalid blog blocks across the live repository docs-model/pages/ and docs-model/blog/ trees and formats actionable hints",
    {
      seq: int(1, 99),
    },
    ({ seq }) => {
      expect(collectDocsModelDeclarativeUiAtoms(REPO_ROOT)).toEqual([]);
      const pageHint = docsModelDeclarativeUiExtension.formatHint?.({
        detail: `doc_block seq ${seq} uses raw kind "html"`,
        kind: "docs-page-raw-html-block",
        subject: "docs-model/pages/overview.json",
      });
      expect(pageHint).toContain("docs-model/pages/overview.json");
      expect(pageHint).toContain("ui/prose");

      const blogHtmlHint = docsModelDeclarativeUiExtension.formatHint?.({
        detail: `blog_post demo block[${seq}] uses retired raw kind "html"`,
        kind: "docs-blog-raw-html-block",
        subject: "docs-model/blog/demo.json",
      });
      expect(blogHtmlHint).toContain("docs-model/blog/demo.json");
      expect(blogHtmlHint).toContain("BlogBlock");

      const blogUnknownHint = docsModelDeclarativeUiExtension.formatHint?.({
        detail: `blog_post demo block[${seq}] uses unknown kind "widget"`,
        kind: "docs-blog-unknown-block-kind",
        subject: "docs-model/blog/demo.json",
      });
      expect(blogUnknownHint).toContain("docs-model/blog/demo.json");
      expect(blogUnknownHint).toContain("BlogBlockKind");
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "extractAllowedBlogBlockKinds stays synced with docs-model/schema.json, always excludes retired html, and falls back to DEFAULT_BLOG_BLOCK_KINDS",
    {
      extraKind: identArb,
      includeHtml: Schema.Boolean,
    },
    ({ extraKind, includeHtml }) => {
      const liveSchema = readFileSync(
        join(REPO_ROOT, "docs-model/schema.json"),
        "utf8"
      );
      expect(extractAllowedBlogBlockKinds(liveSchema)).toEqual(
        DEFAULT_BLOG_BLOCK_KINDS
      );

      const customKind = `custom_${extraKind}`;
      const declared = includeHtml
        ? ["prose", "html", customKind, "prose"]
        : ["prose", customKind];
      const synthSchema = JSON.stringify([
        "begin",
        ["schema", "BlogBlockKind", ["schema/anyOf", ...declared]],
      ]);
      expect(extractAllowedBlogBlockKinds(synthSchema)).toEqual(
        ["prose", customKind].sort()
      );

      expect(extractAllowedBlogBlockKinds("{not valid json")).toEqual(
        DEFAULT_BLOG_BLOCK_KINDS
      );
      expect(extractAllowedBlogBlockKinds('["begin"]')).toEqual(
        DEFAULT_BLOG_BLOCK_KINDS
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "findInvalidBlogBlocks accepts all declared BlogBlockKind values and flags retired html, unknown, missing, empty, and non-object blocks with exact indices",
    {
      goodKind: pick(DEFAULT_BLOG_BLOCK_KINDS),
      slug: identArb,
      unknownSuffix: identArb,
    },
    ({ goodKind, slug, unknownSuffix }) => {
      const unknownKind = `unknown_${unknownSuffix}`;
      const cleanPost = JSON.stringify([
        "begin",
        [
          "fact",
          [
            "blog_post",
            slug,
            "2026-12-06",
            "Title",
            "Summary",
            ["quote", ["policy"]],
            ["quote", [{ kind: goodKind, text: "ok" }]],
          ],
        ],
      ]);
      expect(findInvalidBlogBlocks(cleanPost)).toEqual([]);

      const dirtyPost = JSON.stringify([
        "begin",
        [
          "fact",
          [
            "blog_post",
            slug,
            "2026-12-06",
            "Title",
            "Summary",
            ["quote", ["policy"]],
            [
              "quote",
              [
                { kind: goodKind, text: "valid" },
                { html: "<p>legacy</p>", kind: "html" },
                { kind: unknownKind, text: "nope" },
                { text: "no kind" },
                { kind: "" },
                "not-an-object",
              ],
            ],
          ],
        ],
      ]);
      // Even if a caller passes "html" in allowedKinds, retired "html" is still rejected.
      expect(
        findInvalidBlogBlocks(dirtyPost, [...DEFAULT_BLOG_BLOCK_KINDS, "html"])
      ).toEqual([
        { index: 1, kind: "html", reason: "retired-html", slug },
        { index: 2, kind: unknownKind, reason: "unknown", slug },
        { index: 3, kind: "<missing>", reason: "unknown", slug },
        { index: 4, kind: "<empty>", reason: "unknown", slug },
        { index: 5, kind: "<non-object>", reason: "unknown", slug },
      ]);
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "enforces docs-blog-raw-html-block and docs-blog-unknown-block-kind via bun run policy with kernel-verified why proofs",
    {
      mode: pick(["valid", "retired-html", "unknown"] as const),
      slug: identArb,
      unknownSuffix: identArb,
      validKind: pick(DEFAULT_BLOG_BLOCK_KINDS),
    },
    ({ mode, slug, unknownSuffix, validKind }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const root = mkdtempSync(join(tmpdir(), "lion-blog-block-policy-"));
        try {
          mkdirSync(join(root, "docs-model/blog"), { recursive: true });
          writeFileSync(
            join(root, "docs-model/schema.json"),
            JSON.stringify([
              "begin",
              [
                "schema",
                "BlogBlockKind",
                ["schema/anyOf", ...DEFAULT_BLOG_BLOCK_KINDS],
              ],
            ])
          );
          const relPath = `docs-model/blog/${slug}.json`;
          const unknownKind = `custom_${unknownSuffix}`;
          let targetBlock: Record<string, string> = {
            kind: unknownKind,
            text: "unregistered",
          };
          if (mode === "valid") {
            targetBlock = { kind: validKind, text: "ok" };
          } else if (mode === "retired-html") {
            targetBlock = { html: "<p>retired</p>", kind: "html" };
          }
          writeFileSync(
            join(root, relPath),
            JSON.stringify([
              "begin",
              [
                "fact",
                [
                  "blog_post",
                  slug,
                  "2026-12-06",
                  "Post Title",
                  "Post Summary",
                  ["quote", ["policy"]],
                  ["quote", [{ kind: "prose", text: "intro" }, targetBlock]],
                ],
              ],
            ])
          );

          const atoms = collectDocsModelDeclarativeUiAtoms(root);
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            baseEmptyFacts({ extraAtoms: atoms, workspacePkgs: [] })
          );
          const htmlHit = report.violations.find(
            (v) =>
              v.kind === "docs-blog-raw-html-block" && v.subject === relPath
          );
          const unknownHit = report.violations.find(
            (v) =>
              v.kind === "docs-blog-unknown-block-kind" && v.subject === relPath
          );

          expect(htmlHit !== undefined).toBe(mode === "retired-html");
          expect(unknownHit !== undefined).toBe(mode === "unknown");

          if (htmlHit !== undefined) {
            expect(htmlHit.proofValid).toBe(true);
            expect(htmlHit.detail).toContain(slug);
            expect(htmlHit.detail).toContain("block[1]");
            expect(formatPolicyHint(htmlHit)).toContain("BlogBlock");
          }
          if (unknownHit !== undefined) {
            expect(unknownHit.proofValid).toBe(true);
            expect(unknownHit.detail).toContain(slug);
            expect(unknownHit.detail).toContain("block[1]");
            expect(unknownHit.detail).toContain(unknownKind);
            expect(formatPolicyHint(unknownHit)).toContain("BlogBlockKind");
          }
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "extractReleaseGuidesFromModel, extractStdlibEntriesFromModel, and parseDocGuarantees read declarative ui/* metadata and ignore retired legacy raw-HTML regex formats",
    {
      entryName: identArb,
      errorCode: identArb,
      labelName: identArb,
      limitVal: int(1, 99_999),
      minor: int(1, 99),
      retryable: Schema.Boolean,
      status: pick([400, 413, 429, 500, 503] as const),
      useUi: Schema.Boolean,
    },
    ({
      entryName,
      errorCode,
      labelName,
      limitVal,
      minor,
      retryable,
      status,
      useUi,
    }) => {
      const coreVer = `0.${minor}.0`;
      const cliVer = `0.${minor}.1`;
      const fullEntry = `mod/${entryName}`;
      const fullLabel = `alt/${labelName}`;
      const limitName = `DEFAULT_${entryName.toUpperCase()}_LIMIT`;

      const relDoc = JSON.stringify([
        "begin",
        [
          "fact",
          [
            "doc_block",
            "releases",
            1,
            useUi ? "ui" : "html",
            [
              "quote",
              useUi
                ? {
                    program: [
                      "ui/heading",
                      [
                        "quote",
                        { cliRelease: cliVer, level: 2, release: coreVer },
                      ],
                    ],
                  }
                : {
                    html: `<h2 data-release="${coreVer}" data-cli-release="${cliVer}">Release</h2>`,
                  },
            ],
          ],
        ],
        [
          "fact",
          [
            "doc_block",
            "releases",
            2,
            "example",
            ["quote", { name: "demo", source: '["number/add", 1, 2]' }],
          ],
        ],
      ]);
      expect(extractReleaseGuidesFromModel(relDoc)).toEqual(
        useUi
          ? [
              ["@lionlang/core", coreVer],
              ["@lionlang/cli", cliVer],
            ]
          : []
      );

      const stdlibDoc = JSON.stringify([
        "begin",
        [
          "fact",
          [
            "doc_block",
            "standard-library",
            1,
            useUi ? "ui" : "html",
            [
              "quote",
              useUi
                ? {
                    program: [
                      "ui/kv",
                      [
                        "quote",
                        {
                          items: [
                            { entry: fullEntry, label: `\`${fullLabel}\`` },
                          ],
                        },
                      ],
                    ],
                  }
                : {
                    html: `<tr data-entry="${fullEntry}"></tr><dt><code>${fullLabel}</code></dt>`,
                  },
            ],
          ],
        ],
      ]);
      const expectedEntries = useUi ? [fullEntry, fullLabel].sort() : [];
      expect(extractStdlibEntriesFromModel(stdlibDoc)).toEqual(expectedEntries);

      const root = mkdtempSync(join(tmpdir(), "lion-guarantees-parse-"));
      try {
        const docPath = join(root, "guarantees.json");
        const docContent = useUi
          ? JSON.stringify([
              "begin",
              [
                "fact",
                [
                  "doc_block",
                  "guarantees",
                  1,
                  "ui",
                  [
                    "quote",
                    {
                      program: [
                        "ui/table",
                        [
                          "quote",
                          {
                            rows: [
                              {
                                guaranteeLimit: limitName,
                                guaranteeValue: limitVal,
                              },
                              {
                                guaranteeError: errorCode,
                                guaranteeRetryable: retryable,
                                guaranteeStatus: status,
                              },
                            ],
                          },
                        ],
                      ],
                    },
                  ],
                ],
              ],
            ])
          : JSON.stringify([
              "begin",
              [
                "fact",
                [
                  "doc_block",
                  "guarantees",
                  1,
                  "html",
                  [
                    "quote",
                    {
                      html: `<tr data-guarantee-limit="${limitName}" data-guarantee-value="${limitVal}"></tr><tr data-guarantee-error="${errorCode}" data-guarantee-status="${status}" data-guarantee-retryable="${String(retryable)}"></tr>`,
                    },
                  ],
                ],
              ],
            ]);
        writeFileSync(docPath, docContent);
        const limitsOut: GuaranteeLimitFact[] = [];
        const errorsOut: GuaranteeErrorFact[] = [];
        parseDocGuarantees(docPath, limitsOut, errorsOut);
        expect(limitsOut).toEqual(
          useUi ? [{ name: limitName, value: limitVal }] : []
        );
        expect(errorsOut).toEqual(
          useUi ? [{ code: errorCode, retryable, status }] : []
        );
      } finally {
        rmSync(root, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 30 } }
  );
});
