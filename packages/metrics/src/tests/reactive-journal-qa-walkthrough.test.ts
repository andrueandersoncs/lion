import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { startOpsServer } from "../ops-server.ts";
import {
  captureQaVideoForTask,
  resolveSharedQaMediaDir,
  selectDefaultQaTargetUrl,
} from "../qa-video-capture.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  parseScenarioSpec,
  type ScenarioCheckRecord,
  validateScenarioResult,
} from "../scenario-qa.ts";
import { REPOSITORY } from "../sources.ts";
import { enqueueWorkTask, queryWorkQaArtifacts } from "../work-queue.ts";

const MCP_LISTEN_RE = /listening on (http:\/\/[^\s]+)/;
const WEBM_EXT_RE = /\.webm$/;
const PNG_EXT_RE = /\.png$/;

const waitForMcpServerUrl = (
  child: ReturnType<typeof spawn>
): Promise<string> =>
  new Promise((resolveUrl, rejectUrl) => {
    let stdoutBuf = "";
    let stderrBuf = "";
    const deadline = AbortSignal.timeout(15_000);
    const onDeadline = () => {
      rejectUrl(
        new Error(
          `Timed out waiting for mcp:repo HTTP server (stdout=${stdoutBuf}, stderr=${stderrBuf})`
        )
      );
    };
    deadline.addEventListener("abort", onDeadline, { once: true });
    child.stdout?.on("data", (chunk: unknown) => {
      stdoutBuf += String(chunk);
      const match = MCP_LISTEN_RE.exec(stdoutBuf);
      if (match?.[1] !== undefined) {
        deadline.removeEventListener("abort", onDeadline);
        resolveUrl(match[1]);
      }
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderrBuf += String(chunk);
    });
    child.on("exit", (code) => {
      deadline.removeEventListener("abort", onDeadline);
      rejectUrl(
        new Error(
          `mcp:repo exited early (${code ?? "signal"}): stdout=${stdoutBuf} stderr=${stderrBuf}`
        )
      );
    });
  });

