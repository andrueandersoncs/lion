/**
 * SVG primitive builders and subdiagram compilers (Attention, MoE, MLP, R-Gate) extracted from circuit-scene.
 */

import {
  chamferCutSize,
  cubicWireControlOffset,
} from "./circuit-layout-kernel.ts";
import type {
  CircuitDiagramPayload,
  CircuitScene,
  CircuitSubdiagramSpec,
  SceneBuilder,
  SceneWire,
} from "./circuit-scene.ts";

export const makeBuilder = (): SceneBuilder => ({
  blocks: [],
  brackets: [],
  continuations: [],
  dividers: [],
  labels: [],
  nextId: 1,
  nodes: [],
  primitives: [],
  rowCenters: [],
  wires: [],
});

export const uid = (b: SceneBuilder, prefix: string): string => {
  const n = b.nextId;
  b.nextId = n + 1;
  return `${prefix}-${n}`;
};

export const r1 = (v: number): number => Math.round(v * 10) / 10;

export const resolveColorVar = (
  token: string | undefined,
  fallback: string
): string => {
  if (!token) {
    return fallback;
  }
  if (token.startsWith("var(") || token.startsWith("#")) {
    return token;
  }
  if (token === "teal") {
    return "var(--ncd-teal)";
  }
  if (token === "green") {
    return "var(--ncd-green)";
  }
  if (token === "orange") {
    return "var(--ncd-orange)";
  }
  if (token === "purple") {
    return "var(--ncd-purple)";
  }
  if (token === "blue") {
    return "var(--ncd-blue)";
  }
  if (token === "rose") {
    return "var(--ncd-blk-rose)";
  }
  if (token === "residual") {
    return "var(--ncd-blk-residual)";
  }
  if (token === "layer") {
    return "var(--ncd-blk-layer)";
  }
  return "var(--ncd-ink)";
};

export const buildPolygonPoints = (
  x: number,
  y: number,
  w: number,
  h: number,
  variant: "bl" | "tr-bl" | "window" | "rect",
  desiredCut: number
): string => {
  const c = chamferCutSize(w, h, desiredCut);
  const x2 = r1(x + w);
  const y2 = r1(y + h);
  const rx = r1(x);
  const ry = r1(y);
  if (variant === "window") {
    const midY = r1(y + h / 2);
    const tip = r1(x + c * 1.15);
    return `${tip} ${ry} ${x2} ${ry} ${x2} ${y2} ${tip} ${y2} ${rx} ${midY}`;
  }
  if (variant === "bl") {
    return `${rx} ${ry} ${x2} ${ry} ${x2} ${y2} ${r1(x + c)} ${y2} ${rx} ${r1(y + h - c)}`;
  }
  if (variant === "tr-bl") {
    return `${rx} ${ry} ${r1(x + w - c)} ${ry} ${x2} ${r1(y + c)} ${x2} ${y2} ${r1(x + c)} ${y2} ${rx} ${r1(y + h - c)}`;
  }
  return `${rx} ${ry} ${x2} ${ry} ${x2} ${y2} ${rx} ${y2}`;
};

export const buildCubicPath = (
  x1: number,
  y1: number,
  x2: number,
  y2: number
): string => {
  const off = cubicWireControlOffset(x2 - x1, 14, 90);
  const cx1 = r1(x1 + off);
  const cx2 = r1(x2 - off);
  return `M ${r1(x1)} ${r1(y1)} C ${cx1} ${r1(y1)}, ${cx2} ${r1(y2)}, ${r1(x2)} ${r1(y2)}`;
};

export const addWire = (
  b: SceneBuilder,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  axes: readonly string[],
  opts?: {
    readonly arrowEnd?: boolean;
    readonly cacheWire?: boolean;
    readonly dashed?: boolean;
    readonly dotEnd?: boolean;
    readonly dotStart?: boolean;
  }
): void => {
  const w: SceneWire = {
    axes,
    d: buildCubicPath(x1, y1, x2, y2),
    id: uid(b, "w"),
    ...(opts?.arrowEnd ? { arrowEnd: true } : {}),
    ...(opts?.cacheWire ? { cacheWire: true } : {}),
    ...(opts?.dashed ? { dashed: true } : {}),
    ...(opts?.dotEnd ? { dotEnd: true } : {}),
    ...(opts?.dotStart ? { dotStart: true } : {}),
  };
  b.wires.push(w);
};

