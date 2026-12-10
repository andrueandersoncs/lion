/**
 * Glamorous Toolkit inversion-of-control moldable contextual inspector views for @lionlang/repl: declarative relation/schema predicate activation over Lion evaluation results into formally verified @lionlang/ui nodes with zero @lionlang/core changes.
 */

import { isRecord, type UiNode } from "@lionlang/ui/types";
import {
  classifyVerdictTone,
  computeViewMatchScore,
  type MoldableTone,
  type MoldableViewKind,
  matchesMoldableRule,
  selectPrimaryMoldableKind,
} from "./moldable-views-kernel";
import { isTypedHoleValue } from "./typed-hole-preview";
import { ui } from "./ui-helpers";

export interface MoldableViewRule {
  readonly anyKeys: readonly string[];
  readonly description: string;
  readonly id: string;
  readonly kind: MoldableViewKind;
  readonly label: string;
  readonly minRows: number;
  readonly priority: number;
  readonly requiredKeys: readonly string[];
  readonly requireNumeric: boolean;
}

export interface MoldableMatchedView {
  readonly id: string;
  readonly kind: MoldableViewKind;
  readonly label: string;
  readonly score: number;
}

export interface MoldableGraphNode {
  readonly id: string;
  readonly label: string;
}

export interface MoldableGraphEdge {
  readonly from: string;
  readonly label: string;
  readonly to: string;
}

export interface MoldableChartPoint {
  readonly display: string;
  readonly label: string;
  readonly tone: MoldableTone;
  readonly value: number;
}

export interface MoldableTimelineEntry {
  readonly detail: string;
  readonly time: string;
  readonly title: string;
  readonly tone: MoldableTone;
}

export interface MoldableKvEntry {
  readonly label: string;
  readonly mono: boolean;
  readonly value: string;
}

export interface MoldableInspection {
  readonly chartData: readonly MoldableChartPoint[];
  readonly columns: readonly string[];
  readonly customKind: string | undefined;
  readonly diffAdded: readonly string[];
  readonly diffRemoved: readonly string[];
  readonly edges: readonly MoldableGraphEdge[];
  readonly kvItems: readonly MoldableKvEntry[];
  readonly matchedViews: readonly MoldableMatchedView[];
  readonly metricColumn: string | undefined;
  readonly nodes: readonly MoldableGraphNode[];
  readonly primaryKind: MoldableViewKind;
  readonly rowCount: number;
  readonly rows: readonly Readonly<Record<string, unknown>>[];
  readonly subtitle: string;
  readonly timelineItems: readonly MoldableTimelineEntry[];
  readonly title: string;
}

export interface MoldableDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

export const MOLDABLE_VIEW_REGISTRY: readonly MoldableViewRule[] = [
  {
    anyKeys: ["verdict", "status", "caveat", "caveats"],
    description:
      "Highlights adoption verdicts, caveats, and mitigation status across structured audit rows.",
    id: "caveat-audit",
    kind: "caveat_audit",
    label: "Caveat Audit",
    minRows: 1,
    priority: 90,
    requireNumeric: false,
    requiredKeys: ["candidate"],
  },
  {
    anyKeys: [],
    description:
      "Projects binary relation rows (from/to) into an interactive layered SVG dependency graph.",
    id: "graph-edges",
    kind: "graph_edges",
    label: "Dependency Graph",
    minRows: 1,
    priority: 80,
    requireNumeric: false,
    requiredKeys: ["from", "to"],
  },
  {
    anyKeys: ["time", "date", "timestamp", "published", "year"],
    description:
      "Renders dated events or research milestones along a chronological timeline.",
    id: "timeline",
    kind: "timeline",
    label: "Timeline",
    minRows: 1,
    priority: 75,
    requireNumeric: false,
    requiredKeys: [],
  },
  {
    anyKeys: ["label", "name", "id", "workload", "candidate", "item", "stage"],
    description:
      "Visualizes finite numeric measurements across labeled rows as proportional bars and summary metrics.",
    id: "metric-bars",
    kind: "metric_bars",
    label: "Metric Bars",
    minRows: 1,
    priority: 70,
    requireNumeric: true,
    requiredKeys: [],
  },
  {
    anyKeys: [],
    description:
      "Displays structured Datalog or collection records as a sortable-column relational table.",
    id: "relational-table",
    kind: "relational_table",
    label: "Table",
    minRows: 1,
    priority: 50,
    requireNumeric: false,
    requiredKeys: [],
  },
];

