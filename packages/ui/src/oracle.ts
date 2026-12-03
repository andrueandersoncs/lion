/**
 * Lion-Driven Fuzz Generator & Generic Browser Physics Oracle (`@lionlang/ui/oracle`).
 *
 * Completely obviates manually writing Playwright tests:
 * 1. `generateOracleCases`: automatically synthesizes boundary viewports,
 *    extreme/i18n/RTL content strings, and exhaustive reachable + adversarial
 *    interaction sequences directly from a `UiUxSpec`.
 * 2. `BROWSER_SNAPSHOT_SCRIPT`: a single generic collector script runnable via
 *    Playwright/Puppeteer/CDP `page.evaluate(...)` to extract real rendered
 *    DOM geometry, hit-testing occlusion, focus, and ARIA facts as pure JSON.
 * 3. `verifyBrowserSnapshots`: loads rendered `BrowserSnapshot` facts into a
 *    Lion `LogicDatabase` and checks real browser-physics invariants (overflow,
 *    interactive overlap, touch-target floor, click occlusion, focus trap) with
 *    exact Lion `why` provenance.
 * 4. `verifyBrowserTrace`: validates a captured runtime execution trace against
 *    `spec.flow` using Lion's `proof/trace` + `proof/valid?` kernel check.
 */
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { verifyProof } from "@lionlang/core/logic/proof";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { elementOverflowsContainerX } from "./oracle-physics-kernel.ts";
import type { TransitionDescriptor, UiUxSpec } from "./verify.ts";

// ---------------------------------------------------------------------------
// Snapshot & trace data types
// ---------------------------------------------------------------------------

export interface DomBox {
  readonly height: number;
  readonly width: number;
  readonly x: number;
  readonly y: number;
}

export interface BrowserNodeFact {
  readonly box: DomBox;
  /** Inner clientWidth of this element when measured in a live browser (for container overflow detection). */
  readonly clientWidth?: number;
  readonly disabled: boolean;
  /** Monotonic per-Element DOM identity stamped by BROWSER_SNAPSHOT_SCRIPT to detect mid-interaction remounts. */
  readonly domInstanceId?: number;
  readonly fontSize: number;
  readonly id: string;
  readonly inOpenDialog?: boolean;
  readonly interactive: boolean;
  readonly name: string;
  readonly occluded: boolean;
  /** True when the element or its content visibly overflows a non-scrollable container border. */
  readonly overflowsContainer?: boolean;
  /** Right edge of the nearest non-scrollable card/metric/alert/button ancestor box, if any. */
  readonly parentRight?: number;
  readonly role: string;
  /** Horizontal scrollWidth of this element when measured in a live browser. */
  readonly scrollWidth?: number;
  readonly tag: string;
  readonly visible: boolean;
  readonly zIndex: number;
}

export interface BrowserSnapshot {
  readonly activeElementId: string | null;
  readonly horizontalOverflow: boolean;
  readonly id: string;
  /** Optional interactive element id that triggered this transition (empty/omitted checks all persistent controls). */
  readonly interactionTargetId?: string;
  readonly nodes: readonly BrowserNodeFact[];
  readonly openDialogIds: readonly string[];
  /** Optional preceding snapshot id for cross-render DOM stability and focus-continuity verification. */
  readonly previousSnapshotId?: string;
  readonly viewport: {
    readonly height: number;
    readonly width: number;
  };
}

export interface BrowserViolation {
  readonly message: string;
  readonly nodeId: string;
  readonly rule: string;
  readonly snapshotId: string;
  readonly why: unknown;
}

export interface BrowserSnapshotVerification {
  readonly passed: boolean;
  readonly snapshotCount: number;
  readonly violations: readonly BrowserViolation[];
}

export interface TraceEvent {
  readonly action?: string;
  readonly state: Readonly<Record<string, unknown>>;
}

export interface BrowserTraceVerification {
  readonly certificate: unknown;
  readonly failedAt?: number;
  readonly kernelValid: boolean;
  readonly matchedActions?: readonly string[];
  readonly proved: boolean;
  readonly reason?: string;
  readonly stutteringSteps?: number;
}

// ---------------------------------------------------------------------------
// Lion-Driven Boundary & Fuzz Case Generation
// ---------------------------------------------------------------------------

export interface GeneratedOracleCase {
  readonly actions: readonly string[];
  readonly id: string;
  readonly kind:
    | "adversarial-action"
    | "content-stress"
    | "flow-trace"
    | "viewport-boundary";
  readonly sampleText: string;
  readonly viewport: {
    readonly height: number;
    readonly width: number;
  };
}

export const DEFAULT_STRESS_STRINGS: readonly string[] = [
  "",
  "OK",
  "Donaudampfschifffahrtsgesellschaftskapitän",
  "إعدادات الحساب والأمان والخصوصية",
  "非常に長い日本語のボタンラベルでレイアウト折り返しを検証します",
  "Save changes & confirm permanent archive (irreversible action #999999999)",
];

const applyTransitionLocally = (
  state: Readonly<Record<string, number | boolean | string>>,
  t: TransitionDescriptor
): Record<string, number | boolean | string> | null => {
  for (const [k, expected] of Object.entries(t.guard)) {
    if (state[k] !== expected) {
      return null;
    }
  }
  const next: Record<string, number | boolean | string> = { ...state };
  for (const [k, upd] of Object.entries(t.update)) {
    if (typeof upd === "object" && upd !== null && "op" in upd) {
      next[k] =
        upd.op === "add"
          ? Number(state[k] ?? 0) + upd.value
          : Number(state[k] ?? 0) - upd.value;
    } else {
      next[k] = upd;
    }
  }
  return next;
};

