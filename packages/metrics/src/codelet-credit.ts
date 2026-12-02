/**
 * Exact paired on-vs-off counterfactual credit assignment for Global Workspace
 * codelets, with explicit train vs. held-out split confirmation to detect
 * multiple-testing overfitting.
 */

export interface CodeletRunSample {
  readonly codelet: string;
  readonly offPassed: boolean;
  readonly offTokens: number;
  readonly onPassed: boolean;
  readonly onTokens: number;
  readonly split: "held-out" | "train";
  readonly task: string;
}

export interface SplitCreditSummary {
  readonly accuracyLift: number;
  readonly flipsToFail: number;
  readonly flipsToPass: number;
  readonly offPassRate: number;
  readonly onPassRate: number;
  readonly taskCount: number;
  readonly tokenReductionRate: number;
  readonly tokensSaved: number;
}

export interface CodeletCreditReport {
  readonly codelet: string;
  readonly heldOut: SplitCreditSummary;
  readonly heldOutLift: number;
  readonly overall: SplitCreditSummary;
  readonly overfitWarning: boolean;
  readonly recommendation: "disable" | "keep" | "needs-held-out";
  readonly train: SplitCreditSummary;
}

const summarizeSplit = (
  samples: readonly CodeletRunSample[]
): SplitCreditSummary => {
  const taskCount = samples.length;
  if (taskCount === 0) {
    return {
      accuracyLift: 0,
      flipsToFail: 0,
      flipsToPass: 0,
      offPassRate: 0,
      onPassRate: 0,
      taskCount: 0,
      tokenReductionRate: 0,
      tokensSaved: 0,
    };
  }
  let onPasses = 0;
  let offPasses = 0;
  let flipsToPass = 0;
  let flipsToFail = 0;
  let onTokens = 0;
  let offTokens = 0;
  for (const s of samples) {
    if (s.onPassed) {
      onPasses += 1;
    }
    if (s.offPassed) {
      offPasses += 1;
    }
    if (s.onPassed && !s.offPassed) {
      flipsToPass += 1;
    } else if (!s.onPassed && s.offPassed) {
      flipsToFail += 1;
    }
    onTokens += s.onTokens;
    offTokens += s.offTokens;
  }
  const onPassRate = onPasses / taskCount;
  const offPassRate = offPasses / taskCount;
  const tokensSaved = offTokens - onTokens;
  const tokenReductionRate = offTokens > 0 ? tokensSaved / offTokens : 0;
  return {
    accuracyLift: onPassRate - offPassRate,
    flipsToFail,
    flipsToPass,
    offPassRate,
    onPassRate,
    taskCount,
    tokenReductionRate,
    tokensSaved,
  };
};

/**
 * Computes exact paired on/off counterfactual credit per codelet, separating
 * training lift from held-out confirmation so codelets that improve training
 * tasks while degrading held-out tasks trigger `overfitWarning` and `"disable"`.
 */
export const evaluateCodeletCredit = (
  samples: readonly CodeletRunSample[]
): readonly CodeletCreditReport[] => {
  const byCodelet = new Map<string, CodeletRunSample[]>();
  for (const sample of samples) {
    const list = byCodelet.get(sample.codelet) ?? [];
    list.push(sample);
    byCodelet.set(sample.codelet, list);
  }

  const reports: CodeletCreditReport[] = [];
  for (const codelet of [...byCodelet.keys()].sort()) {
    const all = byCodelet.get(codelet) ?? [];
    const train = summarizeSplit(all.filter((s) => s.split === "train"));
    const heldOut = summarizeSplit(all.filter((s) => s.split === "held-out"));
    const overall = summarizeSplit(all);
    const heldOutLift = heldOut.accuracyLift;
    const overfitWarning =
      heldOut.taskCount > 0 && train.accuracyLift > 0 && heldOutLift < 0;

    let recommendation: "disable" | "keep" | "needs-held-out";
    if (heldOut.taskCount === 0) {
      recommendation = "needs-held-out";
    } else if (
      heldOutLift < 0 ||
      (heldOutLift === 0 && heldOut.tokensSaved <= 0)
    ) {
      recommendation = "disable";
    } else {
      recommendation = "keep";
    }

    reports.push({
      codelet,
      heldOut,
      heldOutLift,
      overfitWarning,
      overall,
      recommendation,
      train,
    });
  }
  return reports;
};
