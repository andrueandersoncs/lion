import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { gitExec } from "../git-env.ts";
import {
  ensureFreshBuiltPackagesForHotReload,
  evaluateOpsHotReloadTick,
  OPS_WATCHED_PATHS,
  runSupervisedHotReloadLoop,
  tryAutoFastForwardCheckout,
} from "../hot-reload.ts";
import { resolveGitSha } from "../merge-queue-cli.ts";
import { runOpsFormalVerificationAsync } from "../ops-ui.ts";
import { reconcileOpsZeroClickAutonomyTick } from "../ops-zero-click-autonomy.ts";
import {
  captureQaVideoForTask,
  resolveStaticQaContentType,
  selectDefaultQaTargetUrl,
  startEphemeralQaStaticServer,
  startStaticQaServerForFileUrl,
} from "../qa-video-capture.ts";
import { REPOSITORY } from "../sources.ts";

const LOOPBACK_HTTP_RE = /^http:\/\/127\.0\.0\.1:\d+$/;
const LOOPBACK_UPDATES_URL_RE = /^http:\/\/127\.0\.0\.1:\d+\/updates\.html$/;

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(12),
  Schema.isPattern(/^[a-z0-9]+$/)
);

const surfaceArb = Schema.Literals(["docs", "updates", "site", "blog", "ops"]);

const slashCountArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(3)
);

const createFakeDistWorkspace = (
  root: string,
  srcVersion: string,
  failBuild = false
): void => {
  mkdirSync(join(root, "packages/demo/src"), { recursive: true });
  mkdirSync(join(root, "packages/demo/dist"), { recursive: true });
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    `${JSON.stringify(
      {
        name: "fake-hot-reload-workspace",
        private: true,
        scripts: {
          build: "bun run scripts/build.ts",
        },
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  writeFileSync(
    join(root, "scripts/build.ts"),
    failBuild
      ? 'console.error("simulated build failure"); process.exit(1);\n'
      : [
          'import { mkdirSync, readFileSync, writeFileSync } from "node:fs";',
          'import { join } from "node:path";',
          "const root = process.cwd();",
          'const src = readFileSync(join(root, "packages/demo/src/index.ts"), "utf8");',
          'mkdirSync(join(root, "packages/demo/dist"), { recursive: true });',
          'writeFileSync(join(root, "packages/demo/dist/index.mjs"), src + "// built\\n", "utf8");',
          'writeFileSync(join(root, ".build-invocations.log"), process.argv.slice(2).join(" ") + "\\n", { flag: "a" });',
        ].join("\n"),
    "utf8"
  );
  writeFileSync(
    join(root, "packages/demo/package.json"),
    `${JSON.stringify(
      {
        main: "./dist/index.mjs",
        name: "@demo/pkg",
        scripts: {
          build: "tsdown",
        },
      },
      null,
      2
    )}\n`,
    "utf8"
  );
  const srcPath = join(root, "packages/demo/src/index.ts");
  const distPath = join(root, "packages/demo/dist/index.mjs");
  writeFileSync(srcPath, `export const VERSION = "${srcVersion}";\n`, "utf8");
  writeFileSync(
    distPath,
    `export const VERSION = "${srcVersion}";\n// built\n`,
    "utf8"
  );
  const nowSec = Date.now() / 1000;
  utimesSync(srcPath, nowSec - 10, nowSec - 10);
  utimesSync(
    join(root, "packages/demo/package.json"),
    nowSec - 10,
    nowSec - 10
  );
  utimesSync(distPath, nowSec + 5, nowSec + 5);
};

