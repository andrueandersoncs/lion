/**
 * Property-based tests for strict probe file validation (never silently
 * dropping non-array or malformed probe files) and canonical workspace
 * package-to-Area alias hints in @lionlang/history.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  AREA_ALIAS_HINTS,
  buildPlanScaffold,
  suggestPlanArea,
  validPlanAreas,
} from "../plan.ts";
import { readProbes, validateProbeFilePayload } from "../probes.ts";

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,10}$/));
const TOP_LEVEL_ARRAY_RE = /top-level JSON array/;

describe("strict probe file validation and canonical Area alias hints", () => {
  it.prop(
    "validateProbeFilePayload and readProbes reject non-array probe JSON files loudly instead of silently dropping them",
    {
      fileStem: slugArb,
      wrapperKey: Schema.Literals(["probes", "cases", "items", "data"]),
    },
    ({ fileStem, wrapperKey }) => {
      const wrapped = {
        [wrapperKey]: [{ area: "cli", case: "sample", program: true }],
      };
      expect(() =>
        validateProbeFilePayload(
          `history/research/probes/${fileStem}.json`,
          wrapped
        )
      ).toThrow(TOP_LEVEL_ARRAY_RE);

      const dir = mkdtempSync(join(tmpdir(), "lion-probe-val-"));
      try {
        const probesDir = join(dir, "research", "probes");
        mkdirSync(probesDir, { recursive: true });
        writeFileSync(
          join(probesDir, `${fileStem}.json`),
          JSON.stringify(wrapped),
          "utf8"
        );
        expect(() => readProbes(dir, "research")).toThrow(TOP_LEVEL_ARRAY_RE);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "validateProbeFilePayload rejects probe entries missing program or case/feature identity",
    {
      badEntryKind: Schema.Literals([
        "missing-program",
        "missing-id",
        "primitive",
      ]),
      fileStem: slugArb,
    },
    ({ badEntryKind, fileStem }) => {
      let entry: unknown;
      if (badEntryKind === "missing-program") {
        entry = { area: "cli", case: "no-prog" };
      } else if (badEntryKind === "missing-id") {
        entry = { program: true };
      } else {
        entry = "not-an-object";
      }
      expect(() =>
        validateProbeFilePayload(`probes/${fileStem}.json`, [entry])
      ).toThrow(new RegExp(`probes/${fileStem}\\.json\\[0\\]`));
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "suggestPlanArea and buildPlanScaffold suggest valid canonical Area values for workspace package aliases",
    {
      alias: Schema.Literals(
        Object.keys(AREA_ALIAS_HINTS) as [string, ...string[]]
      ),
      topic: slugArb,
    },
    ({ alias, topic }) => {
      const allowed = validPlanAreas();
      const suggested = suggestPlanArea(alias, allowed);
      expect(suggested).toBeDefined();
      expect(allowed).toContain(suggested as string);

      const res = buildPlanScaffold({ area: alias, topic });
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error).toContain(
          `Did you mean ${JSON.stringify(suggested)}?`
        );
      }
    },
    { arbitrary: { runs: 25 } }
  );
});