const TIME_KEYS: readonly string[] = [
  "time",
  "date",
  "timestamp",
  "published",
  "year",
];

const LABEL_KEYS: readonly string[] = [
  "label",
  "title",
  "name",
  "candidate",
  "workload",
  "item",
  "id",
  "stage",
];

const METRIC_KEYS: readonly string[] = [
  "ms",
  "score",
  "value",
  "count",
  "cost",
  "weight",
  "percent",
  "total",
  "amount",
  "stage",
];

export const MOLDABLE_DEMO_PRESETS: readonly MoldableDemoPreset[] = [
  {
    description:
      "Datalog query returning research candidates, verdicts, and caveats — activates Caveat Audit + Table views",
    id: "moldable-caveat-audit",
    label: "Moldable: Caveat Audit",
    source: `${JSON.stringify(["begin", ["relation", "adoption", ["candidate", "verdict", "caveat", "core_loc"]], ["fact", ["adoption", "moldable-contextual-inspector-views", "Lion does this already", "declarative schema-predicate gate", 0]], ["fact", ["adoption", "gradual-enrichment-dynamic-documents", "worth adopting", "editable structured suggestions", 0]], ["fact", ["adoption", "typed-hole-live-incomplete-eval", "worth adopting in part", "opt-in REPL preview only", 0]], ["find", { candidate: "?c", caveat: "?k", core_loc: "?n", verdict: "?v" }, ["adoption", "?c", "?v", "?k", "?n"]]], null, 2)}\n`,
  },
  {
    description:
      "Transitive Datalog dependency query returning from/to edges — activates layered SVG Dependency Graph + Table",
    id: "moldable-dependency-graph",
    label: "Moldable: Dependency Graph",
    source: `${JSON.stringify(["begin", ["relation", "edge", ["from", "to", "label"]], ["fact", ["edge", "research-model", "roadmap-cli", "queries"]], ["fact", ["edge", "roadmap-cli", "calm-queue", "promotes"]], ["fact", ["edge", "calm-queue", "repl-inspector", "claims"]], ["fact", ["edge", "repl-inspector", "live-probe", "flips"]], ["find", { from: "?a", label: "?l", to: "?b" }, ["edge", "?a", "?b", "?l"]]], null, 2)}\n`,
  },
  {
    description:
      "Numeric measurement query — activates Metric Bars chart + summary metrics + Table",
    id: "moldable-metric-bars",
    label: "Moldable: Metric Bars",
    source: `${JSON.stringify(["begin", ["relation", "latency", ["workload", "ms", "status"]], ["fact", ["latency", "parse-ast", 2, "ok"]], ["fact", ["latency", "datalog-join", 14, "ok"]], ["fact", ["latency", "ui-verify", 9, "ok"]], ["fact", ["latency", "smt-proof", 38, "warn"]], ["find", { ms: "?m", status: "?s", workload: "?w" }, ["latency", "?w", "?m", "?s"]]], null, 2)}\n`,
  },
  {
    description:
      "Chronological milestone query — activates Timeline + Table contextual views",
    id: "moldable-timeline",
    label: "Moldable: Timeline",
    source: `${JSON.stringify(["begin", ["relation", "milestone", ["date", "title", "detail", "status"]], ["fact", ["milestone", "2026-12-01", "Stage-1 Research Foundations", "Charter, MAP-Elites frontier, and hardened reader", "done"]], ["fact", ["milestone", "2026-12-03", "Stage-3 Ledger & Shards", "Atomic spend ledger, S2/OpenAlex snowball, viewer shards", "done"]], ["fact", ["milestone", "2026-12-04", "Moldable Inspector Views", "Declarative contextual views in @lionlang/repl (0 core LOC)", "done"]], ["find", { date: "?d", detail: "?x", status: "?s", title: "?t" }, ["milestone", "?d", "?t", "?x", "?s"]]], null, 2)}\n`,
  },
];

