/**
 * Potluck-inspired gradual-enrichment dynamic document engine and DOM-free @lionlang/ui renderer: live pattern searches over freeform notes, editable structured fact suggestions with mux-c-text-parsing-ambiguity gating, live formula computations, inline line annotations, and exact deterministic Lion JSON emission.
 */

import {
  type AnnotationPlacement,
  canCommitSuggestion,
  classifySuggestionAmbiguity,
  classifySuggestionTone,
  computeFormulaMetric,
  type EnrichmentStatus,
  type EnrichmentTone,
  enrichmentProgressPct,
  type FormulaOp,
  spansOverlap,
} from "./dynamic-document-kernel.ts";
import {
  normalizeChildren,
  type UiKind,
  type UiNode,
  type UiProps,
} from "./types.ts";

export interface DynamicPatternSearch {
  readonly columns: readonly string[];
  readonly description: string;
  readonly enabled: boolean;
  readonly id: string;
  readonly keyColumn: string;
  readonly label: string;
  readonly numericColumn?: string | undefined;
  readonly pattern: string;
  readonly relation: string;
}

export interface SuggestionOverride {
  readonly fields?: Readonly<Record<string, DynamicFieldValue>> | undefined;
  readonly status: EnrichmentStatus;
}

export interface DynamicFactSuggestion {
  readonly ambiguityReason: string | undefined;
  readonly ambiguous: boolean;
  readonly columns: readonly string[];
  readonly endCol: number;
  readonly fields: Readonly<Record<string, DynamicFieldValue>>;
  readonly id: string;
  readonly lineIndex: number;
  readonly rawText: string;
  readonly relation: string;
  readonly searchId: string;
  readonly startCol: number;
  readonly status: EnrichmentStatus;
  readonly tone: EnrichmentTone;
}

export interface DynamicFormula {
  readonly denominator?: number | undefined;
  readonly filterField?: string | undefined;
  readonly filterValue?: DynamicFieldValue | undefined;
  readonly id: string;
  readonly label: string;
  readonly op: FormulaOp;
  readonly relation: string;
  readonly unit?: string | undefined;
  readonly valueField?: string | undefined;
}

export interface FormulaResult {
  readonly display: string;
  readonly id: string;
  readonly label: string;
  readonly matchedCount: number;
  readonly op: FormulaOp;
  readonly relation: string;
  readonly value: number;
}

export interface InlineAnnotation {
  readonly id: string;
  readonly label: string;
  readonly lineIndex: number;
  readonly placement: AnnotationPlacement;
  readonly suggestionId?: string | undefined;
  readonly tone: EnrichmentTone;
  readonly value: string;
}

export interface DynamicDocumentInput {
  readonly formulaMode?: DynamicFormulaMode | undefined;
  readonly formulas?: readonly DynamicFormula[] | undefined;
  readonly overrides?: Readonly<Record<string, SuggestionOverride>> | undefined;
  readonly searches?: readonly DynamicPatternSearch[] | undefined;
  readonly text: string;
  readonly title?: string | undefined;
}

export interface DynamicDocumentSnapshot {
  readonly ambiguousCount: number;
  readonly annotations: readonly InlineAnnotation[];
  readonly committedCount: number;
  readonly committedSuggestions: readonly DynamicFactSuggestion[];
  readonly formulaMode: DynamicFormulaMode;
  readonly formulaResults: readonly FormulaResult[];
  readonly formulas: readonly DynamicFormula[];
  readonly lines: readonly string[];
  readonly lionProgram: readonly unknown[];
  readonly lionSource: string;
  readonly progressPct: number;
  readonly searches: readonly DynamicPatternSearch[];
  readonly suggestions: readonly DynamicFactSuggestion[];
  readonly text: string;
  readonly title: string;
}

export interface DynamicDocumentUiOptions {
  readonly editDraft?: Readonly<Record<string, string>> | undefined;
  readonly editingId?: string | undefined;
  readonly showControls?: boolean | undefined;
}

interface RawExtractedHit {
  readonly columns: readonly string[];
  readonly endCol: number;
  readonly fields: Readonly<Record<string, DynamicFieldValue>>;
  readonly id: string;
  readonly keyColumn: string;
  readonly lineIndex: number;
  readonly parseWarnings: number;
  readonly rawText: string;
  readonly relation: string;
  readonly searchId: string;
  readonly startCol: number;
}

