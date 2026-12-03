/**
 * Property-based tests for live executable capability probes
 * (`research/probes/capabilities/*.json`) and their precedence over stale
 * static `{"lion": feature, "has": ...}` claims in `research/steps/01-frame.json`.
 */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import {
  buildLiveProbesStepProgram,
  evaluateLiveCapabilityProbes,
} from "../research-live-probes.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const slugSchema = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9-]{2,14}$/)
);

describe("live research capability probes", () => {
  it("evaluates every live capability probe in research/probes/capabilities/ with zero failures or duplicates", async () => {
    const report = await evaluateLiveCapabilityProbes(REPO_ROOT);
    expect(report.failedCount).toBe(0);
    expect(report.duplicateFeatures).toEqual([]);
    expect(report.duplicateIds).toEqual([]);
    expect(report.validCount).toBe(report.results.length);
    expect(report.validCount).toBeGreaterThanOrEqual(90);
    for (const r of report.results) {
      expect(r.ok).toBe(true);
      expect(typeof r.has).toBe("boolean");
    }
  });

  it.effect.prop(
    "live_lion_has overrules stale static backing and settles same-day probe_contradiction ties in 01-frame.json",
    {
      featureSlug: slugSchema,
      liveValue: Schema.Boolean,
      staticValue: Schema.Boolean,
    },
    ({ featureSlug, liveValue, staticValue }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const coreProg = JSON.parse(
          readFileSync(join(REPO_ROOT, "research/steps/00-core.json"), "utf8")
        ) as unknown;
        const frameProg = JSON.parse(
          readFileSync(join(REPO_ROOT, "research/steps/01-frame.json"), "utf8")
        ) as unknown;
        yield* run(coreProg as never, stdlib, { database: db });
        yield* run(frameProg as never, stdlib, { database: db });

        const feature = `test-feature-${featureSlug}`;
        // Seed two same-day static Lion probes (including a contradiction when staticValue flips)
        yield* run(
          [
            "begin",
            [
              "fact",
              [
                "source",
                ["quote", "s1"],
                ["quote", "u1"],
                ["quote", "Static probe 1"],
                ["quote", "Lion probes"],
                ["quote", "primary"],
                20_261_202,
              ],
              [
                "source",
                ["quote", "s2"],
                ["quote", "u2"],
                ["quote", "Static probe 2"],
                ["quote", "Lion probes"],
                ["quote", "primary"],
                20_261_202,
              ],
              [
                "claim",
                ["quote", "c1"],
                ["quote", "s1"],
                ["quote", "static quote 1"],
                ["quote", { has: staticValue, lion: feature }],
              ],
              [
                "claim",
                ["quote", "c2"],
                ["quote", "s2"],
                ["quote", "static quote 2"],
                ["quote", { has: !staticValue, lion: feature }],
              ],
            ],
          ] as never,
          stdlib,
          { database: db }
        );

        // Before live probe: contradiction is flagged
        const before = (yield* run(
          ["query", ["probe_contradiction", "?f"]] as never,
          stdlib,
          { database: db }
        )) as readonly { readonly f: string }[];
        expect(before.map((r) => r.f)).toContain(feature);

        // Inject live probe result via buildLiveProbesStepProgram
        const liveProg = buildLiveProbesStepProgram({
          duplicateFeatures: [],
          duplicateIds: [],
          failedCount: 0,
          results: [
            {
              feature,
              file: "test.json",
              has: liveValue,
              id: `cap-${featureSlug}`,
              ok: true,
              run: "test-run",
            },
          ],
          validCount: 1,
        });
        yield* run(liveProg as never, stdlib, { database: db });

        // After live probe: stated value is strictly [liveValue] and contradiction is gone
        const after = (yield* run(
          {
            contradictions: ["query", ["probe_contradiction", "?f"]],
            stated: ["find", "?v", ["stated", { "lion has": feature }, "?v"]],
          } as never,
          stdlib,
          { database: db }
        )) as {
          readonly contradictions: readonly { readonly f: string }[];
          readonly stated: readonly boolean[];
        };
        expect(after.contradictions).toEqual([]);
        expect(after.stated).toEqual([liveValue]);
      })
  );

  it.effect.prop(
    "rejects non-boolean capability probe results and detects duplicate ids/features in isolated repos",
    {
      badNumber: Schema.Int.check(
        Schema.isBetween({ maximum: 100, minimum: 0 })
      ),
      slug: slugSchema,
    },
    ({ badNumber, slug }) =>
      Effect.promise(async () => {
        const root = mkdtempSync(join(tmpdir(), "lion-cap-probes-test-"));
        try {
          mkdirSync(join(root, "research/probes/capabilities"), {
            recursive: true,
          });
          writeFileSync(
            join(root, "research/probes/capabilities/sample.json"),
            JSON.stringify([
              {
                feature: `feat-${slug}`,
                id: `cap-${slug}`,
                program: badNumber,
                run: "sample",
              },
              {
                feature: `feat-${slug}`,
                id: `cap-${slug}`,
                program: true,
                run: "sample",
              },
            ])
          );

          const report = await evaluateLiveCapabilityProbes(root);
          expect(report.failedCount).toBe(1);
          expect(report.validCount).toBe(1);
          expect(report.duplicateIds).toEqual([`cap-${slug}`]);
          expect(report.duplicateFeatures).toEqual([`feat-${slug}`]);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      })
  );
});