const formatCell = (value: unknown): string => {
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (value === null || value === undefined) {
    return "—";
  }
  if (isTypedHoleValue(value)) {
    return `?${value.label} : ${value.expectedType}`;
  }
  return JSON.stringify(value);
};

const pickFirstKey = (
  presentKeys: readonly string[],
  preferred: readonly string[]
): string | undefined => {
  for (const k of preferred) {
    if (presentKeys.includes(k)) {
      return k;
    }
  }
  return undefined;
};

const collectKeysAndNumerics = (
  rows: readonly Readonly<Record<string, unknown>>[]
): {
  readonly numericKeys: readonly string[];
  readonly presentKeys: readonly string[];
} => {
  const keySet = new Set<string>();
  const numSet = new Set<string>();
  for (const row of rows) {
    for (const k of Object.keys(row)) {
      keySet.add(k);
      const v = row[k];
      if (typeof v === "number" && Number.isFinite(v)) {
        numSet.add(k);
      }
    }
  }
  return { numericKeys: Array.from(numSet), presentKeys: Array.from(keySet) };
};

const buildGraphPayload = (
  rows: readonly Readonly<Record<string, unknown>>[]
): {
  readonly edges: readonly MoldableGraphEdge[];
  readonly nodes: readonly MoldableGraphNode[];
} => {
  const nodeSet = new Set<string>();
  const edges = [] as MoldableGraphEdge[];
  for (const row of rows) {
    const fromVal = formatCell(row["from"] || row["source"]);
    const toVal = formatCell(row["to"] || row["target"]);
    if (fromVal === "—" || toVal === "—") {
      continue;
    }
    nodeSet.add(fromVal);
    nodeSet.add(toVal);
    const rawLbl = row["label"] || row["relation"] || row["kind"];
    edges.push({
      from: fromVal,
      label: rawLbl === undefined ? "" : formatCell(rawLbl),
      to: toVal,
    });
  }
  const nodes = Array.from(nodeSet).map((nid: string) => ({
    id: nid,
    label: nid,
  }));
  return { edges, nodes };
};

const buildChartPayload = (
  rows: readonly Readonly<Record<string, unknown>>[],
  presentKeys: readonly string[],
  numericKeys: readonly string[]
): {
  readonly chartData: readonly MoldableChartPoint[];
  readonly metricColumn: string | undefined;
} => {
  const metricCol = pickFirstKey(numericKeys, METRIC_KEYS) || numericKeys[0];
  if (metricCol === undefined) {
    return { chartData: [], metricColumn: undefined };
  }
  const labelCol = pickFirstKey(presentKeys, LABEL_KEYS) || presentKeys[0];
  const points = [] as MoldableChartPoint[];
  let idx = 0;
  for (const row of rows) {
    idx += 1;
    const rawNum = row[metricCol];
    if (typeof rawNum !== "number" || !Number.isFinite(rawNum)) {
      continue;
    }
    const lbl =
      labelCol !== undefined && row[labelCol] !== undefined
        ? formatCell(row[labelCol])
        : `Row ${idx}`;
    const statusVal = row["status"] || row["verdict"];
    const tone =
      typeof statusVal === "string" ? classifyVerdictTone(statusVal) : "accent";
    points.push({ display: String(rawNum), label: lbl, tone, value: rawNum });
  }
  return { chartData: points, metricColumn: metricCol };
};

