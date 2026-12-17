import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { createUnderstudyProxy } from "../index.ts";

it.effect.prop(
  "isolates exports and applies a rolling disagreement window across restore",
  { window: Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 20 })) },
  ({ window }) =>
    Effect.promise(async () => {
      const options = {
        teacher: () => "ok",
        demotionWindow: window,
        maxAuditDisagreements: 2,
      };
      const proxy = createUnderstudyProxy(options);
      for (let i = 0; i < 250 && proxy.getStatus().mode === "shadow"; i += 1) {
        await proxy.decide("same");
      }
      expect(proxy.getStatus().mode).toBe("graduated");
      const saved = proxy.exportSnapshot();
      const original = JSON.stringify(saved);
      for (let i = 0; i < window * 3; i += 1) {
        const miss = i % window === window - 1;
        expect(
          proxy.driftAudit(
            miss ? `other ${i}` : "same",
            miss ? `mismatch-${i}` : "ok"
          ).demoted
        ).toBe(false);
      }
      expect(JSON.stringify(saved)).toEqual(original);
      const fresh = createUnderstudyProxy({
        ...options,
        initialSnapshot: proxy.exportSnapshot(),
      });
      expect(fresh.driftAudit("bad1", "unseen1").demoted).toBe(false);
      expect(fresh.driftAudit("bad2", "unseen2").demoted).toBe(true);
      fresh.loadSnapshot(saved);
      expect(fresh.exportSnapshot()).toEqual(saved);
    }),
  { arbitrary: { runs: 6 } }
);
