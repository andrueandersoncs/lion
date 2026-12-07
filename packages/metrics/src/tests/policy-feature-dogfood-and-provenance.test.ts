import { describe, expect, it } from "@effect/vitest";
import { Schema } from "effect";
import {
  auditAgentsDogfoodMandate,
  auditEnqueueProvenanceInSource,
  auditOpsAppPagination,
} from "../policy/feature-dogfood-and-provenance.ts";

const TASK_ID_PATTERN = /^[a-z][a-z0-9-]{2,14}$/;

describe("Policy: feature-dogfood-and-provenance", () => {
  it.prop(
    "flags unattributed production enqueueWorkTask calls and accepts attributed calls",
    {
      taskId: Schema.String.check(Schema.isPattern(TASK_ID_PATTERN)),
    },
    ({ taskId }) => {
      const badSrc = `await enqueueWorkTask(session, { id: "${taskId}", magnitude: "S", title: "Demo" });`;
      expect(
        auditEnqueueProvenanceInSource("packages/metrics/src/demo.ts", badSrc)
          .length
      ).toBeGreaterThan(0);

      const goodSrc = `await enqueueWorkTask(session, { id: "${taskId}", magnitude: "S", provenance: { enqueuedBy: "test", goalId: "aligned-autonomy-100", originKind: "human", originRef: "test", rationale: "demo" }, title: "Demo" });`;
      expect(
        auditEnqueueProvenanceInSource("packages/metrics/src/demo.ts", goodSrc)
      ).toEqual([]);
    },
    { arbitrary: { runs: 15 } }
  );

  it("enforces universal paginate_table on Mission Control app.lion.json and AGENTS.md dogfood mandate", () => {
    expect(
      auditOpsAppPagination([
        ["define", "view", ["ui/table", { id: ["quote", "bare"] }]],
      ]).length
    ).toBeGreaterThan(0);
    expect(
      auditOpsAppPagination([
        ["define", "paginate_table", ["lambda", ["k", "p"], ["ui/table", "p"]]],
        ["define", "view", ["paginate_table", ["quote", "ok"], {}]],
      ])
    ).toEqual([]);
    expect(auditAgentsDogfoodMandate("No mandate here").length).toBeGreaterThan(
      0
    );
    expect(
      auditAgentsDogfoodMandate(
        "Immediately wire into Mission Control and dogfood with work/task_provenance"
      ).some((issue) => issue.includes("missing-comprehensiveness-mandate"))
    ).toBe(true);
    expect(
      auditAgentsDogfoodMandate(
        "Immediately wire into Mission Control and dogfood with work/task_provenance; prove comprehensiveness recursively from intensional definitions over finite-set and combinatorial enumerations with proof/prove"
      )
    ).toEqual([]);
  });
});
