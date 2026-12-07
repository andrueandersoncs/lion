import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { renderUiToHtml } from "../ssr.ts";
import type { UiNode } from "../types.ts";

const cmdWordArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{5,10}$/))
);

describe("@lionlang/ui lowerPalette BM25 + fuzzy filtering", () => {
  it.prop(
    "ranks exact palette matches and recovers 1-edit typos via LexicalIndex fuzzy search",
    {
      word: cmdWordArb,
    },
    ({ word }) => {
      const makePalette = (query: string): UiNode => ({
        $ui: "palette",
        children: [],
        props: {
          items: [
            { group: "Run", id: "cmd-target", label: `Execute ${word}` },
            { group: "File", id: "cmd-other", label: "Close workspace" },
          ],
          open: true,
          query,
        },
      });

      const exactHtml = renderUiToHtml(makePalette(word));
      expect(exactHtml).toContain(`Execute ${word}`);
      expect(exactHtml).not.toContain("Close workspace");

      const typo = `${word[1]}${word[0]}${word.slice(2)}`;
      if (typo !== word) {
        const fuzzyHtml = renderUiToHtml(makePalette(typo));
        expect(fuzzyHtml).toContain(`Execute ${word}`);
      }
    },
    { arbitrary: { runs: 40 } }
  );
});
