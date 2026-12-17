/**
 * Declarative Moldable Inspector view rules and canonical 5-in-1 demo presets.
 */

import type {
  MoldableDemoPreset,
  MoldableViewRule,
} from "./moldable-inspector";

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

export const MOLDABLE_DEMO_PRESETS: readonly MoldableDemoPreset[] = [
  {
    description:
      "Datalog query returning research candidates, verdicts, and caveats — activates Caveat Audit + Table views",
    id: "moldable-caveat-audit",
    label: "Moldable: Caveat Audit",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "adoption", ["quote", ["str", "str", "str", "int"]]],
        [
          "fact",
          "adoption",
          ["quote", "moldable-contextual-inspector-views"],
          ["quote", "Lion does this already"],
          ["quote", "declarative schema-predicate gate"],
          0,
        ],
        [
          "fact",
          "adoption",
          ["quote", "gradual-enrichment-dynamic-documents"],
          ["quote", "worth adopting"],
          ["quote", "editable structured suggestions"],
          0,
        ],
        [
          "fact",
          "adoption",
          ["quote", "typed-hole-live-incomplete-eval"],
          ["quote", "worth adopting in part"],
          ["quote", "opt-in REPL preview only"],
          0,
        ],
        [
          "query",
          ["adoption", "?candidate", "?verdict", "?caveat", "?core_loc"],
        ],
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Datalog dependency query returning from/to edges — activates layered SVG Dependency Graph + Table",
    id: "moldable-dependency-graph",
    label: "Moldable: Dependency Graph",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "edge", ["quote", ["str", "str", "str"]]],
        [
          "fact",
          "edge",
          ["quote", "research-model"],
          ["quote", "roadmap-cli"],
          ["quote", "queries"],
        ],
        [
          "fact",
          "edge",
          ["quote", "roadmap-cli"],
          ["quote", "calm-queue"],
          ["quote", "promotes"],
        ],
        [
          "fact",
          "edge",
          ["quote", "calm-queue"],
          ["quote", "repl-inspector"],
          ["quote", "claims"],
        ],
        [
          "fact",
          "edge",
          ["quote", "repl-inspector"],
          ["quote", "live-probe"],
          ["quote", "flips"],
        ],
        ["query", ["edge", "?from", "?to", "?label"]],
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Numeric measurement query — activates Metric Bars chart + summary metrics + Table",
    id: "moldable-metric-bars",
    label: "Moldable: Metric Bars",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "latency", ["quote", ["str", "int", "str"]]],
        ["fact", "latency", ["quote", "parse-ast"], 2, ["quote", "ok"]],
        ["fact", "latency", ["quote", "datalog-join"], 14, ["quote", "ok"]],
        ["fact", "latency", ["quote", "ui-verify"], 9, ["quote", "ok"]],
        ["fact", "latency", ["quote", "smt-proof"], 38, ["quote", "warn"]],
        ["query", ["latency", "?workload", "?ms", "?status"]],
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Chronological milestone query — activates Timeline + Table contextual views",
    id: "moldable-timeline",
    label: "Moldable: Timeline",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "milestone", ["quote", ["str", "str", "str", "str"]]],
        [
          "fact",
          "milestone",
          ["quote", "2026-12-01"],
          ["quote", "Stage-1 Research Foundations"],
          ["quote", "Charter, MAP-Elites frontier, and hardened reader"],
          ["quote", "done"],
        ],
        [
          "fact",
          "milestone",
          ["quote", "2026-12-03"],
          ["quote", "Stage-3 Ledger & Shards"],
          ["quote", "Atomic spend ledger, S2/OpenAlex snowball, viewer shards"],
          ["quote", "done"],
        ],
        [
          "fact",
          "milestone",
          ["quote", "2026-12-04"],
          ["quote", "Moldable Inspector Views"],
          [
            "quote",
            "Declarative contextual views in @lionlang/repl (0 core LOC)",
          ],
          ["quote", "done"],
        ],
        ["query", ["milestone", "?date", "?title", "?detail", "?status"]],
      ],
      null,
      2
    )}\n`,
  },
];
