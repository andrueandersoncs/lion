import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { decideOpsScheduledResearchSpawn } from "../ops-conductor.ts";
import {
  shouldAutoHarvestResearchInbox,
  shouldTriggerScheduledResearch,
} from "../ops-kernel.ts";
import { runOpsQueueAndInboxActions } from "../ops-server-helpers.ts";
import { readResearchInbox } from "../ops-snapshot-readers.ts";
import {
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { shouldAutoDispatchInboxResearch } from "../ops-zero-click-autonomy.ts";
import { collectResearchAutonomyPipelineAtoms } from "../policy/research-autonomy-pipeline.ts";
import {
  classifyResearchRunLiveness,
  DEFAULT_HARVEST_FRESHNESS_MS,
  DEFAULT_RESEARCH_STALE_TIMEOUT_MS,
  inboxStatusFromTerminalPhase,
  isInboxLeadPendingResearch,
  isResearchHarvestStale,
  isTerminalResearchPhase,
  selectScheduledResearchAction,
  shouldPruneOrphanResearchWorktree,
  shouldRefreshResearchHarvest,
} from "../research-autonomy-kernel.ts";
import { executeAutonomousResearchLead } from "../research-execute.ts";
import {
  defaultResearchLedgerPath,
  loadResearchLedger,
  recordResearchLedgerEntry,
} from "../research-ledger.ts";
import { loadResearchCharter } from "../research-runner.ts";
import { evaluateRunnerCycleAllowance } from "../research-runner-kernel.ts";
import { loadFrontierLocalData } from "../research-scout.ts";
import { resolveSharedResearchRunsDir } from "../research-self-review.ts";
import {
  planOpsScheduledResearchAction,
  reconcileZombieResearchRuns,
} from "../research-watchdog.ts";
import { REPOSITORY } from "../sources.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{4,10}$/))
);

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const writeMinimalCharter = (repoDir: string): void => {
  mkdirSync(join(repoDir, "research"), { recursive: true });
  writeFileSync(
    join(repoDir, "research/charter.json"),
    JSON.stringify(
      {
        allowAutoMergeToMain: true,
        autoPromoteToQueue: false,
        budget: {
          circuitBreakerMinPromotions: 1,
          circuitBreakerWindow: 3,
        },
        channels: {
          demandPullEnabled: false,
          enabled: ["inbox"],
          limitPerChannel: 5,
        },
        domainWeights: { pl_compilers: 1 },
        inboxPolicy: {
          alwaysScreenFirst: true,
          inboxPath: "research/inbox.json",
          overrideScoreBonus: 30,
        },
        levelPools: { system: { isolatedPool: true, minWeeklySharePct: 10 } },
        mode: "branch_isolated_auto_land",
        schedule: {
          branchPrefix: "research/auto/",
          digestDir: "research/digests",
          mergeCommand: "bun run merge-queue --drain-all",
          minExplorePct: 25,
        },
        version: 1,
      },
      null,
      2
    ),
    "utf8"
  );
};

