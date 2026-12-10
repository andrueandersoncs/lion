import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import {
  applyLoopbackHttpTimeouts,
  type LionRuntimeSession,
  listenHttpServer,
} from "@lionlang/cli/runtime";
import { BROWSER_SNAPSHOT_SCRIPT } from "@lionlang/ui/oracle";
import { shouldTriggerQaFixTask } from "./ops-autonomy-kernel.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import {
  isQaMediaFilenameAllowed,
  isQaPathWithinRoot,
  isSafeQaStaticRelPath,
  mimeTypeForQaStaticPath,
  QA_VIDEO_HEIGHT,
  QA_VIDEO_WIDTH,
  qaStaticContentType,
  resolveQaStaticContentType,
} from "./qa-video-kernel.ts";
import {
  enqueueWorkTask,
  queryRows,
  recordWorkQaArtifact,
} from "./work-queue.ts";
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
  readonly goto: (
    url: string,
    opts?: Record<string, unknown>
  ) => Promise<{ readonly status?: () => number } | null>;
  readonly on: (event: string, cb: (arg: unknown) => void) => void;
  readonly screenshot: (opts: {
    readonly fullPage?: boolean;
    readonly path: string;
  }) => Promise<unknown>;
  readonly video: () => { readonly path: () => Promise<string> } | null;
  readonly waitForTimeout: (ms: number) => Promise<void>;
}

interface PlaywrightContextLike {
  readonly close: () => Promise<void>;
  readonly newPage: () => Promise<PlaywrightPageLike>;
}

interface PlaywrightBrowserLike {
  readonly close: () => Promise<void>;
  readonly newContext: (
    opts: Record<string, unknown>
  ) => Promise<PlaywrightContextLike>;
}

interface PlaywrightModuleLike {
  readonly chromium: {
    readonly launch: (
      opts: Record<string, unknown>
    ) => Promise<PlaywrightBrowserLike>;
  };
}

export interface StaticQaServerHandle {
  readonly baseUrl: string;
  readonly close: () => Promise<void>;
  readonly port: number;
  readonly rootDir: string;
  readonly url: string;
}

export interface LocalQaStaticServerHandle {
  readonly close: () => Promise<void>;
  readonly url: string;
}

export const resolveSharedQaMediaDir = (
  repoRoot: string,
  storePath?: string | undefined
): string =>
  join(
    dirname(resolveSharedProjectDbPath(repoRoot, storePath)),
    "lion-qa-media"
  );

/** Selects the default QA target for a task, returning opsBaseUrl for ops targets or a local docs target (rewritten under staticBaseUrl when provided, or served over ephemeral 127.0.0.1:0 HTTP during captureQaVideoForTask). */
export const selectDefaultQaTargetUrl = (
  repoRoot: string,
  surface: string,
  touchedSummary: string,
  opsBaseUrl?: string | undefined,
  taskId?: string | undefined,
  staticBaseUrl?: string | undefined
): string => {
  const lower = `${surface} ${touchedSummary}`.toLowerCase();
  let cleanStaticBase: string = staticBaseUrl ?? "";
  while (cleanStaticBase.endsWith("/")) {
    cleanStaticBase = cleanStaticBase.slice(0, -1);
  }
  const hasStaticBase = cleanStaticBase.length > 0;
  if (opsBaseUrl && opsBaseUrl.length > 0 && lower.includes("ops")) {
    return opsBaseUrl;
  }
  const companionBlog = findCompanionBlogHtmlPath(
    repoRoot,
    `${taskId ?? ""} ${touchedSummary}`
  );
  if (companionBlog !== undefined) {
    if (hasStaticBase) {
      const relBlog = relative(join(repoRoot, "docs"), companionBlog)
        .split(sep)
        .map((seg) => encodeURIComponent(seg))
        .join("/");
      return `${cleanStaticBase}/${relBlog}`;
    }
    return `file://${companionBlog}`;
  }
  if (lower.includes("updates")) {
    const updatesPath = join(repoRoot, "docs", "updates.html");
    if (existsSync(updatesPath)) {
      return hasStaticBase
        ? `${cleanStaticBase}/updates.html`
        : `file://${updatesPath}`;
    }
  }
  if (
    lower.includes("docs") ||
    lower.includes("site") ||
    lower.includes("blog")
  ) {
    const indexPath = join(repoRoot, "docs", "index.html");
    if (existsSync(indexPath)) {
      return hasStaticBase
        ? `${cleanStaticBase}/index.html`
        : `file://${indexPath}`;
    }
  }
  if (opsBaseUrl && opsBaseUrl.length > 0) {
    return opsBaseUrl;
  }
  const fallbackIndex = join(repoRoot, "docs", "index.html");
  if (existsSync(fallbackIndex)) {
    return hasStaticBase
      ? `${cleanStaticBase}/index.html`
      : `file://${fallbackIndex}`;
  }
  return "about:blank";
};

