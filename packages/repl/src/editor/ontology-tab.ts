/**
 * Pure @lionlang/ui Ontology tab view for @lionlang/repl backed by live server
 * relation schemas and `@lionlang/ui/search` BM25 lexical matching.
 */

import type { UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers";
import type {
  LiveServerController,
  LiveServerSnapshot,
  LiveServerStateSnapshot,
} from "./use-live-server";

export interface OntologyTabUiState {
  readonly answerQuestion: string;
  readonly joinFrom: string;
  readonly joinTo: string;
  readonly searchQuery: string;
}

const formatSchemaBadge = (schema: unknown): string =>
  typeof schema === "string" ? schema : JSON.stringify(schema);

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
              subtitle: `arity ${rel.arity}`,
              title: rel.name,
              tone: rel.facts > 0 ? "ok" : "muted",
            },
            ui(
              "row",
              { gap: "sm", id: `ont-rel-meta-${rel.name}` },
              ui(
                "badge",
                { id: `ont-facts-${rel.name}`, tone: "muted" },
                `${rel.facts} facts`
              ),
              ...rel.schemas.map((schema, idx) =>
                ui(
                  "badge",
                  { id: `ont-col-${rel.name}-${idx}`, tone: "accent" },
                  `c${idx}: ${formatSchemaBadge(schema)}`
                )
              )
            )
          )
        );

  const joinSectionChildren: (UiNode | null)[] = [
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
                `${idx + 1}. ${hop.from}[${hop.fromCol}] ↔ ${hop.to}[${hop.toCol}] (${hop.sharedSchema})`
            )
            .join("\n")
      : `No compatible schema join path between ${res.from} and ${res.to}.`;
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
        placeholder: "e.g. supplier, shipment, int",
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
            { key: "arity", label: "Arity" },
            { key: "facts", label: "Facts" },
            { key: "score", label: "Score" },
          ],
          id: "ont-hits-table",
          rowKey: "name",
          rows: liveServer.ontologyHits.map((hit) => ({
            arity: String(hit.arity),
            facts: String(hit.facts),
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
            : "All query concepts covered by declared relations."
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
        title: "Declared Relations",
      },
      ...relationCards
    ),
    ui(
      "section",
      {
        id: "ont-fk-sec",
        title: "Schema Join Explorer",
      },
      ...joinSectionChildren
    ),
    ui(
      "section",
      { id: "ont-search-sec", title: "Semantic Search & Answerability" },
      ...searchChildren
    )
  );
};

export interface OntologyActionContext {
  readonly getState: () => OntologyTabUiState;
  readonly handleError: (error: unknown) => void;
  readonly liveServer: LiveServerController;
  readonly setState: (next: OntologyTabUiState) => void;
}

/** Handles `ontology-*` dialog actions cleanly outside `editor.ts`. */
export const handleOntologyTabAction = (
  ctx: OntologyActionContext,
  actionType: string,
  field: string | undefined,
  value: unknown
): boolean => {
  const ont = ctx.getState();
  if (actionType === "ontology-field") {
    if (field) {
      ctx.setState({ ...ont, [field]: String(value ?? "") });
    }
    return true;
  }
  if (actionType === "ontology-join-path") {
    const from =
      ont.joinFrom.trim() || ctx.liveServer.snapshot?.relations[0]?.name || "";
    const to =
      ont.joinTo.trim() || ctx.liveServer.snapshot?.relations[1]?.name || "";
    if (from && to) {
      ctx.liveServer.findJoinPathOnServer(from, to).catch(ctx.handleError);
    }
    return true;
  }
  if (actionType === "ontology-search") {
    ctx.liveServer
      .searchOntologyOnServer(ont.searchQuery)
      .catch(ctx.handleError);
    return true;
  }
  if (actionType === "ontology-answerable") {
    ctx.liveServer
      .checkAnswerableOnServer(ont.answerQuestion)
      .catch(ctx.handleError);
    return true;
  }
  return false;
};
