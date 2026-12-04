/**
 * Property-based tests for cross-worktree compute-slot admission and
 * load/slot-aware Vitest worker budgeting.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { selectVitestMaxWorkers } from "../affected-cli.ts";
import {
  acquireComputeSlot,
  type ComputeSlotLease,
  countActiveComputeSlots,
  withComputeSlot,
} from "../compute-slots.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("cross-worktree compute slots and load-bounded vitest workers", () => {
  it.prop(
    "selectVitestMaxWorkers bounds worker pools under host overload or multi-slot contention even at concurrency 1",
    {
      activeSlots: intBetween(1, 6),
      cpuCount: intBetween(2, 32),
      overloaded: Arbitrary.schema(Schema.Boolean),
    },
    ({ activeSlots, cpuCount, overloaded }) => {
      const load1m = overloaded ? cpuCount + 2 : 0.2;
      const workers = selectVitestMaxWorkers(
        cpuCount,
        1,
        undefined,
        load1m,
        activeSlots
      );
      if (!overloaded && activeSlots === 1) {
        expect(workers).toBeUndefined();
      } else {
        expect(workers).toBeDefined();
        expect(workers as number).toBeGreaterThanOrEqual(1);
        expect(workers as number).toBeLessThanOrEqual(
          Math.max(
            1,
            Math.floor(cpuCount / Math.max(activeSlots, overloaded ? 2 : 1))
          )
        );
      }
    }
  );

  it.effect.prop(
    "acquireComputeSlot and withComputeSlot bound concurrent slots and release cleanly",
    {
      maxSlots: intBetween(1, 3),
    },
    ({ maxSlots }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-slots-"));
        try {
          const held: ComputeSlotLease[] = [];
          for (let i = 0; i < maxSlots; i += 1) {
            held.push(
              await acquireComputeSlot(dir, { label: `w-${i}`, maxSlots })
            );
          }
          expect(countActiveComputeSlots(dir)).toBe(maxSlots);
          // Releasing one slot allows withComputeSlot to acquire immediately and release on exit.
          held[0]?.release();
          expect(countActiveComputeSlots(dir)).toBe(maxSlots - 1);
          const inside = await withComputeSlot(
            dir,
            async (lease) => lease.activeSlots,
            { label: "next", maxSlots }
          );
          expect(inside).toBe(maxSlots);
          for (const lease of held) {
            lease.release();
          }
          expect(countActiveComputeSlots(dir)).toBe(0);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      })
  );
});
