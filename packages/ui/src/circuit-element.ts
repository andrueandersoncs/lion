/**
 * Interactive <lion-circuit-diagram> Custom Element and SVG renderer for Neural Circuit Diagrams in @lionlang/ui.
 */

import { axisMatchesLock } from "./circuit-layout-kernel.ts";
import {
  type CircuitAxisItem,
  type CircuitDiagramPayload,
  type CircuitOpDoc,
  type CircuitScene,
  compileCircuitScene,
  type SceneBlock,
  type SceneBracket,
  type SceneLabel,
  type SceneNode,
  type ScenePrimitive,
  type SceneWire,
} from "./circuit-scene.ts";
import { escapeHtmlAttr } from "./html.ts";
import {
  createViewportController,
  type ViewportController,
} from "./viewport-controller.ts";

const CIRCUIT_CSS =
  '\n:host {\n  display: block;\n  width: 100%;\n  font-family: Inter, system-ui, -apple-system, sans-serif;\n}\n.ncd-shell {\n  --ncd-bg: #1e1e1e;\n  --ncd-toolbar-bg: #262628;\n  --ncd-toolbar-border: #3a3a3f;\n  --ncd-ink: #dedede;\n  --ncd-muted: #9a9aa2;\n  --ncd-node-fill: #303030;\n  --ncd-node-hover: #3c3c40;\n  --ncd-blue: #80c3ff;\n  --ncd-teal: #80ffd7;\n  --ncd-green: #a5ff80;\n  --ncd-orange: #f0b878;\n  --ncd-purple: #b49aff;\n  --ncd-lock: #8cc8ff;\n  --ncd-blk-rose: #fce0e1;\n  --ncd-blk-layer: #b8b8b8;\n  --ncd-blk-residual: #f1f4c1;\n  --ncd-blk-sum: #9e9e9e;\n  --ncd-blk-values: #e6c8a8;\n  --ncd-blk-selected: rgba(241, 244, 193, 0.14);\n  --ncd-fill-queries: rgba(180, 154, 255, 0.11);\n  --ncd-fill-keys: rgba(255, 255, 255, 0.04);\n  --ncd-fill-values: rgba(230, 200, 168, 0.06);\n  --ncd-popup-bg: #242426;\n  --ncd-popup-border: #48484e;\n  border: 1px solid var(--ncd-toolbar-border);\n  border-radius: 12px;\n  overflow: hidden;\n  background: var(--ncd-bg);\n  color: var(--ncd-ink);\n}\n.ncd-shell.is-light {\n  --ncd-bg: #ffffff;\n  --ncd-toolbar-bg: #f6f6f7;\n  --ncd-toolbar-border: #d0d0d8;\n  --ncd-ink: #1e1e24;\n  --ncd-muted: #4c4c56;\n  --ncd-node-fill: #f4f4f6;\n  --ncd-node-hover: #e6e6ee;\n  --ncd-blue: #1562a8;\n  --ncd-teal: #0a7a5c;\n  --ncd-green: #2f7a10;\n  --ncd-orange: #a85506;\n  --ncd-purple: #5b38b5;\n  --ncd-lock: #1565c0;\n  --ncd-blk-rose: #a84850;\n  --ncd-blk-layer: #585862;\n  --ncd-blk-residual: #7c7818;\n  --ncd-blk-sum: #70707a;\n  --ncd-blk-values: #8c6438;\n  --ncd-blk-selected: rgba(210, 196, 68, 0.22);\n  --ncd-fill-queries: rgba(107, 70, 193, 0.08);\n  --ncd-fill-keys: rgba(0, 0, 0, 0.03);\n  --ncd-fill-values: rgba(184, 102, 20, 0.06);\n  --ncd-popup-bg: #ffffff;\n  --ncd-popup-border: #c8c8d2;\n}\n.ncd-toolbar {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  justify-content: space-between;\n  gap: 8px 12px;\n  padding: 10px 14px;\n  background: var(--ncd-toolbar-bg);\n  border-bottom: 1px solid var(--ncd-toolbar-border);\n  font-size: 12px;\n}\n.ncd-toolbar-group {\n  display: flex;\n  flex-wrap: wrap;\n  align-items: center;\n  gap: 8px;\n}\n.ncd-model-select {\n  background: var(--ncd-bg);\n  color: var(--ncd-ink);\n  border: 1px solid var(--ncd-toolbar-border);\n  border-radius: 6px;\n  padding: 4px 8px;\n  font-size: 12px;\n  font-weight: 600;\n  font-family: inherit;\n  cursor: pointer;\n}\n.ncd-seg {\n  display: inline-flex;\n  border: 1px solid var(--ncd-toolbar-border);\n  border-radius: 6px;\n  overflow: hidden;\n}\n.ncd-seg-btn {\n  background: transparent;\n  color: var(--ncd-ink);\n  border: none;\n  border-right: 1px solid var(--ncd-toolbar-border);\n  padding: 4px 9px;\n  font-size: 12px;\n  font-family: inherit;\n  cursor: pointer;\n}\n.ncd-seg-btn:last-child { border-right: none; }\n.ncd-seg-btn:hover { background: rgba(140, 200, 255, 0.12); }\n.ncd-seg-btn.is-active {\n  background: rgba(154, 29, 49, 0.92);\n  color: #ffffff;\n  font-weight: 600;\n}\n.ncd-zoom-wrap {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n}\n.ncd-zoom-slider {\n  width: 96px;\n  accent-color: #9a1d31;\n}\n.ncd-breadcrumbs {\n  display: flex;\n  flex-direction: column;\n  gap: 5px;\n  padding: 10px 14px 4px;\n  background: var(--ncd-bg);\n}\n.ncd-crumb {\n  text-align: left;\n  background: rgba(255, 255, 255, 0.03);\n  color: var(--ncd-ink);\n  border: 1px solid var(--ncd-toolbar-border);\n  border-radius: 5px;\n  padding: 6px 12px;\n  font-size: 12.5px;\n  font-family: Georgia, "Times New Roman", serif;\n  cursor: pointer;\n}\n.ncd-crumb:hover { border-color: var(--ncd-blue); }\n.ncd-crumb.is-current {\n  border-left: 3px solid var(--ncd-blue);\n  font-weight: 600;\n  cursor: default;\n}\n.ncd-workspace {\n  display: grid;\n  grid-template-columns: minmax(0, 1fr) 292px;\n  min-height: 600px;\n  position: relative;\n}\n@media (max-width: 920px) {\n  .ncd-workspace {\n    grid-template-columns: minmax(0, 1fr);\n  }\n}\n.ncd-stage {\n  position: relative;\n  overflow: hidden;\n  min-height: 600px;\n  cursor: grab;\n  user-select: none;\n  background: var(--ncd-bg);\n}\n.ncd-stage.is-dragging { cursor: grabbing; }\n.ncd-canvas {\n  transform-origin: 0 0;\n  position: absolute;\n  top: 0;\n  left: 0;\n}\n.ncd-svg { display: block; overflow: visible; }\n.ncd-block-edge {\n  stroke-width: 1;\n  stroke-dasharray: 2 3;\n  pointer-events: none;\n}\n.ncd-block-fill { cursor: pointer; pointer-events: all; }\n.ncd-block-title {\n  fill: var(--ncd-ink);\n  font-family: Georgia, "Times New Roman", serif;\n  cursor: pointer;\n}\n.ncd-block-heading {\n  fill: var(--ncd-ink);\n  font-family: Georgia, "Times New Roman", serif;\n  font-weight: 500;\n  pointer-events: none;\n}\n.ncd-bracket-path {\n  stroke: var(--ncd-ink);\n  stroke-width: 1.8;\n}\n.ncd-bracket-count {\n  fill: var(--ncd-ink);\n  font-family: Georgia, "Times New Roman", serif;\n  font-size: 13px;\n}\n.ncd-divider {\n  stroke: var(--ncd-ink);\n  stroke-width: 1.3;\n  stroke-dasharray: 5 4;\n  opacity: 0.78;\n  pointer-events: none;\n}\n.ncd-wire {\n  stroke: var(--ncd-ink);\n  stroke-width: 1.05;\n  transition: stroke 120ms ease, opacity 120ms ease;\n  pointer-events: none;\n}\n.ncd-wire.is-dimmed { opacity: 0.3; }\n.ncd-wire.is-locked {\n  stroke: var(--ncd-lock);\n  stroke-width: 2.2;\n  filter: drop-shadow(0 0 3px rgba(140, 200, 255, 0.7));\n}\n.ncd-wire.is-cache {\n  stroke: var(--ncd-orange);\n  stroke-width: 1.4;\n}\n.ncd-label {\n  fill: var(--ncd-ink);\n  font-family: Georgia, "Times New Roman", serif;\n  paint-order: stroke fill;\n  stroke: var(--ncd-bg);\n  stroke-width: 3.5px;\n  stroke-linejoin: round;\n  pointer-events: none;\n}\n.ncd-label.is-dimmed { opacity: 0.32; }\n.ncd-label.is-locked {\n  fill: var(--ncd-lock);\n  font-weight: 600;\n}\n.ncd-prim-circle {\n  fill: var(--ncd-bg);\n  stroke: var(--ncd-ink);\n  stroke-width: 1.5;\n}\n.ncd-prim-tri, .ncd-prim-cross {\n  stroke: var(--ncd-ink);\n  stroke-width: 1.5;\n  stroke-linecap: round;\n  stroke-linejoin: round;\n}\n.ncd-prim-dot { fill: var(--ncd-ink); }\n.ncd-node.is-clickable { cursor: pointer; }\n.ncd-node-poly {\n  stroke-width: 1.25;\n  transition: fill 120ms ease, stroke-width 120ms ease;\n}\n.ncd-node.is-clickable:hover .ncd-node-poly {\n  fill: var(--ncd-node-hover);\n  stroke-width: 2;\n}\n.ncd-node.is-selected .ncd-node-poly {\n  stroke-width: 2.3;\n  filter: drop-shadow(0 0 4px rgba(140, 200, 255, 0.55));\n}\n.ncd-node-text {\n  fill: var(--ncd-ink);\n  font-family: Georgia, "Times New Roman", serif;\n  font-weight: 700;\n  pointer-events: none;\n}\n.ncd-cont { cursor: pointer; }\n.ncd-cont-arrow {\n  fill: var(--ncd-muted);\n  font-size: 16px;\n}\n.ncd-cont:hover .ncd-cont-arrow { fill: var(--ncd-lock); }\n.ncd-legend {\n  border-left: 1px solid var(--ncd-toolbar-border);\n  padding: 12px 10px;\n  background: var(--ncd-bg);\n  font-size: 11.5px;\n  overflow-y: auto;\n  max-height: 680px;\n}\n.ncd-legend-table {\n  width: 100%;\n  border-collapse: collapse;\n  margin-bottom: 12px;\n}\n.ncd-legend-table th {\n  text-align: left;\n  font-weight: 600;\n  padding: 4px 5px;\n  border-bottom: 1px solid var(--ncd-toolbar-border);\n  color: var(--ncd-ink);\n  font-size: 11px;\n}\n.ncd-legend-row {\n  cursor: pointer;\n  transition: background 100ms ease;\n}\n.ncd-legend-row:hover { background: rgba(140, 200, 255, 0.1); }\n.ncd-legend-row.is-locked {\n  background: rgba(140, 200, 255, 0.2);\n  color: var(--ncd-lock);\n}\n.ncd-legend-row td {\n  padding: 3.5px 5px;\n  vertical-align: baseline;\n}\n.ncd-col-sym {\n  font-family: Georgia, "Times New Roman", serif;\n  font-style: italic;\n  white-space: nowrap;\n}\n.ncd-col-size {\n  font-family: "JetBrains Mono", ui-monospace, monospace;\n  font-size: 10.5px;\n  color: var(--ncd-muted);\n  white-space: nowrap;\n}\n.ncd-col-code {\n  font-family: "JetBrains Mono", ui-monospace, monospace;\n  font-size: 9.8px;\n  white-space: nowrap;\n}\n.ncd-overline {\n  display: inline-block;\n  border-top: 1px solid currentColor;\n  line-height: 1.05;\n}\n.ncd-lock-icon { font-style: normal; margin-right: 3px; font-size: 10px; }\n.ncd-legend-hint {\n  color: var(--ncd-muted);\n  font-size: 11px;\n  padding: 4px;\n}\n.ncd-popup {\n  position: absolute;\n  top: 20px;\n  left: 24px;\n  width: min(680px, calc(100% - 48px));\n  max-height: calc(100% - 40px);\n  overflow-y: auto;\n  background: var(--ncd-popup-bg);\n  border: 1px solid var(--ncd-popup-border);\n  border-radius: 8px;\n  padding: 14px 16px;\n  box-shadow: 0 18px 48px rgba(0, 0, 0, 0.55);\n  z-index: 20;\n}\n.ncd-popup-head {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  margin-bottom: 8px;\n}\n.ncd-popup-head-left {\n  display: flex;\n  align-items: center;\n  gap: 10px;\n}\n.ncd-popup-pin {\n  font-size: 11.5px;\n  color: var(--ncd-muted);\n}\n.ncd-popup-btn {\n  background: transparent;\n  color: var(--ncd-ink);\n  border: 1px solid var(--ncd-popup-border);\n  border-radius: 5px;\n  padding: 4px 10px;\n  font-size: 12px;\n  cursor: pointer;\n}\n.ncd-popup-btn:hover {\n  border-color: var(--ncd-blue);\n  color: var(--ncd-blue);\n}\n.ncd-popup-close {\n  background: transparent;\n  color: var(--ncd-ink);\n  border: none;\n  font-size: 20px;\n  line-height: 1;\n  cursor: pointer;\n  padding: 2px 6px;\n}\n.ncd-popup-title {\n  margin: 0 0 8px;\n  font-size: 18px;\n  font-weight: 600;\n}\n.ncd-popup-desc {\n  margin: 0 0 10px;\n  font-size: 12.5px;\n  line-height: 1.5;\n  color: var(--ncd-ink);\n}\n.ncd-popup-links {\n  display: flex;\n  flex-direction: column;\n  gap: 3px;\n  margin-bottom: 12px;\n}\n.ncd-popup-link {\n  color: var(--ncd-ink);\n  font-size: 12px;\n  text-decoration: underline;\n  text-underline-offset: 2px;\n}\n.ncd-popup-link:hover { color: var(--ncd-blue); }\n.ncd-link-badge {\n  display: inline-block;\n  padding: 0 4px;\n  border-radius: 3px;\n  background: rgba(240, 184, 120, 0.2);\n  color: var(--ncd-orange);\n  font-size: 10px;\n  text-decoration: none;\n}\n.ncd-popup-preview {\n  border: 1px dashed var(--ncd-teal);\n  border-radius: 6px;\n  padding: 8px;\n  background: rgba(128, 255, 215, 0.05);\n  cursor: pointer;\n  overflow: hidden;\n}\n.ncd-popup-preview svg {\n  width: 100%;\n  height: auto;\n  max-height: 240px;\n}\n';