export type DynamicFieldValue = string | number | boolean;

export type DynamicFormulaMode = "committed-only" | "preview-all";

export const BUILTIN_PATTERN_SEARCHES: readonly DynamicPatternSearch[] = [
  {
    columns: ["name", "value", "unit"],
    description:
      "Extracts labeled numeric measurements such as latency: 18 ms or budget = $1200",
    enabled: true,
    id: "metric-kv",
    keyColumn: "name",
    label: "Metrics (key: value unit)",
    numericColumn: "value",
    pattern:
      "([A-Za-z][A-Za-z0-9_-]{1,32})\\s*[:=]\\s*\\$?(-?\\d+(?:\\.\\d+)?)\\s*([A-Za-z%$]{1,10})?",
    relation: "metric",
  },
  {
    columns: ["title", "done", "owner"],
    description:
      "Extracts Markdown checklist items (- [x] / - [ ]) with optional @owner tags",
    enabled: true,
    id: "checklist-task",
    keyColumn: "title",
    label: "Tasks (- [ ] / - [x])",
    pattern:
      "^\\s*-\\s*\\[([ xX])\\]\\s+([^@\\n]+?)(?:\\s+@([A-Za-z0-9_-]+))?\\s*$",
    relation: "task",
  },
  {
    columns: ["from", "to", "label"],
    description:
      "Extracts directed arrows (source -> target : label) into relation edges",
    enabled: true,
    id: "edge-link",
    keyColumn: "from",
    label: "Edges (a -> b : label)",
    pattern:
      "([A-Za-z][A-Za-z0-9_-]{1,32})\\s*->\\s*([A-Za-z][A-Za-z0-9_-]{1,32})(?:\\s*:\\s*([A-Za-z0-9 _-]{1,40}))?",
    relation: "edge",
  },
  {
    columns: ["date", "title"],
    description:
      "Extracts ISO-dated milestones (YYYY-MM-DD: summary) for timeline inspection",
    enabled: true,
    id: "dated-milestone",
    keyColumn: "date",
    label: "Milestones (YYYY-MM-DD:)",
    pattern: "(\\d{4}-\\d{2}-\\d{2})\\s*:\\s*([^\\n]+)$",
    relation: "milestone",
  },
  {
    columns: ["tag", "note"],
    description:
      "Extracts inline #tag annotations and their trailing prose notes",
    enabled: true,
    id: "tagged-note",
    keyColumn: "tag",
    label: "Tagged Notes (#tag note)",
    pattern: "#([A-Za-z][A-Za-z0-9_-]{1,24})\\s+([^#\\n]+)",
    relation: "tag_note",
  },
];

export const BUILTIN_DYNAMIC_FORMULAS: readonly DynamicFormula[] = [
  {
    id: "metric-total",
    label: "Metric sum",
    op: "sum",
    relation: "metric",
    valueField: "value",
  },
  {
    id: "metric-avg",
    label: "Metric avg",
    op: "avg",
    relation: "metric",
    valueField: "value",
  },
  { id: "task-total", label: "Tasks", op: "count", relation: "task" },
  {
    id: "task-done",
    label: "Tasks done",
    op: "count",
    relation: "task",
    filterField: "done",
    filterValue: true,
  },
  { id: "edge-count", label: "Edges", op: "count", relation: "edge" },
  {
    id: "milestone-count",
    label: "Milestones",
    op: "count",
    relation: "milestone",
  },
];

/** Builds a DOM-free @lionlang/ui node with normalized children. */
const uiNode = (
  kind: UiKind,
  props: UiProps,
  ...children: unknown[]
): UiNode => ({ $ui: kind, children: normalizeChildren(children), props });

