/**
 * Pure @lionlang/ui REPL views, native dialogs, command palette, toast, and opaque graph island for @lionlang/repl.
 */

import type { UiNode } from "@lionlang/ui/types";
import { whyAnswerNodes } from "@lionlang/ui/why-answers";
import type { LocalDisStateSnapshot } from "./dis-local-store";
import {
  buildDynamicDocDialogUi,
  type DynamicDocWorkbenchState,
} from "./dynamic-doc-workbench";
import {
  buildExplainPlanResultUi,
  extractExplainPlan,
} from "./explain-plan-view";
import { asJevResult, buildJevResultUi } from "./jev-result-view";
import {
  buildLiveServerDialogUi,
  type LiveServerPanelUiState,
} from "./live-server-panel";
import {
  buildMoldableResultUi,
  extractMoldableInspection,
} from "./moldable-inspector";
import { buildProofResultUi, extractProofInspection } from "./proof-inspector";
import { buildTypedHolePreviewUi } from "./typed-hole-preview";
import { ui } from "./ui-helpers";
import type { EditorStateSnapshot } from "./use-editor";
import type { LiveServerStateSnapshot } from "./use-live-server";

export interface MutationDialogState {
  readonly key: string;
  readonly mode: "insert" | "replace";
  readonly needsPropertyKey: boolean;
  readonly source: string;
}

export interface PaletteCommandItem {
  readonly disabledReason?: string;
  readonly group: "Document" | "Edit" | "Navigate" | "Run";
  readonly id: string;
  readonly label: string;
  readonly shortcut?: string;
}

export interface ReplToastState {
  readonly id: string;
  readonly message: string;
  readonly tone: "error" | "muted" | "ok" | "warn";
}

export interface ReplUiState {
  readonly conflictOpen: boolean;
  readonly deleteOpen: boolean;
  readonly dynamicDoc?: DynamicDocWorkbenchState | undefined;
  readonly dynamicDocOpen?: boolean | undefined;
  readonly editor: EditorStateSnapshot;
  readonly jevKeyError: string | null;
  readonly jevKeyInput: string;
  readonly jevKeyOpen: boolean;
  readonly liveServer: LiveServerStateSnapshot;
  readonly localDis?: LocalDisStateSnapshot;
  readonly mutation: MutationDialogState | null;
  readonly mutationError: string | null;
  readonly paletteCommands: readonly PaletteCommandItem[];
  readonly paletteOpen: boolean;
  readonly paletteQuery: string;
  readonly proofTraceStep: number;
  readonly runAfterJevKey: boolean;
  readonly serverOpen: boolean;
  readonly serverPanel: LiveServerPanelUiState;
  readonly toast: ReplToastState | null;
  readonly unsavedOpen: boolean;
}

export const EXPRESSION_TEMPLATES = [
  { description: "Literal null", label: "Value", value: "null" },
  { description: "Named fields", label: "Record", value: "{}" },
  {
    description: "Invoke a binding",
    label: "Call",
    value: '["+", 1, 2]',
  },
  { description: "Run in order", label: "Sequence", value: '["begin", null]' },
  {
    description: "Parameters and body",
    label: "Function",
    value: '["fn", ["x"], "x"]',
  },
  {
    description: "Conditional paths",
    label: "Branch",
    value: '["if", true, 1, 0]',
  },
] as const;

export const buildDiagnosticsUi = (
  editor: EditorStateSnapshot
): UiNode | null => {
  const diagnostic = editor.projection.diagnostics[0];
  if (diagnostic || editor.workerError) {
    return ui(
      "alert",
      {
        className: "repl-diagnostics-alert",
        id: "repl-diagnostics",
        title: editor.workerError
          ? "Analysis worker stopped"
          : "Document cannot be graphed",
        tone: "error",
      },
      ui(
        "text",
        { id: "repl-diag-msg" },
        editor.workerError ?? diagnostic?.message ?? ""
      ),
      editor.workerError
        ? ui("button", {
            action: { type: "restart-worker" },
            id: "repl-restart-worker",
            label: "Restart analysis",
          })
        : null
    );
  }
  const warned = editor.projection.nodes.filter(
    (node) => node.warning !== undefined
  );
  const first = warned[0];
  if (first === undefined) {
    return null;
  }
  return ui(
    "alert",
    {
      className: "repl-warnings-alert",
      id: "repl-warnings",
      title:
        warned.length === 1
          ? "One part needs a look"
          : `${warned.length} parts need a look`,
      tone: "warn",
    },
    `${first.pointer || "/"}: ${first.warning ?? ""}`
  );
};

