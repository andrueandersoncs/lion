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
import {
  type AgentHost,
  computePolynomialTokenSavings,
  createAgentHost,
  createMemoryWorkspace,
  DEFAULT_AGENT_POLYNOMIAL_TREE,
  validatePolynomialInterfaceTree,
  validateToolOutputAgainstDirection,
} from "@lionlang/agent";
import { startLionServer } from "@lionlang/cli/runtime";
import { Effect, Schema } from "effect";
import { startOpsServer } from "../ops-server.ts";
import {
  buildQaMediaStem,
  captureQaVideoForTask,
  resolveSharedQaMediaDir,
  selectDefaultQaTargetUrl,
} from "../qa-video-capture.ts";
import { isQaMediaFilenameAllowed } from "../qa-video-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  parseScenarioSpec,
  type ScenarioCheckRecord,
  validateScenarioResult,
} from "../scenario-qa.ts";
import { REPOSITORY } from "../sources.ts";
import { queryWorkQaArtifacts } from "../work-queue.ts";

const TASK_ID = "res-khio-dependent-polynomial-tool-interface-tree";
const COMMIT_SHA = "2bd8e15397d53580629f5ed95f49cf2285149403";
const WEBM_EXT_RE = /\.webm$/;
const PNG_EXT_RE = /\.png$/;
const HEX_SHA_RE = /^[0-9a-f]+$/;

const epochArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(25)
);

const shaArb = Schema.String.check(
  Schema.isMinLength(6),
  Schema.isMaxLength(16),
  Schema.isPattern(HEX_SHA_RE)
);

const phaseToolCountArb = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(4),
  Schema.isLessThanOrEqualTo(12)
);

interface JsonRpcResult {
  readonly capabilities?: Record<string, unknown>;
  readonly content?: readonly { readonly text?: string }[];
  readonly isError?: boolean;
  readonly tools?: readonly {
    readonly name: string;
    readonly outputSchema?: { readonly type?: string };
  }[];
}

interface JsonRpcLineResponse {
  readonly error?: { readonly code: number; readonly message: string };
  readonly id?: number;
  readonly jsonrpc: string;
  readonly result?: JsonRpcResult;
}

const runLiveMcpStdioSession = (
  requests: readonly Record<string, unknown>[]
): Promise<readonly JsonRpcLineResponse[]> =>
  new Promise((resolveResponses, rejectResponses) => {
    const child = spawn(
      "bun",
      ["run", join(REPOSITORY, "packages", "cli", "src", "bin.ts"), "mcp"],
      {
        cwd: REPOSITORY,
        stdio: ["pipe", "pipe", "pipe"],
      }
    );
    let stdoutBuf = "";
    let stderrBuf = "";
    const deadline = AbortSignal.timeout(20_000);
    const onAbort = () => {
      child.kill("SIGKILL");
      rejectResponses(
        new Error(
          `Timed out waiting for lion mcp stdio responses (stdout=${stdoutBuf}, stderr=${stderrBuf})`
        )
      );
    };
    deadline.addEventListener("abort", onAbort, { once: true });

    child.stdout?.on("data", (chunk: unknown) => {
      stdoutBuf += String(chunk);
    });
    child.stderr?.on("data", (chunk: unknown) => {
      stderrBuf += String(chunk);
    });
    child.on("error", (err) => {
      deadline.removeEventListener("abort", onAbort);
      rejectResponses(err);
    });
    child.on("close", (code) => {
      deadline.removeEventListener("abort", onAbort);
      if (code !== 0) {
        rejectResponses(
          new Error(
            `lion mcp exited with code ${code ?? "signal"}: stderr=${stderrBuf}`
          )
        );
        return;
      }
      const lines = stdoutBuf
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("{"));
      try {
        resolveResponses(
          lines.map((line) => JSON.parse(line) as JsonRpcLineResponse)
        );
      } catch (parseErr) {
        rejectResponses(parseErr);
      }
    });

    const payload = `${requests.map((r) => JSON.stringify(r)).join("\n")}\n`;
    child.stdin?.end(payload);
  });

const postMcpRpc = async (
  url: string,
  body: Record<string, unknown>
): Promise<JsonRpcLineResponse> => {
  const res = await fetch(`${url}/v1/mcp`, {
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
    method: "POST",
  });
  expect(res.status).toBe(200);
  return (await res.json()) as JsonRpcLineResponse;
};