/** Rounds a finite number cleanly to 2 decimal places. */
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Formats a structured fact field value concisely for badges and summaries. */
const formatFieldValue = (value: DynamicFieldValue | undefined): string => {
  if (value === undefined) {
    return "";
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return String(value);
};

/** Coerces an edited suggestion input string into a boolean, finite number, or trimmed string preserving field typing. */
export const parseFieldInput = (
  raw: string,
  previous: DynamicFieldValue | undefined
): DynamicFieldValue => {
  const trimmed = raw.trim();
  if (typeof previous === "boolean") {
    return (
      trimmed.toLowerCase() === "true" ||
      trimmed === "1" ||
      trimmed.toLowerCase() === "yes"
    );
  }
  if (typeof previous === "number") {
    const parsed = Number(trimmed);
    if (trimmed !== "" && Number.isFinite(parsed)) {
      return parsed;
    }
    return previous;
  }
  return trimmed;
};

/** Maps regex capture groups from a pattern search onto typed relation columns. */
const buildFieldsForSearch = (
  search: DynamicPatternSearch,
  groups: readonly (string | undefined)[]
): {
  readonly fields: Readonly<Record<string, DynamicFieldValue>>;
  readonly parseWarnings: number;
} => {
  const fields = {} as Record<string, DynamicFieldValue>;
  let warnings = 0;
  if (search.id === "checklist-task") {
    const mark = (groups[1] ?? "").trim();
    const title = (groups[2] ?? "").trim();
    const owner = (groups[3] ?? "unassigned").trim();
    fields["title"] = title;
    fields["done"] = mark === "x" || mark === "X";
    fields["owner"] = owner;
    return { fields, parseWarnings: warnings };
  }
  for (let ci = 0; ci < search.columns.length; ci += 1) {
    const col = search.columns[ci];
    if (col === undefined) {
      continue;
    }
    const rawGroup = (groups[ci + 1] ?? "").trim();
    if (search.numericColumn === col) {
      const num = Number(rawGroup);
      if (rawGroup !== "" && Number.isFinite(num)) {
        fields[col] = num;
      } else {
        fields[col] = 0;
        warnings += 1;
      }
    } else {
      fields[col] = rawGroup;
    }
  }
  return { fields, parseWarnings: warnings };
};

/** Scans freeform text lines with enabled live pattern searches, detects span overlaps and duplicate relation keys via verified kernel predicates, and preserves user overrides. */
export const extractDynamicSuggestions = (
  text: string,
  searches: readonly DynamicPatternSearch[] = BUILTIN_PATTERN_SEARCHES,
  overrides: Readonly<Record<string, SuggestionOverride>> = {}
): readonly DynamicFactSuggestion[] => {
  const lines = text.split(/\r?\n/);
  const rawHits = [] as RawExtractedHit[];
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx += 1) {
    const lineText = lines[lineIdx];
    if (lineText === undefined || lineText.trim() === "") {
      continue;
    }
    for (const search of searches) {
      if (!search.enabled) {
        continue;
      }
      let re = null as RegExp | null;
      try {
        re = new RegExp(search.pattern, "g");
      } catch (_err) {
        continue;
      }
      if (re === null) {
        continue;
      }
      let guard = 0;
      while (guard < 32) {
        guard += 1;
        const match = re.exec(lineText);
        if (match === null) {
          break;
        }
        const fullText = match[0];
        if (fullText.length === 0) {
          re.lastIndex = re.lastIndex + 1;
          continue;
        }
        const startCol = match.index;
        const endCol = startCol + fullText.length;
        const mapped = buildFieldsForSearch(search, match);
        const hitId = `${search.relation}:${lineIdx}:${startCol}:${endCol}`;
        rawHits.push({
          columns: search.columns,
          endCol,
          fields: mapped.fields,
          id: hitId,
          keyColumn: search.keyColumn,
          lineIndex: lineIdx,
          parseWarnings: mapped.parseWarnings,
          rawText: fullText,
          relation: search.relation,
          searchId: search.id,
          startCol,
        });
      }
    }
  }
  const keyCounts = new Map<string, number>();
  for (const hit of rawHits) {
    const keyVal = formatFieldValue(hit.fields[hit.keyColumn]);
    const composite = `${hit.relation}::${keyVal.toLowerCase()}`;
    const prev = keyCounts.get(composite) ?? 0;
    keyCounts.set(composite, prev + 1);
  }
  const suggestions = [] as DynamicFactSuggestion[];
  for (let hi = 0; hi < rawHits.length; hi += 1) {
    const hit = rawHits[hi];
    if (hit === undefined) {
      continue;
    }
    let overlapCount = 0;
    for (let hj = 0; hj < rawHits.length; hj += 1) {
      if (hi === hj) {
        continue;
      }
      const other = rawHits[hj];
      if (other === undefined) {
        continue;
      }
      if (
        other.lineIndex === hit.lineIndex &&
        spansOverlap(hit.startCol, hit.endCol, other.startCol, other.endCol)
      ) {
        overlapCount += 1;
      }
    }
    const keyVal = formatFieldValue(hit.fields[hit.keyColumn]);
    const composite = `${hit.relation}::${keyVal.toLowerCase()}`;
    const totalForKey = keyCounts.get(composite) ?? 0;
    const duplicateCount = totalForKey > 1 ? totalForKey - 1 : 0;
    const ambiguous = classifySuggestionAmbiguity(
      overlapCount,
      duplicateCount,
      hit.parseWarnings
    );
    const reasons = [] as string[];
    if (overlapCount > 0) {
      reasons.push("overlapping pattern span on same line");
    }
    if (duplicateCount > 0) {
      reasons.push(`duplicate ${hit.relation} key "${keyVal}"`);
    }
    if (hit.parseWarnings > 0) {
      reasons.push("non-numeric capture value");
    }
    const override = overrides[hit.id];
    const status = override === undefined ? "suggested" : override.status;
    const fields =
      override !== undefined && override.fields !== undefined
        ? override.fields
        : hit.fields;
    const tone = classifySuggestionTone(status, ambiguous);
    suggestions.push({
      ambiguityReason: reasons.length > 0 ? reasons.join("; ") : undefined,
      ambiguous,
      columns: hit.columns,
      endCol: hit.endCol,
      fields,
      id: hit.id,
      lineIndex: hit.lineIndex,
      rawText: hit.rawText,
      relation: hit.relation,
      searchId: hit.searchId,
      startCol: hit.startCol,
      status,
      tone,
    });
  }
  return suggestions;
};