const buildTimelinePayload = (
  rows: readonly Readonly<Record<string, unknown>>[],
  presentKeys: readonly string[]
): readonly MoldableTimelineEntry[] => {
  const timeCol = pickFirstKey(presentKeys, TIME_KEYS);
  if (timeCol === undefined) {
    return [];
  }
  const titleCol = pickFirstKey(presentKeys, LABEL_KEYS) || presentKeys[0];
  const items = [] as MoldableTimelineEntry[];
  for (const row of rows) {
    const tVal = formatCell(row[timeCol]);
    const heading =
      titleCol !== undefined && titleCol !== timeCol
        ? formatCell(row[titleCol])
        : tVal;
    const detailVal =
      row["detail"] || row["summary"] || row["description"] || row["caveat"];
    const statusVal = row["status"] || row["verdict"];
    const tone =
      typeof statusVal === "string" ? classifyVerdictTone(statusVal) : "accent";
    items.push({
      detail: detailVal === undefined ? "" : formatCell(detailVal),
      time: tVal,
      title: heading,
      tone,
    });
  }
  items.sort((a: MoldableTimelineEntry, b: MoldableTimelineEntry) => {
    if (a.time < b.time) {
      return -1;
    }
    if (a.time > b.time) {
      return 1;
    }
    return 0;
  });
  return items;
};

