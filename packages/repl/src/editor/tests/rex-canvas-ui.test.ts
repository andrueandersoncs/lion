import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  buildRexCanvasIslandUi,
  isRexCanvasEnabledFlag,
  parseRexCanvasBridgeParams,
  rexAttentionTone,
  rexTierLabel,
} from "../rex-canvas-ui";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

describe("@lionlang/repl Rex Infinite Canvas @lionlang/ui formal verification", () => {
  it("buildRexCanvasIslandUi passes formal verifyUiTree across arbitrary workspace states", async () => {
    const cases = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          attentionReason: element([
            "blocked_permission",
            "error",
            "blocked_question",
            "done",
            "other",
          ] as const),
          connected: element([false, true]),
          hasAttention: element([false, true]),
          hasNote: element([false, true]),
          revision: int(1, 500),
          tier: element(["tier1-documented", "tier2-live"] as const),
        }),
        { count: 24 }
      )
    );

    for (const c of cases) {
      await Effect.runPromise(
        Effect.gen(function* () {
          const tree = buildRexCanvasIslandUi({
            activeHostId: c.hasAttention ? "prod-eu-1" : "local",
            apiRevision: c.connected ? 31 : null,
            attentionNeeded: c.hasAttention
              ? [
                  {
                    block_id: "prod-eu-1::block-1",
                    host_id: "prod-eu-1",
                    msg: "Waiting",
                    priority: 1,
                    reason: c.attentionReason,
                    session_id: "prod-eu-1::session-1",
                  },
                ]
              : [],
            attentionQueue: c.hasAttention
              ? [
                  {
                    block_id: "block-1",
                    msg: "Waiting",
                    priority: 1,
                    reason: c.attentionReason,
                    session_id: "session-1",
                  },
                ]
              : [],
            bridgeUrl: c.connected ? "http://127.0.0.1:4177" : null,
            connected: c.connected,
            revision: c.revision,
            simulationNote: c.hasNote ? "assuming approved: queue 1 → 0" : null,
            tier: c.tier,
          });
          const report = yield* verifyUiTree(tree, {
            viewId: "repl-rex-canvas",
          });
          expect(report.violations).toEqual([]);
          expect(report.hardPassed).toBe(true);
          expect(report.unverifiedBoundaries.length).toBe(1);
          expect(
            ["accent", "error", "muted", "ok", "warn"].includes(
              rexAttentionTone(c.attentionReason)
            )
          ).toBe(true);
          expect(rexTierLabel(c.tier, c.connected).length).toBeGreaterThan(0);
        })
      );
    }
  });

  it("parseRexCanvasBridgeParams round-trips arbitrary bridge URLs, tokens, and flags", async () => {
    const cases = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          flag: element(["1", "true", "0", "false", ""] as const),
          port: int(3000, 9999),
          tokenNum: int(1000, 99_999),
          withBridge: element([false, true]),
        }),
        { count: 24 }
      )
    );

    for (const c of cases) {
      const qs = new URLSearchParams();
      if (c.flag.length > 0) {
        qs.set("rex", c.flag);
      }
      const url = `http://127.0.0.1:${c.port}`;
      const tok = `tok_${c.tokenNum}`;
      if (c.withBridge) {
        qs.set("rexBridge", url);
        qs.set("rexToken", tok);
      }
      const parsed = parseRexCanvasBridgeParams(`?${qs.toString()}`);
      expect(parsed.enabled).toBe(
        isRexCanvasEnabledFlag(c.flag) || c.withBridge
      );
      expect(parsed.bridgeUrl).toBe(c.withBridge ? url : null);
      expect(parsed.token).toBe(c.withBridge ? tok : null);
    }
  });
});
