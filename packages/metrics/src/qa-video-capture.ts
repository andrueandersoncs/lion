// Generated from specs/metrics/qa-video-capture.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/qa-video-capture.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { shouldTriggerQaFixTask } from "./ops-autonomy-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { isQaMediaFilenameAllowed, QA_VIDEO_HEIGHT, QA_VIDEO_WIDTH } from "./qa-video-kernel.ts";
import { enqueueWorkTask, queryRows, recordWorkQaArtifact } from "./work-queue.ts";
import { sanitizeBranchSegment } from "./worker-cli-helpers.ts";

export interface QaVideoCaptureOptions {
  readonly authToken?: string | undefined;
  readonly commitSha: string;
  readonly epoch: number;
  readonly opsBaseUrl?: string | undefined;
  readonly repoRoot: string;
  readonly storePath?: string | undefined;
  readonly surface: string;
  readonly targetUrl?: string | undefined;
  readonly taskId: string;
  readonly touchedSummary?: string | undefined;
}

export interface QaVideoCaptureResult {
  readonly consoleErrors: readonly string[];
  readonly fixTaskId?: string | undefined;
  readonly oraclePassed: boolean;
  readonly oracleViolations: number;
  readonly pageErrors: readonly string[];
  readonly passed: boolean;
  readonly posterFile?: string | undefined;
  readonly summary: string;
  readonly targetUrl: string;
  readonly videoFile?: string | undefined;
}

interface PlaywrightPageLike {
  readonly close: () => Promise<void>;
  readonly evaluate: <T>(fn: string | ((arg: unknown) => T)) => Promise<T>;
  readonly goto: (url: string, opts?: Record<string, unknown>) => Promise<{ readonly status?: () => number } | null>;
  readonly on: (event: string, cb: (arg: unknown) => void) => void;
  readonly screenshot: (opts: { readonly fullPage?: boolean; readonly path: string }) => Promise<unknown>;
  readonly video: () => { readonly path: () => Promise<string> } | null;
  readonly waitForTimeout: (ms: number) => Promise<void>;
}

interface PlaywrightContextLike {
  readonly close: () => Promise<void>;
  readonly newPage: () => Promise<PlaywrightPageLike>;
}

interface PlaywrightBrowserLike {
  readonly close: () => Promise<void>;
  readonly newContext: (opts: Record<string, unknown>) => Promise<PlaywrightContextLike>;
}

interface PlaywrightModuleLike {
  readonly chromium: {
    readonly launch: (opts: Record<string, unknown>) => Promise<PlaywrightBrowserLike>;
  };
}

export const resolveSharedQaMediaDir = (repoRoot: string, storePath?: string | undefined): string =>
  join(dirname(resolveSharedProjectDbPath(repoRoot, storePath)), "lion-qa-media");

export const selectDefaultQaTargetUrl = (repoRoot: string, surface: string, touchedSummary: string, opsBaseUrl?: string | undefined, taskId?: string | undefined): string => {
  const lower = (`${surface} ${touchedSummary}`).toLowerCase();
  if ((opsBaseUrl && (opsBaseUrl.length > 0)) && lower.includes("ops")) {
    {
      return opsBaseUrl;
    }
  }
  const companionBlog = findCompanionBlogHtmlPath(repoRoot, `${taskId ?? ""} ${touchedSummary}`);
  if (companionBlog !== undefined) {
    {
      return `file://${companionBlog}`;
    }
  }
  if (lower.includes("updates")) {
    {
      const updatesPath = join(repoRoot, "docs", "updates.html");
      if (existsSync(updatesPath)) {
        {
          return `file://${updatesPath}`;
        }
      }
    }
  }
  if ((lower.includes("docs") || lower.includes("site")) || lower.includes("blog")) {
    {
      const indexPath = join(repoRoot, "docs", "index.html");
      if (existsSync(indexPath)) {
        {
          return `file://${indexPath}`;
        }
      }
    }
  }
  if (opsBaseUrl && (opsBaseUrl.length > 0)) {
    {
      return opsBaseUrl;
    }
  }
  const fallbackIndex = join(repoRoot, "docs", "index.html");
  if (existsSync(fallbackIndex)) {
    {
      return `file://${fallbackIndex}`;
    }
  }
  return "about:blank";
};

export const buildQaMediaStem = (taskId: string, epoch: number, commitSha: string): string => {
  const seg = (sanitizeBranchSegment(taskId)).slice(0, 48);
  const sha = (sanitizeBranchSegment(commitSha)).slice(0, 10) || "head";
  return `qa-${seg}-e${Math.max(1, Math.floor(epoch))}-${sha}`;
};

