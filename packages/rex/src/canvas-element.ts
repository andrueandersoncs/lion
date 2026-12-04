import {
  REX_CANVAS_STYLES,
  REX_OFFLINE_DEMO_EDGES,
  REX_OFFLINE_DEMO_TILES,
  type RexCanvasEdgeView,
  type RexCanvasTileView,
} from "./canvas-kernel.ts";
import {
  clampCanvasZoom,
  isSafeRexWriteTarget,
  rectsIntersect,
  screenToWorldCoord,
  worldToScreenCoord,
} from "./protocol-kernel.ts";

const TRAILING_SLASHES_RE = /\/+$/;
const normalizeBaseUrl = (url: string): string =>
  url.replace(TRAILING_SLASHES_RE, "");

export interface RexCanvasElementState {
  readonly apiRevision: number | null;
  readonly bridgeUrl?: string;
  readonly connected: boolean;
  readonly edges: readonly RexCanvasEdgeView[];
  readonly onFocusBlock?: (sessionId: string, blockId: string) => void;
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
  #panX = 24;
  #panY = 24;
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
  #tiles: RexCanvasTileView[] = [];
  #viewportEl: HTMLDivElement | null = null;
  #zoom = 1;
  readonly #denialMessages = new Map<string, string>();

  connectedCallback(): void {
    if (!this.#root && typeof this.attachShadow === "function") {
      this.#root = this.attachShadow({ mode: "open" });
      this.#renderShell();
      this.#attachListeners();
      this.#renderWorld();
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
    return { panX: this.#panX, panY: this.#panY, zoom: this.#zoom };
  }

  setState(next: RexCanvasElementState): void {
    this.#state = next;
    this.#tiles = next.tiles.map((t) => ({ ...t }));
    this.#renderHud();
    this.#renderWorld();
  }

  zoomBy(factor: number): void {
    this.#zoom = clampCanvasZoom(this.#zoom * factor);
    this.#applyTransform();
    this.#renderHud();
  }

  resetView(): void {
    this.#panX = 24;
    this.#panY = 24;
    this.#zoom = 1;
    this.#applyTransform();
    this.#renderHud();
  }

  #renderShell(): void {
    if (!this.#root) {
      return;
    }
    this.#root.innerHTML = `<style>${REX_CANVAS_STYLES}</style>
      <div class="hud">
        <div class="hud-group" data-hud-status></div>
        <div class="hud-group">
          <button class="hud-btn" type="button" data-zoom="out">-</button>
          <span data-zoom-label>100%</span>
          <button class="hud-btn" type="button" data-zoom="in">+</button>
          <button class="hud-btn" type="button" data-zoom="reset">Fit</button>
        </div>
      </div>
      <div class="viewport" data-viewport>
        <svg class="edges" data-edges></svg>
        <div data-tiles></div>
      </div>
      <div class="marquee" data-marquee></div>`;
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
    this.#renderHud();
    this.#applyTransform();
  }

  #renderHud(): void {
    if (!this.#root) {
      return;
    }
    const statusEl = this.#root.querySelector("[data-hud-status]");
    if (statusEl) {
      const tierCls =
        this.#state.tier === "tier2-live"
          ? "pill pill-tier2"
          : "pill pill-tier1";
      const tierLabel =
        this.#state.tier === "tier2-live"
          ? "Tier 2 Live (/api/data)"
          : "Tier 1 Documented (help.all + format)";
      const connLabel = this.#state.connected
        ? `Rex API rev ${this.#state.apiRevision ?? "?"}`
        : "Demo / Offline Journaled Workspace";
      statusEl.innerHTML = `<span class="${tierCls}">${tierLabel}</span><span>${connLabel}</span><span>Journal rev ${this.#state.revision}</span><span>Selected: ${this.#selectedIds.size}</span>`;
    }
    const zoomEl = this.#root.querySelector("[data-zoom-label]");
    if (zoomEl) {
      zoomEl.textContent = `${Math.round(this.#zoom * 100)}%`;
    }
  }

  #applyTransform(): void {
    if (!this.#viewportEl) {
      return;
    }
    this.#viewportEl.style.transform = `translate(${this.#panX}px, ${this.#panY}px) scale(${this.#zoom})`;
  }

