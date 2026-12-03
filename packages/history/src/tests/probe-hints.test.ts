/**
 * Property-based tests for spec-extracted `probe-hints.ts` ensuring common
 * dialect mistakes (`let`, `record/get`, `if`, etc.) yield actionable rewrites.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  findProbeAliasMistake,
  PROBE_ALIAS_SUGGESTIONS,
  PROBE_BUILTIN_CHEATSHEET,
  probeFailureHint,
} from "../probe-hints.ts";

const ALIAS_KEYS = Object.keys(PROBE_ALIAS_SUGGESTIONS);
const aliasKeyArb = Arbitrary.schema(
  Schema.Literals(ALIAS_KEYS as [string, ...string[]])
);
const noiseArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{2,8}$/))
);

describe("history probe-hints dialect diagnostics", () => {
  it.prop(
    "findProbeAliasMistake and probeFailureHint rewrite every registered dialect alias including let and record/get",
    {
      mistake: aliasKeyArb,
      noise: noiseArb,
    },
    ({ mistake, noise }) => {
      const expectedReplacement = PROBE_ALIAS_SUGGESTIONS[mistake];
      expect(expectedReplacement).toBeDefined();
      const program = [
        "begin",
        ["define", noise, [mistake, "x", "y"]],
        ["quote", "supported"],
      ];
      expect(findProbeAliasMistake(program)).toEqual([
        mistake,
        expectedReplacement,
      ]);

      const hint = probeFailureHint(
        { area: "metrics", case: `case-${noise}`, program },
        "error",
        `error: [${JSON.stringify(mistake)},...] is not a call`
      );
      expect(hint).toContain(
        `did you mean "${expectedReplacement}" instead of "${mistake}"?`
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.prop(
    "PROBE_BUILTIN_CHEATSHEET documents begin+define, cond, and object/get and ignores quoted lists",
    {
      mistake: aliasKeyArb,
      noise: noiseArb,
    },
    ({ mistake, noise }) => {
      expect(PROBE_BUILTIN_CHEATSHEET).toContain('no "let"');
      expect(PROBE_BUILTIN_CHEATSHEET).toContain('no "if"');
      expect(PROBE_BUILTIN_CHEATSHEET).toContain(
        'object/get (no "record/get")'
      );

      const quotedProgram = ["quote", [mistake, noise]];
      expect(findProbeAliasMistake(quotedProgram)).toBeUndefined();

      const stringArgHint = probeFailureHint(
        {
          area: "record",
          case: `case-${noise}`,
          program: ["string/includes", "s", "object/get"],
        },
        "error",
        'error: "string/includes" takes a string as argument 2 but got "object/get".'
      );
      expect(stringArgHint).toContain('["quote", "..."]');
    },
    { arbitrary: { runs: 20 } }
  );
});
