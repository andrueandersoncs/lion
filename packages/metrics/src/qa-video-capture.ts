// Generated from specs/metrics/qa-video-capture.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/metrics/src/qa-video-capture.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { shouldTriggerQaFixTask } from "./ops-autonomy-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { isQaMediaFilenameAllowed, isSafeQaStaticRelPath, QA_VIDEO_HEIGHT, QA_VIDEO_WIDTH, qaStaticContentType } from "./qa-video-kernel.ts";
import { enqueueWorkTask, queryRows, recordWorkQaArtifact } from "./work-queue.ts";
import { sanitizeBranchSegment } from "./worker-cli-helpers.ts";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";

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

interface LoopbackStaticServer {
  readonly close: () => Promise<void>;
  readonly url: string;
}

export const resolveSharedQaMediaDir = (repoRoot: string, storePath?: string | undefined): string =>
  join(dirname(resolveSharedProjectDbPath(repoRoot, storePath)), "lion-qa-media");

export const selectDefaultQaTargetUrl = (repoRoot: string, surface: string, touchedSummary: string, opsBaseUrl?: string | undefined): string => {
  const lower = (`${surface} ${touchedSummary}`).toLowerCase();
  if ((opsBaseUrl && (opsBaseUrl.length > 0)) && lower.includes("ops")) {
    return opsBaseUrl;
  }
  if (lower.includes("updates")) {
    const updatesPath = join(repoRoot, "docs", "updates.html");
    if (existsSync(updatesPath)) {
      return `file://${updatesPath}`;
    }
  }
  if ((lower.includes("docs") || lower.includes("site")) || lower.includes("blog")) {
    const indexPath = join(repoRoot, "docs", "index.html");
    if (existsSync(indexPath)) {
      return `file://${indexPath}`;
    }
  }
  if (opsBaseUrl && (opsBaseUrl.length > 0)) {
    return opsBaseUrl;
  }
  const fallbackIndex = join(repoRoot, "docs", "index.html");
  if (existsSync(fallbackIndex)) {
    return `file://${fallbackIndex}`;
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
    return undefined;
  }
  const files = (((readdirSync(dir)).filter(((f) => f.endsWith(".webm") || f.endsWith(".mp4")))).map(((f) => ({ "mtime": (statSync(join(dir, f))).mtimeMs, "name": f })))).sort(((a, b) => b.mtime - a.mtime));
  return files[0]?.name;
};

