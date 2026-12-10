import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { buildOpsDashboardUi, createDefaultOpsUiState } from "../ops-ui.ts";
import { makeSyntheticSnapshot } from "./ops-control-plane-fixtures.ts";

const checks = Arbitrary.schema(
  Schema.Array(
    Schema.Struct({
      holds: Schema.Boolean,
      valid: Schema.Boolean,
    })
  ).check(Schema.isMinLength(1), Schema.isMaxLength(10))
);

/** Every ui/why node in a tree, as its props. */
const whyNodes = (node: unknown): readonly Record<string, unknown>[] => {
  if (Array.isArray(node)) {
    return node.flatMap(whyNodes);
  }
  if (typeof node !== "object" || node === null) {
    return [];
  }
  const rec = node as Record<string, unknown>;
  const own = rec.$ui === "why" ? [rec.props as Record<string, unknown>] : [];
  return [...own, ...Object.values(rec).flatMap(whyNodes)];
};

describe("Mission Control proof rows open why", () => {
  it.prop(
    "each proof row's result opens why of its ops/proof_ok fact: derived from its proof check when it holds and is valid, absent otherwise",
    { rows: checks },
    ({ rows }) => {
      const proofChecks = rows.map((row, at) => ({
        detail: `guarantee ${at}`,
        holds: row.holds,
        kind: "smt",
        name: `spec-${at}`,
        valid: row.valid,
      }));
      const tree = buildOpsDashboardUi(
        makeSyntheticSnapshot("why-rows", 1, 0),
        { ...createDefaultOpsUiState(), activeTab: "proofs" },
        proofChecks
      );
      const byId = new Map(whyNodes(tree).map((props) => [props.id, props]));
      for (const check of proofChecks) {
        const data = byId.get(`pr-why-${check.name}`)?.data as Record<
          string,
          unknown
        >;
        const fact = ["ops/proof_ok", check.name];
        if (check.holds && check.valid) {
          expect(data.fact).toEqual(fact);
          expect(data.because).toEqual([
            {
              fact: [
                "ops/proof_check",
                check.name,
                check.kind,
                true,
                true,
                check.detail,
              ],
              given: true,
            },
          ]);
        } else {
          expect(data.absent).toEqual(fact);
        }
      }
    },
    { arbitrary: { runs: 20 } }
  );
});