const buildSpecializedEvalResult = (
  result: unknown,
  rendered: string,
  proofTraceStep: number,
  moldableViewId: string | undefined,
  precomputedProof?: ReturnType<typeof extractProofInspection>
): UiNode | null => {
  const jevResult = asJevResult(result);
  if (jevResult) {
    return buildJevResultUi(jevResult, rendered);
  }
  const explainPlan = extractExplainPlan(result);
  if (explainPlan) {
    return buildExplainPlanResultUi(explainPlan, rendered);
  }
  const proofInspection = precomputedProof ?? extractProofInspection(result);
  if (proofInspection) {
    return buildProofResultUi(proofInspection, rendered, proofTraceStep);
  }
  const moldableInspection = extractMoldableInspection(result);
  if (moldableInspection) {
    return buildMoldableResultUi(moldableInspection, rendered, moldableViewId);
  }
  return rendered
    ? ui("code", { className: "result-code", id: "eval-result-code" }, rendered)
    : null;
};

export const buildEvaluationBodyUi = (
  editor: EditorStateSnapshot,
  proofTraceStep = 0,
  moldableViewId: string | undefined = undefined,
  holeFillDrafts?: Readonly<Record<string, string>>
): UiNode => {
  const { evaluation } = editor;
  const targetText = evaluation.target
    ? `${evaluation.target.label} at ${evaluation.target.pointer || "root"}`
    : `revision ${evaluation.revision ?? "—"}`;
  const children: (UiNode | null)[] = [
    evaluation.transcript.length > 0
      ? ui(
          "section",
          { id: "eval-console", title: "Console" },
          ui(
            "code",
            { className: "result-code", id: "eval-console-code" },
            evaluation.transcript.join("\n")
          )
        )
      : null,
    evaluation.status === "scheduled"
      ? ui(
          "text",
          { id: "eval-scheduled", tone: "muted" },
          "Live evaluation is queued until typing settles."
        )
      : null,
    evaluation.status === "running"
      ? ui("text", { id: "eval-running" }, `Evaluating ${targetText}…`)
      : null,
    evaluation.status === "canceled"
      ? ui(
          "text",
          { id: "eval-canceled", tone: "muted" },
          "Evaluation canceled."
        )
      : null,
    evaluation.error
      ? ui(
          "alert",
          { id: "eval-error", title: "Evaluation failed", tone: "error" },
          evaluation.error
        )
      : null,
    evaluation.derivations.length > 0
      ? ui(
          "section",
          {
            className: "repl-derivations",
            id: "eval-derivations",
            title: "Explain the result",
            subtitle:
              "Open an answer to see the facts and rules that derived it.",
          },
          ui(
            "stack",
            { gap: "xs", id: "eval-derivations-list" },
            ...whyAnswerNodes(evaluation.derivations)
          )
        )
      : null,

    buildSpecializedEvalResult(
      evaluation.result,
      evaluation.rendered,
      proofTraceStep,
      moldableViewId,
      evaluation.proofInspection
    ),
    evaluation.holeReport &&
    (!evaluation.holeReport.complete || evaluation.holeReport.holes.length > 0)
      ? buildTypedHolePreviewUi(evaluation.holeReport, holeFillDrafts)
      : null,
  ];
  return ui(
    "stack",
    { className: "graph-evaluation-content", gap: "sm", id: "eval-body-root" },
    ...children
  );
};

export const buildGraphIslandUi = (stale: boolean): UiNode =>
  ui("island", {
    attrs: {
      "data-stale": stale ? "true" : "false",
      "data-testid": "semantic-graph",
    },
    className: "repl-graph-island",
    element: "lion-semantic-graph",
    id: "semantic-graph-island",
    opaque: true,
    reason: "Interactive ELK pan/zoom/drag graph canvas",
  });