/** Applies Glamorous Toolkit inversion-of-control predicates over a Lion evaluation result to discover all matching contextual inspector views, returning null for plain scalars and trivial values. */
export const extractMoldableInspection = (
  value: unknown
): MoldableInspection | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (isRecord(value)) {
    const decl = value["$moldable"] || value["$view"];
    if (isRecord(decl)) {
      const customKind =
        typeof decl["kind"] === "string" ? (decl["kind"] as string) : "table";
      const title =
        typeof decl["title"] === "string"
          ? (decl["title"] as string)
          : "Custom Moldable View";
      const subtitle =
        typeof decl["subtitle"] === "string"
          ? (decl["subtitle"] as string)
          : "Declared inline via $moldable descriptor";
      const rawRows = value["rows"] || value["items"] || value["data"];
      const rows = Array.isArray(rawRows) ? rawRows.filter(isRecord) : [];
      const shape = collectKeysAndNumerics(rows);
      const graphPayload = buildGraphPayload(rows);
      const chartPayload = buildChartPayload(
        rows,
        shape.presentKeys,
        shape.numericKeys
      );
      const timelineItems = buildTimelinePayload(rows, shape.presentKeys);
      const rawAdded = value["added"];
      const rawRemoved = value["removed"];
      const diffAdded = Array.isArray(rawAdded) ? rawAdded.map(formatCell) : [];
      const diffRemoved = Array.isArray(rawRemoved)
        ? rawRemoved.map(formatCell)
        : [];
      const kvItems = [] as MoldableKvEntry[];
      for (const k of Object.keys(value)) {
        if (
          k !== "$moldable" &&
          k !== "$view" &&
          k !== "rows" &&
          k !== "items" &&
          k !== "data"
        ) {
          kvItems.push({ label: k, mono: true, value: formatCell(value[k]) });
        }
      }
      const matched = [
        {
          id: "custom-declared",
          kind: "custom_declared",
          label: title,
          score: 10_000,
        },
      ] as MoldableMatchedView[];
      if (rows.length > 0) {
        matched.push({
          id: "relational-table",
          kind: "relational_table",
          label: "Table",
          score: 5000,
        });
      }
      return {
        chartData: chartPayload.chartData,
        columns: shape.presentKeys,
        customKind,
        diffAdded,
        diffRemoved,
        edges: graphPayload.edges,
        kvItems,
        matchedViews: matched,
        metricColumn: chartPayload.metricColumn,
        nodes: graphPayload.nodes,
        primaryKind: "custom_declared",
        rowCount: rows.length,
        rows,
        subtitle,
        timelineItems,
        title,
      };
    }
    const objKeys = Object.keys(value);
    if (objKeys.length < 2) {
      return null;
    }
    const kvItems = [] as MoldableKvEntry[];
    for (const k of objKeys) {
      kvItems.push({ label: k, mono: true, value: formatCell(value[k]) });
    }
    return {
      chartData: [],
      columns: objKeys,
      customKind: undefined,
      diffAdded: [],
      diffRemoved: [],
      edges: [],
      kvItems,
      matchedViews: [
        {
          id: "key-value-card",
          kind: "key_value_card",
          label: "Record Inspector",
          score: 3000,
        },
      ],
      metricColumn: undefined,
      nodes: [],
      primaryKind: "key_value_card",
      rowCount: 1,
      rows: [value],
      subtitle: `${objKeys.length} structured fields`,
      timelineItems: [],
      title: "Record Inspector",
    };
  }
  if (!Array.isArray(value)) {
    return null;
  }
  if (value.length === 0) {
    return null;
  }
  const rows = value.filter(isRecord);
  if (rows.length !== value.length) {
    return null;
  }
  const shape = collectKeysAndNumerics(rows);
  if (shape.presentKeys.length === 0) {
    return null;
  }
  const matched = [] as MoldableMatchedView[];
  let hasCaveat = false;
  let hasGraph = false;
  let hasTimeline = false;
  let hasMetric = false;
  let hasTable = false;
  for (const rule of MOLDABLE_VIEW_REGISTRY) {
    const ok = matchesMoldableRule(
      shape.presentKeys,
      shape.numericKeys,
      rows.length,
      rule.requiredKeys,
      rule.anyKeys,
      rule.minRows,
      rule.requireNumeric
    );
    if (!ok) {
      continue;
    }
    const matchedAny = rule.anyKeys.filter((ak: string) =>
      shape.presentKeys.includes(ak)
    ).length;
    const score = computeViewMatchScore(
      rule.priority,
      rule.requiredKeys.length,
      matchedAny,
      rows.length
    );
    matched.push({ id: rule.id, kind: rule.kind, label: rule.label, score });
    if (rule.kind === "caveat_audit") {
      hasCaveat = true;
    }
    if (rule.kind === "graph_edges") {
      hasGraph = true;
    }
    if (rule.kind === "timeline") {
      hasTimeline = true;
    }
    if (rule.kind === "metric_bars") {
      hasMetric = true;
    }
    if (rule.kind === "relational_table") {
      hasTable = true;
    }
  }
  matched.sort(
    (a: MoldableMatchedView, b: MoldableMatchedView) => b.score - a.score
  );
  const primary = selectPrimaryMoldableKind(
    false,
    hasCaveat,
    hasGraph,
    hasTimeline,
    hasMetric,
    hasTable,
    false
  );
  if (primary === "raw") {
    return null;
  }
  const graphPayload = hasGraph
    ? buildGraphPayload(rows)
    : { edges: [], nodes: [] };
  const chartPayload = hasMetric
    ? buildChartPayload(rows, shape.presentKeys, shape.numericKeys)
    : { chartData: [], metricColumn: undefined };
  const timelineItems = hasTimeline
    ? buildTimelinePayload(rows, shape.presentKeys)
    : [];
  const topLabel = matched.length > 0 ? matched[0].label : "Contextual View";
  return {
    chartData: chartPayload.chartData,
    columns: shape.presentKeys,
    customKind: undefined,
    diffAdded: [],
    diffRemoved: [],
    edges: graphPayload.edges,
    kvItems: [],
    matchedViews: matched,
    metricColumn: chartPayload.metricColumn,
    nodes: graphPayload.nodes,
    primaryKind: primary,
    rowCount: rows.length,
    rows,
    subtitle: `${rows.length} rows · ${shape.presentKeys.length} fields · ${matched.length} contextual lenses`,
    timelineItems,
    title: topLabel,
  };
};

const buildTableNode = (
  id: string,
  title: string,
  columns: readonly string[],
  rows: readonly Readonly<Record<string, unknown>>[]
): UiNode => {
  const colSpecs = columns.map((col: string) => ({ key: col, label: col }));
  const formattedRows = [] as Record<string, string>[];
  let idx = 0;
  for (const row of rows) {
    idx += 1;
    const out = { _rowIdx: String(idx) } as Record<string, string>;
    for (const col of columns) {
      out[col] = formatCell(row[col]);
    }
    formattedRows.push(out);
  }
  return ui("table", {
    columns: colSpecs,
    id,
    rowKey: "_rowIdx",
    rows: formattedRows,
    title,
  });
};