const BaseCircuitElement: typeof HTMLElement =
  typeof HTMLElement === "undefined"
    ? (Object as unknown as typeof HTMLElement)
    : HTMLElement;

const wireIsLocked = (axes: readonly string[], lockedAxis: string): boolean => {
  if (lockedAxis === "") {
    return false;
  }
  for (const a of axes) {
    if (axisMatchesLock(a, lockedAxis)) {
      return true;
    }
  }
  return false;
};

const renderBlockSvg = (blk: SceneBlock, selectedBlock: string): string => {
  const isSel = selectedBlock !== "" && selectedBlock === blk.id;
  const x1 = blk.x;
  const y1 = blk.y;
  const x2 = blk.x + blk.w;
  const y2 = blk.y + blk.h;
  const fillVal = isSel ? "var(--ncd-blk-selected)" : blk.fill;
  const cls = blk.clickable ? "ncd-block is-clickable" : "ncd-block";
  const parts: string[] = [];
  if (fillVal !== "none") {
    parts.push(
      `<rect x="${x1}" y="${y1}" width="${blk.w}" height="${blk.h}" fill="${fillVal}" stroke="none" pointer-events="all" class="ncd-block-fill" data-block-id="${escapeHtmlAttr(blk.id)}" />`
    );
  } else if (blk.clickable) {
    parts.push(
      `<rect x="${x1}" y="${y1}" width="${blk.w}" height="${blk.h}" fill="rgba(0,0,0,0)" stroke="none" pointer-events="all" class="ncd-block-fill" data-block-id="${escapeHtmlAttr(blk.id)}" />`
    );
  }
  if (blk.openLeft || blk.openRight) {
    parts.push(
      `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y1}" stroke="${blk.stroke}" class="ncd-block-edge" />`
    );
    parts.push(
      `<line x1="${x1}" y1="${y2}" x2="${x2}" y2="${y2}" stroke="${blk.stroke}" class="ncd-block-edge" />`
    );
    if (!blk.openLeft) {
      parts.push(
        `<line x1="${x1}" y1="${y1}" x2="${x1}" y2="${y2}" stroke="${blk.stroke}" class="ncd-block-edge" />`
      );
    }
    if (!blk.openRight) {
      parts.push(
        `<line x1="${x2}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${blk.stroke}" class="ncd-block-edge" />`
      );
    }
  } else {
    parts.push(
      `<rect x="${x1}" y="${y1}" width="${blk.w}" height="${blk.h}" fill="none" stroke="${blk.stroke}" class="ncd-block-edge" />`
    );
  }
  const tSize = blk.titleSize ?? 12;
  const titleY = y1 + (tSize > 16 ? 24 : 13);
  parts.push(
    `<text x="${x1 + blk.w / 2}" y="${titleY}" text-anchor="middle" font-size="${tSize}" class="${tSize > 16 ? "ncd-block-heading" : "ncd-block-title"}">${escapeHtmlAttr(blk.title)}</text>`
  );
  return `<g class="${cls}" data-block-id="${escapeHtmlAttr(blk.id)}">${parts.join("")}</g>`;
};