export const buildReplOverlaysUi = (state: ReplUiState): UiNode => {
  const { editor, mutation } = state;
  const mutationOpen = mutation !== null;
  const isInsert = mutation?.mode === "insert";
  const overlays: (UiNode | null)[] = [
    ui("palette", {
      closeAction: { type: "palette-close" },
      emptyText: "No command found.",
      id: "repl-command-palette",
      items: state.paletteCommands.map((cmd) => ({
        group: cmd.group,
        id: cmd.id,
        keywords: cmd.disabledReason ?? "",
        label: cmd.label,
        shortcut: cmd.shortcut ?? "",
      })),
      onQuery: { type: "palette-query" },
      onSelect: { type: "palette-select" },
      open: state.paletteOpen,
      placeholder: "Type a command or action…",
      query: state.paletteQuery,
      title: "Command Palette",
    }),
    ui(
      "dialog",
      {
        className: "expression-dialog",
        closeAction: { type: "mutation-close" },
        id: "repl-mutation-dialog",
        open: mutationOpen,
        title: isInsert ? "Add a child expression" : "Replace expression",
      },
      ...(mutationOpen
        ? [
            ui(
              "text",
              { id: "mut-desc", tone: "muted" },
              "Build from a Lion pattern or enter any strict JSON value. Only the selected expression changes."
            ),
            ui(
              "row",
              {
                className: "expression-template-grid",
                gap: "sm",
                id: "mut-templates",
              },
              ...EXPRESSION_TEMPLATES.map((tpl) =>
                ui("button", {
                  action: { source: tpl.value, type: "mutation-template" },
                  ariaLabel: `Use ${tpl.label} pattern`,
                  id: `mut-tpl-${tpl.label.toLowerCase()}`,
                  label: tpl.label,
                  variant: "ghost",
                })
              )
            ),
            mutation?.needsPropertyKey
              ? ui("input", {
                  id: "expression-key",
                  label: "Property name",
                  onChange: { type: "mutation-key" },
                  placeholder: "newField",
                  value: mutation.key,
                })
              : null,
            ui("textarea", {
              id: "expression-source",
              label: "Expression JSON",
              onChange: { type: "mutation-source" },
              rows: 6,
              value: mutation?.source ?? "",
            }),
            state.mutationError
              ? ui(
                  "alert",
                  { id: "mut-err", title: "Invalid expression", tone: "error" },
                  state.mutationError
                )
              : null,
            ui(
              "row",
              { gap: "sm", id: "mut-footer" },
              ui("button", {
                action: { type: "mutation-close" },
                id: "mut-cancel",
                label: "Cancel",
                variant: "ghost",
              }),
              ui("button", {
                action: { type: "mutation-submit" },
                id: "mut-submit",
                label: isInsert ? "Add expression" : "Replace",
                variant: "primary",
              })
            ),
          ]
        : [])
    ),
    ui(
      "dialog",
      {
        closeAction: { type: "jev-key-close" },
        id: "repl-jev-dialog",
        open: state.jevKeyOpen,
        title: "TypeSafe API key",
      },
      ...(state.jevKeyOpen
        ? [
            ui(
              "text",
              { id: "jev-desc", tone: "muted" },
              "Connect this tab to Jev. The key stays in memory and is never written into the Lion document."
            ),
            ui("input", {
              id: "jev-api-key",
              label: editor.jev.configured ? "Replacement API key" : "API key",
              onChange: { type: "jev-key-input" },
              placeholder: "Paste your TypeSafe API key",
              value: state.jevKeyInput,
            }),
            state.jevKeyError
              ? ui(
                  "alert",
                  { id: "jev-err", title: "Missing key", tone: "error" },
                  state.jevKeyError
                )
              : null,
            ui(
              "alert",
              { id: "jev-note", title: "Browser credential", tone: "muted" },
              "Requests travel through this app's same-origin proxy. Closing or refreshing this tab clears the credential."
            ),
            ui(
              "row",
              { gap: "sm", id: "jev-footer" },
              editor.jev.configured
                ? ui("button", {
                    action: { type: "jev-key-forget" },
                    id: "jev-forget",
                    label: "Forget key",
                    variant: "ghost",
                  })
                : null,
              ui("button", {
                action: { type: "jev-key-close" },
                id: "jev-cancel",
                label: "Cancel",
                variant: "ghost",
              }),
              ui("button", {
                action: { type: "jev-key-save" },
                id: "jev-save",
                label: state.runAfterJevKey ? "Save and run" : "Save key",
                variant: "primary",
              })
            ),
          ]
        : [])
    ),
    ui(
      "dialog",
      {
        closeAction: { type: "delete-close" },
        id: "repl-delete-dialog",
        open: state.deleteOpen,
        title: "Delete this subtree?",
      },
      ...(state.deleteOpen
        ? [
            ui(
              "text",
              { id: "del-desc", tone: "muted" },
              "The selected expression and all of its descendants will be removed in one undoable transaction."
            ),
            ui(
              "row",
              { gap: "sm", id: "del-footer" },
              ui("button", {
                action: { type: "delete-close" },
                id: "del-cancel",
                label: "Cancel",
                variant: "ghost",
              }),
              ui("button", {
                action: { type: "delete-confirm" },
                id: "del-confirm",
                label: "Delete subtree",
                tone: "error",
                variant: "primary",
              })
            ),
          ]
        : [])
    ),
    ui(
      "dialog",
      {
        closeAction: { type: "unsaved-close" },
        id: "repl-unsaved-dialog",
        open: state.unsavedOpen,
        title: "Unsaved changes",
      },
      ...(state.unsavedOpen
        ? [
            ui(
              "text",
              { id: "unsaved-desc", tone: "muted" },
              "Save the current document before replacing it, discard it, or keep editing."
            ),
            ui(
              "row",
              { gap: "sm", id: "unsaved-footer" },
              ui("button", {
                action: { type: "unsaved-close" },
                id: "unsaved-cancel",
                label: "Cancel",
                variant: "ghost",
              }),
              ui("button", {
                action: { type: "unsaved-discard" },
                id: "unsaved-discard",
                label: "Discard",
                tone: "error",
              }),
              ui("button", {
                action: { type: "unsaved-save" },
                id: "unsaved-save",
                label: "Save",
                variant: "primary",
              })
            ),
          ]
        : [])
    ),
    ui(
      "dialog",
      {
        closeAction: { type: "conflict-close" },
        id: "repl-conflict-dialog",
        open: state.conflictOpen,
        title: "File changed outside Lion",
      },
      ...(state.conflictOpen
        ? [
            ui(
              "text",
              { id: "conflict-desc", tone: "muted" },
              "The backing file is newer than the version opened here. Reload it, overwrite it, or save the editor text to another file."
            ),
            ui(
              "row",
              { gap: "sm", id: "conflict-footer" },
              ui("button", {
                action: { type: "conflict-close" },
                id: "conflict-cancel",
                label: "Cancel",
                variant: "ghost",
              }),
              ui("button", {
                action: { type: "conflict-reload" },
                id: "conflict-reload",
                label: "Reload",
              }),
              ui("button", {
                action: { type: "conflict-save-as" },
                id: "conflict-save-as",
                label: "Save as",
              }),
              ui("button", {
                action: { type: "conflict-overwrite" },
                id: "conflict-overwrite",
                label: "Overwrite",
                variant: "primary",
              })
            ),
          ]
        : [])
    ),
    buildLiveServerDialogUi(
      state.serverOpen,
      state.liveServer,
      state.serverPanel,
      state.localDis
    ),
    state.dynamicDoc
      ? buildDynamicDocDialogUi(state.dynamicDocOpen === true, state.dynamicDoc)
      : null,
    state.toast
      ? ui(
          "toast",
          {
            id: `repl-toast-${state.toast.id}`,
            onDismiss: { type: "toast-dismiss" },
            open: true,
            tone: state.toast.tone,
          },
          state.toast.message
        )
      : null,
  ];
  return ui(
    "stack",
    { className: "repl-overlays", gap: "sm", id: "repl-overlays-root" },
    ...overlays
  );
};