describe("Loopback HTTP QA video capture and hot-reload stale dist rebuilds", () => {
  it.prop(
    "selectDefaultQaTargetUrl rewrites docs targets under staticBaseUrl without file:// and resolveStaticQaContentType maps static web extensions",
    {
      slashCount: slashCountArb,
      slug: slugArb,
      surface: surfaceArb,
    },
    ({ slashCount, slug, surface }) => {
      const tmp = mkdtempSync(join(tmpdir(), `lion-qa-url-${slug}-`));
      try {
        mkdirSync(join(tmp, "docs"), { recursive: true });
        writeFileSync(join(tmp, "docs/index.html"), "<h1>index</h1>", "utf8");
        writeFileSync(
          join(tmp, "docs/updates.html"),
          "<h1>updates</h1>",
          "utf8"
        );

        const staticBase = `http://127.0.0.1:4321${"/".repeat(slashCount)}`;
        const opsBase = "http://127.0.0.1:3040";

        const httpTarget = selectDefaultQaTargetUrl(
          tmp,
          surface,
          slug,
          opsBase,
          undefined,
          staticBase
        );
        expect(httpTarget.includes("file://")).toBe(false);
        if (surface === "ops") {
          expect(httpTarget).toBe(opsBase);
        } else if (surface === "updates") {
          expect(httpTarget).toBe("http://127.0.0.1:4321/updates.html");
        } else {
          expect(httpTarget).toBe("http://127.0.0.1:4321/index.html");
        }

        expect(resolveStaticQaContentType(`${slug}.html`)).toBe(
          "text/html; charset=utf-8"
        );
        expect(resolveStaticQaContentType(`${slug}.htm`)).toBe(
          "text/html; charset=utf-8"
        );
        expect(resolveStaticQaContentType(`${slug}.js`)).toBe(
          "application/javascript; charset=utf-8"
        );
        expect(resolveStaticQaContentType(`${slug}.mjs`)).toBe(
          "application/javascript; charset=utf-8"
        );
        expect(resolveStaticQaContentType(`${slug}.css`)).toBe(
          "text/css; charset=utf-8"
        );
        expect(resolveStaticQaContentType(`${slug}.json`)).toBe(
          "application/json; charset=utf-8"
        );
        expect(resolveStaticQaContentType(`${slug}.wasm`)).toBe(
          "application/wasm"
        );
        expect(resolveStaticQaContentType(`${slug}.woff`)).toBe("font/woff");
        expect(resolveStaticQaContentType(`${slug}.woff2`)).toBe("font/woff2");
        expect(resolveStaticQaContentType(`${slug}.unknown`)).toBe(
          "application/octet-stream"
        );
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "startEphemeralQaStaticServer binds 127.0.0.1:0, serves assets with security headers, rejects traversal and writes, and closes cleanly",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qa-srv-${slug}-`));
        const siteDir = join(tmp, "docs");
        const nestedDir = join(siteDir, "sub");
        mkdirSync(nestedDir, { recursive: true });
        writeFileSync(join(tmp, "secret.txt"), `secret-${slug}`, "utf8");
        writeFileSync(
          join(siteDir, "index.html"),
          `<!doctype html><title>${slug}</title>`,
          "utf8"
        );
        writeFileSync(
          join(nestedDir, "index.html"),
          `<!doctype html><title>sub-${slug}</title>`,
          "utf8"
        );
        writeFileSync(
          join(siteDir, "data.json"),
          JSON.stringify({ ok: true, slug }),
          "utf8"
        );
        writeFileSync(
          join(siteDir, "app.js"),
          `export const slug = "${slug}";\n`,
          "utf8"
        );
        const srv = await startEphemeralQaStaticServer(siteDir, "index.html");
        try {
          expect(srv.port).toBeGreaterThan(0);
          expect(srv.baseUrl).toMatch(LOOPBACK_HTTP_RE);
          expect(srv.url).toBe(`${srv.baseUrl}/index.html`);

          const htmlRes = await fetch(`${srv.baseUrl}/index.html`);
          expect(htmlRes.status).toBe(200);
          expect(htmlRes.headers.get("content-type")).toBe(
            "text/html; charset=utf-8"
          );
          expect(htmlRes.headers.get("x-content-type-options")).toBe("nosniff");
          expect(htmlRes.headers.get("cache-control")).toBe("no-store");
          expect(htmlRes.headers.get("referrer-policy")).toBe("no-referrer");
          expect(await htmlRes.text()).toContain(slug);

          const dirRes = await fetch(`${srv.baseUrl}/sub`);
          expect(dirRes.status).toBe(200);
          expect(await dirRes.text()).toContain(`sub-${slug}`);

          const jsonRes = await fetch(`${srv.baseUrl}/data.json`);
          expect(jsonRes.status).toBe(200);
          expect(jsonRes.headers.get("content-type")).toBe(
            "application/json; charset=utf-8"
          );
          expect(await jsonRes.json()).toEqual({ ok: true, slug });

          const headRes = await fetch(`${srv.baseUrl}/app.js`, {
            method: "HEAD",
          });
          expect(headRes.status).toBe(200);
          expect(headRes.headers.get("content-type")).toBe(
            "application/javascript; charset=utf-8"
          );
          expect(await headRes.text()).toBe("");

          const postRes = await fetch(`${srv.baseUrl}/index.html`, {
            method: "POST",
          });
          expect(postRes.status).toBe(405);

          const rawTravStatus = await new Promise<number>(
            (resolveStatus, reject) => {
              const req = httpRequest(
                {
                  host: "127.0.0.1",
                  method: "GET",
                  path: "/../secret.txt",
                  port: srv.port,
                },
                (res) => {
                  res.resume();
                  resolveStatus(res.statusCode ?? 0);
                }
              );
              req.on("error", reject);
              req.end();
            }
          );
          expect(rawTravStatus).toBe(403);

          const encodedTravRes = await fetch(
            `${srv.baseUrl}/%2e%2e%2fsecret.txt`
          );
          expect(encodedTravRes.status).toBe(403);
          expect(await encodedTravRes.text()).not.toContain(`secret-${slug}`);

          const missRes = await fetch(`${srv.baseUrl}/missing-${slug}.html`);
          expect(missRes.status).toBe(404);
        } finally {
          await srv.close();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "startStaticQaServerForFileUrl and captureQaVideoForTask serve local docs/updates.html over ephemeral 127.0.0.1:0 HTTP so ES module fetch() passes with 0 errors and shuts down in finally",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qa-http-${slug}-`));
        try {
          mkdirSync(join(tmp, "docs"), { recursive: true });
          writeFileSync(
            join(tmp, "docs/data.json"),
            JSON.stringify({ ok: true, slug }),
            "utf8"
          );
          writeFileSync(
            join(tmp, "docs/updates.js"),
            [
              'const resp = await fetch("./data.json");',
              'if (!resp.ok) throw new Error("HTTP " + resp.status);',
              "const data = await resp.json();",
              'document.getElementById("status").textContent = "loaded:" + data.slug;',
            ].join("\n"),
            "utf8"
          );
          const updatesPath = join(tmp, "docs/updates.html");
          writeFileSync(
            updatesPath,
            `<!doctype html><html><body><main><h1>Updates ${slug}</h1><p id="status">loading</p></main><script type="module" src="./updates.js"></script></body></html>`,
            "utf8"
          );

          // Also verify plain filesystem path works in startStaticQaServerForFileUrl
          const directSrv = await startStaticQaServerForFileUrl(
            updatesPath,
            tmp
          );
          try {
            expect(directSrv.url).toMatch(LOOPBACK_UPDATES_URL_RE);
            const r = await fetch(directSrv.url);
            expect(r.status).toBe(200);
          } finally {
            await directSrv.close();
          }

          const res = await captureQaVideoForTask(undefined, {
            commitSha: "abcdef1234",
            epoch: 1,
            repoRoot: tmp,
            storePath: join(tmp, "lion-project.sqlite"),
            surface: "updates",
            taskId: `http-qa-${slug}`,
            touchedSummary: "docs/updates.html",
          });

          expect(res.targetUrl).toMatch(LOOPBACK_UPDATES_URL_RE);
          expect(res.targetUrl.includes("file://")).toBe(false);
          expect(res.passed).toBe(true);
          expect(res.consoleErrors).toEqual([]);
          expect(res.pageErrors).toEqual([]);
          expect(res.videoFile).toBeTruthy();
          expect(res.posterFile).toBeTruthy();

          // Ephemeral server must already be closed in finally
          let closedError = false;
          try {
            await fetch(res.targetUrl);
          } catch {
            closedError = true;
          }
          expect(closedError).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it("ensureFreshBuiltPackagesForHotReload reports rebuiltCount=0 when a stale package rebuild fails", () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-hr-dist-fail-"));
    try {
      createFakeDistWorkspace(tmp, "v1", true);
      rmSync(join(tmp, "packages/demo/dist/index.mjs"), { force: true });
      const res = ensureFreshBuiltPackagesForHotReload(tmp, "test-fail");
      expect(res.ok).toBe(false);
      expect(res.packages).toEqual(["@demo/pkg"]);
      expect(res.rebuiltCount).toBe(0);
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  it.effect(
    "runSupervisedHotReloadLoop rebuilds stale dist/ on crash retries and succeeds on retry",
    () =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-hr-crash-dist-"));
        try {
          createFakeDistWorkspace(tmp, "v1");
          const entryPath = join(tmp, "supervised-entry.ts");
          const attemptLog = join(tmp, "attempts.txt");
          writeFileSync(
            entryPath,
            [
              'import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";',
              'import { join } from "node:path";',
              "const root = process.cwd();",
              'const attemptFile = join(root, "attempts.txt");',
              'const attempt = existsSync(attemptFile) ? readFileSync(attemptFile, "utf8").trim().split("\\n").filter(Boolean).length + 1 : 1;',
              'writeFileSync(attemptFile, String(attempt) + "\\n", { flag: "a" });',
              'const srcPath = join(root, "packages/demo/src/index.ts");',
              'const distPath = join(root, "packages/demo/dist/index.mjs");',
              "if (attempt === 1) {",
              '  writeFileSync(srcPath, \'export const VERSION = "v2-after-crash";\\n\', "utf8");',
              "  rmSync(distPath, { force: true });",
              "  process.exit(1);",
              "}",
              'const distContent = existsSync(distPath) ? readFileSync(distPath, "utf8") : "";',
              'if (!distContent.includes("v2-after-crash")) {',
              "  process.exit(2);",
              "}",
              "process.exit(0);",
            ].join("\n"),
            "utf8"
          );

          const exitCode = await runSupervisedHotReloadLoop({
            argv: [],
            childEnvKey: "LION_TEST_CHILD",
            cwd: tmp,
            entryScript: entryPath,
            label: "test-daemon",
            maxCrashes: 3,
            repoRoot: tmp,
            retryDelayMs: 50,
          });

          expect(exitCode).toBe(0);
          expect(readFileSync(attemptLog, "utf8").trim().split("\n")).toEqual([
            "1",
            "2",
          ]);
          expect(
            readFileSync(join(tmp, "packages/demo/dist/index.mjs"), "utf8")
          ).toContain("v2-after-crash");
          expect(
            readFileSync(join(tmp, ".build-invocations.log"), "utf8")
          ).toContain("--filter=@demo/pkg");
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it("tryAutoFastForwardCheckout rebuilds stale dist/ automatically on post-merge landing", () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-hr-post-merge-dist-"));
    try {
      expect(gitExec(tmp, ["init", "-b", "main"]).ok).toBe(true);
      expect(
        gitExec(tmp, ["config", "user.email", "hot-reload@lionlang.dev"]).ok
      ).toBe(true);
      expect(
        gitExec(tmp, ["config", "user.name", "Lion Hot Reload Test"]).ok
      ).toBe(true);
      writeFileSync(
        join(tmp, ".gitignore"),
        "packages/*/dist/\n.build-invocations.log\n",
        "utf8"
      );
      createFakeDistWorkspace(tmp, "v1");
      expect(
        gitExec(tmp, [
          "add",
          ".gitignore",
          "package.json",
          "scripts/build.ts",
          "packages/demo/package.json",
          "packages/demo/src/index.ts",
        ]).ok
      ).toBe(true);
      expect(gitExec(tmp, ["commit", "-m", "init workspace"]).ok).toBe(true);
      const bootSha = resolveGitSha(tmp, "HEAD");

      // Advance refs/heads/main from a detached commit updating packages/demo/src/index.ts
      expect(gitExec(tmp, ["checkout", "--detach", bootSha]).ok).toBe(true);
      const srcPath = join(tmp, "packages/demo/src/index.ts");
      writeFileSync(
        srcPath,
        'export const VERSION = "v2-post-merge";\n',
        "utf8"
      );
      expect(gitExec(tmp, ["add", "packages/demo/src/index.ts"]).ok).toBe(true);
      expect(gitExec(tmp, ["commit", "-m", "feat: update demo src"]).ok).toBe(
        true
      );
      const nextSha = resolveGitSha(tmp, "HEAD");
      expect(gitExec(tmp, ["checkout", "main"]).ok).toBe(true);
      // Re-set dist mtime older than upcoming post-merge checkout
      const oldSec = Date.now() / 1000 - 30;
      utimesSync(join(tmp, "packages/demo/dist/index.mjs"), oldSec, oldSec);
      expect(gitExec(tmp, ["update-ref", "refs/heads/main", nextSha]).ok).toBe(
        true
      );

      const upgraded = tryAutoFastForwardCheckout(
        tmp,
        "main",
        0,
        true,
        bootSha
      );
      expect(upgraded.upgraded).toBe(true);
      expect(upgraded.reason).toBe("sync-updated-ref");
      expect(upgraded.distRefresh?.ok).toBe(true);
      expect(upgraded.distRefresh?.rebuiltCount).toBe(1);
      expect(upgraded.distRefresh?.packages).toEqual(["@demo/pkg"]);
      expect(
        readFileSync(join(tmp, "packages/demo/dist/index.mjs"), "utf8")
      ).toContain("v2-post-merge");
      expect(existsSync(join(tmp, ".build-invocations.log"))).toBe(true);
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  it("Mission Control OPS_WATCHED_PATHS, evaluateOpsHotReloadTick distRefresh, and AGENTS/guidelines docs wire both capabilities", () => {
    for (const rel of [
      "packages/metrics/src/dist-freshness.ts",
      "packages/metrics/src/ops-autonomy-data.ts",
      "packages/metrics/src/ops-zero-click-autonomy.ts",
      "packages/metrics/src/qa-video-capture.ts",
      "packages/metrics/src/qa-video-kernel.ts",
    ]) {
      expect(OPS_WATCHED_PATHS).toContain(rel);
    }

    const tmp = mkdtempSync(join(tmpdir(), "lion-hr-ops-tick-dist-"));
    try {
      expect(gitExec(tmp, ["init", "-b", "main"]).ok).toBe(true);
      expect(
        gitExec(tmp, ["config", "user.email", "hot-reload@lionlang.dev"]).ok
      ).toBe(true);
      expect(
        gitExec(tmp, ["config", "user.name", "Lion Hot Reload Test"]).ok
      ).toBe(true);
      writeFileSync(
        join(tmp, ".gitignore"),
        "packages/*/dist/\n.build-invocations.log\n",
        "utf8"
      );
      createFakeDistWorkspace(tmp, "v1");
      expect(
        gitExec(tmp, [
          "add",
          ".gitignore",
          "package.json",
          "scripts/build.ts",
          "packages/demo/package.json",
          "packages/demo/src/index.ts",
        ]).ok
      ).toBe(true);
      expect(gitExec(tmp, ["commit", "-m", "init"]).ok).toBe(true);
      const bootSha = resolveGitSha(tmp, "HEAD");

      expect(gitExec(tmp, ["checkout", "--detach", bootSha]).ok).toBe(true);
      writeFileSync(
        join(tmp, "packages/demo/src/index.ts"),
        'export const VERSION = "v2-ops-tick";\n',
        "utf8"
      );
      expect(gitExec(tmp, ["add", "packages/demo/src/index.ts"]).ok).toBe(true);
      expect(gitExec(tmp, ["commit", "-m", "feat: ops tick upgrade"]).ok).toBe(
        true
      );
      const nextSha = resolveGitSha(tmp, "HEAD");
      expect(gitExec(tmp, ["checkout", "main"]).ok).toBe(true);
      const oldSec = Date.now() / 1000 - 30;
      utimesSync(join(tmp, "packages/demo/dist/index.mjs"), oldSec, oldSec);
      expect(gitExec(tmp, ["update-ref", "refs/heads/main", nextSha]).ok).toBe(
        true
      );

      const tick = evaluateOpsHotReloadTick(tmp, "fp", bootSha, 0, true, true);
      expect(tick.ffUpgraded).toBe(true);
      expect(tick.shouldReload).toBe(true);
      expect(tick.distRefresh?.ok).toBe(true);
      expect(tick.distRefresh?.rebuiltCount).toBe(1);
      expect(tick.distRefresh?.packages).toEqual(["@demo/pkg"]);
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }

    const agentsDoc = readFileSync(join(REPOSITORY, "AGENTS.md"), "utf8");
    expect(agentsDoc).toContain("127.0.0.1:0");
    expect(agentsDoc).toContain("stale `dist/`");
    const mcDoc = readFileSync(
      join(REPOSITORY, "guidelines/mission-control.md"),
      "utf8"
    );
    expect(mcDoc).toContain("startEphemeralQaStaticServer");
    expect(mcDoc).toContain("ensureFreshBuiltPackagesForHotReload");
  });

  it.effect(
    "reconcileOpsZeroClickAutonomyTick forwards opsBaseUrl, authToken, and touchedSummary to live loopback QA capture",
    () =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-zc-qa-loopback-"));
        const receivedAuth: string[] = [];
        const server = createServer((req, res) => {
          receivedAuth.push(String(req.headers.authorization ?? ""));
          res.writeHead(200, {
            Connection: "close",
            "Content-Type": "text/html; charset=utf-8",
          });
          res.end(
            "<!doctype html><html><body><h1>Mission Control QA</h1></body></html>"
          );
        });
        try {
          await new Promise<void>((resolveListen, rejectListen) => {
            server.once("error", rejectListen);
            server.listen(0, "127.0.0.1", () => resolveListen());
          });
          const addr = server.address() as AddressInfo;
          const opsBaseUrl = `http://127.0.0.1:${addr.port}`;
          const authToken = "tok-zero-click-loopback-qa";
          const storePath = join(tmp, "lion-project.sqlite");
          const fakeSnap = {
            alignment: {
              liveQaItems: [
                {
                  changedFiles: ["packages/metrics/ops/app.lion.json"],
                  commitSha: "abcdef1234",
                  commitSubject: "feat(ops): wire loopback QA",
                  diffPreview: "",
                  diffStat: "",
                  epoch: 1,
                  fileStat: "",
                  flagged: false,
                  landedMs: Date.now(),
                  surface: "ops",
                  taskId: "qa-loopback-ops-wire",
                  title: "Wire ops loopback QA",
                  touchedSummary: "ops dashboard",
                  verifyTarget: "ops",
                },
              ],
            },
            autonomyData: {
              qaMediaByTask: {},
            },
            tasks: [],
            workerBranches: [],
          } as unknown as Parameters<
            typeof reconcileOpsZeroClickAutonomyTick
          >[2];

          const report = await reconcileOpsZeroClickAutonomyTick(
            tmp,
            storePath,
            fakeSnap,
            Date.now(),
            true,
            opsBaseUrl,
            authToken
          );
          expect(report.capturedQaVideos).toEqual(["qa-loopback-ops-wire"]);
          expect(receivedAuth).toContain(`Bearer ${authToken}`);
        } finally {
          server.closeAllConnections();
          await new Promise<void>((resolveClose) =>
            server.close(() => resolveClose())
          );
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it.effect(
    "Mission Control #proofs verifies all qa-video-loopback-and-hot-reload-dist formal and TLA+ proofs",
    () =>
      Effect.promise(async () => {
        const checks = await runOpsFormalVerificationAsync(REPOSITORY, true);
        const expectedNames = [
          "qa_video:bearer_token_static_isolation",
          "qa_video:loopback_http_routing",
          "hot_reload:dist_rebuild_lifecycle_and_dedup",
          "qa_video_hot_reload:smt_safety_invariant",
          "tla:hot_reload_dist_fresh_before_launch",
          "tla:buggy_file_url_qa_cors_caught",
          "tla:buggy_crash_retry_without_dist_rebuild_caught",
          "tla:hot_reload_dist_recovery_liveness",
          "tla:hot_reload_dist_recovery_refines",
        ];
        for (const name of expectedNames) {
          const found = checks.find((c) => c.name === name);
          expect(found, `missing Mission Control proof ${name}`).toBeDefined();
          expect(found?.holds).toBe(true);
          expect(found?.valid).toBe(true);
        }
      })
  );
});