const renderBracketSvg = (brk: SceneBracket): string => {
  const arm = 7;
  const y2 = brk.y + brk.h;
  const d =
    brk.side === "left"
      ? `M ${brk.x + arm} ${brk.y} L ${brk.x} ${brk.y} L ${brk.x} ${y2} L ${brk.x + arm} ${y2}`
      : `M ${brk.x - arm} ${brk.y} L ${brk.x} ${brk.y} L ${brk.x} ${y2} L ${brk.x - arm} ${y2}`;
  const lbl =
    brk.count === ""
      ? ""
      : `<text x="${brk.x - 5}" y="${brk.y + 13}" text-anchor="end" class="ncd-bracket-count">${escapeHtmlAttr(brk.count)}</text>`;
  return `<g class="ncd-bracket"><path d="${d}" fill="none" class="ncd-bracket-path" />${lbl}</g>`;
};

const renderWireSvg = (w: SceneWire, lockedAxis: string): string => {
  const locked = wireIsLocked(w.axes, lockedAxis);
  const dimmed = lockedAxis !== "" && !locked;
  const cls = locked
    ? "ncd-wire is-locked"
    : w.cacheWire
      ? "ncd-wire is-cache"
      : dimmed
        ? "ncd-wire is-dimmed"
        : "ncd-wire";
  const dashAttr = w.dashed ? ' stroke-dasharray="4 3"' : "";
  const markerEnd = w.arrowEnd
    ? locked
      ? ' marker-end="url(#ncd-arrow-locked)"'
      : w.cacheWire
        ? ' marker-end="url(#ncd-arrow-cache)"'
        : ' marker-end="url(#ncd-arrow)"'
    : "";
  const markerStart = w.dotStart ? ' marker-start="url(#ncd-dot)"' : "";
  const dotEndAttr = w.dotEnd ? ' marker-end="url(#ncd-dot)"' : "";
  return `<path d="${w.d}" fill="none" class="${cls}"${dashAttr}${markerStart}${w.arrowEnd ? markerEnd : dotEndAttr} />`;
};

