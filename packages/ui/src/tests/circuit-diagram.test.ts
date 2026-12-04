/**
 * Property-based tests for @lionlang/ui Neural Circuit Diagram kernel,
 * compositional scene compiler, SVG renderer, `ui/island` data/action bridge,
 * and end-to-end Amazon Ergo Path A & Path B Lion UI programs.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  renderCircuitSceneSvg,
  renderCircuitViewerMarkup,
} from "../circuit-element.ts";
import {
  axisMatchesLock,
  boxContainsBox,
  chamferCutSize,
  clampNumber,
  computeFitScale,
  cubicWireControlOffset,
  portYPosition,
} from "../circuit-layout-kernel.ts";
import {
  buildCubicPath,
  buildPolygonPoints,
  type CircuitRowItem,
  type CircuitRowSpec,
  compileCircuitScene,
  compileDeclarativeRows,
} from "../circuit-scene.ts";
import { createUiSession } from "../index.ts";
import { lowerUiToVNode } from "../lower-ui.ts";
import { boxesOverlap } from "../oracle-physics-kernel.ts";
import type { UiNode } from "../types.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const oneOf = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(int(0, items.length - 1), (at) => items[at] as A);

const SCOPES = ["top", "swa", "full", "moe", "mlp", "rgate"] as const;
const PASSES = ["decode", "cached"] as const;
const DTYPES = ["R", "BF16", "MXFP8", "MXFP4"] as const;
const FORMS = [
  "all-broadcasted",
  "arrows-and-broadcasted",
  "arrows-and-boxes",
] as const;
const AXES = ["", "m", "w", "x", "v", "a", "g", "h", "e", "k"] as const;
const VARIANTS = ["bl", "tr-bl", "window", "rect"] as const;

const repoRoot = resolve(import.meta.dirname, "../../../..");
const pathASource = readFileSync(
  resolve(repoRoot, "packages/examples/amazon-ergo-circuit.json"),
  "utf8"
);
const pathBSource = readFileSync(
  resolve(repoRoot, "packages/examples/amazon-ergo-ncd.json"),
  "utf8"
);

describe("circuit-layout-kernel properties", () => {
  it.prop(
    "clampNumber always bounds into [lo, hi] and is idempotent",
    { hi: int(-500, 500), lo: int(-500, 500), v: int(-1000, 1000) },
    ({ hi, lo, v }) => {
      const minV = Math.min(lo, hi);
      const maxV = Math.max(lo, hi);
      const clamped = clampNumber(v, minV, maxV);
      expect(clamped).toBeGreaterThanOrEqual(minV);
      expect(clamped).toBeLessThanOrEqual(maxV);
      expect(clampNumber(clamped, minV, maxV)).toBe(clamped);
    }
  );

  it.prop(
    "computeFitScale always returns a finite scale inside [0.2, 2.0]",
    {
      ch: int(-20, 2400),
      cw: int(-20, 2400),
      vh: int(-20, 1600),
      vw: int(-20, 1600),
    },
    ({ ch, cw, vh, vw }) => {
      const s = computeFitScale(cw, ch, vw, vh, 0.2, 2.0);
      expect(Number.isFinite(s)).toBe(true);
      expect(s).toBeGreaterThanOrEqual(0.2);
      expect(s).toBeLessThanOrEqual(2.0);
    }
  );

  it.prop(
    "chamferCutSize is non-negative, bounded by desired and min(w,h)/3",
    { d: int(0, 60), h: int(0, 300), w: int(0, 300) },
    ({ d, h, w }) => {
      const cut = chamferCutSize(w, h, d);
      expect(cut).toBeGreaterThanOrEqual(0);
      expect(cut).toBeLessThanOrEqual(d);
      expect(cut).toBeLessThanOrEqual(Math.min(w, h) / 3 + 1e-9);
    }
  );

  it.prop(
    "portYPosition stays inside [y, y + h] and increases monotonically with index across arbitrary heights and padding",
    {
      h: int(0, 400),
      pad: int(-10, 250),
      total: int(1, 12),
      y: int(-200, 200),
    },
    ({ h, pad, total, y }) => {
      let prev = Number.NEGATIVE_INFINITY;
      for (let idx = 0; idx < total; idx += 1) {
        const py = portYPosition(y, h, idx, total, pad);
        expect(Number.isFinite(py)).toBe(true);
        expect(py).toBeGreaterThanOrEqual(y);
        expect(py).toBeLessThanOrEqual(y + h);
        expect(py).toBeGreaterThanOrEqual(prev);
        prev = py;
      }
      // Explicitly verify previously failing IEEE-754 overshoot cases (pad = 0, total = 8).
      expect(portYPosition(-200, 116, 7, 8, 0)).toBeLessThanOrEqual(-84);
      expect(portYPosition(-200, 225, 7, 8, 0)).toBeLessThanOrEqual(25);
    }
  );

  it.prop(
    "boxContainsBox is reflexive and implies boxesOverlap for positive areas",
    { h: int(1, 300), w: int(1, 300), x: int(-200, 200), y: int(-200, 200) },
    ({ h, w, x, y }) => {
      expect(boxContainsBox(x, y, w, h, x, y, w, h)).toBe(true);
      expect(boxesOverlap(x, y, w, h, x, y, w, h)).toBe(true);
      expect(boxesOverlap(x, y, w, h, x + w + 1, y, w, h)).toBe(false);
    }
  );

  it.prop(
    "axisMatchesLock is false on empty lock and true iff exact match",
    { a: oneOf(AXES), lock: oneOf(AXES) },
    ({ a, lock }) => {
      const expected = lock !== "" && a === lock;
      expect(axisMatchesLock(a, lock)).toBe(expected);
    }
  );

  it.prop(
    "buildPolygonPoints and buildCubicPath emit valid non-empty geometry",
    {
      cut: int(0, 20),
      h: int(16, 200),
      variant: oneOf(VARIANTS),
      w: int(16, 200),
      x: int(0, 400),
      y: int(0, 400),
    },
    ({ cut, h, variant, w, x, y }) => {
      const pts = buildPolygonPoints(x, y, w, h, variant, cut);
      expect(pts.trim().split(" ").length).toBeGreaterThanOrEqual(8);
      const off = cubicWireControlOffset(w, 12, 90);
      expect(off).toBeGreaterThanOrEqual(12);
      expect(off).toBeLessThanOrEqual(90);
      const d = buildCubicPath(x, y, x + w, y + h);
      expect(d.startsWith("M ")).toBe(true);
      expect(d.includes(" C ")).toBe(true);
    }
  );
});

describe("compileCircuitScene & renderCircuitSceneSvg invariants", () => {
  it.prop(
    "every scope/pass/dtype/form compiles deterministically with zero node overlaps and valid SVG",
    {
      dtype: oneOf(DTYPES),
      form: oneOf(FORMS),
      lockedAxis: oneOf(AXES),
      pass: oneOf(PASSES),
      scope: oneOf(SCOPES),
    },
    ({ dtype, form, lockedAxis, pass, scope }) => {
      const payload = {
        dtype,
        form,
        lockedAxis,
        pass,
        scope,
        title: "Amazon Ergo",
      };
      const scene = compileCircuitScene(payload);
      const again = compileCircuitScene(payload);

      expect(scene).toEqual(again);
      expect(scene.width).toBeGreaterThan(0);
      expect(scene.height).toBeGreaterThan(0);
      expect(scene.nodes.length).toBeGreaterThan(0);
      expect(scene.wires.length).toBeGreaterThan(0);

      for (const n of scene.nodes) {
        expect(n.w).toBeGreaterThan(0);
        expect(n.h).toBeGreaterThan(0);
        expect(
          boxContainsBox(0, 0, scene.width, scene.height, n.x, n.y, n.w, n.h)
        ).toBe(true);
      }

      for (let i = 0; i < scene.nodes.length; i += 1) {
        const a = scene.nodes[i];
        if (!a) {
          continue;
        }
        for (let j = i + 1; j < scene.nodes.length; j += 1) {
          const b = scene.nodes[j];
          if (!b) {
            continue;
          }
          expect(boxesOverlap(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h)).toBe(
            false
          );
        }
      }

      if (scope === "top" && form === "arrows-and-boxes") {
        expect(scene.primitives.length).toBe(0);
      }
      if (scope === "top" && pass === "cached") {
        expect(scene.wires.some((w) => w.cacheWire === true)).toBe(true);
      }
      if (pass === "decode") {
        expect(scene.wires.some((w) => w.cacheWire === true)).toBe(false);
      }

      const svg = renderCircuitSceneSvg(scene, lockedAxis, "", "", true);
      expect(svg.startsWith("<svg ")).toBe(true);
      expect(svg.endsWith("</svg>")).toBe(true);

      const hasMatchingWire =
        lockedAxis !== "" &&
        scene.wires.some((w) => w.axes.includes(lockedAxis));
      if (hasMatchingWire) {
        expect(svg).toContain("ncd-wire is-locked");
      }

      const markup = renderCircuitViewerMarkup(payload, scene, {
        lightMode: false,
        popupOp: "",
        selectedBlock: "",
        tx: 10,
        ty: 10,
        zoom: 0.6,
      });
      if (scope !== "top") {
        expect(markup).toContain("ncd-breadcrumbs");
      }
    }
  );

  it.prop(
    "compileDeclarativeRows lays out arbitrary multi-row nested circuits with zero node overlaps",
    {
      form: oneOf(FORMS),
      pass: oneOf(PASSES),
      repeatA: oneOf(["", "2", "4", "15"] as const),
      repeatB: oneOf(["", "3", "8"] as const),
      rowCount: int(1, 3),
      useGated: oneOf([true, false] as const),
    },
    ({ form, pass, repeatA, repeatB, rowCount, useGated }) => {
      const rows: CircuitRowSpec[] = [];
      for (let r = 0; r < rowCount; r += 1) {
        const items: CircuitRowItem[] = [];
        if (r === 0) {
          items.push({
            id: `emb-${r}`,
            kind: "embedding",
            label: "E",
            opKey: "emb",
          });
        }
        const innerA: CircuitRowItem = useGated
          ? {
              id: `op-a-${r}`,
              kind: "gated-residual",
              kvAxis: "w",
              kvLabel: "KV",
              label: "SWA",
              opColor: "teal",
              opKey: "swa",
              rhoSup: "A",
            }
          : {
              id: `op-a-${r}`,
              kind: "residual",
              kvAxis: "w",
              kvLabel: "KV",
              label: "SWA",
              opColor: "teal",
              opKey: "swa",
            };
        const innerB: CircuitRowItem = useGated
          ? {
              id: `op-b-${r}`,
              kind: "gated-residual",
              label: "MoE",
              opColor: "orange",
              opKey: "moe",
              rhoSup: "F",
            }
          : {
              id: `op-b-${r}`,
              kind: "residual",
              label: "MoE",
              opColor: "orange",
              opKey: "moe",
            };
        items.push({
          id: `grp-outer-${r}`,
          items: [
            {
              id: `grp-inner-${r}`,
              items: [innerA, innerB],
              kind: "group",
              ...(repeatB === ""
                ? {}
                : { repeat: repeatB, repeatClose: true, repeatOpen: true }),
              title: `Inner ${r}`,
            },
          ],
          kind: "group",
          ...(repeatA === ""
            ? {}
            : { repeat: repeatA, repeatClose: true, repeatOpen: true }),
          title: `Outer ${r}`,
        });
        if (r === rowCount - 1) {
          items.push({
            id: `out-${r}`,
            kind: "output-logits",
            label: "W",
            opKey: "logits",
            sup: "L",
          });
        }
        rows.push({
          id: `row-${r}`,
          items,
          leftCont: r > 0,
          rightCont: r < rowCount - 1,
        });
      }

      const scene = compileDeclarativeRows(
        { form, pass, title: "Arbitrary Model" },
        rows
      );
      expect(scene.width).toBeGreaterThan(0);
      expect(scene.height).toBeGreaterThan(0);
      expect(scene.rowCenters.length).toBe(rowCount);

      for (const n of scene.nodes) {
        expect(
          boxContainsBox(0, 0, scene.width, scene.height, n.x, n.y, n.w, n.h)
        ).toBe(true);
      }
      for (let i = 0; i < scene.nodes.length; i += 1) {
        const a = scene.nodes[i];
        if (!a) {
          continue;
        }
        for (let j = i + 1; j < scene.nodes.length; j += 1) {
          const b = scene.nodes[j];
          if (!b) {
            continue;
          }
          expect(boxesOverlap(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h)).toBe(
            false
          );
        }
      }
    }
  );
});

describe("ui/island data bridge and Amazon Ergo Path A & B Lion artifacts", () => {
  it.prop(
    "lowerIsland serializes structured data to dataset.islandData and wires lion-island-action",
    { lockedAxis: oneOf(AXES), pass: oneOf(PASSES) },
    ({ lockedAxis, pass }) => {
      let received: { action: unknown; value: unknown } | null = null;
      const node: UiNode = {
        $ui: "island",
        children: [],
        props: {
          data: { lockedAxis, pass },
          element: "lion-circuit-diagram",
          opaque: true,
        },
      };
      const vnode = lowerUiToVNode(node, {
        onAction: (action, value) => {
          received = { action, value };
        },
      });
      expect(typeof vnode).toBe("object");
      if (typeof vnode === "object") {
        expect(vnode.tag).toBe("lion-circuit-diagram");
        expect(vnode.preserveChildren).toBe(true);
        expect(JSON.parse(vnode.dataset?.islandData ?? "{}")).toEqual({
          lockedAxis,
          pass,
        });
        const handler = vnode.events?.["lion-island-action"];
        expect(handler).toBeDefined();
        handler?.(
          {
            detail: { action: ["fact", ["ctrl", "pass", pass]], value: pass },
          } as unknown as Event,
          {} as Element
        );
        expect(received).toEqual({
          action: ["fact", ["ctrl", "pass", pass]],
          value: pass,
        });
      }
    }
  );

  it.effect.prop(
    "Path B amazon-ergo-ncd.json stays strict-verified across models, passes, dtypes, and scopes",
    {
      dtype: oneOf(DTYPES),
      lockedAxis: oneOf(["", "m", "w", "x"] as const),
      model: oneOf([
        "amazon-ergo",
        "mixtral-8x7b",
        "attention-tutorial",
      ] as const),
      pass: oneOf(PASSES),
      scope: oneOf(["top", "swa", "moe"] as const),
    },
    ({ dtype, lockedAxis, model, pass, scope }) =>
      Effect.gen(function* () {
        const session = createUiSession({ verify: "strict" });
        yield* session.load(pathBSource);
        yield* session.dispatch(["fact", ["ctrl", "model", model]]);
        yield* session.dispatch(["fact", ["ctrl", "pass", pass]]);
        yield* session.dispatch(["fact", ["ctrl", "dtype", dtype]]);
        yield* session.dispatch(["fact", ["ctrl", "scope", scope]]);
        const tree = (yield* session.dispatch([
          "fact",
          ["ctrl", "locked_axis", lockedAxis],
        ])) as UiNode;

        expect(session.lastVerification?.hardPassed).toBe(true);
        expect(session.lastVerification?.violations.length).toBe(0);

        const findKind = (
          n: unknown,
          k: string,
          out: UiNode[] = []
        ): UiNode[] => {
          if (n && typeof n === "object" && "$ui" in n) {
            const u = n as UiNode;
            if (u.$ui === k) {
              out.push(u);
            }
            for (const c of u.children) {
              findKind(c, k, out);
            }
          }
          return out;
        };
        const islands = findKind(tree, "island");
        expect(islands.length).toBe(1);
        const data = islands[0]?.props.data as Record<string, unknown>;
        expect(data.activeModel).toBe(model);
        expect(data.pass).toBe(pass);
        expect(data.dtype).toBe(dtype);
        expect(data.scope).toBe(scope);
        expect(data.lockedAxis).toBe(lockedAxis);
        expect(Array.isArray(data.rows)).toBe(true);

        const proofs = findKind(tree, "proof");
        expect(proofs.length).toBe(2);
        expect(proofs[0]?.props.valid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect(
    "Path A amazon-ergo-circuit.json passes strict verification and expands SWA",
    () =>
      Effect.gen(function* () {
        const session = createUiSession({ verify: "strict" });
        yield* session.load(pathASource);
        expect(session.lastVerification?.hardPassed).toBe(true);
        const expanded = (yield* session.dispatch([
          "begin",
          ["fact", ["ctrl", "scope", "swa"]],
          ["fact", ["ctrl", "selected_op", ""]],
        ])) as UiNode;
        expect(expanded.$ui).toBe("stack");
        expect(session.lastVerification?.hardPassed).toBe(true);
      })
  );
});
