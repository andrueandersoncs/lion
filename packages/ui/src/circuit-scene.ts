/**
 * Generic declarative compositional Neural Circuit Diagram scene-graph compiler for @lionlang/ui.
 */

import {
  addBlock,
  addBracket,
  addDivider,
  addLabel,
  addNode,
  addStraight,
  addWire,
  compileAttentionSubdiagram,
  compileMlpSubdiagram,
  compileMoeSubdiagram,
  compileRGateSubdiagram,
  makeBuilder,
  r1,
  resolveColorVar,
  uid,
} from "./circuit-subdiagrams.ts";

export { buildCubicPath, buildPolygonPoints } from "./circuit-subdiagrams.ts";

export interface CircuitAxisItem {
  readonly codeName: string;
  readonly id: string;
  readonly kind: string;
  readonly note?: string;
  readonly overline?: boolean;
  readonly size: string;
  readonly sub?: string;
  readonly symbol: string;
}

export interface CircuitDocLink {
  readonly badge?: string;
  readonly href: string;
  readonly label: string;
}

export interface CircuitOpDoc {
  readonly description: string;
  readonly expandScope?: string;
  readonly links: readonly CircuitDocLink[];
  readonly title: string;
}

export interface CircuitModelOption {
  readonly id: string;
  readonly label: string;
}

export interface CircuitRowItem {
  readonly blockTitle?: string;
  readonly expandable?: boolean;
  readonly id: string;
  readonly items?: readonly CircuitRowItem[];
  readonly kind:
    | "embedding"
    | "gated-residual"
    | "residual"
    | "group"
    | "output-logits";
  readonly kvAxis?: string;
  readonly kvLabel?: string;
  readonly kvSub?: string;
  readonly label?: string;
  readonly opColor?: string;
  readonly openLeft?: boolean;
  readonly openRight?: boolean;
  readonly opKey?: string;
  readonly repeat?: string;
  readonly repeatClose?: boolean;
  readonly repeatOpen?: boolean;
  readonly rhoSup?: string;
  readonly stroke?: string;
  readonly sup?: string;
  readonly title?: string;
}

export interface CircuitRowSpec {
  readonly id: string;
  readonly items: readonly CircuitRowItem[];
  readonly leftCont?: boolean;
  readonly rightCont?: boolean;
  readonly streamAxis?: string;
  readonly streamSub?: string;
  readonly vocabAxis?: string;
  readonly vocabSub?: string;
}

export interface CircuitSubdiagramSpec {
  readonly activation?: string;
  readonly coreLabel?: string;
  readonly denseSub?: string;
  readonly expertSub?: string;
  readonly expertsSub?: string;
  readonly headSub?: string;
  readonly hiddenSub?: string;
  readonly kind: "attention" | "moe" | "mlp" | "rgate";
  readonly kvAxis?: string;
  readonly kvBase?: string;
  readonly kvHeadsSub?: string;
  readonly kvSub?: string;
  readonly qPerKvSub?: string;
  readonly sharedSub?: string;
  readonly title: string;
  readonly topK?: string;
  readonly windowed?: boolean;
}

export interface CircuitDiagramPayload {
  readonly activeModel?: string;
  readonly axes?: readonly CircuitAxisItem[];
  readonly docs?: Readonly<Record<string, CircuitOpDoc>>;
  readonly dtype?: string;
  readonly form?: string;
  readonly lockedAxis?: string;
  readonly models?: readonly CircuitModelOption[];
  readonly pass?: string;
  readonly rows?: readonly CircuitRowSpec[];
  readonly scope?: string;
  readonly selectedBlock?: string;
  readonly selectedOp?: string;
  readonly subdiagrams?: Readonly<Record<string, CircuitSubdiagramSpec>>;
  readonly title?: string;
}

