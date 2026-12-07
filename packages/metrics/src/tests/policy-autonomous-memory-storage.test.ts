import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { load } from "../lion.ts";
import {
  autonomousMemoryStorageExtension,
  collectAutonomousMemoryStorageFindings,
} from "../policy/autonomous-memory-storage.ts";
import {
  evaluateRepoPolicy,
  formatPolicyHint,
  loadPolicyProgram,
  type RepoFacts,
} from "../policy.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { emptyFacts } from "./policy-test-helpers.ts";

const boolSchema = Schema.Boolean;

describe("modular policy extension: autonomous-memory-storage", () => {
  it.effect.prop(
    "detects reintroduction of pending manual-approval gating, missing ops-server reconciliation, or missing Autonomous Trace Memory UI",
    [boolSchema, boolSchema, boolSchema],
    ([injectPendingGate, dropServerHook, dropUiTitle]) =>
      Effect.gen(function* () {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-pol-auto-mem-"));
        try {
          mkdirSync(join(tmpRoot, "packages/metrics/src"), { recursive: true });
          mkdirSync(join(tmpRoot, "packages/metrics/ops"), { recursive: true });

          const loopCode = [
            "export const buildAutoDistilledWorkerMemoryProgram = () => {",
            "  void shouldAutoStoreWorkerProcedure;",
            "  void shouldAutoStoreContrastiveProcedure;",
            "  void classifyPendingMemoryProposalAction;",
            "  void shouldAutoDemoteNoisyGuardrail;",
            "  void reconcileAutonomousTraceMemoriesOnSession;",
            injectPendingGate
              ? '  forms.push(["fact", ["curation_proposal", "p", "k", "procedural_memory", {}, 0, "pending", false]]);'
              : '  forms.push(["fact", ["procedural_memory", "m", "host_attested"]]);',
            "};",
            "export const curateOpsProposalOnSession = async () => 'ok';",
          ].join("\n");

          const srvCode = dropServerHook
            ? "const runBackgroundTick = async () => {};"
            : "const runBackgroundTick = async () => { await reconcileOpsAutonomousMemoriesOnStore(repoRoot, storePath, latestSnap); };";

          const appCode = dropUiTitle
            ? '{"title": "Trace Memory & Proposals"}'
            : '{"title": "Autonomous Trace Memory", "note": "Automatic storage active"}';

          writeFileSync(
            join(tmpRoot, "packages/metrics/src/worker-memory-loop.ts"),
            loopCode
          );
          writeFileSync(
            join(tmpRoot, "packages/metrics/src/ops-server.ts"),
            srvCode
          );
          writeFileSync(
            join(tmpRoot, "packages/metrics/ops/app.lion.json"),
            appCode
          );

          const findings = collectAutonomousMemoryStorageFindings(tmpRoot);
          const expectedCount =
            (injectPendingGate ? 1 : 0) +
            (dropServerHook ? 1 : 0) +
            (dropUiTitle ? 2 : 0);
          expect(findings.length).toBe(expectedCount);

          const lion = yield* load(join(REPOSITORY, CORE));
          const program = loadPolicyProgram(REPOSITORY);
          const atoms = autonomousMemoryStorageExtension.collectAtoms(
            tmpRoot,
            []
          );
          const facts: RepoFacts = {
            ...emptyFacts(),
            extraAtoms: atoms,
          };
          const evalResult = yield* evaluateRepoPolicy(lion, program, facts);
          const matching = evalResult.violations.filter(
            (v) => v.kind === "autonomous-memory-storage-violation"
          );
          expect(matching.length).toBe(expectedCount);
          for (const v of matching) {
            expect(formatPolicyHint(v)).toContain(
              "autonomous-memory-storage.json"
            );
          }
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it("passes cleanly on the real repository", () => {
    expect(collectAutonomousMemoryStorageFindings(REPOSITORY)).toEqual([]);
  });
});