const buildCaveatAuditBody = (inspection: MoldableInspection): UiNode => {
  let okCount = 0;
  let warnCount = 0;
  let errCount = 0;
  const cards = [] as UiNode[];
  let idx = 0;
  for (const row of inspection.rows) {
    idx += 1;
    const cand = formatCell(row["candidate"]);
    const verdictRaw = formatCell(row["verdict"] || row["status"]);
    const tone = classifyVerdictTone(verdictRaw);
    if (tone === "ok") {
      okCount += 1;
    }
    if (tone === "warn") {
      warnCount += 1;
    }
    if (tone === "error") {
      errCount += 1;
    }
    const caveatVal = row["caveat"] || row["caveats"];
    cards.push(
      ui(
        "card",
        { id: `moldable-audit-card-${idx}`, title: cand, tone },
        ui(
          "row",
          { gap: "sm", id: `moldable-audit-badges-${idx}` },
          ui(
            "badge",
            { id: `moldable-audit-verdict-${idx}`, tone },
            verdictRaw
          ),
          row["core_loc"] === undefined
            ? null
            : ui(
                "badge",
                { id: `moldable-audit-core-${idx}`, tone: "muted" },
                `core LOC: ${formatCell(row["core_loc"])}`
              )
        ),
        caveatVal === undefined
          ? null
          : ui(
              "text",
              { id: `moldable-audit-caveat-${idx}`, tone: "muted" },
              `Caveat / Gate: ${formatCell(caveatVal)}`
            )
      )
    );
  }
  return ui(
    "stack",
    { gap: "sm", id: "moldable-caveat-audit" },
    ui(
      "grid",
      { columns: 3, gap: "sm", id: "moldable-audit-summary" },
      ui("metric", {
        id: "moldable-audit-m-ok",
        label: "Ready / Built",
        tone: "ok",
        value: String(okCount),
      }),
      ui("metric", {
        id: "moldable-audit-m-warn",
        label: "Partial / Gated",
        tone: "warn",
        value: String(warnCount),
      }),
      ui("metric", {
        id: "moldable-audit-m-err",
        label: "Blocked / Rejected",
        tone: "error",
        value: String(errCount),
      })
    ),
    ...cards
  );
};

const buildMetricBarsBody = (inspection: MoldableInspection): UiNode => {
  let total = 0;
  let maxVal = 0;
  for (const pt of inspection.chartData) {
    total += pt.value;
    if (pt.value > maxVal) {
      maxVal = pt.value;
    }
  }
  const colName = inspection.metricColumn || "value";
  return ui(
    "stack",
    { gap: "sm", id: "moldable-metric-bars" },
    ui(
      "grid",
      { columns: 3, gap: "sm", id: "moldable-metric-kpis" },
      ui("metric", {
        id: "moldable-kpi-rows",
        label: "Rows",
        tone: "muted",
        value: String(inspection.chartData.length),
      }),
      ui("metric", {
        id: "moldable-kpi-total",
        label: `Sum (${colName})`,
        tone: "accent",
        value: String(Math.round(total * 100) / 100),
      }),
      ui("metric", {
        id: "moldable-kpi-max",
        label: `Peak (${colName})`,
        tone: "ok",
        value: String(maxVal),
      })
    ),
    ui("chart", {
      data: inspection.chartData,
      id: "moldable-metric-chart",
      title: `Distribution by ${colName}`,
    })
  );
};

