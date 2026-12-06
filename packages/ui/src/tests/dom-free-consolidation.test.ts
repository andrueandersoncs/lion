import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { compileToHtml, compileToReact } from "../compile.ts";
import { layoutGraph, layoutViewerGraph } from "../geometry-scene.ts";
import {
  decodeHtmlEntities,
  escapeHtml,
  escapeHtmlAttr,
  escapeInlineScript,
  escapeScriptJson,
  escapeScriptPayload,
  slugifyHeading,
  vnodeToHtml,
} from "../html.ts";
import { inspectProofCertificate } from "../proof-inspect.ts";
import {
  buildShareEnvelopeJson,
  extractShareFragmentPayload,
  formatShareUrl,
  fromBase64Url,
  toBase64Url,
  validateShareEnvelope,
  validSharePayloadWords,
} from "../share-codec.ts";
import { UI_KINDS, type UiKind } from "../types.ts";
import { h, vnodeToHtml as vdomVnodeToHtml } from "../vdom.ts";
import {
  DEFAULT_LION_UI_BUDGETS,
  DEFAULT_LION_UI_DESIGN,
  DEFAULT_LION_UI_MOTION,
  DEFAULT_LION_UI_TOKENS,
} from "../verify.ts";
import { createViewportController } from "../viewport-controller.ts";
import {
  boxContainsBox,
  clampZoom,
  computeFitScale,
  rectsIntersect,
  screenToWorldCoord,
  worldToScreenCoord,
  zoomPanAroundAnchor,
} from "../viewport-kernel.ts";
import {
  classifyWorkerRpcKind,
  describeWorkerError,
  formatLionJson,
  formatLionValue,
} from "../worker-rpc.ts";

const SLUG_RE = /^[a-z0-9-]*$/;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const elementOf = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(intBetween(0, items.length - 1), (i) => items[i] as A);

const htmlTextArb = Arbitrary.map(
  Arbitrary.array(
    elementOf([
      "a",
      "B",
      "0",
      " ",
      "&",
      "<",
      ">",
      '"',
      "'",
      "/",
      "-",
      "script",
      "alert(1)",
    ] as const),
    { maxLength: 14, minLength: 0 }
  ),
  (parts) => parts.join("")
);