const renderLabelSvg = (lbl: SceneLabel, lockedAxis: string): string => {
  const locked = wireIsLocked(lbl.axes, lockedAxis);
  const dimmed = lockedAxis !== "" && !locked;
  const cls = locked
    ? "ncd-label is-locked"
    : dimmed
      ? "ncd-label is-dimmed"
      : "ncd-label";
  const sz = lbl.size ?? 11;
  const subSz = Math.round(sz * 0.72 * 10) / 10;
  const styleFont =
    lbl.italic === false ? 'font-style="normal"' : 'font-style="italic"';
  const overlineAttr = lbl.overline ? ' text-decoration="overline"' : "";
  const subSpan = lbl.sub
    ? `<tspan dy="3" font-size="${subSz}" font-style="normal">${escapeHtmlAttr(lbl.sub)}</tspan><tspan dy="-3" font-size="${sz}"></tspan>`
    : "";
  const supSpan = lbl.sup
    ? `<tspan dy="-4" font-size="${subSz}" font-style="normal">${escapeHtmlAttr(lbl.sup)}</tspan><tspan dy="4" font-size="${sz}"></tspan>`
    : "";
  const sufSpan = lbl.suffix
    ? `<tspan font-style="italic">${escapeHtmlAttr(lbl.suffix)}</tspan>`
    : "";
  return `<text x="${lbl.x}" y="${lbl.y}" text-anchor="${lbl.anchor}" font-size="${sz}" ${styleFont}${overlineAttr} class="${cls}">${escapeHtmlAttr(lbl.base)}${subSpan}${supSpan}${sufSpan}</text>`;
};

const renderNodeSvg = (n: SceneNode, selectedOp: string): string => {
  const isSel = selectedOp !== "" && selectedOp === n.opKey;
  const cls = n.clickable
    ? isSel
      ? "ncd-node is-clickable is-selected"
      : "ncd-node is-clickable"
    : "ncd-node";
  const cx = n.x + n.w / 2;
  const cy = n.y + n.h / 2 + 5;
  const sup = n.sup
    ? `<tspan dy="-6" font-size="10.5" font-weight="600">${escapeHtmlAttr(n.sup)}</tspan>`
    : "";
  const sub = n.sub
    ? `<tspan dy="${n.sup ? "11" : "5"}" dx="${n.sup ? "-6" : "0"}" font-size="10">${escapeHtmlAttr(n.sub)}</tspan>`
    : "";
  const fSize = n.label.length >= 6 ? 13 : 15;
  return `<g class="${cls}" data-op-key="${escapeHtmlAttr(n.opKey)}" data-node-id="${escapeHtmlAttr(n.id)}" role="${n.clickable ? "button" : "presentation"}" tabindex="${n.clickable ? "0" : "-1"}"><polygon points="${n.points}" fill="${n.fill}" stroke="${n.stroke}" class="ncd-node-poly" /><text x="${cx}" y="${cy}" text-anchor="middle" font-size="${fSize}" class="ncd-node-text">${escapeHtmlAttr(n.label)}${sup}${sub}</text></g>`;
};

