/**
 * Verified @lionlang/ui builders for Moldable Contextual Inspector lenses.
 */

import type { UiNode } from "@lionlang/ui/types";
import type {
  MoldableInspection,
  MoldableMatchedView,
} from "./moldable-inspector";
import {
  classifyVerdictTone,
  type MoldableViewKind,
} from "./moldable-views-kernel";
import { isTypedHoleValue } from "./typed-hole-preview";
import { ui } from "./ui-helpers";

export const formatMoldableCell = (value: unknown): string => {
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
    return `?${value.$hole}`;
  }
  return JSON.stringify(value);
};

const buildTableNode = (
  id: string,
  title: string,
  columns: readonly string[],
  rows: readonly Readonly<Record<string, unknown>>[]
): UiNode => {
  const colSpecs = columns.map((col: string) => ({ key: col, label: col }));
  const formattedRows: Record<string, string>[] = [];
  let idx = 0;
  for (const row of rows) {
    idx += 1;
    const out: Record<string, string> = { _rowIdx: String(idx) };
    for (const col of columns) {
      out[col] = formatMoldableCell(row[col]);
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
  const cards: UiNode[] = [];
  let idx = 0;
  for (const row of inspection.rows) {
    idx += 1;
    const cand = formatMoldableCell(row.candidate);
    const verdictRaw = formatMoldableCell(row.verdict || row.status);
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
    const caveatVal = row.caveat || row.caveats;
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
          row.core_loc === undefined
            ? null
            : ui(
                "badge",
                { id: `moldable-audit-core-${idx}`, tone: "muted" },
                `core LOC: ${formatMoldableCell(row.core_loc)}`
              )
        ),
        caveatVal === undefined
          ? null
          : ui(
              "text",
              { id: `moldable-audit-caveat-${idx}`, tone: "muted" },
              `Caveat / Gate: ${formatMoldableCell(caveatVal)}`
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
