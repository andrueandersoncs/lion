/**
 * Property-based tests for friction ledger validation, frozen legacy friction
 * ceilings, symptom clustering, artifact driver enforcement, and reach isolation.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectFrictionLedgerFiles,
  countFrictionSurfaces,
  evaluateRepoPolicy,
  type FrictionLessonFact,
  formatPolicyHint,
  mergeFrictionLessonSources,
  parseGitattributesDrivers,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  identArb,
  identSchema,
  policyProgram,
} from "./policy-test-helpers.ts";

describe("declarative Lion friction & reach isolation policy guards", () => {
  it.effect.prop(
    "validates friction_lesson source/status and ensures promoted gates exist with kernel-verified why proofs",
    {
      gateBacked: Schema.Boolean,
      id: identArb,
      source: Arbitrary.schema(Schema.Literals(["human", "agent", "unknown"])),
      status: Arbitrary.schema(
        Schema.Literals(["open", "promoted", "wontfix", "archived"])
      ),
    },
    ({ gateBacked, id, source, status }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const gateRef = `policy:${id}`;
        const facts: RepoFacts = {
          ...emptyFacts(),
          frictionLessons: [
            {
              category: "review",
              gateRef,
              id,
              source,
              status,
              surface: "AGENTS.md",
            },
          ],
          verifiedGates: gateBacked ? [gateRef] : [],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const validSource = source === "human" || source === "agent";
        const validStatus =
          status === "open" || status === "promoted" || status === "wontfix";
        const invalidHit = report.violations.find(
          (v) => v.kind === "invalid-friction-lesson" && v.subject === id
        );
        const unbackedHit = report.violations.find(
          (v) => v.kind === "unbacked-friction-gate" && v.subject === id
        );
        if (validSource && validStatus) {
          expect(invalidHit).toBeUndefined();
        } else {
          expect(invalidHit).toBeDefined();
          expect(invalidHit?.proofValid).toBe(true);
        }
        if (status === "promoted" && !gateBacked) {
          expect(unbackedHit).toBeDefined();
          expect(unbackedHit?.proofValid).toBe(true);
        } else {
          expect(unbackedHit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "collectFrictionLedgerFiles returns optional legacy policy/friction.json followed by sorted policy/friction/*.json files only",
    {
      hasLegacy: Schema.Boolean,
      names: Schema.Array(identSchema).check(Schema.isMaxLength(6)),
    },
    ({ hasLegacy, names }) => {
      const root = mkdtempSync(join(tmpdir(), "lion-friction-ledger-"));
      try {
        mkdirSync(join(root, "policy/friction/nested"), { recursive: true });
        if (hasLegacy) {
          writeFileSync(join(root, "policy/friction.json"), '["begin"]\n');
        }
        const uniqueNames = [...new Set(names)].sort();
        for (const name of uniqueNames) {
          writeFileSync(
            join(root, "policy/friction", `${name}.json`),
            '["begin"]\n'
          );
        }
        writeFileSync(join(root, "policy/friction/README.md"), "# ignored\n");
        writeFileSync(join(root, "policy/friction/notes.txt"), "ignored\n");

        const collected = collectFrictionLedgerFiles(root);
        const expected = [
          ...(hasLegacy ? [join(root, "policy/friction.json")] : []),
          ...uniqueNames.map((name) =>
            join(root, "policy/friction", `${name}.json`)
          ),
        ];
        expect(collected).toEqual(expected);
      } finally {
        rmSync(root, { force: true, recursive: true });
      }

      const liveFiles = collectFrictionLedgerFiles(REPOSITORY);
      expect(liveFiles).toContain(join(REPOSITORY, "policy/friction.json"));
      expect(liveFiles).toContain(
        join(REPOSITORY, "policy/friction/per-file-friction-ledger.json")
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "mergeFrictionLessonSources produces deterministic sorted union, order-invariant for disjoint sources, and reports exact duplicate IDs",
    {
      idsA: Schema.Array(identSchema).check(Schema.isMaxLength(6)),
      idsB: Schema.Array(identSchema).check(Schema.isMaxLength(6)),
    },
    ({ idsA, idsB }) => {
      const makeLesson = (id: string, suffix: string): FrictionLessonFact => ({
        category: "merge",
        gateRef: `probe:${id}`,
        id,
        source: "agent",
        status: "promoted",
        surface: `policy/friction/${suffix}.json`,
      });
      const sourceA = idsA.map((id) => makeLesson(id, "a"));
      const sourceB = idsB.map((id) => makeLesson(id, "b"));

      const merged = mergeFrictionLessonSources([sourceA, sourceB]);
      const counts = new Map<string, number>();
      for (const id of [...idsA, ...idsB]) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const expectedUnique = [...counts.keys()].sort((a, b) =>
        a.localeCompare(b)
      );
      const expectedDuplicates = [...counts.entries()]
        .filter(([, count]) => count > 1)
        .map(([id]) => id)
        .sort();

      expect(merged.lessons.map((lesson) => lesson.id)).toEqual(expectedUnique);
      expect(merged.duplicates).toEqual(expectedDuplicates);

      const disjointA = [...new Set(idsA)].map((id) =>
        makeLesson(`a-${id}`, "a")
      );
      const disjointB = [...new Set(idsB)].map((id) =>
        makeLesson(`b-${id}`, "b")
      );
      expect(mergeFrictionLessonSources([disjointA, disjointB])).toEqual(
        mergeFrictionLessonSources([disjointB, disjointA])
      );
    },
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "flags duplicate-friction-lesson with kernel-verified why proofs when an ID appears in multiple ledger files",
    {
      duplicated: Schema.Boolean,
      id: identArb,
    },
    ({ duplicated, id }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const facts: RepoFacts = {
          ...emptyFacts(),
          duplicateFrictionLessons: duplicated ? [id] : [],
        };
        const report = yield* evaluateRepoPolicy(lion, policyProgram, facts);
        const hit = report.violations.find(
          (v) => v.kind === "duplicate-friction-lesson" && v.subject === id
        );
        if (duplicated) {
          expect(report.ok).toBe(false);
          expect(hit).toBeDefined();
          expect(hit?.proofValid).toBe(true);
        } else {
          expect(hit).toBeUndefined();
          expect(report.ok).toBe(true);
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces frozen legacy policy/friction.json ceiling (legacy-friction-append) and actionable hints",
    {
      count: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 55 })),
    },
    ({ count }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          legacyFrictionCount: count,
        });
        const hit = report.violations.find(
          (v) => v.kind === "legacy-friction-append"
        );
        if (count > 46) {
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain(
              "policy/friction/<topic>.json"
            );
          }
        } else {
          expect(hit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces friction-symptom-cluster ceilings per surface with kernel-verified why proofs",
    {
      count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
      isPlanSurface: Schema.Boolean,
      surfaceName: identArb,
    },
    ({ count, isPlanSurface, surfaceName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const surface = isPlanSurface
          ? "packages/history/src/plan.ts"
          : `packages/metrics/src/${surfaceName}.ts`;
        const lessons: FrictionLessonFact[] = Array.from(
          { length: count },
          (_, i) => ({
            category: "metrics",
            gateRef: `probe:g-${i}`,
            id: `l-${i}`,
            source: "agent",
            status: "open",
            surface,
          })
        );
        const counts = countFrictionSurfaces(lessons);
        expect(counts).toEqual([{ count, surface }]);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          frictionSurfaceCounts: counts,
        });
        const hit = report.violations.find(
          (v) => v.kind === "friction-symptom-cluster" && v.subject === surface
        );
        const ceiling = isPlanSurface ? 4 : 3;
        if (count > ceiling) {
          expect(hit).toBeDefined();
          if (hit !== undefined) {
            expect(hit.proofValid).toBe(true);
            expect(formatPolicyHint(hit)).toContain("root-cause class");
          }
        } else {
          expect(hit).toBeUndefined();
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "enforces missing-gitattributes-driver and reach-isolation-violation with verified proofs",
    {
      hasDriver: Schema.Boolean,
      hasReachLeak: Schema.Boolean,
      name: identArb,
    },
    ({ hasDriver, hasReachLeak, name }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const pattern = `docs/${name}.html`;
        const gitattrText = hasDriver
          ? `# comment\n${pattern} merge=lion-generated\n`
          : "# empty\n";
        const parsed = parseGitattributesDrivers(gitattrText);
        const report = yield* evaluateRepoPolicy(lion, policyProgram, {
          ...emptyFacts(),
          gitattributesDrivers: parsed,
          manifestArtifacts: [{ driver: "lion-generated", pattern }],
          reachIsolationViolations: hasReachLeak
            ? [
                {
                  reached: `packages/metrics/src/${name}.ts`,
                  test: "packages/core/src/tests/sample.test.ts",
                },
              ]
            : [],
        });
        const driverHit = report.violations.find(
          (v) =>
            v.kind === "missing-gitattributes-driver" && v.subject === pattern
        );
        const reachHit = report.violations.find(
          (v) => v.kind === "reach-isolation-violation"
        );
        expect(driverHit !== undefined).toBe(!hasDriver);
        if (driverHit !== undefined) {
          expect(driverHit.proofValid).toBe(true);
          expect(formatPolicyHint(driverHit)).toContain(".gitattributes");
        }
        expect(reachHit !== undefined).toBe(hasReachLeak);
        if (reachHit !== undefined) {
          expect(reachHit.proofValid).toBe(true);
          expect(formatPolicyHint(reachHit)).toContain("affected --map --only");
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
