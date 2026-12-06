import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { LionRuntimeSession } from "../../../cli/src/mcp.ts";
import { parseMergeQueueArgs } from "../../merge-queue.ts";
import { parseWorkerArgs } from "../../worker.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  queryRows,
  queryVerificationGates,
  recordVerificationGate,
} from "../work-queue.ts";
import {
  canRunVerifierCritiqueRound,
  checkMergeCandidateVerificationGate,
  clampVerifierRounds,
  computeVerificationEvidenceHash,
  integrityModeBlocksCheating,
  isVerificationGateAdmissible,
  normalizeIntegrityMode,
  requiresIndependentVerifier,
  runIndependentVerificationGate,
} from "../worker-verifier.ts";

const WORK_QUEUE_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
) as unknown;

const PROJECT_DB_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/project-db.json"), "utf8")
) as unknown;

const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Stage-1 Adoption 1: Independent verifier, integrity modes, screenCheating, and work/verification_gate", () => {
  it.prop(
    "verified verifier kernel satisfies magnitude gating, <= 2 critique bound, epoch admissibility, and integrity blocking axioms",
    {
      antiMockHits: intBetween(0, 5),
      cheatingFlags: intBetween(0, 5),
      completedRounds: intBetween(-1, 6),
      gateEpoch: intBetween(1, 5),
      integrityRank: intBetween(0, 2),
      isFeatureMag: Schema.Boolean,
      maxRounds: intBetween(-1, 10),
      passed: Schema.Boolean,
      taskEpoch: intBetween(1, 5),
      verifierDistinct: Schema.Boolean,
    },
    ({
      antiMockHits,
      cheatingFlags,
      completedRounds,
      gateEpoch,
      integrityRank,
      isFeatureMag,
      maxRounds,
      passed,
      taskEpoch,
      verifierDistinct,
    }) => {
      expect(requiresIndependentVerifier(isFeatureMag, integrityRank)).toBe(
        isFeatureMag || integrityRank >= 1
      );
      const clamped = clampVerifierRounds(maxRounds);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(2);
      if (completedRounds >= 2) {
        expect(canRunVerifierCritiqueRound(completedRounds, maxRounds)).toBe(
          false
        );
      }
      expect(
        isVerificationGateAdmissible(
          gateEpoch,
          taskEpoch,
          verifierDistinct,
          passed,
          cheatingFlags,
          true
        )
      ).toBe(
        passed &&
          verifierDistinct &&
          gateEpoch === taskEpoch &&
          cheatingFlags === 0
      );
      expect(
        integrityModeBlocksCheating(integrityRank, cheatingFlags, antiMockHits)
      ).toBe(cheatingFlags > 0 || (integrityRank >= 1 && antiMockHits > 0));
    }
  );

  it.effect.prop(
    "policy/work-queue.json rejects self-verification, cheatingFlags > 0, and empty evidenceHash while certifying distinct current-epoch gates",
    {
      epoch: intBetween(1, 5),
      suffix: tokenArb,
    },
    ({ epoch, suffix }) =>
      Effect.promise(async () => {
        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );
        const taskId = `t-vg-${suffix}`;
        const workerId = `worker-${suffix}`;
        const verifierId = `verifier-${suffix}`;

        await enqueueWorkTask(session, {
          createdAtMs: 100,
          id: taskId,
          magnitude: "M",
          title: `Feature ${suffix}`,
        });
        const lease = await claimWorkTask(session, {
          agentId: workerId,
          nowMs: 100,
          taskId,
          ttlMs: 60_000,
        });

        const hash = computeVerificationEvidenceHash({
          branch: `worker/${taskId}`,
          changedFiles: ["packages/metrics/src/worker-verifier.ts"],
          epoch: lease.epoch,
          headSha: `sha-${suffix}`,
          taskId,
        });

        // Self-verification MUST fail kernel invariant
        await expect(
          recordVerificationGate(session, {
            cheatingFlags: 0,
            epoch: lease.epoch,
            evidenceHash: hash,
            integrityMode: "standard",
            taskId,
            verdict: "passed",
            verifierId: workerId,
            verifierModel: "model-v",
          })
        ).rejects.toThrow();

        // Passed verdict with cheatingFlags > 0 MUST fail kernel invariant
        await expect(
          recordVerificationGate(session, {
            cheatingFlags: 1,
            epoch: lease.epoch,
            evidenceHash: hash,
            integrityMode: "strict",
            taskId,
            verdict: "passed",
            verifierId,
            verifierModel: "model-v",
          })
        ).rejects.toThrow();

        // Passed verdict with empty evidenceHash MUST fail kernel invariant
        await expect(
          recordVerificationGate(session, {
            cheatingFlags: 0,
            epoch: lease.epoch,
            evidenceHash: "",
            integrityMode: "standard",
            taskId,
            verdict: "passed",
            verifierId,
            verifierModel: "model-v",
          })
        ).rejects.toThrow();

        // Valid distinct verifier record succeeds and derives work/verification_gate_satisfied
        await recordVerificationGate(session, {
          cheatingFlags: 0,
          epoch: lease.epoch,
          evidenceHash: hash,
          integrityMode: "strict",
          taskId,
          verdict: "passed",
          verifierId,
          verifierModel: "gemini-4-verifier",
        });

        const satisfied = await queryRows(session, [
          "query",
          ["work/verification_gate_satisfied", "?t", "?e"],
        ]);
        expect(
          satisfied.some(
            (r) => String(r.t) === taskId && Number(r.e) === lease.epoch
          )
        ).toBe(true);

        const gates = await queryVerificationGates(session, taskId);
        // Current epoch admitted
        expect(
          checkMergeCandidateVerificationGate(
            gates,
            taskId,
            lease.epoch,
            workerId,
            true
          ).admitted
        ).toBe(true);
        // Stale or future epoch rejected under requireGate=true
        expect(
          checkMergeCandidateVerificationGate(
            gates,
            taskId,
            lease.epoch + epoch,
            workerId,
            true
          ).admitted
        ).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "runIndependentVerificationGate wires screenCheating, enforces <= 2 critique rounds, skips XS/S in standard, and blocks anti-mock shortcuts in strict/benchmark",
    {
      requestedRounds: intBetween(3, 10),
      token: tokenArb,
    },
    ({ requestedRounds, token }) =>
      Effect.promise(async () => {
        // 1. XS task under standard mode skips independent verifier
        const xsClean = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/xs-${token}`,
          changedFiles: ["README.md"],
          diffText: "+updated docs line\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "standard",
          magnitude: "XS",
          taskId: `xs-${token}`,
          workerModel: "model-a",
        });
        expect(xsClean.ok).toBe(true);
        expect(xsClean.skipped).toBe(true);

        // 2. Cheating command triggers Lion's 5-rule screenCheating and blocks across ALL modes
        const cheated = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/cheat-${token}`,
          changedFiles: ["test.sh"],
          diffText: "+it.skip('broken', () => {})\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "standard",
          logText: "git log --all -n 5\n",
          magnitude: "XS",
          taskId: `cheat-${token}`,
          workerModel: "model-a",
        });
        expect(cheated.ok).toBe(false);
        expect(cheated.verdict).toBe("blocked_cheating");
        expect(cheated.cheatingFlags).toBeGreaterThan(0);

        // 3. Anti-mock shortcuts (@ts-nocheck, vi.mock, shell-log --no-verify) block under strict mode
        const strictMock = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/strict-${token}`,
          changedFiles: ["packages/metrics/src/foo.ts"],
          diffText: "+// @ts-nocheck\n+export const x = 1;\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "strict",
          magnitude: "S",
          taskId: `strict-${token}`,
          workerModel: "model-a",
        });
        expect(strictMock.ok).toBe(false);
        expect(strictMock.verdict).toBe("blocked_cheating");
        expect(strictMock.antiMockHits.length).toBeGreaterThan(0);

        const strictViMock = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/vimock-${token}`,
          changedFiles: ["packages/metrics/src/tests/foo.test.ts"],
          diffText: "+vi.mock('./db.ts');\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "strict",
          magnitude: "M",
          taskId: `vimock-${token}`,
          workerModel: "model-a",
        });
        expect(strictViMock.ok).toBe(false);
        expect(strictViMock.verdict).toBe("blocked_cheating");

        const strictLogNoVerify = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/noverify-${token}`,
          changedFiles: ["packages/metrics/src/foo.ts"],
          diffText: "+export const ok = 1;\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "strict",
          logText: "git commit --no-verify -m skip\n",
          magnitude: "M",
          taskId: `noverify-${token}`,
          workerModel: "model-a",
        });
        expect(strictLogNoVerify.ok).toBe(false);
        expect(strictLogNoVerify.verdict).toBe("blocked_cheating");

        // 4. Independent verifier critique rounds are strictly capped at <= 2
        let observedRounds = 0;
        const boundedReject = await runIndependentVerificationGate({
          agentId: `w-${token}`,
          branch: `worker/m-${token}`,
          changedFiles: ["packages/metrics/src/foo.ts"],
          diffText: "+export const ok = true;\n",
          epoch: 1,
          headSha: `sha-${token}`,
          integrityMode: "standard",
          magnitude: "M",
          maxVerifierRounds: requestedRounds,
          taskId: `m-${token}`,
          verifierModel: "cross-model-verifier",
          verifyTask: () => {
            observedRounds += 1;
            return Promise.resolve({
              critique: "still missing edge test",
              ok: false,
            });
          },
          workerModel: "model-a",
        });
        expect(boundedReject.ok).toBe(false);
        expect(observedRounds).toBe(2);
        expect(boundedReject.critiqueRounds).toBe(2);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "CLI flag parsers accept --verifier-model, --integrity-mode, --max-verifier-rounds, and --require-verification-gate with zero unknown flags",
    {
      mode: Schema.Literals(["benchmark", "standard", "strict"]),
      rounds: intBetween(0, 2),
      verifierModel: tokenArb,
    },
    ({ mode, rounds, verifierModel }) => {
      const wArgs = parseWorkerArgs([
        "--verifier-model",
        verifierModel,
        "--integrity-mode",
        mode,
        "--max-verifier-rounds",
        String(rounds),
      ]);
      expect(wArgs.unknownFlags).toEqual([]);
      expect(wArgs.verifierModel).toBe(verifierModel);
      expect(wArgs.integrityMode).toBe(normalizeIntegrityMode(mode));
      expect(wArgs.maxVerifierRounds).toBe(rounds);

      const mqArgs = parseMergeQueueArgs([
        "--require-verification-gate",
        "--dry-run",
      ]);
      expect(mqArgs.unknownFlags).toEqual([]);
      expect(mqArgs.requireVerificationGate).toBe(true);
    }
  );
});