const initialFlowState = (
  flow: NonNullable<UiUxSpec["flow"]>
): Record<string, number | boolean | string> => {
  const initial: Record<string, number | boolean | string> = {};
  for (const v of flow.vars) {
    initial[v] =
      flow.initialValues?.[v] ?? (flow.stateSchema?.[v] === "bool" ? false : 0);
  }
  return initial;
};

const generateFlowCases = (
  spec: UiUxSpec,
  vpMin: number,
  maxFlowDepth: number,
  maxStates: number
): readonly GeneratedOracleCase[] => {
  const descriptors = spec.flow?.transitionDescriptors ?? [];
  if (!spec.flow || descriptors.length === 0) {
    return [];
  }
  const initial = initialFlowState(spec.flow);
  const out: GeneratedOracleCase[] = [];
  const seen = new Set<string>([JSON.stringify(initial)]);
  const queue: Array<{
    readonly actions: readonly string[];
    readonly state: Readonly<Record<string, number | boolean | string>>;
  }> = [{ actions: [], state: initial }];

  while (queue.length > 0 && seen.size < maxStates) {
    const current = queue.shift();
    if (!current || current.actions.length >= maxFlowDepth) {
      continue;
    }
    for (const desc of descriptors) {
      const next = applyTransitionLocally(current.state, desc);
      const trace = [...current.actions, desc.name];
      if (next === null) {
        out.push({
          actions: trace,
          id: `adversarial-${current.actions.join("_") || "init"}-${desc.name}`,
          kind: "adversarial-action",
          sampleText: "Adversarial probe",
          viewport: { height: 800, width: Math.max(vpMin, 1024) },
        });
        continue;
      }
      const key = JSON.stringify(next);
      if (!seen.has(key)) {
        seen.add(key);
        out.push({
          actions: trace,
          id: `flow-${trace.join("_")}`,
          kind: "flow-trace",
          sampleText: "Flow probe",
          viewport: { height: 800, width: Math.max(vpMin, 1024) },
        });
        queue.push({ actions: trace, state: next });
      }
    }
  }
  return out;
};

/**
 * Synthesizes boundary viewports, i18n/RTL overflow stress strings, and
 * reachable + adversarial action sequences directly from `spec` — replacing
 * hand-written Playwright test suites.
 */
export const generateOracleCases = (
  spec: UiUxSpec,
  options: { readonly maxFlowDepth?: number; readonly maxStates?: number } = {}
): readonly GeneratedOracleCase[] => {
  const vpMin = spec.layout?.viewportMin ?? 320;
  const vpMax = spec.layout?.viewportMax ?? 1440;
  const bp = spec.layout?.breakpoint;

  const widthSet = new Set<number>([
    vpMin,
    Math.min(vpMax, Math.max(vpMin, 375)),
    ...(bp !== undefined && bp > vpMin && bp < vpMax
      ? [bp - 1, bp, bp + 1]
      : []),
    Math.round((vpMin + vpMax) / 2),
    vpMax,
  ]);

  const viewportCases: GeneratedOracleCase[] = [...widthSet]
    .sort((a, b) => a - b)
    .map((width) => ({
      actions: [],
      id: `viewport-${width}`,
      kind: "viewport-boundary",
      sampleText: "Default label",
      viewport: { height: width < 640 ? 667 : 900, width },
    }));

  const stressCases: GeneratedOracleCase[] = DEFAULT_STRESS_STRINGS.map(
    (text, idx) => ({
      actions: [],
      id: `stress-text-${idx}`,
      kind: "content-stress",
      sampleText: text,
      viewport: { height: 667, width: vpMin },
    })
  );

  const flowCases = generateFlowCases(
    spec,
    vpMin,
    options.maxFlowDepth ?? 5,
    options.maxStates ?? 64
  );

  return [...viewportCases, ...stressCases, ...flowCases];
};

// ---------------------------------------------------------------------------
// Generic in-browser DOM/layout/hit-test/a11y collector script
// ---------------------------------------------------------------------------

/**
 * Self-contained browser evaluation snippet runnable via Playwright/Puppeteer/CDP
 * `page.evaluate(BROWSER_SNAPSHOT_SCRIPT, snapshotId)` — zero custom test code.
 */
