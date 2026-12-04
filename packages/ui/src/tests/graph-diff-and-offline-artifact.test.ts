/**
 * Property-based tests for Wave 3 `@lionlang/ui`:
 * - Verified graph-layout-kernel properties (clamp, external bundling threshold, opacity, strokeDashoffset)
 * - Zero-movement Before/After union diff graph layout across scrubber progress 0..1
 * - Identical external bundling, minimal dotted-suffix label shortening, barycenter ordering, and group regions
 * - 100% offline standalone HTML artifacts (zero external font/script requests) & #deflate-raw viewer escaping
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  buildHostedFragmentViewerHtml,
  buildPublicArtifactHtml,
  buildStaticGraphArtifactHtml,
  exceedsShareUrlBudget,
  isShareableFormatVersion,
  isValidShareWord,
  SHARE_LINK_FORMAT,
  SHARE_LINK_MAX_BYTES,
} from "../artifact.ts";
import {
  extractGraphGeometryScene,
  type GeometryScene,
  verifyGeometryScene,
} from "../geometry-scene.ts";
import {
  boxesDisjoint,
  boxInsideViewport,
  clampDiffProgress,
  computeNestedGroupHeaderPad,
  diffEdgeStrokeDashoffset,
  diffNodeOpacity,
  GROUP_HEADER_HEIGHT,
  shouldBundleExternalCount,
} from "../graph-layout-kernel.ts";
import {
  barycenterOrderLayer,
  bundleIdenticalExternals,
  computeGroupRegions,
  type DiffGraphEdge,
  type DiffGraphNode,
  fitLayoutToViewport,
  shortenDottedLabels,
  unionGraphForDiff,
} from "../graph-layout-ops.ts";
import { lowerUiToVNode } from "../lower-ui.ts";
import { computeGraphLayout } from "../render-rich.ts";
import type { UiNode } from "../types.ts";
import { vnodeToHtml } from "../vdom.ts";

const OPTIONS = { arbitrary: { runs: 60 } };
const EXTERNAL_TAG_RE = /<(link|script)[^>]+https?:\/\//i;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const element = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (i) => items[i] as A);

const identArb = Arbitrary.map(
  Arbitrary.array(int(0, 25), { maxLength: 7, minLength: 3 }),
  (codes) => codes.map((c) => String.fromCharCode(97 + c)).join("")
);

describe("@lionlang/ui graph-layout-kernel & zero-movement diff graph", () => {
  it.prop(
    "kernel clamp, bundling threshold, opacity, and strokeDashoffset invariants hold universally",
    {
      ch: element(["same", "add", "del", "mod"]),
      count: int(0, 12),
      pathLen: int(0, 1000),
      rawProgress: int(-50, 150),
      threshold: int(1, 6),
    },
    ({ ch, count, pathLen, rawProgress, threshold }) => {
      const p = rawProgress / 100;
      const clamped = clampDiffProgress(p);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(1);

      expect(shouldBundleExternalCount(count, threshold)).toBe(
        threshold >= 2 && count >= threshold
      );

      const op = diffNodeOpacity(ch, p);
      expect(op).toBeGreaterThanOrEqual(0);
      expect(op).toBeLessThanOrEqual(1);
      if (ch === "same") {
        expect(op).toBe(1);
      }

      const offset = diffEdgeStrokeDashoffset(ch, pathLen, p);
      expect(offset).toBeGreaterThanOrEqual(0);
      if (ch !== "add" || clamped === 1) {
        expect(offset).toBe(0);
      } else {
        expect(offset).toBeCloseTo(pathLen * (1 - clamped), 6);
      }
    },
    OPTIONS
  );

  it.prop(
    "lowerGraph keeps identical node (x, y) coordinates at progress 0, 0.5, and 1 while scrubbing opacity and stroke-dashoffset",
    {
      addedSvc: identArb,
      baseSvc: identArb,
      removedSvc: identArb,
    },
    ({ addedSvc, baseSvc, removedSvc }) => {
      const idBase = `base_${baseSvc}`;
      const idRem = `rem_${removedSvc}`;
      const idAdd = `add_${addedSvc}`;
      const makeUiGraph = (diffProgress: number): UiNode => ({
        $ui: "graph",
        children: [],
        props: {
          afterEdges: [
            { broken: true, from: idBase, label: "publish", to: idAdd },
          ],
          afterNodes: [
            { group: "core", id: idBase, label: `com.acme.${idBase}` },
            { group: "core", id: idAdd, label: `com.acme.${idAdd}` },
          ],
          beforeEdges: [{ from: idBase, label: "legacy", to: idRem }],
          beforeNodes: [
            { group: "core", id: idBase, label: `com.acme.${idBase}` },
            { group: "core", id: idRem, label: `com.acme.${idRem}` },
          ],
          diffProgress,
          title: "Arch Diff",
        },
      });

      const extractTransforms = (html: string): Record<string, string> => {
        const map: Record<string, string> = {};
        const re =
          /data-node-id="([^"]+)"[^>]*transform="(translate\([^)]+\))"/g;
        let m = re.exec(html);
        while (m !== null) {
          map[m[1] as string] = m[2] as string;
          m = re.exec(html);
        }
        return map;
      };

      const html0 = vnodeToHtml(lowerUiToVNode(makeUiGraph(0)));
      const htmlMid = vnodeToHtml(lowerUiToVNode(makeUiGraph(0.5)));
      const html1 = vnodeToHtml(lowerUiToVNode(makeUiGraph(1)));

      const pos0 = extractTransforms(html0);
      const posMid = extractTransforms(htmlMid);
      const pos1 = extractTransforms(html1);

      // Strictly zero layout movement across Before -> Mid -> After
      expect(Object.keys(pos0).sort()).toEqual([idAdd, idBase, idRem].sort());
      expect(pos0).toEqual(posMid);
      expect(pos0).toEqual(pos1);

      // Group region box, scrubber, rule violation badge, and stroke-dashoffset present
      expect(html1).toContain("lion-ui-graph-group-region");
      expect(html1).toContain("lion-ui-graph-scrubber");
      expect(html1).toContain("! rule");
      expect(html0).toContain("stroke-dashoffset=");
      expect(html1).toContain('stroke-dashoffset="0"');
    },
    OPTIONS
  );

  it.prop(
    "bundleIdenticalExternals collapses >= 3 identical unchanged externals while preserving changed externals",
    {
      extCount: int(1, 6),
      hub: identArb,
    },
    ({ extCount, hub }) => {
      const nodes: DiffGraphNode[] = [
        {
          ch: "same",
          group: "core",
          id: hub,
          kind: "service",
          label: hub,
          metric: "",
          subtitle: "",
          tone: "",
        },
        {
          ch: "add",
          group: "",
          id: "added_ext",
          kind: "external",
          label: "NewExternal",
          metric: "",
          subtitle: "",
          tone: "ok",
        },
      ];
      const edges: DiffGraphEdge[] = [
        { ch: "add", from: hub, label: "call", to: "added_ext", tone: "ok" },
      ];
      for (let i = 0; i < extCount; i += 1) {
        const eid = `ext_${i}`;
        nodes.push({
          ch: "same",
          group: "",
          id: eid,
          kind: "external",
          label: `Ext${i}`,
          metric: "",
          subtitle: "",
          tone: "",
        });
        edges.push({ ch: "same", from: hub, label: "call", to: eid, tone: "" });
      }

      const res = bundleIdenticalExternals(nodes, edges, 3);
      // Changed external is NEVER bundled
      expect(res.nodes.some((n) => n.id === "added_ext")).toBe(true);
      if (extCount >= 3) {
        expect(
          res.nodes.some((n) => n.label === `${extCount} outside systems`)
        ).toBe(true);
        expect(res.nodes.length).toBe(3); // hub + added_ext + 1 bundle
      } else {
        expect(res.nodes.length).toBe(2 + extCount);
      }
    },
    OPTIONS
  );

  it.prop(
    "shortenDottedLabels produces unique shortened labels and computeGroupRegions encloses nested groups while omitting overlapping ones",
    {
      domainA: identArb,
      domainB: identArb,
      leaf: identArb,
    },
    ({ domainA, domainB, leaf }) => {
      const dA = `a_${domainA}`;
      const dB = `b_${domainB}`;
      const nodes: DiffGraphNode[] = [
        {
          group: "sub",
          id: "n1",
          label: `com.acme.${dA}.${leaf}`,
          metric: "",
          subtitle: "",
          tone: "",
        },
        {
          group: "sub",
          id: "n2",
          label: `com.acme.${dB}.${leaf}`,
          metric: "",
          subtitle: "",
          tone: "",
        },
        {
          group: "overlapA",
          groups: ["overlapA", "overlapB"],
          id: "n3",
          label: `com.acme.${dA}.UniqueSvc`,
          metric: "",
          subtitle: "",
          tone: "",
        },
      ];
      const shortened = shortenDottedLabels(nodes);
      const labels = shortened.map((n) => n.label);
      // All shortened labels are unique
      expect(new Set(labels).size).toBe(labels.length);
      // Unique leaf shortens to 1 segment; colliding leaf retains 2 segments
      expect(shortened[2]?.label).toBe("UniqueSvc");
      expect(shortened[0]?.label).toBe(`${dA}.${leaf}`);
      expect(shortened[1]?.label).toBe(`${dB}.${leaf}`);
      expect(shortened[0]?.fullLabel).toBe(`com.acme.${dA}.${leaf}`);

      const parents = new Map<string, string>([["sub", "root"]]);
      const layout = computeGraphLayout(
        shortened,
        [{ from: "n1", label: "call", to: "n2", tone: "" }],
        "layered",
        640,
        240,
        parents
      );
      const regions = computeGroupRegions(shortened, layout.positions, parents);
      const rootReg = regions.find((r) => r.id === "root");
      const subReg = regions.find((r) => r.id === "sub");
      expect(rootReg).toBeDefined();
      expect(subReg).toBeDefined();
      // Non-hierarchical overlapping groups are gracefully omitted
      expect(regions.some((r) => r.id === "overlapA")).toBe(false);
      expect(regions.some((r) => r.id === "overlapB")).toBe(false);

      // Union diff & barycenter ordering are deterministic
      const union = unionGraphForDiff(
        shortened.slice(0, 1),
        [],
        shortened.slice(0, 2),
        [{ from: "n1", label: "call", to: "n2", tone: "" }]
      );
      expect(union.nodes.find((n) => n.id === "n2")?.ch).toBe("add");
      const ordered = barycenterOrderLayer(
        shortened,
        [{ from: "n1", label: "call", to: "n2", tone: "" }],
        new Map([["n1", 0]])
      );
      expect(ordered.length).toBe(shortened.length);
    },
    OPTIONS
  );
});

describe("@lionlang/ui 100% offline artifacts & zero-server #deflate-raw viewer", () => {
  it.prop(
    "buildPublicArtifactHtml and buildStaticGraphArtifactHtml emit zero external Google Fonts or CDN links and escape payloads",
    {
      desc: identArb,
      title: identArb,
    },
    ({ desc, title }) => {
      const pubHtml = buildPublicArtifactHtml({
        description: `${desc} <script>bad()</script>`,
        inlineRuntimeJs: "console.log('offline');",
        program: ["ui/text", `${title}</script>`],
        title: `${title} <img onerror=1>`,
      });
      expect(pubHtml).not.toContain("fonts.googleapis.com");
      expect(pubHtml).not.toContain("fonts.gstatic.com");
      expect(pubHtml).not.toMatch(EXTERNAL_TAG_RE);
      expect(pubHtml).not.toContain("<img onerror=1>");
      expect(pubHtml).toContain("\\u003c/script\\u003e");

      const staticViewerBundle = readFileSync(
        resolve(import.meta.dirname, "../../dist/static-viewer.js"),
        "utf8"
      );
      expect(staticViewerBundle).toContain("DecompressionStream");
      expect(staticViewerBundle).not.toContain("innerHTML");

      const staticHtml = buildStaticGraphArtifactHtml({
        inlineViewerJs: staticViewerBundle,
        payload: {
          edges: [],
          nodes: [{ ch: "add", id: title, kind: "service", label: title }],
          title: `${title}</script>`,
        },
        title,
      });
      expect(staticHtml).not.toContain("fonts.googleapis.com");
      expect(staticHtml).not.toMatch(EXTERNAL_TAG_RE);
      expect(staticHtml).toContain("DecompressionStream");
      expect(staticHtml).toContain("\\u003c/script\\u003e");
      expect(staticHtml).not.toContain("innerHTML");

      const hostedHtml = buildHostedFragmentViewerHtml({
        inlineViewerJs: staticViewerBundle,
        title,
      });
      expect(hostedHtml).toContain("DecompressionStream");
      expect(hostedHtml).not.toContain("innerHTML");

      // Single-source share contract re-exported from @lionlang/ui/artifact
      expect(SHARE_LINK_FORMAT).toBe(1);
      expect(isShareableFormatVersion(1)).toBe(true);
      expect(isShareableFormatVersion(2)).toBe(false);
      expect(isValidShareWord("kind", "service")).toBe(true);
      expect(isValidShareWord("kind", "bad<script>")).toBe(false);
      expect(isValidShareWord("ch", "add")).toBe(true);
      expect(isValidShareWord("presence", "built")).toBe(true);
      expect(isValidShareWord("unknown", "service")).toBe(false);
      expect(exceedsShareUrlBudget(SHARE_LINK_MAX_BYTES)).toBe(false);
      expect(exceedsShareUrlBudget(SHARE_LINK_MAX_BYTES + 1)).toBe(true);
    },
    OPTIONS
  );
});

describe("@lionlang/ui universal GeometryScene verifier & nested group header clearance", () => {
  it.prop(
    "computeNestedGroupHeaderPad guarantees strict parent/child header band separation across arbitrary nesting depth 1..5 and verifyGeometryScene passes with 0 violations on laid-out nested graphs",
    {
      leafA: identArb,
      leafB: identArb,
      nestingDepth: int(2, 5),
    },
    ({ leafA, leafB, nestingDepth }) => {
      // Kernel clearance invariant across depths 0..nestingDepth-1
      const maxD = nestingDepth - 1;
      for (let d = 0; d < maxD; d += 1) {
        const parentPad = computeNestedGroupHeaderPad(d, maxD);
        const childPad = computeNestedGroupHeaderPad(d + 1, maxD);
        expect(parentPad - childPad).toBeGreaterThanOrEqual(
          GROUP_HEADER_HEIGHT
        );
      }

      // Build an arbitrarily deep nested group chain g0 -> g1 -> ... -> g_{k-1}
      const groupParents = new Map<string, string>();
      for (let d = 1; d < nestingDepth; d += 1) {
        groupParents.set(`grp_${d}`, `grp_${d - 1}`);
      }
      const deepestGroup = `grp_${nestingDepth - 1}`;
      const idA = `svc_a_${leafA}`;
      const idB = `svc_b_${leafB}`;
      const nodes: DiffGraphNode[] = [
        {
          ch: "same",
          group: deepestGroup,
          id: idA,
          kind: "service",
          label: `com.acme.${idA}`,
          metric: "",
          subtitle: "service",
          tone: "",
        },
        {
          ch: "add",
          group: deepestGroup,
          id: idB,
          kind: "service",
          label: `com.acme.${idB}`,
          metric: "",
          subtitle: "service",
          tone: "ok",
        },
      ];
      const edges: DiffGraphEdge[] = [
        {
          broken: true,
          ch: "add",
          from: idA,
          label: "call",
          to: idB,
          tone: "error",
        },
      ];
      const layout = computeGraphLayout(
        nodes,
        edges,
        "layered",
        720,
        240,
        groupParents
      );
      const scene = extractGraphGeometryScene(nodes, edges, layout);
      const res = verifyGeometryScene(scene);
      expect(res.violations).toEqual([]);
      expect(res.ok).toBe(true);
    },
    OPTIONS
  );

  it.prop(
    "verifyGeometryScene catches node-overlap, text-overlap, badge-node-overlap, group-header-clearance, and viewport-clip injections",
    {
      offset: int(0, 20),
      x: int(40, 200),
      y: int(40, 140),
    },
    ({ offset, x, y }) => {
      // Kernel box predicates agree with geometry
      expect(boxesDisjoint(x, y, 60, 40, x + 60, y, 60, 40)).toBe(true);
      expect(boxesDisjoint(x, y, 60, 40, x + 30, y + 10, 60, 40)).toBe(false);
      expect(boxInsideViewport(x, y, 60, 40, x + 60, y + 40)).toBe(true);
      expect(boxInsideViewport(-1, y, 60, 40, 400, 300)).toBe(false);

      // fitLayoutToViewport rescues negative coordinates into valid viewport bounds
      const rawPos = new Map([
        ["a", { h: 40, id: "a", rank: 0, w: 80, x: 20, y: 10 }],
      ]);
      const rawReg = [
        {
          depth: 0,
          h: 120,
          id: "g",
          label: "g",
          parent: "",
          w: 140,
          x: -30,
          y: -40,
        },
      ];
      const fitted = fitLayoutToViewport(rawPos, rawReg, 300, 200);
      expect(fitted.groupRegions[0]?.x).toBeGreaterThanOrEqual(16);
      expect(fitted.groupRegions[0]?.y).toBeGreaterThanOrEqual(16);

      // Synthetic broken scene hitting all 5 violation classes
      const brokenScene: GeometryScene = {
        badges: [
          { h: 16, id: "badge:1", kind: "badge", w: 48, x: x + 10, y: y + 10 },
        ],
        edgeLabels: [],
        groupHeaders: [
          { h: 16, id: "header:p", kind: "group-header", w: 80, x, y: y - 10 },
          {
            h: 16,
            id: "header:c",
            kind: "group-header",
            w: 80,
            x: x + offset,
            y: y - 6,
          },
        ],
        groupRegions: [
          { h: 120, id: "p", kind: "group-region", w: 200, x: -5, y: y - 10 },
          {
            h: 90,
            id: "c",
            kind: "group-region",
            parent: "p",
            w: 180,
            x: 10,
            y: y - 4,
          },
          { h: 80, id: "peer", kind: "group-region", w: 120, x: 30, y },
        ],
        nodes: [
          { h: 40, id: "n1", kind: "node", w: 100, x, y },
          { h: 40, id: "n2", kind: "node", w: 100, x: x + 20, y: y + 10 },
        ],
        viewportHeight: 300,
        viewportWidth: 400,
      };
      const report = verifyGeometryScene(brokenScene);
      expect(report.ok).toBe(false);
      const kinds = new Set(report.violations.map((v) => v.kind));
      expect(kinds.has("node-overlap")).toBe(true);
      expect(kinds.has("text-overlap")).toBe(true);
      expect(kinds.has("badge-node-overlap")).toBe(true);
      expect(kinds.has("group-header-clearance")).toBe(true);
      expect(kinds.has("group-region-overlap")).toBe(true);
      expect(kinds.has("viewport-clip")).toBe(true);
    },
    OPTIONS
  );
});
