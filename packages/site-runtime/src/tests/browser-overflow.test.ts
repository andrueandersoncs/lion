import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import { deflateRawSync } from "node:zlib";
import { expect, it } from "@effect/vitest";
import {
  BROWSER_SNAPSHOT_SCRIPT,
  type BrowserNodeFact,
  type BrowserSnapshot,
  type BrowserViolation,
  verifyBrowserSnapshots,
} from "@lionlang/ui/oracle";
import type { UiUxSpec } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe } from "vitest";
import { scaledTestTimeoutMs } from "../../../../vitest.shared.ts";
import { ARTIFACT_SPECS } from "../site-catalog.ts";

const REPOSITORY = resolve(import.meta.dirname, "../../../..");
const DOCS_DIR = join(REPOSITORY, "docs");
const LEADING_SLASHES_RE = /^\/+/;
const BLOG_SLUG_PATH_RE =
  /(?:docs\/blog\/|docs-model\/blog\/)([^\s/]+)\.(?:html|json)$/;

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
};

const ORACLE_SPEC: UiUxSpec = {
  id: "site-all-apps-browser-overflow-gate",
  title: "Lion Site Browser Overflow Gate",
  tokens: {
    colors: { bg: "#0b0c10", fg: "#f8f7f4" },
    contrastPairs: [],
    minTouchTarget: 44,
    spacingBase: 4,
    typeScale: { body: 16, h1: 28 },
  },
  views: [
    {
      id: "main",
      title: "Main",
      tree: { $ui: "text", children: ["Live"], props: {} },
    },
  ],
};