export const BROWSER_SNAPSHOT_SCRIPT = `(function (snapshotId, rootSelector) {
  var vw = window.innerWidth || document.documentElement.clientWidth || 0;
  var vh = window.innerHeight || document.documentElement.clientHeight || 0;
  var scrollW = Math.max(
    document.documentElement.scrollWidth || 0,
    document.body ? document.body.scrollWidth || 0 : 0
  );
  if (!window.__lionOracleNodeIds) {
    window.__lionOracleNodeIds = new WeakMap();
    window.__lionOracleNextId = 1;
  }
  var nodeIds = window.__lionOracleNodeIds;
  var getInstanceId = function (el) {
    var existing = nodeIds.get(el);
    if (!existing) {
      existing = window.__lionOracleNextId++;
      nodeIds.set(el, existing);
    }
    return existing;
  };
  var isScrollableX = function (el, st) {
    var cs = st || window.getComputedStyle(el);
    return (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && (el.scrollWidth || 0) > (el.clientWidth || 0) + 1;
  };
  var isClippedX = function (st) {
    return st.overflowX === 'hidden' || st.overflowX === 'clip';
  };
  var isInsideScrollableOrClipped = function (el, stopAt) {
    var cur = el.parentElement;
    while (cur && cur !== document.documentElement) {
      var cs = window.getComputedStyle(cur);
      if (isScrollableX(cur, cs) || isClippedX(cs)) return true;
      if (cur === stopAt) break;
      cur = cur.parentElement;
    }
    return false;
  };
  var describeEl = function (el, fallbackIdx) {
    if (el.id) return el.id;
    var uiKey = el.getAttribute && el.getAttribute('data-ui-key');
    if (uiKey) return uiKey;
    var cls = typeof el.className === 'string'
      ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join('.')
      : '';
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + '-' + fallbackIdx;
  };
  var interactiveSelector = 'button, a[href], input, select, textarea, [tabindex], [role="button"], [role="link"], [role="dialog"]';
  var openDialogs = Array.prototype.slice.call(
    document.querySelectorAll('[role="dialog"], dialog[open]')
  ).filter(function (el) {
    var st = window.getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && !el.hidden;
  });
  var openDialogIds = openDialogs.map(function (el, idx) {
    return el.id || ('dialog-' + idx);
  });
  var active = document.activeElement;
  var activeId = active && active !== document.body ? (active.id || active.getAttribute('data-ui-key') || active.tagName.toLowerCase()) : null;

  var containerSelector = '.lion-ui-metric, .lion-ui-metric-value, .lion-ui-card, .lion-ui-alert, .lion-ui-badge, .lion-ui-proof, .lion-ui-proof-note';
  var all = document.querySelectorAll('h1,h2,h3,h4,h5,h6,nav,form,[role="dialog"],dialog,' + containerSelector + ',' + interactiveSelector);
  var nodes = [];
  var emittedOverflowEls = new WeakSet();
  for (var i = 0; i < all.length; i++) {
    var el = all[i];
    var rect = el.getBoundingClientRect();
    var style = window.getComputedStyle(el);
    var visible = style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
    var interactive = el.matches ? el.matches(interactiveSelector) : false;
    var disabled = Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true';
    var name = (
      el.getAttribute('aria-label') ||
      (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby')) ? document.getElementById(el.getAttribute('aria-labelledby')).textContent : '') ||
      el.textContent ||
      el.getAttribute('placeholder') ||
      ''
    ).trim();
    var occluded = false;
    if (visible && interactive && !disabled && document.elementFromPoint) {
      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      if (cx >= 0 && cy >= 0 && cx <= vw && cy <= vh) {
        var top = document.elementFromPoint(cx, cy);
        if (top && top !== el && !el.contains(top)) {
          occluded = true;
        }
      }
    }
    var inOpenDialog = openDialogs.some(function (dlg) { return dlg === el || dlg.contains(el); });
    var scrollableX = style.overflowX === 'auto' || style.overflowX === 'scroll';
    var elScrollW = Math.round(el.scrollWidth || 0);
    var elClientW = Math.round(el.clientWidth || 0);
    var parentCard = el.parentElement && el.parentElement.closest ? el.parentElement.closest('.lion-ui-metric, .lion-ui-card, .lion-ui-alert, .lion-ui-proof, .lion-ui-accordion, .lion-ui-kv-item') : null;
    var parentRight = 0;
    if (parentCard && parentCard !== el) {
      var pStyle = window.getComputedStyle(parentCard);
      if (pStyle.overflowX !== 'auto' && pStyle.overflowX !== 'scroll' && pStyle.overflowX !== 'hidden' && pStyle.overflowX !== 'clip') {
        parentRight = parentCard.getBoundingClientRect().right;
      }
    }
    var overflowsContainer = visible && !scrollableX && !isClippedX(style) && !isInsideScrollableOrClipped(el, document.body) && (
      (elClientW > 0 && elScrollW > elClientW + 2) ||
      (parentRight > 0 && rect.right > parentRight + 2)
    );
    if (overflowsContainer) {
      emittedOverflowEls.add(el);
    }
    nodes.push({
      id: el.id || el.getAttribute('data-ui-key') || (el.tagName.toLowerCase() + '-' + i),
      domInstanceId: getInstanceId(el),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      name: name,
      interactive: interactive,
      visible: visible,
      disabled: disabled,
      occluded: occluded,
      inOpenDialog: inOpenDialog,
      scrollWidth: elScrollW,
      clientWidth: elClientW,
      parentRight: parentRight,
      overflowsContainer: overflowsContainer,
      fontSize: parseFloat(style.fontSize || '16') || 16,
      zIndex: parseInt(style.zIndex || '0', 10) || 0,
      box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
    });
  }

  // Universal element & painted text-glyph overflow sweep across the entire DOM tree
  var scanRoot = (rootSelector && document.querySelector(rootSelector)) ||
    document.querySelector('#pg-preview, #lion-artifact-root, main, .lion-ui-stack') ||
    document.body;
  var extraIdx = 0;
  var pushOverflowNode = function (el, elScrollW, elClientW, ancRight, label) {
    if (emittedOverflowEls.has(el)) return;
    emittedOverflowEls.add(el);
    extraIdx += 1;
    var r = el.getBoundingClientRect();
    var st = window.getComputedStyle(el);
    nodes.push({
      id: 'overflow:' + describeEl(el, extraIdx),
      domInstanceId: getInstanceId(el),
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      name: (label || el.textContent || '').trim().slice(0, 120),
      interactive: false,
      visible: true,
      disabled: false,
      occluded: false,
      inOpenDialog: openDialogs.some(function (dlg) { return dlg === el || dlg.contains(el); }),
      scrollWidth: Math.round(elScrollW),
      clientWidth: Math.round(elClientW),
      parentRight: Math.round(ancRight),
      overflowsContainer: true,
      fontSize: parseFloat(st.fontSize || '16') || 16,
      zIndex: parseInt(st.zIndex || '0', 10) || 0,
      box: { x: r.left, y: r.top, width: r.width, height: r.height }
    });
  };
  if (scanRoot && scanRoot.querySelectorAll) {
    var everyEl = scanRoot.querySelectorAll('*');
    for (var j = 0; j < everyEl.length; j++) {
      var uEl = everyEl[j];
      if (typeof SVGElement !== 'undefined' && uEl instanceof SVGElement) continue;
      var uCs = window.getComputedStyle(uEl);
      if (uCs.display === 'none' || uCs.visibility === 'hidden' || uCs.opacity === '0') continue;
      var uRect = uEl.getBoundingClientRect();
      if (uRect.width === 0 || uRect.height === 0) continue;
      if (isInsideScrollableOrClipped(uEl, scanRoot)) continue;
      if (!isScrollableX(uEl, uCs) && !isClippedX(uCs) && uEl.clientWidth > 0 && uEl.scrollWidth > uEl.clientWidth + 2) {
        pushOverflowNode(uEl, uEl.scrollWidth, uEl.clientWidth, 0, uEl.textContent);
        continue;
      }
      var anc = uEl.parentElement;
      while (anc && anc !== document.documentElement) {
        var acs = window.getComputedStyle(anc);
        if (isScrollableX(anc, acs) || isClippedX(acs)) break;
        var ar = anc.getBoundingClientRect();
        if (ar.width > 0 && uRect.right > ar.right + 2) {
          pushOverflowNode(uEl, uEl.scrollWidth || uRect.width, uEl.clientWidth || uRect.width, ar.right, uEl.textContent);
          break;
        }
        if (anc === scanRoot) break;
        anc = anc.parentElement;
      }
    }
    if (document.createTreeWalker && document.createRange) {
      var walker = document.createTreeWalker(scanRoot, NodeFilter.SHOW_TEXT);
      var tNode;
      while ((tNode = walker.nextNode())) {
        var txt = (tNode.nodeValue || '').trim();
        if (!txt) continue;
        var tParent = tNode.parentElement;
        if (!tParent || (typeof SVGElement !== 'undefined' && tParent instanceof SVGElement)) continue;
        var tpCs = window.getComputedStyle(tParent);
        if (tpCs.display === 'none' || tpCs.visibility === 'hidden' || tpCs.opacity === '0') continue;
        if (isScrollableX(tParent, tpCs) || isClippedX(tpCs) || isInsideScrollableOrClipped(tParent, scanRoot)) continue;
        var range = document.createRange();
        range.selectNodeContents(tNode);
        var rects = range.getClientRects();
        var maxGlyphRight = 0;
        for (var k = 0; k < rects.length; k++) {
          if (rects[k].width > 0 && rects[k].height > 0 && rects[k].right > maxGlyphRight) {
            maxGlyphRight = rects[k].right;
          }
        }
        if (maxGlyphRight === 0) continue;
        var tAnc = tParent;
        while (tAnc && tAnc !== document.documentElement) {
          var tAcs = window.getComputedStyle(tAnc);
          if (isScrollableX(tAnc, tAcs) || isClippedX(tAcs)) break;
          var tAr = tAnc.getBoundingClientRect();
          if (tAr.width > 0 && maxGlyphRight > tAr.right + 2) {
            var pr = tParent.getBoundingClientRect();
            pushOverflowNode(tParent, Math.max(tParent.scrollWidth || 0, maxGlyphRight - pr.left), tParent.clientWidth || pr.width, tAr.right, txt);
            break;
          }
          if (tAnc === scanRoot) break;
          tAnc = tAnc.parentElement;
        }
      }
    }
  }
  return {
    id: snapshotId || ('snap-' + vw + 'x' + vh),
    viewport: { width: vw, height: vh },
    horizontalOverflow: scrollW > vw + 1,
    activeElementId: activeId,
    openDialogIds: openDialogIds,
    nodes: nodes
  };
})`;