export const findLatestVideoFileInDir = (dir: string): string | undefined => {
  if (!(existsSync(dir))) {
    {
      return undefined;
    }
  }
  const files = (((readdirSync(dir)).filter(((f) => f.endsWith(".webm") || f.endsWith(".mp4")))).map(((f) => ({ "mtime": (statSync(join(dir, f))).mtimeMs, "name": f })))).sort(((a, b) => b.mtime - a.mtime));
  return files[0]?.name;
};

export const captureQaVideoForTask = async (session: LionRuntimeSession | undefined, options: QaVideoCaptureOptions): Promise<QaVideoCaptureResult> => {
  const mediaDir = resolveSharedQaMediaDir(options.repoRoot, options.storePath);
  mkdirSync(mediaDir, { "recursive": true });
  const stem = buildQaMediaStem(options.taskId, options.epoch, options.commitSha);
  const tempVidDir = join(mediaDir, `.tmp-${stem}-${Date.now()}`);
  mkdirSync(tempVidDir, { "recursive": true });
  const rawTargetUrl = options.targetUrl ?? selectDefaultQaTargetUrl(options.repoRoot, options.surface, (options.touchedSummary ?? ""), options.opsBaseUrl, options.taskId);
  let targetUrl = rawTargetUrl;
  let closeStaticServer: (() => Promise<void>) | undefined;
  const consoleErrors: string[] = [] as string[];
  const pageErrors: string[] = [] as string[];
  let oraclePassed = true;
  let oracleViolations = 0;
  let videoFile: string | undefined;
  let posterFile: string | undefined;
  let browser: PlaywrightBrowserLike | undefined;
  try {
    {
      const navTarget = await resolvePlaywrightNavigationTarget(options.repoRoot, rawTargetUrl);
      targetUrl = navTarget.url;
      closeStaticServer = navTarget.close;
      const pw = ((await import("playwright")) as unknown) as PlaywrightModuleLike;
      browser = await pw.chromium.launch({ "headless": true });
      const extraHeaders: Record<string, string> = {  } as Record<string, string>;
      if (options.authToken && targetUrl.startsWith("http")) {
        {
          extraHeaders["Authorization"] = `Bearer ${options.authToken}`;
        }
      }
      const ctx = await browser.newContext({ "extraHTTPHeaders": extraHeaders, "recordVideo": { "dir": tempVidDir, "size": { "height": QA_VIDEO_HEIGHT, "width": QA_VIDEO_WIDTH } }, "viewport": { "height": QA_VIDEO_HEIGHT, "width": QA_VIDEO_WIDTH } });
      const page = await ctx.newPage();
      page.on("console", ((msg: unknown) => {
  const m = msg as { readonly text?: () => string; readonly type?: () => string };
  if ((m.type)?.() === "error") {
    {
      consoleErrors.push((((m.text)?.() ?? "console.error")).slice(0, 240));
    }
  }
}));
      page.on("pageerror", ((err: unknown) => {
  return pageErrors.push(((err instanceof Error ? err.message : String(err))).slice(0, 240));
}));
      const resp = await page.goto(targetUrl, { "timeout": 20_000, "waitUntil": "domcontentloaded" });
      const status = (resp?.status)?.() ?? 200;
      if (targetUrl.startsWith("http") && (status >= 400)) {
        {
          pageErrors.push(`HTTP ${status} loading ${targetUrl}`);
        }
      }
      await page.waitForTimeout(700);
      const posterCandidate = `${stem}.png`;
      if (isQaMediaFilenameAllowed(posterCandidate)) {
        {
          await page.screenshot({ "fullPage": false, "path": join(mediaDir, posterCandidate) });
          posterFile = posterCandidate;
        }
      }
      try {
        {
          const snap = await page.evaluate(`(${BROWSER_SNAPSHOT_SCRIPT})("qa-capture")`);
          if (((snap !== null) && ((typeof snap) === "object")) && Array.isArray(((snap as { readonly horizontalOverflow?: boolean; readonly nodes?: readonly { readonly occluded?: boolean; readonly overflowsContainer?: boolean; readonly visible?: boolean }[] })).nodes)) {
            {
              const typedSnap = snap as { readonly horizontalOverflow?: boolean; readonly nodes?: readonly { readonly occluded?: boolean; readonly overflowsContainer?: boolean; readonly visible?: boolean }[] };
              const badNodes = ((typedSnap.nodes ?? [])).filter(((n) => (n.visible === true) && ((n.overflowsContainer === true) || (n.occluded === true))));
              const vCount = badNodes.length + (typedSnap.horizontalOverflow === true ? 1 : 0);
              oracleViolations = vCount;
              oraclePassed = vCount === 0;
            }
          }
        }
      } catch (_oracleErr) {
        {

        }
      }
      await page.evaluate("window.scrollTo(0, Math.min(480, document.body.scrollHeight))");
      await page.waitForTimeout(450);
      await page.evaluate("window.scrollTo(0, 0)");
      await page.waitForTimeout(350);
      const vidHandle = page.video();
      await ctx.close();
      const rawVidPath = vidHandle ? (await vidHandle.path()) : undefined;
      const videoCandidate = `${stem}.webm`;
      if ((rawVidPath && existsSync(rawVidPath)) && isQaMediaFilenameAllowed(videoCandidate)) {
        {
          copyFileSync(rawVidPath, join(mediaDir, videoCandidate));
          videoFile = videoCandidate;
        }
      } else {
        {
          const fallbackVid = findLatestVideoFileInDir(tempVidDir);
          if (fallbackVid && isQaMediaFilenameAllowed(videoCandidate)) {
            {
              copyFileSync(join(tempVidDir, fallbackVid), join(mediaDir, videoCandidate));
              videoFile = videoCandidate;
            }
          }
        }
      }
    }
  } catch (err) {
    {
      pageErrors.push((err instanceof Error ? err.message : String(err)));
    }
  } finally {
    {
      if (browser !== undefined) {
        {
          try {
            {
              await browser.close();
            }
          } catch (_closeErr) {
            {
              undefined;
            }
          }
        }
      }
      if (closeStaticServer !== undefined) {
        {
          try {
            {
              await closeStaticServer();
            }
          } catch (_srvErr) {
            {
              undefined;
            }
          }
        }
      }
      try {
        {
          rmSync(tempVidDir, { "force": true, "recursive": true });
        }
      } catch (_rmErr) {
        {
          undefined;
        }
      }
    }
  }
  const passed = (((consoleErrors.length === 0) && (pageErrors.length === 0)) && (oracleViolations === 0)) && (videoFile !== undefined);
  const summary = passed ? `Automated Playwright QA passed on ${targetUrl} (0 console errors, 0 page errors, 0 oracle violations)` : `Automated Playwright QA FAILED on ${targetUrl}: consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}, oracleViolations=${oracleViolations}${pageErrors[0] ? ` (${pageErrors[0].slice(0, 120)})` : ""}`;
  let fixTaskId: string | undefined;
  if (session !== undefined) {
    {
      const nowMs = Date.now();
      if (videoFile !== undefined) {
        {
          await recordWorkQaArtifact(session, { "artifactId": `${stem}-video`, "commitSha": options.commitSha, "createdMs": nowMs, "epoch": options.epoch, "kind": "video", passed, "relFile": videoFile, summary, "taskId": options.taskId });
        }
      }
      if (posterFile !== undefined) {
        {
          await recordWorkQaArtifact(session, { "artifactId": `${stem}-poster`, "commitSha": options.commitSha, "createdMs": nowMs, "epoch": options.epoch, "kind": "poster", passed, "relFile": posterFile, summary, "taskId": options.taskId });
        }
      }
      if (!(passed)) {
        {
          const candidateFixId = `qa-fix-${(sanitizeBranchSegment(options.taskId)).slice(0, 36)}-${(sanitizeBranchSegment(options.commitSha)).slice(0, 8)}`;
          const existing = await queryRows(session, ["query", ["work/task", ["quote", candidateFixId], "?_t", "?_m", "?_s", "?_c"]]);
          if (shouldTriggerQaFixTask(passed, (existing.length > 0))) {
            {
              await enqueueWorkTask(session, { "createdAtMs": nowMs, "id": candidateFixId, "magnitude": "M", "provenance": { "enqueuedBy": "qa-video-capture", "goalId": "first-pass-qa-100", "originKind": "qa_fix", "originRef": `${options.taskId}@${options.commitSha.slice(0, 8)}`, "rationale": summary.slice(0, 320) }, "title": `Fix automated live QA failure for ${options.taskId}: ${summary.slice(0, 160)}` });
              fixTaskId = candidateFixId;
            }
          }
        }
      }
    }
  }
  return { consoleErrors, fixTaskId, oraclePassed, oracleViolations, pageErrors, passed, posterFile, summary, targetUrl, videoFile };
};

