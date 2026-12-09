import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { runLionGatesCli } from "../../lion-gates.ts";
import {
  buildQaMediaStem,
  captureQaVideoForTask,
} from "../qa-video-capture.ts";
import { isQaMediaFilenameAllowed } from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { parseScenarioSpec, validateScenarioResult } from "../scenario-qa.ts";
import { REPOSITORY } from "../sources.ts";
import { queryWorkQaArtifacts } from "../work-queue.ts";

const LEADING_SLASHES_RE = /^\/+/;

const DOCS_MIME: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};

const epochArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(25)
);

const shaArb = Schema.String.check(
  Schema.isMinLength(6),
  Schema.isMaxLength(16),
  Schema.isPattern(/^[0-9a-f]+$/)
);

const captureConsoleLog = async (
  fn: () => Promise<number>
): Promise<{ readonly code: number; readonly stdout: string }> => {
  const lines: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map((a) => String(a)).join(" "));
  };
  try {
    const code = await fn();
    return { code, stdout: lines.join("\n") };
  } finally {
    console.log = origLog;
  }
};

const startStaticDocsServer = async (
  docsRoot: string
): Promise<{ readonly close: () => Promise<void>; readonly port: number }> => {
  const server = createServer((req, res) => {
    const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
    const rel =
      urlPath === "/" ? "index.html" : urlPath.replace(LEADING_SLASHES_RE, "");
    const abs = join(docsRoot, rel);
    if (!existsSync(abs)) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    res.setHeader(
      "Content-Type",
      DOCS_MIME[extname(abs)] ?? "application/octet-stream"
    );
    res.end(readFileSync(abs));
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address() as AddressInfo;
  return {
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
    port: addr.port,
  };
};

describe("QA verification for lion-cli-gates-time-quantity-and-sensitivity (f7e228fe)", () => {
  it.prop(
    "buildQaMediaStem produces valid QA media filenames for auto-res-df-lion-cli-gates-time-quantity-and-sensitivity across epochs and SHAs",
    { epoch: epochArb, sha: shaArb },
    ({ epoch, sha }) => {
      const stem = buildQaMediaStem(
        "auto-res-df-lion-cli-gates-time-quantity-and-sensitivity",
        epoch,
        sha
      );
      expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
      expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "verifies live lion-gates CLI flags, QA scenario spec, and Playwright walkthrough video capture of the blog page over local HTTP",
    () =>
      Effect.promise(async () => {
        const scenarioMd = readFileSync(
          join(REPOSITORY, "qa", "lion-cli-gates-time-quantity-sensitivity.md"),
          "utf8"
        );
        const spec = parseScenarioSpec(scenarioMd);
        expect(spec.expectIds).toHaveLength(5);
        expect(spec.recordIds).toEqual([
          "commit-sha",
          "video-file",
          "poster-file",
        ]);

        const helpOut = await captureConsoleLog(() =>
          runLionGatesCli(["--help"])
        );
        expect(helpOut.code).toBe(0);
        expect(helpOut.stdout).toContain(
          "Usage: bun run packages/metrics/lion-gates.ts"
        );

        const allJsonOut = await captureConsoleLog(() =>
          runLionGatesCli(["--json"])
        );
        expect(allJsonOut.code).toBe(0);
        const summary = JSON.parse(allJsonOut.stdout) as {
          readonly checkedFiles: number;
          readonly fmtFiles: number;
          readonly issues: readonly unknown[];
          readonly ok: boolean;
          readonly quantity: {
            readonly budgetRatio: number;
            readonly filesPerSecond: number;
            readonly msPerFile: number;
            readonly unit: string;
          };
          readonly verifiedFiles: number;
        };
        expect(summary.ok).toBe(true);
        expect(summary.issues).toEqual([]);
        expect(summary.fmtFiles).toBeGreaterThanOrEqual(2);
        expect(summary.checkedFiles).toBeGreaterThanOrEqual(4);
        expect(summary.verifiedFiles).toBeGreaterThanOrEqual(4);
        expect(summary.quantity.unit).toBe("ms/file");
        expect(summary.quantity.filesPerSecond).toBeGreaterThan(0);

        for (const flag of ["--fmt", "--check", "--verify"] as const) {
          const single = await captureConsoleLog(() =>
            runLionGatesCli([flag, "--json"])
          );
          expect(single.code).toBe(0);
          const parsed = JSON.parse(single.stdout) as {
            readonly issues: readonly unknown[];
            readonly ok: boolean;
          };
          expect(parsed.ok).toBe(true);
          expect(parsed.issues).toEqual([]);
        }

        const tmp = mkdtempSync(join(tmpdir(), "lion-qa-gates-"));
        const storePath = join(tmp, "lion-project.sqlite");
        const srv = await startStaticDocsServer(join(REPOSITORY, "docs"));
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          try {
            const targetUrl = `http://127.0.0.1:${srv.port}/blog/lion-cli-gates-time-quantity-sensitivity.html`;
            const capture = await captureQaVideoForTask(handle.session, {
              commitSha: "f7e228fe",
              epoch: 1,
              repoRoot: tmp,
              storePath,
              surface: "ui",
              targetUrl,
              taskId:
                "auto-res-df-lion-cli-gates-time-quantity-and-sensitivity",
            });
            expect(capture.passed).toBe(true);
            expect(capture.consoleErrors).toEqual([]);
            expect(capture.pageErrors).toEqual([]);
            expect(capture.oraclePassed).toBe(true);
            expect(capture.oracleViolations).toBe(0);
            expect(capture.videoFile).toBeTruthy();
            expect(capture.posterFile).toBeTruthy();
            const vidPath = join(
              tmp,
              "lion-qa-media",
              capture.videoFile as string
            );
            const posterPath = join(
              tmp,
              "lion-qa-media",
              capture.posterFile as string
            );
            expect(existsSync(vidPath)).toBe(true);
            expect(existsSync(posterPath)).toBe(true);
            expect(statSync(vidPath).size).toBeGreaterThan(1000);
            expect(statSync(posterPath).size).toBeGreaterThan(1000);

            const artifacts = await queryWorkQaArtifacts(handle.session);
            expect(
              artifacts.some(
                (a) =>
                  a.taskId ===
                    "auto-res-df-lion-cli-gates-time-quantity-and-sensitivity" &&
                  a.kind === "video" &&
                  a.passed
              )
            ).toBe(true);

            const validated = validateScenarioResult(spec, {
              checks: [
                {
                  evidence: helpOut.stdout.trim(),
                  id: "cli-help-prints-live-entrypoint",
                  status: "pass",
                },
                {
                  evidence: `fmt=${summary.fmtFiles}, check=${summary.checkedFiles}, verify=${summary.verifiedFiles}, ${summary.quantity.msPerFile} ms/file`,
                  id: "cli-gates-json-passes",
                  status: "pass",
                },
                {
                  evidence: "--fmt, --check, and --verify all exited 0",
                  id: "cli-individual-gates-pass",
                  status: "pass",
                },
                {
                  evidence: capture.summary,
                  id: "ui-blog-walkthrough-video-passes",
                  status: "pass",
                },
                {
                  evidence: `${capture.videoFile}, ${capture.posterFile}`,
                  id: "qa-media-stem-safe",
                  status: "pass",
                },
              ],
              recorded: {
                "commit-sha": "f7e228fe",
                "poster-file": capture.posterFile,
                "video-file": capture.videoFile,
              },
            });
            expect(validated.ok).toBe(true);
            expect(validated.problems).toEqual([]);
          } finally {
            handle.close();
          }
        } finally {
          await srv.close();
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    30_000
  );
});