// ---------------------------------------------------------------------------
// Lion Datalog Verification of Rendered Browser Snapshots
// ---------------------------------------------------------------------------

const emitContainerOverflowFact = (
  snapId: string,
  node: BrowserNodeFact,
  facts: unknown[]
): void => {
  if (
    node.overflowsContainer === undefined &&
    node.scrollWidth === undefined &&
    node.clientWidth === undefined &&
    node.parentRight === undefined
  ) {
    return;
  }
  const overflows =
    node.overflowsContainer ??
    elementOverflowsContainerX(node.scrollWidth ?? 0, node.clientWidth ?? 0, 1);
  facts.push([
    "dom_container_overflow",
    snapId,
    node.id,
    node.scrollWidth ?? 0,
    node.clientWidth ?? 0,
    node.parentRight ?? 0,
    overflows ? 1 : 0,
  ]);
};

const lowerSnapshotNodes = (
  snapId: string,
  nodes: readonly BrowserNodeFact[],
  facts: unknown[]
): void => {
  for (const node of nodes) {
    facts.push([
      "dom_node",
      snapId,
      node.id,
      node.tag,
      node.role,
      node.name,
      node.interactive ? 1 : 0,
      node.visible ? 1 : 0,
      node.disabled ? 1 : 0,
      node.occluded ? 1 : 0,
      node.inOpenDialog ? 1 : 0,
    ]);
    facts.push([
      "dom_box",
      snapId,
      node.id,
      node.box.x,
      node.box.y,
      node.box.width,
      node.box.height,
    ]);
    if (node.domInstanceId !== undefined) {
      facts.push(["dom_instance", snapId, node.id, node.domInstanceId]);
    }
    emitContainerOverflowFact(snapId, node, facts);
  }
};

