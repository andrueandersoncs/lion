/**
 * Glamorous Toolkit inversion-of-control moldable contextual inspector views for @lionlang/repl:
 * declarative relation/schema predicate activation over Lion evaluation results into formally
 * verified @lionlang/ui nodes with zero @lionlang/core changes.
 */

import { isRecord } from "@lionlang/ui/types";
import { MOLDABLE_VIEW_REGISTRY } from "./moldable-inspector-presets";
import { formatMoldableCell } from "./moldable-inspector-ui";
import {
  classifyVerdictTone,
  computeViewMatchScore,
  type MoldableTone,
  type MoldableViewKind,
  matchesMoldableRule,
  selectPrimaryMoldableKind,
} from "./moldable-views-kernel";

export {
  MOLDABLE_DEMO_PRESETS,
  MOLDABLE_VIEW_REGISTRY,
} from "./moldable-inspector-presets";
export { buildMoldableResultUi } from "./moldable-inspector-ui";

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

/** Normalizes leading `?` on canonical 5-in-1 Datalog `query` row keys so contextual lenses match directly. */
const normalizeQueryRow = (
  row: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const keys = Object.keys(row);
  if (!keys.some((k) => k.startsWith("?") && k.length > 1)) {
    return row;
  }
  const out: Record<string, unknown> = {};
  for (const k of keys) {
    const clean = k.startsWith("?") && k.length > 1 ? k.slice(1) : k;
    if (!(clean in out && k.startsWith("?"))) {
      out[clean] = row[k];
    }
  }
  return out;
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
  const edges: MoldableGraphEdge[] = [];
  for (const row of rows) {
    const fromVal = formatMoldableCell(row.from || row.source);
    const toVal = formatMoldableCell(row.to || row.target);
    if (fromVal === "—" || toVal === "—") {
      continue;
    }
    nodeSet.add(fromVal);
    nodeSet.add(toVal);
    const rawLbl = row.label || row.relation || row.kind;
    edges.push({
      from: fromVal,
      label: rawLbl === undefined ? "" : formatMoldableCell(rawLbl),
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
  const points: MoldableChartPoint[] = [];
  let idx = 0;
  for (const row of rows) {
    idx += 1;
    const rawNum = row[metricCol];
    if (typeof rawNum !== "number" || !Number.isFinite(rawNum)) {
      continue;
    }
    const lbl =
      labelCol !== undefined && row[labelCol] !== undefined
        ? formatMoldableCell(row[labelCol])
        : `Row ${idx}`;
    const statusVal = row.status || row.verdict;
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
  const items: MoldableTimelineEntry[] = [];
  for (const row of rows) {
    const tVal = formatMoldableCell(row[timeCol]);
    const heading =
      titleCol !== undefined && titleCol !== timeCol
        ? formatMoldableCell(row[titleCol])
        : tVal;
    const detailVal =
      row.detail || row.summary || row.description || row.caveat;
    const statusVal = row.status || row.verdict;
    const tone =
      typeof statusVal === "string" ? classifyVerdictTone(statusVal) : "accent";
    items.push({
      detail: detailVal === undefined ? "" : formatMoldableCell(detailVal),
      time: tVal,
      title: heading,
      tone,
    });
  }
  items.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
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
    const decl = value.$moldable || value.$view;
    if (isRecord(decl)) {
      const customKind =
        typeof decl.kind === "string" ? (decl.kind as string) : "table";
      const title =
        typeof decl.title === "string"
          ? (decl.title as string)
          : "Custom Moldable View";
      const subtitle =
        typeof decl.subtitle === "string"
          ? (decl.subtitle as string)
          : "Declared inline via $moldable descriptor";
      const rawRows = value.rows || value.items || value.data;
      const rows = Array.isArray(rawRows)
        ? rawRows.filter(isRecord).map(normalizeQueryRow)
        : [];
      const shape = collectKeysAndNumerics(rows);
      const graphPayload = buildGraphPayload(rows);
      const chartPayload = buildChartPayload(
        rows,
        shape.presentKeys,
        shape.numericKeys
      );
      const timelineItems = buildTimelinePayload(rows, shape.presentKeys);
      const diffAdded = Array.isArray(value.added)
        ? value.added.map(formatMoldableCell)
        : [];
      const diffRemoved = Array.isArray(value.removed)
        ? value.removed.map(formatMoldableCell)
        : [];
      const kvItems: MoldableKvEntry[] = [];
      for (const k of Object.keys(value)) {
        if (
          k !== "$moldable" &&
          k !== "$view" &&
          k !== "rows" &&
          k !== "items" &&
          k !== "data"
        ) {
          kvItems.push({
            label: k,
            mono: true,
            value: formatMoldableCell(value[k]),
          });
        }
      }
      const matched: MoldableMatchedView[] = [
        {
          id: "custom-declared",
          kind: "custom_declared",
          label: title,
          score: 10_000,
        },
      ];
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
    const kvItems = objKeys.map((k) => ({
      label: k,
      mono: true,
      value: formatMoldableCell(value[k]),
    }));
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
  if (!Array.isArray(value) || value.length === 0) {
    return null;
  }
  const rawRecords = value.filter(isRecord);
  if (rawRecords.length !== value.length) {
    return null;
  }
  const rows = rawRecords.map(normalizeQueryRow);
  const shape = collectKeysAndNumerics(rows);
  if (shape.presentKeys.length === 0) {
    return null;
  }
  const matched: MoldableMatchedView[] = [];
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
  matched.sort((a, b) => b.score - a.score);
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
  const topLabel =
    matched.length > 0
      ? (matched[0]?.label ?? "Contextual View")
      : "Contextual View";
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
