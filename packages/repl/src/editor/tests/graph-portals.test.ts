import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  classifyNodeSwimlane,
  computePortalProjection,
  computeSwimlanePositions,
  SWIMLANE_ORDER,
} from "../graph-portals";
import { analyzeSource } from "../parse";

const varNameArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,8}$/))
);

const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 100, minimum: 1 }))
);

describe("REPL partial-hypergraph drop/grab portals and heterogeneous swimlanes", () => {
  it("assigns symmetric drop/grab portal UIDs across bindings and detects cross-lane transfers", async () => {
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(
        Arbitrary.all({
          a: smallIntArb,
          b: smallIntArb,
          bindingName: varNameArb,
        }),
        ({ a, b, bindingName }) =>
          Effect.sync(() => {
            const source = JSON.stringify([
              "let",
              [[bindingName, ["+", a, b]]],
              [
                "begin",
                ["rel", "item", ["quote", ["int"]]],
                ["fact", "item", bindingName],
                ["console/log", bindingName],
                ["query", ["item", "?v"]],
              ],
            ]);
            const projection = analyzeSource(source, 1);
            if (projection.status !== "valid") {
              return false;
            }
            const byId = new Map(projection.nodes.map((n) => [n.id, n]));
            const visible = projection.nodes.filter(
              (n) => n.role !== "operator" && n.role !== "callee"
            );
            const portals = computePortalProjection(
              visible,
              projection.nodes,
              byId
            );
            const dropUids = new Set<string>();
            const grabUids = new Set<string>();
            for (const badges of portals.portalsByNodeId.values()) {
              for (const badge of badges) {
                if (badge.direction === "drop") {
                  dropUids.add(badge.uid);
                } else {
                  grabUids.add(badge.uid);
                }
                if (badge.targetNodeIds.length === 0) {
                  return false;
                }
              }
            }
            if (
              dropUids.size !== grabUids.size ||
              ![...dropUids].every((u) => grabUids.has(u))
            ) {
              return false;
            }
            const totalByLane = SWIMLANE_ORDER.reduce(
              (sum, lane) => sum + portals.swimlaneCounts[lane],
              0
            );
            return (
              portals.links.length >= 2 &&
              portals.links.some((link) => link.name === bindingName) &&
              totalByLane === visible.length &&
              portals.swimlaneCounts.logic > 0 &&
              portals.swimlaneCounts.effect > 0
            );
          }),
        { runs: 30 }
      )
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
  });

  it("swimlane layout separates heterogeneous lanes into distinct horizontal bands with zero coordinate collisions", async () => {
    const result = await Effect.runPromise(
      Arbitrary.checkEffect(
        smallIntArb,
        (n) =>
          Effect.sync(() => {
            const source = JSON.stringify([
              "let",
              [["base", n]],
              [
                "begin",
                ["rel", "r", ["quote", ["int"]]],
                ["fact", "r", "base"],
                ["console/log", "base"],
                [
                  "prove",
                  {
                    cnf: ["quote", [[1], [-1]]],
                    kind: ["quote", "sat"],
                  },
                ],
              ],
            ]);
            const projection = analyzeSource(source, 1);
            const byId = new Map(
              projection.nodes.map((node) => [node.id, node])
            );
            const visible = projection.nodes.filter(
              (node) => node.role !== "operator" && node.role !== "callee"
            );
            const portals = computePortalProjection(
              visible,
              projection.nodes,
              byId
            );
            const layout = computeSwimlanePositions(
              visible,
              {},
              portals.swimlaneByNodeId
            );
            if (Object.keys(layout).length !== visible.length) {
              return false;
            }
            const laneBounds = new Map<
              string,
              { maxY: number; minY: number }
            >();
            const seenCoords = new Set<string>();
            for (const node of visible) {
              const lane = classifyNodeSwimlane(node, byId);
              const pos = layout[node.id];
              if (!pos) {
                return false;
              }
              const coordKey = `${pos.x}:${pos.y}`;
              if (seenCoords.has(coordKey)) {
                return false;
              }
              seenCoords.add(coordKey);
              const existing = laneBounds.get(lane);
              if (existing) {
                existing.minY = Math.min(existing.minY, pos.y);
                existing.maxY = Math.max(existing.maxY, pos.y);
              } else {
                laneBounds.set(lane, { maxY: pos.y, minY: pos.y });
              }
            }
            const orderedBands = SWIMLANE_ORDER.map((lane) =>
              laneBounds.get(lane)
            ).filter(
              (band): band is { maxY: number; minY: number } =>
                band !== undefined
            );
            for (let i = 1; i < orderedBands.length; i += 1) {
              const cur = orderedBands[i];
              const prev = orderedBands[i - 1];
              if (cur && prev && cur.minY <= prev.maxY) {
                return false;
              }
            }
            return true;
          }),
        { runs: 25 }
      )
    );
    expect(Arbitrary.formatCheckFailure(result)).toBeUndefined();
  });
});