const lowerSnapshotsToFacts = (
  spec: UiUxSpec,
  snapshots: readonly BrowserSnapshot[]
): readonly unknown[] => {
  const facts: unknown[] = [
    ["oracle_budget", "minTouchTarget", spec.tokens.minTouchTarget],
    [
      "oracle_budget",
      "maxSimultaneousDialogs",
      spec.budgets?.maxSimultaneousDialogs ?? 1,
    ],
    [
      "oracle_budget",
      "minInteractiveGap",
      spec.budgets?.minInteractiveGap ?? 0,
    ],
  ];

  for (const snap of snapshots) {
    facts.push([
      "snap_meta",
      snap.id,
      snap.viewport.width,
      snap.viewport.height,
      snap.horizontalOverflow ? 1 : 0,
      snap.openDialogIds.length,
      snap.activeElementId ?? "",
    ]);
    if (snap.previousSnapshotId !== undefined) {
      facts.push([
        "snap_transition",
        snap.previousSnapshotId,
        snap.id,
        snap.interactionTargetId ?? "",
      ]);
    }
    lowerSnapshotNodes(snap.id, snap.nodes, facts);
  }
  return facts;
};

/**
 * Verifies real browser physics (overflow, interactive bounding-box overlaps,
 * touch-target floor, click occlusion, accessible names, dialog focus trap,
 * and simultaneous dialog cap) inside Lion's Datalog engine with `why` traces.
 */