export const addStraight = (
  b: SceneBuilder,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  axes: readonly string[],
  opts?: {
    readonly arrowEnd?: boolean;
    readonly cacheWire?: boolean;
    readonly dashed?: boolean;
    readonly dotEnd?: boolean;
    readonly dotStart?: boolean;
  }
): void => {
  const w: SceneWire = {
    axes,
    d: `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}`,
    id: uid(b, "w"),
    ...(opts?.arrowEnd ? { arrowEnd: true } : {}),
    ...(opts?.cacheWire ? { cacheWire: true } : {}),
    ...(opts?.dashed ? { dashed: true } : {}),
    ...(opts?.dotEnd ? { dotEnd: true } : {}),
    ...(opts?.dotStart ? { dotStart: true } : {}),
  };
  b.wires.push(w);
};

export const addDivider = (
  b: SceneBuilder,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): void => {
  const d =
    Math.abs(y2 - y1) < 0.5
      ? `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}`
      : buildCubicPath(x1, y1, x2, y2);
  b.dividers.push({ d, id: uid(b, "div") });
};

export const addLabel = (
  b: SceneBuilder,
  x: number,
  y: number,
  base: string,
  axes: readonly string[],
  opts?: {
    readonly anchor?: "start" | "middle" | "end";
    readonly italic?: boolean;
    readonly overline?: boolean;
    readonly size?: number;
    readonly sub?: string;
    readonly suffix?: string;
    readonly sup?: string;
  }
): void => {
  b.labels.push({
    anchor: opts?.anchor ?? "middle",
    axes,
    base,
    id: uid(b, "lbl"),
    italic: opts?.italic ?? true,
    ...(opts?.overline ? { overline: true } : {}),
    ...(opts?.size === undefined ? {} : { size: opts.size }),
    ...(opts?.sub ? { sub: opts.sub } : {}),
    ...(opts?.suffix ? { suffix: opts.suffix } : {}),
    ...(opts?.sup ? { sup: opts.sup } : {}),
    x: r1(x),
    y: r1(y),
  });
};

export const addNode = (
  b: SceneBuilder,
  opKey: string,
  label: string,
  x: number,
  y: number,
  w: number,
  h: number,
  variant: "bl" | "tr-bl" | "window" | "rect",
  stroke: string,
  opts?: {
    readonly clickable?: boolean;
    readonly cut?: number;
    readonly expandable?: boolean;
    readonly fill?: string;
    readonly sub?: string;
    readonly sup?: string;
  }
): void => {
  b.nodes.push({
    clickable: opts?.clickable ?? true,
    expandable: opts?.expandable ?? false,
    fill: opts?.fill ?? "var(--ncd-node-fill)",
    h: r1(h),
    id: uid(b, `node-${opKey}`),
    label,
    opKey,
    points: buildPolygonPoints(x, y, w, h, variant, opts?.cut ?? 9),
    stroke,
    ...(opts?.sub ? { sub: opts.sub } : {}),
    ...(opts?.sup ? { sup: opts.sup } : {}),
    w: r1(w),
    x: r1(x),
    y: r1(y),
  });
};

export const addBlock = (
  b: SceneBuilder,
  id: string,
  title: string,
  x: number,
  y: number,
  w: number,
  h: number,
  stroke: string,
  opts?: {
    readonly clickable?: boolean;
    readonly fill?: string;
    readonly openLeft?: boolean;
    readonly openRight?: boolean;
    readonly titleSize?: number;
  }
): void => {
  b.blocks.push({
    clickable: opts?.clickable ?? true,
    fill: opts?.fill ?? "none",
    h: r1(h),
    id,
    ...(opts?.openLeft ? { openLeft: true } : {}),
    ...(opts?.openRight ? { openRight: true } : {}),
    stroke,
    title,
    ...(opts?.titleSize === undefined ? {} : { titleSize: opts.titleSize }),
    w: r1(w),
    x: r1(x),
    y: r1(y),
  });
};

export const addBracket = (
  b: SceneBuilder,
  count: string,
  x: number,
  y: number,
  h: number,
  side: "left" | "right"
): void => {
  b.brackets.push({
    count,
    h: r1(h),
    id: uid(b, "brk"),
    side,
    x: r1(x),
    y: r1(y),
  });
};