describe("QA verification & walkthrough video for res-khio-dependent-polynomial-tool-interface-tree (2bd8e153)", () => {
  it.prop(
    "buildQaMediaStem produces valid QA media filenames and calibrated polynomial token savings hold across epochs, SHAs, and narrowed phases",
    { activeTools: phaseToolCountArb, epoch: epochArb, sha: shaArb },
    ({ activeTools, epoch, sha }) => {
      const stem = buildQaMediaStem(TASK_ID, epoch, sha);
      expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
      expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);

      const savings = computePolynomialTokenSavings(32, activeTools, 65);
      expect(savings.fullTokens).toBe(2080);
      expect(savings.activeTokens).toBe(activeTools * 65);
      expect(savings.reductionPercent).toBeGreaterThanOrEqual(62.5);
      expect(savings.reductionPercent).toBeLessThanOrEqual(87.5);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "verifies live stdio MCP CLI, HTTP /v1/mcp polynomial epoch barrier, AgentHost lifecycle, Playwright UI walkthrough videos, HTTP 206 playback, and scenario spec validation",
    () =>
      Effect.promise(async () => {
        const checks: ScenarioCheckRecord[] = [];
        const tmp = mkdtempSync(join(tmpdir(), "lion-polytr-qa-walkthrough-"));
        const storePath = join(tmp, "lion-project.sqlite");

        try {
          // 1. Live `lion mcp` CLI over stdio: initialize, tools/list outputSchema, and tools/call
          const stdioResponses = await runLiveMcpStdioSession([
            {
              id: 1,
              jsonrpc: "2.0",
              method: "initialize",
              params: {
                capabilities: {},
                clientInfo: { name: "polytr-qa", version: "1.0.0" },
                protocolVersion: "2024-11-05",
              },
            },
            { id: 2, jsonrpc: "2.0", method: "tools/list", params: {} },
            {
              id: 3,
              jsonrpc: "2.0",
              method: "tools/call",
              params: {
                arguments: { program: ["number/add", 20, 22] },
                name: "lion_eval",
              },
            },
          ]);
          expect(stdioResponses.length).toBeGreaterThanOrEqual(3);
          const initResp = stdioResponses.find((r) => r.id === 1);
          const listResp = stdioResponses.find((r) => r.id === 2);
          const evalResp = stdioResponses.find((r) => r.id === 3);

          expect(initResp?.result?.capabilities).toEqual({
            resources: {},
            tools: {},
          });
          const stdioTools = listResp?.result?.tools ?? [];
          expect(stdioTools.length).toBeGreaterThanOrEqual(23);
          for (const tool of stdioTools) {
            expect(tool.outputSchema).toBeDefined();
            expect(tool.outputSchema?.type).toBe("object");
          }
          expect(evalResp?.result?.isError).toBe(false);
          const evalText = (evalResp?.result?.content ?? [])[0]?.text;
          expect(evalText).toContain("42");

          checks.push({
            evidence: `Live lion mcp stdio initialize + tools/list (${stdioTools.length} tools all with object outputSchema) + lion_eval -> 42`,
            id: "cli-mcp-stdio-output-schemas",
            status: "pass",
          });

          // 2. Live HTTP /v1/mcp server with opt-in polynomial toolInterfaceStates & epoch barrier
          const mcpSrv = await startLionServer({
            host: "127.0.0.1",
            initialToolState: "readonly",
            port: 0,
            toolInterfaceStates: {
              readonly: ["lion_check", "lion_eval"],
              write: ["lion_check", "lion_eval", "lion_commit"],
            },
          });
          try {
            const httpInit = await postMcpRpc(mcpSrv.url, {
              id: 10,
              jsonrpc: "2.0",
              method: "initialize",
            });
            expect(httpInit.result?.capabilities).toEqual({
              resources: {},
              tools: { listChanged: true },
            });

            const roList = await postMcpRpc(mcpSrv.url, {
              id: 11,
              jsonrpc: "2.0",
              method: "tools/list",
            });
            const roNames = (roList.result?.tools ?? []).map((t) => t.name);
            expect(roNames).toEqual(["lion_check", "lion_eval"]);

            const blockedWrite = await postMcpRpc(mcpSrv.url, {
              id: 12,
              jsonrpc: "2.0",
              method: "tools/call",
              params: {
                arguments: { program: ["relation", "qa_item", ["v"]] },
                name: "lion_commit",
              },
            });
            expect(blockedWrite.result?.isError).toBe(true);
            const blockedText = (blockedWrite.result?.content ?? [])[0]?.text;
            expect(blockedText).toContain("PolynomialInterfaceError");

            // Stage -> unapproved blocked -> approve + in-flight blocked -> idle boundary commit
            expect(mcpSrv.session.stageToolListReshape("write").ok).toBe(true);
            expect(mcpSrv.session.commitToolListReshape().committed).toBe(
              false
            );
            expect(mcpSrv.session.approveToolListReshape().ok).toBe(true);
            mcpSrv.session.beginToolCallEpoch();
            expect(mcpSrv.session.commitToolListReshape().committed).toBe(
              false
            );
            mcpSrv.session.finishToolCallEpoch();

            const committed = mcpSrv.session.commitToolListReshape();
            expect(committed.committed).toBe(true);
            expect(committed.epoch).toBe(2);
            expect(committed.activeState).toBe("write");
            expect(committed.notification).toEqual({
              jsonrpc: "2.0",
              method: "notifications/tools/list_changed",
              params: { epoch: 2, state: "write" },
            });

            const rwList = await postMcpRpc(mcpSrv.url, {
              id: 13,
              jsonrpc: "2.0",
              method: "tools/list",
            });
            const rwNames = (rwList.result?.tools ?? []).map((t) => t.name);
            expect(rwNames).toEqual(["lion_check", "lion_eval", "lion_commit"]);

            const okWrite = await postMcpRpc(mcpSrv.url, {
              id: 14,
              jsonrpc: "2.0",
              method: "tools/call",
              params: {
                arguments: { program: ["relation", "qa_item", ["v"]] },
                name: "lion_commit",
              },
            });
            expect(okWrite.result?.isError).toBe(false);

            checks.push({
              evidence: `Live HTTP POST ${mcpSrv.url}/v1/mcp verified listChanged=true, readonly narrowing (2 tools), PolynomialInterfaceError block, mid-call epoch barrier, idle epoch 1->2 transition, and write-state lion_commit`,
              id: "http-mcp-polynomial-epoch-barrier",
              status: "pass",
            });
          } finally {
            await mcpSrv.close();
          }

          // 3. Live AgentHost multi-phase explore -> edit -> verify -> done walkthrough + KV invariance
          const treeCheck = validatePolynomialInterfaceTree(
            DEFAULT_AGENT_POLYNOMIAL_TREE
          );
          expect(treeCheck.ok).toBe(true);
          expect(treeCheck.stateCount).toBe(4);

          let callIdx = 0;
          let hostRef: AgentHost | undefined;
          let midTurnCommitResult: boolean | undefined;

          const host = await Effect.runPromise(
            createAgentHost({
              model: {
                generate: (req) => {
                  callIdx += 1;
                  if (callIdx === 1) {
                    expect(req.activePolynomialState).toBe("explore");
                    expect(req.activeSchemaEpoch).toBe(1);
                    const poly = hostRef?.polynomialInterface;
                    if (poly !== undefined) {
                      poly.stageReshape("edit", "ready_to_edit");
                      poly.approveReshape();
                      midTurnCommitResult = poly.commitReshape().committed;
                    }
                    return Effect.succeed({
                      toolCalls: [
                        {
                          args: {
                            "new-string": "mutated",
                            "old-string": "initial",
                            path: "sample.txt",
                          },
                          id: "qa_blocked_edit",
                          tool: "edit-file",
                        },
                      ],
                    });
                  }
                  return Effect.succeed({ text: "phase turn complete" });
                },
                summarize: () => Effect.succeed("summary"),
              },
              polynomialInterfaceTree: DEFAULT_AGENT_POLYNOMIAL_TREE,
              workspace: createMemoryWorkspace({ "sample.txt": "initial" }),
            })
          );
          hostRef = host;

          const exploreTurn = await host.submitUserMessage(
            "inspect before editing"
          );
          expect(midTurnCommitResult).toBe(false);
          expect(
            exploreTurn.unsafeTools.some((u) =>
              u.reason.includes(
                "Tool not exposed in active polynomial interface state (explore): edit-file"
              )
            )
          ).toBe(true);

          const poly = host.polynomialInterface;
          expect(poly).toBeDefined();
          const exploreSavings = poly?.getTokenSavings(32, 65);
          expect(exploreSavings?.reductionPercent).toBe(75);

          // Direction check on explore -> edit
          const dirOk = validateToolOutputAgainstDirection(
            DEFAULT_AGENT_POLYNOMIAL_TREE,
            "explore",
            "read-file",
            "ready_to_edit",
            "initial"
          );
          expect(dirOk).toEqual({ nextState: "edit", ok: true });

          // Idle transitions: explore (ep 1) -> edit (ep 2) -> verify (ep 3) -> done (ep 4)
          const toEdit = poly?.commitReshape();
          expect(toEdit?.committed).toBe(true);
          expect(toEdit?.state.activeState).toBe("edit");
          expect(toEdit?.state.epoch).toBe(2);

          expect(poly?.stageReshape("verify", "edited").ok).toBe(true);
          expect(poly?.approveReshape().ok).toBe(true);
          const toVerify = poly?.commitReshape();
          expect(toVerify?.committed).toBe(true);
          expect(toVerify?.state.activeState).toBe("verify");
          expect(toVerify?.state.epoch).toBe(3);

          expect(poly?.stageReshape("done", "passed").ok).toBe(true);
          expect(poly?.approveReshape().ok).toBe(true);
          const toDone = poly?.commitReshape();
          expect(toDone?.committed).toBe(true);
          expect(toDone?.state.activeState).toBe("done");
          expect(toDone?.state.epoch).toBe(4);
          expect(toDone?.state.systemPromptEpoch).toBe(0);
          expect(poly?.getActiveToolNames()).toEqual([]);

          const violations = host.queryMemory([
            "query",
            ["polynomial_epoch_violation", "?ep", "?reason"],
          ]);
          expect(violations.ok).toBe(true);
          expect(violations.value).toEqual([]);

          const promptEpochs = host.queryMemory([
            "find",
            "?ep",
            ["system_prompt", "?ep", "?_"],
          ]);
          expect(promptEpochs.ok).toBe(true);
          expect(promptEpochs.value).toEqual([0]);

          checks.push({
            evidence: `AgentHost walked explore->edit->verify->done (epoch 1->4), blocked out-of-state edit-file, 0 epoch violations, system_prompt epoch=[0], explore token reduction=${exploreSavings?.reductionPercent}%`,
            id: "agent-polynomial-lifecycle-and-kv-invariance",
            status: "pass",
          });

          // 4. Live Mission Control ops-server UI Playwright walkthrough video + HTTP 206 streaming
          let opsVideoFile = "";
          let opsPosterFile = "";
          let docsVideoFile = "";

          const ops = await startOpsServer({
            authToken: "polytr-qa-ops-token",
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
            const qaHandle = await openSharedQueueSession(
              REPOSITORY,
              storePath
            );
            try {
              const opsQa = await captureQaVideoForTask(qaHandle.session, {
                authToken: ops.authToken,
                commitSha: COMMIT_SHA,
                epoch: 1,
                opsBaseUrl: ops.url,
                repoRoot: REPOSITORY,
                storePath,
                surface: "ops",
                targetUrl: ops.url,
                taskId: TASK_ID,
              });
              expect(opsQa.passed).toBe(true);
              expect(opsQa.consoleErrors).toEqual([]);
              expect(opsQa.pageErrors).toEqual([]);
              expect(opsQa.oraclePassed).toBe(true);
              expect(opsQa.oracleViolations).toBe(0);
              expect(opsQa.videoFile).toMatch(WEBM_EXT_RE);
              expect(opsQa.posterFile).toMatch(PNG_EXT_RE);

              const mediaDir = resolveSharedQaMediaDir(REPOSITORY, storePath);
              opsVideoFile = opsQa.videoFile as string;
              opsPosterFile = opsQa.posterFile as string;
              const opsVidPath = join(mediaDir, opsVideoFile);
              const opsPosterPath = join(mediaDir, opsPosterFile);
              expect(existsSync(opsVidPath)).toBe(true);
              expect(statSync(opsVidPath).size).toBeGreaterThan(1000);
              expect(existsSync(opsPosterPath)).toBe(true);
              expect(statSync(opsPosterPath).size).toBeGreaterThan(1000);

              const artifacts = await queryWorkQaArtifacts(qaHandle.session);
              expect(
                artifacts.some(
                  (a) => a.taskId === TASK_ID && a.kind === "video" && a.passed
                )
              ).toBe(true);
              expect(
                artifacts.some(
                  (a) => a.taskId === TASK_ID && a.kind === "poster" && a.passed
                )
              ).toBe(true);

              const rangeRes = await fetch(
                `${ops.url}/api/ops/qa-media/${encodeURIComponent(opsVideoFile)}`,
                {
                  headers: {
                    Authorization: `Bearer ${ops.authToken}`,
                    Range: "bytes=0-1023",
                  },
                }
              );
              expect(rangeRes.status).toBe(206);
              expect(rangeRes.headers.get("content-range")).toContain(
                "bytes 0-"
              );

              checks.push({
                evidence: `${opsQa.summary}; video=${opsVideoFile} (${statSync(opsVidPath).size}B), poster=${opsPosterFile} (${statSync(opsPosterPath).size}B), HTTP 206 verified`,
                id: "ops-server-ui-walkthrough-video-and-http206",
                status: "pass",
              });

              // 5. Live docs/updates.html loopback static HTTP Playwright walkthrough video
              const updatesUrl = selectDefaultQaTargetUrl(
                REPOSITORY,
                "docs",
                "updates"
              );
              const docsQa = await captureQaVideoForTask(qaHandle.session, {
                commitSha: COMMIT_SHA,
                epoch: 1,
                repoRoot: REPOSITORY,
                storePath,
                surface: "docs",
                targetUrl: updatesUrl,
                taskId: `${TASK_ID}-docs`,
              });
              expect(docsQa.passed).toBe(true);
              expect(docsQa.consoleErrors).toEqual([]);
              expect(docsQa.pageErrors).toEqual([]);
              expect(docsQa.oraclePassed).toBe(true);
              expect(docsQa.oracleViolations).toBe(0);
              expect(docsQa.videoFile).toMatch(WEBM_EXT_RE);
              expect(docsQa.posterFile).toMatch(PNG_EXT_RE);

              docsVideoFile = docsQa.videoFile as string;
              const docsVidPath = join(mediaDir, docsVideoFile);
              const docsPosterPath = join(
                mediaDir,
                docsQa.posterFile as string
              );
              expect(existsSync(docsVidPath)).toBe(true);
              expect(statSync(docsVidPath).size).toBeGreaterThan(1000);
              expect(existsSync(docsPosterPath)).toBe(true);
              expect(statSync(docsPosterPath).size).toBeGreaterThan(1000);

              checks.push({
                evidence: `${docsQa.summary}; video=${docsVideoFile} (${statSync(docsVidPath).size}B), poster=${docsQa.posterFile} (${statSync(docsPosterPath).size}B)`,
                id: "docs-updates-ui-walkthrough-video-clean",
                status: "pass",
              });
            } finally {
              qaHandle.close();
            }
          } finally {
            await ops.close();
          }

          // 6. Verify QA media stem safety
          const stem = buildQaMediaStem(TASK_ID, 1, COMMIT_SHA);
          expect(isQaMediaFilenameAllowed(`${stem}.webm`)).toBe(true);
          expect(isQaMediaFilenameAllowed(`${stem}.png`)).toBe(true);
          checks.push({
            evidence: `${stem}.webm and ${stem}.png passed isQaMediaFilenameAllowed`,
            id: "qa-media-stem-safe",
            status: "pass",
          });

          // Validate complete scenario spec against recorded checks & metadata
          const scenarioMd = readFileSync(
            join(REPOSITORY, "qa", "polynomial-tool-interface-tree.md"),
            "utf8"
          );
          const spec = parseScenarioSpec(scenarioMd);
          expect(spec.expectIds).toHaveLength(6);
          expect(spec.recordIds).toEqual([
            "commit-sha",
            "mcp-tool-count",
            "ops-video-file",
            "ops-poster-file",
            "docs-video-file",
          ]);

          const validation = validateScenarioResult(spec, {
            checks,
            recorded: {
              "commit-sha": COMMIT_SHA,
              "docs-video-file": docsVideoFile,
              "mcp-tool-count": stdioTools.length,
              "ops-poster-file": opsPosterFile,
              "ops-video-file": opsVideoFile,
            },
          });
          expect(validation.problems).toEqual([]);
          expect(validation.missingExpectIds).toEqual([]);
          expect(validation.missingRecordIds).toEqual([]);
          expect(validation.ok).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { timeout: 60_000 }
  );
});
