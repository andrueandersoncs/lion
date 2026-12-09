import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Effect, Schema } from "effect";
import {
  classifyOptimizationLoopVerdict,
  deriveOpsOptimizationLoops,
  loopNeedsManagerAttention,
} from "../ops-optimization-loops.ts";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import { REPOSITORY } from "../sources.ts";
import {
  intBetween,
  makeSyntheticSnapshot,
  tabArb,
} from "./ops-control-plane-fixtures.ts";

const countTag = (node: unknown, tag: string): number => {
  if (!Array.isArray(node)) {
    return 0;
  }
  let count = node[0] === tag ? 1 : 0;
  for (const child of node) {
    count += countTag(child, tag);
  }
  return count;
};

describe("Mission Control Visual-Entropy Minimization & Closed-Loop Optimization Ledger", () => {
  it.prop(
    "classifyOptimizationLoopVerdict and loopNeedsManagerAttention satisfy total partition, never-silent-undriven, and driver accountability across all inputs",
    {
      active: intBetween(0, 20),
      atTarget: Schema.Boolean,
      isDegraded: Schema.Boolean,
      queued: intBetween(0, 20),
    },
    ({ active, atTarget, isDegraded, queued }) => {
      const verdict = classifyOptimizationLoopVerdict(
        atTarget,
        active,
        queued,
        isDegraded
      );
      const needsAttn = loopNeedsManagerAttention(verdict);

      if (isDegraded && active <= 0) {
        expect(verdict).toBe("degraded");
        expect(needsAttn).toBe(true);
      } else if (atTarget && !isDegraded) {
        expect(verdict).toBe("healthy");
        expect(needsAttn).toBe(false);
      } else if (active > 0) {
        expect(verdict).toBe("optimizing");
        expect(needsAttn).toBe(false);
      } else if (queued > 0) {
        expect(verdict).toBe("stalled");
        expect(needsAttn).toBe(true);
      } else {
        expect(verdict).toBe("undriven");
        expect(needsAttn).toBe(true);
      }
    }
  );

  it.effect.prop(
    "Mission Control enforces 0 vanity ui/metric KPI cards across app + all 6 tabs, renders all 8 optimization loops with explicit HOW mechanisms, and passes verifyUiTree",
    {
      tab: tabArb,
    },
    ({ tab }) =>
      Effect.gen(function* () {
        const uiFiles = [
          "packages/metrics/ops/app.lion.json",
          "packages/metrics/ops/tabs/overview.lion.json",
          "packages/metrics/ops/tabs/queue.lion.json",
          "packages/metrics/ops/tabs/workers.lion.json",
          "packages/metrics/ops/tabs/researchers.lion.json",
          "packages/metrics/ops/tabs/board.lion.json",
          "packages/metrics/ops/tabs/proofs.lion.json",
        ];
        for (const rel of uiFiles) {
          const ast = JSON.parse(readFileSync(join(REPOSITORY, rel), "utf8"));
          expect(countTag(ast, "ui/metric")).toBe(0);
        }

        const css = readFileSync(
          join(REPOSITORY, "packages/ui/src/styles.css"),
          "utf8"
        );
        expect(css).toContain(
          ".lion-ui-accordion:not([open]) > .lion-ui-accordion-body"
        );

        const snap = makeSyntheticSnapshot("entropy-check", 2, 0);
        const ledger = deriveOpsOptimizationLoops(snap);
        expect(ledger.loops.length).toBe(8);
        for (const lp of ledger.loops) {
          expect(lp.howOptimizing.trim().length).toBeGreaterThan(0);
          expect(lp.lastProvenMove.trim().length).toBeGreaterThan(0);
        }

        const state = { ...createDefaultOpsUiState(), activeTab: tab };
        const tree = buildOpsDashboardUi(snap, state, [], REPOSITORY);
        const serialized = JSON.stringify(tree);
        expect(serialized).toContain("ops-loop-meta-badge");
        expect(serialized).not.toContain("ops-kpi-grid");
        if (tab === "overview") {
          expect(serialized).toContain("ops-optimization-loops-table");
          expect(serialized).toContain("Autonomous Optimization Loops");
          expect(serialized).not.toContain('"$ui":"badge","props":{"tone":');
          expect(serialized).toContain("Autonomous");
        }
        if (tab === "proofs") {
          const proofsIdx = serialized.indexOf("ops-proofs-card");
          const drawerIdx = serialized.indexOf("ops-proofs-invariants-drawer");
          expect(proofsIdx).toBeGreaterThan(-1);
          expect(drawerIdx).toBeGreaterThan(proofsIdx);
        }
        const verified = yield* verifyUiTree(tree);
        expect(verified.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );
});