export const verifyBrowserSnapshots = (
  spec: UiUxSpec,
  snapshots: readonly BrowserSnapshot[]
): Effect.Effect<BrowserSnapshotVerification, unknown> =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    const env = { ...stdlib };
    const facts = lowerSnapshotsToFacts(spec, snapshots);

    yield* run(
      [
        "begin",
        ["relation", "oracle_budget", ["key", "value"], { key: ["key"] }],
        [
          "relation",
          "snap_meta",
          ["snap", "vw", "vh", "h_overflow", "open_dialogs", "active_id"],
          { key: ["snap"] },
        ],
        [
          "relation",
          "dom_node",
          [
            "snap",
            "id",
            "tag",
            "role",
            "name",
            "interactive",
            "visible",
            "disabled",
            "occluded",
            "in_dialog",
          ],
        ],
        ["relation", "dom_box", ["snap", "id", "x", "y", "w", "h"]],
        ["relation", "dom_instance", ["snap", "id", "instance"]],
        [
          "relation",
          "dom_container_overflow",
          ["snap", "id", "scroll_w", "client_w", "parent_right", "overflows"],
        ],
        ["relation", "snap_transition", ["prev", "next", "target"]],
        ["relation", "browser_violation", ["rule", "snap", "node", "message"]],

        ["fact", ...facts],

        // 1. Page horizontal overflow
        [
          "rule",
          [
            "browser_violation",
            "browser/horizontal-overflow",
            "?s",
            "viewport",
            "Rendered page overflows viewport horizontally (scrollWidth > viewportWidth).",
          ],
          ["snap_meta", "?s", "?_", "?_", 1, "?_", "?_"],
        ],

        // 2. Element extends past viewport right edge
        [
          "rule",
          [
            "browser_violation",
            "browser/element-clips-viewport",
            "?s",
            "?id",
            "Visible element bounding box extends past viewport right edge.",
          ],
          ["snap_meta", "?s", "?vw", "?_", "?_", "?_", "?_"],
          [
            "dom_node",
            "?s",
            "?id",
            "?_",
            "?_",
            "?_",
            "?_",
            1,
            "?_",
            "?_",
            "?_",
          ],
          ["dom_box", "?s", "?id", "?x", "?_", "?w", "?_"],
          [
            "number/greaterThan",
            ["number/add", "?x", "?w"],
            ["number/add", "?vw", 1],
          ],
        ],

        // 2b. Element or its text overflows its own non-scrollable card/container
        [
          "rule",
          [
            "browser_violation",
            "browser/element-overflows-container",
            "?s",
            "?id",
            "Visible element content overflows its non-scrollable container border (scrollWidth > clientWidth or child extends past parent).",
          ],
          [
            "dom_node",
            "?s",
            "?id",
            "?_",
            "?_",
            "?_",
            "?_",
            1,
            "?_",
            "?_",
            "?_",
          ],
          ["dom_box", "?s", "?id", "?x", "?_", "?w", "?_"],
          [
            "dom_container_overflow",
            "?s",
            "?id",
            "?scroll_w",
            "?client_w",
            "?parent_right",
            "?overflows",
          ],
          [
            "or",
            ["=", "?overflows", 1],
            [
              "and",
              ["number/greaterThan", "?client_w", 0],
              [
                "number/greaterThan",
                "?scroll_w",
                ["number/add", "?client_w", 1],
              ],
            ],
            [
              "and",
              ["number/greaterThan", "?parent_right", 0],
              [
                "number/greaterThan",
                ["number/add", "?x", "?w"],
                ["number/add", "?parent_right", 1],
              ],
            ],
          ],
        ],

        // 3. Overlapping visible interactive elements (excluding parent/dialog container)
        [
          "rule",
          [
            "browser_violation",
            "browser/interactive-overlap",
            "?s",
            "?id1",
            "Two visible interactive elements have overlapping bounding boxes.",
          ],
          [
            "dom_node",
            "?s",
            "?id1",
            "?_",
            "?r1",
            "?_",
            1,
            1,
            "?_",
            "?_",
            "?d1",
          ],
          [
            "dom_node",
            "?s",
            "?id2",
            "?_",
            "?r2",
            "?_",
            1,
            1,
            "?_",
            "?_",
            "?d2",
          ],
          ["not", ["=", "?r1", "dialog"]],
          ["not", ["=", "?r2", "dialog"]],
          ["=", "?d1", "?d2"],
          ["string/lessThan", "?id1", "?id2"],
          ["dom_box", "?s", "?id1", "?x1", "?y1", "?w1", "?h1"],
          ["dom_box", "?s", "?id2", "?x2", "?y2", "?w2", "?h2"],
          ["number/lessThan", "?x1", ["number/add", "?x2", "?w2"]],
          ["number/lessThan", "?x2", ["number/add", "?x1", "?w1"]],
          ["number/lessThan", "?y1", ["number/add", "?y2", "?h2"]],
          ["number/lessThan", "?y2", ["number/add", "?y1", "?h1"]],
        ],

        // 4. Touch target smaller than minTouchTarget
        [
          "rule",
          [
            "browser_violation",
            "browser/touch-target-too-small",
            "?s",
            "?id",
            "Rendered interactive element is smaller than minTouchTarget.",
          ],
          ["oracle_budget", "minTouchTarget", "?min"],
          ["dom_node", "?s", "?id", "?_", "?r", "?_", 1, 1, "?_", "?_", "?_"],
          ["not", ["=", "?r", "dialog"]],
          ["dom_box", "?s", "?id", "?_", "?_", "?w", "?h"],
          [
            "or",
            ["number/lessThan", "?w", "?min"],
            ["number/lessThan", "?h", "?min"],
          ],
        ],

        // 5. Occluded interactive element (hit-test swallowed by overlay / wrong z-index)
        [
          "rule",
          [
            "browser_violation",
            "browser/occluded-interactive",
            "?s",
            "?id",
            "Visible enabled interactive element is occluded at its center point (hit-test failed).",
          ],
          ["dom_node", "?s", "?id", "?_", "?_", "?_", 1, 1, 0, 1, "?_"],
        ],

        // 6. Visible interactive element missing rendered accessible name
        [
          "rule",
          [
            "browser_violation",
            "browser/missing-accessible-name",
            "?s",
            "?id",
            "Rendered interactive element has no accessible name.",
          ],
          ["dom_node", "?s", "?id", "?_", "?_", "", 1, 1, "?_", "?_", "?_"],
        ],

        // 7. Simultaneous visible dialogs exceed budget
        [
          "rule",
          [
            "browser_violation",
            "browser/multiple-open-dialogs",
            "?s",
            "viewport",
            "Rendered DOM has more open modal dialogs than maxSimultaneousDialogs allows.",
          ],
          ["oracle_budget", "maxSimultaneousDialogs", "?max"],
          ["snap_meta", "?s", "?_", "?_", "?_", "?open", "?_"],
          ["number/greaterThan", "?open", "?max"],
        ],

        // 8. Focus escaped open modal dialog
        [
          "rule",
          [
            "browser_violation",
            "browser/dialog-focus-escape",
            "?s",
            "?active",
            "Active focused element lies outside the currently open modal dialog.",
          ],
          ["snap_meta", "?s", "?_", "?_", "?_", "?open", "?active"],
          ["number/greaterThan", "?open", 0],
          ["not", ["=", "?active", ""]],
          [
            "dom_node",
            "?s",
            "?active",
            "?_",
            "?_",
            "?_",
            "?_",
            "?_",
            "?_",
            "?_",
            0,
          ],
        ],

        // 9. Adjacent visible interactive targets closer than minInteractiveGap (>= 8px)
        [
          "rule",
          [
            "browser_violation",
            "browser/touch-spacing-too-tight",
            "?s",
            "?id1",
            "Adjacent interactive elements have less than minInteractiveGap spacing between them.",
          ],
          ["oracle_budget", "minInteractiveGap", "?gap"],
          ["number/greaterThan", "?gap", 0],
          [
            "dom_node",
            "?s",
            "?id1",
            "?_",
            "?r1",
            "?_",
            1,
            1,
            "?_",
            "?_",
            "?d1",
          ],
          [
            "dom_node",
            "?s",
            "?id2",
            "?_",
            "?r2",
            "?_",
            1,
            1,
            "?_",
            "?_",
            "?d2",
          ],
          ["not", ["=", "?r1", "dialog"]],
          ["not", ["=", "?r2", "dialog"]],
          ["=", "?d1", "?d2"],
          ["string/lessThan", "?id1", "?id2"],
          ["dom_box", "?s", "?id1", "?x1", "?y1", "?w1", "?h1"],
          ["dom_box", "?s", "?id2", "?x2", "?y2", "?w2", "?h2"],
          ["number/lessThan", "?y1", ["number/add", "?y2", "?h2"]],
          ["number/lessThan", "?y2", ["number/add", "?y1", "?h1"]],
          [
            "or",
            [
              "and",
              [
                "number/greaterThanOrEqualTo",
                "?x2",
                ["number/add", "?x1", "?w1"],
              ],
              [
                "number/lessThan",
                ["number/subtract", "?x2", ["number/add", "?x1", "?w1"]],
                "?gap",
              ],
            ],
            [
              "and",
              [
                "number/greaterThanOrEqualTo",
                "?x1",
                ["number/add", "?x2", "?w2"],
              ],
              [
                "number/lessThan",
                ["number/subtract", "?x1", ["number/add", "?x2", "?w2"]],
                "?gap",
              ],
            ],
          ],
        ],

        // 10. Interactive control detached/remounted across an interaction render (breaks pointer drag & focus)
        [
          "rule",
          [
            "browser_violation",
            "browser/control-remounted-on-input",
            "?next",
            "?id",
            "Interactive control was detached and remounted during interaction (breaks pointer drag and focus).",
          ],
          ["snap_transition", "?prev", "?next", "?target"],
          ["dom_node", "?prev", "?id", "?_", "?_", "?_", 1, 1, 0, "?_", "?_"],
          ["dom_node", "?next", "?id", "?_", "?_", "?_", 1, 1, 0, "?_", "?_"],
          ["dom_instance", "?prev", "?id", "?inst1"],
          ["dom_instance", "?next", "?id", "?inst2"],
          ["not", ["=", "?inst1", "?inst2"]],
          ["or", ["=", "?target", ""], ["=", "?target", "?id"]],
        ],

        // 11. Focused interactive control lost keyboard focus across an in-place update without opening a dialog
        [
          "rule",
          [
            "browser_violation",
            "browser/focus-dropped-on-input",
            "?next",
            "?active",
            "Focused interactive control lost keyboard focus across an in-place update without opening a dialog.",
          ],
          ["snap_transition", "?prev", "?next", "?_"],
          ["snap_meta", "?prev", "?_", "?_", "?_", "?open1", "?active"],
          ["snap_meta", "?next", "?_", "?_", "?_", "?open2", "?nextActive"],
          ["not", ["=", "?active", ""]],
          ["not", ["=", "?nextActive", "?active"]],
          ["number/lessThanOrEqualTo", "?open2", "?open1"],
          [
            "dom_node",
            "?prev",
            "?active",
            "?_",
            "?_",
            "?_",
            1,
            1,
            0,
            "?_",
            "?_",
          ],
          [
            "dom_node",
            "?next",
            "?active",
            "?_",
            "?_",
            "?_",
            1,
            1,
            0,
            "?_",
            "?_",
          ],
        ],
      ],
      env,
      { database: db }
    );

    const raw = (yield* run(
      [
        "find",
        {
          message: "?msg",
          nodeId: "?node",
          rule: "?rule",
          snapshotId: "?snap",
        },
        ["browser_violation", "?rule", "?snap", "?node", "?msg"],
      ],
      env,
      { database: db }
    )) as readonly {
      readonly message: string;
      readonly nodeId: string;
      readonly rule: string;
      readonly snapshotId: string;
    }[];

    const violations: BrowserViolation[] = [];
    for (const v of raw) {
      const whyTree = yield* run(
        [
          "why",
          ["browser_violation", v.rule, v.snapshotId, v.nodeId, v.message],
        ],
        env,
        { database: db }
      );
      violations.push({
        message: v.message,
        nodeId: v.nodeId,
        rule: v.rule,
        snapshotId: v.snapshotId,
        why: whyTree,
      });
    }

    return {
      passed: violations.length === 0,
      snapshotCount: snapshots.length,
      violations,
    };
  });

