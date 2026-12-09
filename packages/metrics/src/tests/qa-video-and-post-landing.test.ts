import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { Effect, Schema } from "effect";

const QA_FIX_PREFIX_RE = /^qa-fix-/;
const REPOSITORY_ROOT = resolve(import.meta.dirname, "../../../..");

import { collectOpsAutonomyData } from "../ops-autonomy-data.ts";
import {
  inspectLandedDiffForClosure,
  isDerivedPostLandingTaskId,
  runPostLandingClosureOnSession,
} from "../post-landing-closure.ts";
import {
  captureQaVideoForTask,
  findCompanionBlogHtmlPath,
  resolveLocalQaStaticTarget,
  resolveStaticQaContentType,
  selectDefaultQaTargetUrl,
  startLocalQaStaticServer,
} from "../qa-video-capture.ts";
import {
  clampHttpByteRangeEnd,
  clampHttpByteRangeStart,
  isQaMediaFilenameAllowed,
  isQaPathWithinRoot,
  isSafeQaStaticRelPath,
  qaStaticContentType,
  resolveQaStaticContentType,
} from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  queryRows,
  queryTaskProvenance,
  queryWorkQaArtifacts,
  recordWorkQaArtifact,
} from "../work-queue.ts";

const intBetween = (min: number, max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(14),
  Schema.isPattern(/^[a-z0-9]+$/)
);

