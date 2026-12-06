/**
 * Property-based tests for the docs-model-declarative-ui modular policy invariant.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  collectDocsModelDeclarativeUiAtoms,
  docsModelDeclarativeUiExtension,
  findRawHtmlDocBlocks,
} from "../policy/docs-model-declarative-ui.ts";
import {
  extractReleaseGuidesFromModel,
  extractStdlibEntriesFromModel,
  type GuaranteeErrorFact,
  type GuaranteeLimitFact,
  parseDocGuarantees,
} from "../policy.ts";
import { identArb } from "./policy-test-helpers.ts";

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
    "reports zero raw html blocks across the live repository docs-model/pages/ tree and formats actionable hints",
    {
      seq: int(1, 99),
    },
    ({ seq }) => {
      expect(collectDocsModelDeclarativeUiAtoms(REPO_ROOT)).toEqual([]);
      const hint = docsModelDeclarativeUiExtension.formatHint?.({
        detail: `doc_block seq ${seq} uses raw kind "html"`,
        kind: "docs-page-raw-html-block",
        subject: "docs-model/pages/overview.json",
      });
      expect(hint).toContain("docs-model/pages/overview.json");
      expect(hint).toContain("ui/prose");
    },
    { arbitrary: { runs: 10 } }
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