const mimeForStaticDoc = (filePath: string): string => {
  const ext = (extname(filePath)).toLowerCase();
  if (ext === ".html") {
    return "text/html; charset=utf-8";
  }
  if ((ext === ".js") || (ext === ".mjs")) {
    return "application/javascript; charset=utf-8";
  }
  if (ext === ".css") {
    return "text/css; charset=utf-8";
  }
  if (ext === ".json") {
    return "application/json; charset=utf-8";
  }
  if (ext === ".svg") {
    return "image/svg+xml";
  }
  if (ext === ".png") {
    return "image/png";
  }
  if (ext === ".webp") {
    return "image/webp";
  }
  if (ext === ".txt") {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
};

export const findCompanionBlogHtmlPath = (repoRoot: string, hintText: string): string | undefined => {
  const blogDir = join(repoRoot, "docs", "blog");
  if (!(existsSync(blogDir))) {
    return undefined;
  }
  const entries = ((readdirSync(blogDir)).filter(((f) => f.endsWith(".html")))).sort();
  if (entries.length === 0) {
    return undefined;
  }
  const lower = hintText.toLowerCase();
  for (const f of entries) {
    {
      const slug = f.slice(0, (f.length - 5));
      if (lower.includes(`blog/${f}`) || lower.includes(`blog/${slug}.json`)) {
        return join(blogDir, f);
      }
    }
  }
  const stopWords = new Set(["verify", "live", "capture", "walkthrough", "video", "branch", "worker", "task", "auto", "manual", "docs", "site", "blog", "index", "updates", "lion", "page", "html", "json", "from", "with", "that", "this"]);
  const rawTokens = lower.split(new RegExp("[^a-z0-9]+"));
  const tokens = Array.from(new Set(rawTokens.filter(((t) => (t.length >= 4) && !(stopWords.has(t))))));
  if (tokens.length < 2) {
    return undefined;
  }
  const minRequired = tokens.length >= 3 ? 3 : 2;
  let bestFile: string | undefined;
  let bestScore = 0;
  for (const f of entries) {
    {
      const slug = (f.slice(0, (f.length - 5))).toLowerCase();
      let score = 0;
      for (const tok of tokens) {
        if (slug.includes(tok)) {
          score += 1;
        }
      }
      if (score > bestScore) {
        {
          bestScore = score;
          bestFile = f;
        }
      }
    }
  }
  if ((bestFile !== undefined) && (bestScore >= minRequired)) {
    return join(blogDir, bestFile);
  }
  return undefined;
};

const startLoopbackStaticDocsServer = async (docsDir: string): Promise<{ readonly close: () => Promise<void>; readonly port: number }> => {
  const rootDir = resolve(docsDir);
  const rootPrefix = rootDir.endsWith(sep) ? rootDir : `${rootDir}${sep}`;
  const server: Server = createServer(((req: IncomingMessage, res: ServerResponse) => {
  const rawUrl = req.url ?? "/";
  const qIdx = rawUrl.indexOf("?");
  const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  let decoded = rawPath;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch (_decErr) {
    {

    }
  }
  const rel = decoded === "/" ? "index.html" : decoded.replace(new RegExp("^/+"), "");
  const fullPath = resolve(rootDir, rel);
  if ((fullPath !== rootDir) && !(fullPath.startsWith(rootPrefix))) {
    {
      res.statusCode = 403;
      res.end("Forbidden");
      return;
    }
  }
  if (!(existsSync(fullPath)) || (statSync(fullPath)).isDirectory()) {
    {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }
  }
  const body = readFileSync(fullPath);
  res.writeHead(200, { "content-type": mimeForStaticDoc(fullPath) });
  return res.end(body);
}));
  await new Promise(((resolveListen: (value: unknown) => void, rejectListen: (err: unknown) => void) => {
  server.once("error", rejectListen);
  return server.listen(0, "127.0.0.1", (() => resolveListen(undefined)));
}));
  const addr = server.address();
  const port = (addr !== null) && ((typeof addr) === "object") ? ((addr as { readonly port: number })).port : 0;
  return { "close": (() => new Promise(((resolveClose: (value: unknown) => void) => server.close((() => resolveClose(undefined))))) as Promise<void>), port };
};

const resolvePlaywrightNavigationTarget = async (repoRoot: string, rawTargetUrl: string): Promise<{ readonly close?: (() => Promise<void>) | undefined; readonly url: string }> => {
  if (!(rawTargetUrl.startsWith("file://"))) {
    return { "url": rawTargetUrl };
  }
  let filePath: string | undefined;
  try {
    filePath = resolve(fileURLToPath(rawTargetUrl));
  } catch (_urlErr) {
    {

    }
  }
  if (filePath === undefined) {
    return { "url": rawTargetUrl };
  }
  const docsRoot = resolve(join(repoRoot, "docs"));
  const docsPrefix = docsRoot.endsWith(sep) ? docsRoot : `${docsRoot}${sep}`;
  if (!(existsSync(docsRoot)) || !(filePath.startsWith(docsPrefix))) {
    return { "url": rawTargetUrl };
  }
  const relPath = ((relative(docsRoot, filePath)).split(sep)).join("/");
  const srv = await startLoopbackStaticDocsServer(docsRoot);
  return { "close": srv.close, "url": `http://127.0.0.1:${srv.port}/${relPath}` };
};