describe("ui/media, QA video capture, and loop-free post-landing closure", () => {
  it.prop(
    "ui/media renders safe video/image elements, blocks unsafe schemes, and qa-video-kernel guards filenames and HTTP byte ranges",
    {
      end: intBetween(-10, 5000),
      slug: slugArb,
      start: intBetween(-10, 5000),
      total: intBetween(1, 4096),
    },
    ({ end, slug, start, total }) => {
      const safeName = `qa-${slug}-e1-abc123.webm`;
      expect(isQaMediaFilenameAllowed(safeName)).toBe(true);
      expect(isQaMediaFilenameAllowed(`../${safeName}`)).toBe(false);
      expect(isQaMediaFilenameAllowed(`dir/${safeName}`)).toBe(false);
      expect(isQaMediaFilenameAllowed(`qa-${slug}.html`)).toBe(false);

      expect(isSafeQaStaticRelPath(`${slug}.html`)).toBe(true);
      expect(isSafeQaStaticRelPath(`artifacts/${slug}.html`)).toBe(true);
      expect(isSafeQaStaticRelPath("")).toBe(false);
      expect(isSafeQaStaticRelPath(`../${slug}.html`)).toBe(false);
      expect(isSafeQaStaticRelPath(`../${slug}.js`)).toBe(false);
      expect(isSafeQaStaticRelPath(`/${slug}.html`)).toBe(false);
      expect(isSafeQaStaticRelPath(`/${slug}.js`)).toBe(false);
      expect(isSafeQaStaticRelPath(`sub/../${slug}.html`)).toBe(false);
      expect(isSafeQaStaticRelPath(`sub\\${slug}.html`)).toBe(false);
      expect(isSafeQaStaticRelPath(`sub\\${slug}.js`)).toBe(false);
      expect(isSafeQaStaticRelPath(`dir\\${slug}.js`)).toBe(false);
      expect(isSafeQaStaticRelPath(`dir//${slug}.js`)).toBe(false);
      expect(isSafeQaStaticRelPath(`.${slug}`)).toBe(false);
      expect(isSafeQaStaticRelPath(`sub/.${slug}`)).toBe(false);
      expect(isSafeQaStaticRelPath(`dir/.${slug}`)).toBe(false);
      expect(isSafeQaStaticRelPath(`${slug}\0.html`)).toBe(false);

      expect(qaStaticContentType(".html")).toBe("text/html; charset=utf-8");
      expect(qaStaticContentType(".js")).toBe(
        "application/javascript; charset=utf-8"
      );
      expect(qaStaticContentType(".css")).toBe("text/css; charset=utf-8");
      expect(qaStaticContentType(`.unknown${slug}`)).toBe(
        "application/octet-stream"
      );

      expect(resolveQaStaticContentType(`${slug}.html`)).toBe(
        "text/html; charset=utf-8"
      );
      expect(resolveQaStaticContentType(`${slug}.js`)).toBe(
        "text/javascript; charset=utf-8"
      );
      expect(resolveQaStaticContentType(`${slug}.css`)).toBe(
        "text/css; charset=utf-8"
      );
      expect(resolveQaStaticContentType(`${slug}.bin`)).toBe(
        "application/octet-stream"
      );

      const s = clampHttpByteRangeStart(start, total);
      const e = clampHttpByteRangeEnd(start, end, total);
      expect(s).toBeGreaterThanOrEqual(0);
      expect(s).toBeLessThan(total);
      expect(e).toBeGreaterThanOrEqual(s);
      expect(e).toBeLessThan(total);

      const videoHtml = renderUiToHtml({
        $ui: "media",
        children: [],
        props: {
          caption: `QA capture for ${slug}`,
          mediaKind: "video",
          poster: `/api/ops/qa-media/qa-${slug}.png`,
          src: `/api/ops/qa-media/${safeName}`,
        },
      });
      expect(videoHtml).toContain("<video");
      expect(videoHtml).toContain(`src="/api/ops/qa-media/${safeName}"`);
      expect(videoHtml).toContain("controls");
      expect(videoHtml).toContain(`QA capture for ${slug}`);

      const xssHtml = renderUiToHtml({
        $ui: "media",
        children: [],
        props: {
          mediaKind: "video",
          src: `javascript:alert('${slug}')`,
        },
      });
      expect(xssHtml).not.toContain("javascript:");
      expect(xssHtml).toContain("No verified QA media attached yet.");
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "runPostLandingClosureOnSession auto-enqueues depth<=1 wire/cleanup tasks with provenance and is strictly loop-free and idempotent",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-plc-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          try {
            const cands = inspectLandedDiffForClosure({
              changedFiles: [`specs/core/${slug}.lion.json`],
              commitSha: "deadbeef1234",
              diffText: "+// TODO: finish wiring\n",
              parentTaskId: `res-${slug}`,
              requiresManualQa: false,
            });
            expect(cands.map((c) => c.originKind).sort()).toEqual([
              "cleanup",
              "wire_up",
            ]);

            const first = await runPostLandingClosureOnSession(handle.session, {
              changedFiles: [`specs/core/${slug}.lion.json`],
              commitSha: "deadbeef1234",
              diffText: "+// TODO: finish wiring\n",
              parentTaskId: `res-${slug}`,
              requiresManualQa: false,
            });
            expect(first.skippedDerived).toBe(false);
            expect(first.enqueuedTaskIds).toHaveLength(2);

            // Second call is strictly idempotent
            const second = await runPostLandingClosureOnSession(
              handle.session,
              {
                changedFiles: [`specs/core/${slug}.lion.json`],
                commitSha: "deadbeef1234",
                diffText: "+// TODO: finish wiring\n",
                parentTaskId: `res-${slug}`,
                requiresManualQa: false,
              }
            );
            expect(second.enqueuedTaskIds).toEqual([]);

            // Derived parent tasks NEVER spawn children (depth <= 1 termination)
            for (const derivedId of first.enqueuedTaskIds) {
              expect(isDerivedPostLandingTaskId(derivedId)).toBe(true);
              const nested = await runPostLandingClosureOnSession(
                handle.session,
                {
                  changedFiles: [`specs/core/${slug}.lion.json`],
                  commitSha: "cafebabe5678",
                  diffText: "+// FIXME: never loop\n",
                  parentTaskId: derivedId,
                  requiresManualQa: false,
                }
              );
              expect(nested.skippedDerived).toBe(true);
              expect(nested.enqueuedTaskIds).toEqual([]);
            }

            const provs = await queryTaskProvenance(handle.session);
            expect(
              provs.some(
                (p) =>
                  p.originKind === "wire_up" &&
                  p.goalId === "zero-prompt-closure-100"
              )
            ).toBe(true);
            expect(
              provs.some(
                (p) =>
                  p.originKind === "cleanup" &&
                  p.goalId === "zero-prompt-closure-100"
              )
            ).toBe(true);
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "captureQaVideoForTask records real Playwright .webm video + .png poster and auto-enqueues qa-fix-* when page errors occur",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qavid-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        const okPage = join(tmp, "ok.html");
        const okMod = join(tmp, "ok-mod.js");
        const brokenPage = join(tmp, "broken.html");
        writeFileSync(
          okMod,
          `document.documentElement.dataset.qaMod = "${slug}";\n`,
          "utf8"
        );
        writeFileSync(
          okPage,
          `<!doctype html><html><body><main><h1>QA OK ${slug}</h1><p>Clean render</p></main><script type="module" src="./ok-mod.js"></script></body></html>`,
          "utf8"
        );
        writeFileSync(
          brokenPage,
          `<!doctype html><html><body><main><h1>QA Broken ${slug}</h1></main><script>throw new Error("boom-${slug}");</script></body></html>`,
          "utf8"
        );
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          try {
            const okRes = await captureQaVideoForTask(handle.session, {
              commitSha: "11223344",
              epoch: 1,
              repoRoot: tmp,
              storePath,
              surface: "docs",
              targetUrl: `file://${okPage}`,
              taskId: `ok-${slug}`,
            });
            expect(okRes.passed).toBe(true);
            expect(okRes.consoleErrors).toEqual([]);
            expect(okRes.pageErrors).toEqual([]);
            expect(okRes.oracleViolations).toBe(0);
            expect(okRes.videoFile).toBeTruthy();
            expect(okRes.posterFile).toBeTruthy();
            expect(okRes.fixTaskId).toBeUndefined();
            expect(
              existsSync(join(tmp, "lion-qa-media", okRes.videoFile as string))
            ).toBe(true);

            const badRes = await captureQaVideoForTask(handle.session, {
              commitSha: "55667788",
              epoch: 1,
              repoRoot: tmp,
              storePath,
              surface: "docs",
              targetUrl: `file://${brokenPage}`,
              taskId: `bad-${slug}`,
            });
            expect(badRes.passed).toBe(false);
            expect(badRes.pageErrors.length).toBeGreaterThan(0);
            expect(badRes.fixTaskId).toMatch(QA_FIX_PREFIX_RE);

            const arts = await queryWorkQaArtifacts(handle.session);
            expect(
              arts.some(
                (a) =>
                  a.taskId === `ok-${slug}` && a.kind === "video" && a.passed
              )
            ).toBe(true);
            expect(
              arts.some(
                (a) =>
                  a.taskId === `bad-${slug}` && a.kind === "video" && !a.passed
              )
            ).toBe(true);

            const fixRows = await queryRows(handle.session, [
              "query",
              [
                "work/task",
                ["quote", badRes.fixTaskId as string],
                "?_t",
                "?_m",
                "?_s",
                "?_c",
              ],
            ]);
            expect(fixRows.length).toBe(1);

            const docsIndexRes = await captureQaVideoForTask(undefined, {
              commitSha: "99aabbcc",
              epoch: 1,
              repoRoot: REPOSITORY_ROOT,
              storePath,
              surface: "docs",
              taskId: `docs-index-${slug}`,
            });
            expect(docsIndexRes.consoleErrors).toEqual([]);
            expect(docsIndexRes.pageErrors).toEqual([]);
            expect(docsIndexRes.oracleViolations).toBe(0);
            expect(docsIndexRes.oraclePassed).toBe(true);
            expect(docsIndexRes.passed).toBe(true);
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "captureQaVideoForTask serves local file:// ES module pages over loopback HTTP and passes cleanly on docs/index.html",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qaesm-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        const modPage = join(tmp, "module.html");
        const modScript = join(tmp, "mod.js");
        writeFileSync(
          modScript,
          `document.documentElement.dataset.loaded = ${JSON.stringify(slug)};\n`,
          "utf8"
        );
        writeFileSync(
          modPage,
          `<!doctype html><html><head><script type="module" src="./mod.js"></script></head><body><main><h1>Module QA ${slug}</h1></main></body></html>`,
          "utf8"
        );
        try {
          const esmRes = await captureQaVideoForTask(undefined, {
            commitSha: "aabbccdd",
            epoch: 1,
            repoRoot: tmp,
            storePath,
            surface: "docs",
            targetUrl: `file://${modPage}`,
            taskId: `esm-${slug}`,
          });
          expect(esmRes.consoleErrors).toEqual([]);
          expect(esmRes.pageErrors).toEqual([]);
          expect(esmRes.oracleViolations).toBe(0);
          expect(esmRes.passed).toBe(true);

          const repoRoot = resolve(import.meta.dirname, "../../../..");
          const docsIndexRes = await captureQaVideoForTask(undefined, {
            commitSha: "1386e63b",
            epoch: 1,
            repoRoot,
            storePath,
            surface: "docs",
            targetUrl: `file://${join(repoRoot, "docs", "index.html")}`,
            taskId: `docs-index-${slug}`,
          });
          expect(docsIndexRes.consoleErrors).toEqual([]);
          expect(docsIndexRes.pageErrors).toEqual([]);
          expect(docsIndexRes.oracleViolations).toBe(0);
          expect(docsIndexRes.passed).toBe(true);
          expect(docsIndexRes.videoFile).toBeTruthy();
          expect(docsIndexRes.posterFile).toBeTruthy();
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "isQaPathWithinRoot enforces directory confinement and resolveQaStaticContentType maps static web assets",
    {
      child: slugArb,
      rootSeg: slugArb,
    },
    ({ child, rootSeg }) => {
      const rootDir = `/srv/${rootSeg}`;
      expect(isQaPathWithinRoot(rootDir, rootDir, "/")).toBe(true);
      expect(isQaPathWithinRoot(rootDir, `${rootDir}/${child}.js`, "/")).toBe(
        true
      );
      expect(
        isQaPathWithinRoot(rootDir, `${rootDir}-evil/${child}.js`, "/")
      ).toBe(false);
      expect(isQaPathWithinRoot("", `${rootDir}/${child}.js`, "/")).toBe(false);

      expect(resolveQaStaticContentType(`${child}.js`)).toBe(
        "text/javascript; charset=utf-8"
      );
      expect(resolveQaStaticContentType(`${child}.html`)).toBe(
        "text/html; charset=utf-8"
      );
      expect(resolveQaStaticContentType(`${child}.css`)).toBe(
        "text/css; charset=utf-8"
      );
      expect(resolveQaStaticContentType(`${child}.unknown`)).toBe(
        "application/octet-stream"
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "captureQaVideoForTask serves file:// ES-module pages over loopback HTTP with 0 CORS errors and passes live docs/index.html QA",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qa-esm-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        const moduleFile = join(tmp, "app.js");
        const htmlFile = join(tmp, "index.html");
        writeFileSync(
          moduleFile,
          `document.documentElement.dataset.esmLoaded = "${slug}";`,
          "utf8"
        );
        writeFileSync(
          htmlFile,
          `<!doctype html><html><head><script type="module" src="app.js?v=123"></script></head><body><main><h1>ESM ${slug}</h1></main></body></html>`,
          "utf8"
        );
        try {
          expect(
            await startLocalQaStaticServer("https://example.com/", tmp)
          ).toBeUndefined();
          expect(
            await startLocalQaStaticServer(
              `file://${join(tmp, "missing.html")}`,
              tmp
            )
          ).toBeUndefined();

          const esmRes = await captureQaVideoForTask(undefined, {
            commitSha: "99aabbcc",
            epoch: 1,
            repoRoot: tmp,
            storePath,
            surface: "docs",
            targetUrl: `file://${htmlFile}`,
            taskId: `esm-${slug}`,
          });
          expect(esmRes.passed).toBe(true);
          expect(esmRes.consoleErrors).toEqual([]);
          expect(esmRes.pageErrors).toEqual([]);
          expect(esmRes.oracleViolations).toBe(0);
          expect(esmRes.oraclePassed).toBe(true);

          const repoRoot = resolve(import.meta.dirname, "../../../..");
          const docsIndexRes = await captureQaVideoForTask(undefined, {
            commitSha: "582075d9",
            epoch: 1,
            repoRoot,
            storePath,
            surface: "docs",
            taskId: `docs-index-${slug}`,
          });
          expect(docsIndexRes.passed).toBe(true);
          expect(docsIndexRes.consoleErrors).toEqual([]);
          expect(docsIndexRes.pageErrors).toEqual([]);
          expect(docsIndexRes.oracleViolations).toBe(0);
          expect(docsIndexRes.oraclePassed).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "resolveStaticQaContentType maps static web assets and resolveLocalQaStaticTarget roots docs/ files safely",
    { slug: slugArb },
    ({ slug }) => {
      expect(resolveStaticQaContentType(`${slug}.html`)).toBe(
        "text/html; charset=utf-8"
      );
      expect(resolveStaticQaContentType(`${slug}.js`)).toBe(
        "application/javascript; charset=utf-8"
      );
      expect(resolveStaticQaContentType(`${slug}.css`)).toBe(
        "text/css; charset=utf-8"
      );
      expect(resolveStaticQaContentType(`${slug}.svg`)).toBe("image/svg+xml");
      expect(resolveStaticQaContentType(`${slug}.bin`)).toBe(
        "application/octet-stream"
      );

      const tmp = mkdtempSync(join(tmpdir(), `lion-qastatic-${slug}-`));
      try {
        const docsNested = join(tmp, "docs", "blog");
        mkdirSync(docsNested, { recursive: true });
        const blogFile = join(docsNested, `${slug}.html`);
        writeFileSync(blogFile, "<!doctype html><h1>ok</h1>", "utf8");
        const resolvedDocs = resolveLocalQaStaticTarget(
          tmp,
          `file://${blogFile}`
        );
        expect(resolvedDocs).toEqual({
          relEntry: `blog/${slug}.html`,
          serveRoot: resolve(tmp, "docs"),
        });

        const standalone = join(tmp, `${slug}.html`);
        writeFileSync(standalone, "<!doctype html><h1>ok</h1>", "utf8");
        const resolvedStandalone = resolveLocalQaStaticTarget(
          tmp,
          `file://${standalone}`
        );
        expect(resolvedStandalone).toEqual({
          relEntry: `${slug}.html`,
          serveRoot: resolve(tmp),
        });

        expect(
          resolveLocalQaStaticTarget(tmp, `file://${join(tmp, "missing.html")}`)
        ).toBeUndefined();
        expect(
          resolveLocalQaStaticTarget(tmp, "https://example.com/index.html")
        ).toBeUndefined();
      } finally {
        rmSync(tmp, { force: true, recursive: true });
      }
    },
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "captureQaVideoForTask serves file:// ES-module pages over loopback HTTP with zero CORS console errors and zero decorative pulse-dot oracle violations",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qaesm-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        const docsDir = join(tmp, "docs");
        mkdirSync(docsDir, { recursive: true });
        writeFileSync(
          join(docsDir, "app.js"),
          `document.getElementById("status").textContent = "module-ok-${slug}";\n`,
          "utf8"
        );
        const indexPath = join(docsDir, "index.html");
        writeFileSync(
          indexPath,
          `<!doctype html><html><head><style>
.pulse-dot { position: relative; display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #f59e0b; }
.pulse-dot::after { position: absolute; inset: 0; content: ""; border-radius: 50%; background: #f59e0b; transform: scale(2.5); }
</style><script type="module" src="app.js?v=${slug}"></script></head><body><main><span class="pulse-dot" aria-hidden="true"></span><h1 id="status">pending</h1></main></body></html>`,
          "utf8"
        );
        try {
          const res = await captureQaVideoForTask(undefined, {
            commitSha: "c8927328",
            epoch: 1,
            repoRoot: tmp,
            storePath,
            surface: "docs",
            targetUrl: `file://${indexPath}`,
            taskId: `esm-${slug}`,
          });
          expect(res.consoleErrors).toEqual([]);
          expect(res.pageErrors).toEqual([]);
          expect(res.oracleViolations).toBe(0);
          expect(res.oraclePassed).toBe(true);
          expect(res.passed).toBe(true);
          expect(res.fixTaskId).toBeUndefined();
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "findCompanionBlogHtmlPath and selectDefaultQaTargetUrl resolve feature blog walkthroughs without spurious matches",
    {
      noise: slugArb,
      sha: slugArb,
    },
    ({ noise, sha }) => {
      const fullTaskPath = findCompanionBlogHtmlPath(
        REPOSITORY,
        `res-df-proof-envelopes-constrained-schema-and-ingest ${noise}`
      );
      expect(fullTaskPath).toBe(
        join(
          REPOSITORY,
          "docs",
          "blog",
          "dogfood-proof-envelopes-constrained-schema-and-ingest.html"
        )
      );

      const qaCapturePath = findCompanionBlogHtmlPath(
        REPOSITORY,
        `qa-capture-res-df-proof-envelopes-constrain-${sha}`
      );
      expect(qaCapturePath).toBe(
        join(
          REPOSITORY,
          "docs",
          "blog",
          "dogfood-proof-envelopes-constrained-schema-and-ingest.html"
        )
      );

      const defaultUrl = selectDefaultQaTargetUrl(
        REPOSITORY,
        "docs",
        "",
        undefined,
        `qa-capture-res-df-proof-envelopes-constrain-${sha}`
      );
      expect(defaultUrl).toBe(
        `file://${join(
          REPOSITORY,
          "docs",
          "blog",
          "dogfood-proof-envelopes-constrained-schema-and-ingest.html"
        )}`
      );

      const opsUrl = selectDefaultQaTargetUrl(
        REPOSITORY,
        "ops",
        "ops dashboard",
        "http://127.0.0.1:3040",
        "res-df-proof-envelopes-constrained-schema-and-ingest"
      );
      expect(opsUrl).toBe("http://127.0.0.1:3040");

      const unrelated = findCompanionBlogHtmlPath(
        REPOSITORY,
        `zzz-${noise}-qqq-${sha}`
      );
      expect(unrelated).toBeUndefined();
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "captureQaVideoForTask serves local docs ES-module pages over loopback HTTP with zero CORS errors and qaMediaByTask preserves the newest passing artifact",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-qadocs-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        const docsDir = join(tmp, "docs");
        const blogDir = join(docsDir, "blog");
        mkdirSync(blogDir, { recursive: true });
        writeFileSync(
          join(docsDir, "app.js"),
          `document.documentElement.dataset.loaded = "${slug}";\n`,
          "utf8"
        );
        const blogPage = join(blogDir, `feature-${slug}-walkthrough.html`);
        writeFileSync(
          blogPage,
          `<!doctype html><html><head><script type="module" src="../app.js"></script></head><body><main><h1>Walkthrough ${slug}</h1><p>Loaded cleanly over loopback HTTP.</p></main></body></html>`,
          "utf8"
        );
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          try {
            const taskId = `res-feature-${slug}-walkthrough`;
            await recordWorkQaArtifact(handle.session, {
              artifactId: `qa-${taskId}-e1-old-video`,
              commitSha: "00001111",
              createdMs: 1_700_000_000_000,
              epoch: 1,
              kind: "video",
              passed: false,
              relFile: `qa-${taskId}-e1-old.webm`,
              summary: "Prior failed file:// capture",
              taskId,
            });

            const res = await captureQaVideoForTask(handle.session, {
              commitSha: "ab7964cb",
              epoch: 2,
              repoRoot: tmp,
              storePath,
              surface: "docs",
              taskId,
            });
            expect(res.passed).toBe(true);
            expect(res.consoleErrors).toEqual([]);
            expect(res.pageErrors).toEqual([]);
            expect(res.oracleViolations).toBe(0);
            expect(res.targetUrl).toContain("http://127.0.0.1:");
            expect(res.targetUrl).toContain(
              `/blog/feature-${slug}-walkthrough.html`
            );
            expect(res.videoFile).toBeTruthy();
            expect(res.posterFile).toBeTruthy();

            const liveRes = await captureQaVideoForTask(undefined, {
              commitSha: "ab7964cb",
              epoch: 1,
              repoRoot: REPOSITORY,
              storePath,
              surface: "docs",
              taskId: "res-df-proof-envelopes-constrained-schema-and-ingest",
            });
            expect(liveRes.passed).toBe(true);
            expect(liveRes.consoleErrors).toEqual([]);
            expect(liveRes.pageErrors).toEqual([]);
            expect(liveRes.oracleViolations).toBe(0);
            expect(liveRes.targetUrl).toContain(
              "/blog/dogfood-proof-envelopes-constrained-schema-and-ingest.html"
            );

            const autonomy = await collectOpsAutonomyData(
              handle.session,
              storePath,
              {
                agentFrictionCount: 0,
                completedTasks: 1,
                firstPassQaPct: 100,
                intentAlignmentPct: 100,
                totalTasks: 1,
              },
              tmp
            );
            const media = autonomy.qaMediaByTask[taskId];
            expect(media?.passed).toBe(true);
            expect(media?.videoUrl).toBe(
              `/api/ops/qa-media/${encodeURIComponent(res.videoFile as string)}`
            );
            expect(media?.posterUrl).toBe(
              `/api/ops/qa-media/${encodeURIComponent(res.posterFile as string)}`
            );
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );
});
