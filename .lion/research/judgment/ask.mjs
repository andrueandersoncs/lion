import { search } from "./search.mjs";

// Domain means the supplied ordered list of transportable witnesses.
// A unit of cost is one request to the evaluator, not a native step.
export function findEvidence(evaluate, domain, claim) {
  return search(domain, (witness) => {
    const program = ["proof/valid?", ["quote", witness]];
    if (claim !== undefined) {
      program.push(["quote", claim]);
    }
    try {
      const accepted = evaluate(program);
      if (typeof accepted !== "boolean") {
        throw new TypeError("Expected a Boolean check");
      }
      return {
        kind: accepted ? "accept" : "reject",
        cost: 1,
        trace: [accepted],
      };
    } catch (error) {
      return { kind: "error", error, cost: 1, trace: [error] };
    }
  });
}
