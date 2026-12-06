import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  archZoomRank,
  computeSwimlaneOriginX,
  normalizeArchZoomLevel,
} from "../arch-zoom-kernel.ts";
import {
  computeOwnerSwimlaneLayout,
  type DiffGraphEdge,
  type DiffGraphNode,
  projectArchGraphForZoom,
  unionGraphForDiff,
} from "../graph-layout-ops.ts";

const domainCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 5 }))
);
const servicesPerDomainArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
);

describe("Progressive Architecture Zoom & Owner Swimlanes (Adoption 4)", () => {
  it.prop(
    "projectArchGraphForZoom enforces overview <= services <= full node counts, propagates breaking badges, and stays unionGraphForDiff-stable",
    {
      domainCount: domainCountArb,
      servicesPerDomain: servicesPerDomainArb,
    },
    ({ domainCount, servicesPerDomain }) => {
      const nodes: DiffGraphNode[] = [];
      const edges: DiffGraphEdge[] = [];

      for (let d = 0; d < domainCount; d += 1) {
        const dom = `dom-${d}`;
        for (let s = 0; s < servicesPerDomain; s += 1) {
          const svcId = `svc-${d}-${s}`;
          nodes.push({
            ch: "same",
            group: dom,
            id: svcId,
            kind: "service",
            label: svcId,
            metric: dom,
            subtitle: `team-${d}`,
            tone: "accent",
          });
        }
      }

      // Add a tier-2 message broker node connecting dom-0 -> dom-1 with a breaking contract edge.
      nodes.push({
        ch: "mod",
        group: "dom-0",
        id: "msg-order-created",
        kind: "message",
        label: "OrderCreated",
        metric: "v2",
        subtitle: "team-0",
        tone: "warn",
      });
      edges.push(
        {
          broken: false,
          ch: "same",
          from: "svc-0-0",
          label: "publishes",
          to: "msg-order-created",
          tone: "ok",
        },
        {
          broken: true,
          ch: "mod",
          from: "msg-order-created",
          label: "consumes",
          to: "svc-1-0",
          tone: "error",
        }
      );

      const full = projectArchGraphForZoom(nodes, edges, "full");
      const services = projectArchGraphForZoom(nodes, edges, "services");
      const overview = projectArchGraphForZoom(nodes, edges, "overview");

      expect(archZoomRank(overview.level)).toBeLessThan(
        archZoomRank(services.level)
      );
      expect(archZoomRank(services.level)).toBeLessThan(
        archZoomRank(full.level)
      );
      expect(normalizeArchZoomLevel("SERVICES")).toBe("services");

      expect(overview.nodes.length).toBe(domainCount);
      expect(services.nodes.length).toBe(domainCount * servicesPerDomain);
      expect(full.nodes.length).toBe(nodes.length);
      expect(overview.nodes.length).toBeLessThanOrEqual(services.nodes.length);
      expect(services.nodes.length).toBeLessThan(full.nodes.length);

      // Rolled-up breaking badge preserved in both services and overview projections.
      expect(
        services.edges.some(
          (e) =>
            e.from === "svc-0-0" &&
            e.to === "svc-1-0" &&
            e.broken === true &&
            e.label.includes("BREAKING")
        )
      ).toBe(true);
      expect(
        overview.edges.some(
          (e) =>
            e.from === "domain:dom-0" &&
            e.to === "domain:dom-1" &&
            e.broken === true &&
            e.label.includes("BREAKING")
        )
      ).toBe(true);

      // Deterministic unionGraphForDiff stability at every zoom level.
      const headNodes: DiffGraphNode[] = [
        ...nodes,
        {
          ch: "add",
          group: "dom-1",
          id: "svc-new",
          kind: "service",
          label: "svc-new",
          metric: "dom-1",
          subtitle: "team-1",
          tone: "ok",
        },
      ];
      const baseOv = projectArchGraphForZoom(nodes, edges, "overview");
      const headOv = projectArchGraphForZoom(headNodes, edges, "overview");
      const union = unionGraphForDiff(
        baseOv.nodes,
        baseOv.edges,
        headOv.nodes,
        headOv.edges
      );
      expect(union.nodes.map((n) => n.id)).toEqual(
        baseOv.nodes.map((n) => n.id)
      );
    }
  );

  it.prop(
    "computeOwnerSwimlaneLayout builds strictly non-overlapping swimlanes enclosing every member node",
    {
      domainCount: domainCountArb,
      servicesPerDomain: servicesPerDomainArb,
    },
    ({ domainCount, servicesPerDomain }) => {
      const nodes: DiffGraphNode[] = [];
      const ownerOf: Record<string, string> = {};
      for (let d = 0; d < domainCount; d += 1) {
        for (let s = 0; s < servicesPerDomain; s += 1) {
          const id = `svc-${d}-${s}`;
          ownerOf[id] = `team-${d}`;
          nodes.push({
            group: `dom-${d}`,
            id,
            kind: "service",
            label: id,
            metric: "",
            subtitle: `team-${d}`,
            tone: "accent",
          });
        }
      }
      const layout = computeOwnerSwimlaneLayout(nodes, [], {
        mode: "owner",
        ownerOf,
      });

      expect(layout.swimlanes.length).toBe(domainCount);
      for (let i = 0; i < layout.swimlanes.length - 1; i += 1) {
        const cur = layout.swimlanes[i];
        const next = layout.swimlanes[i + 1];
        expect(cur).toBeDefined();
        expect(next).toBeDefined();
        if (cur !== undefined && next !== undefined) {
          expect(cur.x + cur.w).toBeLessThanOrEqual(next.x);
          expect(computeSwimlaneOriginX(cur.laneIndex, cur.w, 36)).toBeLessThan(
            computeSwimlaneOriginX(next.laneIndex, next.w, 36)
          );
        }
      }

      // Every node box sits strictly inside its swimlane bounding box.
      for (const lane of layout.swimlanes) {
        for (const mid of lane.memberIds) {
          const box = layout.positions.get(mid);
          expect(box).toBeDefined();
          if (box !== undefined) {
            expect(box.x - box.w / 2).toBeGreaterThanOrEqual(lane.x);
            expect(box.x + box.w / 2).toBeLessThanOrEqual(lane.x + lane.w);
            expect(box.y - box.h / 2).toBeGreaterThanOrEqual(lane.y);
            expect(box.y + box.h / 2).toBeLessThanOrEqual(lane.y + lane.h);
          }
        }
      }
    }
  );
});
