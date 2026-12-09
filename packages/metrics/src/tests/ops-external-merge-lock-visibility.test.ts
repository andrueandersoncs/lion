import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import type { UiNode } from "@lionlang/ui/types";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  computeExternalMergeLockElapsedMs,
  type ExternalMergeQueueLockInfo,
  formatExternalMergeLockDuration,
  isExternalMergeLockVisible,
  isExternalMergeQueueLockActive,
  normalizeExternalMergeLockHolder,
  readExternalMergeQueueLock,
} from "../merge-queue-cli.ts";
import { startOpsServer } from "../ops-server.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  computeOpsTabFingerprint,
  createDefaultOpsUiState,
} from "../ops-ui.ts";
import { captureQaVideoForTask } from "../qa-video-capture.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import { queryWorkQaArtifacts } from "../work-queue.ts";
import {
  intBetween,
  makeSyntheticSnapshot,
  slugArb,
} from "./ops-control-plane-fixtures.ts";

const findNodeById = (node: UiNode, id: string): UiNode | undefined => {
  if (node.props?.id === id) {
    return node;
  }
  for (const child of node.children ?? []) {
    if (typeof child === "object" && child !== null && "$ui" in child) {
      const hit = findNodeById(child as UiNode, id);
      if (hit) {
        return hit;
      }
    }
  }
  return undefined;
};

const collectText = (node: UiNode | string | undefined): string => {
  if (node === undefined) {
    return "";
  }
  if (typeof node === "string") {
    return node;
  }
  const parts: string[] = [];
  for (const child of node.children ?? []) {
    if (typeof child === "string") {
      parts.push(child);
    } else if (typeof child === "object" && child !== null && "$ui" in child) {
      parts.push(collectText(child as UiNode));
    }
  }
  return parts.join(" ");
};

const initTempGitRepo = (dir: string): void => {
  const env = cleanGitEnv();
  const runGit = (args: readonly string[]) => {
    const res = spawnSync("git", [...args], {
      cwd: dir,
      encoding: "utf8",
      env,
    });
    if (res.status !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
    }
  };
  runGit(["init", "-b", "main"]);
  runGit(["config", "user.email", "test@lion.dev"]);
  runGit(["config", "user.name", "Lion Test"]);
  writeFileSync(join(dir, "README.md"), "# test\n", "utf8");
  runGit(["add", "-A"]);
  runGit(["commit", "-m", "init"]);
};