const renderPrimitiveSvg = (p: ScenePrimitive): string => {
  if (p.kind === "rmsnorm") {
    const r = p.r;
    const tri = `M ${p.cx - r * 0.56} ${p.cy - r * 0.48} L ${p.cx} ${p.cy + r * 0.68} L ${p.cx + r * 0.56} ${p.cy - r * 0.48}`;
    return `<g class="ncd-prim-norm"><circle cx="${p.cx}" cy="${p.cy}" r="${r}" class="ncd-prim-circle" /><path d="${tri}" fill="none" class="ncd-prim-tri" /></g>`;
  }
  if (p.kind === "plus") {
    const r = p.r;
    return `<g class="ncd-prim-plus"><line x1="${p.cx - r}" y1="${p.cy}" x2="${p.cx + r}" y2="${p.cy}" class="ncd-prim-cross" /><line x1="${p.cx}" y1="${p.cy - r}" x2="${p.cx}" y2="${p.cy + r}" class="ncd-prim-cross" /></g>`;
  }
  return `<circle cx="${p.cx}" cy="${p.cy}" r="${p.r}" class="ncd-prim-dot" />`;
};

export const renderCircuitSceneSvg = (
  scene: CircuitScene,
  lockedAxis: string,
  selectedBlock: string,
  selectedOp: string,
  interactive: boolean
): string => {
  const blocksHtml = scene.blocks
    .map((blk) => renderBlockSvg(blk, interactive ? selectedBlock : ""))
    .join("");
  const bracketsHtml = scene.brackets.map(renderBracketSvg).join("");
  const dividersHtml = scene.dividers
    .map((dv) => `<path d="${dv.d}" fill="none" class="ncd-divider" />`)
    .join("");
  const wiresHtml = scene.wires
    .map((w) => renderWireSvg(w, lockedAxis))
    .join("");
  const primsHtml = scene.primitives.map(renderPrimitiveSvg).join("");
  const nodesHtml = scene.nodes
    .map((n) => renderNodeSvg(n, interactive ? selectedOp : ""))
    .join("");
  const labelsHtml = scene.labels
    .map((l) => renderLabelSvg(l, lockedAxis))
    .join("");
  const contsHtml = interactive
    ? scene.continuations
        .map(
          (c) =>
            `<g class="ncd-cont" data-target-row="${c.targetRow}" role="button" tabindex="0"><title>Jump to row ${c.targetRow}</title><rect x="${c.x - 13}" y="${c.y - 16}" width="26" height="32" rx="4" fill="transparent" /><text x="${c.x}" y="${c.y + 5}" text-anchor="middle" class="ncd-cont-arrow">${c.direction === "right" ? "↪" : "↳"}</text></g>`
        )
        .join("")
    : "";
  return `<svg class="ncd-svg" viewBox="0 0 ${scene.width} ${scene.height}" width="${scene.width}" height="${scene.height}" xmlns="http://www.w3.org/2000/svg">\n  <defs>\n    <marker id="ncd-arrow" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">\n      <path d="M 1 1.5 L 7 4 L 1 6.5 z" fill="var(--ncd-ink)" />\n    </marker>\n    <marker id="ncd-arrow-locked" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">\n      <path d="M 1 1.5 L 7 4 L 1 6.5 z" fill="var(--ncd-lock)" />\n    </marker>\n    <marker id="ncd-arrow-cache" viewBox="0 0 8 8" refX="6.5" refY="4" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">\n      <path d="M 1 1.5 L 7 4 L 1 6.5 z" fill="var(--ncd-orange)" />\n    </marker>\n    <marker id="ncd-dot" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="4.5" markerHeight="4.5">\n      <circle cx="3" cy="3" r="2.2" fill="var(--ncd-ink)" />\n    </marker>\n  </defs>\n  <g class="ncd-layer-blocks">${blocksHtml}</g>\n  <g class="ncd-layer-brackets">${bracketsHtml}</g>\n  <g class="ncd-layer-dividers">${dividersHtml}</g>\n  <g class="ncd-layer-wires">${wiresHtml}</g>\n  <g class="ncd-layer-prims">${primsHtml}</g>\n  <g class="ncd-layer-nodes">${nodesHtml}</g>\n  <g class="ncd-layer-labels">${labelsHtml}</g>\n  <g class="ncd-layer-conts">${contsHtml}</g>\n</svg>`;
};

const renderAxisSymbolHtml = (axis: CircuitAxisItem): string => {
  const base = axis.overline
    ? `<span class="ncd-overline">${escapeHtmlAttr(axis.symbol)}</span>`
    : escapeHtmlAttr(axis.symbol);
  const sub = axis.sub ? `<sub>${escapeHtmlAttr(axis.sub)}</sub>` : "";
  return `<span class="ncd-math">${base}${sub}</span>`;
};

const renderLegendHtml = (
  axes: readonly CircuitAxisItem[],
  lockedAxis: string
): string => {
  const tensorAxes = [...axes.filter((a) => a.kind !== "natural")].sort(
    (a, b) => a.id.localeCompare(b.id)
  );
  const naturalAxes = axes.filter((a) => a.kind === "natural");
  const renderRows = (items: readonly CircuitAxisItem[]): string =>
    items
      .map((a) => {
        const lockKey = a.id === "v_axis" ? "v" : a.id;
        const isLocked = lockedAxis !== "" && lockedAxis === lockKey;
        return `<tr class="${isLocked ? "ncd-legend-row is-locked" : "ncd-legend-row"}" data-axis-id="${escapeHtmlAttr(lockKey)}" role="button" tabindex="0">\n          <td class="ncd-col-sym">${isLocked ? '<span class="ncd-lock-icon">🔒</span>' : ""}${renderAxisSymbolHtml(a)}</td>\n          <td class="ncd-col-size">${escapeHtmlAttr(a.size)}</td>\n          <td class="ncd-col-code">${escapeHtmlAttr(a.codeName)}</td>\n        </tr>`;
      })
      .join("");
  const naturalTable =
    naturalAxes.length > 0
      ? `<table class="ncd-legend-table ncd-legend-natural">\n          <thead><tr><th>natural</th><th>size</th><th>code name</th></tr></thead>\n          <tbody>${renderRows(naturalAxes)}</tbody>\n        </table>`
      : "";
  const hintText =
    lockedAxis === ""
      ? "🔓 click a row to lock its wires"
      : "🔒 click locked row to unlock";
  return `<aside class="ncd-legend">\n    <table class="ncd-legend-table">\n      <thead><tr><th>axis</th><th>size</th><th>code name</th></tr></thead>\n      <tbody>${renderRows(tensorAxes)}</tbody>\n    </table>\n    ${naturalTable}\n    <div class="ncd-legend-hint">${hintText}</div>\n  </aside>`;
};