  #attachListeners(): void {
    if (!this.#root) {
      return;
    }
    this.addEventListener(
      "wheel",
      (ev: WheelEvent) => {
        ev.preventDefault();
        const rect = this.getBoundingClientRect();
        const sx = ev.clientX - rect.left;
        const sy = ev.clientY - rect.top;
        const wx = screenToWorldCoord(sx, this.#panX, this.#zoom);
        const wy = screenToWorldCoord(sy, this.#panY, this.#zoom);
        const factor = ev.deltaY < 0 ? 1.08 : 0.92;
        this.#zoom = clampCanvasZoom(this.#zoom * factor);
        this.#panX = sx - worldToScreenCoord(wx, 0, this.#zoom);
        this.#panY = sy - worldToScreenCoord(wy, 0, this.#zoom);
        this.#applyTransform();
        this.#renderHud();
      },
      { passive: false }
    );

    this.#root.addEventListener("pointerdown", (ev: Event) => {
      this.#onPointerDown(ev as PointerEvent);
    });

    window.addEventListener("pointermove", (pe: PointerEvent) => {
      if (!this.#dragMode) {
        return;
      }
      const rect = this.getBoundingClientRect();
      const sx = pe.clientX - rect.left;
      const sy = pe.clientY - rect.top;

      if (this.#dragMode === "pan") {
        this.#panX = sx - this.#dragOriginX;
        this.#panY = sy - this.#dragOriginY;
        this.#applyTransform();
        return;
      }

      if (this.#dragMode === "tiles") {
        const dx = (sx - this.#dragOriginX) / this.#zoom;
        const dy = (sy - this.#dragOriginY) / this.#zoom;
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

        const wx = screenToWorldCoord(left, this.#panX, this.#zoom);
        const wy = screenToWorldCoord(top, this.#panY, this.#zoom);
        const ww = width / this.#zoom;
        const wh = height / this.#zoom;

        this.#selectedIds.clear();
        for (const t of this.#tiles) {
          if (rectsIntersect(wx, wy, ww, wh, t.x, t.y, t.w, t.h)) {
            this.#selectedIds.add(t.id);
          }
        }
        this.#renderHud();
        this.#renderWorld();
      }
    });

    window.addEventListener("pointerup", () => {
      if (!this.#dragMode) {
        return;
      }
      const prev = this.#dragMode;
      this.#dragMode = null;
      if (this.#marqueeEl) {
        this.#marqueeEl.style.display = "none";
      }
      if (prev === "tiles") {
        this.#state.onLayoutChange?.(this.#tiles);
      }
    });
  }

  #onPointerDown(pe: PointerEvent): void {
    const target = pe.target as HTMLElement | null;
    if (target?.closest("input, button")) {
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
      this.#dragOriginX = sx - this.#panX;
      this.#dragOriginY = sy - this.#panY;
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

  #buildTileElement(tile: RexCanvasTileView): HTMLDivElement {
    const el = document.createElement("div");
    el.className = [
      "tile",
      tile.tile_kind === "lion-node" ? "tile-lion" : "",
      this.#selectedIds.has(tile.id) ? "selected" : "",
    ]
      .filter(Boolean)
      .join(" ");
    el.setAttribute("data-tile-id", tile.id);
    el.style.left = `${tile.x}px`;
    el.style.top = `${tile.y}px`;
    el.style.width = `${tile.w}px`;
    el.style.height = `${tile.h}px`;

    const header = document.createElement("div");
    header.className = "tile-header";
    header.setAttribute("data-tile-header", "true");
    header.setAttribute("data-tile-id", tile.id);

    const title = document.createElement("span");
    title.className = "tile-title";
    title.textContent = tile.title;
    header.appendChild(title);

    const status =
      tile.status ?? (tile.tile_kind === "lion-node" ? "done" : "idle");
    const badge = document.createElement("span");
    badge.className = `status-dot status-${status}`;
    badge.textContent =
      status === "blocked" && tile.statusKind && tile.statusKind !== "none"
        ? `blocked:${tile.statusKind}`
        : status;
    header.appendChild(badge);
    el.appendChild(header);

    const pre = document.createElement("pre");
    pre.className = "tile-screen";
    const defaultText =
      tile.tile_kind === "lion-node"
        ? "Lion JournaledDatabase & formal proof node.\nSyncs spatial layout via SSE without server-side Lua."
        : tile.statusMsg || "(no terminal output captured yet)";
    pre.textContent = tile.screen ?? defaultText;
    el.appendChild(pre);

    const denial = this.#denialMessages.get(tile.id);
    if (denial) {
      const denyEl = document.createElement("div");
      denyEl.className = "tile-denied";
      denyEl.textContent = denial;
      el.appendChild(denyEl);
    }

    if (tile.tile_kind === "rex-terminal" && tile.block_id) {
      el.appendChild(this.#buildTileFooter(tile));
    }
    return el;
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

    const tileById = new Map(this.#tiles.map((t) => [t.id, t]));
    const edgePaths: string[] = [];
    for (const edge of this.#state.edges) {
      const a = tileById.get(edge.from_tile);
      const b = tileById.get(edge.to_tile);
      if (!(a && b)) {
        continue;
      }
      const x1 = a.x + a.w / 2;
      const y1 = a.y + a.h / 2;
      const x2 = b.x + b.w / 2;
      const y2 = b.y + b.h / 2;
      const cx = (x1 + x2) / 2;
      edgePaths.push(
        `<path d="M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}" fill="none" stroke="rgba(167,139,250,0.55)" stroke-width="2" stroke-dasharray="5 4" />`,
        `<text x="${cx}" y="${(y1 + y2) / 2 - 6}" fill="#c4b5fd" font-size="11" text-anchor="middle">${edge.label.replace(/</g, "&lt;")}</text>`
      );
    }
    edgesSvg.innerHTML = edgePaths.join("");

    tilesHost.innerHTML = "";
    for (const tile of this.#tiles) {
      tilesHost.appendChild(this.#buildTileElement(tile));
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

export interface RexCanvasAttentionEntry {
  readonly block_id: string;
  readonly msg: string;
  readonly priority: number;
  readonly reason: string;
  readonly session_id: string;
}

export interface RexCanvasControllerSnapshot {
  readonly apiRevision: number | null;
  readonly attentionQueue: readonly RexCanvasAttentionEntry[];
  readonly bridgeUrl: string | null;
  readonly connected: boolean;
  readonly edges: readonly RexCanvasEdgeView[];
  readonly revision: number;
  readonly simulationNote: string | null;
  readonly tier: "tier1-documented" | "tier2-live";
  readonly tiles: readonly RexCanvasTileView[];
}

export interface RexCanvasController {
  readonly dispose: () => void;
  readonly focusBlock: (sessionId: string, blockId: string) => Promise<void>;
  readonly getState: () => RexCanvasControllerSnapshot;
  readonly persistLayout: (
    tiles: readonly RexCanvasTileView[]
  ) => Promise<void>;
  readonly sendWrite: (
    sessionId: string,
    blockId: string,
    text: string,
    approved: boolean
  ) => Promise<{
    readonly allowed: boolean;
    readonly reasons?: readonly string[];
  }>;
  readonly simulateApproval: () => Promise<string>;
  readonly subscribe: (listener: () => void) => () => void;
  readonly sync: () => Promise<void>;
}

export const createRexCanvasController = (options: {
  readonly bridgeUrl: string | null;
  readonly token: string | null;
}): RexCanvasController => {
  const listeners = new Set<() => void>();
  let eventSource: EventSource | null = null;
  let state: RexCanvasControllerSnapshot = {
    apiRevision: null,
    attentionQueue: [
      {
        block_id: "block:lion-subagent-2",
        msg: "Approve deploying verified migration spec?",
        priority: 1,
        reason: "blocked_permission",
        session_id: "session:lion-demo",
      },
    ],
    bridgeUrl: options.bridgeUrl,
    connected: false,
    edges: REX_OFFLINE_DEMO_EDGES,
    revision: 1,
    simulationNote: null,
    tier: "tier1-documented",
    tiles: REX_OFFLINE_DEMO_TILES,
  };

  const notify = () => {
    for (const fn of listeners) {
      fn();
    }
  };

  const authHeaders = (): Record<string, string> => ({
    "content-type": "application/json",
    ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
  });

  const applyBridgePayload = (raw: {
    readonly apiRevision?: number | null;
    readonly attentionQueue?: readonly RexCanvasAttentionEntry[];
    readonly blocks?: readonly {
      readonly id: string;
      readonly kind: string;
      readonly msg: string;
      readonly owner: "lion" | "user";
      readonly process: string;
      readonly session_id: string;
      readonly status: string;
    }[];
    readonly connected?: boolean;
    readonly edges?: readonly RexCanvasEdgeView[];
    readonly mirrors?: Readonly<Record<string, string>>;
    readonly revision?: number;
    readonly tier?: "tier1-documented" | "tier2-live";
    readonly tiles?: readonly RexCanvasTileView[];
  }) => {
    const blocksById = new Map((raw.blocks ?? []).map((b) => [b.id, b]));
    const mirrors = raw.mirrors ?? {};
    const tiles: RexCanvasTileView[] = (raw.tiles ?? []).map((t) => {
      const blk = blocksById.get(t.block_id);
      const mirrorKey = `${t.session_id}/${t.block_id}`;
      return {
        ...t,
        ...(blk
          ? {
              owner: blk.owner,
              process: blk.process,
              status: blk.status,
              statusKind: blk.kind,
              statusMsg: blk.msg,
            }
          : {}),
        ...(mirrors[mirrorKey] === undefined
          ? {}
          : { screen: mirrors[mirrorKey] }),
      };
    });
    state = {
      ...state,
      apiRevision: raw.apiRevision ?? null,
      attentionQueue: raw.attentionQueue ?? [],
      connected: raw.connected ?? true,
      edges: raw.edges ?? [],
      revision: raw.revision ?? state.revision,
      tier: raw.tier ?? "tier1-documented",
      tiles,
    };
    notify();
  };

  const connectBridge = () => {
    if (!options.bridgeUrl) {
      return;
    }
    const base = normalizeBaseUrl(options.bridgeUrl);
    fetch(`${base}/rex/state`, { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          applyBridgePayload(data);
        }
      })
      .catch(() => undefined);

    if (typeof EventSource !== "undefined") {
      const sseUrl = `${base}/rex/events${options.token ? `?token=${encodeURIComponent(options.token)}` : ""}`;
      eventSource = new EventSource(sseUrl);
      eventSource.addEventListener("state", (ev) => {
        try {
          applyBridgePayload(JSON.parse((ev as MessageEvent).data));
        } catch {
          // Ignore malformed SSE event frames.
        }
      });
    }
  };

  connectBridge();

  return {
    dispose: () => {
      eventSource?.close();
      eventSource = null;
      listeners.clear();
    },
    focusBlock: async (sessionId, blockId) => {
      if (!options.bridgeUrl) {
        return;
      }
      const base = normalizeBaseUrl(options.bridgeUrl);
      await fetch(
        `${base}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/focus`,
        { headers: authHeaders(), method: "POST" }
      ).catch(() => undefined);
    },
    getState: () => state,
    persistLayout: async (tiles) => {
      state = { ...state, revision: state.revision + 1, tiles };
      notify();
      if (!options.bridgeUrl) {
        return;
      }
      const base = normalizeBaseUrl(options.bridgeUrl);
      const res = await fetch(`${base}/rex/layout`, {
        body: JSON.stringify({
          tiles: tiles.map((t) => ({
            block_id: t.block_id,
            group_id: t.group_id,
            h: t.h,
            id: t.id,
            session_id: t.session_id,
            tile_kind: t.tile_kind,
            title: t.title,
            w: t.w,
            x: t.x,
            y: t.y,
          })),
        }),
        headers: authHeaders(),
        method: "POST",
      }).catch(() => null);
      if (res?.ok) {
        const body = (await res.json()) as { readonly revision?: number };
        if (typeof body.revision === "number") {
          state = { ...state, revision: body.revision };
          notify();
        }
      }
    },
    sendWrite: async (sessionId, blockId, text, approved) => {
      if (!options.bridgeUrl) {
        const target = state.tiles.find((t) => t.block_id === blockId);
        const owner = target?.owner ?? "user";
        const proc = target?.process ?? "zsh";
        const allowed = isSafeRexWriteTarget(owner, proc, approved);
        if (!allowed) {
          const reasons: string[] = [];
          if (owner !== "lion" && !approved) {
            reasons.push("non_lion_owned_pane");
          }
          if (proc === "ssh" || proc === "sudo" || proc === "su") {
            reasons.push("sensitive_process");
          }
          return { allowed: false, reasons };
        }
        state = {
          ...state,
          revision: state.revision + 1,
          tiles: state.tiles.map((t) =>
            t.block_id === blockId
              ? { ...t, screen: `${t.screen ?? ""}\n> ${text.trim()}` }
              : t
          ),
        };
        notify();
        return { allowed: true };
      }
      const base = normalizeBaseUrl(options.bridgeUrl);
      const res = await fetch(
        `${base}/rex/block/${encodeURIComponent(sessionId)}/${encodeURIComponent(blockId)}/write`,
        {
          body: JSON.stringify({ approved, data: text }),
          headers: authHeaders(),
          method: "POST",
        }
      );
      const body = (await res.json()) as {
        readonly decision?: { readonly reasons?: readonly string[] };
        readonly ok?: boolean;
      };
      return {
        allowed: res.ok && body.ok === true,
        ...(body.decision?.reasons ? { reasons: body.decision.reasons } : {}),
      };
    },
    simulateApproval: async () => {
      const target = state.attentionQueue[0];
      if (!options.bridgeUrl) {
        const note = target
          ? `assuming approved(${target.block_id}): queue ${state.attentionQueue.length} → ${Math.max(0, state.attentionQueue.length - 1)} (base DB r${state.revision} unchanged)`
          : "assuming: attention queue already clear";
        state = { ...state, simulationNote: note };
        notify();
        return note;
      }
      const base = normalizeBaseUrl(options.bridgeUrl);
      const res = await fetch(`${base}/rex/simulate-approval`, {
        body: JSON.stringify({
          ...(target ? { block_id: target.block_id } : {}),
        }),
        headers: authHeaders(),
        method: "POST",
      });
      const body = (await res.json()) as {
        readonly afterCount: number;
        readonly beforeCount: number;
        readonly block_id: string;
        readonly revision: number;
      };
      const note = `assuming approved(${body.block_id || "none"}): queue ${body.beforeCount} → ${body.afterCount} (base DB r${body.revision} unchanged)`;
      state = { ...state, simulationNote: note };
      notify();
      return note;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    sync: async () => {
      if (!options.bridgeUrl) {
        notify();
        return;
      }
      const base = normalizeBaseUrl(options.bridgeUrl);
      await fetch(`${base}/rex/sync`, {
        headers: authHeaders(),
        method: "POST",
      }).catch(() => undefined);
    },
  };
};
