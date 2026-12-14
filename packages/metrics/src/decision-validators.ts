/**
 * Structured framing and per-tradeoff mitigation validators for Lion's
 * 8-part GRPO Agent Decision Documentation Protocol.
 */

export interface MechanicalVerification {
  readonly method: string;
  readonly negative_checks: readonly string[];
  readonly positive_checks: readonly string[];
}

export interface ExpectedResults {
  readonly negative_indicators: readonly string[];
  readonly positive_indicators: readonly string[];
}

export interface DecisionMitigation {
  readonly techniques: readonly string[];
  readonly tradeoff: string;
}

export interface DecisionOptionTradeoffsView {
  readonly tradeoffs: readonly string[];
}

export interface ValidationIssueSink {
  readonly id: string;
  readonly message: string;
}

const VALIDATOR_PLACEHOLDER_RE = /^\s*(none|n\/a|todo|tbd|-)\s*$/i;

export const isMeaningfulText = (value: unknown, minLen = 8): value is string =>
  typeof value === "string" &&
  value.trim().length >= minLen &&
  !VALIDATOR_PLACEHOLDER_RE.test(value);

export const isConcreteEntry = (value: unknown): value is string =>
  typeof value === "string" &&
  value.trim().length >= 3 &&
  !VALIDATOR_PLACEHOLDER_RE.test(value);

export const hasConcreteEntries = (
  value: unknown
): value is readonly string[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every((entry) => isConcreteEntry(entry));

const words = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const overlaps = (positive: unknown, negative: unknown) => {
  if (!(hasConcreteEntries(positive) && hasConcreteEntries(negative))) {
    return false;
  }
  const seen = new Set(positive.map(words));
  return negative.some((item) => seen.has(words(item)));
};
// Remove words that only restate the act of stopping. A remainder is
// necessary, never sufficient evidence of a boundary.
export const emptyBoundary = (text: string) =>
  !words(text)
    .replace(
      /\b(?:i|we|are|have|the|this|our|because|since|so|therefore|done|finish(?:ed)?|complete[d]?|stop(?:ped|ping)?|end(?:ed)?|search|now|here|is|it|was|already|enough|can|should|and|of|to|decided|reached)\b/gu,
      ""
    )
    .trim();

export const validateMechanicalVerification = (
  recordId: string,
  verification: MechanicalVerification | undefined,
  issues: ValidationIssueSink[]
): void => {
  if (overlaps(verification?.positive_checks, verification?.negative_checks)) {
    issues.push({
      id: recordId,
      message:
        "mechanical_verification requires distinct positive and negative observations",
    });
  }
  if (
    !(
      isMeaningfulText(verification?.method, 8) &&
      words(verification.method)
        .replace(
          /\b(?:verify|verifying|check|checking|the|this|decision|by|it|is|correct|to|that|we|will|test|testing)\b/gu,
          ""
        )
        .trim()
    )
  ) {
    issues.push({
      id: recordId,
      message:
        "mechanical_verification.method must specify how success will be mechanically verified",
    });
  }
  if (!hasConcreteEntries(verification?.positive_checks)) {
    issues.push({
      id: recordId,
      message:
        "mechanical_verification.positive_checks must list at least one positive verification check",
    });
  }
  if (!hasConcreteEntries(verification?.negative_checks)) {
    issues.push({
      id: recordId,
      message:
        "mechanical_verification.negative_checks must list at least one negative/regression verification check",
    });
  }
};

export const validateExpectedResults = (
  recordId: string,
  expected: ExpectedResults | undefined,
  issues: ValidationIssueSink[]
): void => {
  if (overlaps(expected?.positive_indicators, expected?.negative_indicators)) {
    issues.push({
      id: recordId,
      message:
        "expected_results requires distinct positive and negative indicators",
    });
  }
  if (!hasConcreteEntries(expected?.positive_indicators)) {
    issues.push({
      id: recordId,
      message:
        "expected_results.positive_indicators must list at least one expected positive indicator",
    });
  }
  if (!hasConcreteEntries(expected?.negative_indicators)) {
    issues.push({
      id: recordId,
      message:
        "expected_results.negative_indicators must list at least one expected negative/non-regression indicator",
    });
  }
};

const validateSingleMitigation = (
  recordId: string,
  mit: DecisionMitigation | undefined,
  index: number,
  expectedTradeoffs: ReadonlySet<string> | null,
  covered: Set<string>,
  issues: ValidationIssueSink[]
): void => {
  if (
    !hasConcreteEntries(mit?.techniques) ||
    mit.techniques.some(
      (t) =>
        words(t) === words(String(mit.tradeoff)) ||
        /^(?:(?:we |will |just )*(?:accept|acknowledge|tolerate|note|ignore|assume|live with)(?:ed)? )?(?:(?:the|this|that|known|current) )?(?:trade ?off|risk|cost|downside|limitation|issue)s?(?: as is)?$/u.test(
          words(t)
        )
    )
  ) {
    issues.push({
      id: recordId,
      message: `mitigations[${index}].techniques must list at least one concrete mitigation technique`,
    });
  }
  if (!isConcreteEntry(mit?.tradeoff)) {
    issues.push({
      id: recordId,
      message: `mitigations[${index}].tradeoff must identify the tradeoff being mitigated`,
    });
    return;
  }
  const key = mit.tradeoff.trim();
  if (expectedTradeoffs === null) {
    return;
  }
  if (!expectedTradeoffs.has(key)) {
    issues.push({
      id: recordId,
      message: `mitigations[${index}].tradeoff does not match any listed tradeoff of chosen_option`,
    });
    return;
  }
  if (covered.has(key)) {
    issues.push({
      id: recordId,
      message: `duplicate mitigation entry for tradeoff "${key.slice(0, 60)}"`,
    });
    return;
  }
  covered.add(key);
};

/** Verifies every tradeoff listed on `chosenOption` has at least one concrete mitigation technique. */
export const validateDecisionMitigations = (
  recordId: string,
  mitigations: readonly DecisionMitigation[] | undefined,
  chosenOption: DecisionOptionTradeoffsView | undefined,
  issues: ValidationIssueSink[]
): void => {
  if (!Array.isArray(mitigations) || mitigations.length === 0) {
    issues.push({
      id: recordId,
      message:
        "mitigations must specify at least one mitigation technique for each tradeoff of chosen_option",
    });
    return;
  }
  const expectedTradeoffs =
    chosenOption !== undefined && Array.isArray(chosenOption.tradeoffs)
      ? new Set(
          chosenOption.tradeoffs
            .filter((t) => isConcreteEntry(t))
            .map((t) => t.trim())
        )
      : null;
  const covered = new Set<string>();
  for (let i = 0; i < mitigations.length; i += 1) {
    validateSingleMitigation(
      recordId,
      mitigations[i],
      i,
      expectedTradeoffs,
      covered,
      issues
    );
  }
  if (expectedTradeoffs !== null) {
    for (const tradeoff of expectedTradeoffs) {
      if (!covered.has(tradeoff)) {
        issues.push({
          id: recordId,
          message: `missing mitigation technique for chosen option tradeoff "${tradeoff.slice(0, 80)}"`,
        });
      }
    }
  }
};