export const buildQaMediaStem = (
  taskId: string,
  epoch: number,
  commitSha: string
): string => {
  const seg = sanitizeBranchSegment(taskId).slice(0, 48);
  const sha = sanitizeBranchSegment(commitSha).slice(0, 10) || "head";
  return `qa-${seg}-e${Math.max(1, Math.floor(epoch))}-${sha}`;
};

export const findLatestVideoFileInDir = (dir: string): string | undefined => {
  if (!existsSync(dir)) {
    return undefined;
  }
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".webm") || f.endsWith(".mp4"))
    .map((f) => ({ mtime: statSync(join(dir, f)).mtimeMs, name: f }))
    .sort((a, b) => b.mtime - a.mtime);
  return files[0]?.name;
};

export const captureQaVideoForTask = async (
  session: LionRuntimeSession | undefined,
  options: QaVideoCaptureOptions
): Promise<QaVideoCaptureResult> => {
  const mediaDir = resolveSharedQaMediaDir(options.repoRoot, options.storePath);
  mkdirSync(mediaDir, { recursive: true });
  const stem = buildQaMediaStem(
    options.taskId,
    options.epoch,
    options.commitSha
  );
  const tempVidDir = join(mediaDir, `.tmp-${stem}-${Date.now()}`);
  mkdirSync(tempVidDir, { recursive: true });
  const rawTargetUrl =
    options.targetUrl ??
    selectDefaultQaTargetUrl(
      options.repoRoot,
      options.surface,
      options.touchedSummary ?? "",
      options.opsBaseUrl,
      options.taskId
    );
  let targetUrl = rawTargetUrl;
  let staticServer: StaticQaServerHandle | undefined;
  const consoleErrors: string[] = [] as string[];
  const pageErrors: string[] = [] as string[];
  let oraclePassed = true;
  let oracleViolations = 0;
  let videoFile: string | undefined;
  let posterFile: string | undefined;
  let browser: PlaywrightBrowserLike | undefined;
  try {
    if (
      rawTargetUrl.startsWith("file://") ||
      (!(
        rawTargetUrl.startsWith("http://") ||
        rawTargetUrl.startsWith("https://")
      ) &&
        rawTargetUrl !== "about:blank" &&
        existsSync(rawTargetUrl))
    ) {
      staticServer = await startStaticQaServerForFileUrl(
        rawTargetUrl,
        options.repoRoot
      );
      targetUrl = staticServer.url;
    }
    const pw = (await import("playwright")) as unknown as PlaywrightModuleLike;
    browser = await pw.chromium.launch({ headless: true });
    const extraHeaders: Record<string, string> = {} as Record<string, string>;
    if (
      options.authToken &&
      staticServer === undefined &&
      targetUrl.startsWith("http")
    ) {
      extraHeaders["Authorization"] = `Bearer ${options.authToken}`;
    }
    const ctx = await browser.newContext({
      extraHTTPHeaders: extraHeaders,
      recordVideo: {
        dir: tempVidDir,
        size: { height: QA_VIDEO_HEIGHT, width: QA_VIDEO_WIDTH },
      },
      viewport: { height: QA_VIDEO_HEIGHT, width: QA_VIDEO_WIDTH },
    });
    const page = await ctx.newPage();
    page.on("console", (msg: unknown) => {
      const m = msg as {
        readonly text?: () => string;
        readonly type?: () => string;
      };
      if (m.type?.() === "error") {
        consoleErrors.push((m.text?.() ?? "console.error").slice(0, 240));
      }
    });
    page.on("pageerror", (err: unknown) => {
      return pageErrors.push(
        (err instanceof Error ? err.message : String(err)).slice(0, 240)
      );
    });
    const resp = await page.goto(targetUrl, {
      timeout: 20_000,
      waitUntil: "domcontentloaded",
    });
    const status = resp?.status?.() ?? 200;
    if (targetUrl.startsWith("http") && status >= 400) {
      pageErrors.push(`HTTP ${status} loading ${targetUrl}`);
    }
    await page.waitForTimeout(700);
    const posterCandidate = `${stem}.png`;
    if (isQaMediaFilenameAllowed(posterCandidate)) {
      await page.screenshot({
        fullPage: false,
        path: join(mediaDir, posterCandidate),
      });
      posterFile = posterCandidate;
    }
    try {
      const snap = await page.evaluate(
        `(${BROWSER_SNAPSHOT_SCRIPT})("qa-capture")`
      );
      if (
        snap !== null &&
        typeof snap === "object" &&
        Array.isArray(
          (
            snap as {
              readonly horizontalOverflow?: boolean;
              readonly nodes?: readonly {
                readonly occluded?: boolean;
                readonly overflowsContainer?: boolean;
                readonly visible?: boolean;
              }[];
            }
          ).nodes
        )
      ) {
        const typedSnap = snap as {
          readonly horizontalOverflow?: boolean;
          readonly nodes?: readonly {
            readonly occluded?: boolean;
            readonly overflowsContainer?: boolean;
            readonly visible?: boolean;
          }[];
        };
        const badNodes = (typedSnap.nodes ?? []).filter(
          (n) =>
            n.visible === true &&
            (n.overflowsContainer === true || n.occluded === true)
        );
        const vCount =
          badNodes.length + (typedSnap.horizontalOverflow === true ? 1 : 0);
        oracleViolations = vCount;
        oraclePassed = vCount === 0;
      }
    } catch (_oracleErr) {}
    await page.evaluate(
      "window.scrollTo(0, Math.min(480, document.body.scrollHeight))"
    );
    await page.waitForTimeout(450);
    await page.evaluate("window.scrollTo(0, 0)");
    await page.waitForTimeout(350);
    const vidHandle = page.video();
    await ctx.close();
    const rawVidPath = vidHandle ? await vidHandle.path() : undefined;
    const videoCandidate = `${stem}.webm`;
    if (
      rawVidPath &&
      existsSync(rawVidPath) &&
      isQaMediaFilenameAllowed(videoCandidate)
    ) {
      copyFileSync(rawVidPath, join(mediaDir, videoCandidate));
      videoFile = videoCandidate;
    } else {
      const fallbackVid = findLatestVideoFileInDir(tempVidDir);
      if (fallbackVid && isQaMediaFilenameAllowed(videoCandidate)) {
        copyFileSync(
          join(tempVidDir, fallbackVid),
          join(mediaDir, videoCandidate)
        );
        videoFile = videoCandidate;
      }
    }
  } catch (err) {
    pageErrors.push(err instanceof Error ? err.message : String(err));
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
      } catch (_srvErr) {
        undefined;
      }
    }
    try {
      rmSync(tempVidDir, { force: true, recursive: true });
    } catch (_rmErr) {
      undefined;
    }
  }
  const passed =
    consoleErrors.length === 0 &&
    pageErrors.length === 0 &&
    oracleViolations === 0 &&
    videoFile !== undefined;
  const summary = passed
    ? `Automated Playwright QA passed on ${targetUrl} (0 console errors, 0 page errors, 0 oracle violations)`
    : `Automated Playwright QA FAILED on ${targetUrl}: consoleErrors=${consoleErrors.length}, pageErrors=${pageErrors.length}, oracleViolations=${oracleViolations}${pageErrors[0] ? ` (${pageErrors[0].slice(0, 120)})` : ""}`;
  let fixTaskId: string | undefined;
  if (session !== undefined) {
    const nowMs = Date.now();
    if (videoFile !== undefined) {
      await recordWorkQaArtifact(session, {
        artifactId: `${stem}-video`,
        commitSha: options.commitSha,
        createdMs: nowMs,
        epoch: options.epoch,
        kind: "video",
        passed,
        relFile: videoFile,
        summary,
        taskId: options.taskId,
      });
    }
    if (posterFile !== undefined) {
      await recordWorkQaArtifact(session, {
        artifactId: `${stem}-poster`,
        commitSha: options.commitSha,
        createdMs: nowMs,
        epoch: options.epoch,
        kind: "poster",
        passed,
        relFile: posterFile,
        summary,
        taskId: options.taskId,
      });
    }
    if (!passed) {
      const candidateFixId = `qa-fix-${(sanitizeBranchSegment(options.taskId)).slice(0, 36)}-${(sanitizeBranchSegment(options.commitSha)).slice(0, 8)}`;
      const existing = await queryRows(session, [
        "query",
        ["work/task", ["quote", candidateFixId], "?_t", "?_m", "?_s", "?_c"],
      ]);
      if (shouldTriggerQaFixTask(passed, existing.length > 0)) {
        await enqueueWorkTask(session, {
          createdAtMs: nowMs,
          id: candidateFixId,
          magnitude: "M",
          provenance: {
            enqueuedBy: "qa-video-capture",
            goalId: "first-pass-qa-100",
            originKind: "qa_fix",
            originRef: `${options.taskId}@${options.commitSha.slice(0, 8)}`,
            rationale: summary.slice(0, 320),
          },
          title: `Fix automated live QA failure for ${options.taskId}: ${summary.slice(0, 160)}`,
        });
        fixTaskId = candidateFixId;
      }
    }
  }
  return {
    consoleErrors,
    fixTaskId,
    oraclePassed,
    oracleViolations,
    pageErrors,
    passed,
    posterFile,
    summary,
    targetUrl,
    videoFile,
  };
};

