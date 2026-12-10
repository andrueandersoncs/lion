/**
 * DOM-free stateful 2D pan/zoom viewport controller built on verified viewport-kernel, unifying <lion-circuit-diagram>, <lion-rex-canvas>, and <lion-semantic-graph>.
 */

import {
  clampZoom,
  computeCenteredPan,
  computeFitScale,
  screenToWorldCoord,
  worldToScreenCoord,
  zoomPanAroundAnchor,
} from "./viewport-kernel.ts";

export interface ViewportState {
  readonly dragging: boolean;
  readonly panX: number;
  readonly panY: number;
  readonly zoom: number;
}

export interface ViewportPoint {
  readonly x: number;
  readonly y: number;
}

export interface ViewportControllerOptions {
  readonly initialPanX?: number;
  readonly initialPanY?: number;
  readonly initialZoom?: number;
  readonly maxZoom?: number;
  readonly minZoom?: number;
}

export interface ViewportFitOptions {
  readonly centerX?: number;
  readonly centerY?: number;
  readonly maxScale?: number;
  readonly minPanX?: number;
  readonly minScale?: number;
  readonly padX?: number;
  readonly padY?: number;
  readonly round?: boolean;
}

export interface ViewportController {
  readonly cssTransform: () => string;
  readonly endDrag: () => boolean;
  readonly fitContent: (
    contentW: number,
    contentH: number,
    viewW: number,
    viewH: number,
    opts?: ViewportFitOptions
  ) => ViewportState;
  readonly getState: () => ViewportState;
  readonly moveDrag: (screenX: number, screenY: number) => boolean;
  readonly panBy: (dx: number, dy: number) => ViewportState;
  readonly reset: () => ViewportState;
  readonly screenToWorld: (sx: number, sy: number) => ViewportPoint;
  readonly setPan: (panX: number, panY: number) => ViewportState;
  readonly setTransform: (
    panX: number,
    panY: number,
    zoom: number
  ) => ViewportState;
  readonly startDrag: (screenX: number, screenY: number) => ViewportState;
  readonly subscribe: (listener: (state: ViewportState) => void) => () => void;
  readonly worldToScreen: (wx: number, wy: number) => ViewportPoint;
  readonly zoomBy: (
    factor: number,
    anchorX?: number,
    anchorY?: number
  ) => ViewportState;
  readonly zoomByDelta: (
    delta: number,
    anchorX?: number,
    anchorY?: number
  ) => ViewportState;
  readonly zoomTo: (
    nextZoom: number,
    anchorX?: number,
    anchorY?: number
  ) => ViewportState;
}

/** Pure transition function for the viewport drag state machine (idle <-> dragging). */
export const nextViewportDragPhase = (
  dragging: boolean,
  event: string
): boolean =>
  event === "pointerdown" ||
  (!(event === "pointerup" || event === "pointercancel" || event === "reset") &&
    dragging);

/** Creates a DOM-free reactive 2D pan/zoom viewport controller backed by verified viewport-kernel primitives. */
export const createViewportController = (
  options: ViewportControllerOptions = {}
): ViewportController => {
  const minZoom = options.minZoom ?? 0.12;
  const maxZoom = options.maxZoom ?? 2.5;
  const initPanX = options.initialPanX ?? 0;
  const initPanY = options.initialPanY ?? 0;
  const initZoom = clampZoom(options.initialZoom ?? 1, minZoom, maxZoom);
  let panX = initPanX;
  let panY = initPanY;
  let zoom = initZoom;
  let dragging = false;
  let dragOriginX = 0;
  let dragOriginY = 0;
  const listeners = new Set<(state: ViewportState) => void>();
  const snapshot = () => ({ dragging, panX, panY, zoom });
  const emit = () => {
    const s = snapshot();
    for (const fn of listeners) {
      fn(s);
    }
    return s;
  };
  const zoomTo = (
    nextZoomRaw: number,
    anchorX: number | undefined = undefined,
    anchorY: number | undefined = undefined
  ) => {
    const nextZoom = clampZoom(nextZoomRaw, minZoom, maxZoom);
    if (anchorX !== undefined && anchorY !== undefined) {
      panX = zoomPanAroundAnchor(panX, zoom, nextZoom, anchorX);
      panY = zoomPanAroundAnchor(panY, zoom, nextZoom, anchorY);
    }
    zoom = nextZoom;
    return emit();
  };
  return {
    cssTransform: () => `translate(${panX}px, ${panY}px) scale(${zoom})`,
    endDrag: () => {
      if (!dragging) {
        return false;
      }
      dragging = nextViewportDragPhase(dragging, "pointerup");
      emit();
      return true;
    },
    fitContent: (contentW, contentH, viewW, viewH, opts) => {
      const o = opts ?? {};
      const fitMin = o.minScale ?? minZoom;
      const fitMax = o.maxScale ?? maxZoom;
      const padX = o.padX ?? 0;
      const padY = o.padY ?? 0;
      const availW = viewW - padX;
      const availH = viewH - padY;
      const nextZoom = clampZoom(
        computeFitScale(contentW, contentH, availW, availH, fitMin, fitMax),
        minZoom,
        maxZoom
      );
      let nextX =
        o.centerX === undefined
          ? computeCenteredPan(contentW, viewW, nextZoom)
          : viewW / 2 - o.centerX * nextZoom;
      let nextY =
        o.centerY === undefined
          ? computeCenteredPan(contentH, viewH, nextZoom)
          : viewH / 2 - o.centerY * nextZoom;
      if (o.round === true) {
        nextX = Math.round(nextX);
        nextY = Math.round(nextY);
      }
      if (o.minPanX !== undefined) {
        nextX = Math.max(o.minPanX, nextX);
      }
      zoom = nextZoom;
      panX = nextX;
      panY = nextY;
      dragging = false;
      return emit();
    },
    getState: snapshot,
    moveDrag: (screenX, screenY) => {
      if (!dragging) {
        return false;
      }
      panX = screenX - dragOriginX;
      panY = screenY - dragOriginY;
      emit();
      return true;
    },
    panBy: (dx, dy) => {
      panX += dx;
      panY += dy;
      return emit();
    },
    reset: () => {
      panX = initPanX;
      panY = initPanY;
      zoom = initZoom;
      dragging = nextViewportDragPhase(dragging, "reset");
      return emit();
    },
    screenToWorld: (sx, sy) => ({
      x: screenToWorldCoord(sx, panX, zoom),
      y: screenToWorldCoord(sy, panY, zoom),
    }),
    setPan: (nextX, nextY) => {
      panX = nextX;
      panY = nextY;
      return emit();
    },
    setTransform: (nextX, nextY, nextZoom) => {
      panX = nextX;
      panY = nextY;
      zoom = clampZoom(nextZoom, minZoom, maxZoom);
      return emit();
    },
    startDrag: (screenX, screenY) => {
      dragging = nextViewportDragPhase(dragging, "pointerdown");
      dragOriginX = screenX - panX;
      dragOriginY = screenY - panY;
      return emit();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    worldToScreen: (wx, wy) => ({
      x: worldToScreenCoord(wx, panX, zoom),
      y: worldToScreenCoord(wy, panY, zoom),
    }),
    zoomBy: (factor, anchorX, anchorY) =>
      zoomTo(zoom * factor, anchorX, anchorY),
    zoomByDelta: (delta, anchorX, anchorY) =>
      zoomTo(zoom + delta, anchorX, anchorY),
    zoomTo,
  };
};