// ---------------------------------------------------------------------------
// Lion `proof/trace` Conformance Validation for Runtime Browser Traces
// ---------------------------------------------------------------------------

const combineInvariants = (
  invariants: Readonly<Record<string, unknown>>
): unknown | undefined => {
  const entries = Object.values(invariants);
  if (entries.length === 0) {
    return undefined;
  }
  if (entries.length === 1) {
    return entries[0];
  }
  return ["lambda", ["s"], ["and", ...entries.map((inv) => [inv, "s"])]];
};

const formatTraceVerification = (
  res: Record<string, unknown>
): BrowserTraceVerification => {
  const valid = res.valid === true && res.proved === true;
  const cert = res.proof ?? res;
  const kernelValid = valid ? verifyProof(cert) : false;
  return {
    certificate: cert,
    ...(typeof res.failedAt === "number" ? { failedAt: res.failedAt } : {}),
    kernelValid,
    ...(Array.isArray(res.matchedActions)
      ? { matchedActions: res.matchedActions as readonly string[] }
      : {}),
    proved: valid && kernelValid,
    ...(typeof res.reason === "string" ? { reason: res.reason } : {}),
    ...(typeof res.stutteringSteps === "number"
      ? { stutteringSteps: res.stutteringSteps }
      : {}),
  };
};

/**
 * Validates a concrete execution trace captured from a live browser or compiled
 * reducer against `spec.flow` using Lion's `proof/trace`, checking the emitted
 * `TraceCertificate` under `proof/valid?`.
 */
export const verifyBrowserTrace = (
  spec: UiUxSpec,
  trace: readonly TraceEvent[]
): Effect.Effect<BrowserTraceVerification, unknown> =>
  Effect.gen(function* () {
    if (!spec.flow) {
      return {
        certificate: null,
        kernelValid: true,
        proved: true,
      };
    }

    const flow = spec.flow;
    const combinedInvariant = combineInvariants(flow.invariants);
    const traceSpec: Record<string, unknown> = {
      actions: flow.actions,
      init: flow.init,
      stuttering: true,
      trace: ["quote", trace],
      ...(combinedInvariant === undefined
        ? {}
        : { invariant: combinedInvariant }),
      ...(flow.actionProperty === undefined
        ? {}
        : { actionProperty: flow.actionProperty }),
    };

    const res = (yield* run(["proof/trace", traceSpec], {
      ...stdlib,
    })) as Record<string, unknown>;
    return formatTraceVerification(res);
  });

