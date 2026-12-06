/**
 * Property-based tests for the docs-model-declarative-ui modular policy invariant.
 */
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  collectDocsModelDeclarativeUiAtoms,
  docsModelDeclarativeUiExtension,
  findRawHtmlDocBlocks,
} from "../policy/docs-model-declarative-ui.ts";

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
});
