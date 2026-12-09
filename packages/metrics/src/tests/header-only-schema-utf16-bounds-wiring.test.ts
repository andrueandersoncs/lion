import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  classifyColumnTagAcrossLayers,
  LsmSpine,
  type SpineTagCount,
} from "@lionlang/core/logic/spine";
import {
  clampStringBoundChars,
  classifyTagStatus,
  DEFAULT_STRING_BOUND_CHARS,
  isDominantTagLayer,
  shouldKeepFullHiBound,
  UTF16_MAX_CHAR,
} from "@lionlang/core/logic/spine-kernel";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { handleOpsBoardAction, OPS_BOARD_QUERY_PRESETS } from "../ops-board.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  queryWorkFeatureWiring,
  recordWorkFeatureWiring,
} from "../work-provenance.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const computeTruncatedHi = (value: string, maxChars: number): string => {
  const n = clampStringBoundChars(maxChars);
  const charAtN = value.length <= n ? -1 : value.charCodeAt(n);
  return shouldKeepFullHiBound(value.length, n, charAtN)
    ? value
    : `${value.slice(0, n)}${String.fromCharCode(UTF16_MAX_CHAR)}`;
};

describe("Header-only schema & UTF-16 bounds Mission Control & AGENTS.md wiring + dogfooding", () => {
  it("verifies all 10 modular Mission Control formal/SMT and TLA+ proofs for header-only-schema-utf16-bounds", () => {
    const checks = runOpsFormalVerification(REPO_ROOT);
    for (const reqName of [
      "spine_header_utf16:clamp_string_bound_chars_bounds_and_idempotence",
      "spine_header_utf16:hibound_utf16_soundness_and_monotonicity",
      "spine_header_utf16:pigeonhole_dominant_layer_soundness",
      "spine_header_utf16:utf16_hibound_pigeonhole_smt",
      "spine_header_utf16:define_then_enumerate_surface",
      "tla:spine_header_utf16_pigeonhole_and_bound_safety",
      "tla:buggy_unfixed_utf16_hibound_inversion_caught",
      "tla:buggy_non_dominant_active_tag_caught",
      "tla:spine_header_compaction_liveness",
      "tla:spine_header_refines_tag_and_zone_contract",
    ]) {
      const match = checks.find((c) => c.name === reqName);
      expect(match, `Missing Mission Control proof ${reqName}`).toBeDefined();
      expect(
        match?.holds,
        `Mission Control proof ${reqName} failed: ${match?.detail ?? ""}`
      ).toBe(true);
      expect(match?.valid, `Proof ${reqName} proof/valid? false`).toBe(true);
    }
  });

  it.prop(
    "kernel gates preserve clamp idempotence, UTF-16 0xFFFF hiBound soundness/monotonicity, and pigeonhole tag classification",
    {
      a1: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      a2: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      a3: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      charAtN: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ maximum: UTF16_MAX_CHAR, minimum: -1 })
        )
      ),
      maxChars: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 64, minimum: -8 }))
      ),
      r1: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      r2: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      r3: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 0 }))
      ),
      strLen: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 96, minimum: 0 }))
      ),
      useMaxCharAtBoundary: Schema.Boolean,
    },
    ({
      a1,
      a2,
      a3,
      charAtN,
      maxChars,
      r1,
      r2,
      r3,
      strLen,
      useMaxCharAtBoundary,
    }) => {
      // 1. clampStringBoundChars bounds and idempotence
      const clamped = clampStringBoundChars(maxChars);
      expect(clamped).toBe(Math.max(1, maxChars));
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clampStringBoundChars(clamped)).toBe(clamped);

      // 2. shouldKeepFullHiBound soundness & UTF-16 0xFFFF Wave-4 Bug #21 guard
      const effectiveChar = useMaxCharAtBoundary ? UTF16_MAX_CHAR : charAtN;
      expect(shouldKeepFullHiBound(strLen, clamped, effectiveChar)).toBe(
        strLen <= clamped || effectiveChar === UTF16_MAX_CHAR
      );
      expect(shouldKeepFullHiBound(strLen, clamped, UTF16_MAX_CHAR)).toBe(true);

      // Verify hiBound soundness (hi >= s) and monotonicity (a <= b => hi(a) <= hi(b)) on concrete UTF-16 strings
      const prefix = "k".repeat(Math.min(clamped, 8));
      const n = prefix.length;
      const boundaryChar = useMaxCharAtBoundary
        ? String.fromCharCode(UTF16_MAX_CHAR)
        : "m";
      const sA = `${prefix}${boundaryChar}a`;
      const sB = `${prefix}${boundaryChar}z`;
      const hiA = computeTruncatedHi(sA, n);
      const hiB = computeTruncatedHi(sB, n);
      expect(hiA >= sA).toBe(true);
      expect(hiB >= sB).toBe(true);
      expect(hiA <= hiB).toBe(true);

      // 3. Pigeonhole tag classification across 3 deduplicated Z-set layers
      const layers: readonly SpineTagCount[] = [
        { asserted: a1, retracted: r1 },
        { asserted: a2, retracted: r2 },
        { asserted: a3, retracted: r3 },
      ];
      const d1 = isDominantTagLayer(a1, r2 + r3);
      const d2 = isDominantTagLayer(a2, r1 + r3);
      const d3 = isDominantTagLayer(a3, r1 + r2);
      const hasDominant = d1 || d2 || d3;
      const hasAnyAsserted = a1 > 0 || a2 > 0 || a3 > 0;
      const status = classifyColumnTagAcrossLayers(layers);
      expect(status).toBe(classifyTagStatus(hasDominant, hasAnyAsserted));

      if (status === "active") {
        // Pigeonhole guarantee: at least one layer has asserted > sum of other layers' retractions => >= 1 live
        expect(
          a1 - (r2 + r3) >= 1 || a2 - (r1 + r3) >= 1 || a3 - (r1 + r2) >= 1
        ).toBe(true);
      } else if (status === "inactive") {
        // Zero false negatives: no layer asserted this tag
        expect(a1 + a2 + a3).toBe(0);
      } else {
        expect(status).toBe("open");
        expect(hasAnyAsserted).toBe(true);
        expect(hasDominant).toBe(false);
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "dogfoods LsmSpine header-only colTagCounts & UTF-16 strZoneMaps, Mission Control spine-utf16-bounds-smt preset, work/feature_wiring, and verified UI tabs",
    () =>
      Effect.gen(function* () {
        expect(OPS_BOARD_QUERY_PRESETS["spine-utf16-bounds-smt"]).toBeDefined();

        // 1. Live LsmSpine dogfooding: UTF-16 0xFFFF string bounds & header-only colTagCounts across runs
        const spine = new LsmSpine(undefined, {
          compactionThreshold: 8,
          memtableLimit: 64,
        });
        const boundaryPrefix = "x".repeat(DEFAULT_STRING_BOUND_CHARS);
        const utf16EdgeValue = `${boundaryPrefix}${String.fromCharCode(UTF16_MAX_CHAR)}tail-live`;
        const normalValue = `${boundaryPrefix}alpha-live`;

        // Run 1: assert two string tuples and one numeric tuple
        yield* spine.applyBatch([
          { tuple: [1, utf16EdgeValue], weight: 1 },
          { tuple: [2, normalValue], weight: 1 },
          { tuple: [3, 42], weight: 1 },
        ]);
        yield* spine.flush();

        // Run 2: retract tuple 2 (string) and tuple 3 (number) so number becomes open while string remains dominant
        yield* spine.applyBatch([
          { tuple: [2, normalValue], weight: -1 },
          { tuple: [3, 42], weight: -1 },
        ]);
        yield* spine.flush();

        const manifest = yield* spine.saveManifest();
        expect(manifest.runs.length).toBe(2);
        const runMetas = manifest.runs.map((r) => manifest.runMeta?.[r.hash]);
        expect(runMetas.every((m) => m !== undefined)).toBe(true);

        // Verify UTF-16 0xFFFF full hiBound retention prevents false-negative pruning on lookup
        const strMaxBounds = runMetas
          .map((m) => m?.strZoneMaps?.["1"]?.max)
          .filter((v): v is string => v !== undefined);
        expect(strMaxBounds.some((hi) => hi >= utf16EdgeValue)).toBe(true);
        const foundEdge = yield* spine.lookup([1], [utf16EdgeValue]);
        expect(foundEdge).toEqual([[1, utf16EdgeValue]]);
        const prunedMiss = yield* spine.lookup([1], ["zzzzzzzz-absent"]);
        expect(prunedMiss).toEqual([]);

        // Verify header-only pigeonhole tag classification across the two flushed runs (no SST block scans)
        const col1StringLayers: SpineTagCount[] = runMetas.map(
          (m) => m?.colTagCounts?.["1"]?.string ?? { asserted: 0, retracted: 0 }
        );
        const col1NumberLayers: SpineTagCount[] = runMetas.map(
          (m) => m?.colTagCounts?.["1"]?.number ?? { asserted: 0, retracted: 0 }
        );
        const col1BoolLayers: SpineTagCount[] = runMetas.map(
          (m) =>
            m?.colTagCounts?.["1"]?.boolean ?? { asserted: 0, retracted: 0 }
        );
        expect(classifyColumnTagAcrossLayers(col1StringLayers)).toBe("active");
        expect(classifyColumnTagAcrossLayers(col1NumberLayers)).toBe("open");
        expect(classifyColumnTagAcrossLayers(col1BoolLayers)).toBe("inactive");

        // Compact down to 1 exact run and confirm live tuple persists
        yield* spine.compact();
        expect(spine.stats().runCount).toBe(1);
        expect(yield* spine.lookup([1], [utf16EdgeValue])).toEqual([
          [1, utf16EdgeValue],
        ]);

        const tmp = mkdtempSync(join(tmpdir(), "lion-spine-utf16-wiring-"));
        try {
          const storePath = join(tmp, "project.sqlite");
          const handle = yield* Effect.promise(() =>
            openSharedQueueSession(REPO_ROOT, storePath)
          );
          try {
            // 2. Evaluate the Mission Control Board spine-utf16-bounds-smt preset live
            const defaults = createDefaultOpsUiState();
            const boardRes = yield* Effect.promise(() =>
              handleOpsBoardAction({
                action: {
                  preset: "spine-utf16-bounds-smt",
                  type: "board-eval-preset",
                },
                drafts: defaults.drafts,
                replicaHandle: handle,
                repoRoot: REPO_ROOT,
                storePath,
              })
            );
            expect(boardRes.boardEvalResult?.ok).toBe(true);
            expect(boardRes.boardEvalResult?.holds).toBe(true);
            expect(boardRes.boardEvalResult?.valid).toBe(true);
            expect(boardRes.boardEvalResult?.engine).toBe("proof/smt");

            // 3. Record work/feature_wiring & verify Mission Control snapshot + UI tree
            yield* Effect.promise(() =>
              recordWorkFeatureWiring(handle.session, {
                agentsMdWired: true,
                area: "core",
                dogfoodStatus: "active",
                featureId: "res-header-only-schema-and-utf16-bounds",
                opsWired: true,
              })
            );
            const wiringRows = yield* Effect.promise(() =>
              queryWorkFeatureWiring(handle.session)
            );
            expect(
              wiringRows.some(
                (w) =>
                  w.featureId === "res-header-only-schema-and-utf16-bounds" &&
                  w.opsWired &&
                  w.agentsMdWired &&
                  w.dogfoodStatus === "active"
              )
            ).toBe(true);

            const snap = yield* Effect.promise(() =>
              collectOpsSnapshot({
                handle,
                repoRoot: REPO_ROOT,
                storePath,
              })
            );
            const cleanSnap = {
              ...snap,
              inboxItems: [],
              researchRuns: [],
              roadmap: [],
              scoutLeads: [],
              workerRuns: [],
            };
            for (const tab of ["overview", "board", "proofs"] as const) {
              const ui = buildOpsDashboardUi(
                cleanSnap,
                { ...defaults, activeTab: tab },
                [],
                REPO_ROOT
              );
              const report = yield* verifyUiTree(ui);
              expect(report.violations).toEqual([]);
            }
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it("documents header-only LsmSpine schema tags and UTF-16 bounds in docs-model/repo/{agents,guidelines}.json", () => {
    const agentsModel = readFileSync(
      join(REPO_ROOT, "docs-model/repo/agents.json"),
      "utf8"
    );
    const guidelinesModel = readFileSync(
      join(REPO_ROOT, "docs-model/repo/guidelines.json"),
      "utf8"
    );
    expect(agentsModel).toContain("colTagCounts");
    expect(agentsModel).toContain("classifyColumnTagAcrossLayers");
    expect(agentsModel).toContain("UTF16_MAX_CHAR");
    expect(agentsModel).toContain("shouldKeepFullHiBound");
    expect(guidelinesModel).toContain("strZoneMaps");
    expect(guidelinesModel).toContain("clampStringBoundChars");
    expect(guidelinesModel).toContain("spine-utf16-bounds-smt");
  });
});
