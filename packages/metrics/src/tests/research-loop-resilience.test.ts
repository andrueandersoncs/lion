import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  loadPersistedOpsAutonomy,
  savePersistedOpsAutonomy,
} from "../hot-reload.ts";
import {
  DEFAULT_AUTO_DRAIN_FAST_FAIL_MS,
  DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
} from "../ops-kernel.ts";
import {
  applyOpsManagedExitCircuitBreaker,
  type ManagedProcRecord,
} from "../ops-server-helpers.ts";
import { readResearchBudget } from "../ops-snapshot-readers.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import {
  computeOpsMergeLandCooldownMs,
  DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS,
  evaluateOpsResearchDispatchGate,
} from "../ops-zero-click-autonomy.ts";
import { collectResearchLoopResilienceAtoms } from "../policy/research-loop-resilience.ts";
import {
  canDispatchManagedResearchLoop,
  formatProcessDiagnosticOutput,
  isResearchAllowanceAllowed,
} from "../research-autonomy-kernel.ts";
import {
  readResearchLedgerSnapshot,
  recordResearchLedgerEntry,
} from "../research-ledger.ts";
import {
  extractLastLedgerTimestampMs,
  type LedgerEntry,
} from "../research-ledger-kernel.ts";
import {
  computeCharterYieldCooldownMs,
  computeYieldBreakerRemainingMs,
  DEFAULT_YIELD_BREAKER_COOLDOWN_MS,
  resolveEffectiveResearchAllowance,
} from "../research-runner-kernel.ts";
import { planOpsScheduledResearchAction } from "../research-watchdog.ts";
import { REPOSITORY } from "../sources.ts";

const smallPosInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500_000 }))
);
const smallNonNegInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }))
);
const nonZeroExitCode = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 127 }))
);
const loopKindArb = Arbitrary.schema(
  Schema.Literals(["worker", "research", "scout", "merge-queue"])
);
const allowanceArb = Arbitrary.schema(
  Schema.Literals([
    "allow",
    "pause_yield_circuit_breaker",
    "pause_daily_cap",
    "pause_weekly_cap",
    "pause_per_run_cap",
  ])
);
const slugCharArb = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "omega"])
);
const diagTextArb = Arbitrary.schema(
  Schema.String.check(Schema.isMaxLength(80))
);

const makeTempRepo = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "lion-res-loop-"));
  mkdirSync(join(dir, "research"), { recursive: true });
  mkdirSync(join(dir, ".cache/research-runner"), { recursive: true });
  return dir;
};

const makeManagedProc = (
  kind: ManagedProcRecord["kind"],
  exitCode: number,
  logLines: readonly string[]
): ManagedProcRecord => ({
  child: null,
  command: `bun run ${kind}`,
  exitCode,
  id: `${kind}-1`,
  kind,
  logLines: [...logLines],
  pid: 4242,
  startedAt: "2026-12-07T22:00:00.000Z",
  status: "exited",
});

const makeLedgerEntry = (
  id: string,
  promoted: boolean,
  recordedAtMs?: number
): LedgerEntry => ({
  branchName: `research/auto/20261207-${id}`,
  channel: "autonomous-execute",
  costCents: 0,
  dateCompact: "20261207",
  domain: "formal_methods",
  id,
  level: "system",
  outcome: promoted ? "promote_to_deep_dive" : "discard_branch",
  promoted,
  ...(recordedAtMs === undefined ? {} : { recordedAtMs }),
  tokens: 1000,
  weekKey: "2026-W50",
});