const renderPopupHtml = (
  payload: CircuitDiagramPayload,
  opKey: string,
  lockedAxis: string
): string => {
  const docs = payload.docs ?? {};
  const doc: CircuitOpDoc | undefined = docs[opKey];
  if (!doc) {
    return "";
  }
  const hasExpand = Boolean(doc.expandScope && doc.expandScope !== "");
  const expandBtn = hasExpand
    ? `<button type="button" class="ncd-popup-btn is-expand" data-expand-scope="${escapeHtmlAttr(doc.expandScope ?? "")}">Expand</button>`
    : "";
  const linksHtml = doc.links
    .map(
      (lnk) =>
        `<a class="ncd-popup-link" href="${escapeHtmlAttr(lnk.href)}" target="_blank" rel="noopener noreferrer">${lnk.badge ? `<span class="ncd-link-badge">${escapeHtmlAttr(lnk.badge)}</span> ` : ""}${escapeHtmlAttr(lnk.label)}</a>`
    )
    .join("");
  const previewHtml = hasExpand
    ? `<div class="ncd-popup-preview" data-expand-scope="${escapeHtmlAttr(doc.expandScope ?? "")}" title="Click to expand diagram">${renderCircuitSceneSvg(compileCircuitScene({ ...payload, scope: doc.expandScope ?? "top" }), lockedAxis, "", "", false)}</div>`
    : "";
  return `<div class="ncd-popup" role="dialog" aria-label="${escapeHtmlAttr(doc.title)}">\n    <div class="ncd-popup-head">\n      <div class="ncd-popup-head-left">\n        <span class="ncd-popup-pin">🔒 inspecting</span>\n        ${expandBtn}\n      </div>\n      <button type="button" class="ncd-popup-close" data-close-popup="true" aria-label="Close inspection popup">×</button>\n    </div>\n    <h3 class="ncd-popup-title">${escapeHtmlAttr(doc.title)}</h3>\n    <p class="ncd-popup-desc">${escapeHtmlAttr(doc.description)}</p>\n    <div class="ncd-popup-links">${linksHtml}</div>\n    ${previewHtml}\n  </div>`;
};

export const renderCircuitViewerMarkup = (
  payload: CircuitDiagramPayload,
  scene: CircuitScene,
  opts: {
    readonly lightMode: boolean;
    readonly popupOp: string;
    readonly selectedBlock: string;
    readonly tx: number;
    readonly ty: number;
    readonly zoom: number;
  }
): string => {
  const pass = payload.pass ?? "decode";
  const dtype = payload.dtype ?? "R";
  const form = payload.form ?? "all-broadcasted";
  const scope = payload.scope ?? "top";
  const lockedAxis = payload.lockedAxis ?? "";
  const axes = payload.axes ?? [];
  const pct = Math.round(opts.zoom * 100);
  const crumbs =
    scope === "top"
      ? ""
      : `<div class="ncd-breadcrumbs">\n          <button type="button" class="ncd-crumb" data-set-scope="top">${escapeHtmlAttr(payload.title ?? "Amazon Ergo")}</button>\n          <div class="ncd-crumb is-current">${escapeHtmlAttr(scene.title)}</div>\n        </div>`;
  const svgHtml = renderCircuitSceneSvg(
    scene,
    lockedAxis,
    opts.selectedBlock,
    opts.popupOp,
    true
  );
  const legendHtml = renderLegendHtml(axes, lockedAxis);
  const popupHtml =
    opts.popupOp === ""
      ? ""
      : renderPopupHtml(payload, opts.popupOp, lockedAxis);
  const models = payload.models ?? [];
  const activeModel = payload.activeModel ?? "";
  const modelSelectHtml =
    models.length > 0
      ? `<select class="ncd-model-select" data-set-model="true" aria-label="Choose a diagram">${(models.map((m) => `<option value="${escapeHtmlAttr(m.id)}"${m.id === activeModel ? " selected" : ""}>${escapeHtmlAttr(m.label)}</option>`)).join("")}</select>`
      : "";
  return `<div class="${opts.lightMode ? "ncd-shell is-light" : "ncd-shell"}">\n    <div class="ncd-toolbar">\n      <div class="ncd-toolbar-group">\n        ${modelSelectHtml}\n        <div class="ncd-seg" role="group" aria-label="Execution pass">\n          <button type="button" class="${pass === "decode" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-pass="decode">Decode</button>\n          <button type="button" class="${pass === "cached" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-pass="cached">Cached</button>\n        </div>\n        <div class="ncd-seg" role="group" aria-label="Number format">\n          <button type="button" class="${dtype === "R" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-dtype="R">ℝ</button>\n          <button type="button" class="${dtype === "BF16" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-dtype="BF16">BF16</button>\n          <button type="button" class="${dtype === "MXFP8" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-dtype="MXFP8">MXFP8</button>\n          <button type="button" class="${dtype === "MXFP4" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-dtype="MXFP4">MXFP4</button>\n        </div>\n        <div class="ncd-seg" role="group" aria-label="Diagram form">\n          <button type="button" class="${form === "arrows-and-boxes" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-form="arrows-and-boxes">Arrows &amp; boxes</button>\n          <button type="button" class="${form === "arrows-and-broadcasted" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-form="arrows-and-broadcasted">Arrows &amp; broadcasted</button>\n          <button type="button" class="${form === "all-broadcasted" ? "ncd-seg-btn is-active" : "ncd-seg-btn"}" data-set-form="all-broadcasted">All broadcasted</button>\n        </div>\n      </div>\n      <div class="ncd-toolbar-group">\n        <button type="button" class="ncd-seg-btn" data-toggle-theme="true" title="Toggle dark/light theme">${opts.lightMode ? "☾ Dark" : "☀ Light"}</button>\n        <div class="ncd-zoom-wrap">\n          <button type="button" class="ncd-seg-btn" data-zoom-delta="-0.15" aria-label="Zoom out">−</button>\n          <input type="range" class="ncd-zoom-slider" min="30" max="180" step="5" value="${pct}" aria-label="Zoom percentage" />\n          <button type="button" class="ncd-seg-btn" data-zoom-reset="fit" title="Fit diagram to stage">${pct}%</button>\n          <button type="button" class="ncd-seg-btn" data-zoom-delta="0.15" aria-label="Zoom in">+</button>\n        </div>\n      </div>\n    </div>\n    ${crumbs}\n    <div class="ncd-workspace">\n      <div class="ncd-stage" data-ncd-stage="true">\n        <div class="ncd-canvas" data-ncd-canvas="true" style="transform: translate(${opts.tx}px, ${opts.ty}px) scale(${opts.zoom});">${svgHtml}</div>\n        ${popupHtml}\n      </div>\n      ${legendHtml}\n    </div>\n  </div>`;
};

