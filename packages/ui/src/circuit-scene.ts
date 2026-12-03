// Generated from specs/ui/circuit-scene.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Generic declarative compositional Neural Circuit Diagram scene-graph compiler for @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { chamferCutSize, cubicWireControlOffset } from "./circuit-layout-kernel.ts";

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
  readonly opKey?: string;
  readonly openLeft?: boolean;
  readonly openRight?: boolean;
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

const DEFAULT_ERGO_ROWS: readonly CircuitRowSpec[] = [{ "id": "row-1", "items": [{ "id": "blk-embedding", "kind": "embedding", "label": "E", "opKey": "emb" }, { "id": "blk-layer-0", "items": [{ "id": "blk-l0-swa", "kind": "gated-residual", "kvAxis": "w", "kvLabel": "KV w", "kvSub": "512", "label": "SWA", "opColor": "teal", "opKey": "swa", "rhoSup": "A" }, { "id": "blk-l0-mlp", "kind": "gated-residual", "label": "MLP", "opColor": "green", "opKey": "mlp", "rhoSup": "F" }], "kind": "group", "title": "Layer 0" }], "rightCont": true }, { "id": "row-2", "items": [{ "id": "blk-l13-r2", "items": [{ "id": "blk-l13-swa-group", "items": [{ "id": "blk-l13-swa", "kind": "gated-residual", "kvAxis": "w", "kvLabel": "KV w", "kvSub": "512", "label": "SWA", "opColor": "teal", "opKey": "swa", "rhoSup": "A" }, { "id": "blk-l13-moe1", "kind": "gated-residual", "label": "MoE", "opColor": "orange", "opKey": "moe", "rhoSup": "F" }], "kind": "group", "repeat": "2", "repeatClose": true, "repeatOpen": true, "title": "Sliding Window Layers" }, { "id": "blk-l13-full", "kind": "gated-residual", "kvAxis": "r", "kvLabel": "KV x", "label": "Full", "opColor": "purple", "opKey": "full", "rhoSup": "A" }], "kind": "group", "openRight": true, "title": "Layers 1 to 3" }], "leftCont": true, "rightCont": true }, { "id": "row-3", "items": [{ "id": "blk-l13-r3", "items": [{ "id": "blk-l13-moe2", "kind": "gated-residual", "label": "MoE", "opColor": "orange", "opKey": "moe", "rhoSup": "F" }], "kind": "group", "openLeft": true, "title": "Layers 1 to 3" }, { "id": "blk-l463-r3", "items": [{ "id": "blk-l463-swa-group", "items": [{ "id": "blk-l463-swa", "kind": "gated-residual", "kvAxis": "w", "kvLabel": "KV w", "kvSub": "512", "label": "SWA", "opColor": "teal", "opKey": "swa", "rhoSup": "A" }, { "id": "blk-l463-moe1", "kind": "gated-residual", "label": "MoE", "opColor": "orange", "opKey": "moe", "rhoSup": "F" }], "kind": "group", "repeat": "3", "repeatClose": true, "repeatOpen": true, "title": "Sliding Window Layers" }], "kind": "group", "openRight": true, "repeat": "15", "repeatOpen": true, "title": "Layers 4 to 63" }], "leftCont": true, "rightCont": true }, { "id": "row-4", "items": [{ "id": "blk-l463-r4", "items": [{ "id": "blk-l463-full", "kind": "gated-residual", "kvAxis": "r", "kvLabel": "KV x", "label": "Full", "opColor": "purple", "opKey": "full", "rhoSup": "A" }, { "id": "blk-l463-moe2", "kind": "gated-residual", "label": "MoE", "opColor": "orange", "opKey": "moe", "rhoSup": "F" }], "kind": "group", "openLeft": true, "repeatClose": true, "title": "Layers 4 to 63" }, { "id": "blk-logits", "kind": "output-logits", "label": "W", "opKey": "logits", "sup": "L" }], "leftCont": true }];

const DEFAULT_SUBDIAGRAMS: Readonly<Record<string, CircuitSubdiagramSpec>> = { "full": { "coreLabel": "CoreF", "kind": "attention", "kvAxis": "r", "kvBase": "r", "kvSub": "", "title": "Full Attention", "windowed": false }, "mlp": { "activation": "SiLU", "denseSub": "32768", "kind": "mlp", "title": "Dense MLP (Layer 0 · SwiGLU)" }, "moe": { "expertSub": "4096", "expertsSub": "256", "kind": "moe", "sharedSub": "8192", "title": "Mixture of Experts (256 Experts, Top-8)", "topK": "8" }, "rgate": { "kind": "rgate", "title": "Residual Gate (RGate)" }, "swa": { "coreLabel": "CoreW", "kind": "attention", "kvAxis": "w", "kvBase": "w", "kvSub": "512", "title": "Sliding Window Attention", "windowed": true } };

const makeBuilder = (): SceneBuilder =>
  ({ "blocks": [], "brackets": [], "continuations": [], "dividers": [], "labels": [], "nextId": 1, "nodes": [], "primitives": [], "rowCenters": [], "wires": [] });

const uid = (b: SceneBuilder, prefix: string): string => {
  const n = b.nextId;
  b.nextId = n + 1;
  return `${prefix}-${n}`;
};

const r1 = (v: number): number =>
  Math.round((v * 10)) / 10;