export const findCompanionBlogHtmlPath = (
  repoRoot: string,
  hintText: string
): string | undefined => {
  const blogDir = join(repoRoot, "docs", "blog");
  if (!existsSync(blogDir)) {
    return undefined;
  }
  const entries = readdirSync(blogDir)
    .filter((f) => f.endsWith(".html"))
    .sort();
  if (entries.length === 0) {
    return undefined;
  }
  const lower = hintText.toLowerCase();
  for (const f of entries) {
    const slug = f.slice(0, f.length - 5).toLowerCase();
    if (
      lower.includes(`blog/${f}`) ||
      lower.includes(`blog/${slug}.json`) ||
      (slug.length > 0 && lower.includes(slug))
    ) {
      return join(blogDir, f);
    }
  }
  const stopWords = new Set([
    "verify",
    "live",
    "capture",
    "walkthrough",
    "video",
    "branch",
    "worker",
    "task",
    "auto",
    "manual",
    "docs",
    "site",
    "blog",
    "index",
    "updates",
    "lion",
    "page",
    "html",
    "json",
    "from",
    "with",
    "that",
    "this",
  ]);
  const rawTokens = lower.split(/[^a-z0-9]+/);
  const tokens = Array.from(
    new Set(rawTokens.filter((t) => t.length >= 4 && !stopWords.has(t)))
  );
  if (tokens.length < 2) {
    return undefined;
  }
  const minRequired = tokens.length >= 3 ? 3 : 2;
  let bestFile: string | undefined;
  let bestScore = 0;
  for (const f of entries) {
    const slug = f.slice(0, f.length - 5).toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (slug.includes(tok)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestFile = f;
    }
  }
  if (bestFile !== undefined && bestScore >= minRequired) {
    return join(blogDir, bestFile);
  }
  return undefined;
};