describe("reactive-journal live UI/CLI QA walkthrough and scenario validation", () => {
  it("selectDefaultQaTargetUrl resolves the exact reactive-journal blog page from touchedSummary", () => {
    const resolved = selectDefaultQaTargetUrl(
      REPOSITORY,
      "docs",
      "docs/blog/reactive-journal-temporal-db-and-shared-server.html"
    );
    expect(resolved).toBe(
      `file://${join(REPOSITORY, "docs", "blog", "reactive-journal-temporal-db-and-shared-server.html")}`
    );
  });

  it("verifies live reactive-journal blog page, live ops-server UI, and live mcp:repo --replica --role worker --serve HTTP endpoint", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-rj-qa-walkthrough-"));
    const storePath = join(tmp, "lion-project.sqlite");
    const checks: ScenarioCheckRecord[] = [];
    let blogVideoFile = "";
    let opsVideoFile = "";
    let replicaRevision = 0;

    try {
      const qaHandle = await openSharedQueueSession(REPOSITORY, storePath);
      try {
        // 1. Live Playwright + oracle walkthrough on reactive-journal blog page
        const blogUrl = selectDefaultQaTargetUrl(
          REPOSITORY,
          "docs",
          "reactive-journal-temporal-db-and-shared-server"
        );
        const blogQa = await captureQaVideoForTask(qaHandle.session, {
          commitSha: "6d970303",
          epoch: 1,
          repoRoot: REPOSITORY,
          storePath,
          surface: "docs",
          targetUrl: blogUrl,
          taskId: "auto-res-df-reactive-journal-blog",
        });
        expect(blogQa.passed).toBe(true);
        expect(blogQa.consoleErrors).toEqual([]);
        expect(blogQa.pageErrors).toEqual([]);
        expect(blogQa.oraclePassed).toBe(true);
        expect(blogQa.oracleViolations).toBe(0);
        expect(blogQa.videoFile).toMatch(WEBM_EXT_RE);
        expect(blogQa.posterFile).toMatch(PNG_EXT_RE);
        const mediaDir = resolveSharedQaMediaDir(REPOSITORY, storePath);
        const blogVideoPath = join(mediaDir, blogQa.videoFile as string);
        const blogPosterPath = join(mediaDir, blogQa.posterFile as string);
        expect(existsSync(blogVideoPath)).toBe(true);
        expect(statSync(blogVideoPath).size).toBeGreaterThan(0);
        expect(existsSync(blogPosterPath)).toBe(true);
        expect(statSync(blogPosterPath).size).toBeGreaterThan(0);
        blogVideoFile = blogQa.videoFile as string;
        checks.push({
          evidence: `${blogQa.summary}; video=${blogVideoFile} (${statSync(blogVideoPath).size}B), poster=${blogQa.posterFile} (${statSync(blogPosterPath).size}B)`,
          id: "blog-reactive-journal-playwright-clean",
          status: "pass",
        });

        // 2. Live Mission Control ops-server UI Playwright + oracle walkthrough
        const ops = await startOpsServer({
          autoDrainWorkers: false,
          autoLandBranches: false,
          autoUpgradeOnCodeChange: false,
          includeInitialRoadmap: false,
          passiveMirror: true,
          pollIntervalMs: 0,
          port: 0,
          repoRoot: REPOSITORY,
          researchIntervalMin: 0,
          storePath,
          tokenPath: join(tmp, "ops.token"),
        });
        try {
          const opsQa = await captureQaVideoForTask(qaHandle.session, {
            authToken: ops.authToken,
            commitSha: "6d970303",
            epoch: 1,
            opsBaseUrl: ops.url,
            repoRoot: REPOSITORY,
            storePath,
            surface: "ops",
            targetUrl: ops.url,
            taskId: "auto-res-df-reactive-journal-ops",
          });
          expect(opsQa.passed).toBe(true);
          expect(opsQa.consoleErrors).toEqual([]);
          expect(opsQa.pageErrors).toEqual([]);
          expect(opsQa.oraclePassed).toBe(true);
          expect(opsQa.oracleViolations).toBe(0);
          expect(opsQa.videoFile).toMatch(WEBM_EXT_RE);
          expect(opsQa.posterFile).toMatch(PNG_EXT_RE);
          const opsVideoPath = join(mediaDir, opsQa.videoFile as string);
          const opsPosterPath = join(mediaDir, opsQa.posterFile as string);
          expect(existsSync(opsVideoPath)).toBe(true);
          expect(statSync(opsVideoPath).size).toBeGreaterThan(0);
          expect(existsSync(opsPosterPath)).toBe(true);
          expect(statSync(opsPosterPath).size).toBeGreaterThan(0);
          opsVideoFile = opsQa.videoFile as string;
          checks.push({
            evidence: `${opsQa.summary}; video=${opsVideoFile} (${statSync(opsVideoPath).size}B), poster=${opsQa.posterFile} (${statSync(opsPosterPath).size}B)`,
            id: "ops-server-ui-playwright-clean",
            status: "pass",
          });
        } finally {
          await ops.close();
        }

        const recordedArtifacts = await queryWorkQaArtifacts(qaHandle.session);
        expect(
          recordedArtifacts.some(
            (a) =>
              a.taskId === "auto-res-df-reactive-journal-blog" &&
              a.kind === "video" &&
              a.passed
          )
        ).toBe(true);
        expect(
          recordedArtifacts.some(
            (a) =>
              a.taskId === "auto-res-df-reactive-journal-ops" &&
              a.kind === "video" &&
              a.passed
          )
        ).toBe(true);

        // Seed a work task before starting the SWMR replica server
        await enqueueWorkTask(qaHandle.session, {
          createdAtMs: Date.now(),
          id: "qa-rj-initial-task",
          magnitude: "S",
          title: "Initial task before replica boot",
        });
      } finally {
        qaHandle.close();
      }

      // 3. Live mcp:repo --replica --role worker --serve HTTP endpoint verification
      const child = spawn(
        "bun",
        [
          "run",
          join(REPOSITORY, "packages", "metrics", "mcp-repo.ts"),
          "--store",
          storePath,
          "--replica",
          "--role",
          "worker",
          "--serve",
          "--port",
          "0",
          "--no-history",
          "--no-research",
        ],
        {
          cwd: REPOSITORY,
          stdio: ["ignore", "pipe", "pipe"],
        }
      );
      try {
        const baseUrl = await waitForMcpServerUrl(child);

        const healthRes = await fetch(`${baseUrl}/health`);
        expect(healthRes.status).toBe(200);
        const healthBody = (await healthRes.json()) as {
          readonly mode: string;
          readonly ok: boolean;
          readonly revision: number;
        };
        expect(healthBody.ok).toBe(true);
        expect(healthBody.mode).toBe("replica");
        checks.push({
          evidence: `GET ${baseUrl}/health -> 200 mode=${healthBody.mode} rev=${healthBody.revision}`,
          id: "mcp-repo-replica-worker-http-health",
          status: "pass",
        });

        const evalRes = await fetch(`${baseUrl}/v1/eval`, {
          body: JSON.stringify({
            program: [
              "query",
              ["work/task", "?id", "?title", "?mag", "?st", "?at"],
            ],
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        expect(evalRes.status).toBe(200);
        const evalBody = (await evalRes.json()) as {
          readonly value: readonly { readonly id: string }[];
        };
        expect(evalBody.value.some((r) => r.id === "qa-rj-initial-task")).toBe(
          true
        );
        checks.push({
          evidence: `POST ${baseUrl}/v1/eval -> 200 observed qa-rj-initial-task (${evalBody.value.length} rows)`,
          id: "mcp-repo-replica-worker-http-eval",
          status: "pass",
        });

        const commitRes = await fetch(`${baseUrl}/v1/commit`, {
          body: JSON.stringify({
            program: [
              "fact",
              ["work/task", "forged-worker-write", "blocked", "S", "open", 1],
            ],
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        expect(commitRes.status).toBe(403);
        const commitBody = (await commitRes.json()) as {
          readonly code: string;
          readonly tag: string;
        };
        expect(commitBody.code).toBe("forbidden");
        expect(commitBody.tag).toBe("PermissionError");
        checks.push({
          evidence: `POST ${baseUrl}/v1/commit -> 403 code=${commitBody.code} tag=${commitBody.tag}`,
          id: "mcp-repo-replica-worker-http-blocks-writes",
          status: "pass",
        });

        // External primary write + live POST /v1/sync on the replica
        const primaryHandle = await openSharedQueueSession(
          REPOSITORY,
          storePath
        );
        try {
          await enqueueWorkTask(primaryHandle.session, {
            createdAtMs: Date.now(),
            id: "qa-rj-synced-task",
            magnitude: "S",
            title: "Task written by primary after replica boot",
          });
        } finally {
          primaryHandle.close();
        }

        const syncRes = await fetch(`${baseUrl}/v1/sync`, { method: "POST" });
        expect(syncRes.status).toBe(200);
        const syncBody = (await syncRes.json()) as {
          readonly revision?: number;
        };
        const afterEvalRes = await fetch(`${baseUrl}/v1/eval`, {
          body: JSON.stringify({
            program: [
              "query",
              ["work/task", "?id", "?title", "?mag", "?st", "?at"],
            ],
          }),
          headers: { "Content-Type": "application/json" },
          method: "POST",
        });
        expect(afterEvalRes.status).toBe(200);
        const afterEvalBody = (await afterEvalRes.json()) as {
          readonly revision: number;
          readonly value: readonly { readonly id: string }[];
        };
        expect(
          afterEvalBody.value.some((r) => r.id === "qa-rj-synced-task")
        ).toBe(true);
        replicaRevision = syncBody.revision ?? afterEvalBody.revision;
        checks.push({
          evidence: `POST ${baseUrl}/v1/sync -> 200; POST /v1/eval observed qa-rj-synced-task at rev=${replicaRevision}`,
          id: "mcp-repo-replica-worker-http-sync",
          status: "pass",
        });
      } finally {
        child.kill("SIGTERM");
      }

      // 4. Validate against checked-in QA scenario spec qa/reactive-journal-temporal-db.md
      const scenarioMd = readFileSync(
        join(REPOSITORY, "qa", "reactive-journal-temporal-db.md"),
        "utf8"
      );
      const spec = parseScenarioSpec(scenarioMd);
      const validation = validateScenarioResult(spec, {
        checks,
        recorded: {
          "blog-video-file": blogVideoFile,
          "mcp-replica-revision": replicaRevision,
          "ops-video-file": opsVideoFile,
        },
      });
      expect(validation.ok).toBe(true);
      expect(validation.missingExpectIds).toEqual([]);
      expect(validation.missingRecordIds).toEqual([]);
      expect(validation.unknownIds).toEqual([]);
      expect(validation.problems).toEqual([]);
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });
});