describe("DOM-free @lionlang/ui/html single source of truth", () => {
  it.prop(
    "escapeHtml neutralizes all 5 HTML metacharacters and round-trips exactly through decodeHtmlEntities",
    { text: htmlTextArb },
    ({ text }) => {
      const escaped = escapeHtml(text);
      expect(escaped).not.toContain("<");
      expect(escaped).not.toContain(">");
      expect(escaped).not.toContain('"');
      expect(escaped).not.toContain("'");
      expect(escapeHtmlAttr(text)).toBe(escaped);
      expect(decodeHtmlEntities(escaped)).toBe(text);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "escapeScriptJson and escapeInlineScript neutralize script-tag breakouts while preserving JSON round-trip",
    { payload: htmlTextArb, n: intBetween(-500, 500) },
    ({ payload, n }) => {
      const obj = { nested: "</script><script>alert(1)</script>", n, payload };
      const encoded = escapeScriptJson(obj);
      expect(encoded).not.toContain("<");
      expect(encoded).not.toContain(">");
      expect(escapeScriptPayload(JSON.stringify(obj))).toBe(encoded);
      expect(JSON.parse(encoded)).toEqual(obj);

      const inline = `const s = "${payload}</SCRIPT></script>";`;
      const safeInline = escapeInlineScript(inline);
      expect(safeInline.toLowerCase()).not.toContain("</script");
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "slugifyHeading is lowercase ASCII, hyphen-trimmed, and idempotent",
    { raw: htmlTextArb },
    ({ raw }) => {
      const s = slugifyHeading(raw);
      expect(s).toMatch(SLUG_RE);
      expect(s.startsWith("-")).toBe(false);
      expect(s.endsWith("-")).toBe(false);
      expect(slugifyHeading(s)).toBe(s);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "DOM-free vnodeToHtml matches @lionlang/ui/vdom re-export identically and escapes attributes/text",
    { title: htmlTextArb, cls: htmlTextArb },
    ({ title, cls }) => {
      const tree = h("section", { attrs: { title }, className: cls }, title);
      const a = vnodeToHtml(tree);
      const b = vdomVnodeToHtml(tree);
      expect(a).toBe(b);
      expect(a).not.toContain("<script>");
    },
    { arbitrary: { runs: 30 } }
  );
});

describe("@lionlang/ui/viewport-kernel & viewport-controller properties and TLA+ model", () => {
  it.prop(
    "coordinate transforms invert exactly and zoomPanAroundAnchor preserves anchor world point",
    {
      anchor: intBetween(-400, 400),
      factorNum: intBetween(50, 200),
      pan: intBetween(-500, 500),
      world: intBetween(-500, 500),
      zoomNum: intBetween(25, 250),
    },
    ({ anchor, factorNum, pan, world, zoomNum }) => {
      const zoom = zoomNum / 100;
      const nextZoom = clampZoom((zoom * factorNum) / 100, 0.25, 2.5);
      const screen = worldToScreenCoord(world, pan, zoom);
      expect(screenToWorldCoord(screen, pan, zoom)).toBeCloseTo(world, 8);

      const worldAtAnchorBefore = screenToWorldCoord(anchor, pan, zoom);
      const nextPan = zoomPanAroundAnchor(pan, zoom, nextZoom, anchor);
      const worldAtAnchorAfter = screenToWorldCoord(anchor, nextPan, nextZoom);
      expect(worldAtAnchorAfter).toBeCloseTo(worldAtAnchorBefore, 8);
    },
    { arbitrary: { runs: 60 } }
  );

  it.prop(
    "createViewportController enforces zoom bounds, exact drag delta, anchor zoom, fitContent, and reset",
    {
      anchorX: intBetween(0, 800),
      anchorY: intBetween(0, 600),
      dx: intBetween(-300, 300),
      dy: intBetween(-300, 300),
      factorNum: intBetween(50, 220),
      initX: intBetween(-100, 100),
      initY: intBetween(-100, 100),
    },
    ({ anchorX, anchorY, dx, dy, factorNum, initX, initY }) => {
      const ctrl = createViewportController({
        initialPanX: initX,
        initialPanY: initY,
        initialZoom: 1,
        maxZoom: 2.5,
        minZoom: 0.25,
      });

      const beforeWorld = ctrl.screenToWorld(anchorX, anchorY);
      const zoomed = ctrl.zoomBy(factorNum / 100, anchorX, anchorY);
      expect(zoomed.zoom).toBeGreaterThanOrEqual(0.25);
      expect(zoomed.zoom).toBeLessThanOrEqual(2.5);
      const afterWorld = ctrl.screenToWorld(anchorX, anchorY);
      expect(afterWorld.x).toBeCloseTo(beforeWorld.x, 7);
      expect(afterWorld.y).toBeCloseTo(beforeWorld.y, 7);

      const preDrag = ctrl.getState();
      ctrl.startDrag(100, 100);
      expect(ctrl.getState().dragging).toBe(true);
      expect(ctrl.moveDrag(100 + dx, 100 + dy)).toBe(true);
      expect(ctrl.getState().panX).toBeCloseTo(preDrag.panX + dx, 7);
      expect(ctrl.getState().panY).toBeCloseTo(preDrag.panY + dy, 7);
      expect(ctrl.endDrag()).toBe(true);
      expect(ctrl.getState().dragging).toBe(false);
      expect(ctrl.cssTransform()).toContain("translate(");

      const fit = ctrl.fitContent(1200, 800, 600, 400, {
        maxScale: 1.2,
        minScale: 0.3,
      });
      expect(fit.zoom).toBeCloseTo(
        computeFitScale(1200, 800, 600, 400, 0.3, 1.2),
        8
      );

      const reset = ctrl.reset();
      expect(reset).toEqual({
        dragging: false,
        panX: initX,
        panY: initY,
        zoom: 1,
      });
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "rectsIntersect and boxContainsBox satisfy reflexivity and monotonicity",
    {
      x: intBetween(-200, 200),
      y: intBetween(-200, 200),
      w: intBetween(0, 200),
      hVal: intBetween(0, 200),
      pad: intBetween(0, 40),
    },
    ({ x, y, w, hVal, pad }) => {
      expect(rectsIntersect(x, y, w, hVal, x, y, w, hVal)).toBe(true);
      expect(boxContainsBox(x, y, w, hVal, x, y, w, hVal)).toBe(true);
      expect(
        boxContainsBox(
          x - pad,
          y - pad,
          w + pad * 2,
          hVal + pad * 2,
          x,
          y,
          w,
          hVal
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "TLA+ behavioral model of viewport pan/zoom/drag protocol passes proof/invariant, catches injected zoom-overflow bug via proof/bmc, passes proof/liveness under wf, and proves proof/refines",
    { maxZoomTicks: intBetween(4, 7), minZoomTicks: intBetween(1, 2) },
    ({ maxZoomTicks, minZoomTicks }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          [
            "define",
            "safetyInv",
            [
              "lambda",
              ["s"],
              [
                "and",
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s", "dragging"],
                  0,
                ],
                [
                  "number/lessThanOrEqualTo",
                  ["object/get", "s", "dragging"],
                  1,
                ],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s", "zoom"],
                  minZoomTicks,
                ],
                [
                  "number/lessThanOrEqualTo",
                  ["object/get", "s", "zoom"],
                  maxZoomTicks,
                ],
              ],
            ],
          ],
          [
            "define",
            "invRes",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "dragging"], 0],
                    ["=", ["object/get", "s", "zoom"], minZoomTicks],
                  ],
                ],
                invariant: "safetyInv",
                next: [
                  "lambda",
                  ["s", "n"],
                  [
                    "or",
                    // StartDrag
                    [
                      "and",
                      ["=", ["object/get", "s", "dragging"], 0],
                      ["=", ["object/get", "n", "dragging"], 1],
                      [
                        "=",
                        ["object/get", "n", "zoom"],
                        ["object/get", "s", "zoom"],
                      ],
                    ],
                    // EndDrag
                    [
                      "and",
                      ["=", ["object/get", "s", "dragging"], 1],
                      ["=", ["object/get", "n", "dragging"], 0],
                      [
                        "=",
                        ["object/get", "n", "zoom"],
                        ["object/get", "s", "zoom"],
                      ],
                    ],
                    // Clamped ZoomIn
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", "zoom"],
                        maxZoomTicks,
                      ],
                      [
                        "=",
                        ["object/get", "n", "dragging"],
                        ["object/get", "s", "dragging"],
                      ],
                      [
                        "=",
                        ["object/get", "n", "zoom"],
                        ["number/add", ["object/get", "s", "zoom"], 1],
                      ],
                    ],
                    // Clamped ZoomOut
                    [
                      "and",
                      [
                        "number/greaterThan",
                        ["object/get", "s", "zoom"],
                        minZoomTicks,
                      ],
                      [
                        "=",
                        ["object/get", "n", "dragging"],
                        ["object/get", "s", "dragging"],
                      ],
                      [
                        "=",
                        ["object/get", "n", "zoom"],
                        ["number/subtract", ["object/get", "s", "zoom"], 1],
                      ],
                    ],
                    // Reset
                    [
                      "and",
                      ["=", ["object/get", "n", "dragging"], 0],
                      ["=", ["object/get", "n", "zoom"], minZoomTicks],
                    ],
                  ],
                ],
                vars: { dragging: "value/integer?", zoom: "value/integer?" },
              },
            ],
          ],
          ["define", "invValid", ["proof/valid?", "invRes"]],
          // Injected bug: ZoomInBuggy omits upper-bound clamp so proof/bmc synthesizes a concrete counterexample
          [
            "define",
            "bmcBugRes",
            [
              "proof/bmc",
              {
                depth: 2,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "dragging"], 0],
                    ["=", ["object/get", "s", "zoom"], maxZoomTicks],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "n"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "n", "dragging"],
                      ["object/get", "s", "dragging"],
                    ],
                    [
                      "=",
                      ["object/get", "n", "zoom"],
                      ["number/add", ["object/get", "s", "zoom"], 2],
                    ],
                  ],
                ],
                property: "safetyInv",
                vars: { dragging: "value/integer?", zoom: "value/integer?" },
              },
            ],
          ],
          // Liveness: under Weak Fairness (wf) on EndDrag, dragging (1) always leads back to idle (0)
          [
            "define",
            "dragStep",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "s"],
                [["and", ["=", "act", "endDrag"], ["=", "s", 1]], 0],
                [["and", ["=", "act", "startDrag"], ["=", "s", 0]], 1],
                ["else", "s"],
              ],
            ],
          ],
          [
            "define",
            "liveRes",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "startDrag", "endDrag"],
                init: ["array/make", 1],
                p: 1,
                q: 0,
                step: "dragStep",
                wf: ["array/make", "endDrag"],
              },
            ],
          ],
          ["define", "liveValid", ["proof/valid?", "liveRes"]],
          // Stuttering-invariant refinement from concrete { dragging, zoom } to abstract dragging phase
          [
            "define",
            "refRes",
            [
              "proof/refines",
              {
                abstract: {
                  actions: ["quote", ["startDrag", "endDrag"]],
                  init: ["quote", [0]],
                  step: [
                    "lambda",
                    ["s", "a"],
                    [
                      "cond",
                      [["and", ["=", "a", "startDrag"], ["=", "s", 0]], 1],
                      [["and", ["=", "a", "endDrag"], ["=", "s", 1]], 0],
                      ["else", "s"],
                    ],
                  ],
                },
                concrete: {
                  actions: ["quote", ["startDrag", "endDrag", "zoomTick"]],
                  init: ["array/make", { dragging: 0, zoom: minZoomTicks }],
                  step: [
                    "lambda",
                    ["s", "a"],
                    [
                      "cond",
                      [
                        [
                          "and",
                          ["=", "a", "startDrag"],
                          ["=", ["object/get", "s", "dragging"], 0],
                        ],
                        { dragging: 1, zoom: ["object/get", "s", "zoom"] },
                      ],
                      [
                        [
                          "and",
                          ["=", "a", "endDrag"],
                          ["=", ["object/get", "s", "dragging"], 1],
                        ],
                        { dragging: 0, zoom: ["object/get", "s", "zoom"] },
                      ],
                      [
                        ["=", "a", "zoomTick"],
                        {
                          dragging: ["object/get", "s", "dragging"],
                          zoom: [
                            "cond",
                            [
                              [
                                "number/lessThan",
                                ["object/get", "s", "zoom"],
                                maxZoomTicks,
                              ],
                              ["number/add", ["object/get", "s", "zoom"], 1],
                            ],
                            ["else", ["object/get", "s", "zoom"]],
                          ],
                        },
                      ],
                      ["else", "s"],
                    ],
                  ],
                },
                map: ["lambda", ["s"], ["object/get", "s", "dragging"]],
              },
            ],
          ],
          ["define", "refValid", ["proof/valid?", "refRes"]],
          {
            bmcCaughtBug: ["=", ["object/get", "bmcBugRes", "proved"], false],
            invProved: ["object/get", "invRes", "proved"],
            invValid: "invValid",
            liveHolds: ["object/get", "liveRes", "holds"],
            liveValid: "liveValid",
            refProved: ["object/get", "refRes", "refines"],
            refValid: "refValid",
          },
        ];
        const res = (yield* run(program as never, stdlib)) as Record<
          string,
          boolean
        >;
        expect(res.invProved).toBe(true);
        expect(res.invValid).toBe(true);
        expect(res.bmcCaughtBug).toBe(true);
        expect(res.liveHolds).toBe(true);
        expect(res.liveValid).toBe(true);
        expect(res.refProved).toBe(true);
        expect(res.refValid).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );
});