describe("Mission Control research loop resilience", () => {
  it.prop(
    "half-open yield breaker fails closed before cooldown/clock-skew/unknown-ts and self-recovers after cooldownMs",
    {
      allowance: allowanceArb,
      cooldownMs: smallPosInt,
      deltaMs: Arbitrary.schema(
        Schema.Int.check(
          Schema.isBetween({ minimum: -50_000, maximum: 600_000 })
        )
      ),
      lastEntryAtMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_000_000 }))
      ),
    },
    ({ allowance, cooldownMs, deltaMs, lastEntryAtMs }) => {
      const nowMs = lastEntryAtMs + deltaMs;
      const eff = resolveEffectiveResearchAllowance(
        allowance,
        lastEntryAtMs,
        nowMs,
        cooldownMs
      );
      const rem = computeYieldBreakerRemainingMs(
        allowance,
        lastEntryAtMs,
        nowMs,
        cooldownMs
      );

      if (allowance !== "pause_yield_circuit_breaker") {
        expect(eff).toBe(allowance);
        expect(rem).toBe(0);
        return;
      }

      if (lastEntryAtMs <= 0 || nowMs < lastEntryAtMs) {
        expect(eff).toBe("pause_yield_circuit_breaker");
        expect(rem).toBe(cooldownMs);
        return;
      }

      const elapsed = nowMs - lastEntryAtMs;
      if (elapsed >= cooldownMs) {
        expect(eff).toBe("allow");
        expect(rem).toBe(0);
      } else {
        expect(eff).toBe("pause_yield_circuit_breaker");
        expect(rem).toBe(cooldownMs - elapsed);
        expect(rem).toBeGreaterThan(0);
      }
    }
  );

  it.prop(
    "computeCharterYieldCooldownMs defaults omitted (< 0) to 60m, disables on 0, and scales positive minutes",
    {
      cooldownMin: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 240 }))
      ),
    },
    ({ cooldownMin }) => {
      const ms = computeCharterYieldCooldownMs(cooldownMin);
      if (cooldownMin < 0) {
        expect(ms).toBe(DEFAULT_YIELD_BREAKER_COOLDOWN_MS);
      } else if (cooldownMin === 0) {
        expect(ms).toBe(0);
      } else {
        expect(ms).toBe(Math.floor(cooldownMin) * 60_000);
      }
    }
  );

  it.prop(
    "extractLastLedgerTimestampMs prefers trailing recordedAtMs, falls back to positive fileMtimeMs, and returns 0 when empty",
    {
      fileMtimeMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 2_000_000 }))
      ),
      recordedAtMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2_000_000 }))
      ),
    },
    ({ fileMtimeMs, recordedAtMs }) => {
      expect(extractLastLedgerTimestampMs([], fileMtimeMs)).toBe(0);
      const entry = makeLedgerEntry(
        "run-a",
        false,
        recordedAtMs > 0 ? recordedAtMs : undefined
      );
      const expected =
        recordedAtMs > 0 ? recordedAtMs : Math.max(0, fileMtimeMs);
      expect(extractLastLedgerTimestampMs([entry], fileMtimeMs)).toBe(expected);
    }
  );

  it.prop(
    "canDispatchManagedResearchLoop enforces allowance parity, fast-crash cap, and backoff window universally",
    {
      allowance: allowanceArb,
      elapsedMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 400_000 }))
      ),
      fastFailures: smallNonNegInt,
      maxFastFailures: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
      retryCooldownMs: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300_000 }))
      ),
    },
    ({
      allowance,
      elapsedMs,
      fastFailures,
      maxFastFailures,
      retryCooldownMs,
    }) => {
      const allowed = canDispatchManagedResearchLoop(
        allowance,
        fastFailures,
        maxFastFailures,
        elapsedMs,
        retryCooldownMs
      );
      expect(isResearchAllowanceAllowed(allowance)).toBe(allowance === "allow");
      if (allowance !== "allow") {
        expect(allowed).toBe(false);
      } else if (fastFailures >= maxFastFailures) {
        expect(allowed).toBe(false);
      } else if (
        fastFailures > 0 &&
        retryCooldownMs > 0 &&
        elapsedMs < retryCooldownMs
      ) {
        expect(allowed).toBe(false);
      } else {
        expect(allowed).toBe(true);
      }
    }
  );

  it.prop(
    "scheduler-executor parity blocks pending inbox dispatch while yield breaker cools down and resumes half-open after cooldown",
    {
      cooldownMin: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 120 }))
      ),
      leadTag: slugCharArb,
    },
    ({ cooldownMin, leadTag }) => {
      const dir = makeTempRepo();
      try {
        const charter = {
          allowAutoMergeToMain: true,
          budget: {
            circuitBreakerCooldownMin: cooldownMin,
            circuitBreakerMinPromotions: 1,
            circuitBreakerWindow: 3,
          },
          channels: {
            demandPullEnabled: false,
            enabled: ["inbox"],
            limitPerChannel: 5,
          },
          domainWeights: { formal_methods: 1.0 },
          inboxPolicy: {
            alwaysScreenFirst: true,
            inboxPath: "research/inbox.json",
            overrideScoreBonus: 30,
          },
          levelPools: { system: { isolatedPool: true, minWeeklySharePct: 20 } },
          mode: "branch_isolated_auto_land",
          schedule: {
            branchPrefix: "research/auto/",
            digestDir: "research/digests",
            mergeCommand: "bun run merge-queue --drain-all",
            minExplorePct: 25,
          },
          version: 1,
        };
        writeFileSync(
          join(dir, "research/charter.json"),
          JSON.stringify(charter, null, 2),
          "utf8"
        );
        const ledgerPath = join(dir, ".cache/research-runner/ledger.json");
        const baseTs = 1_796_700_000_000;
        recordResearchLedgerEntry(
          ledgerPath,
          makeLedgerEntry(`f1-${leadTag}`, false, baseTs - 2000)
        );
        recordResearchLedgerEntry(
          ledgerPath,
          makeLedgerEntry(`f2-${leadTag}`, false, baseTs - 1000)
        );
        recordResearchLedgerEntry(
          ledgerPath,
          makeLedgerEntry(`f3-${leadTag}`, false, baseTs)
        );

        const snap = readResearchLedgerSnapshot(ledgerPath, "20261207", 3);
        expect(snap.lastEntryAtMs).toBe(baseTs);
        expect(snap.recentPromotions).toEqual([0, 0, 0]);

        const inboxItems = [
          {
            addedAt: "2026-12-07T22:00:00.000Z",
            domain: "formal_methods",
            id: `inbox-${leadTag}`,
            level: "system",
            notes: "",
            status: "queued",
            title: `Queued lead ${leadTag}`,
            url: `https://example.com/${leadTag}`,
          },
        ];

        const duringCooldownMs =
          baseTs + Math.max(1, cooldownMin * 60_000 - 1000);
        const blockedPlan = planOpsScheduledResearchAction({
          budget: {
            dailyCapCents: 0,
            dateCompact: "20261207",
            spentTodayCents: 0,
            spentWeekCents: 0,
            weeklyCapCents: 0,
          },
          inboxItems,
          nowMs: duringCooldownMs,
          repoRoot: dir,
          researchModel: "gemini-4-neon-high",
          researchRunner: "lion",
          runningResearch: 0,
          uncoveredNiches: 5,
        });
        expect(blockedPlan.kind).toBe("none");
        expect(blockedPlan.blockedReason).toBe("pause_yield_circuit_breaker");

        const afterCooldownMs = baseTs + cooldownMin * 60_000 + 1000;
        const halfOpenPlan = planOpsScheduledResearchAction({
          budget: {
            dailyCapCents: 0,
            dateCompact: "20261207",
            spentTodayCents: 0,
            spentWeekCents: 0,
            weeklyCapCents: 0,
          },
          inboxItems,
          nowMs: afterCooldownMs,
          repoRoot: dir,
          researchModel: "gemini-4-neon-high",
          researchRunner: "lion",
          runningResearch: 0,
          uncoveredNiches: 5,
        });
        expect(halfOpenPlan.kind).toBe("research");
        expect(halfOpenPlan.leadId).toBe(`inbox-${leadTag}`);
        expect(halfOpenPlan.args).toContain("--lead-id");

        const budget = readResearchBudget(dir);
        expect(budget.recentPromotions).toEqual([0, 0, 0]);
        expect(typeof budget.yieldBreakerTripped).toBe("boolean");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "applyOpsManagedExitCircuitBreaker tracks fast crashes, trips at threshold, resets on clean exit, and self-recovers across all 4 loop kinds",
    {
      exitCode: nonZeroExitCode,
      kind: loopKindArb,
    },
    ({ exitCode, kind }) => {
      let autonomy = createDefaultOpsUiState().autonomy;
      const t0 = 1_796_700_000_000;
      const crashProc = makeManagedProc(kind, exitCode, [
        "[started] bun run test",
        `fatal error from ${kind} code=${exitCode}`,
        `[exited code=${exitCode}]`,
      ]);

      for (let i = 1; i <= DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES; i += 1) {
        const res = applyOpsManagedExitCircuitBreaker(
          autonomy,
          crashProc,
          500,
          t0 + i * 1000
        );
        autonomy = res.autonomy;
        if (i < DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES) {
          expect(res.toast).toBeUndefined();
        } else {
          expect(res.toast).toBeDefined();
        }
      }

      const tripNow = t0 + DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES * 1000;
      if (kind === "worker") {
        expect(autonomy.autoDrainCircuitTripped).toBe(true);
        expect(autonomy.autoDrainFastFailures).toBe(
          DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
        );
        expect(autonomy.autoDrainLastCrash).toContain(
          `fatal error from ${kind}`
        );
      } else if (kind === "research" || kind === "scout") {
        expect(autonomy.researchCircuitTripped).toBe(true);
        expect(autonomy.researchFastFailures).toBe(
          DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
        );
        expect(autonomy.researchLastCrash).toContain(
          `fatal error from ${kind}`
        );
        expect(
          evaluateOpsResearchDispatchGate(autonomy, "allow", tripNow + 1000)
        ).toBe(false);
        expect(
          evaluateOpsResearchDispatchGate(
            autonomy,
            "allow",
            tripNow + DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS + 1000
          )
        ).toBe(true);
        expect(
          evaluateOpsResearchDispatchGate(
            autonomy,
            "pause_yield_circuit_breaker",
            tripNow + DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS + 1000
          )
        ).toBe(false);
      } else {
        expect(autonomy.mergeCircuitTripped).toBe(true);
        expect(autonomy.mergeFastFailures).toBe(
          DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
        );
        expect(computeOpsMergeLandCooldownMs(autonomy, tripNow + 1000)).toBe(
          -1
        );
        expect(
          computeOpsMergeLandCooldownMs(
            autonomy,
            tripNow + DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS + 1000
          )
        ).toBe(30_000);
      }

      // Clean exit resets streak across all kinds
      const okProc = makeManagedProc(kind, 0, [
        "[started] ok",
        "[exited code=0]",
      ]);
      const resetRes = applyOpsManagedExitCircuitBreaker(
        autonomy,
        okProc,
        DEFAULT_AUTO_DRAIN_FAST_FAIL_MS + 100,
        tripNow + 5000
      );
      if (kind === "worker") {
        expect(resetRes.autonomy.autoDrainFastFailures).toBe(0);
        expect(resetRes.autonomy.autoDrainCircuitTripped).toBe(false);
      } else if (kind === "research" || kind === "scout") {
        expect(resetRes.autonomy.researchFastFailures).toBe(0);
        expect(resetRes.autonomy.researchCircuitTripped).toBe(false);
      } else {
        expect(resetRes.autonomy.mergeFastFailures).toBe(0);
        expect(resetRes.autonomy.mergeCircuitTripped).toBe(false);
      }
    }
  );

  it.prop(
    "hot-reload autonomy persistence round-trips research and merge fast-crash breaker fields",
    {
      mergeFails: smallNonNegInt,
      researchFails: smallNonNegInt,
    },
    ({ mergeFails, researchFails }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-hr-breaker-"));
      try {
        const statePath = join(dir, "state-3040.json");
        const defaults = createDefaultOpsUiState().autonomy;
        const saved = {
          ...defaults,
          lastMergeCrashAtMs: mergeFails > 0 ? 1_796_700_002_000 : 0,
          lastResearchCrashAtMs: researchFails > 0 ? 1_796_700_001_000 : 0,
          mergeCircuitTripped: mergeFails >= 3,
          mergeFastFailures: mergeFails,
          mergeLastCrash: mergeFails > 0 ? "merge failed" : "",
          researchCircuitTripped: researchFails >= 3,
          researchFastFailures: researchFails,
          researchLastCrash: researchFails > 0 ? "research failed" : "",
        };
        savePersistedOpsAutonomy(statePath, saved);
        const loaded = loadPersistedOpsAutonomy(statePath, defaults);
        expect(loaded.researchFastFailures).toBe(researchFails);
        expect(loaded.researchCircuitTripped).toBe(researchFails >= 3);
        expect(loaded.lastResearchCrashAtMs).toBe(saved.lastResearchCrashAtMs);
        expect(loaded.mergeFastFailures).toBe(mergeFails);
        expect(loaded.mergeCircuitTripped).toBe(mergeFails >= 3);
        expect(loaded.lastMergeCrashAtMs).toBe(saved.lastMergeCrashAtMs);
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "formatProcessDiagnosticOutput never swallows non-empty stdout when stderr is empty and bounds output to maxChars",
    {
      fallback: Arbitrary.schema(
        Schema.Literals(["error", "lint error", "failed"])
      ),
      maxChars: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: 200 }))
      ),
      stderr: diagTextArb,
      stdout: diagTextArb,
    },
    ({ fallback, maxChars, stderr, stdout }) => {
      const out = formatProcessDiagnosticOutput(
        stderr,
        stdout,
        fallback,
        maxChars
      );
      const errTrim = stderr.trim();
      const outTrim = stdout.trim();
      expect(out.length).toBeLessThanOrEqual(maxChars);
      if (errTrim.length === 0 && outTrim.length > 0) {
        expect(out).toBe(outTrim.slice(0, maxChars));
        expect(out.length).toBeGreaterThan(0);
      } else if (errTrim.length === 0 && outTrim.length === 0) {
        expect(out).toBe(fallback.slice(0, maxChars));
      } else if (outTrim.length === 0 || errTrim === outTrim) {
        expect(out).toBe(errTrim.slice(0, maxChars));
      } else {
        expect(out).toBe(`${errTrim}\n${outTrim}`.slice(0, maxChars));
      }
    }
  );

  it.prop(
    "modular policy invariant catches raw stderr ?? stdout regressions and passes cleanly on the live repository",
    {
      varName: slugCharArb,
    },
    ({ varName }) => {
      expect(collectResearchLoopResilienceAtoms(REPOSITORY)).toEqual([]);
      const dir = mkdtempSync(join(tmpdir(), "lion-pol-diag-"));
      try {
        mkdirSync(join(dir, "packages/metrics/src"), { recursive: true });
        writeFileSync(
          join(dir, "packages/metrics/src/bad-diag.ts"),
          `export const bad = (${varName}: { stderr?: string; stdout?: string }) => (${varName}.stderr ?? ${varName}.stdout) ?? "err";\n`,
          "utf8"
        );
        const atoms = collectResearchLoopResilienceAtoms(dir);
        const serialized = JSON.stringify(atoms);
        expect(serialized).toContain("swallowed-stdout-diagnostic");
        expect(serialized).toContain("packages/metrics/src/bad-diag.ts");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 5 } }
  );

  it.prop(
    "Mission Control Researchers tab surfaces read-only yield breaker and crash backoff alerts and verifies all 8 new formal/TLA+ proofs",
    {
      retryMin: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))
      ),
    },
    ({ retryMin }) => {
      const checks = runOpsFormalVerification(REPOSITORY, false);
      const loopChecks = checks.filter(
        (c) =>
          c.name.startsWith("res_loop:") ||
          c.name.startsWith("tla:research_loop_breaker") ||
          c.name.startsWith("tla:research_split_brain_loop") ||
          c.name.startsWith("tla:research_yield_breaker")
      );
      expect(loopChecks.length).toBe(8);
      for (const chk of loopChecks) {
        expect(chk.holds).toBe(true);
        expect(chk.valid).toBe(true);
      }

      const baseUi = createDefaultOpsUiState();
      const ui = buildOpsDashboardUi(
        {
          boardPosts: [],
          branches: {
            researchBranches: [],
            workerBranchDetails: [],
            workerBranches: [],
          },
          budget: {
            allowance: "pause_yield_circuit_breaker",
            dailyCapCents: 0,
            dateCompact: "20261207",
            recentPromotions: [0, 0, 0],
            runsToday: 2,
            runsWeek: 3,
            spentTodayCents: 0,
            spentWeekCents: 0,
            weeklyCapCents: 0,
            yieldBreakerRetryInMs: retryMin * 60_000,
            yieldBreakerTripped: true,
          },
          claimableCount: 0,
          frictionEvents: [],
          frontier: {
            coveredNiches: 10,
            domains: [],
            levels: [],
            rows: [],
            totalNiches: 54,
            uncoveredNiches: 44,
          },
          inboxItems: [],
          liveWorkers: [],
          mergeItems: [],
          milestones: [],
          pendingChildApprovals: [],
          processes: [],
          researchRuns: [],
          roadmap: [],
          roadmapLoaded: true,
          scopeLocks: [],
          scoutLeads: [],
          stalledTasks: [],
          storePath: "",
          tasks: [],
          telemetry: [],
          updatedAt: "2026-12-07T22:00:00.000Z",
          verificationGates: [],
          workBriefs: [],
          workerRuns: [],
        },
        {
          ...baseUi,
          activeTab: "researchers",
          autonomy: {
            ...baseUi.autonomy,
            researchCircuitTripped: true,
            researchFastFailures: 3,
            researchLastCrash: "pause_yield_circuit_breaker",
          },
        },
        checks,
        REPOSITORY
      );
      const rendered = JSON.stringify(ui);
      expect(rendered).toContain("ops-res-yield-breaker-alert");
      expect(rendered).toContain("ops-res-crash-backoff-alert");
      expect(rendered).toContain(`${retryMin} min`);
      expect(rendered).toContain("ops-metric-runs-today");
      expect(rendered).toContain("ops-metric-runs-week");
      expect(rendered).not.toContain("Daily Deep Dives");
      expect(rendered).not.toContain("Weekly Deep Dives");
      expect(rendered).not.toContain("ops-prog-day");
      expect(rendered).not.toContain("ops-prog-week");
    },
    { arbitrary: { runs: 3 } }
  );
});