const buildActiveLensBody = (
  inspection: MoldableInspection,
  selectedKind: MoldableViewKind
): UiNode => {
  if (selectedKind === "custom_declared") {
    const ck = inspection.customKind || "table";
    if (
      ck === "diff" &&
      (inspection.diffAdded.length > 0 || inspection.diffRemoved.length > 0)
    ) {
      return ui("diff", {
        added: inspection.diffAdded,
        id: "moldable-custom-diff",
        removed: inspection.diffRemoved,
        title: inspection.title,
      });
    }
    if (ck === "graph" && inspection.edges.length > 0) {
      return ui("graph", {
        edges: inspection.edges,
        id: "moldable-custom-graph",
        nodes: inspection.nodes,
        title: inspection.title,
      });
    }
    if (ck === "timeline" && inspection.timelineItems.length > 0) {
      return ui("timeline", {
        id: "moldable-custom-timeline",
        items: inspection.timelineItems,
        title: inspection.title,
      });
    }
    if (ck === "chart" && inspection.chartData.length > 0) {
      return buildMetricBarsBody(inspection);
    }
    if (ck === "kv" && inspection.kvItems.length > 0) {
      return ui("kv", {
        columns: 2,
        id: "moldable-custom-kv",
        items: inspection.kvItems,
        title: inspection.title,
      });
    }
    if (inspection.rows.length > 0) {
      return buildTableNode(
        "moldable-custom-table",
        inspection.title,
        inspection.columns,
        inspection.rows
      );
    }
    return ui("kv", {
      columns: 2,
      id: "moldable-custom-kv-fallback",
      items: inspection.kvItems,
      title: inspection.title,
    });
  }
  if (selectedKind === "caveat_audit") {
    return buildCaveatAuditBody(inspection);
  }
  if (selectedKind === "graph_edges") {
    return ui("graph", {
      edges: inspection.edges,
      id: "moldable-graph-view",
      nodes: inspection.nodes,
      title: `Dependency Graph (${inspection.nodes.length} nodes, ${inspection.edges.length} edges)`,
    });
  }
  if (selectedKind === "timeline") {
    return ui("timeline", {
      id: "moldable-timeline-view",
      items: inspection.timelineItems,
      title: `Timeline (${inspection.timelineItems.length} events)`,
    });
  }
  if (selectedKind === "metric_bars") {
    return buildMetricBarsBody(inspection);
  }
  if (selectedKind === "key_value_card") {
    return ui("kv", {
      columns: 2,
      id: "moldable-kv-view",
      items: inspection.kvItems,
      title: inspection.title,
    });
  }
  return buildTableNode(
    "moldable-table-view",
    `Relational Table (${inspection.rowCount} rows)`,
    inspection.columns,
    inspection.rows
  );
};

/** Renders the active moldable contextual inspector view with interactive multi-lens switcher buttons and a collapsible Raw JSON accordion. */
export const buildMoldableResultUi = (
  inspection: MoldableInspection,
  raw: string,
  activeViewId: string | undefined = undefined
): UiNode => {
  const chosenView =
    inspection.matchedViews.find(
      (mv: MoldableMatchedView) => mv.id === activeViewId
    ) || inspection.matchedViews[0];
  const activeKind =
    chosenView === undefined ? inspection.primaryKind : chosenView.kind;
  const activeId = chosenView === undefined ? "primary" : chosenView.id;
  const lensControls = inspection.matchedViews.map((mv: MoldableMatchedView) =>
    ui("button", {
      action: { type: "moldable-view-select", viewId: mv.id },
      id: `moldable-lens-${mv.id}`,
      label: mv.label,
      variant: mv.id === activeId ? "primary" : "ghost",
    })
  );
  return ui(
    "stack",
    { gap: "sm", id: "moldable-inspector-root" },
    ui(
      "row",
      { gap: "sm", id: "moldable-header" },
      ui(
        "badge",
        { id: "moldable-context-badge", tone: "accent" },
        "Moldable View"
      ),
      ui(
        "badge",
        { id: "moldable-meta-badge", tone: "muted" },
        inspection.subtitle
      )
    ),
    lensControls.length > 1
      ? ui("row", { gap: "sm", id: "moldable-lens-switcher" }, ...lensControls)
      : null,
    buildActiveLensBody(inspection, activeKind),
    ui(
      "accordion",
      { id: "moldable-raw-json", open: false, title: "Raw JSON" },
      ui("code", { className: "result-code", id: "moldable-raw-code" }, raw)
    )
  );
};