/** Compiles only kernel-approved committed suggestions (canCommitSuggestion === true) into an exact, deterministic, runnable Lion JSON program. */
export const compileEnrichedLionProgram = (
  suggestions: readonly DynamicFactSuggestion[]
): readonly unknown[] => {
  const committed = suggestions.filter((s: DynamicFactSuggestion) =>
    canCommitSuggestion(s.status, s.ambiguous)
  );
  if (committed.length === 0) {
    return ["begin", ["quote", []]];
  }
  const relSchemas = new Map<string, readonly string[]>();
  const relOrder = [] as string[];
  for (const s of committed) {
    if (!relSchemas.has(s.relation)) {
      relSchemas.set(s.relation, s.columns);
      relOrder.push(s.relation);
    }
  }
  const forms = ["begin"] as unknown[];
  for (const rel of relOrder) {
    const cols = relSchemas.get(rel) ?? [];
    forms.push(["relation", rel, [...cols]]);
  }
  for (const s of committed) {
    const tuple = [s.relation] as unknown[];
    for (const col of s.columns) {
      const val = s.fields[col];
      tuple.push(val === undefined ? "" : val);
    }
    forms.push(["fact", tuple]);
  }
  const primaryRel = relOrder[0] ?? "";
  const primaryCols = relSchemas.get(primaryRel) ?? [];
  const projection = {} as Record<string, string>;
  const queryAtom = [primaryRel] as string[];
  for (let ci = 0; ci < primaryCols.length; ci += 1) {
    const col = primaryCols[ci];
    if (col === undefined) {
      continue;
    }
    const varName = `?c${ci}`;
    projection[col] = varName;
    queryAtom.push(varName);
  }
  forms.push(["find", projection, queryAtom]);
  return forms;
};

/** Evaluates live Potluck formulas over active fact suggestions using the verified computeFormulaMetric kernel. */
const evaluateFormulas = (
  formulas: readonly DynamicFormula[],
  activeFacts: readonly DynamicFactSuggestion[]
): readonly FormulaResult[] => {
  const out = [] as FormulaResult[];
  for (const formula of formulas) {
    let sum = 0;
    let count = 0;
    let minVal = 0;
    let maxVal = 0;
    for (const fact of activeFacts) {
      if (fact.relation !== formula.relation) {
        continue;
      }
      if (
        formula.filterField !== undefined &&
        fact.fields[formula.filterField] !== formula.filterValue
      ) {
        continue;
      }
      const vField = formula.valueField;
      let num = 1;
      if (vField !== undefined) {
        const rawV = fact.fields[vField];
        if (typeof rawV !== "number" || !Number.isFinite(rawV)) {
          continue;
        }
        num = rawV;
      }
      if (count === 0) {
        minVal = num;
        maxVal = num;
      } else {
        if (num < minVal) {
          minVal = num;
        }
        if (num > maxVal) {
          maxVal = num;
        }
      }
      sum += num;
      count += 1;
    }
    const val = round2(
      computeFormulaMetric(
        formula.op,
        sum,
        count,
        minVal,
        maxVal,
        formula.denominator ?? 0
      )
    );
    const display =
      formula.unit !== undefined && formula.unit !== ""
        ? `${val} ${formula.unit}`
        : String(val);
    out.push({
      display,
      id: formula.id,
      label: formula.label,
      matchedCount: count,
      op: formula.op,
      relation: formula.relation,
      value: val,
    });
  }
  return out;
};

