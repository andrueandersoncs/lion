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
import { Arbitrary, Effect, Schema } from "effect";
import { evaluate, load } from "../lion.ts";
import {
  auditRepoInvariantFloor,
  auditRepoShrinkOnlyBaseline,
  collectLivePolicyCeilingsAndRules,
  computeBaselineKeysSha256,
  computeFloorEntriesSha256,
  INVARIANT_FLOOR_FILE,
  type InvariantFloorEntry,
  type InvariantFloorLedger,
  RATCHET_BASELINE_FILE,
  type ShrinkOnlyBaselineLedger,
  verifyHistoryDecisionCitations,
  verifyInvariantFloorLedger,
  verifyShrinkOnlyBaselineLedger,
} from "../ratchet-baseline-engine.ts";
import {
  canAutoRecognizeRename,
  canRetractBaselineEntry,
  classifyBaselineTransition,
  classifyFloorTransition,
  findWidenedKeys,
  intersectKeySets,
  isBaselineSubset,
  isEffectiveCeilingTightenedOnRetirement,
  isTighterOrEqual,
  RATCHET_LEDGER_VERSION,
} from "../ratchet-floor-kernel.ts";
import {
  buildInitialBaselineLedger,
  buildInitialInvariantFloorLedger,
  retireFloorEntryWithDecision,
  writeOrAppendRatchetSnapshots,
} from "../ratchet-retire-cli.ts";
import { CORE } from "../sources.ts";
import { between, element } from "./generators.ts";

const bool = Arbitrary.schema(Schema.Boolean);

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

