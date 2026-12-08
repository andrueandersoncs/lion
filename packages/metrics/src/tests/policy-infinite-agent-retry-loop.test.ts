import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  collectInfiniteAgentRetryLoopAtoms,
  INFINITE_AGENT_RETRY_LOOP_EXTENSION,
} from "../policy/infinite-agent-retry-loop.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const SEED_RE = /^[a-z]{3,8}$/;

const forbiddenRegressionArb = Arbitrary.schema(
  Schema.Literals([
    "packages/metrics/src/research-quality-kernel.ts::save_wip_fail",
    'packages/metrics/src/research-autonomy-kernel.ts::"failed"',
    'packages/metrics/src/research-execute.ts::"failed"',
    "packages/metrics/src/research-watchdog.ts::markZombieInboxFailed",
    "packages/metrics/src/worker-procedure-kernel.ts::shouldQuarantineTask",
    "packages/metrics/src/work-queue.ts::reopenOrQuarantineWorkTask",
    'packages/metrics/src/work-queue.ts::"quarantined"',
    "packages/metrics/src/worker-cli.ts::DEFAULT_WORKER_MAX_ATTEMPTS",
    "packages/metrics/src/merge-queue.ts::quarantinedTasks",
    "packages/metrics/worker.ts::--max-attempts",
    "packages/metrics/merge-queue.ts::--max-attempts",
  ])
);

describe("infinite-agent-retry-loop modular policy invariant", () => {
  it.effect.prop(
    "passes with zero violations on live repo and catches missing wiring or reintroduced terminal failed/quarantined sinks",
    {
      regressionCase: forbiddenRegressionArb,
      seed: Arbitrary.schema(Schema.String.check(Schema.isPattern(SEED_RE))),
    },
    ({ regressionCase, seed }) =>
      Effect.gen(function* () {
        expect(collectInfiniteAgentRetryLoopAtoms(REPOSITORY)).toEqual([]);

        const [relPath, forbiddenNeedle] = regressionCase.split("::") as [
          string,
          string,
        ];
        const tmp = mkdtempSync(join(tmpdir(), `lion-inf-pol-${seed}-`));
        try {
          const full = join(tmp, relPath);
          mkdirSync(join(full, ".."), { recursive: true });
          writeFileSync(
            full,
            `// injected regression ${seed}: ${forbiddenNeedle}\n`,
            "utf8"
          );

          const extraAtoms = collectInfiniteAgentRetryLoopAtoms(tmp);
          expect(extraAtoms.length).toBeGreaterThan(0);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({ extraAtoms })
          );
          const hits = violationsOfKind(report, "infinite-agent-retry-loop");
          const matched = hits.find(
            (h) => h.subject === relPath && h.detail.includes(forbiddenNeedle)
          );
          expect(matched).toBeDefined();
          const hint = INFINITE_AGENT_RETRY_LOOP_EXTENSION.formatHint?.({
            detail: matched?.detail ?? "",
            kind: "infinite-agent-retry-loop",
            subject: relPath,
          });
          expect(hint).toContain(relPath);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 12 } }
  );
});