/** Serves a local file:// QA target or local filesystem path over an ephemeral loopback 127.0.0.1:0 HTTP server so ES modules and relative assets load without file:// CORS errors. */
export const startStaticQaServerForFileUrl = async (
  fileUrl: string,
  repoRoot: string
): Promise<StaticQaServerHandle> => {
  const noQuery = fileUrl.split("?")[0] ?? fileUrl;
  const cleanUrl = noQuery.split("#")[0] ?? noQuery;
  const absFile = resolve(
    cleanUrl.startsWith("file:") ? fileURLToPath(cleanUrl) : cleanUrl
  );
  const docsDir = resolve(repoRoot, "docs");
  const docsPrefix = docsDir.endsWith(sep) ? docsDir : `${docsDir}${sep}`;
  const inDocs = absFile.startsWith(docsPrefix);
  const serveRoot = inDocs ? docsDir : dirname(absFile);
  const relTarget = inDocs
    ? relative(docsDir, absFile).split(sep).join("/")
    : basename(absFile);
  return startEphemeralQaStaticServer(serveRoot, relTarget);
};

export const resolveStaticQaContentType = (filePath: string): string => {
  const baseMime = mimeTypeForQaStaticPath(filePath.toLowerCase());
  if (baseMime !== "application/octet-stream") {
    return baseMime;
  }
  const ext = extname(filePath).toLowerCase();
  const extMime = qaStaticContentType(ext);
  if (extMime !== "application/octet-stream") {
    return extMime;
  }
  if (ext === ".htm") {
    return "text/html; charset=utf-8";
  }
  if (ext === ".ico") {
    return "image/x-icon";
  }
  if (ext === ".woff") {
    return "font/woff";
  }
  if (ext === ".md") {
    return "text/plain; charset=utf-8";
  }
  return "application/octet-stream";
};

