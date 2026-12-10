/**
 * Potluck-inspired gradual-enrichment dynamic document workbench for @lionlang/repl: demo presets, pure ambiguity-gated reducer, deterministic Lion JSON handoff into the Fold Map editor, and verified @lionlang/ui dialog renderer.
 */

import {
  BUILTIN_PATTERN_SEARCHES,
  buildDynamicDocumentUi,
  type DynamicDocumentSnapshot,
  type DynamicFactSuggestion,
  type DynamicFieldValue,
  type DynamicFormulaMode,
  type DynamicPatternSearch,
  evaluateDynamicDocument,
  parseFieldInput,
  type SuggestionOverride,
} from "@lionlang/ui/dynamic-document";
import { nextSuggestionStatus } from "@lionlang/ui/dynamic-document-kernel";
import type { UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers";

export interface DynamicDocPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly text: string;
}

export interface DynamicDocWorkbenchState {
  readonly editDraft: Readonly<Record<string, string>>;
  readonly editingId: string | undefined;
  readonly formulaMode: DynamicFormulaMode;
  readonly overrides: Readonly<Record<string, SuggestionOverride>>;
  readonly presetId: string;
  readonly searches: readonly DynamicPatternSearch[];
  readonly snapshot: DynamicDocumentSnapshot;
  readonly text: string;
  readonly title: string;
}

export interface DynamicDocAction {
  readonly field?: string | undefined;
  readonly mode?: string | undefined;
  readonly presetId?: string | undefined;
  readonly searchId?: string | undefined;
  readonly suggestionId?: string | undefined;
  readonly type: string;
  readonly value?: unknown;
}

export const DYNAMIC_DOC_DEMO_PRESETS: readonly DynamicDocPreset[] = [
  {
    description:
      "Latency budget & sprint checklist with an intentional duplicate metric demonstrating the ambiguity gate",
    id: "sprint-budget",
    label: "Sprint Budget Notes",
    text: "Q4 Latency & Release Notes\nparser_ms: 14 ms\nevaluator_ms: 28 ms\nrenderer_ms: 12 ms\nparser_ms: 19 ms\n- [x] Verify dynamic-document kernel proofs @alice\n- [ ] Review ambiguous parser_ms measurement @bob\n#caveat Keep prose parses as editable suggestions before committing Lion JSON",
  },
  {
    description:
      "Architecture field notes with arrows & dated milestones that activate Moldable Dependency Graph views when run",
    id: "architecture-notes",
    label: "Architecture Flow Notes",
    text: "Gradual Enrichment Architecture\nfreeform_notes -> pattern_search : extracts\npattern_search -> suggestion_gate : flags_ambiguity\nsuggestion_gate -> lion_program : commits_exact\nlion_program -> moldable_view : inspects\n2026-12-04: Pilot moldable-ux research run\n2026-12-06: Ship gradual enrichment dynamic documents",
  },
  {
    description:
      "Potluck-style personal software note tracking batch quantities and tasks with live share annotations",
    id: "personal-batch",
    label: "Potluck Batch Scaling",
    text: "Coffee Roast Allocation\nethiopia_g: 450 g\ncolombia_g: 300 g\nguate_g: 250 g\n- [x] Calibrate grinder @barista\n- [ ] Log extraction yield @barista\n#note Share badges update live as gram counts change",
  },
];

/** Re-evaluates the dynamic document snapshot deterministically from workbench fields. */
const recomputeState = (
  presetId: string,
  title: string,
  text: string,
  searches: readonly DynamicPatternSearch[],
  overrides: Readonly<Record<string, SuggestionOverride>>,
  formulaMode: DynamicFormulaMode,
  editingId: string | undefined,
  editDraft: Readonly<Record<string, string>>
): DynamicDocWorkbenchState => {
  const snapshot = evaluateDynamicDocument({
    formulaMode,
    overrides,
    searches,
    text,
    title,
  });
  return {
    editDraft,
    editingId,
    formulaMode,
    overrides,
    presetId,
    searches,
    snapshot,
    text,
    title,
  };
};

