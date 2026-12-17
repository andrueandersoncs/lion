/**
 * Lion-Driven Fuzz Generator & Generic Browser Physics Oracle (`@lionlang/ui/oracle`).
 * Built directly on `@lionlang/core`'s `DatalogEngine`, `createKernel`, `checkSafety`,
 * and De Bruijn `verifyProof`.
 */

import {
  checkSafety,
  createKernel,
  encodeWire,
  type FinSys,
  type JsonExpr,
  type ProofClaim,
  valEq,
  valFromJson,
  verifyProof,
} from "@lionlang/core";
import {
  type BrowserSnapshot,
  type BrowserSnapshotVerification,
  verifyBrowserSnapshots,
} from "./oracle-facts.ts";
import type { TransitionDescriptor, UiUxSpec } from "./verify-types.ts";

export {
  type BrowserNodeFact,
  type BrowserSnapshot,
  type BrowserSnapshotVerification,
  type BrowserViolation,
  type DomBox,
  verifyBrowserSnapshots,
} from "./oracle-facts.ts";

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

export interface BrowserOracleDriver {
  readonly capture: (oracleCase: GeneratedOracleCase) =>
    | Promise<{
        readonly beforeSnapshot?: BrowserSnapshot;
        readonly snapshot: BrowserSnapshot;
        readonly trace?: readonly TraceEvent[];
      }>
    | {
        readonly beforeSnapshot?: BrowserSnapshot;
        readonly snapshot: BrowserSnapshot;
        readonly trace?: readonly TraceEvent[];
      };
}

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

export interface GenericOracleRunReport {
  readonly casesRun: number;
  readonly passed: boolean;
  readonly snapshotReport: BrowserSnapshotVerification;
  readonly traceReports: readonly {
    readonly caseId: string;
    readonly result: BrowserTraceVerification;
  }[];
}

export const DEFAULT_STRESS_STRINGS: readonly string[] = [
  "",
  "OK",
  "Donaudampfschifffahrtsgesellschaftskapitän",
  "إعدادات الحساب والأمان والخصوصية",
  "非常に長い日本語のボタンラベルでレイアウト折り返しを検証します",
  "Save changes & confirm permanent archive (irreversible action #999999999)",
];