export interface SceneBlock {
  readonly clickable: boolean;
  readonly fill: string;
  readonly h: number;
  readonly id: string;
  readonly openLeft?: boolean;
  readonly openRight?: boolean;
  readonly stroke: string;
  readonly title: string;
  readonly titleSize?: number;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface SceneBracket {
  readonly count: string;
  readonly h: number;
  readonly id: string;
  readonly side: "left" | "right";
  readonly x: number;
  readonly y: number;
}

export interface SceneWire {
  readonly arrowEnd?: boolean;
  readonly axes: readonly string[];
  readonly cacheWire?: boolean;
  readonly d: string;
  readonly dashed?: boolean;
  readonly dotEnd?: boolean;
  readonly dotStart?: boolean;
  readonly id: string;
}

export interface SceneDivider {
  readonly d: string;
  readonly id: string;
}

export interface SceneNode {
  readonly clickable: boolean;
  readonly expandable: boolean;
  readonly fill: string;
  readonly h: number;
  readonly id: string;
  readonly label: string;
  readonly opKey: string;
  readonly points: string;
  readonly stroke: string;
  readonly sub?: string;
  readonly sup?: string;
  readonly w: number;
  readonly x: number;
  readonly y: number;
}

export interface ScenePrimitive {
  readonly cx: number;
  readonly cy: number;
  readonly id: string;
  readonly kind: "rmsnorm" | "plus" | "dot";
  readonly opKey?: string;
  readonly r: number;
}

export interface SceneLabel {
  readonly anchor: "start" | "middle" | "end";
  readonly axes: readonly string[];
  readonly base: string;
  readonly id: string;
  readonly italic?: boolean;
  readonly overline?: boolean;
  readonly size?: number;
  readonly sub?: string;
  readonly suffix?: string;
  readonly sup?: string;
  readonly x: number;
  readonly y: number;
}

export interface SceneContinuation {
  readonly direction: "left" | "right";
  readonly id: string;
  readonly targetRow: number;
  readonly x: number;
  readonly y: number;
}

export interface CircuitScene {
  readonly blocks: readonly SceneBlock[];
  readonly brackets: readonly SceneBracket[];
  readonly continuations: readonly SceneContinuation[];
  readonly dividers: readonly SceneDivider[];
  readonly height: number;
  readonly labels: readonly SceneLabel[];
  readonly nodes: readonly SceneNode[];
  readonly primitives: readonly ScenePrimitive[];
  readonly rowCenters: readonly { readonly row: number; readonly y: number }[];
  readonly scope: string;
  readonly title: string;
  readonly width: number;
  readonly wires: readonly SceneWire[];
}

export interface SceneBuilder {
  readonly blocks: SceneBlock[];
  readonly brackets: SceneBracket[];
  readonly continuations: SceneContinuation[];
  readonly dividers: SceneDivider[];
  readonly labels: SceneLabel[];
  nextId: number;
  readonly nodes: SceneNode[];
  readonly primitives: ScenePrimitive[];
  readonly rowCenters: { readonly row: number; readonly y: number }[];
  readonly wires: SceneWire[];
}

export interface ItemBoxMetrics {
  readonly h: number;
  readonly padTop: number;
  readonly w: number;
}

export interface RowRenderCtx {
  readonly dtype: string;
  readonly form: string;
  readonly pass: string;
  readonly streamAxis: string;
  readonly streamSub: string;
  readonly vocabAxis: string;
  readonly vocabSub: string;
}

const LEAF_H = 192;

const LEAF_STREAM_OFFSET = 104;

const DEFAULT_ERGO_ROWS: readonly CircuitRowSpec[] = [
  {
    id: "row-1",
    items: [
      { id: "blk-embedding", kind: "embedding", label: "E", opKey: "emb" },
      {
        id: "blk-layer-0",
        items: [
          {
            id: "blk-l0-swa",
            kind: "gated-residual",
            kvAxis: "w",
            kvLabel: "KV w",
            kvSub: "512",
            label: "SWA",
            opColor: "teal",
            opKey: "swa",
            rhoSup: "A",
          },
          {
            id: "blk-l0-mlp",
            kind: "gated-residual",
            label: "MLP",
            opColor: "green",
            opKey: "mlp",
            rhoSup: "F",
          },
        ],
        kind: "group",
        title: "Layer 0",
      },
    ],
    rightCont: true,
  },
  {
    id: "row-2",
    items: [
      {
        id: "blk-l13-r2",
        items: [
          {
            id: "blk-l13-swa-group",
            items: [
              {
                id: "blk-l13-swa",
                kind: "gated-residual",
                kvAxis: "w",
                kvLabel: "KV w",
                kvSub: "512",
                label: "SWA",
                opColor: "teal",
                opKey: "swa",
                rhoSup: "A",
              },
              {
                id: "blk-l13-moe1",
                kind: "gated-residual",
                label: "MoE",
                opColor: "orange",
                opKey: "moe",
                rhoSup: "F",
              },
            ],
            kind: "group",
            repeat: "2",
            repeatClose: true,
            repeatOpen: true,
            title: "Sliding Window Layers",
          },
          {
            id: "blk-l13-full",
            kind: "gated-residual",
            kvAxis: "r",
            kvLabel: "KV x",
            label: "Full",
            opColor: "purple",
            opKey: "full",
            rhoSup: "A",
          },
        ],
        kind: "group",
        openRight: true,
        title: "Layers 1 to 3",
      },
    ],
    leftCont: true,
    rightCont: true,
  },
  {
    id: "row-3",
    items: [
      {
        id: "blk-l13-r3",
        items: [
          {
            id: "blk-l13-moe2",
            kind: "gated-residual",
            label: "MoE",
            opColor: "orange",
            opKey: "moe",
            rhoSup: "F",
          },
        ],
        kind: "group",
        openLeft: true,
        title: "Layers 1 to 3",
      },
      {
        id: "blk-l463-r3",
        items: [
          {
            id: "blk-l463-swa-group",
            items: [
              {
                id: "blk-l463-swa",
                kind: "gated-residual",
                kvAxis: "w",
                kvLabel: "KV w",
                kvSub: "512",
                label: "SWA",
                opColor: "teal",
                opKey: "swa",
                rhoSup: "A",
              },
              {
                id: "blk-l463-moe1",
                kind: "gated-residual",
                label: "MoE",
                opColor: "orange",
                opKey: "moe",
                rhoSup: "F",
              },
            ],
            kind: "group",
            repeat: "3",
            repeatClose: true,
            repeatOpen: true,
            title: "Sliding Window Layers",
          },
        ],
        kind: "group",
        openRight: true,
        repeat: "15",
        repeatOpen: true,
        title: "Layers 4 to 63",
      },
    ],
    leftCont: true,
    rightCont: true,
  },
  {
    id: "row-4",
    items: [
      {
        id: "blk-l463-r4",
        items: [
          {
            id: "blk-l463-full",
            kind: "gated-residual",
            kvAxis: "r",
            kvLabel: "KV x",
            label: "Full",
            opColor: "purple",
            opKey: "full",
            rhoSup: "A",
          },
          {
            id: "blk-l463-moe2",
            kind: "gated-residual",
            label: "MoE",
            opColor: "orange",
            opKey: "moe",
            rhoSup: "F",
          },
        ],
        kind: "group",
        openLeft: true,
        repeatClose: true,
        title: "Layers 4 to 63",
      },
      {
        id: "blk-logits",
        kind: "output-logits",
        label: "W",
        opKey: "logits",
        sup: "L",
      },
    ],
    leftCont: true,
  },
];

const DEFAULT_SUBDIAGRAMS: Readonly<Record<string, CircuitSubdiagramSpec>> = {
  full: {
    coreLabel: "CoreF",
    kind: "attention",
    kvAxis: "r",
    kvBase: "r",
    kvSub: "",
    title: "Full Attention",
    windowed: false,
  },
  mlp: {
    activation: "SiLU",
    denseSub: "32768",
    kind: "mlp",
    title: "Dense MLP (Layer 0 · SwiGLU)",
  },
  moe: {
    expertSub: "4096",
    expertsSub: "256",
    kind: "moe",
    sharedSub: "8192",
    title: "Mixture of Experts (256 Experts, Top-8)",
    topK: "8",
  },
  rgate: { kind: "rgate", title: "Residual Gate (RGate)" },
  swa: {
    coreLabel: "CoreW",
    kind: "attention",
    kvAxis: "w",
    kvBase: "w",
    kvSub: "512",
    title: "Sliding Window Attention",
    windowed: true,
  },
};

const measureRowItem = (item: CircuitRowItem): ItemBoxMetrics => {
  if (item.kind === "embedding") {
    return { h: LEAF_H, padTop: 0, w: 230 };
  }
  if (item.kind === "gated-residual") {
    return { h: LEAF_H, padTop: 0, w: 372 };
  }
  if (item.kind === "residual") {
    return { h: LEAF_H, padTop: 0, w: 288 };
  }
  if (item.kind === "output-logits") {
    return { h: LEAF_H, padTop: 0, w: 268 };
  }
  const children = item.items ?? [];
  const gap = 18;
  let totalW = 0;
  let maxH = LEAF_H;
  let maxPadTop = 0;
  for (let i = 0; i < children.length; i += 1) {
    const m = measureRowItem(children[i] as CircuitRowItem);
    totalW += m.w + (i > 0 ? gap : 0);
    if (m.h > maxH) {
      maxH = m.h;
    }
    if (m.padTop > maxPadTop) {
      maxPadTop = m.padTop;
    }
  }
  const hasLeftBrk = Boolean(
    item.repeatOpen ?? (item.repeat && item.repeat !== "")
  );
  const hasRightBrk = Boolean(item.repeatClose);
  const padL = hasLeftBrk ? 24 : 14;
  const padR = hasRightBrk ? 22 : 14;
  const headerH = 22;
  const padBot = 12;
  return {
    h: maxH + headerH + padBot,
    padTop: maxPadTop + headerH,
    w: Math.max(120, totalW + padL + padR),
  };
};

const renderGatedResidualLeaf = (
  b: SceneBuilder,
  item: CircuitRowItem,
  x: number,
  y: number,
  ctx: RowRenderCtx
): { readonly inX: number; readonly outX: number } => {
  const W = 372;
  const H = LEAF_H;
  const isBoxForm = ctx.form === "arrows-and-boxes";
  const isCached = ctx.pass === "cached";
  const opKey = item.opKey ?? "swa";
  const opLabel = item.label ?? opKey.toUpperCase();
  const opColor = resolveColorVar(item.opColor, "var(--ncd-teal)");
  const inYTop = y + LEAF_STREAM_OFFSET;
  const inYBot = inYTop + 14;
  const sAx = ctx.streamAxis;
  const sSub = ctx.streamSub;
  addBlock(
    b,
    item.id,
    item.blockTitle ?? "Gated Residual",
    x,
    y,
    W,
    H,
    "var(--ncd-blk-residual)"
  );
  addBlock(
    b,
    `${item.id}-sum`,
    "Gated Sum",
    x + 248,
    y + 20,
    112,
    160,
    "var(--ncd-blk-sum)",
    { clickable: true }
  );
  const rhoX = x + 60;
  const rhoY = y + 36;
  addNode(b, "rgate", "ρ", rhoX, rhoY, 36, 26, "bl", "var(--ncd-ink)", {
    cut: 7,
    sup: item.rhoSup ?? "A",
  });
  addStraight(b, rhoX + 36, rhoY + 13, x + 124, rhoY + 13, [sAx]);
  addLabel(b, rhoX + 50, rhoY + 8, sAx, [sAx], { size: 10, sub: sSub });
  const rgX = x + 124;
  const rgY = y + 30;
  addNode(b, "rgate", "RGate", rgX, rgY, 68, 38, "tr-bl", "var(--ncd-blue)", {
    cut: 8,
    expandable: true,
  });
  const gateTopY = rgY + 10;
  const gateBotY = rgY + 30;
  addStraight(b, rgX + 68, gateTopY, x + 286, gateTopY, [sAx]);
  addLabel(b, rgX + 92, gateTopY - 4, sAx, [sAx], { size: 10, sub: sSub });
  addDivider(b, rgX + 74, rgY + 20, x + 284, rgY + 20);
  addStraight(b, rgX + 68, gateBotY, x + 266, gateBotY, [sAx]);
  addLabel(b, rgX + 92, gateBotY + 11, sAx, [sAx], { size: 10, sub: sSub });
  const midY = y + 112;
  const preNormX = x + 56;
  const opX = x + 114;
  const opY = y + 96;
  const opW = 62;
  const opH = 30;
  const postNormX = x + 212;
  addWire(b, x, inYTop, x + 40, midY - 10, ["x"]);
  addWire(b, x, inYBot, preNormX - 14, midY, [sAx]);
  addWire(b, x + 8, inYTop, x + 64, y + 150, ["x"], { dotStart: true });
  addWire(b, x + 8, inYBot, x + 64, y + 166, [sAx], { dotStart: true });
  if (isBoxForm) {
    addNode(
      b,
      "rmsnorm",
      "Norm",
      preNormX - 20,
      midY - 12,
      42,
      24,
      "bl",
      "var(--ncd-ink)",
      { clickable: false, cut: 5 }
    );
  } else {
    b.primitives.push({
      cx: r1(preNormX),
      cy: r1(midY),
      id: uid(b, "prim"),
      kind: "rmsnorm",
      r: 12,
    });
  }
  addStraight(b, x + 40, midY - 10, opX, opY + 6, ["x"]);
  addLabel(b, x + 86, opY + 2, "x", ["x"], { size: 10 });
  addStraight(b, preNormX + (isBoxForm ? 22 : 12), midY, opX, midY, [sAx]);
  addLabel(b, x + 88, midY + 11, sAx, [sAx], { size: 10, sub: sSub });
  addNode(b, opKey, opLabel, opX, opY, opW, opH, "tr-bl", opColor, {
    cut: 7,
    expandable: item.expandable ?? true,
  });
  if (ctx.dtype !== "R") {
    addLabel(b, opX + opW / 2, opY - 5, ctx.dtype, [sAx], {
      italic: false,
      size: 8.5,
    });
  }
  if (isCached && item.kvAxis && item.kvAxis !== "") {
    addWire(b, opX - 12, y + 80, opX + 12, opY, [item.kvAxis, "h"], {
      arrowEnd: true,
      cacheWire: true,
      dashed: true,
    });
    addWire(
      b,
      opX + opW - 12,
      opY,
      opX + opW + 14,
      y + 80,
      [item.kvAxis, "h"],
      { cacheWire: true, dashed: true, dotEnd: true }
    );
    addLabel(
      b,
      opX + opW / 2,
      y + 77,
      item.kvLabel ?? "KV",
      [item.kvAxis, "h"],
      { italic: false, size: 8.5, ...(item.kvSub ? { sub: item.kvSub } : {}) }
    );
  }
  addStraight(b, opX + opW, opY + 6, x + 244, opY + 6, ["x"]);
  addLabel(b, opX + opW + 18, opY + 2, "x", ["x"], { size: 10 });
  addStraight(b, opX + opW, midY, postNormX - (isBoxForm ? 20 : 12), midY, [
    sAx,
  ]);
  addLabel(b, opX + opW + 18, midY + 11, sAx, [sAx], { size: 10, sub: sSub });
  if (isBoxForm) {
    addNode(
      b,
      "rmsnorm",
      "Norm",
      postNormX - 20,
      midY - 12,
      42,
      24,
      "bl",
      "var(--ncd-ink)",
      { clickable: false, cut: 5 }
    );
  } else {
    b.primitives.push({
      cx: r1(postNormX),
      cy: r1(midY),
      id: uid(b, "prim"),
      kind: "rmsnorm",
      r: 12,
    });
  }
  addDivider(b, x + 52, y + 136, x + 244, y + 136);
  addStraight(b, x + 64, y + 150, x + 286, y + 150, ["x"]);
  addStraight(b, x + 64, y + 166, x + 286, y + 166, [sAx]);
  const sumX = x + 334;
  const sumY = midY;
  addDivider(b, x + 256, midY, x + 314, midY);
  if (isBoxForm) {
    addNode(
      b,
      "product",
      "×",
      x + 270,
      y + 66,
      26,
      24,
      "rect",
      "var(--ncd-ink)",
      { clickable: false, cut: 0 }
    );
    addNode(
      b,
      "add",
      "+",
      x + 314,
      midY - 14,
      28,
      28,
      "rect",
      "var(--ncd-ink)",
      { clickable: false, cut: 0 }
    );
    addWire(b, x + 266, gateBotY, x + 270, y + 74, [sAx]);
    addWire(b, postNormX + 22, midY, x + 270, y + 84, [sAx]);
    addWire(b, x + 296, y + 78, x + 314, midY - 4, [sAx]);
    addWire(b, x + 286, gateTopY, x + 314, midY - 10, [sAx]);
    addWire(b, x + 244, opY + 6, x + 314, midY - 12, ["x"]);
    addWire(b, x + 286, y + 150, x + 314, midY + 4, ["x"]);
    addWire(b, x + 286, y + 166, x + 314, midY + 10, [sAx]);
    addStraight(b, x + 342, midY - 6, x + W, inYTop, ["x"]);
    addStraight(b, x + 342, midY + 6, x + W, inYBot, [sAx]);
  } else {
    addWire(b, x + 286, gateTopY, sumX, sumY - 4, [sAx]);
    addWire(b, x + 266, gateBotY, sumX, sumY - 2, [sAx]);
    addWire(b, x + 244, opY + 6, sumX, sumY - 3, ["x"]);
    addWire(b, postNormX + 12, midY, x + 260, y + 84, [sAx]);
    addWire(b, x + 260, y + 84, sumX, sumY, [sAx]);
    addLabel(b, x + 306, y + 68, "x", ["x"], { size: 10 });
    addLabel(b, x + 312, y + 80, sAx, [sAx], { size: 10, sub: sSub });
    addWire(b, x + 286, y + 150, sumX, sumY + 2, ["x"]);
    addWire(b, x + 286, y + 166, sumX, sumY + 4, [sAx]);
    addLabel(b, x + 310, y + 148, "x", ["x"], { size: 10 });
    addLabel(b, x + 314, y + 162, sAx, [sAx], { size: 10, sub: sSub });
    b.primitives.push({
      cx: r1(sumX),
      cy: r1(sumY),
      id: uid(b, "prim"),
      kind: "plus",
      r: 7,
    });
    addWire(b, sumX + 6, sumY - 2, x + W, inYTop, ["x"]);
    addWire(b, sumX + 6, sumY + 2, x + W, inYBot, [sAx]);
  }
  addLabel(b, x + W - 12, inYTop - 5, "x", ["x"], { size: 10 });
  addLabel(b, x + W - 12, inYBot + 11, sAx, [sAx], { size: 10, sub: sSub });
  return { inX: x, outX: x + W };
};

const renderResidualLeaf = (
  b: SceneBuilder,
  item: CircuitRowItem,
  x: number,
  y: number,
  ctx: RowRenderCtx
): { readonly inX: number; readonly outX: number } => {
  const W = 288;
  const H = LEAF_H;
  const isBoxForm = ctx.form === "arrows-and-boxes";
  const isCached = ctx.pass === "cached";
  const opKey = item.opKey ?? "swa";
  const opLabel = item.label ?? opKey.toUpperCase();
  const opColor = resolveColorVar(item.opColor, "var(--ncd-teal)");
  const inYTop = y + LEAF_STREAM_OFFSET;
  const inYBot = inYTop + 14;
  const sAx = ctx.streamAxis;
  const sSub = ctx.streamSub;
  addBlock(
    b,
    item.id,
    item.blockTitle ?? "Residual",
    x,
    y,
    W,
    H,
    "var(--ncd-blk-residual)"
  );
  const midY = y + 92;
  const preNormX = x + 56;
  const opX = x + 112;
  const opY = midY - 16;
  const opW = 68;
  const opH = 32;
  const sumX = x + 244;
  const sumY = inYTop + 7;
  addWire(b, x, inYTop, x + 38, opY + 6, ["x"]);
  addWire(b, x, inYBot, preNormX - 14, midY, [sAx]);
  addWire(b, x + 10, inYTop, x + 64, y + 148, ["x"], { dotStart: true });
  addWire(b, x + 10, inYBot, x + 64, y + 164, [sAx], { dotStart: true });
  if (isBoxForm) {
    addNode(
      b,
      "rmsnorm",
      "Norm",
      preNormX - 20,
      midY - 12,
      42,
      24,
      "bl",
      "var(--ncd-ink)",
      { clickable: false, cut: 5 }
    );
  } else {
    b.primitives.push({
      cx: r1(preNormX),
      cy: r1(midY),
      id: uid(b, "prim"),
      kind: "rmsnorm",
      r: 12,
    });
  }
  addStraight(b, x + 38, opY + 6, opX, opY + 6, ["x"]);
  addLabel(b, x + 84, opY + 2, "x", ["x"], { size: 10 });
  addStraight(b, preNormX + (isBoxForm ? 22 : 12), midY, opX, midY, [sAx]);
  addLabel(b, x + 88, midY + 11, sAx, [sAx], { size: 10, sub: sSub });
  addNode(b, opKey, opLabel, opX, opY, opW, opH, "tr-bl", opColor, {
    cut: 7,
    expandable: item.expandable ?? true,
  });
  if (ctx.dtype !== "R") {
    addLabel(b, opX + opW / 2, opY - 5, ctx.dtype, [sAx], {
      italic: false,
      size: 8.5,
    });
  }
  if (isCached && item.kvAxis && item.kvAxis !== "") {
    addWire(b, opX - 10, y + 54, opX + 12, opY, [item.kvAxis, "h"], {
      arrowEnd: true,
      cacheWire: true,
      dashed: true,
    });
    addWire(
      b,
      opX + opW - 12,
      opY,
      opX + opW + 12,
      y + 54,
      [item.kvAxis, "h"],
      { cacheWire: true, dashed: true, dotEnd: true }
    );
    addLabel(
      b,
      opX + opW / 2,
      y + 50,
      item.kvLabel ?? "KV",
      [item.kvAxis, "h"],
      { italic: false, size: 8.5, ...(item.kvSub ? { sub: item.kvSub } : {}) }
    );
  }
  addDivider(b, x + 48, y + 132, x + 216, y + 132);
  addStraight(b, x + 64, y + 148, x + 212, y + 148, ["x"]);
  addStraight(b, x + 64, y + 164, x + 212, y + 164, [sAx]);
  addWire(b, opX + opW, opY + 6, sumX, sumY - 4, ["x"]);
  addWire(b, opX + opW, midY, sumX, sumY - 1, [sAx]);
  addWire(b, x + 212, y + 148, sumX, sumY + 2, ["x"]);
  addWire(b, x + 212, y + 164, sumX, sumY + 5, [sAx]);
  if (isBoxForm) {
    addNode(
      b,
      "add",
      "+",
      sumX - 14,
      sumY - 14,
      28,
      28,
      "rect",
      "var(--ncd-ink)",
      { clickable: false, cut: 0 }
    );
    addStraight(b, sumX + 14, sumY - 6, x + W, inYTop, ["x"]);
    addStraight(b, sumX + 14, sumY + 6, x + W, inYBot, [sAx]);
  } else {
    b.primitives.push({
      cx: r1(sumX),
      cy: r1(sumY),
      id: uid(b, "prim"),
      kind: "plus",
      r: 7,
    });
    addWire(b, sumX + 6, sumY - 2, x + W, inYTop, ["x"]);
    addWire(b, sumX + 6, sumY + 2, x + W, inYBot, [sAx]);
  }
  addLabel(b, x + W - 12, inYTop - 5, "x", ["x"], { size: 10 });
  addLabel(b, x + W - 12, inYBot + 11, sAx, [sAx], { size: 10, sub: sSub });
  return { inX: x, outX: x + W };
};

const renderEmbeddingLeaf = (
  b: SceneBuilder,
  item: CircuitRowItem,
  x: number,
  y: number,
  ctx: RowRenderCtx
): { readonly inX: number; readonly outX: number } => {
  const embX = x + 132;
  const embY = y + LEAF_STREAM_OFFSET - 14;
  addStraight(b, x, embY + 8, embX, embY + 8, ["x"]);
  addStraight(b, x, embY + 24, embX, embY + 24, [ctx.vocabAxis], {
    arrowEnd: true,
  });
  addLabel(b, x + 22, embY + 3, "x", ["x"], { size: 11 });
  addLabel(b, x + 36, embY + 20, ctx.vocabAxis, [ctx.vocabAxis], {
    overline: true,
    size: 11,
    sub: ctx.vocabSub,
  });
  addBlock(
    b,
    item.id,
    item.blockTitle ?? "Embedding",
    embX - 18,
    embY - 20,
    74,
    68,
    resolveColorVar(item.stroke, "var(--ncd-blk-rose)")
  );
  addNode(
    b,
    item.opKey ?? "emb",
    item.label ?? "E",
    embX + 4,
    embY + 2,
    30,
    30,
    "bl",
    "var(--ncd-ink)",
    { cut: 7 }
  );
  addWire(b, embX + 34, embY + 10, x + 230, y + LEAF_STREAM_OFFSET, ["x"]);
  addWire(b, embX + 34, embY + 22, x + 230, y + LEAF_STREAM_OFFSET + 14, [
    ctx.streamAxis,
  ]);
  addLabel(b, embX + 64, embY + 10, "x", ["x"], { size: 10 });
  addLabel(b, embX + 70, embY + 30, ctx.streamAxis, [ctx.streamAxis], {
    size: 10,
    sub: ctx.streamSub,
  });
  return { inX: x, outX: x + 230 };
};

const renderOutputLogitsLeaf = (
  b: SceneBuilder,
  item: CircuitRowItem,
  x: number,
  y: number,
  ctx: RowRenderCtx
): { readonly inX: number; readonly outX: number } => {
  const outBlkX = x + 14;
  const outBlkY = y + LEAF_STREAM_OFFSET - 44;
  const inYTop = y + LEAF_STREAM_OFFSET;
  const inYBot = inYTop + 14;
  const isBoxForm = ctx.form === "arrows-and-boxes";
  addBlock(
    b,
    item.id,
    item.blockTitle ?? "Output Logits",
    outBlkX,
    outBlkY,
    132,
    84,
    resolveColorVar(item.stroke, "var(--ncd-blk-rose)")
  );
  addStraight(b, x, inYTop, outBlkX + 76, inYTop, ["x"]);
  addStraight(b, x, inYBot, outBlkX + 22, inYBot, [ctx.streamAxis]);
  if (isBoxForm) {
    addNode(
      b,
      "rmsnorm",
      "Norm",
      outBlkX + 14,
      inYBot - 12,
      38,
      24,
      "bl",
      "var(--ncd-ink)",
      { clickable: false, cut: 5 }
    );
  } else {
    b.primitives.push({
      cx: r1(outBlkX + 34),
      cy: r1(inYBot),
      id: uid(b, "prim"),
      kind: "rmsnorm",
      r: 12,
    });
  }
  addStraight(
    b,
    outBlkX + (isBoxForm ? 52 : 46),
    inYBot,
    outBlkX + 76,
    inYBot,
    [ctx.streamAxis]
  );
  addLabel(b, outBlkX + 61, inYBot + 11, ctx.streamAxis, [ctx.streamAxis], {
    size: 9.5,
    sub: ctx.streamSub,
  });
  addNode(
    b,
    item.opKey ?? "logits",
    item.label ?? "W",
    outBlkX + 76,
    inYTop - 8,
    42,
    34,
    "bl",
    "var(--ncd-ink)",
    { cut: 7, sup: item.sup ?? "L" }
  );
  addStraight(b, outBlkX + 118, inYTop, x + 268, inYTop, ["x"]);
  addStraight(b, outBlkX + 118, inYBot, x + 268, inYBot, [ctx.vocabAxis]);
  addLabel(b, outBlkX + 148, inYTop - 5, "x", ["x"], { size: 11 });
  addLabel(b, outBlkX + 158, inYBot + 12, ctx.vocabAxis, [ctx.vocabAxis], {
    overline: true,
    size: 11,
    sub: ctx.vocabSub,
  });
  return { inX: x, outX: x + 268 };
};

const renderRowItem = (
  b: SceneBuilder,
  item: CircuitRowItem,
  x: number,
  rowStreamY: number,
  ctx: RowRenderCtx
): { readonly inX: number; readonly outX: number } => {
  const leafTop = rowStreamY - LEAF_STREAM_OFFSET;
  if (item.kind === "embedding") {
    return renderEmbeddingLeaf(b, item, x, leafTop, ctx);
  }
  if (item.kind === "gated-residual") {
    return renderGatedResidualLeaf(b, item, x, leafTop, ctx);
  }
  if (item.kind === "residual") {
    return renderResidualLeaf(b, item, x, leafTop, ctx);
  }
  if (item.kind === "output-logits") {
    return renderOutputLogitsLeaf(b, item, x, leafTop, ctx);
  }
  const m = measureRowItem(item);
  const boxTop = leafTop - m.padTop;
  const hasLeftBrk = Boolean(
    item.repeatOpen ?? (item.repeat && item.repeat !== "")
  );
  const hasRightBrk = Boolean(item.repeatClose);
  const padL = hasLeftBrk ? 24 : 14;
  const boxX = x + (hasLeftBrk ? 10 : 0);
  const boxW = m.w - (hasLeftBrk ? 10 : 0) - (hasRightBrk ? 8 : 0);
  if (hasLeftBrk) {
    addBracket(b, item.repeat ?? "", boxX - 8, boxTop - 2, m.h + 4, "left");
  }
  addBlock(
    b,
    item.id,
    item.title ?? "Group",
    boxX,
    boxTop,
    boxW,
    m.h,
    resolveColorVar(item.stroke, "var(--ncd-blk-layer)"),
    {
      clickable: true,
      ...(item.openLeft ? { openLeft: true } : {}),
      ...(item.openRight ? { openRight: true } : {}),
    }
  );
  const children = item.items ?? [];
  const gap = 18;
  let curX = x + padL;
  let firstInX = curX;
  let prevOutX = -1;
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i] as CircuitRowItem;
    const cm = measureRowItem(child);
    const placed = renderRowItem(b, child, curX, rowStreamY, ctx);
    if (i === 0) {
      firstInX = placed.inX;
      if (firstInX > x) {
        addStraight(b, x, rowStreamY, firstInX, rowStreamY, ["x"]);
        addStraight(b, x, rowStreamY + 14, firstInX, rowStreamY + 14, [
          ctx.streamAxis,
        ]);
      }
    } else if (prevOutX >= 0 && placed.inX > prevOutX) {
      addStraight(b, prevOutX, rowStreamY, placed.inX, rowStreamY, ["x"]);
      addStraight(b, prevOutX, rowStreamY + 14, placed.inX, rowStreamY + 14, [
        ctx.streamAxis,
      ]);
    }
    prevOutX = placed.outX;
    curX += cm.w + gap;
  }
  if (hasRightBrk) {
    addBracket(b, "", boxX + boxW + 6, boxTop - 2, m.h + 4, "right");
  }
  const endX = x + m.w;
  if (prevOutX >= 0 && endX > prevOutX) {
    addStraight(b, prevOutX, rowStreamY, endX, rowStreamY, ["x"]);
    addStraight(b, prevOutX, rowStreamY + 14, endX, rowStreamY + 14, [
      ctx.streamAxis,
    ]);
  }
  return { inX: x, outX: endX };
};