/** Computes live Potluck inline annotations anchored to document lines from extracted suggestions and active metric totals. */
const buildInlineAnnotations = (
  suggestions: readonly DynamicFactSuggestion[],
  activeFacts: readonly DynamicFactSuggestion[]
): readonly InlineAnnotation[] => {
  let metricSum = 0;
  let metricCount = 0;
  for (const fact of activeFacts) {
    if (fact.relation === "metric") {
      const v = fact.fields["value"];
      if (typeof v === "number" && Number.isFinite(v)) {
        metricSum += v;
        metricCount += 1;
      }
    }
  }
  const annotations = [] as InlineAnnotation[];
  let idx = 0;
  for (const s of suggestions) {
    idx += 1;
    if (s.status === "rejected") {
      continue;
    }
    const committable = canCommitSuggestion(s.status, s.ambiguous);
    if (s.ambiguous && !committable) {
      annotations.push({
        id: `ann-amb-${idx}`,
        label: "Needs review",
        lineIndex: s.lineIndex,
        placement: "line_end",
        suggestionId: s.id,
        tone: "warn",
        value: s.ambiguityReason ?? "ambiguous parse",
      });
      continue;
    }
    if (s.relation === "metric") {
      const rawV = s.fields["value"];
      const numV = typeof rawV === "number" ? rawV : 0;
      const share = metricSum > 0 ? round2((numV / metricSum) * 100) : 0;
      annotations.push({
        id: `ann-metric-${idx}`,
        label: formatFieldValue(s.fields["name"]),
        lineIndex: s.lineIndex,
        placement: "inline_after",
        suggestionId: s.id,
        tone: s.tone,
        value:
          metricCount > 1
            ? `${numV} (${share}% of total)`
            : `${numV} ${formatFieldValue(s.fields["unit"])}`,
      });
      continue;
    }
    if (s.relation === "task") {
      const isDone = s.fields["done"] === true;
      annotations.push({
        id: `ann-task-${idx}`,
        label: "Task",
        lineIndex: s.lineIndex,
        placement: "line_end",
        suggestionId: s.id,
        tone: isDone ? "ok" : s.tone,
        value: `${isDone ? "done" : "open"} · @${formatFieldValue(s.fields["owner"])}`,
      });
      continue;
    }
    const argParts = s.columns.map((c: string) =>
      formatFieldValue(s.fields[c])
    );
    annotations.push({
      id: `ann-fact-${idx}`,
      label: s.relation,
      lineIndex: s.lineIndex,
      placement: "line_end",
      suggestionId: s.id,
      tone: s.tone,
      value: `${s.relation}(${argParts.join(", ")})`,
    });
  }
  return annotations;
};

/** Runs the full gradual-enrichment pipeline: live pattern extraction, ambiguity classification, formula computation, inline line annotations, and deterministic Lion JSON compilation. */
export const evaluateDynamicDocument = (
  input: DynamicDocumentInput
): DynamicDocumentSnapshot => {
  const searches = input.searches ?? BUILTIN_PATTERN_SEARCHES;
  const formulas = input.formulas ?? BUILTIN_DYNAMIC_FORMULAS;
  const overrides = input.overrides ?? {};
  const formulaMode = input.formulaMode ?? "preview-all";
  const title = input.title ?? "Dynamic Document Notes";
  const lines = input.text.split(/\r?\n/);
  const suggestions = extractDynamicSuggestions(
    input.text,
    searches,
    overrides
  );
  const committedSuggestions = suggestions.filter((s: DynamicFactSuggestion) =>
    canCommitSuggestion(s.status, s.ambiguous)
  );
  const ambiguousCount = suggestions.filter(
    (s: DynamicFactSuggestion) =>
      s.ambiguous && !canCommitSuggestion(s.status, s.ambiguous)
  ).length;
  const activeFacts =
    formulaMode === "committed-only"
      ? committedSuggestions
      : suggestions.filter(
          (s: DynamicFactSuggestion) => s.status !== "rejected"
        );
  const formulaResults = evaluateFormulas(formulas, activeFacts);
  const annotations = buildInlineAnnotations(suggestions, activeFacts);
  const lionProgram = compileEnrichedLionProgram(suggestions);
  const lionSource = JSON.stringify(lionProgram, null, 2);
  const rejectedCount = suggestions.filter(
    (s: DynamicFactSuggestion) => s.status === "rejected"
  ).length;
  const progressPct = enrichmentProgressPct(
    committedSuggestions.length,
    suggestions.length,
    rejectedCount
  );
  return {
    ambiguousCount,
    annotations,
    committedCount: committedSuggestions.length,
    committedSuggestions,
    formulaMode,
    formulaResults,
    formulas,
    lines,
    lionProgram,
    lionSource,
    progressPct,
    searches,
    suggestions,
    text: input.text,
    title,
  };
};