describe("Unified layoutGraph and VDOM-backed compileToHtml / compileToReact across UI_KINDS", () => {
  it.prop(
    "layoutGraph(viewer) matches layoutViewerGraph identically and supports layered, grid, and radial modes",
    {
      nodeCount: intBetween(2, 6),
      mode: elementOf(["layered", "grid", "radial", "viewer"] as const),
    },
    ({ nodeCount, mode }) => {
      const nodes = Array.from({ length: nodeCount }, (_, i) => ({
        ch: "same",
        group: i % 2 === 0 ? "g-a" : "g-b",
        id: `n-${i}`,
        kind: "service",
        label: `Service ${i}`,
        metric: "",
        subtitle: "svc",
        tone: "",
      }));
      const edges = Array.from({ length: nodeCount - 1 }, (_, i) => ({
        broken: false,
        ch: "same",
        from: `n-${i}`,
        label: "call",
        to: `n-${i + 1}`,
        tone: "",
      }));
      const parents = new Map<string, string>();
      const laid = layoutGraph(nodes, edges, {
        groupParents: parents,
        layout: mode,
      });
      expect(laid.positions.size).toBe(nodeCount);
      expect(laid.width).toBeGreaterThan(0);
      expect(laid.height).toBeGreaterThan(0);
      if (mode === "viewer") {
        const direct = layoutViewerGraph(nodes, edges, parents);
        expect(laid.width).toBe(direct.width);
        expect(laid.height).toBe(direct.height);
        expect(laid.positions.size).toBe(direct.pos.size);
      }
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "compileToHtml and compileToReact render rich UI_KINDS via VDOM IR beyond the legacy 15 kinds",
    {
      richKind: elementOf([
        "table",
        "kv",
        "list",
        "badge",
        "progress",
        "code",
        "timeline",
        "diff",
        "proof",
        "why",
        "tabs",
        "accordion",
        "hero",
        "divider",
      ] as const satisfies readonly UiKind[]),
    },
    ({ richKind }) =>
      Effect.gen(function* () {
        expect(UI_KINDS.length).toBeGreaterThanOrEqual(47);
        const richPropsByKind: Record<string, Record<string, unknown>> = {
          accordion: { items: [{ body: "Details", title: "Item" }] },
          badge: { tone: "ok" },
          code: { code: '["number/add", 1, 2]', lang: "json" },
          diff: { added: ["a"], removed: ["b"], title: "Changes" },
          divider: {},
          hero: { subtitle: "Verified", title: "Hero Title" },
          kv: { items: [{ key: "k", value: "v" }] },
          list: { items: [{ title: "Row 1" }] },
          progress: { label: "Load", max: 100, value: 42 },
          proof: { data: { kind: "dpll-t", proved: true }, title: "SMT Proof" },
          table: { columns: ["A", "B"], rows: [["1", "2"]] },
          tabs: {
            active: "one",
            items: [{ id: "one", label: "One" }],
          },
          timeline: {
            items: [{ detail: "Started", time: "T0", title: "Init" }],
          },
          why: { data: { fact: ["ok", 1], given: true }, title: "Provenance" },
        };
        const spec = {
          budgets: DEFAULT_LION_UI_BUDGETS,
          description: "Rich UI kind compile check",
          design: DEFAULT_LION_UI_DESIGN,
          id: `rich-${richKind}`,
          layout: {
            breakpoint: 528,
            columns: 2,
            gap: 16,
            minColumnWidth: 240,
            padding: 16,
            touchTargetHeight: 44,
            touchTargetWidth: 44,
            viewportMax: 2560,
            viewportMin: 320,
          },
          motion: DEFAULT_LION_UI_MOTION,
          title: `Rich ${richKind}`,
          tokens: DEFAULT_LION_UI_TOKENS,
          views: [
            {
              id: "main",
              title: "Main View",
              tree: {
                $ui: "stack" as const,
                children: [
                  {
                    $ui: "heading" as const,
                    children: [],
                    props: { level: 1, text: `Rich ${richKind}` },
                  },
                  {
                    $ui: richKind,
                    children: richKind === "badge" ? ["Verified"] : [],
                    props: richPropsByKind[richKind] ?? {},
                  },
                ],
                props: {},
              },
            },
          ],
        };
        const htmlOut = yield* compileToHtml(spec);
        const reactOut = yield* compileToReact(spec);
        expect(htmlOut.html).toContain(`data-ui-kind="${richKind}"`);
        expect(reactOut.tsx).toContain(`data-ui-kind="${richKind}"`);
      }),
    { arbitrary: { runs: 14 } }
  );
});

describe("Shared share-codec, proof-inspect, and worker-rpc properties", () => {
  it.prop(
    "base64url helpers, fragment extraction, and share envelope allowlist validation hold across inputs",
    {
      raw: htmlTextArb,
      word: elementOf(["service", "store", "add", "observed"] as const),
    },
    ({ raw, word }) => {
      const std = Buffer.from(raw, "utf8").toString("base64");
      const urlSafe = toBase64Url(std);
      expect(urlSafe).not.toContain("+");
      expect(urlSafe).not.toContain("/");
      expect(urlSafe).not.toContain("=");
      expect(
        Buffer.from(fromBase64Url(urlSafe), "base64").toString("utf8")
      ).toBe(raw);

      const url = formatShareUrl(
        "https://lionlang.org/view.html",
        urlSafe,
        "diff"
      );
      const hash = url.slice(url.indexOf("#"));
      expect(extractShareFragmentPayload(hash)).toBe(urlSafe);

      const envJson = buildShareEnvelopeJson({ kind: word }, "0.27.0");
      const ok = validateShareEnvelope(JSON.parse(envJson));
      expect(ok.ok).toBe(word === "service" || word === "store");
      expect(validSharePayloadWords({ kind: "<script>" })).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.prop(
    "inspectProofCertificate classifies proved/counterexample/satisfiable/unsat results deterministically",
    {
      proved: Arbitrary.schema(Schema.Boolean),
      kind: elementOf(["dpll-t", "k-induction", "bmc", "rup"] as const),
    },
    ({ proved, kind }) => {
      const inspected = inspectProofCertificate(
        {
          proof: { kind, lemmas: [] },
          proved,
        },
        () => true
      );
      expect(inspected).not.toBeNull();
      expect(inspected?.kind).toBe(kind);
      expect(inspected?.verdict).toBe(proved ? "proved" : "counterexample");
      expect(inspected?.kernelValid).toBe(true);
    },
    { arbitrary: { runs: 20 } }
  );

  it.prop(
    "worker-rpc preserves CLI load/run aliases alongside site ui:* and eval tags and formats values safely",
    {
      tag: elementOf([
        "load",
        "run",
        "ui:load",
        "ui:step",
        "ui:dispatch",
        "",
      ] as const),
      n: intBetween(-1000, 1000),
    },
    ({ tag, n }) => {
      const classified = classifyWorkerRpcKind(tag, tag === "");
      expect(classified).toBe(tag === "" ? "eval" : tag);
      expect(formatLionJson({ fn: () => n, n })).toBe(
        JSON.stringify({ fn: "<function>", n })
      );
      expect(formatLionValue({ fn: () => n, n })).toContain("<function>");
      expect(describeWorkerError(new Error(`boom-${n}`))).toBe(`boom-${n}`);
    },
    { arbitrary: { runs: 25 } }
  );
});