const parsePayload = (raw: string | null): CircuitDiagramPayload => {
  if (!raw) {
    return {};
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed === "object" && parsed !== null) {
      return parsed as CircuitDiagramPayload;
    }
    return {};
  } catch (_err) {
    return {};
  }
};

export const registerCircuitDiagramElement = (): void => {
  if (
    typeof customElements === "undefined" ||
    typeof HTMLElement === "undefined"
  ) {
    return;
  }
  if (customElements.get("lion-circuit-diagram")) {
    return;
  }
  customElements.define("lion-circuit-diagram", LionCircuitDiagramElement);
};

export class LionCircuitDiagramElement extends BaseCircuitElement {
  private lightMode = false;

  private payload: CircuitDiagramPayload = {};

  private popupOp = "";

  private scene: CircuitScene | null = null;

  private selectedBlock = "";

  private shadow: ShadowRoot;

  private readonly viewport: ViewportController = createViewportController({
    initialPanX: 14,
    initialPanY: 14,
    initialZoom: 0.62,
    maxZoom: 1.8,
    minZoom: 0.3,
  });

  private fittedScope = "";

  static readonly observedAttributes: readonly string[] = ["data-island-data"];

  constructor() {
    super();
    this.shadow = this.attachShadow({ mode: "open" });
  }

  connectedCallback(): void {
    this.syncFromAttr();
    this.wireShadowEvents();
    this.render();
  }

  attributeChangedCallback(): void {
    const prevScope = this.payload.scope ?? "top";
    const prevModel = this.payload.activeModel ?? "";
    this.syncFromAttr();
    if (
      (this.payload.scope ?? "top") !== prevScope ||
      (this.payload.activeModel ?? "") !== prevModel
    ) {
      this.popupOp = "";
      this.fittedScope = "";
    }
    this.render();
  }

  private syncFromAttr(): void {
    this.payload = parsePayload(this.getAttribute("data-island-data"));
    this.scene = compileCircuitScene(this.payload);
  }

  private emitLionCtrl(key: string, val: unknown): void {
    this.dispatchEvent(
      new CustomEvent("lion-island-action", {
        bubbles: true,
        composed: true,
        detail: { action: ["fact", ["ctrl", key, val]], value: val },
      })
    );
  }

  private fitToStage(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    const stage = this.shadow.querySelector(
      "[data-ncd-stage]"
    ) as HTMLElement | null;
    const viewW = stage ? Math.max(320, stage.clientWidth - 24) : 820;
    const viewH = stage ? Math.max(420, stage.clientHeight - 24) : 580;
    const fitted = this.viewport.fitContent(
      scene.width,
      scene.height,
      viewW + 24,
      viewH + 24,
      {
        maxScale: 1,
        minPanX: 10,
        minScale: 0.35,
        padX: 24,
        padY: 24,
        round: true,
      }
    );
    this.viewport.setPan(fitted.panX, 12);
    this.fittedScope = scene.scope;
  }

  private applyTransform(): void {
    const st = this.viewport.getState();
    const canvas = this.shadow.querySelector(
      "[data-ncd-canvas]"
    ) as HTMLElement | null;
    if (canvas) {
      canvas.style.transform = this.viewport.cssTransform();
    }
    const slider = this.shadow.querySelector(
      ".ncd-zoom-slider"
    ) as HTMLInputElement | null;
    if (slider) {
      slider.value = String(Math.round(st.zoom * 100));
    }
    const btn = this.shadow.querySelector(
      "[data-zoom-reset]"
    ) as HTMLElement | null;
    if (btn) {
      btn.textContent = `${Math.round(st.zoom * 100)}%`;
    }
  }