const withTempRepo = (fn: (root: string) => void): void => {
  const dir = mkdtempSync(join(tmpdir(), "lion-ratchet-floor-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
};

const writeDecisionNote = (
  root: string,
  slug: string,
  citedTokens: readonly string[]
): string => {
  const rel = `history/notes/${slug}.json`;
  mkdirSync(join(root, "history/notes"), { recursive: true });
  writeFileSync(
    join(root, rel),
    JSON.stringify(
      {
        claims: [
          {
            quote: `explicit decision citing ${citedTokens.join(", ")}`,
            says: { area: "record", decision: slug },
          },
        ],
        decision: `We explicitly approve adjustment for ${citedTokens.join(", ")}.`,
        title: `Decision ${slug}`,
      },
      null,
      2
    ),
    "utf8"
  );
  return rel;
};

describe("ratchet-floor verified kernel", () => {
  it.prop(
    "isTighterOrEqual enforces ceiling (curr <= prev) and floor (curr >= prev) monotonicity",
    {
      curr: between(0, 200),
      prev: between(0, 200),
    },
    ({ curr, prev }) => {
      expect(isTighterOrEqual("ceiling", prev, curr)).toBe(curr <= prev);
      expect(isTighterOrEqual("floor", prev, curr)).toBe(curr >= prev);
    }
  );

  it.prop(
    "true set inclusion rejects key-swaps even when cardinality shrinks (|B2| <= |B1|)",
    {
      addedCount: between(1, 3),
      removedCount: between(1, 4),
      retainedCount: between(0, 4),
    },
    ({ addedCount, removedCount, retainedCount }) => {
      const actualAdded = Math.min(addedCount, removedCount);
      const retained = Array.from(
        { length: retainedCount },
        (_, i) => `keep-${i}`
      );
      const removed = Array.from(
        { length: removedCount },
        (_, i) => `old-${i}`
      );
      const added = Array.from({ length: actualAdded }, (_, i) => `new-${i}`);
      const b1 = [...retained, ...removed];
      const b2 = [...retained, ...added];

      expect(b2.length).toBeLessThanOrEqual(b1.length);
      expect(isBaselineSubset(b2, b1)).toBe(false);
      const widened = findWidenedKeys(b2, b1);
      expect(widened).toEqual(added);
      expect(
        classifyBaselineTransition("snapshot", true, widened.length, true, true)
      ).toBe("key-swap");
      expect(intersectKeySets(b1, b2)).toEqual(retained);
    }
  );

  it.prop(
    "classifyBaselineTransition fails closed on hash mismatch and uncited retractions across all flags",
    {
      allCited: bool,
      hasOverride: bool,
      kind: element(["snapshot", "override", "retraction"] as const),
      widenedCount: between(0, 5),
    },
    ({ allCited, hasOverride, kind, widenedCount }) => {
      expect(
        classifyBaselineTransition(
          kind,
          false,
          widenedCount,
          hasOverride,
          allCited
        )
      ).toBe("hash-mismatch");

      if (hasOverride && allCited) {
        expect(canRetractBaselineEntry(hasOverride, allCited)).toBe(true);
      } else {
        expect(
          classifyBaselineTransition(
            "retraction",
            true,
            widenedCount,
            hasOverride,
            allCited
          )
        ).toBe("retraction-blocked");
        expect(canRetractBaselineEntry(hasOverride, allCited)).toBe(false);
      }
    }
  );

  it.prop(
    "canAutoRecognizeRename requires matching non-empty enforces target without threshold weakening",
    {
      delta: between(-20, 20),
      direction: element(["ceiling", "floor"] as const),
      oldValue: between(25, 100),
    },
    ({ delta, direction, oldValue }) => {
      const newValue = oldValue + delta;
      const expectedTighter =
        direction === "ceiling" ? newValue <= oldValue : newValue >= oldValue;
      expect(
        canAutoRecognizeRename(
          "quality-ratchet#quality_cyclic_import_count",
          "quality-ratchet#quality_cyclic_import_count",
          direction,
          oldValue,
          newValue
        )
      ).toBe(expectedTighter);
      expect(
        canAutoRecognizeRename(
          "quality-ratchet#a",
          "quality-ratchet#b",
          direction,
          oldValue,
          newValue
        )
      ).toBe(false);
      expect(
        canAutoRecognizeRename("", "", direction, oldValue, newValue)
      ).toBe(false);
    }
  );

  it.prop(
    "classifyFloorTransition blocks silent deletion and silent widening without a cited decision",
    {
      renamed: bool,
      tightened: bool,
    },
    ({ renamed, tightened }) => {
      expect(
        classifyFloorTransition(true, false, false, tightened, false)
      ).toBe("demoted");
      expect(classifyFloorTransition(true, true, renamed, false, false)).toBe(
        "widened"
      );
      expect(classifyFloorTransition(true, false, false, false, true)).toBe(
        "ok"
      );
      expect(classifyFloorTransition(true, true, false, true, false)).toBe(
        "ok"
      );
    }
  );

  it.prop(
    "retiring grandfathered ceilings back to default is strictly tightening iff default <= old",
    {
      defaultCeiling: between(500, 1200),
      oldCeiling: between(1000, 3000),
    },
    ({ defaultCeiling, oldCeiling }) => {
      expect(
        isEffectiveCeilingTightenedOnRetirement(oldCeiling, defaultCeiling)
      ).toBe(defaultCeiling <= oldCeiling);
    }
  );
});

describe("shrink-only baseline ledger engine", () => {
  it.prop(
    "catches key-swap widening, SHA-256 tampering, and uncited retractions in append-only ledgers",
    {
      initialSize: between(2, 5),
    },
    ({ initialSize }) => {
      withTempRepo((root) => {
        const initialKeys = Array.from(
          { length: initialSize },
          (_, i) => `legacy/file-${i}.ts`
        );
        const shrunkKeys = initialKeys.slice(0, initialSize - 1);
        const swappedKeys = [...initialKeys.slice(1), "legacy/sneaky-new.ts"];
        const scope = "legacy-tooling-file-ceilings";

        const initialEntry = {
          id: "snap-1",
          keys: initialKeys,
          kind: "snapshot" as const,
          recordedAt: "2026-12-01",
          scope,
          sha256: computeBaselineKeysSha256(scope, initialKeys),
        };
        const cleanLedger: ShrinkOnlyBaselineLedger = {
          entries: [
            initialEntry,
            {
              id: "snap-2",
              keys: shrunkKeys,
              kind: "snapshot",
              recordedAt: "2026-12-05",
              scope,
              sha256: computeBaselineKeysSha256(scope, shrunkKeys),
            },
          ],
          version: RATCHET_LEDGER_VERSION,
        };

        const cleanAudit = verifyShrinkOnlyBaselineLedger(
          cleanLedger,
          { [scope]: shrunkKeys },
          root
        );
        expect(cleanAudit.ok).toBe(true);
        expect(cleanAudit.scopes[0]?.effectiveKeys).toEqual(shrunkKeys);

        // Key-swap with equal cardinality MUST fail closed
        const keySwapLedger: ShrinkOnlyBaselineLedger = {
          entries: [
            initialEntry,
            {
              id: "snap-swap",
              keys: swappedKeys,
              kind: "snapshot",
              recordedAt: "2026-12-05",
              scope,
              sha256: computeBaselineKeysSha256(scope, swappedKeys),
            },
          ],
          version: RATCHET_LEDGER_VERSION,
        };
        const swapAudit = verifyShrinkOnlyBaselineLedger(
          keySwapLedger,
          { [scope]: swappedKeys },
          root
        );
        expect(swapAudit.ok).toBe(false);
        expect(
          swapAudit.violations.some(
            (v) => v.kind === "shrink-only-baseline-widened"
          )
        ).toBe(true);

        // SHA-256 tamper MUST fail closed
        const tamperedLedger: ShrinkOnlyBaselineLedger = {
          entries: [
            {
              ...initialEntry,
              sha256: "0".repeat(64),
            },
          ],
          version: RATCHET_LEDGER_VERSION,
        };
        const tamperAudit = verifyShrinkOnlyBaselineLedger(
          tamperedLedger,
          { [scope]: initialKeys },
          root
        );
        expect(tamperAudit.ok).toBe(false);
        expect(
          tamperAudit.violations.some(
            (v) => v.kind === "shrink-only-baseline-hash-mismatch"
          )
        ).toBe(true);

        // Uncited retraction MUST fail closed
        const retractLedger: ShrinkOnlyBaselineLedger = {
          entries: [
            initialEntry,
            {
              id: "retract-1",
              keys: swappedKeys,
              kind: "retraction",
              recordedAt: "2026-12-05",
              scope,
              sha256: computeBaselineKeysSha256(scope, swappedKeys),
              targetId: "snap-1",
            },
          ],
          version: RATCHET_LEDGER_VERSION,
        };
        const retractAudit = verifyShrinkOnlyBaselineLedger(
          retractLedger,
          { [scope]: swappedKeys },
          root
        );
        expect(retractAudit.ok).toBe(false);
        expect(
          retractAudit.violations.some(
            (v) => v.kind === "shrink-only-baseline-retraction-blocked"
          )
        ).toBe(true);

        // Explicit history/notes/ decision citing targetId + widened key unlocks override
        const noteRel = writeDecisionNote(root, "approve-swap", [
          "snap-1",
          "legacy/sneaky-new.ts",
        ]);
        const citedRetractLedger: ShrinkOnlyBaselineLedger = {
          entries: [
            initialEntry,
            {
              citedDecision: noteRel,
              id: "retract-cited",
              keys: swappedKeys,
              kind: "retraction",
              recordedAt: "2026-12-05",
              scope,
              sha256: computeBaselineKeysSha256(scope, swappedKeys),
              targetId: "snap-1",
            },
          ],
          version: RATCHET_LEDGER_VERSION,
        };
        const citedAudit = verifyShrinkOnlyBaselineLedger(
          citedRetractLedger,
          { [scope]: swappedKeys },
          root
        );
        expect(citedAudit.ok).toBe(true);
      });
    }
  );
});

describe("invariant-floor anti-demotion & rename/retirement flow", () => {
  it.prop(
    "forbids silent ceiling widening and rule deletion while auto-recognizing target-preserving renames and grandfather retirements",
    {
      bump: between(1, 50),
      initialCeiling: between(10, 500),
    },
    ({ bump, initialCeiling }) => {
      withTempRepo((root) => {
        const dupCeilingEntry: InvariantFloorEntry = {
          direction: "ceiling",
          enforces: "quality-ratchet#quality_duplicate_spec_export_count",
          id: "ceiling:quality-ratchet:DUPLICATE_SPEC_EXPORT_CEILING",
          kind: "ceiling",
          source: "packages/metrics/src/policy/quality-ratchet.ts",
          value: initialCeiling,
        };
        const cyclicRuleEntry: InvariantFloorEntry = {
          direction: "floor",
          enforces: "quality-ratchet#quality_cyclic_import_count",
          id: "policy-rule:quality-ratchet:quality-cyclic-import-ceiling",
          kind: "policy-rule",
          source: "policy/invariants/quality-ratchet.json",
          value: 1,
        };
        const legacyFileEntry: InvariantFloorEntry = {
          defaultCeiling: 1000,
          direction: "ceiling",
          enforces: "tooling-file-size-ceiling#packages/cli/src/mcp.ts",
          id: "ceiling:tooling-file-size-ceiling:packages/cli/src/mcp.ts",
          kind: "ceiling",
          source: "packages/metrics/src/policy/tooling-file-size-ceiling.ts",
          value: 2550,
        };
        const defaultCeilingEntry: InvariantFloorEntry = {
          direction: "ceiling",
          enforces: "tooling-file-size-ceiling#default",
          id: "ceiling:tooling-file-size-ceiling:DEFAULT_TOOLING_FILE_LINE_CEILING",
          kind: "ceiling",
          source: "packages/metrics/src/policy/tooling-file-size-ceiling.ts",
          value: 1000,
        };
        const baseEntries: InvariantFloorEntry[] = [
          dupCeilingEntry,
          cyclicRuleEntry,
          legacyFileEntry,
          defaultCeilingEntry,
        ];

        const ledger: InvariantFloorLedger = {
          snapshots: [
            {
              entries: baseEntries,
              id: "floor-init",
              kind: "snapshot",
              recordedAt: "2026-12-05",
              sha256: computeFloorEntriesSha256(baseEntries),
            },
          ],
          version: RATCHET_LEDGER_VERSION,
        };

        // 1. Widening ceiling silently fails closed
        const widenedLive = baseEntries.map((e) =>
          e.id === "ceiling:quality-ratchet:DUPLICATE_SPEC_EXPORT_CEILING"
            ? { ...e, value: initialCeiling + bump }
            : e
        );
        const widenedAudit = verifyInvariantFloorLedger(
          ledger,
          widenedLive,
          root
        );
        expect(widenedAudit.ok).toBe(false);
        expect(
          widenedAudit.violations.some(
            (v) => v.kind === "invariant-floor-ceiling-widened"
          )
        ).toBe(true);

        // 2. Deleting policy rule silently fails closed
        const deletedRuleLive = baseEntries.filter(
          (e) =>
            e.id !== "policy-rule:quality-ratchet:quality-cyclic-import-ceiling"
        );
        const deletedAudit = verifyInvariantFloorLedger(
          ledger,
          deletedRuleLive,
          root
        );
        expect(deletedAudit.ok).toBe(false);
        expect(
          deletedAudit.violations.some(
            (v) => v.kind === "invariant-floor-policy-demoted"
          )
        ).toBe(true);

        // 3. Target-preserving rename + grandfather ceiling retirement BOTH pass cleanly
        const renamedAndRetiredLive: InvariantFloorEntry[] = [
          {
            ...dupCeilingEntry,
            id: "ceiling:quality-ratchet:MAX_DUP_SPEC_EXPORTS",
            value: Math.max(0, initialCeiling - 1),
          },
          {
            ...cyclicRuleEntry,
            id: "policy-rule:quality-ratchet:quality-import-scc-ceiling",
          },
          defaultCeilingEntry,
        ];
        const renamedAudit = verifyInvariantFloorLedger(
          ledger,
          renamedAndRetiredLive,
          root
        );
        expect(renamedAudit.ok).toBe(true);
      });
    }
  );

  it("supports one-command history/notes/ retirement decision flow and fails closed when ledgers are deleted", () => {
    withTempRepo((root) => {
      mkdirSync(join(root, "policy/invariants"), { recursive: true });
      mkdirSync(join(root, "packages/metrics/src/policy"), { recursive: true });
      writeFileSync(
        join(root, "policy/invariants/quality-ratchet.json"),
        JSON.stringify([
          "begin",
          [
            "rule",
            ["policy_violation", "demo-rule", "?x", "?d"],
            ["demo_fact", "?x", "?d"],
          ],
        ]),
        "utf8"
      );
      writeFileSync(
        join(root, "packages/metrics/src/policy/quality-ratchet.ts"),
        "export const DEMO_CEILING: number = 10;\n",
        "utf8"
      );

      // Missing ledgers when quality-ratchet.json exists MUST fail closed
      expect(auditRepoShrinkOnlyBaseline(root)?.ok).toBe(false);
      expect(auditRepoInvariantFloor(root)?.ok).toBe(false);

      // Snapshot initializes both ledgers cleanly
      const snap = writeOrAppendRatchetSnapshots(root, "2026-12-05");
      expect(snap.ok).toBe(true);
      expect(auditRepoShrinkOnlyBaseline(root)?.ok).toBe(true);
      expect(auditRepoInvariantFloor(root)?.ok).toBe(true);

      // Widen DEMO_CEILING from 10 to 15 -> fails before retirement decision
      writeFileSync(
        join(root, "packages/metrics/src/policy/quality-ratchet.ts"),
        "export const DEMO_CEILING: number = 15;\n",
        "utf8"
      );
      expect(auditRepoInvariantFloor(root)?.ok).toBe(false);

      // Snapshot refuses to silently lock in widened ceiling
      expect(writeOrAppendRatchetSnapshots(root, "2026-12-05").ok).toBe(false);

      // One-command retirement decision records history/notes/<slug>.json + SHA-256 override
      const retired = retireFloorEntryWithDecision(
        root,
        "ceiling:quality-ratchet:DEMO_CEILING",
        "Intentional architecture pivot expanding demo ceiling from 10 to 15",
        "demo-ceiling-pivot",
        "2026-12-05"
      );
      expect(retired.notePath).toBe("history/notes/demo-ceiling-pivot.json");
      const cit = verifyHistoryDecisionCitations(root, retired.notePath, [
        "ceiling:quality-ratchet:DEMO_CEILING",
      ]);
      expect(cit.valid).toBe(true);
      expect(auditRepoInvariantFloor(root)?.ok).toBe(true);
    });
  });

  it("verifies live repository SHA-256 baseline and invariant-floor ledgers across all 62+ ceilings and policy rules", () => {
    const liveEntries = collectLivePolicyCeilingsAndRules(REPO_ROOT);
    const numericEntries = liveEntries.filter((e) => e.kind !== "policy-rule");
    const ruleEntries = liveEntries.filter((e) => e.kind === "policy-rule");

    expect(numericEntries.length).toBeGreaterThanOrEqual(61);
    expect(ruleEntries.length).toBeGreaterThanOrEqual(90);

    const baselineAudit = auditRepoShrinkOnlyBaseline(REPO_ROOT);
    expect(baselineAudit?.ok).toBe(true);
    expect(baselineAudit?.scopes.length).toBeGreaterThanOrEqual(2);

    const floorAudit = auditRepoInvariantFloor(REPO_ROOT);
    expect(floorAudit?.ok).toBe(true);
    expect(floorAudit?.ceilingCount).toBeGreaterThanOrEqual(62);
    expect(floorAudit?.policyRuleCount).toBeGreaterThanOrEqual(90);

    const initBase = buildInitialBaselineLedger(REPO_ROOT, "2026-12-05");
    const initFloor = buildInitialInvariantFloorLedger(REPO_ROOT, "2026-12-05");
    expect(initBase.entries.length).toBeGreaterThanOrEqual(2);
    expect(initFloor.snapshots.length).toBe(1);
    expect(
      readFileSync(join(REPO_ROOT, RATCHET_BASELINE_FILE), "utf8")
    ).toContain("legacy-tooling-file-ceilings");
    expect(
      readFileSync(join(REPO_ROOT, INVARIANT_FLOOR_FILE), "utf8")
    ).toContain("ceiling:quality-ratchet:CROSS_SPEC_CLONE_CEILING");
  });

  it.effect(
    "evaluates packages/metrics/ratchet-floor-tla.lion.json confirming all 9 formal & TLA+ proofs and counterexamples",
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPO_ROOT, CORE));
        const program = JSON.parse(
          readFileSync(
            join(REPO_ROOT, "packages/metrics/ratchet-floor-tla.lion.json"),
            "utf8"
          )
        );
        const outcome = yield* evaluate(lion, program);
        expect(outcome.ok).toBe(true);
        const result = (outcome.ok ? outcome.value : {}) as Record<
          string,
          unknown
        >;

        expect(result.cardinality_key_swap_proved_safe).toBe(false);
        expect(result.cardinality_key_swap_counterexample).toEqual({
          "?added": 1,
          "?removed": 1,
          "?retained": 0,
        });
        expect(result.baseline_guard_safety_valid).toBe(true);
        expect(result.ratchet_arithmetic_smt_unsat).toBe(true);
        expect(result.ratchet_arithmetic_smt_valid).toBe(true);
        expect(result.debt_burn_down_bounds_valid).toBe(true);
        expect(result.shrink_only_invariant_valid).toBe(true);
        expect(result.invariant_floor_valid).toBe(true);
        expect(result.injected_retract_bug_caught).toBe(true);
        expect(result.injected_retract_bug_trace_len).toBe(3);
        expect(result.floor_lifecycle_refines_valid).toBe(true);
        expect(result.blocked_recovery_liveness_wf_valid).toBe(true);
        expect(result.blocked_recovery_liveness_no_wf_proved).toBe(false);
      })
  );
});
