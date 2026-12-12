import coverage from "./plan-coverage.json" with { type: "json" };
import { equal, type Runtime, requireCondition } from "./runtime.ts";
export const certifySet = (
  runtime: Runtime,
  required: string[],
  visited: string[]
) => {
  const result = runtime.evaluate([
    ...coverage,
    [
      "fact",
      ...required.map((e) => ["required", ["quote", e]]),
      ...visited.map((e) => ["visited", ["quote", e]]),
    ],
    ["define", "p", ["proof/prove", ["not", ["missing", "?p"]]]],
    {
      proved: ["object/get", "p", "proved", false],
      valid: [
        "and",
        ["not", ["object/get", "p", "vacuous", false]],
        ["object/has?", "p", "proof"],
        ["proof/valid?", ["object/get", "p", "proof"]],
      ],
      proof: ["object/get", "p", "proof", null],
      removed: [
        "assuming",
        ["retract", ["visited", "root"]],
        ["find", "?a", ["missing", "?a"]],
      ],
    },
  ]) as { proved: boolean; valid: boolean; proof: unknown; removed: string[] };
  requireCondition(
    result.proved === true &&
      result.valid === true &&
      equal(result.removed, ["root"]),
    "Incomplete search certificate"
  );
  return {
    proved: result.proved,
    valid: result.valid,
    obligations: required.length,
    proof: result.proof,
  };
};
