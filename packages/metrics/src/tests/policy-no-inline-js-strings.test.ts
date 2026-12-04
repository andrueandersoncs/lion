import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditSpecForInlineJsBlobs,
  collectNoInlineJsStringAtoms,
  INLINE_JS_MIN_LINES,
  looksLikeInlineJsBlob,
  noInlineJsStringsExtension,
} from "../policy/no-inline-js-strings.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts, identArb, policyProgram } from "./policy-test-helpers.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("no-inline-js-strings modular policy invariant", () => {
  it.prop(
    "looksLikeInlineJsBlob and auditSpecForInlineJsBlobs flag >= INLINE_JS_MIN_LINES raw JS blobs and ignore short or non-JS strings",
    {
      constName: identArb,
      extraLines: int(0, 12),
      specSlug: identArb,
    },
    ({ constName, extraLines, specSlug }) => {
      const padding = Array.from(
        { length: INLINE_JS_MIN_LINES + extraLines },
        (_, i) => `  const x${i} = ${i};`
      ).join("\n");
      const rawJsBlob = `(() => {\n  const el = document.createElement("div");\n  el.addEventListener("click", () => {\n${padding}\n  });\n})();`;
      const detectedLines = looksLikeInlineJsBlob(rawJsBlob);
      expect(detectedLines).toBeGreaterThanOrEqual(INLINE_JS_MIN_LINES);

      const findings = auditSpecForInlineJsBlobs(
        `specs/ui/${specSlug}.lion.json`,
        {
          constants: [{ name: constName, value: ["quote", rawJsBlob] }],
        }
      );
      expect(findings).toEqual([
        {
          constName,
          lines: detectedLines,
          specPath: `specs/ui/${specSlug}.lion.json`,
        },
      ]);

      // Pure CSS or short strings are never flagged
      const cssLines = Array.from(
        { length: INLINE_JS_MIN_LINES + 5 },
        (_, i) => `.c-${i} { color: #fafafa; }`
      ).join("\n");
      expect(looksLikeInlineJsBlob(cssLines)).toBe(0);
      expect(
        auditSpecForInlineJsBlobs(`specs/ui/${specSlug}.lion.json`, {
          constants: [{ name: constName, value: ["quote", cssLines] }],
        })
      ).toEqual([]);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "Datalog rule flags inline-js-script-blob on synthetic spec facts and passes with zero blobs on live repo",
    {
      constName: identArb,
      lines: int(INLINE_JS_MIN_LINES, 120),
      specSlug: identArb,
    },
    ({ constName, lines, specSlug }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const specPath = `specs/ui/${specSlug}.lion.json`;
        const report = yield* evaluateRepoPolicy(
          lion,
          policyProgram,
          emptyFacts({
            extraAtoms: [
              [
                "spec_inline_js_blob",
                ["quote", specPath],
                ["quote", constName],
                lines,
              ],
            ],
          })
        );
        const hit = report.violations.find(
          (v) => v.kind === "inline-js-script-blob" && v.subject === specPath
        );
        expect(hit).toBeDefined();
        if (hit !== undefined) {
          expect(hit.detail).toContain(constName);
          expect(noInlineJsStringsExtension.formatHint?.(hit)).toContain(
            "typed Lion spec"
          );
        }

        // Live repository must contain ZERO inline JS blobs inside specs/
        expect(collectNoInlineJsStringAtoms(REPOSITORY)).toEqual([]);
      }),
    { arbitrary: { runs: 5 } }
  );
});
