/**
 * Pure `@lionlang/ui` renderer for TypeSafe Jev probabilistic answer envelopes in `@lionlang/repl`.
 */

import { isRecord, type UiNode } from "@lionlang/ui/types";
import { ui } from "./ui-helpers";

interface JevAnswerLike {
  readonly choice?: string;
  readonly confidence?: number;
  readonly legend?: Readonly<Record<string, string>>;
  readonly noul?: number;
  readonly probabilities?: Readonly<Record<string, number>>;
  readonly score?: number;
  readonly type?: string;
}

export interface JevResultLike {
  readonly answers: Readonly<Record<string, JevAnswerLike>>;
  readonly model: string;
  readonly usage?: {
    readonly input_tokens?: number;
    readonly output_tokens?: number;
  };
}

export const asJevResult = (value: unknown): JevResultLike | null => {
  if (!isRecord(value)) {
    return null;
  }
  if (typeof value.model !== "string" || !isRecord(value.answers)) {
    return null;
  }
  return value as unknown as JevResultLike;
};

const formatPct = (value: number): string => `${(value * 100).toFixed(1)}%`;

export const buildJevResultUi = (
  result: JevResultLike,
  raw: string
): UiNode => {
  const answerCards = Object.entries(result.answers).map(([name, answer]) => {
    const probs = Object.entries(answer.probabilities ?? {});
    const body: (UiNode | null)[] = [
      ui(
        "badge",
        { id: `jev-type-${name}`, tone: "muted" },
        answer.type ?? "answer"
      ),
      typeof answer.noul === "number"
        ? ui("metric", {
            id: `jev-noul-${name}`,
            label: "True probability",
            value: formatPct(answer.noul),
          })
        : null,
      typeof answer.choice === "string"
        ? ui(
            "badge",
            { id: `jev-choice-${name}`, tone: "accent" },
            answer.choice
          )
        : null,
      typeof answer.score === "number"
        ? ui("metric", {
            id: `jev-score-${name}`,
            label: "Score",
            value: answer.score.toFixed(2),
          })
        : null,
      typeof answer.confidence === "number"
        ? ui(
            "text",
            { id: `jev-conf-${name}`, tone: "muted" },
            `Confidence: ${formatPct(answer.confidence)}`
          )
        : null,
      ...probs.map(([key, probability]) =>
        ui("progress", {
          display: formatPct(probability),
          id: `jev-prob-${name}-${key}`,
          label:
            typeof answer.legend?.[key] === "string" ? answer.legend[key] : key,
          max: 100,
          value: Math.max(0, Math.min(100, probability * 100)),
        })
      ),
    ];
    return ui("card", { id: `jev-card-${name}`, title: name }, ...body);
  });
  return ui(
    "stack",
    { gap: "sm", id: "jev-result-root" },
    ui(
      "row",
      { gap: "sm", id: "jev-result-head" },
      ui("badge", { id: "jev-model", tone: "accent" }, result.model),
      result.usage?.input_tokens === undefined
        ? null
        : ui(
            "badge",
            { id: "jev-in-tok", tone: "muted" },
            `${result.usage.input_tokens} in`
          ),
      result.usage?.output_tokens === undefined
        ? null
        : ui(
            "badge",
            { id: "jev-out-tok", tone: "muted" },
            `${result.usage.output_tokens} out`
          )
    ),
    ...answerCards,
    ui(
      "accordion",
      { id: "jev-raw-json", open: false, title: "Raw JSON" },
      ui("code", { className: "result-code", id: "jev-raw-code" }, raw)
    )
  );
};