const startLoopbackStaticServerForFileUrl = async (targetUrl: string, repoRoot: string): Promise<LoopbackStaticServer | undefined> => {
  if (!(targetUrl.startsWith("file://"))) {
    return undefined;
  }
  let localPath: string;
  try {
    localPath = fileURLToPath(targetUrl);
  } catch (_urlErr) {
    return undefined;
  }
  if (!(existsSync(localPath))) {
    return undefined;
  }
  const docsRoot = resolve(repoRoot, "docs");
  const relToDocs = relative(docsRoot, localPath);
  const insideDocs = ((relToDocs.length > 0) && !(relToDocs.startsWith(".."))) && !(isAbsolute(relToDocs));
  const serveRoot = insideDocs ? docsRoot : dirname(localPath);
  const relEntry = insideDocs ? (relToDocs.split("\\")).join("/") : basename(localPath);
  const server = createServer(((req: IncomingMessage, res: ServerResponse) => {
  try {
    const rawUrl = req.url ?? "/";
    const qIdx = rawUrl.indexOf("?");
    const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
    const decoded = decodeURIComponent(rawPath);
    if (!(isSafeQaStaticRelPath(decoded))) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    const parts = (decoded.split("/")).filter(((seg) => seg.length > 0));
    const reqRel = parts.length > 0 ? parts.join("/") : relEntry;
    if (!(isSafeQaStaticRelPath(reqRel))) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    const candidate = resolve(serveRoot, reqRel);
    const relCheck = relative(serveRoot, candidate);
    if (relCheck.startsWith("..") || isAbsolute(relCheck)) {
      res.writeHead(403, { "content-type": "text/plain; charset=utf-8" });
      res.end("Forbidden");
      return;
    }
    if (!(existsSync(candidate)) || (statSync(candidate)).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
    const ext = (extname(candidate)).toLowerCase();
    res.writeHead(200, { "cache-control": "no-store", "content-type": qaStaticContentType(ext) });
    res.end(readFileSync(candidate));
  } catch (_reqErr) {
    res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
    res.end("Internal error");
  }
}));
  const port = await new Promise<number>(((resolvePort, rejectPort) => {
  server.once("error", rejectPort);
  return server.listen(0, "127.0.0.1", (() => {
  const addr = server.address() as { readonly port?: number } | null;
  if (((addr !== null) && ((typeof addr) === "object")) && ((typeof addr.port) === "number")) {
    resolvePort(addr.port);
  } else {
    rejectPort(new Error("Failed to bind loopback QA static server"));
  }
}));
}));
  const close = () => {
  return new Promise<void>(((resolveClose) => {
  return server.close((() => {
  return resolveClose();
}));
}));
};
  return { close, "url": `http://127.0.0.1:${port}/${relEntry}` };
};

export const captureQaVideoForTask = async (session: LionRuntimeSession | undefined, options: QaVideoCaptureOptions): Promise<QaVideoCaptureResult> => {
  const mediaDir = resolveSharedQaMediaDir(options.repoRoot, options.storePath);
  mkdirSync(mediaDir, { "recursive": true });
  const stem = buildQaMediaStem(options.taskId, options.epoch, options.commitSha);
  const tempVidDir = join(mediaDir, `.tmp-${stem}-${Date.now()}`);
  mkdirSync(tempVidDir, { "recursive": true });
  const targetUrl = options.targetUrl ?? selectDefaultQaTargetUrl(options.repoRoot, options.surface, (options.touchedSummary ?? ""), options.opsBaseUrl);
  const consoleErrors: string[] = [] as string[];
  const pageErrors: string[] = [] as string[];
  let oraclePassed = true;
  let oracleViolations = 0;
  let videoFile: string | undefined;
  let posterFile: string | undefined;
  let browser: PlaywrightBrowserLike | undefined;
  let staticServer: LoopbackStaticServer | undefined;
  try {
    staticServer = await startLoopbackStaticServerForFileUrl(targetUrl, options.repoRoot);
    const navUrl = staticServer ? staticServer.url : targetUrl;
    const pw = ((await import("playwright")) as unknown) as PlaywrightModuleLike;
    browser = await pw.chromium.launch({ "headless": true });
    const extraHeaders: Record<string, string> = {  } as Record<string, string>;
    if (options.authToken && targetUrl.startsWith("http")) {
      extraHeaders["Authorization"] = `Bearer ${options.authToken}`;
    }
    const ctx = await browser.newContext({ "extraHTTPHeaders": extraHeaders, "recordVideo": { "dir": tempVidDir, "size": { "height": QA_VIDEO_HEIGHT, "width": QA_VIDEO_WIDTH } }, "viewport": { "height": QA_VIDEO_HEIGHT, "width": QA_VIDEO_WIDTH } });
    const page = await ctx.newPage();
    page.on("console", ((msg: unknown) => {
  const m = msg as { readonly text?: () => string; readonly type?: () => string };
  if ((m.type)?.() === "error") {
    consoleErrors.push((((m.text)?.() ?? "console.error")).slice(0, 240));
  }
}));
    page.on("pageerror", ((err: unknown) => {
  return pageErrors.push(((err instanceof Error ? err.message : String(err))).slice(0, 240));
}));
    const resp = await page.goto(navUrl, { "timeout": 20_000, "waitUntil": "domcontentloaded" });
    const status = (resp?.status)?.() ?? 200;
    if ((targetUrl.startsWith("http") || navUrl.startsWith("http")) && (status >= 400)) {
      pageErrors.push(`HTTP ${status} loading ${targetUrl}`);
    }
    await page.waitForTimeout(700);
    const posterCandidate = `${stem}.png`;
    if (isQaMediaFilenameAllowed(posterCandidate)) {
      await page.screenshot({ "fullPage": false, "path": join(mediaDir, posterCandidate) });
      posterFile = posterCandidate;
    }
    try {
      const snap = await page.evaluate(`(${BROWSER_SNAPSHOT_SCRIPT})("qa-capture")`);
      if (((snap !== null) && ((typeof snap) === "object")) && Array.isArray(((snap as { readonly horizontalOverflow?: boolean; readonly nodes?: readonly { readonly occluded?: boolean; readonly overflowsContainer?: boolean; readonly visible?: boolean }[] })).nodes)) {
        const typedSnap = snap as { readonly horizontalOverflow?: boolean; readonly nodes?: readonly { readonly occluded?: boolean; readonly overflowsContainer?: boolean; readonly visible?: boolean }[] };
        const badNodes = ((typedSnap.nodes ?? [])).filter(((n) => (n.visible === true) && ((n.overflowsContainer === true) || (n.occluded === true))));
        const vCount = badNodes.length + (typedSnap.horizontalOverflow === true ? 1 : 0);
        oracleViolations = vCount;
        oraclePassed = vCount === 0;
      }
    } catch (_oracleErr) {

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
      copyFileSync(rawVidPath, join(mediaDir, videoCandidate));
      videoFile = videoCandidate;
    } else {
      const fallbackVid = findLatestVideoFileInDir(tempVidDir);
      if (fallbackVid && isQaMediaFilenameAllowed(videoCandidate)) {
        copyFileSync(join(tempVidDir, fallbackVid), join(mediaDir, videoCandidate));
        videoFile = videoCandidate;
      }
    }
  } catch (err) {
    pageErrors.push((err instanceof Error ? err.message : String(err)));
  } finally {
    if (browser !== undefined) {
      try {
        await browser.close();
      } catch (_closeErr) {
        undefined;
      }
    }
    if (staticServer !== undefined) {
      try {
        await staticServer.close();
      } catch (_srvCloseErr) {
        undefined;
      }
    }
    try {
      rmSync(tempVidDir, { "force": true, "recursive": true });
    } catch (_rmErr) {
      undefined;
    }
  }
  const passed = (((consoleErrors.length === 0) && (pageErrors.length === 0)) && (oracleViolations === 0)) && (videoFile !== undefined);
  const summary = passed ? `Automated Playwright QA passed on ${targetUrl} (0 console errors, 0 page errors, 0 oracle violations)` : `Automated Playwright QA FAILED on ${targetUrl}: consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}, oracleViolations=${oracleViolations}${pageErrors[0] ? ` (${pageErrors[0].slice(0, 120)})` : ""}`;
  let fixTaskId: string | undefined;
  if (session !== undefined) {
    const nowMs = Date.now();
    if (videoFile !== undefined) {
      await recordWorkQaArtifact(session, { "artifactId": `${stem}-video`, "commitSha": options.commitSha, "createdMs": nowMs, "epoch": options.epoch, "kind": "video", passed, "relFile": videoFile, summary, "taskId": options.taskId });
    }
    if (posterFile !== undefined) {
      await recordWorkQaArtifact(session, { "artifactId": `${stem}-poster`, "commitSha": options.commitSha, "createdMs": nowMs, "epoch": options.epoch, "kind": "poster", passed, "relFile": posterFile, summary, "taskId": options.taskId });
    }
    if (!(passed)) {
      const candidateFixId = `qa-fix-${(sanitizeBranchSegment(options.taskId)).slice(0, 36)}-${(sanitizeBranchSegment(options.commitSha)).slice(0, 8)}`;
      const existing = await queryRows(session, ["query", ["work/task", ["quote", candidateFixId], "?_t", "?_m", "?_s", "?_c"]]);
      if (shouldTriggerQaFixTask(passed, (existing.length > 0))) {
        await enqueueWorkTask(session, { "createdAtMs": nowMs, "id": candidateFixId, "magnitude": "M", "provenance": { "enqueuedBy": "qa-video-capture", "goalId": "first-pass-qa-100", "originKind": "qa_fix", "originRef": `${options.taskId}@${options.commitSha.slice(0, 8)}`, "rationale": summary.slice(0, 320) }, "title": `Fix automated live QA failure for ${options.taskId}: ${summary.slice(0, 160)}` });
        fixTaskId = candidateFixId;
      }
    }
  }
  return { consoleErrors, fixTaskId, oraclePassed, oracleViolations, pageErrors, passed, posterFile, summary, targetUrl, videoFile };
};
