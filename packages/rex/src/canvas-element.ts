import {
  createViewportController,
  type ViewportController,
} from "@lionlang/ui/viewport-controller";
import { rectsIntersect } from "@lionlang/ui/viewport-kernel";
import {
  buildBridgePtyWsProtocols,
  buildBridgePtyWsUrl,
  decodeBridgePtyBinaryFrame,
  formatVtModeBadge,
  normalizeBridgeBaseUrl,
  REX_XTERM_DARK_THEME,
  type RexCanvasFederatedAttentionEntry,
} from "./canvas-controller.ts";
import {
  type RexCanvasEdgeView,
  type RexCanvasTileView,
  renderRexCanvasShellHtml,
  renderRexEdgesSvgHtml,
  renderRexHostClusterHeaderHtml,
  renderRexHudStatusHtml,
} from "./canvas-kernel.ts";
import {
  computeHostClusterBoxes,
  filterTilesByHost,
  formatServerCliFlag,
  pickHostAccentColor,
  type RexFederatedHostView,
  type RexHostClusterBox,
  resolveTileHostId,
} from "./federation-kernel.ts";
import {
  REX_BRIDGE_PTY_FRAME_DELTA,
  REX_BRIDGE_PTY_FRAME_MODE,
  REX_BRIDGE_PTY_FRAME_SNAPSHOT,
  REX_PTY_CHUNK_MAX_BYTES,
  type RexPtyTransportState,
} from "./pty-stream-kernel.ts";
import {
  capVtChunk,
  shouldForwardVtKeystroke,
  stripUnsafeOsc52,
} from "./vt-kernel.ts";

interface XtermTerminalLike {
  readonly dispose: () => void;
  readonly loadAddon: (addon: unknown) => void;
  readonly onData: (handler: (data: string) => void) => {
    readonly dispose: () => void;
  };
  readonly open: (parent: HTMLElement) => void;
  readonly reset: () => void;
  readonly write: (data: string) => void;
}

interface XtermFitAddonLike {
  readonly fit: () => void;
}

let xtermModulesPromise: Promise<{
  readonly FitAddon: new () => XtermFitAddonLike;
  readonly Terminal: new (
    options?: Record<string, unknown>
  ) => XtermTerminalLike;
}> | null = null;

const loadXtermModules = () => {
  if (!xtermModulesPromise) {
    xtermModulesPromise = Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
    ]).then(([xtermMod, fitMod]) => ({
      FitAddon: fitMod.FitAddon as unknown as new () => XtermFitAddonLike,
      Terminal: xtermMod.Terminal as unknown as new (
        options?: Record<string, unknown>
      ) => XtermTerminalLike,
    }));
  }
  return xtermModulesPromise;
};

interface VtMountHandle {
  readonly dispose: () => void;
  readonly setScreen: (nextScreen: string) => void;
  readonly updateStream: (
    bridgeUrl: string | undefined,
    bridgeToken: string | undefined
  ) => void;
}

interface TileDomRecord {
  readonly badge: HTMLSpanElement;
  readonly denialEl: HTMLDivElement;
  readonly el: HTMLDivElement;
  readonly fallbackEl: HTMLPreElement;
  readonly hostBadge: HTMLSpanElement;
  tile: RexCanvasTileView;
  readonly titleEl: HTMLSpanElement;
  readonly vtBadge: HTMLSpanElement | null;
  readonly vtHostEl: HTMLDivElement | null;
  vtMount: VtMountHandle | null;
}

export interface RexCanvasElementState {
  readonly activeHostId?: string;
  readonly apiRevision: number | null;
  readonly attentionNeeded?: readonly RexCanvasFederatedAttentionEntry[];
  readonly bridgeToken?: string;
  readonly bridgeUrl?: string;
  readonly connected: boolean;
  readonly edges: readonly RexCanvasEdgeView[];
  readonly hostFilter?: string;
  readonly hostSwitchError?: string | null;
  readonly hosts?: readonly RexFederatedHostView[];
  readonly onFocusBlock?: (sessionId: string, blockId: string) => void;
  readonly onHostFilterChange?: (hostFilter: string) => void;
  readonly onLayoutChange?: (tiles: readonly RexCanvasTileView[]) => void;
  readonly onSendWrite?: (
    sessionId: string,
    blockId: string,
    text: string,
    approved: boolean
  ) => Promise<{
    readonly allowed: boolean;
    readonly reasons?: readonly string[];
  }>;
  readonly onSwitchHost?: (
    serverOrHostId: string
  ) => Promise<{ readonly error?: string; readonly ok: boolean }>;
  readonly revision: number;
  readonly tier: "tier1-documented" | "tier2-live";
  readonly tiles: readonly RexCanvasTileView[];
}

export const LION_REX_CANVAS_TAG = "lion-rex-canvas";