const resolveColorVar = (token: string | undefined, fallback: string): string => {
  if (!(token)) {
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

export const buildPolygonPoints = (x: number, y: number, w: number, h: number, variant: "bl" | "tr-bl" | "window" | "rect", desiredCut: number): string => {
  const c = chamferCutSize(w, h, desiredCut);
  const x2 = r1((x + w));
  const y2 = r1((y + h));
  const rx = r1(x);
  const ry = r1(y);
  if (variant === "window") {
    const midY = r1((y + (h / 2)));
    const tip = r1((x + (c * 1.15)));
    return `${tip} ${ry} ${x2} ${ry} ${x2} ${y2} ${tip} ${y2} ${rx} ${midY}`;
  }
  if (variant === "bl") {
    return `${rx} ${ry} ${x2} ${ry} ${x2} ${y2} ${r1((x + c))} ${y2} ${rx} ${r1(((y + h) - c))}`;
  }
  if (variant === "tr-bl") {
    return `${rx} ${ry} ${r1(((x + w) - c))} ${ry} ${x2} ${r1((y + c))} ${x2} ${y2} ${r1((x + c))} ${y2} ${rx} ${r1(((y + h) - c))}`;
  }
  return `${rx} ${ry} ${x2} ${ry} ${x2} ${y2} ${rx} ${y2}`;
};

export const buildCubicPath = (x1: number, y1: number, x2: number, y2: number): string => {
  const off = cubicWireControlOffset((x2 - x1), 14, 90);
  const cx1 = r1((x1 + off));
  const cx2 = r1((x2 - off));
  return `M ${r1(x1)} ${r1(y1)} C ${cx1} ${r1(y1)}, ${cx2} ${r1(y2)}, ${r1(x2)} ${r1(y2)}`;
};

const addWire = (b: SceneBuilder, x1: number, y1: number, x2: number, y2: number, axes: readonly string[], opts?: {
    readonly arrowEnd?: boolean;
    readonly cacheWire?: boolean;
    readonly dashed?: boolean;
    readonly dotEnd?: boolean;
    readonly dotStart?: boolean;
  }): void => {
  const w: SceneWire = { axes, "d": buildCubicPath(x1, y1, x2, y2), "id": uid(b, "w"), ...((opts?.arrowEnd ? { "arrowEnd": true } : {  })), ...((opts?.cacheWire ? { "cacheWire": true } : {  })), ...((opts?.dashed ? { "dashed": true } : {  })), ...((opts?.dotEnd ? { "dotEnd": true } : {  })), ...((opts?.dotStart ? { "dotStart": true } : {  })) };
  b.wires.push(w);
};

const addStraight = (b: SceneBuilder, x1: number, y1: number, x2: number, y2: number, axes: readonly string[], opts?: {
    readonly arrowEnd?: boolean;
    readonly cacheWire?: boolean;
    readonly dashed?: boolean;
    readonly dotEnd?: boolean;
    readonly dotStart?: boolean;
  }): void => {
  const w: SceneWire = { axes, "d": `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}`, "id": uid(b, "w"), ...((opts?.arrowEnd ? { "arrowEnd": true } : {  })), ...((opts?.cacheWire ? { "cacheWire": true } : {  })), ...((opts?.dashed ? { "dashed": true } : {  })), ...((opts?.dotEnd ? { "dotEnd": true } : {  })), ...((opts?.dotStart ? { "dotStart": true } : {  })) };
  b.wires.push(w);
};

const addDivider = (b: SceneBuilder, x1: number, y1: number, x2: number, y2: number): void => {
  const d = Math.abs((y2 - y1)) < 0.5 ? `M ${r1(x1)} ${r1(y1)} L ${r1(x2)} ${r1(y2)}` : buildCubicPath(x1, y1, x2, y2);
  b.dividers.push({ d, "id": uid(b, "div") });
};

const addLabel = (b: SceneBuilder, x: number, y: number, base: string, axes: readonly string[], opts?: {
    readonly anchor?: "start" | "middle" | "end";
    readonly italic?: boolean;
    readonly overline?: boolean;
    readonly size?: number;
    readonly sub?: string;
    readonly suffix?: string;
    readonly sup?: string;
  }): void => {
  b.labels.push({ "anchor": opts?.anchor ?? "middle", axes, base, "id": uid(b, "lbl"), "italic": opts?.italic ?? true, ...((opts?.overline ? { "overline": true } : {  })), ...((opts?.size !== undefined ? { "size": opts.size } : {  })), ...((opts?.sub ? { "sub": opts.sub } : {  })), ...((opts?.suffix ? { "suffix": opts.suffix } : {  })), ...((opts?.sup ? { "sup": opts.sup } : {  })), "x": r1(x), "y": r1(y) });
};

const addNode = (b: SceneBuilder, opKey: string, label: string, x: number, y: number, w: number, h: number, variant: "bl" | "tr-bl" | "window" | "rect", stroke: string, opts?: {
    readonly clickable?: boolean;
    readonly cut?: number;
    readonly expandable?: boolean;
    readonly fill?: string;
    readonly sub?: string;
    readonly sup?: string;
  }): void => {
  b.nodes.push({ "clickable": opts?.clickable ?? true, "expandable": opts?.expandable ?? false, "fill": opts?.fill ?? "var(--ncd-node-fill)", "h": r1(h), "id": uid(b, `node-${opKey}`), label, opKey, "points": buildPolygonPoints(x, y, w, h, variant, (opts?.cut ?? 9)), stroke, ...((opts?.sub ? { "sub": opts.sub } : {  })), ...((opts?.sup ? { "sup": opts.sup } : {  })), "w": r1(w), "x": r1(x), "y": r1(y) });
};

const addBlock = (b: SceneBuilder, id: string, title: string, x: number, y: number, w: number, h: number, stroke: string, opts?: {
    readonly clickable?: boolean;
    readonly fill?: string;
    readonly openLeft?: boolean;
    readonly openRight?: boolean;
    readonly titleSize?: number;
  }): void => {
  b.blocks.push({ "clickable": opts?.clickable ?? true, "fill": opts?.fill ?? "none", "h": r1(h), id, ...((opts?.openLeft ? { "openLeft": true } : {  })), ...((opts?.openRight ? { "openRight": true } : {  })), stroke, title, ...((opts?.titleSize !== undefined ? { "titleSize": opts.titleSize } : {  })), "w": r1(w), "x": r1(x), "y": r1(y) });
};

const addBracket = (b: SceneBuilder, count: string, x: number, y: number, h: number, side: "left" | "right"): void => {
  b.brackets.push({ count, "h": r1(h), "id": uid(b, "brk"), side, "x": r1(x), "y": r1(y) });
};

const measureRowItem = (item: CircuitRowItem): ItemBoxMetrics => {
  if (item.kind === "embedding") {
    return { "h": LEAF_H, "padTop": 0, "w": 230 };
  }
  if (item.kind === "gated-residual") {
    return { "h": LEAF_H, "padTop": 0, "w": 372 };
  }
  if (item.kind === "residual") {
    return { "h": LEAF_H, "padTop": 0, "w": 288 };
  }
  if (item.kind === "output-logits") {
    return { "h": LEAF_H, "padTop": 0, "w": 268 };
  }
  const children = item.items ?? [];
  const gap = 18;
  let totalW = 0;
  let maxH = LEAF_H;
  let maxPadTop = 0;
  for (let i = 0; i < children.length; i += 1) {
    const m = measureRowItem((children[i] as CircuitRowItem));
    totalW += (m.w + (i > 0 ? gap : 0));
    if (m.h > maxH) {
      maxH = m.h;
    }
    if (m.padTop > maxPadTop) {
      maxPadTop = m.padTop;
    }
  }
  const hasLeftBrk = Boolean((item.repeatOpen ?? (item.repeat && (item.repeat !== ""))));
  const hasRightBrk = Boolean(item.repeatClose);
  const padL = hasLeftBrk ? 24 : 14;
  const padR = hasRightBrk ? 22 : 14;
  const headerH = 22;
  const padBot = 12;
  return { "h": ((maxH + headerH) + padBot), "padTop": (maxPadTop + headerH), "w": Math.max(120, ((totalW + padL) + padR)) };
};

const renderGatedResidualLeaf = (b: SceneBuilder, item: CircuitRowItem, x: number, y: number, ctx: RowRenderCtx): { readonly inX: number; readonly outX: number } => {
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
  addBlock(b, item.id, (item.blockTitle ?? "Gated Residual"), x, y, W, H, "var(--ncd-blk-residual)");
  addBlock(b, `${item.id}-sum`, "Gated Sum", (x + 248), (y + 20), 112, 160, "var(--ncd-blk-sum)", { "clickable": true });
  const rhoX = x + 60;
  const rhoY = y + 36;
  addNode(b, "rgate", "ρ", rhoX, rhoY, 36, 26, "bl", "var(--ncd-ink)", { "cut": 7, "sup": (item.rhoSup ?? "A") });
  addStraight(b, (rhoX + 36), (rhoY + 13), (x + 124), (rhoY + 13), [sAx]);
  addLabel(b, (rhoX + 50), (rhoY + 8), sAx, [sAx], { "size": 10, "sub": sSub });
  const rgX = x + 124;
  const rgY = y + 30;
  addNode(b, "rgate", "RGate", rgX, rgY, 68, 38, "tr-bl", "var(--ncd-blue)", { "cut": 8, "expandable": true });
  const gateTopY = rgY + 10;
  const gateBotY = rgY + 30;
  addStraight(b, (rgX + 68), gateTopY, (x + 286), gateTopY, [sAx]);
  addLabel(b, (rgX + 92), (gateTopY - 4), sAx, [sAx], { "size": 10, "sub": sSub });
  addDivider(b, (rgX + 74), (rgY + 20), (x + 284), (rgY + 20));
  addStraight(b, (rgX + 68), gateBotY, (x + 266), gateBotY, [sAx]);
  addLabel(b, (rgX + 92), (gateBotY + 11), sAx, [sAx], { "size": 10, "sub": sSub });
  const midY = y + 112;
  const preNormX = x + 56;
  const opX = x + 114;
  const opY = y + 96;
  const opW = 62;
  const opH = 30;
  const postNormX = x + 212;
  addWire(b, x, inYTop, (x + 40), (midY - 10), ["x"]);
  addWire(b, x, inYBot, (preNormX - 14), midY, [sAx]);
  addWire(b, (x + 8), inYTop, (x + 64), (y + 150), ["x"], { "dotStart": true });
  addWire(b, (x + 8), inYBot, (x + 64), (y + 166), [sAx], { "dotStart": true });
  if (isBoxForm) {
    addNode(b, "rmsnorm", "Norm", (preNormX - 20), (midY - 12), 42, 24, "bl", "var(--ncd-ink)", { "clickable": false, "cut": 5 });
  } else {
    b.primitives.push({ "cx": r1(preNormX), "cy": r1(midY), "id": uid(b, "prim"), "kind": "rmsnorm", "r": 12 });
  }
  addStraight(b, (x + 40), (midY - 10), opX, (opY + 6), ["x"]);
  addLabel(b, (x + 86), (opY + 2), "x", ["x"], { "size": 10 });
  addStraight(b, (preNormX + (isBoxForm ? 22 : 12)), midY, opX, midY, [sAx]);
  addLabel(b, (x + 88), (midY + 11), sAx, [sAx], { "size": 10, "sub": sSub });
  addNode(b, opKey, opLabel, opX, opY, opW, opH, "tr-bl", opColor, { "cut": 7, "expandable": (item.expandable ?? true) });
  if (ctx.dtype !== "R") {
    addLabel(b, (opX + (opW / 2)), (opY - 5), ctx.dtype, [sAx], { "italic": false, "size": 8.5 });
  }
  if ((isCached && item.kvAxis) && (item.kvAxis !== "")) {
    addWire(b, (opX - 12), (y + 80), (opX + 12), opY, [item.kvAxis, "h"], { "arrowEnd": true, "cacheWire": true, "dashed": true });
    addWire(b, ((opX + opW) - 12), opY, ((opX + opW) + 14), (y + 80), [item.kvAxis, "h"], { "cacheWire": true, "dashed": true, "dotEnd": true });
    addLabel(b, (opX + (opW / 2)), (y + 77), (item.kvLabel ?? "KV"), [item.kvAxis, "h"], { "italic": false, "size": 8.5, ...((item.kvSub ? { "sub": item.kvSub } : {  })) });
  }
  addStraight(b, (opX + opW), (opY + 6), (x + 244), (opY + 6), ["x"]);
  addLabel(b, ((opX + opW) + 18), (opY + 2), "x", ["x"], { "size": 10 });
  addStraight(b, (opX + opW), midY, (postNormX - (isBoxForm ? 20 : 12)), midY, [sAx]);
  addLabel(b, ((opX + opW) + 18), (midY + 11), sAx, [sAx], { "size": 10, "sub": sSub });
  if (isBoxForm) {
    addNode(b, "rmsnorm", "Norm", (postNormX - 20), (midY - 12), 42, 24, "bl", "var(--ncd-ink)", { "clickable": false, "cut": 5 });
  } else {
    b.primitives.push({ "cx": r1(postNormX), "cy": r1(midY), "id": uid(b, "prim"), "kind": "rmsnorm", "r": 12 });
  }
  addDivider(b, (x + 52), (y + 136), (x + 244), (y + 136));
  addStraight(b, (x + 64), (y + 150), (x + 286), (y + 150), ["x"]);
  addStraight(b, (x + 64), (y + 166), (x + 286), (y + 166), [sAx]);
  const sumX = x + 334;
  const sumY = midY;
  addDivider(b, (x + 256), midY, (x + 314), midY);
  if (isBoxForm) {
    addNode(b, "product", "×", (x + 270), (y + 66), 26, 24, "rect", "var(--ncd-ink)", { "clickable": false, "cut": 0 });
    addNode(b, "add", "+", (x + 314), (midY - 14), 28, 28, "rect", "var(--ncd-ink)", { "clickable": false, "cut": 0 });
    addWire(b, (x + 266), gateBotY, (x + 270), (y + 74), [sAx]);
    addWire(b, (postNormX + 22), midY, (x + 270), (y + 84), [sAx]);
    addWire(b, (x + 296), (y + 78), (x + 314), (midY - 4), [sAx]);
    addWire(b, (x + 286), gateTopY, (x + 314), (midY - 10), [sAx]);
    addWire(b, (x + 244), (opY + 6), (x + 314), (midY - 12), ["x"]);
    addWire(b, (x + 286), (y + 150), (x + 314), (midY + 4), ["x"]);
    addWire(b, (x + 286), (y + 166), (x + 314), (midY + 10), [sAx]);
    addStraight(b, (x + 342), (midY - 6), (x + W), inYTop, ["x"]);
    addStraight(b, (x + 342), (midY + 6), (x + W), inYBot, [sAx]);
  } else {
    addWire(b, (x + 286), gateTopY, sumX, (sumY - 4), [sAx]);
    addWire(b, (x + 266), gateBotY, sumX, (sumY - 2), [sAx]);
    addWire(b, (x + 244), (opY + 6), sumX, (sumY - 3), ["x"]);
    addWire(b, (postNormX + 12), midY, (x + 260), (y + 84), [sAx]);
    addWire(b, (x + 260), (y + 84), sumX, sumY, [sAx]);
    addLabel(b, (x + 306), (y + 68), "x", ["x"], { "size": 10 });
    addLabel(b, (x + 312), (y + 80), sAx, [sAx], { "size": 10, "sub": sSub });
    addWire(b, (x + 286), (y + 150), sumX, (sumY + 2), ["x"]);
    addWire(b, (x + 286), (y + 166), sumX, (sumY + 4), [sAx]);
    addLabel(b, (x + 310), (y + 148), "x", ["x"], { "size": 10 });
    addLabel(b, (x + 314), (y + 162), sAx, [sAx], { "size": 10, "sub": sSub });
    b.primitives.push({ "cx": r1(sumX), "cy": r1(sumY), "id": uid(b, "prim"), "kind": "plus", "r": 7 });
    addWire(b, (sumX + 6), (sumY - 2), (x + W), inYTop, ["x"]);
    addWire(b, (sumX + 6), (sumY + 2), (x + W), inYBot, [sAx]);
  }
  addLabel(b, ((x + W) - 12), (inYTop - 5), "x", ["x"], { "size": 10 });
  addLabel(b, ((x + W) - 12), (inYBot + 11), sAx, [sAx], { "size": 10, "sub": sSub });
  return { "inX": x, "outX": (x + W) };
};

const renderResidualLeaf = (b: SceneBuilder, item: CircuitRowItem, x: number, y: number, ctx: RowRenderCtx): { readonly inX: number; readonly outX: number } => {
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
  addBlock(b, item.id, (item.blockTitle ?? "Residual"), x, y, W, H, "var(--ncd-blk-residual)");
  const midY = y + 92;
  const preNormX = x + 56;
  const opX = x + 112;
  const opY = midY - 16;
  const opW = 68;
  const opH = 32;
  const sumX = x + 244;
  const sumY = inYTop + 7;
  addWire(b, x, inYTop, (x + 38), (opY + 6), ["x"]);
  addWire(b, x, inYBot, (preNormX - 14), midY, [sAx]);
  addWire(b, (x + 10), inYTop, (x + 64), (y + 148), ["x"], { "dotStart": true });
  addWire(b, (x + 10), inYBot, (x + 64), (y + 164), [sAx], { "dotStart": true });
  if (isBoxForm) {
    addNode(b, "rmsnorm", "Norm", (preNormX - 20), (midY - 12), 42, 24, "bl", "var(--ncd-ink)", { "clickable": false, "cut": 5 });
  } else {
    b.primitives.push({ "cx": r1(preNormX), "cy": r1(midY), "id": uid(b, "prim"), "kind": "rmsnorm", "r": 12 });
  }
  addStraight(b, (x + 38), (opY + 6), opX, (opY + 6), ["x"]);
  addLabel(b, (x + 84), (opY + 2), "x", ["x"], { "size": 10 });
  addStraight(b, (preNormX + (isBoxForm ? 22 : 12)), midY, opX, midY, [sAx]);
  addLabel(b, (x + 88), (midY + 11), sAx, [sAx], { "size": 10, "sub": sSub });
  addNode(b, opKey, opLabel, opX, opY, opW, opH, "tr-bl", opColor, { "cut": 7, "expandable": (item.expandable ?? true) });
  if (ctx.dtype !== "R") {
    addLabel(b, (opX + (opW / 2)), (opY - 5), ctx.dtype, [sAx], { "italic": false, "size": 8.5 });
  }
  if ((isCached && item.kvAxis) && (item.kvAxis !== "")) {
    addWire(b, (opX - 10), (y + 54), (opX + 12), opY, [item.kvAxis, "h"], { "arrowEnd": true, "cacheWire": true, "dashed": true });
    addWire(b, ((opX + opW) - 12), opY, ((opX + opW) + 12), (y + 54), [item.kvAxis, "h"], { "cacheWire": true, "dashed": true, "dotEnd": true });
    addLabel(b, (opX + (opW / 2)), (y + 50), (item.kvLabel ?? "KV"), [item.kvAxis, "h"], { "italic": false, "size": 8.5, ...((item.kvSub ? { "sub": item.kvSub } : {  })) });
  }
  addDivider(b, (x + 48), (y + 132), (x + 216), (y + 132));
  addStraight(b, (x + 64), (y + 148), (x + 212), (y + 148), ["x"]);
  addStraight(b, (x + 64), (y + 164), (x + 212), (y + 164), [sAx]);
  addWire(b, (opX + opW), (opY + 6), sumX, (sumY - 4), ["x"]);
  addWire(b, (opX + opW), midY, sumX, (sumY - 1), [sAx]);
  addWire(b, (x + 212), (y + 148), sumX, (sumY + 2), ["x"]);
  addWire(b, (x + 212), (y + 164), sumX, (sumY + 5), [sAx]);
  if (isBoxForm) {
    addNode(b, "add", "+", (sumX - 14), (sumY - 14), 28, 28, "rect", "var(--ncd-ink)", { "clickable": false, "cut": 0 });
    addStraight(b, (sumX + 14), (sumY - 6), (x + W), inYTop, ["x"]);
    addStraight(b, (sumX + 14), (sumY + 6), (x + W), inYBot, [sAx]);
  } else {
    b.primitives.push({ "cx": r1(sumX), "cy": r1(sumY), "id": uid(b, "prim"), "kind": "plus", "r": 7 });
    addWire(b, (sumX + 6), (sumY - 2), (x + W), inYTop, ["x"]);
    addWire(b, (sumX + 6), (sumY + 2), (x + W), inYBot, [sAx]);
  }
  addLabel(b, ((x + W) - 12), (inYTop - 5), "x", ["x"], { "size": 10 });
  addLabel(b, ((x + W) - 12), (inYBot + 11), sAx, [sAx], { "size": 10, "sub": sSub });
  return { "inX": x, "outX": (x + W) };
};

const renderEmbeddingLeaf = (b: SceneBuilder, item: CircuitRowItem, x: number, y: number, ctx: RowRenderCtx): { readonly inX: number; readonly outX: number } => {
  const embX = x + 132;
  const embY = (y + LEAF_STREAM_OFFSET) - 14;
  addStraight(b, x, (embY + 8), embX, (embY + 8), ["x"]);
  addStraight(b, x, (embY + 24), embX, (embY + 24), [ctx.vocabAxis], { "arrowEnd": true });
  addLabel(b, (x + 22), (embY + 3), "x", ["x"], { "size": 11 });
  addLabel(b, (x + 36), (embY + 20), ctx.vocabAxis, [ctx.vocabAxis], { "overline": true, "size": 11, "sub": ctx.vocabSub });
  addBlock(b, item.id, (item.blockTitle ?? "Embedding"), (embX - 18), (embY - 20), 74, 68, resolveColorVar(item.stroke, "var(--ncd-blk-rose)"));
  addNode(b, (item.opKey ?? "emb"), (item.label ?? "E"), (embX + 4), (embY + 2), 30, 30, "bl", "var(--ncd-ink)", { "cut": 7 });
  addWire(b, (embX + 34), (embY + 10), (x + 230), (y + LEAF_STREAM_OFFSET), ["x"]);
  addWire(b, (embX + 34), (embY + 22), (x + 230), ((y + LEAF_STREAM_OFFSET) + 14), [ctx.streamAxis]);
  addLabel(b, (embX + 64), (embY + 10), "x", ["x"], { "size": 10 });
  addLabel(b, (embX + 70), (embY + 30), ctx.streamAxis, [ctx.streamAxis], { "size": 10, "sub": ctx.streamSub });
  return { "inX": x, "outX": (x + 230) };
};

const renderOutputLogitsLeaf = (b: SceneBuilder, item: CircuitRowItem, x: number, y: number, ctx: RowRenderCtx): { readonly inX: number; readonly outX: number } => {
  const outBlkX = x + 14;
  const outBlkY = (y + LEAF_STREAM_OFFSET) - 44;
  const inYTop = y + LEAF_STREAM_OFFSET;
  const inYBot = inYTop + 14;
  const isBoxForm = ctx.form === "arrows-and-boxes";
  addBlock(b, item.id, (item.blockTitle ?? "Output Logits"), outBlkX, outBlkY, 132, 84, resolveColorVar(item.stroke, "var(--ncd-blk-rose)"));
  addStraight(b, x, inYTop, (outBlkX + 76), inYTop, ["x"]);
  addStraight(b, x, inYBot, (outBlkX + 22), inYBot, [ctx.streamAxis]);
  if (isBoxForm) {
    addNode(b, "rmsnorm", "Norm", (outBlkX + 14), (inYBot - 12), 38, 24, "bl", "var(--ncd-ink)", { "clickable": false, "cut": 5 });
  } else {
    b.primitives.push({ "cx": r1((outBlkX + 34)), "cy": r1(inYBot), "id": uid(b, "prim"), "kind": "rmsnorm", "r": 12 });
  }
  addStraight(b, (outBlkX + (isBoxForm ? 52 : 46)), inYBot, (outBlkX + 76), inYBot, [ctx.streamAxis]);
  addLabel(b, (outBlkX + 61), (inYBot + 11), ctx.streamAxis, [ctx.streamAxis], { "size": 9.5, "sub": ctx.streamSub });
  addNode(b, (item.opKey ?? "logits"), (item.label ?? "W"), (outBlkX + 76), (inYTop - 8), 42, 34, "bl", "var(--ncd-ink)", { "cut": 7, "sup": (item.sup ?? "L") });
  addStraight(b, (outBlkX + 118), inYTop, (x + 268), inYTop, ["x"]);
  addStraight(b, (outBlkX + 118), inYBot, (x + 268), inYBot, [ctx.vocabAxis]);
  addLabel(b, (outBlkX + 148), (inYTop - 5), "x", ["x"], { "size": 11 });
  addLabel(b, (outBlkX + 158), (inYBot + 12), ctx.vocabAxis, [ctx.vocabAxis], { "overline": true, "size": 11, "sub": ctx.vocabSub });
  return { "inX": x, "outX": (x + 268) };
};

const renderRowItem = (b: SceneBuilder, item: CircuitRowItem, x: number, rowStreamY: number, ctx: RowRenderCtx): { readonly inX: number; readonly outX: number } => {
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
  const hasLeftBrk = Boolean((item.repeatOpen ?? (item.repeat && (item.repeat !== ""))));
  const hasRightBrk = Boolean(item.repeatClose);
  const padL = hasLeftBrk ? 24 : 14;
  const boxX = x + (hasLeftBrk ? 10 : 0);
  const boxW = (m.w - (hasLeftBrk ? 10 : 0)) - (hasRightBrk ? 8 : 0);
  if (hasLeftBrk) {
    addBracket(b, (item.repeat ?? ""), (boxX - 8), (boxTop - 2), (m.h + 4), "left");
  }
  addBlock(b, item.id, (item.title ?? "Group"), boxX, boxTop, boxW, m.h, resolveColorVar(item.stroke, "var(--ncd-blk-layer)"), { "clickable": true, ...((item.openLeft ? { "openLeft": true } : {  })), ...((item.openRight ? { "openRight": true } : {  })) });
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
        addStraight(b, x, (rowStreamY + 14), firstInX, (rowStreamY + 14), [ctx.streamAxis]);
      }
    } else if ((prevOutX >= 0) && (placed.inX > prevOutX)) {
      addStraight(b, prevOutX, rowStreamY, placed.inX, rowStreamY, ["x"]);
      addStraight(b, prevOutX, (rowStreamY + 14), placed.inX, (rowStreamY + 14), [ctx.streamAxis]);
    }
    prevOutX = placed.outX;
    curX += (cm.w + gap);
  }
  if (hasRightBrk) {
    addBracket(b, "", ((boxX + boxW) + 6), (boxTop - 2), (m.h + 4), "right");
  }
  const endX = x + m.w;
  if ((prevOutX >= 0) && (endX > prevOutX)) {
    addStraight(b, prevOutX, rowStreamY, endX, rowStreamY, ["x"]);
    addStraight(b, prevOutX, (rowStreamY + 14), endX, (rowStreamY + 14), [ctx.streamAxis]);
  }
  return { "inX": x, "outX": endX };
};

