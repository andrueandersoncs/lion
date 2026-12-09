import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import { Effect, Schema } from "effect";
import { cleanGitEnv, resolveGitCommonDir } from "../git-env.ts";
import { advanceTargetRefCas } from "../merge-queue-recovery.ts";
import { startOpsServer } from "../ops-server.ts";
import { readResearchInbox } from "../ops-snapshot-readers.ts";
import {
  buildQaMediaStem,
  captureQaVideoForTask,
  resolveSharedQaMediaDir,
} from "../qa-video-capture.ts";
import { isQaMediaFilenameAllowed } from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  canAdvanceTargetRefCasWithInboxMutation,
  readMergedResearchInboxRecords,
  readRuntimeResearchInboxState,
  resolveResearchInboxItemSource,
  resolveSharedResearchInboxPath,
  SHARED_RESEARCH_INBOX_FILE,
  selectResearchInboxStorageKind,
  shouldTombstoneSeedInboxId,
} from "../research-execute-helpers.ts";
import { loadFrontierLocalData } from "../research-scout.ts";
import {
  parseScenarioSpec,
  type ScenarioCheckRecord,
  validateScenarioResult,
} from "../scenario-qa.ts";
import { REPOSITORY } from "../sources.ts";
import { queryWorkQaArtifacts } from "../work-queue.ts";

const TASK_ID = "fix-ops-research-inbox-out-of-git-worktree";
const COMMIT_SHA = "caf1384bd926ad6a135fcc6548e195df69c1e4dd";
const WEBM_EXT_RE = /\.webm$/;
const PNG_EXT_RE = /\.png$/;
const HEX_SHA_RE = /^[0-9a-f]+$/;

const epochArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(25)
);

const shaArb = Schema.String.check(
  Schema.isMinLength(6),
  Schema.isMaxLength(16),
  Schema.isPattern(HEX_SHA_RE)
);

const dirtyCountArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(5)
);

interface BrowserOracleSnap {
  readonly horizontalOverflow?: boolean;
  readonly nodes?: readonly {
    readonly occluded?: boolean;
    readonly overflowsContainer?: boolean;
    readonly visible?: boolean;
  }[];
}

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const assertCleanOracleSnapshot = (snap: BrowserOracleSnap): void => {
  const badNodes = (snap.nodes ?? []).filter(
    (n) =>
      n.visible === true &&
      (n.overflowsContainer === true || n.occluded === true)
  );
  expect(snap.horizontalOverflow).toBe(false);
  expect(badNodes).toEqual([]);
};

