/** Coverage is checked against the independent producer contract, including explicit non-applicability. */
import { validObligation } from "./runtime-kernel.ts";

interface Obligation {
  readonly applicable?: boolean;
  readonly name: string;
  readonly proved: boolean;
  readonly vacuous: boolean;
  readonly valid: boolean;
}
export const intentRequirements = [
  "all-active-intents-evidenced",
  "zero-secret-leaks",
  "zero-unresolved-conflicts",
  "all-mandatory-factory-intents-covered",
  "all-confidence-scores-bounded",
];
const scopeRelation = new Map([
  ["all-scopes-reach-end", "blueprint_scope"],
  ["required-gates-dominate-targets", "x_lion_gate_required"],
  ["all-scorers-valid", "scorer"],
]);
export const factoryRequirements = [
  "zero-ofs-violations",
  "unique-foreman",
  "all-workers-have-model",
  "acyclic-worker-containment",
  "blueprint-transition-safety-bmc",
  ...scopeRelation.keys(),
];

export const completeEvidence = (
  required: readonly string[],
  actual: readonly Obligation[],
  facts?: readonly unknown[]
): boolean => {
  if (!required.length || required.length !== actual.length) {
    return false;
  }
  const byName = new Map(actual.map((o) => [o.name, o]));
  if (
    byName.size !== required.length ||
    new Set(required).size !== required.length
  ) {
    return false;
  }
  return required.every((name) => {
    const row = byName.get(name);
    const relation = scopeRelation.get(name);
    const applicable =
      !relation ||
      facts?.some((f) => Array.isArray(f) && f[0] === relation) === true;
    if (
      !row ||
      typeof row.vacuous !== "boolean" ||
      typeof row.proved !== "boolean" ||
      typeof row.valid !== "boolean" ||
      (facts && row.applicable !== applicable)
    ) {
      return false;
    }
    return validObligation(applicable, row.proved, row.valid, row.vacuous);
  });
};