/** Renders a complete, formally verifiable DOM-free @lionlang/ui tree for gradual enrichment: freeform note editor, inline annotated document lines, editable structured suggestions with ambiguity gates, live formulas, and deterministic Lion JSON output. */
export const buildDynamicDocumentUi = (
  snapshot: DynamicDocumentSnapshot,
  options: DynamicDocumentUiOptions = {}
): UiNode => {
  const showControls = options.showControls !== false;
  const editingId = options.editingId;
  const editDraft = options.editDraft ?? {};
  const safeUncommitted = snapshot.suggestions.filter(
    (s: DynamicFactSuggestion) => s.status === "suggested" && !s.ambiguous
  ).length;
  const annotatedRows = [] as UiNode[];
  for (let li = 0; li < snapshot.lines.length; li += 1) {
    const lineText = snapshot.lines[li] ?? "";
    const lineAnns = snapshot.annotations.filter(
      (a: InlineAnnotation) => a.lineIndex === li
    );
    if (lineText.trim() === "" && lineAnns.length === 0) {
      continue;
    }
    const annBadges = lineAnns.map((ann: InlineAnnotation) =>
      uiNode(
        "badge",
        { id: `dyndoc-ann-${ann.id}`, tone: ann.tone },
        `${ann.label}: ${ann.value}`
      )
    );
    annotatedRows.push(
      uiNode(
        "row",
        { gap: "sm", id: `dyndoc-line-${li}` },
        uiNode(
          "badge",
          { id: `dyndoc-lnum-${li}`, tone: "muted" },
          `L${li + 1}`
        ),
        uiNode("text", { id: `dyndoc-ltxt-${li}` }, lineText),
        ...annBadges
      )
    );
  }
  const suggestionCards = [] as UiNode[];
  let sIdx = 0;
  for (const s of snapshot.suggestions) {
    sIdx += 1;
    const isEditing = editingId === s.id;
    const committable = canCommitSuggestion(s.status, s.ambiguous);
    const kvItems = s.columns.map((col: string) => ({
      label: col,
      mono: true,
      value: formatFieldValue(s.fields[col]),
    }));
    const editInputs = isEditing
      ? s.columns.map((col: string) =>
          uiNode("input", {
            id: `dyndoc-edit-${sIdx}-${col}`,
            label: col,
            onChange: {
              field: col,
              suggestionId: s.id,
              type: "dynamic-doc-edit-field",
            },
            value:
              editDraft[col] === undefined
                ? formatFieldValue(s.fields[col])
                : editDraft[col],
          })
        )
      : [];
    const cardActions = showControls
      ? isEditing
        ? uiNode(
            "row",
            { gap: "sm", id: `dyndoc-edit-actions-${sIdx}` },
            uiNode("button", {
              action: { suggestionId: s.id, type: "dynamic-doc-save-edit" },
              id: `dyndoc-save-${sIdx}`,
              label: "Confirm edit",
              variant: "secondary",
            }),
            uiNode("button", {
              action: { type: "dynamic-doc-cancel-edit" },
              id: `dyndoc-cancel-${sIdx}`,
              label: "Cancel",
              variant: "ghost",
            })
          )
        : uiNode(
            "row",
            { gap: "sm", id: `dyndoc-actions-${sIdx}` },
            committable || s.ambiguous
              ? null
              : uiNode("button", {
                  action: { suggestionId: s.id, type: "dynamic-doc-accept" },
                  id: `dyndoc-accept-${sIdx}`,
                  label: "Accept",
                  variant: "secondary",
                }),
            uiNode("button", {
              action: { suggestionId: s.id, type: "dynamic-doc-start-edit" },
              id: `dyndoc-editbtn-${sIdx}`,
              label: s.ambiguous ? "Edit to disambiguate" : "Edit",
              variant: s.ambiguous ? "secondary" : "ghost",
            }),
            s.status === "rejected"
              ? uiNode("button", {
                  action: { suggestionId: s.id, type: "dynamic-doc-reset" },
                  id: `dyndoc-reset-${sIdx}`,
                  label: "Restore",
                  variant: "ghost",
                })
              : uiNode("button", {
                  action: { suggestionId: s.id, type: "dynamic-doc-reject" },
                  id: `dyndoc-reject-${sIdx}`,
                  label: "Reject",
                  variant: "ghost",
                })
          )
      : null;
    suggestionCards.push(
      uiNode(
        "card",
        {
          id: `dyndoc-sug-card-${sIdx}`,
          title: `${s.relation} · L${s.lineIndex + 1}`,
          tone: s.tone,
        },
        uiNode(
          "row",
          { gap: "sm", id: `dyndoc-sug-meta-${sIdx}` },
          uiNode(
            "badge",
            { id: `dyndoc-sug-status-${sIdx}`, tone: s.tone },
            s.status
          ),
          uiNode(
            "badge",
            { id: `dyndoc-sug-span-${sIdx}`, tone: "muted" },
            `cols ${s.startCol}-${s.endCol}`
          ),
          s.ambiguous
            ? uiNode(
                "badge",
                {
                  id: `dyndoc-sug-amb-${sIdx}`,
                  tone: committable ? "ok" : "warn",
                },
                committable ? "disambiguated" : "ambiguous"
              )
            : null
        ),
        uiNode(
          "text",
          { id: `dyndoc-sug-raw-${sIdx}`, tone: "muted" },
          `Match: "${s.rawText}"`
        ),
        s.ambiguous && s.ambiguityReason !== undefined
          ? uiNode(
              "text",
              { id: `dyndoc-sug-reason-${sIdx}`, tone: "warn" },
              `Ambiguity gate: ${s.ambiguityReason}`
            )
          : null,
        isEditing
          ? uiNode(
              "stack",
              { gap: "sm", id: `dyndoc-sug-editbox-${sIdx}` },
              ...editInputs
            )
          : uiNode("kv", {
              columns: 2,
              id: `dyndoc-sug-kv-${sIdx}`,
              items: kvItems,
            }),
        cardActions
      )
    );
  }
  const formulaMetrics = snapshot.formulaResults
    .filter((fr: FormulaResult) => fr.matchedCount > 0)
    .map((fr: FormulaResult) =>
      uiNode("metric", {
        id: `dyndoc-formula-${fr.id}`,
        label: fr.label,
        tone: "accent",
        value: fr.display,
      })
    );
  const searchButtons = snapshot.searches.map((srch: DynamicPatternSearch) =>
    uiNode("button", {
      action: { searchId: srch.id, type: "dynamic-doc-toggle-search" },
      id: `dyndoc-search-${srch.id}`,
      label: `${srch.enabled ? "On: " : "Off: "}${srch.label}`,
      variant: srch.enabled ? "secondary" : "ghost",
    })
  );
  return uiNode(
    "stack",
    { gap: "sm", id: "dyndoc-root" },
    uiNode(
      "row",
      { gap: "sm", id: "dyndoc-header" },
      uiNode(
        "badge",
        { id: "dyndoc-mode-badge", tone: "accent" },
        "Gradual Enrichment"
      ),
      uiNode(
        "badge",
        { id: "dyndoc-title-badge", tone: "muted" },
        snapshot.title
      ),
      uiNode(
        "badge",
        { id: "dyndoc-fmode-badge", tone: "muted" },
        `Formulas: ${snapshot.formulaMode}`
      )
    ),
    uiNode("progress", {
      display: `${snapshot.committedCount} / ${snapshot.suggestions.length} committed (${snapshot.progressPct}%)`,
      id: "dyndoc-progress",
      label: "Enrichment commitment progress",
      max: 100,
      value: snapshot.progressPct,
    }),
    uiNode(
      "grid",
      { columns: 4, gap: "sm", id: "dyndoc-kpis" },
      uiNode("metric", {
        id: "dyndoc-kpi-extracted",
        label: "Extracted",
        tone: "accent",
        value: String(snapshot.suggestions.length),
      }),
      uiNode("metric", {
        id: "dyndoc-kpi-ambiguous",
        label: "Ambiguous",
        tone: snapshot.ambiguousCount > 0 ? "warn" : "muted",
        value: String(snapshot.ambiguousCount),
      }),
      uiNode("metric", {
        id: "dyndoc-kpi-committed",
        label: "Committed",
        tone: "ok",
        value: String(snapshot.committedCount),
      }),
      uiNode("metric", {
        id: "dyndoc-kpi-annotations",
        label: "Annotations",
        tone: "muted",
        value: String(snapshot.annotations.length),
      })
    ),
    snapshot.ambiguousCount > 0
      ? uiNode(
          "alert",
          {
            id: "dyndoc-ambiguity-alert",
            title: "Ambiguous prose parses require review",
            tone: "warn",
          },
          "Freeform text parsing can be ambiguous. Overlapping spans or duplicate keys stay blocked from committed Lion JSON until you click Edit to disambiguate."
        )
      : null,
    showControls
      ? uiNode("textarea", {
          id: "dyndoc-notes-input",
          label: "Freeform notes (live pattern extraction)",
          onChange: { type: "dynamic-doc-text" },
          rows: 6,
          value: snapshot.text,
        })
      : null,
    showControls
      ? uiNode(
          "row",
          { gap: "sm", id: "dyndoc-toolbar" },
          safeUncommitted > 0
            ? uiNode("button", {
                action: { type: "dynamic-doc-accept-safe" },
                id: "dyndoc-accept-safe-btn",
                label: `Accept ${safeUncommitted} safe`,
                variant: "secondary",
              })
            : null,
          uiNode("button", {
            action: {
              mode:
                snapshot.formulaMode === "preview-all"
                  ? "committed-only"
                  : "preview-all",
              type: "dynamic-doc-formula-mode",
            },
            id: "dyndoc-fmode-btn",
            label:
              snapshot.formulaMode === "preview-all"
                ? "Formulas: Preview all"
                : "Formulas: Committed only",
            variant: "ghost",
          }),
          uiNode("button", {
            action: { type: "dynamic-doc-commit" },
            id: "dyndoc-commit-btn",
            label: `Load ${snapshot.committedCount} facts into Lion & Run`,
            variant: "primary",
          })
        )
      : null,
    annotatedRows.length > 0
      ? uiNode(
          "section",
          {
            id: "dyndoc-annotated-section",
            title: "Inline Annotated Document",
          },
          uiNode(
            "stack",
            { gap: "sm", id: "dyndoc-annotated-lines" },
            ...annotatedRows
          )
        )
      : null,
    formulaMetrics.length > 0
      ? uiNode(
          "section",
          { id: "dyndoc-formulas-section", title: "Live Computed Formulas" },
          uiNode(
            "grid",
            { columns: 3, gap: "sm", id: "dyndoc-formulas-grid" },
            ...formulaMetrics
          )
        )
      : null,
    showControls
      ? uiNode(
          "section",
          { id: "dyndoc-searches-section", title: "Live Pattern Searches" },
          uiNode(
            "row",
            { gap: "sm", id: "dyndoc-searches-row" },
            ...searchButtons
          )
        )
      : null,
    uiNode(
      "section",
      {
        id: "dyndoc-suggestions-section",
        title: "Editable Structured Fact Suggestions",
      },
      suggestionCards.length > 0
        ? uiNode(
            "stack",
            { gap: "sm", id: "dyndoc-suggestions-list" },
            ...suggestionCards
          )
        : uiNode(
            "text",
            { id: "dyndoc-suggestions-empty", tone: "muted" },
            "Type metrics (latency: 18 ms), tasks (- [ ] item @owner), edges (a -> b : rel), or milestones (2026-12-06: title) to extract live structured suggestions."
          )
    ),
    uiNode(
      "accordion",
      {
        id: "dyndoc-lion-json-acc",
        open: false,
        title: "Deterministic Lion JSON Program",
      },
      uiNode(
        "code",
        { className: "result-code", id: "dyndoc-lion-json-code" },
        snapshot.lionSource
      )
    )
  );
};
