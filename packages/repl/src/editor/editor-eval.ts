/**
 * Document and sub-expression evaluation pipeline for `use-editor.ts` backed
 * by the unified 5-in-1 `@lionlang/core` kernel, typed-hole preview, De Bruijn
 * proof inspection, and synchronous `@lionlang/ui/why-answers`.
 */

import type { JsonExpr } from "@lionlang/core";
import { explainEvaluation, planSnapshot } from "@lionlang/ui/why-answers";
import {
  collectOutermostInvalidPointers,
  type EvaluationState,
} from "./editor-state";
import {
  evaluateInBrowser,
  formatOutcomeError,
  makeEvaluationKernel,
  renderResult,
  runtimeValToJs,
} from "./environment";
import { extractProofInspection } from "./proof-inspector";
import {
  evaluateWithTypedHolePreview,
  type TypedHolePreviewReport,
} from "./typed-hole-preview";
import type { DocumentProjection } from "./types";

export interface RunEditorEvaluationParams {
  readonly evaluationUsesJev: boolean;
  readonly holePreview: boolean;
  readonly isSubexpression: boolean;
  readonly jevApiKey: string | null;
  readonly projection: DocumentProjection;
  readonly revision: number;
  readonly staleCheck: () => boolean;
  readonly target: EvaluationState["target"];
  readonly transcript: string[];
  readonly value: JsonExpr;
}

export const runEditorEvaluation = async (
  params: RunEditorEvaluationParams
): Promise<EvaluationState> => {
  const {
    evaluationUsesJev,
    holePreview,
    isSubexpression,
    jevApiKey,
    projection,
    revision,
    target,
    transcript,
    value,
  } = params;

  const session = makeEvaluationKernel(evaluationUsesJev, transcript);
  let report: TypedHolePreviewReport | null = null;
  let result: unknown;

  if (holePreview && !evaluationUsesJev && !isSubexpression) {
    const invalidPointers = collectOutermostInvalidPointers(projection.nodes);
    report = await evaluateWithTypedHolePreview(
      value,
      session.env,
      invalidPointers,
      undefined,
      { state: session.state }
    );
    result = report.partialResult;
    if (report.holes.length === 0 && report.outcome.tag !== "ok") {
      throw new Error(formatOutcomeError(report.outcome));
    }
  } else {
    const outcome = await evaluateInBrowser(value, {
      apiKey: jevApiKey,
      session,
      usesJev: evaluationUsesJev,
    });
    if (outcome.tag !== "ok") {
      throw new Error(formatOutcomeError(outcome));
    }
    result = runtimeValToJs(outcome.value);
  }

  const skip = evaluationUsesJev
    ? "Explanations are unavailable for external calls."
    : report && !report.complete
      ? "Complete the holes before requesting an explanation."
      : undefined;
  const derivations = explainEvaluation(
    value,
    result,
    session.state.db,
    {},
    skip
  );
  const proofInspection = extractProofInspection(result, session.state);

  return {
    derivations,
    ...(skip ? {} : { plan: () => planSnapshot(session.state.db) }),
    error: null,
    holeReport: report,
    proofInspection,
    rendered: renderResult(result),
    result,
    revision,
    stale: params.staleCheck(),
    status: "succeeded",
    target,
    transcript: [...transcript],
  };
};