export const compileDeclarativeRows = (payload: CircuitDiagramPayload, rows: readonly CircuitRowSpec[]): CircuitScene => {
  const b = makeBuilder();
  const form = payload.form ?? "all-broadcasted";
  const pass = payload.pass ?? "decode";
  const dtype = payload.dtype ?? "R";
  let cursorY = 24;
  let maxRowW = 860;
  const rowGap = 30;
  for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
    const row = rows[rIdx] as CircuitRowSpec;
    const ctx: RowRenderCtx = { dtype, form, pass, "streamAxis": (row.streamAxis ?? "m"), "streamSub": (row.streamSub ?? "8192"), "vocabAxis": (row.vocabAxis ?? "v"), "vocabSub": (row.vocabSub ?? "262144") };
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
    const rowStreamY = (cursorY + maxPadTop) + LEAF_STREAM_OFFSET;
    b.rowCenters.push({ "row": (rIdx + 1), "y": r1((cursorY + (maxH / 2))) });
    let curX = row.leftCont ? 62 : 20;
    if (row.leftCont) {
      b.continuations.push({ "direction": "left", "id": `cont-r${rIdx + 1}-in`, "targetRow": Math.max(1, rIdx), "x": 24, "y": r1((rowStreamY + 7)) });
      addStraight(b, 32, rowStreamY, curX, rowStreamY, ["x"]);
      addStraight(b, 32, (rowStreamY + 14), curX, (rowStreamY + 14), [ctx.streamAxis]);
      addLabel(b, 46, (rowStreamY - 5), "x", ["x"], { "size": 10 });
      addLabel(b, 48, (rowStreamY + 26), ctx.streamAxis, [ctx.streamAxis], { "size": 10, "sub": ctx.streamSub });
    }
    let prevOutX = -1;
    const gap = 22;
    for (let i = 0; i < row.items.length; i += 1) {
      const item = row.items[i] as CircuitRowItem;
      const m = measureRowItem(item);
      const placed = renderRowItem(b, item, curX, rowStreamY, ctx);
      if ((prevOutX >= 0) && (placed.inX > prevOutX)) {
        addStraight(b, prevOutX, rowStreamY, placed.inX, rowStreamY, ["x"]);
        addStraight(b, prevOutX, (rowStreamY + 14), placed.inX, (rowStreamY + 14), [ctx.streamAxis]);
      }
      prevOutX = placed.outX;
      curX += (m.w + gap);
    }
    let rowEndX = prevOutX >= 0 ? (prevOutX + 20) : curX;
    if (row.rightCont && (prevOutX >= 0)) {
      addStraight(b, prevOutX, rowStreamY, (prevOutX + 36), rowStreamY, ["x"], { "arrowEnd": true });
      addStraight(b, prevOutX, (rowStreamY + 14), (prevOutX + 36), (rowStreamY + 14), [ctx.streamAxis], { "arrowEnd": true });
      b.continuations.push({ "direction": "right", "id": `cont-r${rIdx + 1}-out`, "targetRow": Math.min(rows.length, (rIdx + 2)), "x": r1((prevOutX + 46)), "y": r1((rowStreamY + 7)) });
      rowEndX = prevOutX + 68;
    }
    if (rowEndX > maxRowW) {
      maxRowW = rowEndX;
    }
    cursorY += (maxH + rowGap);
  }
  return { "blocks": b.blocks, "brackets": b.brackets, "continuations": b.continuations, "dividers": b.dividers, "height": r1(Math.max(300, (cursorY + 12))), "labels": b.labels, "nodes": b.nodes, "primitives": b.primitives, "rowCenters": b.rowCenters, "scope": "top", "title": (payload.title ?? "Neural Circuit"), "width": r1((maxRowW + 16)), "wires": b.wires };
};

