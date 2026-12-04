import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, resolve } from "node:path";
import {
  BROWSER_SNAPSHOT_SCRIPT,
  type BrowserNodeFact,
  type BrowserSnapshot,
  type BrowserViolation,
  verifyBrowserSnapshots,
} from "@lionlang/ui/oracle";
import type { UiUxSpec } from "@lionlang/ui/verify";
import { Effect } from "effect";
import { type Browser, chromium, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scaledTestTimeoutMs } from "../../../../vitest.shared.ts";
import { ARTIFACT_SPECS } from "../site-catalog.ts";

const REPOSITORY = resolve(import.meta.dirname, "../../../..");
const DOCS_DIR = join(REPOSITORY, "docs");
const LEADING_SLASHES_RE = /^\/+/;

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

    const report = await Effect.runPromise(
      verifyBrowserSnapshots(ORACLE_SPEC, snapshots)
    );
    const failures = formatOverflowFailures(report.violations);
    expect(failures, failures).toBe("");
  });

  it(`has zero container or glyph overflows across all ${ARTIFACT_SPECS.length} standalone artifacts on mobile (375px) and desktop (1280px)`, async () => {
    const page = await browser.newPage({
      viewport: { height: 812, width: 375 },
    });
    const snapshots: BrowserSnapshot[] = [];
    try {
      for (const vp of [
        { height: 812, name: "mobile-375", width: 375 },
        { height: 900, name: "desktop-1280", width: 1280 },
      ]) {
        await page.setViewportSize({ height: vp.height, width: vp.width });
        for (const spec of ARTIFACT_SPECS) {
          await page.goto(`${baseUrl}/artifacts/${spec.slug}`, {
            waitUntil: "networkidle",
          });
          await page.waitForTimeout(120);
          snapshots.push(
            ...(await captureAcrossTabs(
              page,
              `artifact-${vp.name}:${spec.id}`,
              "#lion-artifact-root"
            ))
          );
        }
      }
    } finally {
      await page.close();
    }

    const report = await Effect.runPromise(
      verifyBrowserSnapshots(ORACLE_SPEC, snapshots)
    );
    const failures = formatOverflowFailures(report.violations);
    expect(failures, failures).toBe("");
  });

  it("has zero container or glyph overflows in docs/research.html across mobile (375px) and desktop (1280px)", async () => {
    const page = await browser.newPage({
      viewport: { height: 812, width: 375 },
    });
    const snapshots: BrowserSnapshot[] = [];
    try {
      for (const vp of [
        { height: 812, name: "mobile-375", width: 375 },
        { height: 900, name: "desktop-1280", width: 1280 },
      ]) {
        await page.setViewportSize({ height: vp.height, width: vp.width });
        await page.goto(`${baseUrl}/research.html`, {
          waitUntil: "networkidle",
        });
        await page.waitForSelector(".rv-runs-list .lion-ui-list-row", {
          timeout: 10_000,
        });
        await page.waitForTimeout(120);
        snapshots.push(
          ...(await captureAcrossTabs(
            page,
            `research-${vp.name}`,
            "#lion-research-root"
          ))
        );
      }
    } finally {
      await page.close();
    }

    const report = await Effect.runPromise(
      verifyBrowserSnapshots(ORACLE_SPEC, snapshots)
    );
    const failures = formatOverflowFailures(report.violations);
    expect(failures, failures).toBe("");
  });
});
