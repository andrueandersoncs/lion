/**
 * Pure @lionlang/ui governed Ontology tab view for @lionlang/repl.
 */

import type { UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers";
import type {
  LiveServerSnapshot,
  LiveServerStateSnapshot,
} from "./use-live-server";

export interface OntologyTabUiState {
  readonly answerQuestion: string;
  readonly joinFrom: string;
  readonly joinTo: string;
  readonly ossieImportYaml: string;
  readonly searchQuery: string;
  readonly showOssieImport: boolean;
}

export const buildOntologyTabUi = (
  snapshot: LiveServerSnapshot,
  liveServer: LiveServerStateSnapshot,
  uiState: OntologyTabUiState
): UiNode => {
  const relationCards: UiNode[] =
    snapshot.relations.length === 0
      ? [
          ui(
            "text",
            { id: "ont-no-relations", tone: "muted" },
            "No relations declared yet. Load and commit the Ontology Demo to explore."
          ),
        ]
      : snapshot.relations.map((rel) =>
          ui(
            "card",
            {
              id: `ont-rel-${rel.name}`,
              subtitle: rel.description ?? "",
              title: rel.name,
              tone: rel.certified ? "ok" : "muted",
            },
            ui(
              "row",
              { gap: "sm", id: `ont-rel-meta-${rel.name}` },
              rel.certified
                ? ui(
                    "badge",
                    { id: `ont-cert-${rel.name}`, tone: "ok" },
                    "certified"
                  )
                : null,
              ui(
                "badge",
                { id: `ont-facts-${rel.name}`, tone: "muted" },
                `${rel.facts} facts`
              ),
              ...rel.columns.map((col) =>
                ui(
                  "badge",
                  { id: `ont-col-${rel.name}-${col}`, tone: "muted" },
                  col
                )
              ),
              ...(rel.synonyms ?? []).map((syn) =>
                ui(
                  "badge",
                  { id: `ont-syn-${rel.name}-${syn}`, tone: "accent" },
                  `≈ ${syn}`
                )
              )
            )
          )
        );
  const fkRows = snapshot.foreignKeys.map((fk) => ({
    edge: `${fk.from}.${fk.fromColumn} → ${fk.to}.${fk.toColumn}`,
    source: fk.source,
  }));
  const joinSectionChildren: (UiNode | null)[] = [
    fkRows.length === 0
      ? ui(
          "text",
          { id: "ont-no-fk", tone: "muted" },
          "No declared or inferred foreign keys yet."
        )
      : ui("table", {
          columns: [
            { key: "edge", label: "Foreign Key" },
            { key: "source", label: "Source" },
          ],
          id: "ont-fk-table",
          rowKey: "edge",
          rows: fkRows,
        }),
    ui(
      "row",
      { gap: "sm", id: "ont-join-form" },
      ui("input", {
        id: "ont-join-from",
        label: "From relation",
        onChange: { field: "joinFrom", type: "ontology-field" },
        placeholder: snapshot.relations[0]?.name ?? "from",
        value: uiState.joinFrom,
      }),
      ui("input", {
        id: "ont-join-to",
        label: "To relation",
        onChange: { field: "joinTo", type: "ontology-field" },
        placeholder: snapshot.relations[1]?.name ?? "to",
        value: uiState.joinTo,
      }),
      ui("button", {
        action: { type: "ontology-join-path" },
        disabled: liveServer.busy,
        id: "ont-join-btn",
        label: "Join Path",
      })
    ),
  ];
  if (liveServer.joinPathResult) {
    const res = liveServer.joinPathResult;
    const summary = res.found
      ? res.path.length === 0
        ? `Same relation (${res.from})`
        : res.path
            .map(
              (hop, idx) =>
                `${idx + 1}. ${hop.from}.${hop.fromColumn} ↔ ${hop.to}.${hop.toColumn} (${hop.source})`
            )
            .join("\n")
      : `No join path between ${res.from} and ${res.to}.`;
    joinSectionChildren.push(ui("code", { id: "ont-join-result" }, summary));
  }
  const searchChildren: (UiNode | null)[] = [
    ui(
      "row",
      { gap: "sm", id: "ont-search-row" },
      ui("input", {
        id: "ont-search-input",
        label: "Semantic Search",
        onChange: { field: "searchQuery", type: "ontology-field" },
        placeholder: "e.g. vendor, delivery, budget",
        value: uiState.searchQuery,
      }),
      ui("button", {
        action: { type: "ontology-search" },
        disabled: liveServer.busy || uiState.searchQuery.trim() === "",
        id: "ont-search-btn",
        label: "Search",
      })
    ),
    liveServer.ontologyHits.length > 0
      ? ui("table", {
          columns: [
            { key: "name", label: "Relation" },
            { key: "certified", label: "Status" },
            { key: "score", label: "Score" },
          ],
          id: "ont-hits-table",
          rowKey: "name",
          rows: liveServer.ontologyHits.map((hit) => ({
            certified: hit.certified ? "certified" : "draft",
            name: hit.name,
            score: String(hit.score),
          })),
        })
      : null,
    ui(
      "row",
      { gap: "sm", id: "ont-answer-row" },
      ui("input", {
        id: "ont-answer-input",
        label: "Pre-Flight Answerability Check",
        onChange: { field: "answerQuestion", type: "ontology-field" },
        placeholder: "Ask a domain question...",
        value: uiState.answerQuestion,
      }),
      ui("button", {
        action: { type: "ontology-answerable" },
        disabled: liveServer.busy || uiState.answerQuestion.trim() === "",
        id: "ont-answer-btn",
        label: "Grade",
      })
    ),
    liveServer.answerability
      ? ui(
          "alert",
          {
            id: "ont-answer-result",
            title: `${liveServer.answerability.answerable ? "Answerable" : "Partial"} (${Math.round(liveServer.answerability.coverage * 100)}% coverage)`,
            tone: liveServer.answerability.answerable ? "ok" : "warn",
          },
          liveServer.answerability.missing.length > 0
            ? `Missing terms: ${liveServer.answerability.missing.join(", ")}`
            : "All query concepts covered by governed relations."
        )
      : null,
  ];
  const ossieChildren: (UiNode | null)[] = [
    ui(
      "row",
      { gap: "sm", id: "ont-ossie-actions" },
      ui("button", {
        action: { type: "ontology-export-ossie" },
        disabled: liveServer.busy,
        id: "ont-export-ossie",
        label: "Export OSSIE YAML",
      }),
      ui("button", {
        action: { type: "ontology-toggle-import" },
        id: "ont-toggle-import",
        label: uiState.showOssieImport
          ? "Hide OSSIE Import"
          : "Import OSSIE YAML",
        variant: "ghost",
      })
    ),
    uiState.showOssieImport
      ? ui(
          "stack",
          { gap: "sm", id: "ont-ossie-import-box" },
          ui("textarea", {
            id: "ont-ossie-yaml",
            label: "OSSIE YAML / Bundle",
            onChange: { field: "ossieImportYaml", type: "ontology-field" },
            placeholder: "Paste OSSIE YAML...",
            rows: 5,
            value: uiState.ossieImportYaml,
          }),
          ui("button", {
            action: { type: "ontology-import-ossie" },
            disabled: liveServer.busy || uiState.ossieImportYaml.trim() === "",
            id: "ont-import-ossie-submit",
            label: "Commit OSSIE Bundle",
            variant: "primary",
          })
        )
      : null,
  ];
  return ui(
    "stack",
    { gap: "md", id: "ontology-tab-root" },
    ui(
      "section",
      {
        badge: String(snapshot.relations.length),
        id: "ont-relations-sec",
        title: "Governed Relations",
      },
      ...relationCards
    ),
    ui(
      "section",
      {
        badge: String(snapshot.foreignKeys.length),
        id: "ont-fk-sec",
        title: "Foreign Keys & Join Paths",
      },
      ...joinSectionChildren
    ),
    ui(
      "section",
      { id: "ont-search-sec", title: "Semantic Search & Answerability" },
      ...searchChildren
    ),
    ui(
      "section",
      { id: "ont-ossie-sec", title: "OSSIE Interchange" },
      ...ossieChildren
    )
  );
};