/** Creates an initial gradual-enrichment workbench state from a built-in Potluck preset (default: sprint-budget). */
export const createDynamicDocWorkbenchState = (
  presetId = "sprint-budget"
): DynamicDocWorkbenchState => {
  const preset =
    DYNAMIC_DOC_DEMO_PRESETS.find((p: DynamicDocPreset) => p.id === presetId) ??
    DYNAMIC_DOC_DEMO_PRESETS[0];
  const chosenId = preset === undefined ? "custom" : preset.id;
  const chosenTitle =
    preset === undefined ? "Dynamic Document Notes" : preset.label;
  const chosenText = preset === undefined ? "" : preset.text;
  return recomputeState(
    chosenId,
    chosenTitle,
    chosenText,
    BUILTIN_PATTERN_SEARCHES,
    {},
    "preview-all",
    undefined,
    {}
  );
};

/** Looks up a suggestion in the current snapshot by ID. */
const findSuggestionById = (
  state: DynamicDocWorkbenchState,
  suggestionId: string | undefined
): DynamicFactSuggestion | undefined =>
  suggestionId === undefined
    ? undefined
    : state.snapshot.suggestions.find(
        (s: DynamicFactSuggestion) => s.id === suggestionId
      );

/** Pure reducer handling live text edits, ambiguity-gated suggestion acceptance, inline field editing, rejection/reset, search toggles, and formula mode changes. */
export const reduceDynamicDocAction = (
  state: DynamicDocWorkbenchState,
  action: DynamicDocAction
): DynamicDocWorkbenchState => {
  const t = action.type;
  if (t === "dynamic-doc-preset") {
    return createDynamicDocWorkbenchState(action.presetId ?? "sprint-budget");
  }
  if (t === "dynamic-doc-text") {
    return recomputeState(
      state.presetId,
      state.title,
      String(action.value ?? ""),
      state.searches,
      state.overrides,
      state.formulaMode,
      undefined,
      {}
    );
  }
  if (t === "dynamic-doc-accept") {
    const target = findSuggestionById(state, action.suggestionId);
    if (target === undefined) {
      return state;
    }
    const nextStatus = nextSuggestionStatus(
      target.status,
      "accept",
      target.ambiguous
    );
    if (nextStatus === target.status) {
      return state;
    }
    const nextOverrides = { ...state.overrides } as Record<
      string,
      SuggestionOverride
    >;
    nextOverrides[target.id] = { fields: target.fields, status: nextStatus };
    return recomputeState(
      state.presetId,
      state.title,
      state.text,
      state.searches,
      nextOverrides,
      state.formulaMode,
      state.editingId,
      state.editDraft
    );
  }
  if (t === "dynamic-doc-accept-safe") {
    const nextOverrides = { ...state.overrides } as Record<
      string,
      SuggestionOverride
    >;
    for (const s of state.snapshot.suggestions) {
      if (s.status === "suggested" && !s.ambiguous) {
        nextOverrides[s.id] = {
          fields: s.fields,
          status: nextSuggestionStatus(s.status, "accept", s.ambiguous),
        };
      }
    }
    return recomputeState(
      state.presetId,
      state.title,
      state.text,
      state.searches,
      nextOverrides,
      state.formulaMode,
      state.editingId,
      state.editDraft
    );
  }
  if (t === "dynamic-doc-start-edit") {
    const target = findSuggestionById(state, action.suggestionId);
    if (target === undefined) {
      return state;
    }
    const draft = {} as Record<string, string>;
    for (const col of target.columns) {
      const fv = target.fields[col];
      draft[col] = fv === undefined ? "" : String(fv);
    }
    return { ...state, editDraft: draft, editingId: target.id };
  }
  if (t === "dynamic-doc-edit-field") {
    const f = action.field;
    if (f === undefined || state.editingId === undefined) {
      return state;
    }
    const nextDraft = { ...state.editDraft } as Record<string, string>;
    nextDraft[f] = String(action.value ?? "");
    return { ...state, editDraft: nextDraft };
  }
  if (t === "dynamic-doc-save-edit") {
    const target = findSuggestionById(
      state,
      action.suggestionId ?? state.editingId
    );
    if (target === undefined) {
      return state;
    }
    const merged = {} as Record<string, DynamicFieldValue>;
    for (const col of target.columns) {
      const prevVal = target.fields[col];
      const draftVal = state.editDraft[col];
      merged[col] =
        draftVal === undefined
          ? (prevVal ?? "")
          : parseFieldInput(draftVal, prevVal);
    }
    const nextStatus = nextSuggestionStatus(
      target.status,
      "edit",
      target.ambiguous
    );
    const nextOverrides = { ...state.overrides } as Record<
      string,
      SuggestionOverride
    >;
    nextOverrides[target.id] = { fields: merged, status: nextStatus };
    return recomputeState(
      state.presetId,
      state.title,
      state.text,
      state.searches,
      nextOverrides,
      state.formulaMode,
      undefined,
      {}
    );
  }
  if (t === "dynamic-doc-cancel-edit") {
    return { ...state, editDraft: {}, editingId: undefined };
  }
  if (t === "dynamic-doc-reject" || t === "dynamic-doc-reset") {
    const target = findSuggestionById(state, action.suggestionId);
    if (target === undefined) {
      return state;
    }
    const verb = t === "dynamic-doc-reject" ? "reject" : "reset";
    const nextStatus = nextSuggestionStatus(
      target.status,
      verb,
      target.ambiguous
    );
    const nextOverrides = { ...state.overrides } as Record<
      string,
      SuggestionOverride
    >;
    nextOverrides[target.id] = { fields: target.fields, status: nextStatus };
    return recomputeState(
      state.presetId,
      state.title,
      state.text,
      state.searches,
      nextOverrides,
      state.formulaMode,
      undefined,
      {}
    );
  }
  if (t === "dynamic-doc-toggle-search") {
    const sid = action.searchId;
    if (sid === undefined) {
      return state;
    }
    const nextSearches = state.searches.map((srch: DynamicPatternSearch) =>
      srch.id === sid ? { ...srch, enabled: !srch.enabled } : srch
    );
    return recomputeState(
      state.presetId,
      state.title,
      state.text,
      nextSearches,
      state.overrides,
      state.formulaMode,
      undefined,
      {}
    );
  }
  if (t === "dynamic-doc-formula-mode") {
    const nextMode = (
      action.mode === "committed-only" ? "committed-only" : "preview-all"
    ) as DynamicFormulaMode;
    return recomputeState(
      state.presetId,
      state.title,
      state.text,
      state.searches,
      state.overrides,
      nextMode,
      state.editingId,
      state.editDraft
    );
  }
  return state;
};