const compileAttentionSubdiagram = (payload: CircuitDiagramPayload, spec: CircuitSubdiagramSpec, scopeId: string): CircuitScene => {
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
  addBlock(b, "blk-attn-outer", title, 16, 16, 984, 470, outerStroke, { "clickable": false, "titleSize": 22 });
  const inX = 16;
  const inYTop = 230;
  const inYBot = 248;
  addStraight(b, inX, inYTop, 68, inYTop, ["x"], { "dotEnd": true });
  addStraight(b, inX, inYBot, 68, inYBot, ["m"], { "dotEnd": true });
  addLabel(b, 42, (inYTop - 5), "x", ["x"], { "size": 12 });
  addLabel(b, 44, (inYBot + 14), "m", ["m"], { "size": 12, "sub": mSub });
  const qBlkX = 330;
  const qBlkY = 64;
  addBlock(b, "blk-queries", "Queries", qBlkX, qBlkY, 316, 124, "var(--ncd-purple)", { "fill": "var(--ncd-fill-queries)" });
  addWire(b, 68, inYTop, (qBlkX + 20), (qBlkY + 56), ["x"]);
  addWire(b, 68, inYBot, (qBlkX + 20), (qBlkY + 78), ["m"]);
  addNode(b, "wq", "W", (qBlkX + 20), (qBlkY + 42), 60, 62, "bl", "var(--ncd-ink)", { "cut": 9, "sup": "Q" });
  const qy1 = qBlkY + 34;
  const qy2 = qBlkY + 54;
  const qy3 = qBlkY + 74;
  const qy4 = qBlkY + 96;
  const qRotX = qBlkX + 216;
  addStraight(b, (qBlkX + 80), qy1, (qRotX + 74), qy1, ["x"]);
  addStraight(b, (qBlkX + 80), qy2, qRotX, qy2, ["h"]);
  addStraight(b, (qBlkX + 80), qy3, qRotX, qy3, ["g"]);
  addStraight(b, (qBlkX + 80), qy4, (qBlkX + 142), qy4, ["a"]);
  addLabel(b, (qBlkX + 104), (qy1 - 4), "x", ["x"], { "size": 11 });
  addLabel(b, (qBlkX + 104), (qy2 - 4), "h", ["h"], { "size": 11, "sub": hSub });
  addLabel(b, (qBlkX + 104), (qy3 - 4), "g", ["g"], { "size": 11, "sub": gSub });
  addLabel(b, (qBlkX + 104), (qy4 - 4), "a", ["a"], { "size": 11, "sub": aSub });
  if (isBoxForm) {
    addNode(b, "rmsnorm", "Norm", (qBlkX + 132), (qy4 - 12), 42, 24, "bl", "var(--ncd-ink)", { "clickable": false, "cut": 5 });
    addStraight(b, (qBlkX + 174), qy4, qRotX, qy4, ["a"]);
  } else {
    b.primitives.push({ "cx": r1((qBlkX + 154)), "cy": r1(qy4), "id": uid(b, "prim"), "kind": "rmsnorm", "r": 12 });
    addStraight(b, (qBlkX + 166), qy4, qRotX, qy4, ["a"]);
  }
  addLabel(b, (qBlkX + 190), (qy1 - 4), "x", ["x"], { "size": 11 });
  addLabel(b, (qBlkX + 190), (qy2 - 4), "h", ["h"], { "size": 11, "sub": hSub });
  addLabel(b, (qBlkX + 190), (qy3 - 4), "g", ["g"], { "size": 11, "sub": gSub });
  addLabel(b, (qBlkX + 190), (qy4 - 4), "a", ["a"], { "size": 11, "sub": aSub });
  addNode(b, "rot", "Rot", qRotX, (qBlkY + 46), 70, 56, "tr-bl", "var(--ncd-blue)", { "cut": 8 });
  addDivider(b, 92, 224, 654, 198);
  const kvSrcX = isWindowed ? 236 : 160;
  if (isWindowed) {
    addWire(b, 68, inYTop, 132, 250, ["x"]);
    addWire(b, 68, inYBot, 132, 266, ["m"]);
    addNode(b, "window", "Window", 132, 238, 104, 38, "window", "var(--ncd-ink)", { "cut": 10, "sub": "-1", "sup": "1" });
    addLabel(b, 252, 236, "x", ["x"], { "size": 11 });
    addLabel(b, 260, 256, kvBase, [kvAxis], { "size": 11, "sub": kvSub, "suffix": kvSuffix });
    addLabel(b, 260, 278, "m", ["m"], { "size": 11, "sub": mSub });
  } else {
    addWire(b, 68, inYTop, kvSrcX, 246, ["x"], { "dotEnd": true });
    addWire(b, 68, inYBot, kvSrcX, 264, ["m"], { "dotEnd": true });
  }
  if (pass === "cached") {
    addNode(b, "kv_cache", "KV Tape", 134, 344, 86, 30, "tr-bl", "var(--ncd-orange)", { "clickable": false, "cut": 7 });
    addWire(b, 220, 354, (qBlkX + 20), 286, [kvAxis, "h"], { "arrowEnd": true, "cacheWire": true, "dashed": true });
    addWire(b, 220, 364, 424, 412, [kvAxis, "h"], { "arrowEnd": true, "cacheWire": true, "dashed": true });
  }
  const kBlkX = 330;
  const kBlkY = 210;
  addBlock(b, "blk-keys", "Keys", kBlkX, kBlkY, 316, 126, "var(--ncd-blk-layer)", { "fill": "var(--ncd-fill-keys)" });
  const ky1 = kBlkY + 34;
  const ky2 = kBlkY + 54;
  const ky3 = kBlkY + 74;
  const ky4 = kBlkY + 96;
  const kRotX = kBlkX + 216;
  addWire(b, kvSrcX, 246, (kBlkX + 20), ky1, ["x"]);
  addWire(b, kvSrcX, 258, (kBlkX + 20), ky2, [kvAxis]);
  addWire(b, kvSrcX, 270, (kBlkX + 20), (ky3 + 8), ["m"]);
  addNode(b, "wk", "W", (kBlkX + 20), (kBlkY + 52), 60, 56, "bl", "var(--ncd-ink)", { "cut": 9, "sup": "K" });
  addStraight(b, (kBlkX + 20), ky1, (kRotX + 74), ky1, ["x"]);
  addStraight(b, (kBlkX + 20), ky2, (kRotX + 74), ky2, [kvAxis]);
  addStraight(b, (kBlkX + 80), ky3, kRotX, ky3, ["h"]);
  addStraight(b, (kBlkX + 80), ky4, (kBlkX + 142), ky4, ["a"]);
  addLabel(b, (kBlkX + 104), (ky1 - 4), "x", ["x"], { "size": 11 });
  addLabel(b, (kBlkX + 108), (ky2 - 4), kvBase, [kvAxis], { "size": 10.5, "sub": kvSub, "suffix": kvSuffix });
  addLabel(b, (kBlkX + 104), (ky3 - 4), "h", ["h"], { "size": 11, "sub": hSub });
  addLabel(b, (kBlkX + 104), (ky4 - 4), "a", ["a"], { "size": 11, "sub": aSub });
  if (isBoxForm) {
    addNode(b, "rmsnorm", "Norm", (kBlkX + 132), (ky4 - 12), 42, 24, "bl", "var(--ncd-ink)", { "clickable": false, "cut": 5 });
    addStraight(b, (kBlkX + 174), ky4, kRotX, ky4, ["a"]);
  } else {
    b.primitives.push({ "cx": r1((kBlkX + 154)), "cy": r1(ky4), "id": uid(b, "prim"), "kind": "rmsnorm", "r": 12 });
    addStraight(b, (kBlkX + 166), ky4, kRotX, ky4, ["a"]);
  }
  addLabel(b, (kBlkX + 190), (ky1 - 4), "x", ["x"], { "size": 11 });
  addLabel(b, (kBlkX + 192), (ky2 - 4), kvBase, [kvAxis], { "size": 10.5, "sub": kvSub, "suffix": kvSuffix });
  addLabel(b, (kBlkX + 190), (ky3 - 4), "h", ["h"], { "size": 11, "sub": hSub });
  addLabel(b, (kBlkX + 190), (ky4 - 4), "a", ["a"], { "size": 11, "sub": aSub });
  addNode(b, "rot", "Rot", kRotX, (kBlkY + 56), 70, 50, "tr-bl", "var(--ncd-blue)", { "cut": 8 });
  addDivider(b, 272, 344, 656, 344);
  const vBlkX = 412;
  const vBlkY = 358;
  addBlock(b, "blk-values", "Values", vBlkX, vBlkY, 108, 108, "var(--ncd-blk-values)", { "fill": "var(--ncd-fill-values)" });
  const vy1 = vBlkY + 30;
  const vy2 = vBlkY + 48;
  const vy3 = vBlkY + 66;
  const vy4 = vBlkY + 86;
  addWire(b, kvSrcX, 246, (vBlkX + 20), vy1, ["x"]);
  addWire(b, kvSrcX, 258, (vBlkX + 20), vy2, [kvAxis]);
  addWire(b, kvSrcX, 270, (vBlkX + 24), (vy3 + 10), ["m"]);
  addNode(b, "wv", "W", (vBlkX + 24), (vBlkY + 54), 60, 44, "bl", "var(--ncd-ink)", { "cut": 8, "sup": "V" });
  const coreX = 684;
  const coreY = 148;
  const coreW = 92;
  const coreH = 224;
  addNode(b, "corew", (spec.coreLabel ?? (isWindowed ? "CoreW" : "CoreF")), coreX, coreY, coreW, coreH, "tr-bl", "var(--ncd-purple)", { "cut": 10 });
  addWire(b, (qRotX + 70), qy1, coreX, (coreY + 26), ["x"]);
  addWire(b, (qRotX + 70), qy2, coreX, (coreY + 44), ["h"]);
  addWire(b, (qRotX + 70), qy3, coreX, (coreY + 62), ["g"]);
  addWire(b, (qRotX + 70), qy4, coreX, (coreY + 80), ["a"]);
  addWire(b, (kRotX + 70), ky1, coreX, (coreY + 108), ["x"]);
  addWire(b, (kRotX + 70), ky2, coreX, (coreY + 124), [kvAxis]);
  addWire(b, (kRotX + 70), ky3, coreX, (coreY + 140), ["h"]);
  addWire(b, (kRotX + 70), ky4, coreX, (coreY + 156), ["a"]);
  addWire(b, (vBlkX + 20), vy1, coreX, (coreY + 174), ["x"]);
  addWire(b, (vBlkX + 20), vy2, coreX, (coreY + 188), [kvAxis]);
  addWire(b, (vBlkX + 84), vy3, coreX, (coreY + 202), ["h"]);
  addWire(b, (vBlkX + 84), vy4, coreX, (coreY + 214), ["a"]);
  addLabel(b, (coreX - 24), (coreY + 170), "x", ["x"], { "size": 10 });
  addLabel(b, (coreX - 24), (coreY + 186), kvBase, [kvAxis], { "size": 9.5, "sub": kvSub, "suffix": kvSuffix });
  addLabel(b, (coreX - 22), (coreY + 200), "h", ["h"], { "size": 10, "sub": hSub });
  addLabel(b, (coreX - 22), (coreY + 216), "a", ["a"], { "size": 10, "sub": aSub });
  const woX = 836;
  const woY = 230;
  addStraight(b, (coreX + coreW), (woY - 12), (woX + 64), (woY - 12), ["x"], { "dotStart": true });
  addStraight(b, (coreX + coreW), (woY + 10), woX, (woY + 10), ["h"]);
  addStraight(b, (coreX + coreW), (woY + 30), woX, (woY + 30), ["g"]);
  addStraight(b, (coreX + coreW), (woY + 50), woX, (woY + 50), ["a"]);
  addLabel(b, ((coreX + coreW) + 24), (woY - 17), "x", ["x"], { "size": 11 });
  addLabel(b, ((coreX + coreW) + 24), (woY + 6), "h", ["h"], { "size": 11, "sub": hSub });
  addLabel(b, ((coreX + coreW) + 24), (woY + 26), "g", ["g"], { "size": 11, "sub": gSub });
  addLabel(b, ((coreX + coreW) + 24), (woY + 46), "a", ["a"], { "size": 11, "sub": aSub });
  addNode(b, "wo", "W", woX, woY, 64, 62, "bl", "var(--ncd-ink)", { "cut": 9, "sup": "O" });
  addWire(b, (woX + 64), (woY - 12), 996, (woY + 18), ["x"]);
  addStraight(b, (woX + 64), (woY + 34), 996, (woY + 34), ["m"]);
  addLabel(b, 944, (woY + 10), "x", ["x"], { "size": 11 });
  addLabel(b, 946, (woY + 48), "m", ["m"], { "size": 11, "sub": mSub });
  return { "blocks": b.blocks, "brackets": b.brackets, "continuations": b.continuations, "dividers": b.dividers, "height": 506, "labels": b.labels, "nodes": b.nodes, "primitives": b.primitives, "rowCenters": [{ "row": 1, "y": 252 }], "scope": scopeId, title, "width": 1016, "wires": b.wires };
};