export const resolveLocalQaStaticTarget = (
  repoRoot: string,
  fileUrl: string
): { readonly relEntry: string; readonly serveRoot: string } | undefined => {
  let localPath: string;
  try {
    localPath = fileURLToPath(fileUrl);
  } catch (_urlErr) {
    return undefined;
  }
  const absFile = resolve(localPath);
  if (!existsSync(absFile) || statSync(absFile).isDirectory()) {
    return undefined;
  }
  const docsRoot = resolve(repoRoot, "docs");
  const docsPrefix = `${docsRoot}${sep}`;
  if (absFile.startsWith(docsPrefix)) {
    const relEntry = relative(docsRoot, absFile).split(sep).join("/");
    return { relEntry, serveRoot: docsRoot };
  }
  return { relEntry: basename(absFile), serveRoot: dirname(absFile) };
};

/** Starts a fail-closed ephemeral static HTTP server bound strictly to 127.0.0.1:0 with security headers, traversal guards, and clean connection teardown so Playwright QA captures load local docs/HTML assets over HTTP instead of file:// URLs. */
export const startEphemeralQaStaticServer = async (
  rootDir: string,
  entryRelPath = "index.html"
): Promise<StaticQaServerHandle> => {
  const rootAbs = resolve(rootDir);
  const rootPrefix = rootAbs.endsWith(sep) ? rootAbs : `${rootAbs}${sep}`;
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    if (method !== "GET" && method !== "HEAD") {
      res.writeHead(405, {
        Connection: "close",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Method Not Allowed");
      return;
    }
    const rawUrl = req.url ?? "/";
    const rawPath = rawUrl.split("?")[0] ?? "/";
    let decodedPath = "/";
    try {
      decodedPath = decodeURIComponent(rawPath);
    } catch (_decodeErr) {
      res.writeHead(400, {
        Connection: "close",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Bad Request");
      return;
    }
    let rel: string = decodedPath;
    while (rel.startsWith("/")) {
      rel = rel.slice(1);
    }
    if (rel.length === 0) {
      rel = "index.html";
    }
    if (!isSafeQaStaticRelPath(rel)) {
      res.writeHead(403, {
        Connection: "close",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Forbidden");
      return;
    }
    let candidatePath: string = resolve(rootAbs, rel);
    if (candidatePath !== rootAbs && !candidatePath.startsWith(rootPrefix)) {
      res.writeHead(403, {
        Connection: "close",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Forbidden");
      return;
    }
    if (existsSync(candidatePath) && statSync(candidatePath).isDirectory()) {
      candidatePath = join(candidatePath, "index.html");
    }
    if (!(existsSync(candidatePath) && statSync(candidatePath).isFile())) {
      res.writeHead(404, {
        Connection: "close",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      res.end("Not Found");
      return;
    }
    const body = readFileSync(candidatePath);
    res.writeHead(200, {
      "Cache-Control": "no-store",
      Connection: "close",
      "Content-Length": String(body.byteLength),
      "Content-Type": resolveStaticQaContentType(candidatePath),
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    if (method === "HEAD") {
      res.end();
    } else {
      res.end(body);
    }
  });
  applyLoopbackHttpTimeouts(server);
  await listenHttpServer(server, 0, "127.0.0.1");
  const addr = server.address();
  const port = addr !== null && typeof addr === "object" ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;
  const encodedEntry = entryRelPath
    .split("/")
    .filter((seg) => seg.length > 0)
    .map((seg) => encodeURIComponent(seg));
  const relUrl = encodedEntry.join("/");
  const url =
    relUrl.length > 0 ? `${baseUrl}/${relUrl}` : `${baseUrl}/index.html`;
  const close = () => {
    if (typeof server.closeAllConnections === "function") {
      server.closeAllConnections();
    }
    return new Promise<void>((resolveClose: () => void) =>
      server.close(() => resolveClose())
    );
  };
  return { baseUrl, close, port, rootDir: rootAbs, url };
};

/** Serves a local file:// QA target over an ephemeral 127.0.0.1 HTTP server (rooted at repoRoot/docs when inside docs/, else parent dir) so ES module scripts and relative assets load without file:// CORS errors. */
export const startLocalQaStaticServer = async (
  fileUrl: string,
  repoRoot: string
): Promise<LocalQaStaticServerHandle | undefined> => {
  if (!fileUrl.startsWith("file://")) {
    return undefined;
  }
  let localPath = "";
  try {
    localPath = resolve(fileURLToPath(fileUrl));
  } catch (_urlErr) {
    return undefined;
  }
  if (!(existsSync(localPath) && statSync(localPath).isFile())) {
    return undefined;
  }
  const docsRoot = resolve(join(repoRoot, "docs"));
  const insideDocs = isQaPathWithinRoot(docsRoot, localPath, sep);
  const staticRoot = insideDocs ? docsRoot : dirname(localPath);
  const relSegments = insideDocs
    ? relative(docsRoot, localPath).split(sep)
    : [basename(localPath)];
  const relUrlPath = `/${(relSegments.map((seg: string) => encodeURIComponent(seg))).join("/")}`;
  const server: Server = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      const rawUrl = (req.url ?? "/").split("?")[0] ?? "/";
      const noHash = rawUrl.split("#")[0] ?? "/";
      let decoded = "/";
      try {
        decoded = decodeURIComponent(noHash);
      } catch (_decErr) {
        res.writeHead(400);
        res.end("Bad Request");
        return undefined;
      }
      const relReq = decoded
        .split("/")
        .filter((seg: string) => seg.length > 0)
        .join("/");
      const targetRel = relReq.length > 0 ? relReq : "index.html";
      const candidate = resolve(staticRoot, targetRel);
      if (!isQaPathWithinRoot(staticRoot, candidate, sep)) {
        res.writeHead(403);
        res.end("Forbidden");
        return undefined;
      }
      if (!(existsSync(candidate) && statSync(candidate).isFile())) {
        res.writeHead(404);
        res.end("Not Found");
        return undefined;
      }
      const body = readFileSync(candidate);
      res.writeHead(200, {
        "Cache-Control": "no-store",
        "Content-Type": resolveQaStaticContentType(candidate.toLowerCase()),
      });
      return res.end(body);
    }
  );
  const port: number = await new Promise(
    (
      resolvePort: (value: number) => void,
      rejectPort: (reason?: unknown) => void
    ) => {
      server.once("error", (err: unknown) => rejectPort(err));
      return server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (
          addr !== null &&
          typeof addr === "object" &&
          typeof addr.port === "number"
        ) {
          resolvePort(addr.port);
        } else {
          rejectPort(
            new Error("Failed to bind ephemeral loopback QA static server")
          );
        }
      });
    }
  );
  return {
    close: () =>
      new Promise((resolveClose: () => void) =>
        server.close(() => resolveClose())
      ),
    url: `http://127.0.0.1:${port}${relUrlPath}`,
  };
};