// ---------------------------------------------------------------------------
// Generic Browser Driver Interface & Playwright Duck-Typed Adapter
// ---------------------------------------------------------------------------

export interface BrowserOracleDriver {
  readonly capture: (oracleCase: GeneratedOracleCase) => Effect.Effect<
    {
      /** Optional pre-interaction snapshot used for cross-render DOM stability and focus-continuity proofs. */
      readonly beforeSnapshot?: BrowserSnapshot;
      readonly snapshot: BrowserSnapshot;
      readonly trace?: readonly TraceEvent[];
    },
    unknown
  >;
}

/** Duck-typed subset of Playwright's `Page` API (zero hard dependency on playwright). */
export interface PlaywrightLikePage {
  readonly evaluate: <T>(
    fn: string | ((...args: never[]) => T),
    arg?: unknown
  ) => Promise<T>;
  readonly goto: (url: string) => Promise<unknown>;
  readonly setViewportSize: (size: {
    width: number;
    height: number;
  }) => Promise<void>;
}

const capturePageSnapshot = (
  page: PlaywrightLikePage,
  snapshotId: string
): Promise<BrowserSnapshot> =>
  page.evaluate(`(${BROWSER_SNAPSHOT_SCRIPT})(${JSON.stringify(snapshotId)})`);

const dispatchPageActions = async (
  page: PlaywrightLikePage,
  actions: readonly string[]
): Promise<readonly TraceEvent[]> => {
  const trace: TraceEvent[] = [];
  const initialState = (await page.evaluate(
    `typeof window.__lionUxState === "function" ? window.__lionUxState() : null`
  )) as Readonly<Record<string, unknown>> | null;
  if (initialState) {
    trace.push({ state: initialState });
  }
  for (const action of actions) {
    const nextState = (await page.evaluate(
      `(function (act) { return typeof window.__lionUxDispatch === "function" ? window.__lionUxDispatch(act) : null; })(${JSON.stringify(action)})`
    )) as Readonly<Record<string, unknown>> | null;
    if (nextState) {
      trace.push({ action, state: nextState });
    }
  }
  return trace;
};

/**
 * Wraps any Playwright-compatible `Page` into a generic `BrowserOracleDriver`
 * so zero hand-written Playwright test scripts are ever needed.
 */
export const createPlaywrightOracleDriver = (
  page: PlaywrightLikePage,
  url: string
): BrowserOracleDriver => ({
  capture: (oracleCase) =>
    Effect.tryPromise(async () => {
      await page.setViewportSize(oracleCase.viewport);
      await page.goto(url);
      const beforeSnapshot =
        oracleCase.actions.length > 0
          ? await capturePageSnapshot(page, `${oracleCase.id}:before`)
          : undefined;
      const trace = await dispatchPageActions(page, oracleCase.actions);
      const rawSnapshot = await capturePageSnapshot(page, oracleCase.id);
      const snapshot: BrowserSnapshot = beforeSnapshot
        ? { ...rawSnapshot, previousSnapshotId: beforeSnapshot.id }
        : rawSnapshot;
      return {
        ...(beforeSnapshot ? { beforeSnapshot } : {}),
        snapshot,
        ...(trace.length > 0 ? { trace } : {}),
      };
    }),
});

export interface GenericOracleRunReport {
  readonly casesRun: number;
  readonly passed: boolean;
  readonly snapshotReport: BrowserSnapshotVerification;
  readonly traceReports: readonly {
    readonly caseId: string;
    readonly result: BrowserTraceVerification;
  }[];
}

/**
 * Runs the full generic Lion-driven oracle loop:
 * 1. Generates all boundary/stress/flow cases from `spec`.
 * 2. Executes each case through `driver`.
 * 3. Verifies all captured DOM snapshots in Lion Datalog AND validates every
 *    captured interaction trace with Lion's `proof/trace`.
 */
export const runGenericBrowserOracle = (
  spec: UiUxSpec,
  driver: BrowserOracleDriver,
  options: { readonly maxFlowDepth?: number; readonly maxStates?: number } = {}
): Effect.Effect<GenericOracleRunReport, unknown> =>
  Effect.gen(function* () {
    const cases = generateOracleCases(spec, options);
    const snapshots: BrowserSnapshot[] = [];
    const traceReports: Array<{
      readonly caseId: string;
      readonly result: BrowserTraceVerification;
    }> = [];

    for (const c of cases) {
      const captured = yield* driver.capture(c);
      if (captured.beforeSnapshot) {
        snapshots.push(captured.beforeSnapshot);
      }
      snapshots.push(captured.snapshot);
      if (captured.trace && captured.trace.length > 0) {
        const traceResult = yield* verifyBrowserTrace(spec, captured.trace);
        traceReports.push({ caseId: c.id, result: traceResult });
      }
    }

    const snapshotReport = yield* verifyBrowserSnapshots(spec, snapshots);
    const tracesOk = traceReports.every((r) => r.result.proved);

    return {
      casesRun: cases.length,
      passed: snapshotReport.passed && tracesOk,
      snapshotReport,
      traceReports,
    };
  });