export const compileAttentionSubdiagram = (
  payload: CircuitDiagramPayload,
  spec: CircuitSubdiagramSpec,
  scopeId: string
): CircuitScene => {
  const b = makeBuilder();
  const form = payload.form ?? "all-broadcasted";
  const pass = payload.pass ?? "decode";
  const isBoxForm = form === "arrows-and-boxes";
  const isWindowed = spec.windowed !== false;
  const title = spec.title;
  const outerStroke = isWindowed ? "var(--ncd-teal)" : "var(--ncd-purple)";
  const kvAxis = spec.kvAxis ?? (isWindowed ? "w" : "r");
  const kvBase = spec.kvBase ?? (isWindowed ? "w" : "r");
  const kvSub = spec.kvSub ?? (isWindowed ? "512" : "");
  const kvSuffix = "|x";
  const mSub = spec.hiddenSub ?? "8192";
  const hSub = spec.kvHeadsSub ?? "8";
  const gSub = spec.qPerKvSub ?? "8";
  const aSub = spec.headSub ?? "128";
  addBlock(b, "blk-attn-outer", title, 16, 16, 984, 470, outerStroke, {
    clickable: false,
    titleSize: 22,
  });
  const inX = 16;
  const inYTop = 230;
  const inYBot = 248;
  addStraight(b, inX, inYTop, 68, inYTop, ["x"], { dotEnd: true });
  addStraight(b, inX, inYBot, 68, inYBot, ["m"], { dotEnd: true });
  addLabel(b, 42, inYTop - 5, "x", ["x"], { size: 12 });
  addLabel(b, 44, inYBot + 14, "m", ["m"], { size: 12, sub: mSub });
  const qBlkX = 330;
  const qBlkY = 64;
  addBlock(
    b,
    "blk-queries",
    "Queries",
    qBlkX,
    qBlkY,
    316,
    124,
    "var(--ncd-purple)",
    { fill: "var(--ncd-fill-queries)" }
  );
  addWire(b, 68, inYTop, qBlkX + 20, qBlkY + 56, ["x"]);
  addWire(b, 68, inYBot, qBlkX + 20, qBlkY + 78, ["m"]);
  addNode(
    b,
    "wq",
    "W",
    qBlkX + 20,
    qBlkY + 42,
    60,
    62,
    "bl",
    "var(--ncd-ink)",
    { cut: 9, sup: "Q" }
  );
  const qy1 = qBlkY + 34;
  const qy2 = qBlkY + 54;
  const qy3 = qBlkY + 74;
  const qy4 = qBlkY + 96;
  const qRotX = qBlkX + 216;
  addStraight(b, qBlkX + 80, qy1, qRotX + 74, qy1, ["x"]);
  addStraight(b, qBlkX + 80, qy2, qRotX, qy2, ["h"]);
  addStraight(b, qBlkX + 80, qy3, qRotX, qy3, ["g"]);
  addStraight(b, qBlkX + 80, qy4, qBlkX + 142, qy4, ["a"]);
  addLabel(b, qBlkX + 104, qy1 - 4, "x", ["x"], { size: 11 });
  addLabel(b, qBlkX + 104, qy2 - 4, "h", ["h"], { size: 11, sub: hSub });
  addLabel(b, qBlkX + 104, qy3 - 4, "g", ["g"], { size: 11, sub: gSub });
  addLabel(b, qBlkX + 104, qy4 - 4, "a", ["a"], { size: 11, sub: aSub });
  if (isBoxForm) {
    addNode(
      b,
      "rmsnorm",
      "Norm",
      qBlkX + 132,
      qy4 - 12,
      42,
      24,
      "bl",
      "var(--ncd-ink)",
      { clickable: false, cut: 5 }
    );
    addStraight(b, qBlkX + 174, qy4, qRotX, qy4, ["a"]);
  } else {
    b.primitives.push({
      cx: r1(qBlkX + 154),
      cy: r1(qy4),
      id: uid(b, "prim"),
      kind: "rmsnorm",
      r: 12,
    });
    addStraight(b, qBlkX + 166, qy4, qRotX, qy4, ["a"]);
  }
  addLabel(b, qBlkX + 190, qy1 - 4, "x", ["x"], { size: 11 });
  addLabel(b, qBlkX + 190, qy2 - 4, "h", ["h"], { size: 11, sub: hSub });
  addLabel(b, qBlkX + 190, qy3 - 4, "g", ["g"], { size: 11, sub: gSub });
  addLabel(b, qBlkX + 190, qy4 - 4, "a", ["a"], { size: 11, sub: aSub });
  addNode(
    b,
    "rot",
    "Rot",
    qRotX,
    qBlkY + 46,
    70,
    56,
    "tr-bl",
    "var(--ncd-blue)",
    { cut: 8 }
  );
  addDivider(b, 92, 224, 654, 198);
  const kvSrcX = isWindowed ? 236 : 160;
  if (isWindowed) {
    addWire(b, 68, inYTop, 132, 250, ["x"]);
    addWire(b, 68, inYBot, 132, 266, ["m"]);
    addNode(
      b,
      "window",
      "Window",
      132,
      238,
      104,
      38,
      "window",
      "var(--ncd-ink)",
      { cut: 10, sub: "-1", sup: "1" }
    );
    addLabel(b, 252, 236, "x", ["x"], { size: 11 });
    addLabel(b, 260, 256, kvBase, [kvAxis], {
      size: 11,
      sub: kvSub,
      suffix: kvSuffix,
    });
    addLabel(b, 260, 278, "m", ["m"], { size: 11, sub: mSub });
  } else {
    addWire(b, 68, inYTop, kvSrcX, 246, ["x"], { dotEnd: true });
    addWire(b, 68, inYBot, kvSrcX, 264, ["m"], { dotEnd: true });
  }
  if (pass === "cached") {
    addNode(
      b,
      "kv_cache",
      "KV Tape",
      134,
      344,
      86,
      30,
      "tr-bl",
      "var(--ncd-orange)",
      { clickable: false, cut: 7 }
    );
    addWire(b, 220, 354, qBlkX + 20, 286, [kvAxis, "h"], {
      arrowEnd: true,
      cacheWire: true,
      dashed: true,
    });
    addWire(b, 220, 364, 424, 412, [kvAxis, "h"], {
      arrowEnd: true,
      cacheWire: true,
      dashed: true,
    });
  }
  const kBlkX = 330;
  const kBlkY = 210;
  addBlock(
    b,
    "blk-keys",
    "Keys",
    kBlkX,
    kBlkY,
    316,
    126,
    "var(--ncd-blk-layer)",
    { fill: "var(--ncd-fill-keys)" }
  );
  const ky1 = kBlkY + 34;
  const ky2 = kBlkY + 54;
  const ky3 = kBlkY + 74;
  const ky4 = kBlkY + 96;
  const kRotX = kBlkX + 216;
  addWire(b, kvSrcX, 246, kBlkX + 20, ky1, ["x"]);
  addWire(b, kvSrcX, 258, kBlkX + 20, ky2, [kvAxis]);
  addWire(b, kvSrcX, 270, kBlkX + 20, ky3 + 8, ["m"]);
  addNode(
    b,
    "wk",
    "W",
    kBlkX + 20,
    kBlkY + 52,
    60,
    56,
    "bl",
    "var(--ncd-ink)",
    { cut: 9, sup: "K" }
  );
  addStraight(b, kBlkX + 20, ky1, kRotX + 74, ky1, ["x"]);
  addStraight(b, kBlkX + 20, ky2, kRotX + 74, ky2, [kvAxis]);
  addStraight(b, kBlkX + 80, ky3, kRotX, ky3, ["h"]);
  addStraight(b, kBlkX + 80, ky4, kBlkX + 142, ky4, ["a"]);
  addLabel(b, kBlkX + 104, ky1 - 4, "x", ["x"], { size: 11 });
  addLabel(b, kBlkX + 108, ky2 - 4, kvBase, [kvAxis], {
    size: 10.5,
    sub: kvSub,
    suffix: kvSuffix,
  });
  addLabel(b, kBlkX + 104, ky3 - 4, "h", ["h"], { size: 11, sub: hSub });
  addLabel(b, kBlkX + 104, ky4 - 4, "a", ["a"], { size: 11, sub: aSub });
  if (isBoxForm) {
    addNode(
      b,
      "rmsnorm",
      "Norm",
      kBlkX + 132,
      ky4 - 12,
      42,
      24,
      "bl",
      "var(--ncd-ink)",
      { clickable: false, cut: 5 }
    );
    addStraight(b, kBlkX + 174, ky4, kRotX, ky4, ["a"]);
  } else {
    b.primitives.push({
      cx: r1(kBlkX + 154),
      cy: r1(ky4),
      id: uid(b, "prim"),
      kind: "rmsnorm",
      r: 12,
    });
    addStraight(b, kBlkX + 166, ky4, kRotX, ky4, ["a"]);
  }
  addLabel(b, kBlkX + 190, ky1 - 4, "x", ["x"], { size: 11 });
  addLabel(b, kBlkX + 192, ky2 - 4, kvBase, [kvAxis], {
    size: 10.5,
    sub: kvSub,
    suffix: kvSuffix,
  });
  addLabel(b, kBlkX + 190, ky3 - 4, "h", ["h"], { size: 11, sub: hSub });
  addLabel(b, kBlkX + 190, ky4 - 4, "a", ["a"], { size: 11, sub: aSub });
  addNode(
    b,
    "rot",
    "Rot",
    kRotX,
    kBlkY + 56,
    70,
    50,
    "tr-bl",
    "var(--ncd-blue)",
    { cut: 8 }
  );
  addDivider(b, 272, 344, 656, 344);
  const vBlkX = 412;
  const vBlkY = 358;
  addBlock(
    b,
    "blk-values",
    "Values",
    vBlkX,
    vBlkY,
    108,
    108,
    "var(--ncd-blk-values)",
    { fill: "var(--ncd-fill-values)" }
  );
  const vy1 = vBlkY + 30;
  const vy2 = vBlkY + 48;
  const vy3 = vBlkY + 66;
  const vy4 = vBlkY + 86;
  addWire(b, kvSrcX, 246, vBlkX + 20, vy1, ["x"]);
  addWire(b, kvSrcX, 258, vBlkX + 20, vy2, [kvAxis]);
  addWire(b, kvSrcX, 270, vBlkX + 24, vy3 + 10, ["m"]);
  addNode(
    b,
    "wv",
    "W",
    vBlkX + 24,
    vBlkY + 54,
    60,
    44,
    "bl",
    "var(--ncd-ink)",
    { cut: 8, sup: "V" }
  );
  const coreX = 684;
  const coreY = 148;
  const coreW = 92;
  const coreH = 224;
  addNode(
    b,
    "corew",
    spec.coreLabel ?? (isWindowed ? "CoreW" : "CoreF"),
    coreX,
    coreY,
    coreW,
    coreH,
    "tr-bl",
    "var(--ncd-purple)",
    { cut: 10 }
  );
  addWire(b, qRotX + 70, qy1, coreX, coreY + 26, ["x"]);
  addWire(b, qRotX + 70, qy2, coreX, coreY + 44, ["h"]);
  addWire(b, qRotX + 70, qy3, coreX, coreY + 62, ["g"]);
  addWire(b, qRotX + 70, qy4, coreX, coreY + 80, ["a"]);
  addWire(b, kRotX + 70, ky1, coreX, coreY + 108, ["x"]);
  addWire(b, kRotX + 70, ky2, coreX, coreY + 124, [kvAxis]);
  addWire(b, kRotX + 70, ky3, coreX, coreY + 140, ["h"]);
  addWire(b, kRotX + 70, ky4, coreX, coreY + 156, ["a"]);
  addWire(b, vBlkX + 20, vy1, coreX, coreY + 174, ["x"]);
  addWire(b, vBlkX + 20, vy2, coreX, coreY + 188, [kvAxis]);
  addWire(b, vBlkX + 84, vy3, coreX, coreY + 202, ["h"]);
  addWire(b, vBlkX + 84, vy4, coreX, coreY + 214, ["a"]);
  addLabel(b, coreX - 24, coreY + 170, "x", ["x"], { size: 10 });
  addLabel(b, coreX - 24, coreY + 186, kvBase, [kvAxis], {
    size: 9.5,
    sub: kvSub,
    suffix: kvSuffix,
  });
  addLabel(b, coreX - 22, coreY + 200, "h", ["h"], { size: 10, sub: hSub });
  addLabel(b, coreX - 22, coreY + 216, "a", ["a"], { size: 10, sub: aSub });
  const woX = 836;
  const woY = 230;
  addStraight(b, coreX + coreW, woY - 12, woX + 64, woY - 12, ["x"], {
    dotStart: true,
  });
  addStraight(b, coreX + coreW, woY + 10, woX, woY + 10, ["h"]);
  addStraight(b, coreX + coreW, woY + 30, woX, woY + 30, ["g"]);
  addStraight(b, coreX + coreW, woY + 50, woX, woY + 50, ["a"]);
  addLabel(b, coreX + coreW + 24, woY - 17, "x", ["x"], { size: 11 });
  addLabel(b, coreX + coreW + 24, woY + 6, "h", ["h"], { size: 11, sub: hSub });
  addLabel(b, coreX + coreW + 24, woY + 26, "g", ["g"], {
    size: 11,
    sub: gSub,
  });
  addLabel(b, coreX + coreW + 24, woY + 46, "a", ["a"], {
    size: 11,
    sub: aSub,
  });
  addNode(b, "wo", "W", woX, woY, 64, 62, "bl", "var(--ncd-ink)", {
    cut: 9,
    sup: "O",
  });
  addWire(b, woX + 64, woY - 12, 996, woY + 18, ["x"]);
  addStraight(b, woX + 64, woY + 34, 996, woY + 34, ["m"]);
  addLabel(b, 944, woY + 10, "x", ["x"], { size: 11 });
  addLabel(b, 946, woY + 48, "m", ["m"], { size: 11, sub: mSub });
  return {
    blocks: b.blocks,
    brackets: b.brackets,
    continuations: b.continuations,
    dividers: b.dividers,
    height: 506,
    labels: b.labels,
    nodes: b.nodes,
    primitives: b.primitives,
    rowCenters: [{ row: 1, y: 252 }],
    scope: scopeId,
    title,
    width: 1016,
    wires: b.wires,
  };
};