  private wireShadowEvents(): void {
    this.shadow.addEventListener("click", (ev: Event) => {
      const target = ev.target as Element | null;
      if (!target) {
        return;
      }
      const passBtn = target.closest("[data-set-pass]") as HTMLElement | null;
      if (passBtn) {
        this.emitLionCtrl(
          "pass",
          passBtn.getAttribute("data-set-pass") ?? "decode"
        );
        return;
      }
      const dtypeBtn = target.closest("[data-set-dtype]") as HTMLElement | null;
      if (dtypeBtn) {
        this.emitLionCtrl(
          "dtype",
          dtypeBtn.getAttribute("data-set-dtype") ?? "R"
        );
        return;
      }
      const formBtn = target.closest("[data-set-form]") as HTMLElement | null;
      if (formBtn) {
        this.emitLionCtrl(
          "form",
          formBtn.getAttribute("data-set-form") ?? "all-broadcasted"
        );
        return;
      }
      const scopeBtn = target.closest("[data-set-scope]") as HTMLElement | null;
      if (scopeBtn) {
        this.popupOp = "";
        this.emitLionCtrl(
          "scope",
          scopeBtn.getAttribute("data-set-scope") ?? "top"
        );
        return;
      }
      const expandBtn = target.closest(
        "[data-expand-scope]"
      ) as HTMLElement | null;
      if (expandBtn) {
        const nextScope = expandBtn.getAttribute("data-expand-scope") ?? "";
        if (nextScope !== "") {
          this.popupOp = "";
          this.emitLionCtrl("scope", nextScope);
        }
        return;
      }
      if (target.closest("[data-close-popup]")) {
        this.popupOp = "";
        this.render();
        return;
      }
      if (target.closest("[data-toggle-theme]")) {
        this.lightMode = !this.lightMode;
        this.render();
        return;
      }
      const zoomDeltaBtn = target.closest(
        "[data-zoom-delta]"
      ) as HTMLElement | null;
      if (zoomDeltaBtn) {
        const delta = Number.parseFloat(
          zoomDeltaBtn.getAttribute("data-zoom-delta") ?? "0"
        );
        this.viewport.zoomByDelta(delta);
        this.applyTransform();
        return;
      }
      if (target.closest("[data-zoom-reset]")) {
        this.fitToStage();
        this.applyTransform();
        return;
      }
      const axisRow = target.closest("[data-axis-id]") as HTMLElement | null;
      if (axisRow) {
        const aid = axisRow.getAttribute("data-axis-id") ?? "";
        const nextLock = (this.payload.lockedAxis ?? "") === aid ? "" : aid;
        this.emitLionCtrl("locked_axis", nextLock);
        return;
      }
      const contEl = target.closest("[data-target-row]") as HTMLElement | null;
      if (contEl && this.scene) {
        const rowNum = Number.parseInt(
          contEl.getAttribute("data-target-row") ?? "1",
          10
        );
        for (const rc of this.scene.rowCenters) {
          if (rc.row === rowNum) {
            const curSt = this.viewport.getState();
            this.viewport.setPan(
              curSt.panX,
              Math.round(280 - rc.y * curSt.zoom)
            );
            this.applyTransform();
          }
        }
        return;
      }
      const nodeEl = target.closest("[data-op-key]") as HTMLElement | null;
      if (nodeEl) {
        const opKey = nodeEl.getAttribute("data-op-key") ?? "";
        const docs = this.payload.docs ?? {};
        if (opKey !== "" && opKey in docs) {
          this.popupOp = this.popupOp === opKey ? "" : opKey;
          this.render();
        }
        return;
      }
      const blkEl = target.closest("[data-block-id]") as HTMLElement | null;
      if (blkEl) {
        const bid = blkEl.getAttribute("data-block-id") ?? "";
        this.selectedBlock = this.selectedBlock === bid ? "" : bid;
        this.render();
      }
    });
    this.shadow.addEventListener("change", (ev: Event) => {
      const target = ev.target as HTMLSelectElement | null;
      if (target && target.hasAttribute("data-set-model")) {
        this.popupOp = "";
        this.fittedScope = "";
        this.dispatchEvent(
          new CustomEvent("lion-island-action", {
            bubbles: true,
            composed: true,
            detail: {
              action: [
                "begin",
                ["fact", ["ctrl", "model", target.value]],
                ["fact", ["ctrl", "scope", "top"]],
                ["fact", ["ctrl", "locked_axis", ""]],
              ],
              value: target.value,
            },
          })
        );
      }
    });
    this.shadow.addEventListener("input", (ev: Event) => {
      const target = ev.target as HTMLInputElement | null;
      if (target && target.classList.contains("ncd-zoom-slider")) {
        this.viewport.zoomTo(Number.parseFloat(target.value) / 100);
        this.applyTransform();
      }
    });
    this.shadow.addEventListener("pointerdown", (ev: Event) => {
      const pe = ev as PointerEvent;
      const target = pe.target as Element | null;
      if (
        !(target && target.closest("[data-ncd-stage]")) ||
        target.closest(".ncd-popup") ||
        target.closest("[data-op-key]") ||
        target.closest("[data-target-row]")
      ) {
        return;
      }
      this.viewport.startDrag(pe.clientX, pe.clientY);
      const stage = this.shadow.querySelector("[data-ncd-stage]");
      if (stage) {
        stage.classList.add("is-dragging");
      }
    });
    this.shadow.addEventListener("pointermove", (ev: Event) => {
      const pe = ev as PointerEvent;
      if (!this.viewport.moveDrag(pe.clientX, pe.clientY)) {
        return;
      }
      const moved = this.viewport.getState();
      this.viewport.setPan(Math.round(moved.panX), Math.round(moved.panY));
      this.applyTransform();
    });
    const stopDrag = () => {
      if (!this.viewport.endDrag()) {
        return;
      }
      const stage = this.shadow.querySelector("[data-ncd-stage]");
      if (stage) {
        stage.classList.remove("is-dragging");
      }
    };
    this.shadow.addEventListener("pointerup", stopDrag);
    this.shadow.addEventListener("pointerleave", stopDrag);
    this.shadow.addEventListener("wheel", (ev: Event) => {
      const we = ev as WheelEvent;
      const target = we.target as Element | null;
      if (
        !(target && target.closest("[data-ncd-stage]")) ||
        target.closest(".ncd-popup")
      ) {
        return;
      }
      we.preventDefault();
      const factor = we.deltaY < 0 ? 1.08 : 0.92;
      this.viewport.zoomBy(factor);
      this.applyTransform();
    });
  }

  private render(): void {
    const scene = this.scene;
    if (!scene) {
      return;
    }
    if (this.fittedScope !== scene.scope) {
      this.fitToStage();
    }
    const vp = this.viewport.getState();
    const markup = renderCircuitViewerMarkup(this.payload, scene, {
      lightMode: this.lightMode,
      popupOp: this.popupOp,
      selectedBlock: this.selectedBlock,
      tx: vp.panX,
      ty: vp.panY,
      zoom: vp.zoom,
    });
    this.shadow.innerHTML = `<style>${CIRCUIT_CSS}</style>${markup}`;
    if (this.fittedScope !== scene.scope) {
      this.fitToStage();
      this.applyTransform();
    }
  }
}
