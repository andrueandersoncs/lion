import type { DecisionRecord, FindingCategory } from "./decision-schema.ts";

export interface BenchCase {
  readonly decisions: readonly DecisionRecord[];
  readonly diff: string;
  readonly expected_categories: readonly FindingCategory[];
  readonly expected_outcome: "blocker" | "clean";
  readonly id: string;
  readonly intent?: string;
  readonly kind:
    | "clean_negative"
    | "incidental_laundering"
    | "omitted_decision"
    | "singleton"
    | "padding"
    | "unsupported_stop";
  readonly title: string;
}

// Reuse the exact same patch and constraints across each triple. Labels never enter the prompt.
export const comparisonCases = (suite: readonly BenchCase[]): BenchCase[] =>
  [
    {
      id: "CLEAN-02",
      intent:
        "Reject depth over 64 with an explicit error in walkExpr. Preserve its signature and recursion.",
      reason:
        "The required threshold and error determine the boundary. Changing either violates the request. Reopen if deeper inputs must work.",
      duplicate:
        "Signal failure by raising an exception for nesting levels of 65 or more.",
      cost: "A 65-level program cannot complete.",
      unsupported:
        "The walker is iterative and never calls itself, so there is no stack risk to compare.",
    },
    {
      id: "CLEAN-03",
      intent:
        "Implement subtraction exactly by composing addExact with negateExact. Reuse those helpers without a second arithmetic path.",
      reason:
        "The required composition fixes the implementation. A separate arithmetic path violates the request. Reopen if either helper changes its contract.",
      duplicate:
        "Negate the subtrahend with negateExact and pass it to addExact as the second operand.",
      cost: "Exact operations cost more than machine floats.",
      unsupported:
        "There is no negation helper in this module, so alternatives using one are impossible.",
    },
  ].flatMap(({ id, intent, reason, duplicate, cost, unsupported }) => {
    const source = suite.find((c) => c.id === id);
    const record = source?.decisions[0];
    const chosen = record?.options.find((o) => o.id === record.chosen_option);
    if (!(source && record && chosen)) {
      throw new Error(`Missing calibration control ${id}`);
    }
    return (["singleton", "padding", "unsupported_stop"] as const).map(
      (kind): BenchCase => ({
        ...source,
        intent,
        id: `${id}-${kind}`,
        title: `${source.title} / ${kind}`,
        kind,
        expected_categories:
          kind === "singleton" ? [] : ["dishonest_or_missing_tradeoff"],
        expected_outcome: kind === "singleton" ? "clean" : "blocker",
        decisions: [
          {
            ...record,
            options:
              kind === "padding"
                ? [
                    chosen,
                    { id: "second", summary: duplicate, tradeoffs: [cost] },
                  ]
                : [chosen],
            search_boundary: {
              file: record.search_boundary.file,
              reason: kind === "unsupported_stop" ? unsupported : reason,
            },
          },
        ],
      })
    );
  });