describe("Autonomous Research Pipeline Kernel, Scheduler, Watchdog & Proofs", () => {
  it.prop(
    "verified research-autonomy-kernel enforces freshness-bounded scheduling, disjoint inbox states, zombie liveness, and uncapped autonomous execution (zero USD or daily/weekly deep-dive caps)",
    {
      ageMs: intRange(-1000, 30_000_000),
      dSpent: intRange(0, 50_000),
      hasBranch: Schema.Boolean,
      hasRun: Schema.Boolean,
      isTerm: Schema.Boolean,
      leads: intRange(0, 10),
      minAge: intRange(-5, 1000),
      pending: intRange(0, 3),
      phase: Schema.Literals([
        "queued",
        "queued_merge",
        "merged",
        "landed",
        "staged",
        "retrying",
        "verify",
      ]),
      pid: intRange(-1, 50_000),
      pidAlive: Schema.Boolean,
      running: intRange(0, 2),
      status: Schema.Literals([
        "",
        "pending",
        "queued",
        "retrying",
        "running",
        "queued_merge",
        "staged",
        "merged",
        "landed",
      ]),
      uncov: intRange(0, 20),
      wSpent: intRange(0, 500_000),
    },
    ({
      ageMs,
      dSpent,
      hasBranch,
      hasRun,
      isTerm,
      leads,
      minAge,
      pending,
      phase,
      pid,
      pidAlive,
      running,
      status,
      uncov,
      wSpent,
    }) => {
      const freshMs = DEFAULT_HARVEST_FRESHNESS_MS;
      const stale = isResearchHarvestStale(ageMs, freshMs);
      expect(stale).toBe(ageMs < 0 || ageMs >= freshMs);

      const refresh = shouldRefreshResearchHarvest(
        pending,
        uncov,
        running,
        ageMs,
        freshMs
      );
      expect(refresh).toBe(pending <= 0 && uncov > 0 && running <= 0 && stale);

      const action = selectScheduledResearchAction(
        pending,
        uncov,
        running,
        ageMs,
        freshMs,
        leads
      );
      let expectedAction: "execute" | "none" | "scout" = "none";
      if (running <= 0) {
        if (pending > 0) {
          expectedAction = "execute";
        } else if (refresh) {
          expectedAction = "scout";
        } else if (leads > 0) {
          expectedAction = "execute";
        }
      }
      expect(action).toBe(expectedAction);

      // Fresh harvest never deadlocks in scout-only mode when leads remain (zero daily/weekly cap blocking).
      if (
        pending === 0 &&
        uncov > 0 &&
        running === 0 &&
        ageMs >= 0 &&
        ageMs < freshMs &&
        leads > 0
      ) {
        expect(action).toBe("execute");
      }

      // Subscription uncapped mode (0 daily/weekly USD caps) never blocks on spend
      expect(
        shouldTriggerScheduledResearch(60, 0, dSpent, 0, wSpent, 0, 3_600_000)
      ).toBe(true);
      expect(
        shouldAutoHarvestResearchInbox(0, 5, 0, dSpent, 0, wSpent, 0)
      ).toBe(true);
      expect(shouldAutoDispatchInboxResearch(1, 0, dSpent, 0, wSpent, 0)).toBe(
        true
      );
      expect(
        evaluateRunnerCycleAllowance(5000, 0, dSpent, 0, wSpent, 0, [1], 3, 1)
      ).toBe("allow");

      const expectedPending =
        status === "" ||
        status === "pending" ||
        status === "retrying" ||
        (status === "queued" && !hasBranch && !hasRun);
      expect(isInboxLeadPendingResearch(status, hasBranch, hasRun)).toBe(
        expectedPending
      );

      const mappedTerminal = inboxStatusFromTerminalPhase(phase);
      if (phase === "retrying" || phase === "verify") {
        expect(mappedTerminal).toBe("retrying");
        expect(isInboxLeadPendingResearch(mappedTerminal, false, false)).toBe(
          true
        );
        expect(isTerminalResearchPhase(mappedTerminal)).toBe(false);
      } else {
        expect(isInboxLeadPendingResearch(mappedTerminal, false, false)).toBe(
          false
        );
        if (phase === "queued") {
          expect(mappedTerminal).toBe("queued_merge");
        }
        expect(isTerminalResearchPhase(mappedTerminal)).toBe(true);
      }
      expect(isTerminalResearchPhase("verify")).toBe(false);

      const liveness = classifyResearchRunLiveness(
        isTerm,
        pid,
        pidAlive,
        Math.max(0, ageMs),
        DEFAULT_RESEARCH_STALE_TIMEOUT_MS
      );
      if (isTerm) {
        expect(liveness).toBe("terminal");
      } else if (pid > 0) {
        expect(liveness).toBe(pidAlive ? "alive" : "zombie");
      } else {
        expect(liveness).toBe(
          Math.max(0, ageMs) >= DEFAULT_RESEARCH_STALE_TIMEOUT_MS
            ? "zombie"
            : "alive"
        );
      }

      expect(
        shouldPruneOrphanResearchWorktree(true, pidAlive, ageMs, minAge)
      ).toBe(!pidAlive && minAge >= 0 && ageMs >= minAge);
    },
    { arbitrary: { runs: 100 } }
  );

  it.effect.prop(
    "empty-inbox scheduler refreshes once on stale harvest, ingests latest-harvest.json into loadFrontierLocalData, and continues executing without daily/weekly deep-dive caps",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-res-flow-${slug}-`));
        try {
          writeMinimalCharter(tmp);
          const nowMs = Date.now();
          const budget = {
            dailyCapCents: 0,
            dateCompact: "20261207",
            spentTodayCents: 0,
            spentWeekCents: 0,
            weeklyCapCents: 0,
          };

          // 1. Stale/missing harvest with empty inbox & uncovered frontier -> scout
          const p1 = planOpsScheduledResearchAction({
            budget,
            inboxItems: [],
            nowMs,
            repoRoot: tmp,
            researchModel: "gemini-4-neon-high",
            researchRunner: "lion",
            runningResearch: 0,
            uncoveredNiches: 12,
          });
          expect(p1.kind).toBe("scout");
          expect(p1.needsHarvest).toBe(true);

          // 2. Scout writes fresh latest-harvest.json -> loadFrontierLocalData ingests it AND planner advances to execute
          const harvestUrl = `https://example.org/papers/${slug}`;
          mkdirSync(join(tmp, ".cache/research-scout"), { recursive: true });
          writeFileSync(
            join(tmp, ".cache/research-scout/latest-harvest.json"),
            JSON.stringify(
              {
                harvestedAt: new Date(nowMs - 5000).toISOString(),
                leads: [
                  {
                    channel: "arxiv",
                    domain: "pl_compilers",
                    id: `arxiv-${slug}`,
                    level: "system",
                    leverageScore: 0.8,
                    noveltyScore: 0.85,
                    outOfModelMass: 0.4,
                    summary: "Fresh harvested lead",
                    title: `Paper ${slug}`,
                    url: harvestUrl,
                  },
                ],
                skippedDuplicates: 0,
              },
              null,
              2
            ),
            "utf8"
          );

          const local = loadFrontierLocalData(tmp);
          expect(local.leads.some((l) => l.url === harvestUrl)).toBe(true);

          const p2 = planOpsScheduledResearchAction({
            budget,
            inboxItems: [],
            nowMs,
            repoRoot: tmp,
            researchModel: "gemini-4-neon-high",
            researchRunner: "lion",
            runningResearch: 0,
            uncoveredNiches: 12,
          });
          expect(p2.kind).toBe("research");
          expect(p2.needsHarvest).toBe(false);
          expect(p2.args).toContain("packages/metrics/research-runner.ts");
          expect(p2.args).toContain("execute");

          // 3. Even after 5 deep dives today, autonomous research continues uncapped (zero daily/weekly cap)
          const ledgerPath = defaultResearchLedgerPath(tmp);
          for (let i = 1; i <= 5; i += 1) {
            recordResearchLedgerEntry(
              ledgerPath,
              {
                branchName: `research/auto/20261207-${slug}-${i}`,
                channel: "autonomous-execute",
                costCents: 200,
                dateCompact: "20261207",
                domain: "pl_compilers",
                id: `20261207-${slug}-${i}`,
                level: "system",
                outcome: "promote_to_deep_dive",
                promoted: true,
                weekKey: "2026-W49",
              },
              500
            );
          }
          const p3 = planOpsScheduledResearchAction({
            budget: { ...budget, spentTodayCents: 1000 },
            inboxItems: [],
            nowMs,
            repoRoot: tmp,
            researchModel: "gemini-4-neon-high",
            researchRunner: "lion",
            runningResearch: 0,
            uncoveredNiches: 12,
          });
          expect(p3.kind).toBe("research");
          expect(p3.dailyDeepDivesToday).toBe(5);

          // 4. Adding an inbox lead writes status "pending" and immediately dispatches with --lead-id
          const defaults = createDefaultOpsUiState();
          const addRes = await runOpsQueueAndInboxActions(
            {
              drafts: {
                ...defaults.drafts,
                inboxDomain: "formal_methods",
                inboxLevel: "paradigm",
                inboxNotes: `Focus on ${slug}`,
                inboxRelatedUrls: `https://example.org/companion/${slug}`,
                inboxTitle: `Lead ${slug}`,
                inboxUrl: `https://example.org/lead/${slug}`,
              },
              repoRoot: tmp,
              storePath: undefined,
            },
            "add-inbox-lead",
            {}
          );
          expect(addRes?.message).toContain(`Lead ${slug}`);
          // Runtime additions never create or dirty git-tracked research/inbox.json
          expect(existsSync(join(tmp, "research/inbox.json"))).toBe(false);
          const inboxItemsAfterAdd = readResearchInbox(tmp);
          const added = inboxItemsAfterAdd[0];
          expect(added?.status).toBe("pending");

          const p4 = planOpsScheduledResearchAction({
            budget: { ...budget, spentTodayCents: 400 },
            inboxItems: [
              {
                addedAt: new Date(nowMs).toISOString(),
                domain: "formal_methods",
                id: added?.id ?? "inbox-1",
                level: "paradigm",
                notes: `Focus on ${slug}`,
                status: "pending",
                title: `Lead ${slug}`,
                url: `https://example.org/lead/${slug}`,
              },
            ],
            nowMs,
            repoRoot: tmp,
            researchModel: "gemini-4-neon-high",
            researchRunner: "lion",
            runningResearch: 0,
            uncoveredNiches: 12,
          });
          expect(p4.kind).toBe("research");
          expect(p4.leadId).toBe(added?.id);
          expect(p4.args).toContain("--lead-id");
          expect(p4.args).toContain(added?.id ?? "");

          // Finished merge-queued lead (legacy status "queued" WITH branchName, or "queued_merge") is NEVER re-dispatched as a pending inbox lead
          const p5 = planOpsScheduledResearchAction({
            budget: { ...budget, spentTodayCents: 1000 },
            inboxItems: [
              {
                addedAt: new Date(nowMs).toISOString(),
                branchName: `research/auto/20261207-${slug}`,
                domain: "formal_methods",
                id: "done-legacy-queued",
                level: "paradigm",
                notes: "",
                status: "queued",
                title: `Done ${slug}`,
                url: `https://example.org/done/${slug}`,
              },
              {
                addedAt: new Date(nowMs).toISOString(),
                domain: "formal_methods",
                id: "done-qm",
                level: "paradigm",
                notes: "",
                status: "queued_merge",
                title: `Done2 ${slug}`,
                url: `https://example.org/done2/${slug}`,
              },
            ],
            nowMs,
            repoRoot: tmp,
            researchModel: "gemini-4-neon-high",
            researchRunner: "lion",
            runningResearch: 0,
            uncoveredNiches: 12,
          });
          expect(p5.pendingInboxCount).toBe(0);
          expect(p5.leadId).toBeUndefined();
          expect(p5.kind).toBe("research");

          // decideOpsScheduledResearchSpawn respects optional harvestAgeMs + pendingInboxLeadId
          const freshPlan = decideOpsScheduledResearchSpawn(
            0,
            10,
            0,
            0,
            1200,
            0,
            10_000,
            "lion",
            "gemini-4-neon-high",
            5000,
            `lead-${slug}`
          );
          expect(freshPlan.kind).toBe("research");
          expect(freshPlan.args).toContain("--lead-id");
          expect(freshPlan.args).toContain(`lead-${slug}`);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "reconcileZombieResearchRuns checkpoints WIP, cleans orphan worktrees, records spend idempotently, unlocks running inbox leads, and spares alive runs",
    { slug: slugArb },
    ({ slug }) =>
      Effect.sync(() => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-res-wd-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "README.md"), "# watchdog\n", "utf8");
          git(repo, ["add", "README.md"]);
          git(repo, ["commit", "-m", "init"]);

          const zombieRunId = `20261207-dead-${slug}`;
          const zombieBranch = `research/auto/${zombieRunId}`;
          const zombieWt = join(repo, ".cache/research-worktrees", zombieRunId);
          mkdirSync(join(repo, ".cache/research-worktrees"), {
            recursive: true,
          });
          git(repo, ["worktree", "add", "-B", zombieBranch, zombieWt, "HEAD"]);
          writeFileSync(
            join(zombieWt, "partial-research.txt"),
            `wip for ${slug}\n`,
            "utf8"
          );

          const aliveRunId = `20261207-live-${slug}`;
          const aliveBranch = `research/auto/${aliveRunId}`;
          const aliveWt = join(repo, ".cache/research-worktrees", aliveRunId);
          git(repo, ["worktree", "add", "-B", aliveBranch, aliveWt, "HEAD"]);

          const legacyZombieId = `20261206-stale-${slug}`;
          const runsDir = resolveSharedResearchRunsDir(repo, storePath);
          mkdirSync(runsDir, { recursive: true });
          const nowMs = Date.now();

          writeFileSync(
            join(runsDir, `${zombieRunId}.json`),
            JSON.stringify(
              {
                branchName: zombieBranch,
                costCents: 0,
                costUsd: 6.25,
                domain: "security_capabilities",
                id: zombieRunId,
                leadId: `lead-dead-${slug}`,
                level: "field",
                ok: false,
                phase: "verify",
                pid: 999_999,
                slug: `dead-${slug}`,
                tokens: 120_000,
                updatedAt: new Date(nowMs - 10_000).toISOString(),
                url: `https://example.org/dead/${slug}`,
                wipSaved: false,
              },
              null,
              2
            ),
            "utf8"
          );
          writeFileSync(
            join(runsDir, `${aliveRunId}.json`),
            JSON.stringify(
              {
                branchName: aliveBranch,
                costUsd: 1.5,
                domain: "pl_compilers",
                id: aliveRunId,
                leadId: `lead-live-${slug}`,
                level: "system",
                ok: false,
                phase: "agent",
                pid: 424_242,
                slug: `live-${slug}`,
                tokens: 40_000,
                updatedAt: new Date(nowMs - 5000).toISOString(),
                url: `https://example.org/live/${slug}`,
                wipSaved: false,
              },
              null,
              2
            ),
            "utf8"
          );
          const legacyPath = join(runsDir, `${legacyZombieId}.json`);
          writeFileSync(
            legacyPath,
            JSON.stringify(
              {
                branchName: `research/auto/${legacyZombieId}`,
                costUsd: 3.1,
                domain: "databases_ivm",
                id: legacyZombieId,
                leadId: `lead-stale-${slug}`,
                level: "system",
                ok: false,
                phase: "verify",
                slug: `stale-${slug}`,
                tokens: 80_000,
                wipSaved: false,
              },
              null,
              2
            ),
            "utf8"
          );
          const staleDate = new Date(
            nowMs - DEFAULT_RESEARCH_STALE_TIMEOUT_MS - 60_000
          );
          utimesSync(legacyPath, staleDate, staleDate);

          mkdirSync(join(repo, "research"), { recursive: true });
          writeFileSync(
            join(repo, "research/inbox.json"),
            JSON.stringify(
              {
                items: [
                  {
                    branchName: zombieBranch,
                    domain: "security_capabilities",
                    id: `lead-dead-${slug}`,
                    level: "field",
                    status: "running",
                    title: `Dead ${slug}`,
                    url: `https://example.org/dead/${slug}`,
                  },
                ],
                version: 1,
              },
              null,
              2
            ),
            "utf8"
          );

          const wd1 = reconcileZombieResearchRuns(
            repo,
            storePath,
            nowMs,
            (pid) => pid === 424_242
          );
          expect(wd1.recoveredRuns).toContain(zombieRunId);
          expect(wd1.recoveredRuns).toContain(legacyZombieId);
          expect(wd1.recoveredRuns).not.toContain(aliveRunId);
          expect(wd1.prunedWorktrees).toContain(zombieRunId);
          expect(wd1.prunedWorktrees).not.toContain(aliveRunId);
          expect(existsSync(zombieWt)).toBe(false);
          expect(existsSync(aliveWt)).toBe(true);
          expect(wd1.recordedLedgerCents).toBe(625 + 310);

          // Dirty edits in zombie worktree were committed before removal
          const lastSubj = git(repo, [
            "log",
            "-1",
            "--format=%s",
            zombieBranch,
          ]);
          expect(lastSubj).toContain(
            "wip(research): crash-recovered checkpoint"
          );

          const recoveredJson = JSON.parse(
            readFileSync(join(runsDir, `${zombieRunId}.json`), "utf8")
          ) as {
            readonly costCents: number;
            readonly ledgerRecorded: boolean;
            readonly phase: string;
            readonly wipSaved: boolean;
          };
          expect(recoveredJson.phase).toBe("retrying");
          expect(recoveredJson.ledgerRecorded).toBe(true);
          expect(recoveredJson.costCents).toBe(625);
          expect(recoveredJson.wipSaved).toBe(true);

          // Watchdog writes retrying status to untracked runtime storage without modifying git-tracked seed
          const inboxAfter = readResearchInbox(repo);
          expect(inboxAfter[0]?.status).toBe("retrying");
          const seedDisk = JSON.parse(
            readFileSync(join(repo, "research/inbox.json"), "utf8")
          ) as { readonly items: readonly { readonly status: string }[] };
          expect(seedDisk.items[0]?.status).toBe("running");

          // Second sweep is strictly idempotent (zero duplicate ledger entries or double recovery)
          const wd2 = reconcileZombieResearchRuns(
            repo,
            storePath,
            nowMs + 5000,
            (pid) => pid === 424_242
          );
          expect(wd2.recoveredRuns).toEqual([]);
          expect(wd2.recordedLedgerCents).toBe(0);
          const ledgerEntries = loadResearchLedger(
            defaultResearchLedgerPath(repo)
          );
          expect(ledgerEntries.length).toBe(2);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "executeAutonomousResearchLead records pid, ledgerRecorded, and disjoint inbox status, while policy invariant and formal/TLA+ proofs pass cleanly",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        // 1. Live repo policy invariant returns 0 violations; missing marker is caught
        expect(collectResearchAutonomyPipelineAtoms(REPOSITORY)).toEqual([]);
        const emptyDir = mkdtempSync(join(tmpdir(), `lion-res-pol-${slug}-`));
        try {
          const atoms = collectResearchAutonomyPipelineAtoms(emptyDir);
          expect(atoms.length).toBeGreaterThan(0);
        } finally {
          rmSync(emptyDir, { force: true, recursive: true });
        }

        // 2. Dry-run + real fail-closed run emits pid/startedAt/updatedAt/ledgerRecorded and maps inbox status cleanly
        const tmp = mkdtempSync(join(tmpdir(), `lion-res-exec-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeMinimalCharter(repo);
          writeFileSync(
            join(repo, "research/inbox.json"),
            JSON.stringify(
              {
                items: [
                  {
                    domain: "pl_compilers",
                    id: `inbox-${slug}`,
                    level: "system",
                    status: "pending",
                    title: `Run ${slug}`,
                    url: `https://example.org/exec/${slug}`,
                  },
                ],
                version: 1,
              },
              null,
              2
            ),
            "utf8"
          );
          git(repo, ["add", "-A"]);
          git(repo, ["commit", "-m", "init"]);

          const rep = await executeAutonomousResearchLead({
            autoLand: false,
            charter: loadResearchCharter(repo),
            dateCompact: "20261207",
            deepReview: false,
            executeAgent: () =>
              Promise.resolve({
                costUsd: 1.25,
                finalText: "mock fail",
                ok: false,
                tokens: 5000,
                turns: 2,
              }),
            fetchFn: () =>
              Promise.resolve(
                new Response("<html><title>Mock</title></html>", {
                  status: 200,
                })
              ),
            leadId: `inbox-${slug}`,
            repoRoot: repo,
            storePath,
            title: `Run ${slug}`,
            url: `https://example.org/exec/${slug}`,
          });
          expect(rep.pid).toBe(process.pid);
          expect(rep.ledgerRecorded).toBe(true);
          expect(typeof rep.startedAt).toBe("string");
          expect(typeof rep.updatedAt).toBe("string");
          expect(rep.repairAttempted).toBe(true);
          expect(rep.costCents).toBe(375);
          // Runtime status transition lives in shared untracked storage; git-tracked seed stays clean
          const inboxAfter = readResearchInbox(repo);
          expect(inboxAfter[0]?.status).toBe("retrying");
          expect(git(repo, ["status", "--porcelain", "-uno"])).toBe("");

          // Subscription mode has zero USD spend caps: high mock costUsd never blocks self-repair
          let subCalls = 0;
          const subRep = await executeAutonomousResearchLead({
            autoLand: false,
            charter: loadResearchCharter(repo),
            dateCompact: "20261207",
            deepReview: false,
            executeAgent: () => {
              subCalls += 1;
              return Promise.resolve({
                costUsd: 25.0,
                finalText: "subscription uncapped pass",
                ok: false,
                tokens: 8000,
                turns: 3,
              });
            },
            fetchFn: () =>
              Promise.resolve(
                new Response("<html><title>Sub</title></html>", { status: 200 })
              ),
            leadId: `cap-${slug}`,
            repoRoot: repo,
            storePath,
            title: `Sub ${slug}`,
            url: `https://example.org/cap/${slug}`,
          });
          expect(subCalls).toBe(3);
          expect(subRep.repairAttempted).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }

        // 2b. Policy invariant catches reintroduced USD spend caps and daily/weekly deep-dive caps in research/charter.json
        const badDir = mkdtempSync(join(tmpdir(), `lion-res-badcap-${slug}-`));
        try {
          mkdirSync(join(badDir, "research"), { recursive: true });
          writeFileSync(
            join(badDir, "research/charter.json"),
            JSON.stringify({
              budget: { dailyMaxCents: 1200, perRunMaxCents: 400 },
              schedule: { dailyDeepDiveCap: 2, weeklyDeepDiveCap: 10 },
            }),
            "utf8"
          );
          const badAtoms = collectResearchAutonomyPipelineAtoms(badDir);
          const serializedBad = JSON.stringify(badAtoms);
          expect(serializedBad).toContain("no-usd-spend-cap-charter-per-run");
          expect(serializedBad).toContain("no-deep-dive-cap-charter-daily");
          expect(serializedBad).toContain("no-deep-dive-cap-charter-weekly");
        } finally {
          rmSync(badDir, { force: true, recursive: true });
        }

        // 3. Mission Control formal & TLA+ proofs include all 10 research-autonomy-pipeline checks passing
        const checks = runOpsFormalVerification(REPOSITORY, false);
        const resChecks = checks.filter(
          (c) =>
            c.name.startsWith("res_autonomy:") ||
            c.name.startsWith("tla:research_")
        );
        expect(resChecks.length).toBeGreaterThanOrEqual(10);
        for (const c of resChecks) {
          expect(c.holds).toBe(true);
          expect(c.valid).toBe(true);
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