const compileMoeSubdiagram = (payload: CircuitDiagramPayload, spec: CircuitSubdiagramSpec, scopeId: string): CircuitScene => {
  const b = makeBuilder();
  const form = payload.form ?? "all-broadcasted";
  const mSub = spec.hiddenSub ?? "8192";
  const eSub = spec.expertsSub ?? "256";
  const topK = spec.topK ?? "8";
  const fSub = spec.expertSub ?? "4096";
  const sSub = spec.sharedSub ?? "";
  const hasShared = sSub !== "";
  addBlock(b, "blk-moe-outer", spec.title, 16, 16, 940, (hasShared ? 410 : 316), "var(--ncd-orange)", { "clickable": false, "titleSize": 20 });
  const midY = hasShared ? 222 : 176;
  addStraight(b, 16, (midY - 10), 72, (midY - 10), ["x"], { "dotEnd": true });
  addStraight(b, 16, (midY + 10), 72, (midY + 10), ["m"], { "dotEnd": true });
  addLabel(b, 44, (midY - 16), "x", ["x"], { "size": 11 });
  addLabel(b, 44, (midY + 24), "m", ["m"], { "size": 11, "sub": mSub });
  addBlock(b, "blk-moe-router", `Router & Top-${topK} Gating`, 180, 62, 340, 108, "var(--ncd-blue)", { "fill": "var(--ncd-fill-queries)" });
  addWire(b, 72, (midY - 10), 210, 104, ["x"]);
  addWire(b, 72, (midY + 10), 210, 126, ["m"]);
  addNode(b, "router", "W", 210, 92, 62, 52, "bl", "var(--ncd-ink)", { "cut": 8, "sup": "R" });
  addStraight(b, 272, 110, 386, 110, ["e"]);
  addLabel(b, 326, 104, "e", ["e"], { "size": 11, "sub": eSub });
  addNode(b, "topk", "Top-k", 386, 92, 92, 48, "tr-bl", "var(--ncd-blue)", { "cut": 8 });
  addLabel(b, 558, 104, "|k|", ["k", "e"], { "size": 11, "sub": topK, "suffix": ` of e${eSub}` });
  const sumX = 786;
  const sumY = hasShared ? 242 : 210;
  if (hasShared) {
    addDivider(b, 104, 184, 720, 184);
    addBlock(b, "blk-moe-shared", "Shared Expert (Always Active)", 246, 198, 412, 86, "var(--ncd-green)", { "fill": "var(--ncd-fill-keys)" });
    addWire(b, 72, (midY - 10), 280, 232, ["x"]);
    addWire(b, 72, (midY + 10), 280, 250, ["m"]);
    addNode(b, "mlp", "Up / Gate", 280, 222, 94, 42, "tr-bl", "var(--ncd-green)", { "cut": 8 });
    addStraight(b, 374, 243, 524, 243, ["s"]);
    addLabel(b, 448, 236, "s", ["s"], { "size": 11, "sub": sSub });
    addNode(b, "mlp", "Down", 524, 222, 94, 42, "tr-bl", "var(--ncd-green)", { "cut": 8 });
    addWire(b, 618, 243, sumX, sumY, ["m", "s"]);
  }
  const routedY = hasShared ? 312 : 206;
  addDivider(b, 104, (routedY - 14), 720, (routedY - 14));
  addBracket(b, topK, 224, (routedY - 2), 96, "left");
  addBlock(b, "blk-moe-routed", "Selected Routed Experts", 236, routedY, 422, 92, "var(--ncd-orange)", { "fill": "var(--ncd-fill-values)" });
  addBracket(b, "", 664, (routedY - 2), 96, "right");
  addWire(b, 72, (midY + 10), 274, (routedY + 48), ["m"]);
  addWire(b, 478, 116, 274, (routedY + 32), ["k", "e"]);
  addNode(b, "moe", "Expert Up", 274, (routedY + 24), 104, 44, "tr-bl", "var(--ncd-orange)", { "cut": 8 });
  addStraight(b, 378, (routedY + 46), 524, (routedY + 46), ["f"]);
  addLabel(b, 450, (routedY + 39), "f", ["f"], { "size": 11, "sub": fSub });
  addNode(b, "moe", "Expert Down", 524, (routedY + 24), 108, 44, "tr-bl", "var(--ncd-orange)", { "cut": 8 });
  addWire(b, 478, 116, sumX, (sumY - 12), ["k"]);
  addWire(b, 632, (routedY + 46), sumX, (sumY + 12), ["m", "f", "k"]);
  if (form === "arrows-and-boxes") {
    addNode(b, "add", "+", (sumX - 14), (sumY - 16), 30, 32, "rect", "var(--ncd-ink)", { "clickable": false, "cut": 0 });
  } else {
    b.primitives.push({ "cx": sumX, "cy": sumY, "id": uid(b, "prim"), "kind": "plus", "r": 9 });
  }
  addStraight(b, (sumX + 14), (sumY - 8), 954, (sumY - 8), ["x"]);
  addStraight(b, (sumX + 14), (sumY + 8), 954, (sumY + 8), ["m"]);
  addLabel(b, 876, (sumY - 14), "x", ["x"], { "size": 11 });
  addLabel(b, 876, (sumY + 22), "m", ["m"], { "size": 11, "sub": mSub });
  const totalH = hasShared ? 444 : 350;
  return { "blocks": b.blocks, "brackets": b.brackets, "continuations": b.continuations, "dividers": b.dividers, "height": totalH, "labels": b.labels, "nodes": b.nodes, "primitives": b.primitives, "rowCenters": [{ "row": 1, "y": r1((totalH / 2)) }], "scope": scopeId, "title": spec.title, "width": 972, "wires": b.wires };
};

