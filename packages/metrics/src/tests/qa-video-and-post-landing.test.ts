import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { renderUiToHtml } from "@lionlang/ui/ssr";
import { Effect, Schema } from "effect";

const QA_FIX_PREFIX_RE = /^qa-fix-/;

import {
  inspectLandedDiffForClosure,
  isDerivedPostLandingTaskId,
  runPostLandingClosureOnSession,
} from "../post-landing-closure.ts";
import {
  captureQaVideoForTask,
  startLocalQaStaticServer,
} from "../qa-video-capture.ts";
import {
  clampHttpByteRangeEnd,
  clampHttpByteRangeStart,
  isQaMediaFilenameAllowed,
  isQaPathWithinRoot,
  resolveQaStaticContentType,
} from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  queryRows,
  queryTaskProvenance,
  queryWorkQaArtifacts,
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
        const brokenPage = join(tmp, "broken.html");
        writeFileSync(
          okPage,
          `<!doctype html><html><body><main><h1>QA OK ${slug}</h1><p>Clean render</p></main></body></html>`,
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
          } finally {
            handle.close();
          }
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
});