const startStaticServer = async (): Promise<{
  readonly baseUrl: string;
  readonly server: Server;
}> => {
  const server = createServer(async (req, res) => {
    const rawPath = (req.url ?? "/").split("?")[0] ?? "/";
    const rel =
      rawPath === "/" ? "index.html" : rawPath.replace(LEADING_SLASHES_RE, "");
    const abs = resolve(DOCS_DIR, rel);
    if (!abs.startsWith(DOCS_DIR)) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }
    try {
      const data = await readFile(abs);
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[extname(abs)] ?? "application/octet-stream",
      });
      res.end(data);
    } catch {
      res.writeHead(404);
      res.end("Not found");
    }
  });

  await new Promise<void>((resolveListen) => {
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const addr = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${addr.port}`, server };
};

const collectSnapshot = async (
  page: Page,
  id: string,
  rootSelector?: string
): Promise<BrowserSnapshot> => {
  const arg = rootSelector ? JSON.stringify(rootSelector) : "undefined";
  const raw = (await page.evaluate(
    `(${BROWSER_SNAPSHOT_SCRIPT})(${JSON.stringify(id)}, ${arg})`
  )) as {
    readonly activeElementId: string | null;
    readonly horizontalOverflow: boolean;
    readonly nodes: readonly BrowserNodeFact[];
    readonly openDialogIds: readonly string[];
    readonly viewport: { readonly height: number; readonly width: number };
  };
  return {
    activeElementId: raw.activeElementId,
    horizontalOverflow: raw.horizontalOverflow,
    id,
    nodes: raw.nodes,
    openDialogIds: raw.openDialogIds,
    viewport: raw.viewport,
  };
};

const expandAccordions = async (page: Page, scope: string): Promise<void> => {
  await page.evaluate(
    `(() => { for (const d of document.querySelectorAll(${JSON.stringify(`${scope} details`)})) { d.open = true; } })()`
  );
};

const captureAcrossTabs = async (
  page: Page,
  baseId: string,
  scope: string
): Promise<BrowserSnapshot[]> => {
  const snapshots: BrowserSnapshot[] = [];
  await expandAccordions(page, scope);
  snapshots.push(await collectSnapshot(page, baseId, scope));

  const tabCount = await page.locator(`${scope} .lion-ui-tab`).count();
  for (let i = 1; i < tabCount; i++) {
    await page.locator(`${scope} .lion-ui-tab`).nth(i).click();
    await page.waitForTimeout(80);
    await expandAccordions(page, scope);
    snapshots.push(await collectSnapshot(page, `${baseId}:tab-${i}`, scope));
  }
  return snapshots;
};

const formatOverflowFailures = (
  violations: readonly BrowserViolation[]
): string =>
  violations
    .filter(
      (v) =>
        v.rule === "browser/element-overflows-container" ||
        v.rule === "browser/horizontal-overflow"
    )
    .map((v) => `[${v.snapshotId}] ${v.rule} (${v.nodeId}): ${v.message}`)
    .join("\n");

describe(`Lion browser physics oracle gate across all ${ARTIFACT_SPECS.length} live apps`, () => {
  let server: Server;
  let baseUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    const started = await startStaticServer();
    server = started.server;
    baseUrl = started.baseUrl;
    browser = await chromium.launch({ headless: true });
  }, scaledTestTimeoutMs(30_000));

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((done) => {
      server?.close(() => done());
    });
  });

  it.effect.prop(
    "the Oracle follows the derived answer, with reversible light and no motion when requested",
    {
      width: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 320, maximum: 1600 }))
      ),
    },
    ({ width }) =>
      Effect.promise(async () => {
        const page = await browser.newPage({
          reducedMotion: "reduce",
          viewport: { width, height: 850 },
        });
        try {
          for (const testWidth of new Set([320, width])) {
            await page.setViewportSize({ width: testWidth, height: 850 });
            await page.goto(baseUrl);
            const task = page.locator("#task-example");
            await task.getByText("Allergy risk · Sam").waitFor();
            const portrait = page.locator(".oracle-lion");
            expect(
              await page
                .locator(".logo-mark")
                .evaluate((mark) => mark.scrollHeight <= mark.clientHeight)
            ).toBe(true);
            const eyes = portrait.locator("b").first();
            const light = () =>
              eyes.evaluate(
                (eye) =>
                  eye.ownerDocument.defaultView.getComputedStyle(eye).color
              );
            expect(await portrait.count()).toBe(1);
            // A font resize must not start even an inherited transition.
            expect(
              await portrait.evaluate((lion) => {
                lion.style.fontSize = "4px";
                const moving = lion.getAnimations({ subtree: true }).length;
                lion.style.removeProperty("font-size");
                return moving;
              })
            ).toBe(0);
            expect(
              await portrait.evaluate((lion, viewportWidth) => {
                const bounds = lion.getBoundingClientRect();
                return (
                  bounds.left >= 0 &&
                  bounds.right <= viewportWidth &&
                  lion.scrollWidth <= lion.clientWidth + 1 &&
                  lion.getAnimations({ subtree: true }).length === 0
                );
              }, testWidth)
            ).toBe(true);
            const resting = await light();
            const action = task.getByRole("checkbox");
            // A control edit without a new proof cannot light the eyes.
            await action.evaluate((input) => {
              Object.assign(input, { checked: true });
            });
            expect(await action.isChecked()).toBe(true);
            expect(await light()).toBe(resting);
            await action.evaluate((input) => {
              Object.assign(input, { checked: false });
            });
            expect(await action.isChecked()).toBe(false);
            await action.press("Space");
            await task.getByText("Safe for everyone · Sam, Mia, Leo").waitFor();
            expect(await light()).not.toBe(resting);
            await task.locator(".lion-ui-why-trigger").first().press("Enter");
            await task.getByText(/Derived by rule r-all-safe/).waitFor();
            expect(await task.textContent()).not.toContain('"absentNegs"');
            {
              const scrollWidth = await page.evaluate(
                "document.documentElement.scrollWidth"
              );
              const offenders =
                scrollWidth === testWidth
                  ? ""
                  : await page.evaluate((vw) => {
                      const out: string[] = [];
                      const term = document.querySelector(".oracle-terminal");
                      const tr = term?.getBoundingClientRect().right ?? vw;
                      for (const el of document.querySelectorAll(
                        ".oracle-terminal *"
                      )) {
                        const r = el.getBoundingClientRect();
                        if (
                          r.right > tr + 0.5 ||
                          el.scrollWidth > el.clientWidth + 1
                        ) {
                          out.push(
                            `${el.tagName.toLowerCase()}.${el.className || ""}[${el.getAttribute("data-ui-key") ?? ""}] l=${Math.round(r.left)} r=${Math.round(r.right)} cw=${el.clientWidth} sw=${el.scrollWidth} ox=${getComputedStyle(el).overflowX}`
                          );
                        }
                      }
                      return out.slice(0, 12).join("; ");
                    }, testWidth);
              expect(scrollWidth, offenders).toBe(testWidth);
            }
            await action.press("Space");
            await task.getByText("Allergy risk · Sam").waitFor();
            expect(await light()).toBe(resting);

            // Switch to Tab 2 (Exact-Q Proofs) and verify counterexample -> verified proof lights the eyes.
            await task.getByRole("tab", { name: /Exact-Q Proofs/ }).click();
            await task.getByText("Overdraft possible").waitFor();
            expect(await light()).toBe(resting);
            await task.getByRole("checkbox").press("Space");
            await task.getByText(/Proved safe · Every valid month/).waitFor();
            expect(await light()).not.toBe(resting);

            // Switch to Tab 3 (State Safety) and verify lockout trace -> verified safe lights the eyes.
            await task.getByRole("tab", { name: /State Safety/ }).click();
            await task.getByText("Lockout trace found").waitFor();
            expect(await light()).toBe(resting);
            await task.getByRole("checkbox").press("Space");
            await task
              .getByText(/0 lockouts across all reachable states/)
              .waitFor();
            expect(await light()).not.toBe(resting);
            {
              const scrollWidth = await page.evaluate(
                "document.documentElement.scrollWidth"
              );
              const offenders =
                scrollWidth === testWidth
                  ? ""
                  : await page.evaluate((vw) => {
                      const out: string[] = [];
                      const term = document.querySelector(".oracle-terminal");
                      const tr = term?.getBoundingClientRect().right ?? vw;
                      for (const el of document.querySelectorAll(
                        ".oracle-terminal *"
                      )) {
                        const r = el.getBoundingClientRect();
                        if (
                          r.right > tr + 0.5 ||
                          el.scrollWidth > el.clientWidth + 1
                        ) {
                          out.push(
                            `${el.tagName.toLowerCase()}.${el.className || ""}[${el.getAttribute("data-ui-key") ?? ""}] l=${Math.round(r.left)} r=${Math.round(r.right)} cw=${el.clientWidth} sw=${el.scrollWidth} ox=${getComputedStyle(el).overflowX}`
                          );
                        }
                      }
                      return out.slice(0, 12).join("; ");
                    }, testWidth);
              expect(scrollWidth, offenders).toBe(testWidth);
            }
          }
        } finally {
          await page.close();
        }
      }),
    { arbitrary: { runs: 4 }, timeout: scaledTestTimeoutMs(30_000) }
  );

  it.effect.prop(
    "the starter supports keyboard explanation, reversible edits, and 390px reflow",
    {
      height: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 730, maximum: 910 }))
      ),
    },
    ({ height }) =>
      Effect.promise(async () => {
        const page = await browser.newPage({
          viewport: { width: 390, height },
        });
        try {
          await page.route("**/*", (request) =>
            request.request().url().startsWith(baseUrl)
              ? request.continue()
              : request.abort()
          );
          for (const path of ["/", "/playground.html"]) {
            await page.goto(baseUrl + path);
            const root = page.locator(
              path === "/" ? "#task-example" : "#pg-preview"
            );
            await root.getByText("Allergy risk · Sam").waitFor();
            const whyTrigger = root.locator(".lion-ui-why-trigger").first();
            await whyTrigger.press("Enter");
            await root.getByText(/3-hop trace/).waitFor();
            expect(
              await page.evaluate("document.documentElement.scrollWidth")
            ).toBe(390);
            const control = root.getByRole("checkbox");
            await control.press("Space");
            await root.getByText("Safe for everyone · Sam, Mia, Leo").waitFor();
            expect(await control.isChecked()).toBe(true);
            await control.press("Space");
            await root.getByText("Allergy risk · Sam").waitFor();
          }
        } finally {
          await page.close();
        }
      }),
    { arbitrary: { runs: 2 }, timeout: scaledTestTimeoutMs(30_000) }
  );

  it(`has zero container or glyph overflows across all ${ARTIFACT_SPECS.length} apps in Studio 3-pane split (JSON open)`, async () => {
    const page = await browser.newPage({
      viewport: { height: 900, width: 1280 },
    });
    const snapshots: BrowserSnapshot[] = [];
    try {
      await page.goto(
        `${baseUrl}/playground.html#preset=${ARTIFACT_SPECS[0]?.id ?? ""}`,
        { waitUntil: "networkidle" }
      );
      await page.locator("#pg-toggle-code").click();
      await page.waitForTimeout(200);

      for (const spec of ARTIFACT_SPECS) {
        await page.evaluate(
          `(() => { const sel = document.getElementById("pg-preset"); if (sel) { sel.value = ${JSON.stringify(spec.id)}; sel.dispatchEvent(new Event("change", { bubbles: true })); } })()`
        );
        await page.waitForFunction(
          `(() => { const a = document.getElementById("pg-standalone"); return Boolean(a && a.getAttribute("href") && a.getAttribute("href").endsWith(${JSON.stringify(spec.slug)})); })()`,
          undefined,
          { timeout: 10_000 }
        );
        await page.waitForTimeout(150);
        snapshots.push(
          ...(await captureAcrossTabs(
            page,
            `studio-3pane:${spec.id}`,
            "#pg-preview"
          ))
        );
      }
    } finally {
      await page.close();
    }

    const report = verifyBrowserSnapshots(ORACLE_SPEC, snapshots);
    const failures = formatOverflowFailures(report.violations);
    expect(failures, failures).toBe("");
  });

  it(`has zero container or glyph overflows across all ${ARTIFACT_SPECS.length} standalone artifacts on mobile (375px) and desktop (1280px)`, async () => {
    const snapshots: BrowserSnapshot[] = [];
    const jobs = [
      { height: 812, name: "mobile-375", width: 375 },
      { height: 900, name: "desktop-1280", width: 1280 },
    ].flatMap((vp) => ARTIFACT_SPECS.map((spec) => ({ spec, vp })));
    const concurrency = Math.min(4, jobs.length);
    let cursor = 0;
    const runWorker = async (): Promise<void> => {
      const page = await browser.newPage({
        viewport: { height: 812, width: 375 },
      });
      try {
        while (cursor < jobs.length) {
          const job = jobs[cursor];
          cursor += 1;
          if (!job) {
            break;
          }
          await page.setViewportSize({
            height: job.vp.height,
            width: job.vp.width,
          });
          await page.goto(`${baseUrl}/artifacts/${job.spec.slug}`, {
            waitUntil: "networkidle",
          });
          await page.evaluate(
            "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
          );
          snapshots.push(
            ...(await captureAcrossTabs(
              page,
              `artifact-${job.vp.name}:${job.spec.id}`,
              "#lion-artifact-root"
            ))
          );
        }
      } finally {
        await page.close();
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

    const report = verifyBrowserSnapshots(ORACLE_SPEC, snapshots);
    const failures = formatOverflowFailures(report.violations);
    expect(failures, failures).toBe("");
  });

  it("renders compiled single-source docs/view.html offline with zero console errors, zero external requests, zero layout movement, and zero SVG group-header/node/badge overlaps", async () => {
    const page = await browser.newPage({
      viewport: { height: 900, width: 1280 },
    });
    const consoleErrors: string[] = [];
    const externalRequests: string[] = [];
    page.on("pageerror", (err) => consoleErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("request", (req) => {
      const url = req.url();
      if (!(url.startsWith(baseUrl) || url.startsWith("data:"))) {
        externalRequests.push(url);
      }
    });
    try {
      const envelope = {
        format: 1,
        lion: "0.25.0",
        page: {
          base: "main",
          edges: [
            {
              broken: true,
              ch: "add",
              from: "api",
              label: "publish",
              to: "billing",
            },
            { ch: "del", from: "api", label: "legacy", to: "vault" },
          ],
          groups: [
            { id: "platform", label: "platform" },
            { id: "core", label: "core", parent: "platform" },
            { id: "payments", label: "payments", parent: "core" },
          ],
          head: "feat",
          nodes: [
            {
              ch: "same",
              group: "core",
              id: "api",
              kind: "service",
              label: "com.acme.api",
            },
            {
              ch: "add",
              group: "payments",
              id: "billing",
              kind: "service",
              label: "com.acme.billing",
            },
            {
              ch: "del",
              group: "core",
              id: "vault",
              kind: "store",
              label: "com.acme.vault",
            },
          ],
          title: "Nested Architecture Diff",
        },
      };
      const raw = deflateRawSync(
        Buffer.from(JSON.stringify(envelope), "utf8")
      ).toString("base64url");
      await page.goto(`${baseUrl}/view.html#${raw}`, {
        waitUntil: "networkidle",
      });
      await page.waitForSelector(".lion-fv-canvas svg", { timeout: 10_000 });
      await page.waitForTimeout(150);

      const geomCheck = (await page.evaluate(`(() => {
        const rects = (sel) => Array.from(document.querySelectorAll(sel)).map((el) => {
          const b = el.getBoundingClientRect();
          return { id: el.getAttribute("data-node-id") || el.textContent || sel, x: b.x, y: b.y, w: b.width, h: b.height };
        });
        const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        const nodes = rects(".lion-fv-nrect");
        const headers = rects(".lion-fv-glabel");
        const badges = rects(".lion-fv-vpill");
        const hits = [];
        for (let i = 0; i < headers.length; i += 1) {
          for (let j = i + 1; j < headers.length; j += 1) {
            if (overlaps(headers[i], headers[j])) hits.push("header-overlap:" + headers[i].id + "," + headers[j].id);
          }
          for (const n of nodes) {
            if (overlaps(headers[i], n)) hits.push("header-node-overlap:" + headers[i].id + "," + n.id);
          }
        }
        for (const b of badges) {
          for (const n of nodes) {
            if (overlaps(b, n)) hits.push("badge-node-overlap:" + n.id);
          }
        }
        return { nodeCount: nodes.length, headerCount: headers.length, badgeCount: badges.length, hits };
      })()`)) as {
        readonly badgeCount: number;
        readonly headerCount: number;
        readonly hits: readonly string[];
        readonly nodeCount: number;
      };

      expect(consoleErrors).toEqual([]);
      expect(externalRequests).toEqual([]);
      expect(geomCheck.nodeCount).toBe(3);
      expect(geomCheck.headerCount).toBe(3);
      expect(geomCheck.badgeCount).toBe(1);
      expect(geomCheck.hits).toEqual([]);
    } finally {
      await page.close();
    }
  });

  it("renders docs/blog.html and every published blog post cleanly across mobile (375px) and desktop (1280px) with zero console errors, zero failed local assets, and zero horizontal overflow", async () => {
    const blogFiles = (await readdir(join(DOCS_DIR, "blog")))
      .filter((entry) => entry.endsWith(".html"))
      .sort();
    expect(blogFiles.length).toBeGreaterThan(0);

    const fullSweep =
      process.env.CI === "1" ||
      process.env.CI === "true" ||
      process.env.LION_FULL_BLOG_ORACLE === "1";
    let selectedBlogFiles: readonly string[] = blogFiles;
    if (!fullSweep && blogFiles.length > 8) {
      const changedSet = new Set<string>();
      try {
        const out = execFileSync(
          "git",
          ["status", "--porcelain=v1", "--", "docs-model/blog/"],
          {
            cwd: REPOSITORY,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          }
        );
        for (const line of out.split("\n")) {
          const m = line.match(BLOG_SLUG_PATH_RE);
          if (m?.[1]) {
            changedSet.add(`${m[1]}.html`);
          }
        }
        const diffOut = execFileSync(
          "git",
          ["diff", "--name-only", "HEAD~1..HEAD", "--", "docs-model/blog/"],
          {
            cwd: REPOSITORY,
            encoding: "utf8",
            stdio: ["ignore", "pipe", "ignore"],
          }
        );
        for (const line of diffOut.split("\n")) {
          const m = line.match(BLOG_SLUG_PATH_RE);
          if (m?.[1]) {
            changedSet.add(`${m[1]}.html`);
          }
        }
      } catch {
        // Fallback to representative posts if git metadata is unavailable
      }
      const picked = new Set<string>([
        ...blogFiles.slice(0, 2),
        ...blogFiles.slice(-4),
      ]);
      for (const f of changedSet) {
        if (blogFiles.includes(f)) {
          picked.add(f);
        }
      }
      selectedBlogFiles = [...picked].sort();
    }

    const consoleErrors: string[] = [];
    const failedLocalAssets: string[] = [];
    const snapshots: BrowserSnapshot[] = [];
    const blogRoutes = [
      { id: "blog-index", path: "/blog.html" },
      ...selectedBlogFiles.map((file) => ({
        id: `blog-post-${file.slice(0, -".html".length)}`,
        path: `/blog/${file}`,
      })),
    ];
    const jobs = blogRoutes.flatMap((route) => [
      { height: 812, name: "mobile-375", route, width: 375 },
      { height: 900, name: "desktop-1280", route, width: 1280 },
    ]);
    const concurrency = Math.min(4, jobs.length);
    let cursor = 0;
    const runBlogWorker = async (): Promise<void> => {
      const workerPage = await browser.newPage({
        viewport: { height: 900, width: 1280 },
      });
      workerPage.on("pageerror", (err) => consoleErrors.push(err.message));
      workerPage.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      workerPage.on("response", (res) => {
        if (res.url().startsWith(baseUrl) && res.status() >= 400) {
          failedLocalAssets.push(`${res.status()} ${res.url()}`);
        }
      });
      try {
        while (cursor < jobs.length) {
          const job = jobs[cursor];
          cursor += 1;
          if (!job) {
            break;
          }
          await workerPage.setViewportSize({
            height: job.height,
            width: job.width,
          });
          await workerPage.goto(`${baseUrl}${job.route.path}`, {
            waitUntil: "domcontentloaded",
          });
          await workerPage.waitForSelector("main.blog-main", {
            timeout: 10_000,
          });
          await workerPage.evaluate(
            "new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
          );
          snapshots.push(
            await collectSnapshot(
              workerPage,
              `${job.route.id}-${job.name}`,
              "main"
            )
          );
        }
      } finally {
        await workerPage.close();
      }
    };
    await Promise.all(
      Array.from({ length: concurrency }, () => runBlogWorker())
    );

    const page = await browser.newPage({
      viewport: { height: 900, width: 1280 },
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("response", (res) => {
      if (res.url().startsWith(baseUrl) && res.status() >= 400) {
        failedLocalAssets.push(`${res.status()} ${res.url()}`);
      }
    });

    try {
      // Verify end-to-end navigation from blog index card to its linked article page
      await page.setViewportSize({ height: 900, width: 1280 });
      await page.goto(`${baseUrl}/blog.html`, {
        waitUntil: "domcontentloaded",
      });
      const cards = page.locator(".blog-card");
      expect(await cards.count()).toBe(blogFiles.length);
      const firstHref = await cards.first().getAttribute("href");
      expect(firstHref).toBeTruthy();
      await cards.first().click();
      await page.waitForSelector("article.blog-article", { timeout: 10_000 });
      expect(page.url()).toContain(
        `/${(firstHref ?? "").replace(LEADING_SLASHES_RE, "")}`
      );
      // Verify ../script.js attached copy buttons to static code blocks when present
      const codeBlockCount = await page.locator(".code-block").count();
      if (codeBlockCount > 0) {
        await page.waitForSelector(".code-block .copy-btn", { timeout: 5000 });
        expect(await page.locator(".code-block .copy-btn").count()).toBe(
          codeBlockCount
        );
      }
    } finally {
      await page.close();
    }

    expect(consoleErrors).toEqual([]);
    expect(failedLocalAssets).toEqual([]);
    const report = verifyBrowserSnapshots(ORACLE_SPEC, snapshots);
    const failures = formatOverflowFailures(report.violations);
    expect(failures, failures).toBe("");
  });
});