export class LionRexCanvasElement extends (typeof HTMLElement === "undefined"
  ? (class {} as typeof HTMLElement)
  : HTMLElement) {
  #dragMode: "marquee" | "pan" | "tiles" | null = null;
  #dragOriginX = 0;
  #dragOriginY = 0;
  #marqueeEl: HTMLDivElement | null = null;
  readonly #viewport: ViewportController = createViewportController({
    initialPanX: 24,
    initialPanY: 24,
    initialZoom: 1,
    maxZoom: 2.5,
    minZoom: 0.25,
  });
  #root: ShadowRoot | null = null;
  readonly #selectedIds = new Set<string>();
  #state: RexCanvasElementState = {
    apiRevision: null,
    connected: false,
    edges: [],
    revision: 0,
    tier: "tier1-documented",
    tiles: [],
  };
  readonly #tileStartPositions = new Map<string, { x: number; y: number }>();
  readonly #tileRecords = new Map<string, TileDomRecord>();
  #tiles: RexCanvasTileView[] = [];
  #viewportEl: HTMLDivElement | null = null;
  readonly #denialMessages = new Map<string, string>();
  #windowMoveListener: ((pe: PointerEvent) => void) | null = null;
  #windowUpListener: (() => void) | null = null;

  connectedCallback(): void {
    if (!this.#root && typeof this.attachShadow === "function") {
      this.#root = this.attachShadow({ mode: "open" });
      this.#renderShell();
      this.#attachListeners();
      this.#renderWorld();
    } else if (this.#root && !this.#windowMoveListener) {
      this.#attachWindowDragListeners();
      this.#renderWorld();
    }
  }

  disconnectedCallback(): void {
    for (const rec of this.#tileRecords.values()) {
      rec.vtMount?.dispose();
    }
    this.#tileRecords.clear();
    if (this.#windowMoveListener && typeof window !== "undefined") {
      window.removeEventListener("pointermove", this.#windowMoveListener);
      this.#windowMoveListener = null;
    }
    if (this.#windowUpListener && typeof window !== "undefined") {
      window.removeEventListener("pointerup", this.#windowUpListener);
      this.#windowUpListener = null;
    }
  }

  get selectedTileIds(): readonly string[] {
    return [...this.#selectedIds];
  }

  get viewportTransform(): {
    readonly panX: number;
    readonly panY: number;
    readonly zoom: number;
  } {
    const { panX, panY, zoom } = this.#viewport.getState();
    return { panX, panY, zoom };
  }

  setState(next: RexCanvasElementState): void {
    this.#state = next;
    this.#tiles = next.tiles.map((t) => ({ ...t }));
    this.#renderHud();
    this.#renderWorld();
  }

  zoomBy(factor: number): void {
    this.#viewport.zoomBy(factor);
    this.#applyTransform();
    this.#renderHud();
  }

  resetView(): void {
    this.#viewport.reset();
    this.#applyTransform();
    this.#renderHud();
  }

  #renderShell(): void {
    if (!this.#root) {
      return;
    }
    this.#root.innerHTML = renderRexCanvasShellHtml();
    this.#viewportEl = this.#root.querySelector("[data-viewport]");
    this.#marqueeEl = this.#root.querySelector("[data-marquee]");
    this.#root
      .querySelector('[data-zoom="in"]')
      ?.addEventListener("click", () => this.zoomBy(1.15));
    this.#root
      .querySelector('[data-zoom="out"]')
      ?.addEventListener("click", () => this.zoomBy(0.87));
    this.#root
      .querySelector('[data-zoom="reset"]')
      ?.addEventListener("click", () => this.resetView());
    this.#wireServerSwitchControls();
    this.#renderHud();
    this.#applyTransform();
  }

  #wireServerSwitchControls(): void {
    if (!this.#root) {
      return;
    }
    const input = this.#root.querySelector(
      "[data-server-input]"
    ) as HTMLInputElement | null;
    const btn = this.#root.querySelector(
      "[data-server-switch-btn]"
    ) as HTMLButtonElement | null;
    const triggerSwitch = () => {
      const value = input?.value.trim() ?? "";
      if (!value) {
        return;
      }
      const res = this.#state.onSwitchHost?.(value);
      if (res && typeof res.then === "function") {
        res
          .then((outcome) => {
            if (outcome.ok && input) {
              input.value = "";
            }
          })
          .catch(() => undefined);
      }
    };
    btn?.addEventListener("click", triggerSwitch);
    input?.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        triggerSwitch();
      }
    });
  }

  #buildHostPill(
    h: RexFederatedHostView,
    hostFilter: string,
    activeHostId: string
  ): HTMLButtonElement {
    const btn = document.createElement("button");
    btn.type = "button";
    const isSelected =
      hostFilter === h.id || (hostFilter === "all" && activeHostId === h.id);
    btn.className = `host-pill${isSelected ? " active" : ""}`;
    btn.setAttribute("data-host-pill", h.id);
    const flagParts = formatServerCliFlag(h.serverArg);
    btn.title =
      flagParts.length > 0
        ? `Switch to ${flagParts.join(" ")}`
        : "Local Rex server";
    const dot = document.createElement("span");
    dot.className = `host-dot ${h.connected ? "host-dot-online" : "host-dot-offline"}`;
    const lbl = document.createElement("span");
    lbl.textContent = h.label;
    btn.append(dot, lbl);
    if (h.attentionCount > 0) {
      const badge = document.createElement("span");
      badge.className = "host-pill-attn";
      badge.textContent = `${h.attentionCount}`;
      btn.appendChild(badge);
    }
    btn.addEventListener("click", () => {
      this.#state.onHostFilterChange?.(h.id);
      this.#state.onSwitchHost?.(h.serverArg || h.id)?.catch(() => undefined);
    });
    return btn;
  }

  #renderHostBar(): void {
    if (!this.#root) {
      return;
    }
    const pillsHost = this.#root.querySelector("[data-host-pills]");
    if (pillsHost) {
      const hosts = this.#state.hosts ?? [];
      const hostFilter = this.#state.hostFilter ?? "all";
      const activeHostId = this.#state.activeHostId ?? "local";
      const totalAttn = (this.#state.attentionNeeded ?? []).length;
      const allBtn = document.createElement("button");
      allBtn.type = "button";
      allBtn.className = `host-pill${hostFilter === "all" ? " active" : ""}`;
      allBtn.setAttribute("data-host-pill", "all");
      allBtn.textContent = `All Hosts (${Math.max(hosts.length, 1)})`;
      if (totalAttn > 0) {
        const attn = document.createElement("span");
        attn.className = "host-pill-attn";
        attn.textContent = `${totalAttn} attn`;
        allBtn.appendChild(attn);
      }
      allBtn.addEventListener("click", () => {
        this.#state.onHostFilterChange?.("all");
      });
      pillsHost.replaceChildren(
        allBtn,
        ...hosts.map((h) => this.#buildHostPill(h, hostFilter, activeHostId))
      );
    }

    const errEl = this.#root.querySelector(
      "[data-host-error]"
    ) as HTMLSpanElement | null;
    if (errEl) {
      const errMsg = this.#state.hostSwitchError ?? "";
      errEl.hidden = errMsg.length === 0;
      errEl.textContent = errMsg;
    }
  }

  #renderHud(): void {
    if (!this.#root) {
      return;
    }
    const statusEl = this.#root.querySelector("[data-hud-status]");
    if (statusEl) {
      statusEl.innerHTML = renderRexHudStatusHtml(
        this.#state.tier,
        this.#state.connected,
        this.#state.apiRevision,
        this.#state.activeHostId ?? "local",
        (this.#state.attentionNeeded ?? []).length,
        this.#state.revision,
        this.#selectedIds.size
      );
    }
    const zoomEl = this.#root.querySelector("[data-zoom-label]");
    if (zoomEl) {
      zoomEl.textContent = `${Math.round(this.#viewport.getState().zoom * 100)}%`;
    }
    this.#renderHostBar();
  }

  #applyTransform(): void {
    if (!this.#viewportEl) {
      return;
    }
    this.#viewportEl.style.transform = this.#viewport.cssTransform();
  }

  #attachListeners(): void {
    if (!this.#root) {
      return;
    }
    this.addEventListener(
      "wheel",
      (ev: WheelEvent) => {
        const path = ev.composedPath();
        const overTerminal = path.some(
          (n) =>
            n instanceof HTMLElement && n.classList.contains("tile-vt-host")
        );
        if (overTerminal && !(ev.ctrlKey || ev.metaKey)) {
          return;
        }
        ev.preventDefault();
        const rect = this.getBoundingClientRect();
        const sx = ev.clientX - rect.left;
        const sy = ev.clientY - rect.top;
        const factor = ev.deltaY < 0 ? 1.08 : 0.92;
        this.#viewport.zoomBy(factor, sx, sy);
        this.#applyTransform();
        this.#renderHud();
      },
      { passive: false }
    );

    this.#root.addEventListener("pointerdown", (ev: Event) => {
      this.#onPointerDown(ev as PointerEvent);
    });

    this.#attachWindowDragListeners();
  }

  #attachWindowDragListeners(): void {
    if (typeof window === "undefined" || this.#windowMoveListener) {
      return;
    }
    this.#windowMoveListener = (pe: PointerEvent) => {
      if (!this.#dragMode) {
        return;
      }
      const rect = this.getBoundingClientRect();
      const sx = pe.clientX - rect.left;
      const sy = pe.clientY - rect.top;

      if (this.#dragMode === "pan") {
        this.#viewport.moveDrag(sx, sy);
        this.#applyTransform();
        return;
      }

      if (this.#dragMode === "tiles") {
        const curZoom = this.#viewport.getState().zoom;
        const dx = (sx - this.#dragOriginX) / curZoom;
        const dy = (sy - this.#dragOriginY) / curZoom;
        this.#tiles = this.#tiles.map((t) => {
          const start = this.#tileStartPositions.get(t.id);
          return start
            ? { ...t, x: Math.round(start.x + dx), y: Math.round(start.y + dy) }
            : t;
        });
        this.#renderWorld();
        return;
      }

      if (this.#dragMode === "marquee" && this.#marqueeEl) {
        const left = Math.min(this.#dragOriginX, sx);
        const top = Math.min(this.#dragOriginY, sy);
        const width = Math.abs(sx - this.#dragOriginX);
        const height = Math.abs(sy - this.#dragOriginY);
        this.#marqueeEl.style.left = `${left}px`;
        this.#marqueeEl.style.top = `${top}px`;
        this.#marqueeEl.style.width = `${width}px`;
        this.#marqueeEl.style.height = `${height}px`;

        const curZoom = this.#viewport.getState().zoom;
        const worldOrigin = this.#viewport.screenToWorld(left, top);
        const wx = worldOrigin.x;
        const wy = worldOrigin.y;
        const ww = width / curZoom;
        const wh = height / curZoom;

        this.#selectedIds.clear();
        for (const t of this.#tiles) {
          if (rectsIntersect(wx, wy, ww, wh, t.x, t.y, t.w, t.h)) {
            this.#selectedIds.add(t.id);
          }
        }
        this.#renderHud();
        this.#renderWorld();
      }
    };
    window.addEventListener("pointermove", this.#windowMoveListener);

    this.#windowUpListener = () => {
      if (!this.#dragMode) {
        return;
      }
      const prev = this.#dragMode;
      this.#dragMode = null;
      if (prev === "pan") {
        this.#viewport.endDrag();
      }
      if (this.#marqueeEl) {
        this.#marqueeEl.style.display = "none";
      }
      if (prev === "tiles") {
        this.#state.onLayoutChange?.(this.#tiles);
      }
    };
    window.addEventListener("pointerup", this.#windowUpListener);
  }

  #onPointerDown(pe: PointerEvent): void {
    const target = pe.target as HTMLElement | null;
    if (target?.closest("input, button, .tile-vt-host, .host-cluster-header")) {
      return;
    }
    const rect = this.getBoundingClientRect();
    const sx = pe.clientX - rect.left;
    const sy = pe.clientY - rect.top;
    const header = target?.closest("[data-tile-header]") as HTMLElement | null;
    if (header) {
      this.#beginTileDrag(
        header.getAttribute("data-tile-id") ?? "",
        pe.shiftKey,
        sx,
        sy
      );
      return;
    }
    if (pe.button === 1 || pe.altKey) {
      this.#dragMode = "pan";
      this.#viewport.startDrag(sx, sy);
      return;
    }
    if (!target?.closest("[data-tile-id]")) {
      this.#beginMarquee(sx, sy);
    }
  }

  #beginTileDrag(
    tileId: string,
    shiftKey: boolean,
    sx: number,
    sy: number
  ): void {
    if (!this.#selectedIds.has(tileId)) {
      if (!shiftKey) {
        this.#selectedIds.clear();
      }
      this.#selectedIds.add(tileId);
    }
    this.#dragMode = "tiles";
    this.#dragOriginX = sx;
    this.#dragOriginY = sy;
    this.#tileStartPositions.clear();
    for (const t of this.#tiles) {
      if (this.#selectedIds.has(t.id)) {
        this.#tileStartPositions.set(t.id, { x: t.x, y: t.y });
      }
    }
    this.#renderHud();
    this.#renderWorld();
  }

  #beginMarquee(sx: number, sy: number): void {
    this.#dragMode = "marquee";
    this.#dragOriginX = sx;
    this.#dragOriginY = sy;
    this.#selectedIds.clear();
    if (this.#marqueeEl) {
      this.#marqueeEl.style.display = "block";
      this.#marqueeEl.style.left = `${sx}px`;
      this.#marqueeEl.style.top = `${sy}px`;
      this.#marqueeEl.style.width = "0px";
      this.#marqueeEl.style.height = "0px";
    }
    this.#renderHud();
    this.#renderWorld();
  }

  #buildTileFooter(tile: RexCanvasTileView): HTMLDivElement {
    const footer = document.createElement("div");
    footer.className = "tile-footer";
    const input = document.createElement("input");
    input.className = "tile-input";
    input.placeholder =
      tile.owner === "lion"
        ? "Send command to Lion pane…"
        : "Guarded pane (unsafe_rex_write)…";
    const sendBtn = document.createElement("button");
    sendBtn.className = "hud-btn";
    sendBtn.type = "button";
    sendBtn.textContent = "Send";
    sendBtn.addEventListener("click", () => {
      const text = input.value;
      if (!text) {
        return;
      }
      const pending = this.#state.onSendWrite?.(
        tile.session_id,
        tile.block_id,
        `${text}\r`,
        false
      );
      pending
        ?.then((res) => {
          if (res.allowed) {
            this.#denialMessages.delete(tile.id);
            input.value = "";
          } else {
            this.#denialMessages.set(
              tile.id,
              `Blocked by unsafe_rex_write: ${(res.reasons ?? []).join(", ")}`
            );
          }
          this.#renderWorld();
        })
        .catch(() => undefined);
    });

    const focusBtn = document.createElement("button");
    focusBtn.className = "hud-btn";
    focusBtn.type = "button";
    focusBtn.textContent = "Rex";
    focusBtn.title = "Focus this block in native Rex.app";
    focusBtn.addEventListener("click", () => {
      this.#state.onFocusBlock?.(tile.session_id, tile.block_id);
    });

    footer.append(input, sendBtn, focusBtn);
    return footer;
  }

  #mountVtTile(record: TileDomRecord): VtMountHandle {
    let disposed = false;
    let term: XtermTerminalLike | null = null;
    let dataDisp: { readonly dispose: () => void } | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let ptySocket: WebSocket | null = null;
    let streamSource: EventSource | null = null;
    let currentStreamKey = "";
    let lastRendered = "";
    let offlineLineBuf = "";

    const renderScreen = (raw: string) => {
      const sanitized = capVtChunk(
        stripUnsafeOsc52(raw),
        REX_PTY_CHUNK_MAX_BYTES
      );
      if (sanitized === lastRendered) {
        return;
      }
      lastRendered = sanitized;
      record.fallbackEl.textContent = sanitized;
      if (term) {
        term.reset();
        term.write(sanitized);
      }
    };

    const appendDelta = (raw: string) => {
      const sanitized = capVtChunk(
        stripUnsafeOsc52(raw),
        REX_PTY_CHUNK_MAX_BYTES
      );
      if (sanitized.length === 0) {
        return;
      }
      lastRendered = capVtChunk(
        `${lastRendered}${sanitized}`,
        REX_PTY_CHUNK_MAX_BYTES
      );
      record.fallbackEl.textContent = lastRendered;
      term?.write(sanitized);
    };

    const applyModeControl = (rawJson: string) => {
      try {
        const msg = JSON.parse(rawJson) as {
          readonly decision?: { readonly reasons?: readonly string[] };
          readonly mode?: "demo-vt" | "tier1-vt-snapshot" | "tier2-vt-live";
          readonly transport?: RexPtyTransportState;
          readonly type?: string;
        };
        if (msg.type === "write_denied") {
          const reasons = msg.decision?.reasons ?? [];
          this.#denialMessages.set(
            record.tile.id,
            `Blocked by unsafe_rex_write: ${reasons.join(", ")}`
          );
          this.#syncDenialBanner(record);
          return;
        }
        if (record.vtBadge && (msg.mode || msg.transport)) {
          record.vtBadge.textContent = formatVtModeBadge(
            msg.mode,
            this.#state.connected,
            this.#state.tier,
            msg.transport
          );
        }
      } catch {
        // Ignore malformed control frame.
      }
    };

    const handleVtData = (data: string) => {
      if (disposed || !data) {
        return;
      }
      const current = record.tile;
      const owner = current.owner ?? "user";
      const proc = current.process ?? "zsh";
      if (!shouldForwardVtKeystroke(owner, proc, false, true)) {
        const pending = this.#state.onSendWrite?.(
          current.session_id,
          current.block_id,
          data,
          false
        );
        if (pending) {
          pending
            .then((res) => {
              if (!res.allowed) {
                this.#denialMessages.set(
                  current.id,
                  `Blocked by unsafe_rex_write: ${(res.reasons ?? []).join(", ")}`
                );
                this.#syncDenialBanner(record);
              }
            })
            .catch(() => undefined);
        } else {
          this.#denialMessages.set(
            current.id,
            "Blocked by unsafe_rex_write: non_lion_owned_pane"
          );
          this.#syncDenialBanner(record);
        }
        return;
      }
      if (this.#state.bridgeUrl) {
        this.#state
          .onSendWrite?.(current.session_id, current.block_id, data, false)
          .then((res) => {
            if (res.allowed) {
              this.#denialMessages.delete(current.id);
            } else {
              this.#denialMessages.set(
                current.id,
                `Blocked by unsafe_rex_write: ${(res.reasons ?? []).join(", ")}`
              );
            }
            this.#syncDenialBanner(record);
          })
          .catch(() => undefined);
        return;
      }
      // Offline demo interactive echo + command submission on Enter.
      if (data === "\r") {
        term?.write("\r\n");
        const cmd = offlineLineBuf.trim();
        offlineLineBuf = "";
        if (cmd.length > 0) {
          term?.write(`\u001b[38;2;52;211;153m✓\u001b[0m queued: ${cmd}\r\n`);
          this.#state
            .onSendWrite?.(
              current.session_id,
              current.block_id,
              `${cmd}\r`,
              false
            )
            .catch(() => undefined);
        }
      } else if (data === "\u007f") {
        if (offlineLineBuf.length > 0) {
          offlineLineBuf = offlineLineBuf.slice(0, -1);
          term?.write("\b \b");
        }
      } else if (data >= " ") {
        offlineLineBuf += data;
        term?.write(data);
      }
    };

    const openSseFallback = (bridgeUrl: string) => {
      const current = record.tile;
      if (disposed || streamSource || typeof EventSource === "undefined") {
        return;
      }
      const base = normalizeBridgeBaseUrl(bridgeUrl);
      const sseUrl = `${base}/rex/block/${encodeURIComponent(current.session_id)}/${encodeURIComponent(current.block_id)}/stream?format=vt`;
      streamSource = new EventSource(sseUrl);
      streamSource.addEventListener("frame", (ev) => {
        if (disposed) {
          return;
        }
        try {
          const payload = JSON.parse((ev as MessageEvent).data) as {
            readonly mode?: "demo-vt" | "tier1-vt-snapshot" | "tier2-vt-live";
            readonly screen?: string;
          };
          if (typeof payload.screen === "string") {
            renderScreen(payload.screen);
          }
          if (record.vtBadge && payload.mode) {
            record.vtBadge.textContent = formatVtModeBadge(
              payload.mode,
              this.#state.connected,
              this.#state.tier,
              "sse-vt-snapshot"
            );
          }
        } catch {
          // Ignore malformed VT SSE frame.
        }
      });
    };

    const updateStream = (
      bridgeUrl: string | undefined,
      bridgeToken: string | undefined
    ) => {
      const current = record.tile;
      if (disposed || !bridgeUrl || !current.block_id) {
        ptySocket?.close();
        ptySocket = null;
        streamSource?.close();
        streamSource = null;
        currentStreamKey = "";
        return;
      }
      const wsUrl = buildBridgePtyWsUrl(
        bridgeUrl,
        current.session_id,
        current.block_id
      );
      const nextKey = `${wsUrl}#${bridgeToken ?? ""}`;
      if (nextKey === currentStreamKey) {
        return;
      }
      ptySocket?.close();
      ptySocket = null;
      streamSource?.close();
      streamSource = null;
      currentStreamKey = nextKey;

      if (typeof WebSocket === "undefined") {
        openSseFallback(bridgeUrl);
        return;
      }

      let receivedBinary = false;
      const ws = new WebSocket(wsUrl, [
        ...buildBridgePtyWsProtocols(bridgeToken),
      ]);
      ws.binaryType = "arraybuffer";
      ptySocket = ws;

      ws.addEventListener("message", (ev) => {
        if (disposed || !(ev.data instanceof ArrayBuffer)) {
          return;
        }
        receivedBinary = true;
        const decoded = decodeBridgePtyBinaryFrame(new Uint8Array(ev.data));
        if (decoded.frameType === REX_BRIDGE_PTY_FRAME_SNAPSHOT) {
          renderScreen(decoded.text);
        } else if (decoded.frameType === REX_BRIDGE_PTY_FRAME_DELTA) {
          appendDelta(decoded.text);
        } else if (decoded.frameType === REX_BRIDGE_PTY_FRAME_MODE) {
          applyModeControl(decoded.text);
        }
      });

      ws.addEventListener("error", () => {
        if (!(disposed || receivedBinary)) {
          openSseFallback(bridgeUrl);
        }
      });

      ws.addEventListener("close", () => {
        if (ptySocket === ws) {
          ptySocket = null;
        }
        if (!(disposed || receivedBinary)) {
          openSseFallback(bridgeUrl);
        }
      });
    };

    const hostEl = record.vtHostEl;
    if (hostEl && typeof window !== "undefined") {
      loadXtermModules()
        .then(({ FitAddon, Terminal }) => {
          if (disposed || !hostEl.isConnected) {
            return;
          }
          const created = new Terminal({
            convertEol: true,
            cursorBlink: true,
            fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
            fontSize: 11,
            lineHeight: 1.35,
            scrollback: 1000,
            theme: REX_XTERM_DARK_THEME,
          });
          const fitAddon = new FitAddon();
          created.loadAddon(fitAddon);
          created.open(hostEl);
          try {
            fitAddon.fit();
          } catch {
            // Fit safely after layout completes.
          }
          term = created;
          record.fallbackEl.hidden = true;
          hostEl.setAttribute("data-vt-ready", "true");
          if (lastRendered.length > 0) {
            created.write(lastRendered);
          }
          dataDisp = created.onData(handleVtData);
          if (typeof ResizeObserver !== "undefined") {
            resizeObserver = new ResizeObserver(() => {
              if (!disposed) {
                try {
                  fitAddon.fit();
                } catch {
                  // Ignore zero-size transient layout frames.
                }
              }
            });
            resizeObserver.observe(hostEl);
          }
        })
        .catch(() => {
          // Keep plain <pre> fallback visible if xterm cannot mount.
        });
    }

    return {
      dispose: () => {
        disposed = true;
        ptySocket?.close();
        ptySocket = null;
        streamSource?.close();
        streamSource = null;
        resizeObserver?.disconnect();
        resizeObserver = null;
        dataDisp?.dispose();
        dataDisp = null;
        term?.dispose();
        term = null;
      },
      setScreen: renderScreen,
      updateStream,
    };
  }

  #syncDenialBanner(record: TileDomRecord): void {
    const denial = this.#denialMessages.get(record.tile.id);
    if (denial) {
      record.denialEl.hidden = false;
      record.denialEl.textContent = denial;
    } else {
      record.denialEl.hidden = true;
      record.denialEl.textContent = "";
    }
  }

  #createTileRecord(tile: RexCanvasTileView): TileDomRecord {
    const el = document.createElement("div");
    el.setAttribute("data-tile-id", tile.id);

    const header = document.createElement("div");
    header.className = "tile-header";
    header.setAttribute("data-tile-header", "true");
    header.setAttribute("data-tile-id", tile.id);

    const titleEl = document.createElement("span");
    titleEl.className = "tile-title";
    header.appendChild(titleEl);

    const badgesWrap = document.createElement("span");
    badgesWrap.className = "tile-badges";

    const hostBadge = document.createElement("span");
    hostBadge.className = "tile-host-badge";
    hostBadge.setAttribute("data-tile-host", "true");
    badgesWrap.appendChild(hostBadge);

    let vtBadge: HTMLSpanElement | null = null;
    if (tile.tile_kind === "rex-terminal") {
      vtBadge = document.createElement("span");
      vtBadge.className = "vt-badge";
      vtBadge.setAttribute("data-vt-badge", "true");
      badgesWrap.appendChild(vtBadge);
    }

    const badge = document.createElement("span");
    badgesWrap.appendChild(badge);
    header.appendChild(badgesWrap);
    el.appendChild(header);

    const fallbackEl = document.createElement("pre");
    let vtHostEl: HTMLDivElement | null = null;

    if (tile.tile_kind === "rex-terminal") {
      const body = document.createElement("div");
      body.className = "tile-body";
      vtHostEl = document.createElement("div");
      vtHostEl.className = "tile-vt-host";
      vtHostEl.setAttribute("data-vt-host", tile.id);
      fallbackEl.className = "tile-screen tile-screen-fallback";
      body.append(vtHostEl, fallbackEl);
      el.appendChild(body);
    } else {
      fallbackEl.className = "tile-screen";
      el.appendChild(fallbackEl);
    }

    const denialEl = document.createElement("div");
    denialEl.className = "tile-denied";
    denialEl.hidden = true;
    el.appendChild(denialEl);

    if (tile.tile_kind === "rex-terminal" && tile.block_id) {
      el.appendChild(this.#buildTileFooter(tile));
    }

    const record: TileDomRecord = {
      badge,
      denialEl,
      el,
      fallbackEl,
      hostBadge,
      tile,
      titleEl,
      vtBadge,
      vtHostEl,
      vtMount: null,
    };
    return record;
  }

  #updateTileRecord(record: TileDomRecord, tile: RexCanvasTileView): void {
    record.tile = tile;
    const hostId = resolveTileHostId(tile);
    record.el.setAttribute("data-tile-host-id", hostId);
    record.hostBadge.textContent = hostId;
    record.hostBadge.style.borderColor = pickHostAccentColor(hostId);
    record.el.className = [
      "tile",
      tile.tile_kind === "lion-node" ? "tile-lion" : "",
      this.#selectedIds.has(tile.id) ? "selected" : "",
    ]
      .filter(Boolean)
      .join(" ");
    record.el.style.left = `${tile.x}px`;
    record.el.style.top = `${tile.y}px`;
    record.el.style.width = `${tile.w}px`;
    record.el.style.height = `${tile.h}px`;

    record.titleEl.textContent = tile.title;
    const status =
      tile.status ?? (tile.tile_kind === "lion-node" ? "done" : "idle");
    record.badge.className = `status-dot status-${status}`;
    record.badge.textContent =
      status === "blocked" && tile.statusKind && tile.statusKind !== "none"
        ? `blocked:${tile.statusKind}`
        : status;

    if (record.vtBadge) {
      record.vtBadge.textContent = formatVtModeBadge(
        tile.vtMode,
        this.#state.connected,
        this.#state.tier
      );
    }

    const defaultText =
      tile.tile_kind === "lion-node"
        ? "Lion JournaledDatabase & formal proof node.\nSyncs spatial layout via SSE without server-side Lua."
        : tile.statusMsg || "(no terminal output captured yet)";
    const nextScreen = tile.screen ?? defaultText;

    if (tile.tile_kind === "rex-terminal") {
      if (!record.vtMount) {
        record.vtMount = this.#mountVtTile(record);
      }
      record.vtMount.setScreen(nextScreen);
      record.vtMount.updateStream(
        this.#state.bridgeUrl,
        this.#state.bridgeToken
      );
    } else {
      record.fallbackEl.textContent = nextScreen;
    }

    this.#syncDenialBanner(record);
  }

  #renderHostClusterBox(box: RexHostClusterBox): HTMLDivElement {
    const clusterEl = document.createElement("div");
    clusterEl.className = `host-cluster${box.active ? " active" : ""}`;
    clusterEl.setAttribute("data-host-cluster", box.hostId);
    clusterEl.style.left = `${box.x}px`;
    clusterEl.style.top = `${box.y}px`;
    clusterEl.style.width = `${box.w}px`;
    clusterEl.style.height = `${box.h}px`;
    clusterEl.style.borderColor = box.accentColor;

    const header = document.createElement("div");
    header.className = "host-cluster-header";
    header.innerHTML = renderRexHostClusterHeaderHtml(box);
    header.addEventListener("click", () => {
      this.#state
        .onSwitchHost?.(box.serverArg || box.hostId)
        ?.catch(() => undefined);
    });
    clusterEl.appendChild(header);
    return clusterEl;
  }

  #renderHostClusters(visibleTiles: readonly RexCanvasTileView[]): void {
    if (!this.#root) {
      return;
    }
    const clustersHost = this.#root.querySelector("[data-host-clusters]");
    if (!clustersHost) {
      return;
    }
    const hostFilter = this.#state.hostFilter ?? "all";
    const allHosts = this.#state.hosts ?? [];
    const filteredHosts =
      hostFilter === "all" || hostFilter.length === 0
        ? allHosts
        : allHosts.filter((h) => h.id === hostFilter);
    const boxes = computeHostClusterBoxes(
      filteredHosts,
      visibleTiles,
      this.#state.attentionNeeded ?? []
    );
    clustersHost.replaceChildren(
      ...boxes.map((b) => this.#renderHostClusterBox(b))
    );
  }

  #renderWorld(): void {
    if (!this.#root) {
      return;
    }
    const tilesHost = this.#root.querySelector("[data-tiles]");
    const edgesSvg = this.#root.querySelector("[data-edges]");
    if (!(tilesHost && edgesSvg)) {
      return;
    }

    const visibleTiles = filterTilesByHost(
      this.#tiles,
      this.#state.hostFilter ?? "all"
    ) as readonly RexCanvasTileView[];
    this.#renderHostClusters(visibleTiles);

    const tileById = new Map(visibleTiles.map((t) => [t.id, t]));
    edgesSvg.innerHTML = renderRexEdgesSvgHtml(this.#state.edges, visibleTiles);

    // Dispose removed tiles cleanly (zero leaked xterm instances or SSE streams).
    for (const [id, rec] of this.#tileRecords.entries()) {
      if (!tileById.has(id)) {
        rec.vtMount?.dispose();
        rec.el.remove();
        this.#tileRecords.delete(id);
      }
    }

    // Reconcile tiles in place so xterm.js terminals preserve cursor/scrollback across drag & state updates.
    for (const tile of visibleTiles) {
      let rec = this.#tileRecords.get(tile.id);
      if (!rec) {
        rec = this.#createTileRecord(tile);
        this.#tileRecords.set(tile.id, rec);
        tilesHost.appendChild(rec.el);
      }
      this.#updateTileRecord(rec, tile);
    }
  }
}

export const registerLionRexCanvasElement = (): void => {
  if (
    typeof customElements !== "undefined" &&
    !customElements.get(LION_REX_CANVAS_TAG)
  ) {
    customElements.define(LION_REX_CANVAS_TAG, LionRexCanvasElement);
  }
};