export const compileMoeSubdiagram = (
  payload: CircuitDiagramPayload,
  spec: CircuitSubdiagramSpec,
  scopeId: string
): CircuitScene => {
  const b = makeBuilder();
  const form = payload.form ?? "all-broadcasted";
  const mSub = spec.hiddenSub ?? "8192";
  const eSub = spec.expertsSub ?? "256";
  const topK = spec.topK ?? "8";
  const fSub = spec.expertSub ?? "4096";
  const sSub = spec.sharedSub ?? "";
  const hasShared = sSub !== "";
  addBlock(
    b,
    "blk-moe-outer",
    spec.title,
    16,
    16,
    940,
    hasShared ? 410 : 316,
    "var(--ncd-orange)",
    { clickable: false, titleSize: 20 }
  );
  const midY = hasShared ? 222 : 176;
  addStraight(b, 16, midY - 10, 72, midY - 10, ["x"], { dotEnd: true });
  addStraight(b, 16, midY + 10, 72, midY + 10, ["m"], { dotEnd: true });
  addLabel(b, 44, midY - 16, "x", ["x"], { size: 11 });
  addLabel(b, 44, midY + 24, "m", ["m"], { size: 11, sub: mSub });
  addBlock(
    b,
    "blk-moe-router",
    `Router & Top-${topK} Gating`,
    180,
    62,
    340,
    108,
    "var(--ncd-blue)",
    { fill: "var(--ncd-fill-queries)" }
  );
  addWire(b, 72, midY - 10, 210, 104, ["x"]);
  addWire(b, 72, midY + 10, 210, 126, ["m"]);
  addNode(b, "router", "W", 210, 92, 62, 52, "bl", "var(--ncd-ink)", {
    cut: 8,
    sup: "R",
  });
  addStraight(b, 272, 110, 386, 110, ["e"]);
  addLabel(b, 326, 104, "e", ["e"], { size: 11, sub: eSub });
  addNode(b, "topk", "Top-k", 386, 92, 92, 48, "tr-bl", "var(--ncd-blue)", {
    cut: 8,
  });
  addLabel(b, 558, 104, "|k|", ["k", "e"], {
    size: 11,
    sub: topK,
    suffix: ` of e${eSub}`,
  });
  const sumX = 786;
  const sumY = hasShared ? 242 : 210;
  if (hasShared) {
    addDivider(b, 104, 184, 720, 184);
    addBlock(
      b,
      "blk-moe-shared",
      "Shared Expert (Always Active)",
      246,
      198,
      412,
      86,
      "var(--ncd-green)",
      { fill: "var(--ncd-fill-keys)" }
    );
    addWire(b, 72, midY - 10, 280, 232, ["x"]);
    addWire(b, 72, midY + 10, 280, 250, ["m"]);
    addNode(
      b,
      "mlp",
      "Up / Gate",
      280,
      222,
      94,
      42,
      "tr-bl",
      "var(--ncd-green)",
      { cut: 8 }
    );
    addStraight(b, 374, 243, 524, 243, ["s"]);
    addLabel(b, 448, 236, "s", ["s"], { size: 11, sub: sSub });
    addNode(b, "mlp", "Down", 524, 222, 94, 42, "tr-bl", "var(--ncd-green)", {
      cut: 8,
    });
    addWire(b, 618, 243, sumX, sumY, ["m", "s"]);
  }
  const routedY = hasShared ? 312 : 206;
  addDivider(b, 104, routedY - 14, 720, routedY - 14);
  addBracket(b, topK, 224, routedY - 2, 96, "left");
  addBlock(
    b,
    "blk-moe-routed",
    "Selected Routed Experts",
    236,
    routedY,
    422,
    92,
    "var(--ncd-orange)",
    { fill: "var(--ncd-fill-values)" }
  );
  addBracket(b, "", 664, routedY - 2, 96, "right");
  addWire(b, 72, midY + 10, 274, routedY + 48, ["m"]);
  addWire(b, 478, 116, 274, routedY + 32, ["k", "e"]);
  addNode(
    b,
    "moe",
    "Expert Up",
    274,
    routedY + 24,
    104,
    44,
    "tr-bl",
    "var(--ncd-orange)",
    { cut: 8 }
  );
  addStraight(b, 378, routedY + 46, 524, routedY + 46, ["f"]);
  addLabel(b, 450, routedY + 39, "f", ["f"], { size: 11, sub: fSub });
  addNode(
    b,
    "moe",
    "Expert Down",
    524,
    routedY + 24,
    108,
    44,
    "tr-bl",
    "var(--ncd-orange)",
    { cut: 8 }
  );
  addWire(b, 478, 116, sumX, sumY - 12, ["k"]);
  addWire(b, 632, routedY + 46, sumX, sumY + 12, ["m", "f", "k"]);
  if (form === "arrows-and-boxes") {
    addNode(
      b,
      "add",
      "+",
      sumX - 14,
      sumY - 16,
      30,
      32,
      "rect",
      "var(--ncd-ink)",
      { clickable: false, cut: 0 }
    );
  } else {
    b.primitives.push({
      cx: sumX,
      cy: sumY,
      id: uid(b, "prim"),
      kind: "plus",
      r: 9,
    });
  }
  addStraight(b, sumX + 14, sumY - 8, 954, sumY - 8, ["x"]);
  addStraight(b, sumX + 14, sumY + 8, 954, sumY + 8, ["m"]);
  addLabel(b, 876, sumY - 14, "x", ["x"], { size: 11 });
  addLabel(b, 876, sumY + 22, "m", ["m"], { size: 11, sub: mSub });
  const totalH = hasShared ? 444 : 350;
  return {
    blocks: b.blocks,
    brackets: b.brackets,
    continuations: b.continuations,
    dividers: b.dividers,
    height: totalH,
    labels: b.labels,
    nodes: b.nodes,
    primitives: b.primitives,
    rowCenters: [{ row: 1, y: r1(totalH / 2) }],
    scope: scopeId,
    title: spec.title,
    width: 972,
    wires: b.wires,
  };
};