export const BROWSER_SNAPSHOT_SCRIPT =
  "(function (snapshotId, rootSelector) {\n  var vw = window.innerWidth || document.documentElement.clientWidth || 0;\n  var vh = window.innerHeight || document.documentElement.clientHeight || 0;\n  var scrollW = Math.max(\n    document.documentElement.scrollWidth || 0,\n    document.body ? document.body.scrollWidth || 0 : 0\n  );\n  if (!window.__lionOracleNodeIds) {\n    window.__lionOracleNodeIds = new WeakMap();\n    window.__lionOracleNextId = 1;\n  }\n  var nodeIds = window.__lionOracleNodeIds;\n  var getInstanceId = function (el) {\n    var existing = nodeIds.get(el);\n    if (!existing) {\n      existing = window.__lionOracleNextId++;\n      nodeIds.set(el, existing);\n    }\n    return existing;\n  };\n  var isScrollableX = function (el, st) {\n    var cs = st || window.getComputedStyle(el);\n    return (cs.overflowX === 'auto' || cs.overflowX === 'scroll') && (el.scrollWidth || 0) > (el.clientWidth || 0) + 1;\n  };\n  var isClippedX = function (st) {\n    return st.overflowX === 'hidden' || st.overflowX === 'clip';\n  };\n  var isInsideScrollableOrClipped = function (el, stopAt) {\n    var cur = el.parentElement;\n    while (cur && cur !== document.documentElement) {\n      var cs = window.getComputedStyle(cur);\n      if (isScrollableX(cur, cs) || isClippedX(cs)) return true;\n      if (cur === stopAt) break;\n      cur = cur.parentElement;\n    }\n    return false;\n  };\n  var describeEl = function (el, fallbackIdx) {\n    if (el.id) return el.id;\n    var uiKey = el.getAttribute && el.getAttribute('data-ui-key');\n    if (uiKey) return uiKey;\n    var cls = typeof el.className === 'string'\n      ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 2).join('.')\n      : '';\n    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + '-' + fallbackIdx;\n  };\n  var interactiveSelector = 'button, a[href], input, select, textarea, [tabindex], [role=\"button\"], [role=\"link\"], [role=\"dialog\"]';\n  var openDialogs = Array.prototype.slice.call(\n    document.querySelectorAll('[role=\"dialog\"], dialog[open]')\n  ).filter(function (el) {\n    var st = window.getComputedStyle(el);\n    return st.display !== 'none' && st.visibility !== 'hidden' && !el.hidden;\n  });\n  var openDialogIds = openDialogs.map(function (el, idx) {\n    return el.id || ('dialog-' + idx);\n  });\n  var active = document.activeElement;\n  var activeId = active && active !== document.body ? (active.id || active.getAttribute('data-ui-key') || active.tagName.toLowerCase()) : null;\n\n  var containerSelector = '.lion-ui-metric, .lion-ui-metric-value, .lion-ui-card, .lion-ui-alert, .lion-ui-badge, .lion-ui-proof, .lion-ui-proof-note';\n  var all = document.querySelectorAll('h1,h2,h3,h4,h5,h6,nav,form,[role=\"dialog\"],dialog,' + containerSelector + ',' + interactiveSelector);\n  var nodes = [];\n  var emittedOverflowEls = new WeakSet();\n  for (var i = 0; i < all.length; i++) {\n    var el = all[i];\n    var rect = el.getBoundingClientRect();\n    var style = window.getComputedStyle(el);\n    var visible = style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;\n    var interactive = el.matches ? el.matches(interactiveSelector) : false;\n    var disabled = Boolean(el.disabled) || el.getAttribute('aria-disabled') === 'true';\n    var name = (\n      el.getAttribute('aria-label') ||\n      (el.getAttribute('aria-labelledby') && document.getElementById(el.getAttribute('aria-labelledby')) ? document.getElementById(el.getAttribute('aria-labelledby')).textContent : '') ||\n      el.textContent ||\n      el.getAttribute('placeholder') ||\n      ''\n    ).trim();\n    var occluded = false;\n    if (visible && interactive && !disabled && document.elementFromPoint) {\n      var cx = rect.left + rect.width / 2;\n      var cy = rect.top + rect.height / 2;\n      if (cx >= 0 && cy >= 0 && cx <= vw && cy <= vh) {\n        var top = document.elementFromPoint(cx, cy);\n        if (top && top !== el && !el.contains(top)) {\n          occluded = true;\n        }\n      }\n    }\n    var inOpenDialog = openDialogs.some(function (dlg) { return dlg === el || dlg.contains(el); });\n    var scrollableX = style.overflowX === 'auto' || style.overflowX === 'scroll';\n    var clippedX = isClippedX(style);\n    var insideScrollOrClip = isInsideScrollableOrClipped(el, document.body);\n    var elScrollW = (scrollableX || clippedX || insideScrollOrClip) ? 0 : Math.round(el.scrollWidth || 0);\n    var elClientW = (scrollableX || clippedX || insideScrollOrClip) ? 0 : Math.round(el.clientWidth || 0);\n    var parentCard = el.parentElement && el.parentElement.closest ? el.parentElement.closest('.lion-ui-metric, .lion-ui-card, .lion-ui-alert, .lion-ui-proof, .lion-ui-accordion, .lion-ui-kv-item') : null;\n    var parentRight = 0;\n    if (parentCard && parentCard !== el && !isInsideScrollableOrClipped(el, parentCard)) {\n      var pStyle = window.getComputedStyle(parentCard);\n      if (pStyle.overflowX !== 'auto' && pStyle.overflowX !== 'scroll' && pStyle.overflowX !== 'hidden' && pStyle.overflowX !== 'clip') {\n        parentRight = parentCard.getBoundingClientRect().right;\n      }\n    }\n    var overflowsContainer = visible && !scrollableX && !clippedX && !insideScrollOrClip && (\n      (elClientW > 0 && elScrollW > elClientW + 2) ||\n      (parentRight > 0 && rect.right > parentRight + 2)\n    );\n    if (overflowsContainer) {\n      emittedOverflowEls.add(el);\n    }\n    nodes.push({\n      id: el.id || el.getAttribute('data-ui-key') || (el.tagName.toLowerCase() + '-' + i),\n      domInstanceId: getInstanceId(el),\n      tag: el.tagName.toLowerCase(),\n      role: el.getAttribute('role') || el.tagName.toLowerCase(),\n      name: name,\n      interactive: interactive,\n      visible: visible,\n      disabled: disabled,\n      occluded: occluded,\n      inOpenDialog: inOpenDialog,\n      scrollWidth: elScrollW,\n      clientWidth: elClientW,\n      parentRight: parentRight,\n      overflowsContainer: overflowsContainer,\n      fontSize: parseFloat(style.fontSize || '16') || 16,\n      zIndex: parseInt(style.zIndex || '0', 10) || 0,\n      box: { x: rect.left, y: rect.top, width: rect.width, height: rect.height }\n    });\n  }\n\n  // Universal element & painted text-glyph overflow sweep across the entire DOM tree\n  var scanRoot = (rootSelector && document.querySelector(rootSelector)) ||\n    document.querySelector('#pg-preview, #lion-artifact-root, main, .lion-ui-stack') ||\n    document.body;\n  var extraIdx = 0;\n  var pushOverflowNode = function (el, elScrollW, elClientW, ancRight, label) {\n    if (emittedOverflowEls.has(el)) return;\n    emittedOverflowEls.add(el);\n    extraIdx += 1;\n    var r = el.getBoundingClientRect();\n    var st = window.getComputedStyle(el);\n    nodes.push({\n      id: 'overflow:' + describeEl(el, extraIdx),\n      domInstanceId: getInstanceId(el),\n      tag: el.tagName.toLowerCase(),\n      role: el.getAttribute('role') || el.tagName.toLowerCase(),\n      name: (label || el.textContent || '').trim().slice(0, 120),\n      interactive: false,\n      visible: true,\n      disabled: false,\n      occluded: false,\n      inOpenDialog: openDialogs.some(function (dlg) { return dlg === el || dlg.contains(el); }),\n      scrollWidth: Math.round(elScrollW),\n      clientWidth: Math.round(elClientW),\n      parentRight: Math.round(ancRight),\n      overflowsContainer: true,\n      fontSize: parseFloat(st.fontSize || '16') || 16,\n      zIndex: parseInt(st.zIndex || '0', 10) || 0,\n      box: { x: r.left, y: r.top, width: r.width, height: r.height }\n    });\n  };\n  if (scanRoot && scanRoot.querySelectorAll) {\n    var everyEl = scanRoot.querySelectorAll('*');\n    for (var j = 0; j < everyEl.length; j++) {\n      var uEl = everyEl[j];\n      if (typeof SVGElement !== 'undefined' && uEl instanceof SVGElement) continue;\n      if (uEl.getAttribute && uEl.getAttribute('aria-hidden') === 'true' && (uEl.childElementCount === 0 || (uEl.childElementCount === undefined && (!uEl.children || uEl.children.length === 0))) && !(uEl.textContent || '').trim()) continue;\n      var uCs = window.getComputedStyle(uEl);\n      if (uCs.display === 'none' || uCs.visibility === 'hidden' || uCs.opacity === '0') continue;\n      var uRect = uEl.getBoundingClientRect();\n      if (uRect.width === 0 || uRect.height === 0) continue;\n      if (isInsideScrollableOrClipped(uEl, scanRoot)) continue;\n      if (!isScrollableX(uEl, uCs) && !isClippedX(uCs) && uEl.clientWidth > 0 && uEl.scrollWidth > uEl.clientWidth + 2) {\n        pushOverflowNode(uEl, uEl.scrollWidth, uEl.clientWidth, 0, uEl.textContent);\n        continue;\n      }\n      var anc = uEl.parentElement;\n      while (anc && anc !== document.documentElement) {\n        var acs = window.getComputedStyle(anc);\n        if (isScrollableX(anc, acs) || isClippedX(acs)) break;\n        var ar = anc.getBoundingClientRect();\n        if (ar.width > 0 && uRect.right > ar.right + 2) {\n          pushOverflowNode(uEl, uEl.scrollWidth || uRect.width, uEl.clientWidth || uRect.width, ar.right, uEl.textContent);\n          break;\n        }\n        if (anc === scanRoot) break;\n        anc = anc.parentElement;\n      }\n    }\n    if (document.createTreeWalker && document.createRange) {\n      var walker = document.createTreeWalker(scanRoot, NodeFilter.SHOW_TEXT);\n      var tNode;\n      while ((tNode = walker.nextNode())) {\n        var txt = (tNode.nodeValue || '').trim();\n        if (!txt) continue;\n        var tParent = tNode.parentElement;\n        if (!tParent || (typeof SVGElement !== 'undefined' && tParent instanceof SVGElement)) continue;\n        var tpCs = window.getComputedStyle(tParent);\n        if (tpCs.display === 'none' || tpCs.visibility === 'hidden' || tpCs.opacity === '0') continue;\n        if (isScrollableX(tParent, tpCs) || isClippedX(tpCs) || isInsideScrollableOrClipped(tParent, scanRoot)) continue;\n        var range = document.createRange();\n        range.selectNodeContents(tNode);\n        var rects = range.getClientRects();\n        var maxGlyphRight = 0;\n        for (var k = 0; k < rects.length; k++) {\n          if (rects[k].width > 0 && rects[k].height > 0 && rects[k].right > maxGlyphRight) {\n            maxGlyphRight = rects[k].right;\n          }\n        }\n        if (maxGlyphRight === 0) continue;\n        var tAnc = tParent;\n        while (tAnc && tAnc !== document.documentElement) {\n          var tAcs = window.getComputedStyle(tAnc);\n          if (isScrollableX(tAnc, tAcs) || isClippedX(tAcs)) break;\n          var tAr = tAnc.getBoundingClientRect();\n          if (tAr.width > 0 && maxGlyphRight > tAr.right + 2) {\n            var pr = tParent.getBoundingClientRect();\n            pushOverflowNode(tParent, Math.max(tParent.scrollWidth || 0, maxGlyphRight - pr.left), tParent.clientWidth || pr.width, tAr.right, txt);\n            break;\n          }\n          if (tAnc === scanRoot) break;\n          tAnc = tAnc.parentElement;\n        }\n      }\n    }\n  }\n  return {\n    id: snapshotId || ('snap-' + vw + 'x' + vh),\n    viewport: { width: vw, height: vh },\n    horizontalOverflow: scrollW > vw + 1,\n    activeElementId: activeId,\n    openDialogIds: openDialogIds,\n    nodes: nodes\n  };\n})";