/** Renders the @lionlang/repl Gradual Enrichment Dynamic Document workbench inside an accessible native @lionlang/ui dialog. */
export const buildDynamicDocDialogUi = (
  open: boolean,
  state: DynamicDocWorkbenchState
): UiNode => {
  const presetBtns = DYNAMIC_DOC_DEMO_PRESETS.map((preset: DynamicDocPreset) =>
    ui("button", {
      action: { presetId: preset.id, type: "dynamic-doc-preset" },
      id: `dyndoc-preset-${preset.id}`,
      label: preset.label,
      variant: preset.id === state.presetId ? "secondary" : "ghost",
    })
  );
  const body = open
    ? [
        ui(
          "row",
          { gap: "sm", id: "dyndoc-preset-bar" },
          ...presetBtns,
          ui("button", {
            action: { type: "dynamic-doc-close" },
            id: "dyndoc-close-btn",
            label: "Close",
            variant: "ghost",
          })
        ),
        buildDynamicDocumentUi(state.snapshot, {
          editDraft: state.editDraft,
          editingId: state.editingId,
          showControls: true,
        }),
      ]
    : [];
  return ui(
    "dialog",
    {
      className: "dynamic-doc-dialog",
      closeAction: { type: "dynamic-doc-close" },
      id: "repl-dynamic-doc-dialog",
      open,
      title: "Dynamic Document Enrichment",
    },
    ...body
  );
};