describe("external merge lock visibility in collectOpsSnapshot and Mission Control Background Landing Automation banner", () => {
  it.prop(
    "pure external merge lock helpers enforce fail-closed visibility, holder normalization, non-negative elapsed clamping, and duration formatting",
    {
      elapsedMs: intBetween(-5000, 20_000_000),
      lockExists: Arbitrary.schema(Schema.Boolean),
      nowMs: intBetween(0, 2_000_000_000),
      pid: intBetween(-5, 100),
      pidAlive: Arbitrary.schema(Schema.Boolean),
      rawHolder: Arbitrary.schema(
        Schema.Literals([
          "",
          "   ",
          "merge-main",
          "  merge-queue  ",
          "custom-holder",
        ])
      ),
      selfPid: intBetween(1, 100),
      startedAtMs: intBetween(-1000, 2_000_000_000),
    },
    ({
      elapsedMs,
      lockExists,
      nowMs,
      pid,
      pidAlive,
      rawHolder,
      selfPid,
      startedAtMs,
    }) => {
      expect(
        isExternalMergeLockVisible(lockExists, pid, selfPid, pidAlive)
      ).toBe(lockExists && pid > 0 && pid !== selfPid && pidAlive);

      const normalized = normalizeExternalMergeLockHolder(rawHolder);
      expect(normalized).toBe(
        rawHolder.trim().length > 0 ? rawHolder.trim() : "merge-queue"
      );

      const computedElapsed = computeExternalMergeLockElapsedMs(
        startedAtMs,
        nowMs
      );
      expect(computedElapsed).toBeGreaterThanOrEqual(0);
      if (startedAtMs <= 0 || nowMs <= startedAtMs) {
        expect(computedElapsed).toBe(0);
      } else {
        expect(computedElapsed).toBe(nowMs - startedAtMs);
      }

      const formatted = formatExternalMergeLockDuration(elapsedMs);
      const safeSec = Math.floor(Math.max(0, elapsedMs) / 1000);
      if (safeSec < 60) {
        expect(formatted).toBe(`${safeSec}s`);
      } else if (safeSec < 3600) {
        const mins = Math.floor(safeSec / 60);
        const remSec = safeSec - mins * 60;
        expect(formatted).toBe(`${mins}m ${remSec}s`);
      } else {
        const hrs = Math.floor(safeSec / 3600);
        const remMins = Math.floor((safeSec - hrs * 3600) / 60);
        expect(formatted).toBe(`${hrs}h ${remMins}m`);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "collectOpsSnapshot and readExternalMergeQueueLock surface live foreign .merge.lock holders and ignore absent, self-owned, dead-PID, or malformed locks",
    {
      elapsedSec: intBetween(0, 7200),
      holder: Arbitrary.schema(
        Schema.Literals(["merge-main", "merge-queue", ""])
      ),
    },
    ({ elapsedSec, holder }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-ops-ext-lock-"));
        try {
          initTempGitRepo(tmpDir);
          const storePath = join(tmpDir, ".git", "lion-project.sqlite");
          const lockPath = `${storePath}.merge.lock`;

          // 1. Absent lock -> undefined
          expect(readExternalMergeQueueLock(tmpDir, storePath)).toBeUndefined();
          expect(isExternalMergeQueueLockActive(tmpDir, storePath)).toBe(false);
          const snapAbsent = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          expect(snapAbsent.externalMergeLock).toBeUndefined();

          // 2. Live foreign PID (process.ppid) -> surfaced with normalized holder, PID, elapsed duration
          if (process.ppid > 0 && process.ppid !== process.pid) {
            const nowMs = Date.now();
            const startedAtMs = nowMs - elapsedSec * 1000;
            const payload =
              holder.length > 0
                ? { holder, pid: process.ppid, startedAtMs }
                : { pid: process.ppid, startedAtMs };
            writeFileSync(lockPath, JSON.stringify(payload), "utf8");

            const readInfo = readExternalMergeQueueLock(
              tmpDir,
              storePath,
              nowMs
            );
            const expectedHolder = holder.length > 0 ? holder : "merge-queue";
            expect(readInfo).toEqual({
              elapsedLabel: formatExternalMergeLockDuration(elapsedSec * 1000),
              elapsedMs: elapsedSec * 1000,
              holder: expectedHolder,
              lockPath,
              pid: process.ppid,
              startedAtMs,
            });
            expect(isExternalMergeQueueLockActive(tmpDir, storePath)).toBe(
              true
            );

            const snapActive = await collectOpsSnapshot({
              repoRoot: tmpDir,
              storePath,
            });
            expect(snapActive.externalMergeLock).toBeDefined();
            expect(snapActive.externalMergeLock?.holder).toBe(expectedHolder);
            expect(snapActive.externalMergeLock?.pid).toBe(process.ppid);
            expect(snapActive.externalMergeLock?.lockPath).toBe(lockPath);
            expect(snapActive.externalMergeLock?.startedAtMs).toBe(startedAtMs);
            expect(
              snapActive.externalMergeLock?.elapsedMs
            ).toBeGreaterThanOrEqual(elapsedSec * 1000);
            expect(
              (snapActive.externalMergeLock?.elapsedLabel ?? "").length
            ).toBeGreaterThan(0);
          }

          // 3. Same-process lock -> hidden
          writeFileSync(
            lockPath,
            JSON.stringify({
              holder: "merge-queue",
              pid: process.pid,
              startedAtMs: Date.now(),
            }),
            "utf8"
          );
          expect(readExternalMergeQueueLock(tmpDir, storePath)).toBeUndefined();
          expect(isExternalMergeQueueLockActive(tmpDir, storePath)).toBe(false);

          // 4. Dead-PID lock -> hidden
          writeFileSync(
            lockPath,
            JSON.stringify({
              holder: "merge-main",
              pid: 999_999_999,
              startedAtMs: Date.now(),
            }),
            "utf8"
          );
          expect(readExternalMergeQueueLock(tmpDir, storePath)).toBeUndefined();
          expect(isExternalMergeQueueLockActive(tmpDir, storePath)).toBe(false);

          // 5. Malformed JSON -> hidden fail-closed
          writeFileSync(lockPath, "{not-valid-json", "utf8");
          expect(readExternalMergeQueueLock(tmpDir, storePath)).toBeUndefined();
          expect(isExternalMergeQueueLockActive(tmpDir, storePath)).toBe(false);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "Background Landing Automation card renders external merge lock banner & badge iff externalMergeLock is active and passes verifyUiTree",
    {
      elapsedMs: intBetween(0, 10_800_000),
      holder: Arbitrary.schema(
        Schema.Literals(["merge-main", "merge-queue", "release-land"])
      ),
      omitElapsedLabel: Arbitrary.schema(Schema.Boolean),
      pid: intBetween(100, 999_999),
      slug: slugArb,
    },
    ({ elapsedMs, holder, omitElapsedLabel, pid, slug }) =>
      Effect.gen(function* () {
        const baseSnap = makeSyntheticSnapshot(slug, 2, 0);
        const state = {
          ...createDefaultOpsUiState(),
          activeTab: "queue" as const,
        };

        // Without external lock -> no serialization banner or badge
        const idleTree = buildOpsDashboardUi(baseSnap, state, []);
        const idleReport = yield* verifyUiTree(idleTree, {
          id: "ops-ext-lock-idle",
          viewId: "queue",
        });
        expect(idleReport.hardPassed).toBe(true);
        expect(
          findNodeById(idleTree, "ops-mq-external-lock-banner")
        ).toBeUndefined();
        expect(
          findNodeById(idleTree, "ops-mq-external-lock-badge")
        ).toBeUndefined();

        // With active external lock -> warning banner & badge show holder, PID, elapsed duration, and lock path
        const expectedDuration = formatExternalMergeLockDuration(elapsedMs);
        const lockPath = `/repo/${slug}/.git/lion-project.sqlite.merge.lock`;
        const externalMergeLock: ExternalMergeQueueLockInfo = {
          elapsedLabel: omitElapsedLabel ? "" : expectedDuration,
          elapsedMs,
          holder,
          lockPath,
          pid,
          startedAtMs: 1_700_000_000_000,
        };
        const lockedTree = buildOpsDashboardUi(
          { ...baseSnap, externalMergeLock },
          state,
          []
        );
        const lockedReport = yield* verifyUiTree(lockedTree, {
          id: "ops-ext-lock-active",
          viewId: "queue",
        });
        expect(lockedReport.hardPassed).toBe(true);

        const banner = findNodeById(lockedTree, "ops-mq-external-lock-banner");
        expect(banner).toBeDefined();
        expect(banner?.$ui).toBe("alert");
        expect(banner?.props?.tone).toBe("warn");
        const bannerText = collectText(banner);
        expect(bannerText).toContain(holder);
        expect(bannerText).toContain(`PID ${pid}`);
        expect(bannerText).toContain(expectedDuration);
        expect(bannerText).toContain(lockPath);

        const badge = findNodeById(lockedTree, "ops-mq-external-lock-badge");
        expect(badge).toBeDefined();
        expect(badge?.$ui).toBe("badge");
        expect(badge?.props?.tone).toBe("warn");
        const badgeText = collectText(badge);
        expect(badgeText).toContain(holder);
        expect(badgeText).toContain(`PID ${pid}`);
        expect(badgeText).toContain(expectedDuration);
      }),
    { arbitrary: { runs: 20 } }
  );

  it("keeps generated packages/metrics/src/ops-snapshot.ts strictly below 950 lines", () => {
    const content = readFileSync(
      join(REPOSITORY, "packages/metrics/src/ops-snapshot.ts"),
      "utf8"
    );
    const lineCount = content.split("\n").length;
    expect(lineCount).toBeLessThan(950);
  });

  it.prop(
    "computeOpsTabFingerprint invalidates queue/merge tabs whenever externalMergeLock changes while leaving non-queue tabs invariant",
    {
      elapsedMs: intBetween(1000, 10_800_000),
      holder: Arbitrary.schema(
        Schema.Literals(["merge-main", "merge-queue", "release-land"])
      ),
      pid: intBetween(100, 999_999),
      slug: slugArb,
    },
    ({ elapsedMs, holder, pid, slug }) => {
      const baseSnap = makeSyntheticSnapshot(slug, 2, 0);
      const state = createDefaultOpsUiState();
      const lockInfo: ExternalMergeQueueLockInfo = {
        elapsedLabel: formatExternalMergeLockDuration(elapsedMs),
        elapsedMs,
        holder,
        lockPath: `/repo/${slug}/.git/lion-project.sqlite.merge.lock`,
        pid,
        startedAtMs: 1_700_000_000_000,
      };
      const lockedSnap = { ...baseSnap, externalMergeLock: lockInfo };
      const updatedSnap = {
        ...baseSnap,
        externalMergeLock: {
          ...lockInfo,
          elapsedLabel: formatExternalMergeLockDuration(elapsedMs + 65_000),
          elapsedMs: elapsedMs + 65_000,
          pid: pid + 1,
        },
      };

      for (const queueTab of ["queue", "merge"] as const) {
        const fpIdle = computeOpsTabFingerprint(baseSnap, state, [], queueTab);
        const fpLocked = computeOpsTabFingerprint(
          lockedSnap,
          state,
          [],
          queueTab
        );
        const fpUpdated = computeOpsTabFingerprint(
          updatedSnap,
          state,
          [],
          queueTab
        );
        expect(fpLocked).not.toBe(fpIdle);
        expect(fpUpdated).not.toBe(fpLocked);
      }

      for (const otherTab of [
        "overview",
        "proofs",
        "researchers",
        "workers",
        "board",
      ] as const) {
        expect(computeOpsTabFingerprint(lockedSnap, state, [], otherTab)).toBe(
          computeOpsTabFingerprint(baseSnap, state, [], otherTab)
        );
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it("verifies live ops --once-snapshot CLI, live Mission Control #queue external lock banner & cache invalidation in headless Chromium, and passing QA walkthrough video capture + HTTP 206 playback", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-ext-lock-live-qa-"));
    const storePath = join(tmp, "lion-project.sqlite");
    const lockPath = `${storePath}.merge.lock`;
    try {
      // 1. Live CLI without external lock
      const cliIdle = spawnSync(
        "bun",
        [
          "run",
          "packages/metrics/ops.ts",
          "--once-snapshot",
          "--store",
          storePath,
        ],
        { cwd: REPOSITORY, encoding: "utf8", env: cleanGitEnv() }
      );
      expect(cliIdle.status).toBe(0);
      const snapIdle = JSON.parse(cliIdle.stdout) as {
        readonly externalMergeLock?: ExternalMergeQueueLockInfo | undefined;
      };
      expect(snapIdle.externalMergeLock).toBeUndefined();

      // 2. Write live foreign merge lock (process.ppid) and verify live CLI
      const foreignPid = process.ppid;
      expect(foreignPid).toBeGreaterThan(0);
      expect(foreignPid).not.toBe(process.pid);
      writeFileSync(
        lockPath,
        JSON.stringify({
          holder: "merge-main",
          pid: foreignPid,
          startedAtMs: Date.now() - 125_000,
        }),
        "utf8"
      );

      const cliActive = spawnSync(
        "bun",
        [
          "run",
          "packages/metrics/ops.ts",
          "--once-snapshot",
          "--store",
          storePath,
        ],
        { cwd: REPOSITORY, encoding: "utf8", env: cleanGitEnv() }
      );
      expect(cliActive.status).toBe(0);
      const snapActive = JSON.parse(cliActive.stdout) as {
        readonly externalMergeLock?: ExternalMergeQueueLockInfo | undefined;
      };
      expect(snapActive.externalMergeLock?.holder).toBe("merge-main");
      expect(snapActive.externalMergeLock?.pid).toBe(foreignPid);
      expect(snapActive.externalMergeLock?.lockPath).toBe(lockPath);
      expect(snapActive.externalMergeLock?.elapsedMs).toBeGreaterThanOrEqual(
        120_000
      );

      // 3. Live Mission Control server + automated Playwright QA walkthrough video capture
      const srv = await startOpsServer({
        authToken: "ext-lock-live-qa-token",
        autoDrainWorkers: false,
        autoLandBranches: false,
        autoPushMain: false,
        autoUpgradeOnCodeChange: false,
        includeInitialRoadmap: false,
        passiveMirror: true,
        pollIntervalMs: 0,
        port: 0,
        repoRoot: REPOSITORY,
        researchIntervalMin: 0,
        storePath,
      });
      try {
        const apiSnapResp = await fetch(`${srv.url}/api/ops/snapshot`, {
          headers: { Authorization: `Bearer ${srv.authToken}` },
        });
        expect(apiSnapResp.status).toBe(200);
        const apiSnap = (await apiSnapResp.json()) as {
          readonly externalMergeLock?: ExternalMergeQueueLockInfo | undefined;
        };
        expect(apiSnap.externalMergeLock?.holder).toBe("merge-main");
        expect(apiSnap.externalMergeLock?.pid).toBe(foreignPid);

        const h = await openSharedQueueSession(REPOSITORY, storePath);
        try {
          const qaRes = await captureQaVideoForTask(h.session, {
            authToken: srv.authToken,
            commitSha: "582075d990f32374eb1f553d77f61697c31d7494",
            epoch: 1,
            opsBaseUrl: srv.url,
            repoRoot: REPOSITORY,
            storePath,
            surface: "ops",
            targetUrl: `${srv.url}/#queue`,
            taskId: "fix-ops-external-merge-lock-visibility",
            touchedSummary:
              "packages/metrics/ops/app.lion.json packages/metrics/src/merge-queue-cli.ts packages/metrics/src/ops-snapshot.ts",
          });
          expect(qaRes.passed).toBe(true);
          expect(qaRes.oraclePassed).toBe(true);
          expect(qaRes.oracleViolations).toBe(0);
          expect(qaRes.consoleErrors).toEqual([]);
          expect(qaRes.pageErrors).toEqual([]);
          expect(qaRes.videoFile).toBeTruthy();
          expect(qaRes.posterFile).toBeTruthy();
          expect(
            existsSync(join(tmp, "lion-qa-media", qaRes.videoFile ?? ""))
          ).toBe(true);
          expect(
            existsSync(join(tmp, "lion-qa-media", qaRes.posterFile ?? ""))
          ).toBe(true);

          const arts = await queryWorkQaArtifacts(h.session);
          expect(
            arts.some(
              (a) =>
                a.taskId === "fix-ops-external-merge-lock-visibility" &&
                a.kind === "video" &&
                a.passed
            )
          ).toBe(true);
          expect(
            arts.some(
              (a) =>
                a.taskId === "fix-ops-external-merge-lock-visibility" &&
                a.kind === "poster" &&
                a.passed
            )
          ).toBe(true);

          const mediaResp = await fetch(
            `${srv.url}/api/ops/qa-media/${encodeURIComponent(qaRes.videoFile ?? "")}`,
            {
              headers: {
                Authorization: `Bearer ${srv.authToken}`,
                Range: "bytes=0-1023",
              },
            }
          );
          expect(mediaResp.status).toBe(206);
          expect(mediaResp.headers.get("content-range")).toContain("bytes 0-");

          const posterResp = await fetch(
            `${srv.url}/api/ops/qa-media/${encodeURIComponent(qaRes.posterFile ?? "")}`,
            {
              headers: { Authorization: `Bearer ${srv.authToken}` },
            }
          );
          expect(posterResp.status).toBe(200);
        } finally {
          h.close();
        }

        // 4. Live headless Chromium verification of #queue active -> idle transition & layout oracle
        const pw = await import("playwright");
        const browser = await pw.chromium.launch({ headless: true });
        try {
          const ctx = await browser.newContext({
            extraHTTPHeaders: { Authorization: `Bearer ${srv.authToken}` },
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

          const resp = await page.goto(`${srv.url}/#queue`, {
            timeout: 20_000,
            waitUntil: "networkidle",
          });
          expect(resp?.status() ?? 200).toBeLessThan(400);
          await page.waitForSelector(
            '[data-ui-key="ops-mq-external-lock-banner"]',
            { timeout: 10_000 }
          );

          const bannerText = await page
            .locator('[data-ui-key="ops-mq-external-lock-banner"]')
            .innerText();
          const badgeText = await page
            .locator('[data-ui-key="ops-mq-external-lock-badge"]')
            .innerText();
          expect(bannerText).toContain(
            "Background landing serialized by active merge lock"
          );
          expect(bannerText).toContain("merge-main");
          expect(bannerText).toContain(`PID ${foreignPid}`);
          expect(bannerText).toContain(lockPath);
          expect(badgeText).toContain("Serialized by merge-main");
          expect(badgeText).toContain(`PID ${foreignPid}`);

          const uiSnap = (await page.evaluate(
            `(${BROWSER_SNAPSHOT_SCRIPT})("qa-external-merge-lock-queue")`
          )) as {
            readonly horizontalOverflow?: boolean;
            readonly nodes?: readonly {
              readonly occluded?: boolean;
              readonly overflowsContainer?: boolean;
              readonly visible?: boolean;
            }[];
          };
          const badNodes = (uiSnap.nodes ?? []).filter(
            (n) =>
              n.visible === true &&
              (n.overflowsContainer === true || n.occluded === true)
          );
          expect(uiSnap.horizontalOverflow).toBe(false);
          expect(badNodes).toEqual([]);

          // Release external merge lock -> refresh -> reload #queue -> banner & badge must disappear
          unlinkSync(lockPath);
          const refreshResp = await fetch(
            `${srv.url}/api/ops/action?tab=queue`,
            {
              body: JSON.stringify({ action: { type: "refresh" } }),
              headers: {
                Authorization: `Bearer ${srv.authToken}`,
                "Content-Type": "application/json",
                "X-Lion-Ops": "1",
              },
              method: "POST",
            }
          );
          expect(refreshResp.status).toBe(200);

          await page.reload({ waitUntil: "networkidle" });
          await page.waitForTimeout(300);
          expect(
            await page
              .locator('[data-ui-key="ops-mq-external-lock-banner"]')
              .count()
          ).toBe(0);
          expect(
            await page
              .locator('[data-ui-key="ops-mq-external-lock-badge"]')
              .count()
          ).toBe(0);
          expect(consoleErrors).toEqual([]);
          expect(pageErrors).toEqual([]);
          await ctx.close();
        } finally {
          await browser.close();
        }
      } finally {
        await srv.close();
      }
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  }, 60_000);
});