const compileMlpSubdiagram = (spec: CircuitSubdiagramSpec, scopeId: string): CircuitScene => {
  const b = makeBuilder();
  const mSub = spec.hiddenSub ?? "8192";
  const dSub = spec.denseSub ?? "32768";
  const act = spec.activation ?? "SiLU";
  addBlock(b, "blk-mlp-outer", spec.title, 16, 16, 860, 290, "var(--ncd-green)", { "clickable": false, "titleSize": 20 });
  addStraight(b, 16, 152, 84, 152, ["x"], { "dotEnd": true });
  addStraight(b, 16, 172, 84, 172, ["m"], { "dotEnd": true });
  addLabel(b, 48, 146, "x", ["x"], { "size": 11 });
  addLabel(b, 48, 186, "m", ["m"], { "size": 11, "sub": mSub });
  addWire(b, 84, 172, 188, 114, ["m"]);
  addWire(b, 84, 172, 188, 212, ["m"]);
  addNode(b, "mlp", "W", 188, 88, 72, 52, "bl", "var(--ncd-green)", { "cut": 8, "sup": "gate" });
  addNode(b, "mlp", "W", 188, 186, 72, 52, "bl", "var(--ncd-green)", { "cut": 8, "sup": "up" });
  addStraight(b, 260, 114, 376, 114, ["d"]);
  addLabel(b, 318, 108, "d", ["d"], { "size": 11, "sub": dSub });
  addNode(b, "mlp", act, 376, 92, 74, 44, "tr-bl", "var(--ncd-blue)", { "cut": 8 });
  addWire(b, 450, 114, 526, 162, ["d"]);
  addWire(b, 260, 212, 526, 172, ["d"]);
  addLabel(b, 396, 206, "d", ["d"], { "size": 11, "sub": dSub });
  addNode(b, "mlp", "×", 526, 146, 40, 40, "rect", "var(--ncd-ink)", { "clickable": false, "cut": 0 });
  addStraight(b, 566, 166, 650, 166, ["d"]);
  addLabel(b, 608, 160, "d", ["d"], { "size": 11, "sub": dSub });
  addNode(b, "mlp", "W", 650, 138, 76, 56, "bl", "var(--ncd-green)", { "cut": 8, "sup": "down" });
  addWire(b, 84, 152, 764, 152, ["x"]);
  addStraight(b, 764, 152, 874, 152, ["x"]);
  addStraight(b, 726, 172, 874, 172, ["m"]);
  addLabel(b, 804, 146, "x", ["x"], { "size": 11 });
  addLabel(b, 804, 186, "m", ["m"], { "size": 11, "sub": mSub });
  return { "blocks": b.blocks, "brackets": b.brackets, "continuations": b.continuations, "dividers": b.dividers, "height": 324, "labels": b.labels, "nodes": b.nodes, "primitives": b.primitives, "rowCenters": [{ "row": 1, "y": 162 }], "scope": scopeId, "title": spec.title, "width": 892, "wires": b.wires };
};