const applyTransitionLocally = (
  state: Readonly<Record<string, number | boolean | string>>,
  t: TransitionDescriptor
): Record<string, number | boolean | string> | null => {
  for (const [k, expected] of Object.entries(t.guard)) {
    if (state[k] !== expected) {
      return null;
    }
  }
  const next = { ...state };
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
  for (const varName of flow.vars) {
    initial[varName] =
      flow.initialValues?.[varName] ??
      (flow.stateSchema?.[varName] === "bool" ? false : 0);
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
  const queue = [{ actions: [] as string[], state: initial }];
  while (queue.length > 0 && seen.size < maxStates) {
    const current = queue.shift();
    if (!current || current.actions.length >= maxFlowDepth) {
      continue;
    }
    for (const desc of descriptors) {
      const next = applyTransitionLocally(current.state, desc);
      const actions = [...current.actions, desc.name];
      const key = JSON.stringify(next);
      if (next && seen.has(key)) {
        continue;
      }
      out.push({
        actions,
        id: next
          ? `flow-${actions.join("_")}`
          : `adversarial-${current.actions.join("_") || "init"}-${desc.name}`,
        kind: next ? "flow-trace" : "adversarial-action",
        sampleText: next ? "Flow probe" : "Adversarial probe",
        viewport: { height: 800, width: Math.max(vpMin, 1024) },
      });
      if (next) {
        seen.add(key);
        queue.push({ actions, state: next });
      }
    }
  }
  return out;
};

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

const evalBoolFn = (
  kernel: ReturnType<typeof createKernel>,
  fnExpr: unknown,
  args: readonly unknown[]
): boolean => {
  const quotedArgs: JsonExpr[] = args.map((a) => [
    "quote",
    encodeWire(valFromJson(a ?? null)) as JsonExpr,
  ]);
  const out = kernel.eval([fnExpr as JsonExpr, ...quotedArgs]);
  return out.tag === "ok" && out.value.tag === "bool" && out.value.value;
};

const missingTrace: BrowserTraceVerification = {
  certificate: null,
  kernelValid: false,
  proved: false,
  reason: "Missing or mismatched browser flow evidence",
};

export const verifyBrowserTrace = (
  spec: UiUxSpec,
  trace: readonly TraceEvent[]
): BrowserTraceVerification => {
  if (!(spec.flow && trace.length > 0)) {
    return missingTrace;
  }
  const flow = spec.flow;
  const kernel = createKernel();
  const invFns = Object.values(flow.invariants);
  const firstState = (trace[0] as TraceEvent).state;

  if (!evalBoolFn(kernel, flow.init, [firstState])) {
    return {
      certificate: null,
      failedAt: 0,
      kernelValid: false,
      proved: false,
      reason: "Initial trace state violates flow.init",
    };
  }
  for (const invFn of invFns) {
    if (!evalBoolFn(kernel, invFn, [firstState])) {
      return {
        certificate: null,
        failedAt: 0,
        kernelValid: false,
        proved: false,
        reason: "Initial trace state violates flow invariant",
      };
    }
  }

  const matchedActions: string[] = [];
  let stutteringSteps = 0;

  for (let i = 1; i < trace.length; i += 1) {
    const prev = (trace[i - 1] as TraceEvent).state;
    const curr = (trace[i] as TraceEvent).state;
    const act = (trace[i] as TraceEvent).action;

    if (act === "stutter") {
      if (!valEq(valFromJson(prev), valFromJson(curr))) {
        return {
          certificate: null,
          failedAt: i,
          kernelValid: false,
          proved: false,
          reason: `Stutter step at index ${i} mutated state`,
        };
      }
      stutteringSteps += 1;
      matchedActions.push("stutter");
    } else if (typeof act === "string") {
      const actFn = flow.actions[act];
      if (actFn === undefined || !evalBoolFn(kernel, actFn, [prev, curr])) {
        return {
          certificate: null,
          failedAt: i,
          kernelValid: false,
          proved: false,
          reason: `Trace transition at index ${i} violates action "${act}"`,
        };
      }
      matchedActions.push(act);
    } else {
      let matchedName: string | undefined;
      for (const [name, fnExpr] of Object.entries(flow.actions)) {
        if (evalBoolFn(kernel, fnExpr, [prev, curr])) {
          matchedName = name;
          break;
        }
      }
      if (matchedName !== undefined) {
        matchedActions.push(matchedName);
      } else if (valEq(valFromJson(prev), valFromJson(curr))) {
        stutteringSteps += 1;
        matchedActions.push("stutter");
      } else {
        return {
          certificate: null,
          failedAt: i,
          kernelValid: false,
          proved: false,
          reason: `Trace transition at index ${i} matches no declared flow action`,
        };
      }
    }

    for (const invFn of invFns) {
      if (!evalBoolFn(kernel, invFn, [curr])) {
        return {
          certificate: null,
          failedAt: i,
          kernelValid: false,
          proved: false,
          reason: `Trace state at index ${i} violates flow invariant`,
        };
      }
    }
    if (
      flow.actionProperty !== undefined &&
      !evalBoolFn(kernel, flow.actionProperty, [prev, curr])
    ) {
      return {
        certificate: null,
        failedAt: i,
        kernelValid: false,
        proved: false,
        reason: `Trace step at index ${i} violates actionProperty`,
      };
    }
  }

  // Certify the finite concrete trace as an inductive safety invariant via De Bruijn kernel.
  const stateIds = trace.map((_, idx) => `t${idx}`);
  const stepMap = new Map<string, Set<string>>();
  for (let i = 0; i < stateIds.length; i += 1) {
    const cur = stateIds[i] as string;
    const next = stateIds[Math.min(i + 1, stateIds.length - 1)] as string;
    stepMap.set(cur, new Set([next]));
  }
  const traceSys: FinSys = {
    init: new Set([stateIds[0] as string]),
    states: stateIds,
    step: stepMap,
  };
  const allSafe = new Set(stateIds);
  const safeRes = checkSafety(traceSys, allSafe);
  if (safeRes.status !== "safe") {
    return {
      certificate: null,
      kernelValid: false,
      proved: false,
      reason: "Trace safety certification failed",
    };
  }
  const claim: ProofClaim = { prop: allSafe, sys: traceSys, tag: "invSafe" };
  const verdict = verifyProof(safeRes.cert, claim);
  return {
    certificate: {
      cert: safeRes.cert,
      claim,
      kind: "trace",
      steps: trace.length - 1,
    },
    kernelValid: verdict.ok,
    matchedActions,
    proved: verdict.ok,
    stutteringSteps,
  };
};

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
    'typeof window.__lionUxState === "function" ? window.__lionUxState() : null'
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

export const createPlaywrightOracleDriver = (
  page: PlaywrightLikePage,
  url: string
): BrowserOracleDriver => ({
  capture: async (oracleCase) => {
    await page.setViewportSize(oracleCase.viewport);
    await page.goto(url);
    const beforeSnapshot =
      oracleCase.actions.length > 0
        ? await capturePageSnapshot(page, `${oracleCase.id}:before`)
        : undefined;
    const trace = await dispatchPageActions(page, oracleCase.actions);
    const rawSnapshot = await capturePageSnapshot(page, oracleCase.id);
    const snapshot = beforeSnapshot
      ? { ...rawSnapshot, previousSnapshotId: beforeSnapshot.id }
      : rawSnapshot;
    return {
      ...(beforeSnapshot ? { beforeSnapshot } : {}),
      snapshot,
      ...(trace.length > 0 ? { trace } : {}),
    };
  },
});

export const runGenericBrowserOracle = async (
  spec: UiUxSpec,
  driver: BrowserOracleDriver,
  options: { readonly maxFlowDepth?: number; readonly maxStates?: number } = {}
): Promise<GenericOracleRunReport> => {
  const cases = generateOracleCases(spec, options);
  const snapshots: BrowserSnapshot[] = [];
  const traceReports: GenericOracleRunReport["traceReports"][number][] = [];
  for (const c of cases) {
    const captured = await driver.capture(c);
    if (captured.beforeSnapshot) {
      snapshots.push(captured.beforeSnapshot);
    }
    snapshots.push(captured.snapshot);
    if (!(spec.flow && (c.actions.length || captured.trace))) {
      continue;
    }
    const trace = [...(captured.trace ?? [])];
    const n = c.actions.length;
    let matches =
      trace.length === n + 1 &&
      trace[0]?.action === undefined &&
      c.actions.every((a, i) => trace[i + 1]?.action === a);
    if (matches && c.kind === "adversarial-action") {
      const last = trace.at(-1);
      const prev = trace.at(-2);
      matches =
        last !== undefined &&
        prev !== undefined &&
        valEq(valFromJson(prev.state), valFromJson(last.state));
      if (matches && last) {
        trace[n] = { action: "stutter", state: last.state };
      }
    }
    const result = matches ? verifyBrowserTrace(spec, trace) : missingTrace;
    traceReports.push({ caseId: c.id, result });
  }
  const snapshotReport = verifyBrowserSnapshots(spec, snapshots);
  const tracesOk = traceReports.every((r) => r.result.proved);
  return {
    casesRun: cases.length,
    passed: snapshotReport.passed && tracesOk,
    snapshotReport,
    traceReports,
  };
};