export const compileMlpSubdiagram = (
  spec: CircuitSubdiagramSpec,
  scopeId: string
): CircuitScene => {
  const b = makeBuilder();
  const mSub = spec.hiddenSub ?? "8192";
  const dSub = spec.denseSub ?? "32768";
  const act = spec.activation ?? "SiLU";
  addBlock(
    b,
    "blk-mlp-outer",
    spec.title,
    16,
    16,
    860,
    290,
    "var(--ncd-green)",
    { clickable: false, titleSize: 20 }
  );
  addStraight(b, 16, 152, 84, 152, ["x"], { dotEnd: true });
  addStraight(b, 16, 172, 84, 172, ["m"], { dotEnd: true });
  addLabel(b, 48, 146, "x", ["x"], { size: 11 });
  addLabel(b, 48, 186, "m", ["m"], { size: 11, sub: mSub });
  addWire(b, 84, 172, 188, 114, ["m"]);
  addWire(b, 84, 172, 188, 212, ["m"]);
  addNode(b, "mlp", "W", 188, 88, 72, 52, "bl", "var(--ncd-green)", {
    cut: 8,
    sup: "gate",
  });
  addNode(b, "mlp", "W", 188, 186, 72, 52, "bl", "var(--ncd-green)", {
    cut: 8,
    sup: "up",
  });
  addStraight(b, 260, 114, 376, 114, ["d"]);
  addLabel(b, 318, 108, "d", ["d"], { size: 11, sub: dSub });
  addNode(b, "mlp", act, 376, 92, 74, 44, "tr-bl", "var(--ncd-blue)", {
    cut: 8,
  });
  addWire(b, 450, 114, 526, 162, ["d"]);
  addWire(b, 260, 212, 526, 172, ["d"]);
  addLabel(b, 396, 206, "d", ["d"], { size: 11, sub: dSub });
  addNode(b, "mlp", "×", 526, 146, 40, 40, "rect", "var(--ncd-ink)", {
    clickable: false,
    cut: 0,
  });
  addStraight(b, 566, 166, 650, 166, ["d"]);
  addLabel(b, 608, 160, "d", ["d"], { size: 11, sub: dSub });
  addNode(b, "mlp", "W", 650, 138, 76, 56, "bl", "var(--ncd-green)", {
    cut: 8,
    sup: "down",
  });
  addWire(b, 84, 152, 764, 152, ["x"]);
  addStraight(b, 764, 152, 874, 152, ["x"]);
  addStraight(b, 726, 172, 874, 172, ["m"]);
  addLabel(b, 804, 146, "x", ["x"], { size: 11 });
  addLabel(b, 804, 186, "m", ["m"], { size: 11, sub: mSub });
  return {
    blocks: b.blocks,
    brackets: b.brackets,
    continuations: b.continuations,
    dividers: b.dividers,
    height: 324,
    labels: b.labels,
    nodes: b.nodes,
    primitives: b.primitives,
    rowCenters: [{ row: 1, y: 162 }],
    scope: scopeId,
    title: spec.title,
    width: 892,
    wires: b.wires,
  };
};