const compileRGateSubdiagram = (spec: CircuitSubdiagramSpec, scopeId: string): CircuitScene => {
  const b = makeBuilder();
  const mSub = spec.hiddenSub ?? "8192";
  addBlock(b, "blk-rgate-outer", spec.title, 16, 16, 740, 236, "var(--ncd-blue)", { "clickable": false, "titleSize": 20 });
  addNode(b, "rgate", "ρ", 68, 114, 48, 36, "bl", "var(--ncd-ink)", { "cut": 8, "sup": "A/F" });
  addStraight(b, 116, 132, 224, 132, ["m"]);
  addLabel(b, 170, 126, "m", ["m"], { "size": 11, "sub": mSub });
  addNode(b, "rgate", "σ(ρ)", 224, 108, 86, 48, "tr-bl", "var(--ncd-blue)", { "cut": 8 });
  addWire(b, 310, 120, 444, 96, ["m"]);
  addWire(b, 310, 144, 444, 168, ["m"]);
  addDivider(b, 344, 132, 690, 132);
  addNode(b, "rgate", "g₁ (skip)", 444, 76, 106, 40, "tr-bl", "var(--ncd-blue)", { "cut": 7 });
  addNode(b, "rgate", "g₂ (branch)", 444, 148, 106, 40, "tr-bl", "var(--ncd-blue)", { "cut": 7 });
  addStraight(b, 550, 96, 750, 96, ["m"]);
  addStraight(b, 550, 168, 750, 168, ["m"]);
  addLabel(b, 646, 90, "m", ["m"], { "size": 11, "sub": mSub });
  addLabel(b, 646, 162, "m", ["m"], { "size": 11, "sub": mSub });
  return { "blocks": b.blocks, "brackets": b.brackets, "continuations": b.continuations, "dividers": b.dividers, "height": 268, "labels": b.labels, "nodes": b.nodes, "primitives": b.primitives, "rowCenters": [{ "row": 1, "y": 132 }], "scope": scopeId, "title": spec.title, "width": 772, "wires": b.wires };
};

export const compileCircuitScene = (payload: CircuitDiagramPayload): CircuitScene => {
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
  const rows = payload.rows && (payload.rows.length > 0) ? payload.rows : DEFAULT_ERGO_ROWS;
  return compileDeclarativeRows(payload, rows);
};