export const compileDeclarativeRows = (
  payload: CircuitDiagramPayload,
  rows: readonly CircuitRowSpec[]
): CircuitScene => {
  const b = makeBuilder();
  const form = payload.form ?? "all-broadcasted";
  const pass = payload.pass ?? "decode";
  const dtype = payload.dtype ?? "R";
  let cursorY = 24;
  let maxRowW = 860;
  const rowGap = 30;
  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx] as CircuitRowSpec;
    const ctx: RowRenderCtx = {
      dtype,
      form,
      pass,
      streamAxis: row.streamAxis ?? "m",
      streamSub: row.streamSub ?? "8192",
      vocabAxis: row.vocabAxis ?? "v",
      vocabSub: row.vocabSub ?? "262144",
    };
    let maxPadTop = 0;
    let maxH = LEAF_H;
    for (const item of row.items) {
      const m = measureRowItem(item);
      if (m.padTop > maxPadTop) {
        maxPadTop = m.padTop;
      }
      if (m.h > maxH) {
        maxH = m.h;
      }
    }
    const rowStreamY = cursorY + maxPadTop + LEAF_STREAM_OFFSET;
    b.rowCenters.push({ row: rIdx + 1, y: r1(cursorY + maxH / 2) });
    let curX = row.leftCont ? 62 : 20;
    if (row.leftCont) {
      b.continuations.push({
        direction: "left",
        id: `cont-r${rIdx + 1}-in`,
        targetRow: Math.max(1, rIdx),
        x: 24,
        y: r1(rowStreamY + 7),
      });
      addStraight(b, 32, rowStreamY, curX, rowStreamY, ["x"]);
      addStraight(b, 32, rowStreamY + 14, curX, rowStreamY + 14, [
        ctx.streamAxis,
      ]);
      addLabel(b, 46, rowStreamY - 5, "x", ["x"], { size: 10 });
      addLabel(b, 48, rowStreamY + 26, ctx.streamAxis, [ctx.streamAxis], {
        size: 10,
        sub: ctx.streamSub,
      });
    }
    let prevOutX = -1;
    const gap = 22;
    for (let i = 0; i < row.items.length; i += 1) {
      const item = row.items[i] as CircuitRowItem;
      const m = measureRowItem(item);
      const placed = renderRowItem(b, item, curX, rowStreamY, ctx);
      if (prevOutX >= 0 && placed.inX > prevOutX) {
        addStraight(b, prevOutX, rowStreamY, placed.inX, rowStreamY, ["x"]);
        addStraight(b, prevOutX, rowStreamY + 14, placed.inX, rowStreamY + 14, [
          ctx.streamAxis,
        ]);
      }
      prevOutX = placed.outX;
      curX += m.w + gap;
    }
    let rowEndX = prevOutX >= 0 ? prevOutX + 20 : curX;
    if (row.rightCont && prevOutX >= 0) {
      addStraight(b, prevOutX, rowStreamY, prevOutX + 36, rowStreamY, ["x"], {
        arrowEnd: true,
      });
      addStraight(
        b,
        prevOutX,
        rowStreamY + 14,
        prevOutX + 36,
        rowStreamY + 14,
        [ctx.streamAxis],
        { arrowEnd: true }
      );
      b.continuations.push({
        direction: "right",
        id: `cont-r${rIdx + 1}-out`,
        targetRow: Math.min(rows.length, rIdx + 2),
        x: r1(prevOutX + 46),
        y: r1(rowStreamY + 7),
      });
      rowEndX = prevOutX + 68;
    }
    if (rowEndX > maxRowW) {
      maxRowW = rowEndX;
    }
    cursorY += maxH + rowGap;
  }
  return {
    blocks: b.blocks,
    brackets: b.brackets,
    continuations: b.continuations,
    dividers: b.dividers,
    height: r1(Math.max(300, cursorY + 12)),
    labels: b.labels,
    nodes: b.nodes,
    primitives: b.primitives,
    rowCenters: b.rowCenters,
    scope: "top",
    title: payload.title ?? "Neural Circuit",
    width: r1(maxRowW + 16),
    wires: b.wires,
  };
};

export const compileCircuitScene = (
  payload: CircuitDiagramPayload
): CircuitScene => {
  const scope = payload.scope ?? "top";
  if (scope !== "top") {
    const subs = payload.subdiagrams ?? DEFAULT_SUBDIAGRAMS;
    const subSpec = subs[scope] ?? DEFAULT_SUBDIAGRAMS[scope];
    if (subSpec) {
      if (subSpec.kind === "attention") {
        return compileAttentionSubdiagram(payload, subSpec, scope);
      }
      if (subSpec.kind === "moe") {
        return compileMoeSubdiagram(payload, subSpec, scope);
      }
      if (subSpec.kind === "mlp") {
        return compileMlpSubdiagram(subSpec, scope);
      }
      return compileRGateSubdiagram(subSpec, scope);
    }
  }
  const rows =
    payload.rows && payload.rows.length > 0 ? payload.rows : DEFAULT_ERGO_ROWS;
  return compileDeclarativeRows(payload, rows);
};
