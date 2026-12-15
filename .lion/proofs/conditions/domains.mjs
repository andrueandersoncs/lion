import { strictEqual as eq } from "node:assert/strict";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { evaluateTaskMergeAuthorization } from "../../../packages/factory/src/factory-metrics.ts";
import { history } from "./history.mjs";
import { holes } from "./holes.mjs";
import { rules } from "./rules.mjs";

// Read-only calls to the existing decision function with synthetic tasks.
// All other gate inputs (completed, unmerged, green scores) stay fixed.
const authority = {
  fields: ["tiered", "low", "human", "fresh", "verified", "trace", "open"],
  readers: {
    eligible: (get) =>
      get("verified") &&
      get("fresh") &&
      get("trace") &&
      !get("open") &&
      (get("human") || (get("tiered") && get("low"))),
    explicit: (get) => get("human"),
  },
  native([tiered, low, human, fresh, verified, trace, open]) {
    const task = {
      baseSha: "base",
      headSha: "head",
      treeSha: "tree",
      status: "completed",
      changedFiles: [low ? "docs/intro.md" : "specs/lion.lion.json"],
      gate: { decision: "approved", autoApproved: !human },
      stageRuns: [
        {
          stage: "review",
          reviewVerdict: "approved",
          ok: true,
          headSha: "head",
          treeSha: fresh ? "tree" : "old",
        },
        {
          stage: "verify",
          ok: verified,
          headSha: "head",
          acceptedSha: "head",
          treeSha: "tree",
        },
      ],
      scores: [{ slug: "test", stage: "verify", passed: true }],
    };
    const result = evaluateTaskMergeAuthorization({
      task,
      maxAutoFiles: 3,
      autonomyMode: tiered ? "risk_tiered" : "manual",
      traceOk: trace,
      circuitBreakerOpen: open,
    });
    eq(result.riskTier, low ? "low" : "high");
    return {
      eligible: result.mergeAuthorized,
      explicit: task.gate.decision === "approved" && !task.gate.autoApproved,
    };
  },
};
const branch = {
  fields: ["select", "left", "right"],
  readers: { value: (g) => (g("select") ? g("left") : g("right")) },
  native: ([select, left, right]) => ({
    value: evalLionSync(["cond", [select, left], ["else", right]]),
  }),
};
export async function domains() {
  return {
    rules: await rules(),
    holes: await holes(),
    history: await history(),
    authority,
    branch,
  };
}