describe("QA verification & walkthrough video for fix-ops-research-inbox-out-of-git-worktree (caf1384b)", () => {
  it.prop(
    "buildQaMediaStem produces valid QA media filenames and research inbox storage/tombstone/CAS predicates hold across epochs, SHAs, and boolean states",
    {
      epoch: epochArb,
      hasGitCommonDir: Schema.Boolean,
      inNextItems: Schema.Boolean,
      inRuntime: Schema.Boolean,
      inSeed: Schema.Boolean,
      isTombstoned: Schema.Boolean,
      otherDirtyFiles: dirtyCountArb,
      sha: shaArb,
      writesTrackedSeed: Schema.Boolean,
    },
    ({
      epoch,
      hasGitCommonDir,
      inNextItems,
      inRuntime,
      inSeed,
      isTombstoned,
      otherDirtyFiles,
      sha,
      writesTrackedSeed,
    }) => {
      const stem = buildQaMediaStem(TASK_ID, epoch, sha);
      expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
      expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);

      const storageKind = selectResearchInboxStorageKind(hasGitCommonDir);
      expect(storageKind).toBe(
        hasGitCommonDir ? "git_common_dir" : "local_cache"
      );

      const source = resolveResearchInboxItemSource(
        inSeed,
        inRuntime,
        isTombstoned
      );
      if (isTombstoned) {
        expect(source).toBe("absent");
      } else if (inSeed && inRuntime) {
        expect(source).toBe("runtime_override");
      } else if (inRuntime) {
        expect(source).toBe("runtime_added");
      } else if (inSeed) {
        expect(source).toBe("seed_only");
      } else {
        expect(source).toBe("absent");
      }

      const tombstone = shouldTombstoneSeedInboxId(
        inSeed,
        inNextItems,
        isTombstoned
      );
      expect(tombstone).toBe(!inNextItems && (inSeed || isTombstoned));
      if (inNextItems) {
        expect(tombstone).toBe(false);
      }

      const casAllowed = canAdvanceTargetRefCasWithInboxMutation(
        writesTrackedSeed,
        storageKind === "git_common_dir",
        otherDirtyFiles
      );
      expect(casAllowed).toBe(
        !writesTrackedSeed && hasGitCommonDir && otherDirtyFiles === 0
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "verifies live Mission Control #researchers inbox UI, git worktree cleanliness, research-scout CLI, advanceTargetRefCas, Playwright walkthrough video, HTTP 206 streaming, and QA scenario validation",
    () =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-qa-research-inbox-"));
        const mainRepo = join(tmp, "main-repo");
        const linkedWt = join(tmp, "linked-wt");
        const storePath = join(tmp, "lion-project.sqlite");
        const tokenPath = join(tmp, "ops.token");
        const checks: ScenarioCheckRecord[] = [];
        let runtimeInboxPath = "";
        let opsVideoFile = "";
        let opsPosterFile = "";

        try {
          // Initialize real git repo with immutable tracked research/inbox.json seed + linked worktree
          mkdirSync(join(mainRepo, "research"), { recursive: true });
          git(mainRepo, ["init", "-b", "main"]);
          git(mainRepo, ["config", "user.name", "Lion QA"]);
          git(mainRepo, ["config", "user.email", "qa@lion.local"]);

          const seedPath = join(mainRepo, "research/inbox.json");
          const initialSeedText = `${JSON.stringify(
            {
              description: "Immutable git-tracked research inbox seed.",
              items: [
                {
                  addedAt: "2026-12-08T00:00:00.000Z",
                  domain: "formal_methods",
                  id: "seed-keep",
                  level: "system",
                  notes: "Retained immutable seed lead",
                  status: "queued",
                  title: "Seed Keep Formal Lead",
                  url: "https://example.org/qa/seed-keep",
                },
                {
                  addedAt: "2026-12-08T00:05:00.000Z",
                  domain: "pl_compilers",
                  id: "seed-drop",
                  level: "system",
                  notes: "Removed via Mission Control tombstone",
                  status: "queued",
                  title: "Seed Drop Compiler Lead",
                  url: "https://example.org/qa/seed-drop",
                },
              ],
              version: 1,
            },
            null,
            2
          )}\n`;
          writeFileSync(seedPath, initialSeedText, "utf8");
          git(mainRepo, ["add", "-A"]);
          git(mainRepo, ["commit", "-m", "init seed inbox"]);
          git(mainRepo, [
            "worktree",
            "add",
            "-b",
            "worker/qa-inbox-wt",
            linkedWt,
            "main",
          ]);

          const srv = await startOpsServer({
            autoLandBranches: false,
            autoUpgradeOnCodeChange: false,
            includeInitialRoadmap: false,
            passiveMirror: true,
            pollIntervalMs: 0,
            port: 0,
            repoRoot: mainRepo,
            researchIntervalMin: 0,
            storePath,
            tokenPath,
          });

          const authHeaders = {
            Authorization: `Bearer ${srv.authToken}`,
          };
          const postAction = async (
            action: Record<string, unknown>,
            value?: unknown
          ) =>
            fetch(`${srv.url}/api/ops/action?tab=researchers`, {
              body: JSON.stringify({ action, value }),
              headers: {
                ...authHeaders,
                "Content-Type": "application/json",
                "X-Lion-Ops": "1",
              },
              method: "POST",
            });

          try {
            // 1. Live headless Chromium verification of #researchers Research Inbox UI add & remove
            const pw = await import("playwright");
            const browser = await pw.chromium.launch({ headless: true });
            try {
              const ctx = await browser.newContext({
                extraHTTPHeaders: authHeaders,
                viewport: { height: 720, width: 1280 },
              });
              const page = await ctx.newPage();
              const consoleErrors: string[] = [];
              const pageErrors: string[] = [];
              page.on("console", (msg) => {
                if (msg.type() === "error") {
                  consoleErrors.push(msg.text());
                }
              });
              page.on("pageerror", (err) => {
                pageErrors.push(String(err));
              });

              const researchersUrl = `${srv.url}/?tab=researchers#researchers`;
              const resp = await page.goto(researchersUrl, {
                waitUntil: "networkidle",
              });
              expect(resp?.status() ?? 200).toBeLessThan(400);

              await page.waitForSelector('[data-ui-key="ops-inbox-card"]', {
                timeout: 10_000,
              });
              const initialCardText = await page
                .locator('[data-ui-key="ops-inbox-card"]')
                .innerText();
              expect(initialCardText).toContain(
                "shared untracked runtime storage"
              );
              expect(initialCardText).toContain(
                "research/inbox.json immutable"
              );
              expect(initialCardText).toContain("Seed Keep Formal Lead");
              expect(initialCardText).toContain("Seed Drop Compiler Lead");

              const initialSnap = (await page.evaluate(
                `(${BROWSER_SNAPSHOT_SCRIPT})("qa-research-inbox-initial")`
              )) as BrowserOracleSnap;
              assertCleanOracleSnapshot(initialSnap);

              // Mutate inbox live via Mission Control action endpoints (add runtime lead + remove seed-drop)
              const addedUrl = "https://example.org/qa/runtime-added-lead";
              const addedTitle = "Runtime Added Verification Lead";
              expect(
                (
                  await postAction(
                    { field: "inboxUrl", type: "update-draft" },
                    addedUrl
                  )
                ).status
              ).toBe(200);
              expect(
                (
                  await postAction(
                    { field: "inboxTitle", type: "update-draft" },
                    addedTitle
                  )
                ).status
              ).toBe(200);
              expect(
                (
                  await postAction(
                    { field: "inboxDomain", type: "update-draft" },
                    "ai_agents_neurosymbolic"
                  )
                ).status
              ).toBe(200);
              expect(
                (
                  await postAction(
                    { field: "inboxNotes", type: "update-draft" },
                    "Added live in QA walkthrough"
                  )
                ).status
              ).toBe(200);
              expect(
                (await postAction({ type: "add-inbox-lead" })).status
              ).toBe(200);
              expect(
                (
                  await postAction({
                    leadId: "seed-drop",
                    type: "remove-inbox-lead",
                  })
                ).status
              ).toBe(200);

              // Reload #researchers and verify live UI reflects runtime addition and tombstoned removal
              await page.reload({ waitUntil: "networkidle" });
              await page.waitForSelector('[data-ui-key="ops-inbox-card"]', {
                timeout: 10_000,
              });
              const updatedCardText = await page
                .locator('[data-ui-key="ops-inbox-card"]')
                .innerText();
              expect(updatedCardText).toContain("Seed Keep Formal Lead");
              expect(updatedCardText).toContain(addedTitle);
              expect(updatedCardText).not.toContain("Seed Drop Compiler Lead");

              const updatedSnap = (await page.evaluate(
                `(${BROWSER_SNAPSHOT_SCRIPT})("qa-research-inbox-mutated")`
              )) as BrowserOracleSnap;
              assertCleanOracleSnapshot(updatedSnap);
              expect(consoleErrors).toEqual([]);
              expect(pageErrors).toEqual([]);

              checks.push({
                evidence:
                  "Live Chromium #researchers verified ops-inbox-card subtitle, add-inbox-lead, remove-inbox-lead tombstone, 0 console/page errors, and 0 @lionlang/ui/oracle violations",
                id: "ops-researchers-inbox-ui-add-and-remove",
                status: "pass",
              });

              await ctx.close();
            } finally {
              await browser.close();
            }

            // 2. Verify git worktree cleanliness & shared <git-common-dir>/lion-research-inbox.json
            const commonDir = resolveGitCommonDir(mainRepo);
            expect(commonDir).toBeDefined();
            runtimeInboxPath = resolveSharedResearchInboxPath(mainRepo);
            const wtRuntimePath = resolveSharedResearchInboxPath(linkedWt);
            expect(runtimeInboxPath).toBe(wtRuntimePath);
            expect(runtimeInboxPath).toBe(
              join(commonDir ?? "", SHARED_RESEARCH_INBOX_FILE)
            );
            expect(existsSync(runtimeInboxPath)).toBe(true);

            // Git-tracked research/inbox.json is strictly unchanged; both worktrees are completely clean
            expect(readFileSync(seedPath, "utf8")).toBe(initialSeedText);
            expect(git(mainRepo, ["status", "--porcelain"])).toBe("");
            expect(git(linkedWt, ["status", "--porcelain"])).toBe("");

            const rtState = readRuntimeResearchInboxState(linkedWt);
            expect(rtState.removedIds).toContain("seed-drop");
            const mainItems = readResearchInbox(mainRepo);
            const wtItems = readResearchInbox(linkedWt);
            expect(mainItems.map((i) => i.title)).toEqual([
              "Seed Keep Formal Lead",
              "Runtime Added Verification Lead",
            ]);
            expect(wtItems.map((i) => i.id)).toEqual(
              mainItems.map((i) => i.id)
            );

            checks.push({
              evidence: `research/inbox.json immutable; git status clean in mainRepo & linkedWt; shared runtime file=${runtimeInboxPath}; removedIds=${JSON.stringify(rtState.removedIds)}`,
              id: "git-worktree-clean-and-shared-runtime-storage",
              status: "pass",
            });

            // 3. Verify research-scout CLI ingestion & real advanceTargetRefCas on main
            const scoutData = loadFrontierLocalData(linkedWt);
            expect(
              scoutData.leads.some(
                (l) => l.url === "https://example.org/qa/runtime-added-lead"
              )
            ).toBe(true);
            expect(scoutData.leads.some((l) => l.id === "seed-keep")).toBe(
              true
            );
            expect(scoutData.leads.some((l) => l.id === "seed-drop")).toBe(
              false
            );

            const headBefore = git(mainRepo, ["rev-parse", "main"]);
            git(linkedWt, ["checkout", "-B", "worker/qa-seed-advance", "main"]);
            const expandedSeed = JSON.parse(initialSeedText) as {
              readonly description: string;
              readonly items: Record<string, unknown>[];
              readonly version: number;
            };
            expandedSeed.items.push({
              addedAt: "2026-12-08T02:00:00.000Z",
              domain: "pl_compilers",
              id: "seed-new",
              level: "system",
              notes: "New immutable seed landed via CAS",
              status: "queued",
              title: "Seed New Landed Lead",
              url: "https://example.org/qa/seed-new",
            });
            writeFileSync(
              join(linkedWt, "research/inbox.json"),
              `${JSON.stringify(expandedSeed, null, 2)}\n`,
              "utf8"
            );
            git(linkedWt, ["add", "research/inbox.json"]);
            git(linkedWt, ["commit", "-m", "add seed-new immutable seed"]);
            const nextSha = git(linkedWt, ["rev-parse", "HEAD"]);

            // Real merge-queue CAS advance succeeds with zero dirty-tree conflict!
            advanceTargetRefCas(mainRepo, "main", nextSha, headBefore);
            expect(git(mainRepo, ["rev-parse", "main"])).toBe(nextSha);
            expect(git(mainRepo, ["status", "--porcelain"])).toBe("");

            const afterCas = readMergedResearchInboxRecords(mainRepo);
            expect(afterCas.map((i) => String(i.title))).toEqual([
              "Seed Keep Formal Lead",
              "Seed New Landed Lead",
              "Runtime Added Verification Lead",
            ]);

            checks.push({
              evidence: `loadFrontierLocalData(linkedWt) saw runtime-added lead & skipped tombstoned seed-drop; advanceTargetRefCas advanced main ${headBefore.slice(0, 8)}->${nextSha.slice(0, 8)} cleanly preserving runtime additions and tombstones`,
              id: "cli-research-scout-and-cas-advance-unblocked",
              status: "pass",
            });

            // 4. Real Playwright walkthrough video & poster capture on live #researchers + HTTP 206 streaming
            const qaHandle = await openSharedQueueSession(mainRepo, storePath);
            try {
              const opsQa = await captureQaVideoForTask(qaHandle.session, {
                authToken: srv.authToken,
                commitSha: COMMIT_SHA,
                epoch: 1,
                opsBaseUrl: srv.url,
                repoRoot: mainRepo,
                storePath,
                surface: "ops",
                targetUrl: `${srv.url}/?tab=researchers#researchers`,
                taskId: TASK_ID,
              });
              expect(opsQa.passed).toBe(true);
              expect(opsQa.consoleErrors).toEqual([]);
              expect(opsQa.pageErrors).toEqual([]);
              expect(opsQa.oraclePassed).toBe(true);
              expect(opsQa.oracleViolations).toBe(0);
              expect(opsQa.videoFile).toMatch(WEBM_EXT_RE);
              expect(opsQa.posterFile).toMatch(PNG_EXT_RE);

              const mediaDir = resolveSharedQaMediaDir(mainRepo, storePath);
              opsVideoFile = opsQa.videoFile as string;
              opsPosterFile = opsQa.posterFile as string;
              const opsVidPath = join(mediaDir, opsVideoFile);
              const opsPosterPath = join(mediaDir, opsPosterFile);
              expect(existsSync(opsVidPath)).toBe(true);
              expect(statSync(opsVidPath).size).toBeGreaterThan(1000);
              expect(existsSync(opsPosterPath)).toBe(true);
              expect(statSync(opsPosterPath).size).toBeGreaterThan(1000);

              const artifacts = await queryWorkQaArtifacts(qaHandle.session);
              expect(
                artifacts.some(
                  (a) => a.taskId === TASK_ID && a.kind === "video" && a.passed
                )
              ).toBe(true);
              expect(
                artifacts.some(
                  (a) => a.taskId === TASK_ID && a.kind === "poster" && a.passed
                )
              ).toBe(true);

              const rangeRes = await fetch(
                `${srv.url}/api/ops/qa-media/${encodeURIComponent(opsVideoFile)}`,
                {
                  headers: {
                    ...authHeaders,
                    Range: "bytes=0-1023",
                  },
                }
              );
              expect(rangeRes.status).toBe(206);
              expect(rangeRes.headers.get("content-range")).toContain(
                "bytes 0-"
              );
              const rangeBytes = new Uint8Array(await rangeRes.arrayBuffer());
              expect(rangeBytes.byteLength).toBeGreaterThan(0);

              const posterRes = await fetch(
                `${srv.url}/api/ops/qa-media/${encodeURIComponent(opsPosterFile)}`,
                { headers: authHeaders }
              );
              expect(posterRes.status).toBe(200);
              const posterBytes = new Uint8Array(await posterRes.arrayBuffer());
              expect(Array.from(posterBytes.slice(0, 4))).toEqual([
                0x89, 0x50, 0x4e, 0x47,
              ]);

              checks.push({
                evidence: `${opsQa.summary}; video=${opsVideoFile} (${statSync(opsVidPath).size}B), poster=${opsPosterFile} (${statSync(opsPosterPath).size}B), HTTP 206 & PNG magic verified`,
                id: "ops-server-researchers-walkthrough-video-and-http206",
                status: "pass",
              });
            } finally {
              qaHandle.close();
            }
          } finally {
            await srv.close();
          }

          // 5. Verify QA media stem safety
          const stem = buildQaMediaStem(TASK_ID, 1, COMMIT_SHA);
          expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
          expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);
          checks.push({
            evidence: `${stem}.webm and ${stem}.png passed isQaMediaFilenameAllowed`,
            id: "qa-media-stem-safe",
            status: "pass",
          });

          // Validate complete scenario spec against recorded checks & metadata
          const scenarioMd = readFileSync(
            join(REPOSITORY, "qa", "research-inbox-out-of-git-worktree.md"),
            "utf8"
          );
          const spec = parseScenarioSpec(scenarioMd);
          expect(spec.expectIds).toHaveLength(5);
          expect(spec.recordIds).toEqual([
            "commit-sha",
            "runtime-inbox-path",
            "ops-video-file",
            "ops-poster-file",
          ]);

          const validation = validateScenarioResult(spec, {
            checks,
            recorded: {
              "commit-sha": COMMIT_SHA,
              "ops-poster-file": opsPosterFile,
              "ops-video-file": opsVideoFile,
              "runtime-inbox-path": runtimeInboxPath,
            },
          });
          expect(validation.problems).toEqual([]);
          expect(validation.missingExpectIds).toEqual([]);
          expect(validation.missingRecordIds).toEqual([]);
          expect(validation.ok).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );
});
