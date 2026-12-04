import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import { AGENT_HARNESS_PROGRAM } from "../../../packages/agent/src/runtime.ts";
import {
  handleMcpRequest,
  LionRuntimeSession,
} from "../../../packages/cli/src/mcp.ts";

const root = resolve(import.meta.dirname, "../../..");
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(
  readFileSync(resolve(root, "packages/core/package.json"), "utf8")
).version;

const mcpSource = readFileSync(
  resolve(root, "packages/cli/src/mcp.ts"),
  "utf8"
);
const agentRuntimeSource = readFileSync(
  resolve(root, "packages/agent/src/runtime.ts"),
  "utf8"
);
const agentHarnessSource = readFileSync(
  resolve(root, "packages/agent/src/harness.json"),
  "utf8"
);
const improvementReadme = readFileSync(
  resolve(root, "improvement/README.md"),
  "utf8"
);
const loopSource = readFileSync(
  resolve(root, "packages/metrics/src/loop.ts"),
  "utf8"
);

// 1. Live MCP unknown-argument silent-fallback test + indentation byte measurement
const mcpAudit = await Effect.runPromise(
  Effect.gen(function* () {
    const session = yield* LionRuntimeSession.create({});
    yield* handleMcpRequest(session, {
      id: 1,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: {
          program: AGENT_HARNESS_PROGRAM,
        },
        name: "lion_commit",
      },
    });
    yield* handleMcpRequest(session, {
      id: 2,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: { action: "fork", name: "staging" },
        name: "lion_branch",
      },
    });
    // Typo: `branch_name` instead of `branch`
    const typoCommit = yield* handleMcpRequest(session, {
      id: 3,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: {
          branch_name: "staging",
          program: [
            "begin",
            ["relation", "probe_leak", ["v"]],
            ["fact", ["probe_leak", 1]],
          ],
        },
        name: "lion_commit",
      },
    });
    const mainCheck = yield* handleMcpRequest(session, {
      id: 4,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: { program: ["query", ["probe_leak", "?v"]] },
        name: "lion_eval",
      },
    });
    const stagingCheck = yield* handleMcpRequest(session, {
      id: 5,
      jsonrpc: "2.0",
      method: "tools/call",
      params: {
        arguments: {
          branch: "staging",
          program: ["query", ["probe_leak", "?v"]],
        },
        name: "lion_eval",
      },
    });
    const inspectResp = yield* handleMcpRequest(session, {
      id: 6,
      jsonrpc: "2.0",
      method: "tools/call",
      params: { arguments: {}, name: "lion_inspect" },
    });

    const inspectText = inspectResp?.result?.content?.[0]?.text ?? "";
    const inspectStructured = inspectResp?.result?.structuredContent;
    const prettyBytes = Buffer.byteLength(inspectText, "utf8");
    const compactBytes = Buffer.byteLength(
      JSON.stringify(inspectStructured),
      "utf8"
    );
    const savedBytes = prettyBytes - compactBytes;
    const overheadPct = Number(
      (((prettyBytes - compactBytes) / compactBytes) * 100).toFixed(2)
    );
    const savingsPct = Number(
      (((prettyBytes - compactBytes) / prettyBytes) * 100).toFixed(2)
    );

    const toolsListResp = yield* handleMcpRequest(session, {
      id: 0,
      jsonrpc: "2.0",
      method: "tools/list",
    });
    const toolsList = toolsListResp?.result?.tools ?? [];
    const totalMcpTools = toolsList.length;
    const toolsWithAdditionalPropertiesFalse = toolsList.filter(
      (t) => t.inputSchema?.additionalProperties === false
    ).length;

    const typoCommitResult = typoCommit?.result;
    const mainRows = mainCheck?.result?.structuredContent?.value;
    const stagingIsError = stagingCheck?.result?.isError;

    return {
      compactBytes,
      overheadPct,
      prettyBytes,
      savedBytes,
      savingsPct,
      stagingMissingRelation: Boolean(stagingIsError),
      toolsWithAdditionalPropertiesFalse,
      totalMcpTools,
      typoCommitAcceptedSilently: typoCommitResult?.isError === false,
      typoLeakedOntoMainRows: Array.isArray(mainRows) ? mainRows.length : 0,
    };
  })
);

// 2. MCP schema strictness & data framing audit
const totalMcpTools = mcpAudit.totalMcpTools;
const toolsWithAdditionalPropertiesFalse =
  mcpAudit.toolsWithAdditionalPropertiesFalse;
const mcpHasPrettyJsonStringify =
  /JSON\.stringify\(encoded,\s*null,\s*2\)/.test(mcpSource);
const mcpHasDataNotInstructionsFraming =
  /data_not_instructions|agent_text_note|data, not instructions/i.test(
    mcpSource
  );

// 3. @lionlang/agent audit: existing strengths vs missing Autofit patterns
const agentShellIgnoresStdin =
  /stdio:\s*\[\s*"ignore",\s*"pipe",\s*"pipe"\s*\]/.test(agentRuntimeSource);
const agentShellScrubsSecrets = /filterShellEnv|SECRET|TOKEN/.test(
  agentRuntimeSource
);
const agentHasDeclarativeHitlApproval =
  /pending_approval|approval_decision|control_paused/.test(agentHarnessSource);
const agentHasSignedSteeringNonce =
  /steering_nonce|STEER_CODE|Message from the user \[/.test(agentRuntimeSource);
const agentHasRedactedDiagnosticBundle =
  /exportFeedback|debugBundle|REDACTED/.test(agentRuntimeSource);

// 4. @lionlang/metrics & research audit
const improvementUsesFrozenPublishedCli = /@lionlang\/cli@0\.14\.0/.test(
  improvementReadme
);
const loopHasCvKeyFingerprint = /cv_key|eval_key|metric_sha256/.test(
  loopSource
);
const loopHasBasedOnLineage = /based_on/.test(loopSource);
const skillsHaveReportProseVerifier = /JUDGING|allowed_numbers|check_text/.test(
  readFileSync(
    resolve(root, ".agents/skills/lion-research/scripts/check-quotes.mjs"),
    "utf8"
  )
);

console.log(
  `Lion host audit for PriorLabs/autofit research at commit ${commit} (core ${coreVersion}), 2026-12-04.`
);
console.log(
  JSON.stringify(
    {
      agentHasDeclarativeHitlApproval,
      agentHasRedactedDiagnosticBundle,
      agentHasSignedSteeringNonce,
      agentShellIgnoresStdin,
      agentShellScrubsSecrets,
      improvementUsesFrozenPublishedCli,
      loopHasBasedOnLineage,
      loopHasCvKeyFingerprint,
      mcpAudit,
      mcpHasDataNotInstructionsFraming,
      mcpHasPrettyJsonStringify,
      skillsHaveReportProseVerifier,
      toolsWithAdditionalPropertiesFalse,
      totalMcpTools,
    },
    null,
    2
  )
);
