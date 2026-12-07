import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  auditWorkerAutonomyGuards,
  collectWorkerAutonomyGuardAtoms,
  formatWorkerAutonomyGuardHint,
} from "../policy/worker-autonomy-guards.ts";
import { evaluateRepoPolicy } from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  emptyFacts,
  policyProgram,
  violationsOfKind,
} from "./policy-test-helpers.ts";

const SEED_RE = /^[a-z]{3,8}$/;

const targetFileArb = Arbitrary.schema(
  Schema.Literals([
    "packages/core/src/logic/journal.ts",
    "packages/metrics/src/queue-cli.ts",
    "packages/metrics/src/mcp-repo.ts",
    "packages/metrics/src/worker-cli.ts",
    "packages/metrics/src/worker-cli-helpers.ts",
    "packages/metrics/src/work-queue.ts",
    "packages/metrics/src/merge-queue.ts",
    "packages/metrics/src/merge-queue-cli.ts",
    "packages/metrics/src/ops-server.ts",
    "packages/metrics/src/ops-server-helpers.ts",
    "packages/metrics/src/hot-reload.ts",
    "packages/metrics/src/research-runner.ts",
    "policy/generated-artifacts.json",
  ])
);

describe("worker-autonomy-guards modular policy invariant", () => {
  it.effect.prop(
    "passes with zero violations on live repo and fails closed whenever any autonomy resilience guard regresses",
    {
      brokenFile: targetFileArb,
      seed: Arbitrary.schema(Schema.String.check(Schema.isPattern(SEED_RE))),
    },
    ({ brokenFile, seed }) =>
      Effect.gen(function* () {
        // Live repo must satisfy every worker-autonomy guard with 0 findings.
        expect(auditWorkerAutonomyGuards(REPOSITORY)).toEqual([]);

        const tmp = mkdtempSync(join(tmpdir(), `lion-wag-pol-${seed}-`));
        try {
          const full = join(tmp, brokenFile);
          mkdirSync(join(full, ".."), { recursive: true });
          writeFileSync(
            full,
            `// intentionally missing guards ${seed}\n`,
            "utf8"
          );

          const findings = auditWorkerAutonomyGuards(tmp);
          expect(findings.length).toBe(1);
          expect(findings[0]?.subject).toBe(brokenFile);

          const extraAtoms = collectWorkerAutonomyGuardAtoms(tmp);
          expect(extraAtoms.length).toBe(1);

          const lion = yield* load(join(REPOSITORY, CORE));
          const report = yield* evaluateRepoPolicy(
            lion,
            policyProgram,
            emptyFacts({ extraAtoms })
          );
          const hits = violationsOfKind(
            report,
            "worker-autonomy-guard-violation"
          );
          expect(hits.length).toBe(1);
          expect(hits[0]?.subject).toBe(brokenFile);
          expect(
            formatWorkerAutonomyGuardHint({
              detail: hits[0]?.detail ?? "",
              kind: "worker-autonomy-guard-violation",
              subject: brokenFile,
            })
          ).toContain(brokenFile);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 18 } }
  );

  it.prop(
    "forbids reintroducing hardcoded relation-subset WAL schema probe hasInitializedProjectSchema in mcp-repo.ts",
    {
      seed: Arbitrary.schema(Schema.String.check(Schema.isPattern(SEED_RE))),
    },
    ({ seed }) => {
      const tmp = mkdtempSync(join(tmpdir(), `lion-wal-forbid-${seed}-`));
      try {
        const full = join(tmp, "packages/metrics/src/mcp-repo.ts");
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(
          full,
          `// ${seed}\nconst LION_WORKER_ID = 1; const compactEvery = 1; const hasMissingSchemaRelations = 1; const filterNewSchemaForms = 1; const hasInitializedProjectSchema = 1;\n`,
          "utf8"
        );
        const findings = auditWorkerAutonomyGuards(tmp);
        expect(findings.length).toBe(1);
        expect(findings[0]?.detail).toContain("hasInitializedProjectSchema");
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "flags ops-server hot-reload starvation ordering and scheduled-research double-spawn regressions",
    {
      seed: Arbitrary.schema(Schema.String.check(Schema.isPattern(SEED_RE))),
    },
    ({ seed }) => {
      const tmp = mkdtempSync(join(tmpdir(), `lion-ops-struct-${seed}-`));
      try {
        const full = join(tmp, "packages/metrics/src/ops-server.ts");
        mkdirSync(join(full, ".."), { recursive: true });
        writeFileSync(
          full,
          [
            `// ${seed}`,
            "const keep = [reconcileMergeQueueInRepo, isExternalMergeQueueLockActive, shouldAutoDrainWorkers, computeAutoDrainSlots, shouldPauseConductorSpawnsForHotReload, shouldTripAutoDrainCircuitBreaker];",
            "const maybeTriggerScheduledResearch = () => { spawnManaged('research', []); spawnManaged('scout', []); };",
            "const maybeAutoDrainWorkers = () => false;",
            "const runBackgroundTick = async () => { maybeAutoDrainWorkers(); evaluateOpsHotReloadTick(); };",
          ].join("\n"),
          "utf8"
        );
        const findings = auditWorkerAutonomyGuards(tmp);
        expect(findings.length).toBe(2);
        expect(
          findings.some((f) => f.detail.includes("evaluateOpsHotReloadTick"))
        ).toBe(true);
        expect(findings.some((f) => f.detail.includes("spawnManaged"))).toBe(
          true
        );
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 10 } }
  );
});