export const compileRGateSubdiagram = (
  spec: CircuitSubdiagramSpec,
  scopeId: string
): CircuitScene => {
  const b = makeBuilder();
  const mSub = spec.hiddenSub ?? "8192";
  addBlock(
    b,
    "blk-rgate-outer",
    spec.title,
    16,
    16,
    740,
    236,
    "var(--ncd-blue)",
    { clickable: false, titleSize: 20 }
  );
  addNode(b, "rgate", "ρ", 68, 114, 48, 36, "bl", "var(--ncd-ink)", {
    cut: 8,
    sup: "A/F",
  });
  addStraight(b, 116, 132, 224, 132, ["m"]);
  addLabel(b, 170, 126, "m", ["m"], { size: 11, sub: mSub });
  addNode(b, "rgate", "σ(ρ)", 224, 108, 86, 48, "tr-bl", "var(--ncd-blue)", {
    cut: 8,
  });
  addWire(b, 310, 120, 444, 96, ["m"]);
  addWire(b, 310, 144, 444, 168, ["m"]);
  addDivider(b, 344, 132, 690, 132);
  addNode(
    b,
    "rgate",
    "g₁ (skip)",
    444,
    76,
    106,
    40,
    "tr-bl",
    "var(--ncd-blue)",
    { cut: 7 }
  );
  addNode(
    b,
    "rgate",
    "g₂ (branch)",
    444,
    148,
    106,
    40,
    "tr-bl",
    "var(--ncd-blue)",
    { cut: 7 }
  );
  addStraight(b, 550, 96, 750, 96, ["m"]);
  addStraight(b, 550, 168, 750, 168, ["m"]);
  addLabel(b, 646, 90, "m", ["m"], { size: 11, sub: mSub });
  addLabel(b, 646, 162, "m", ["m"], { size: 11, sub: mSub });
  return {
    blocks: b.blocks,
    brackets: b.brackets,
    continuations: b.continuations,
    dividers: b.dividers,
    height: 268,
    labels: b.labels,
    nodes: b.nodes,
    primitives: b.primitives,
    rowCenters: [{ row: 1, y: 132 }],
    scope: scopeId,
    title: spec.title,
    width: 772,
    wires: b.wires,
  };
};
