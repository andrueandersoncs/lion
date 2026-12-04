#!/usr/bin/env node
// Host audit probe for the rex-integration research run:
// 1. Audits Lion at HEAD across @lionlang/core, @lionlang/ui, @lionlang/repl,
//    @lionlang/cli, and @lionlang/agent for existing Rex / OSC 7501 / OSC 7577
//    support and integration foundations.
// 2. Queries the locally installed Rex CLI (`--autostart=false`, read-only)
//    to record exact live Server API revision, method counts, block creators,
//    and absence of client module / third-party block plugin registration RPCs.
//
// Usage: node research/probes/rex-integration/run.mjs <source-id>
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { emitOrSnapshot } from "../safe-runner.mjs";

const positionalArgs = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const sourceId = positionalArgs[0] ?? "lion-host-rx-2026-12-04";
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const isoNow = new Date().toISOString();

const PLUGIN_REG_RE =
  /plugin|register_module|register_creator|block_creator\.(add|register)/i;
const API_REV_RE = /api:\s*revision\s*(\d+)/i;

const walkTs = (dir, out = []) => {
  if (!existsSync(dir)) {
    return out;
  }
  for (const entry of readdirSync(dir)) {
    if (entry === "tests" || entry === "dist" || entry === "node_modules") {
      continue;
    }
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkTs(full, out);
    } else if (
      entry.endsWith(".ts") ||
      entry.endsWith(".tsx") ||
      entry.endsWith(".json")
    ) {
      out.push(full);
    }
  }
  return out;
};

const scanPattern = (dirs, regex) => {
  const hits = [];
  for (const d of dirs) {
    for (const file of walkTs(d)) {
      const content = readFileSync(file, "utf8");
      if (regex.test(content)) {
        hits.push(file);
      }
    }
  }
  return hits;
};

const srcDirs = [
  "packages/core/src",
  "packages/cli/src",
  "packages/agent/src",
  "packages/ui/src",
  "packages/repl/src",
];

const osc7501Hits = scanPattern(srcDirs, /7501|program_status/i);
const osc7577Hits = scanPattern(srcDirs, /7577|OSC7577_TOKEN|program_resume/i);
const rexEnvHits = scanPattern(
  srcDirs,
  /REX_BLOCK|REX_SERVER|rex\.data\.terminal/i
);
const coreIoHits = scanPattern(
  ["packages/core/src"],
  /from\s+["']node:(net|http|https|child_process|fs|dgram)["']/
);

const uiVdom = readFileSync("packages/ui/src/vdom.ts", "utf8");
const uiBrowser = readFileSync("packages/ui/src/browser-runtime.ts", "utf8");
const replGraph = readFileSync(
  "packages/repl/src/editor/semantic-graph-element.ts",
  "utf8"
);
const agentRuntime = readFileSync("packages/agent/src/runtime.ts", "utf8");
const agentHarness = readFileSync("packages/agent/src/harness.json", "utf8");
const cliServer = readFileSync("packages/cli/src/server.ts", "utf8");
const cliMcp = readFileSync("packages/cli/src/mcp.ts", "utf8");
const cliIndex = readFileSync("packages/cli/src/index.ts", "utf8");

const lionAudit = {
  commit,
  timestamp: isoNow,
  existing_osc7501_source_files: osc7501Hits.length,
  existing_osc7577_source_files: osc7577Hits.length,
  existing_rex_env_source_files: rexEnvHits.length,
  core_node_io_import_files: coreIoHits.length,
  ui_has_opaque_island:
    uiVdom.includes("ui/island") && uiVdom.includes("preserveChildren"),
  ui_has_async_ports: uiBrowser.includes("ports") && uiBrowser.includes("emit"),
  repl_has_pan_zoom_semantic_graph:
    replGraph.includes("lion-semantic-graph") &&
    replGraph.includes("computePortalProjection"),
  agent_has_shell_adapter:
    agentRuntime.includes("export interface ShellAdapter") &&
    agentRuntime.includes("export const filterShellEnv"),
  agent_has_cow_subagent_fork:
    agentRuntime.includes("forkSubagent") &&
    agentRuntime.includes("mergeSubagent"),
  agent_has_unsafe_tool_invariant: agentHarness.includes("unsafe_tool_request"),
  cli_has_serve_sse_mcp_gossip:
    cliServer.includes("text/event-stream") &&
    cliIndex.includes("--peer") &&
    cliIndex.includes("--auth-token"),
  cli_has_stdio_mcp: cliMcp.includes("serveMcpStdio"),
  cli_has_rex_subcommand: /Command\.make\(\s*["']rex["']/.test(cliIndex),
  rex_workspace_package_exists: existsSync("packages/rex/package.json"),
};

const rexBinCandidates = [
  "/Applications/Rex.app/Contents/Helpers/Rex Server.rex/Contents/MacOS/rex",
  "rex",
];
const rexBin = rexBinCandidates.find((p) => p === "rex" || existsSync(p));
let rexAudit = { available: false };
if (rexBin) {
  try {
    const versionOut = execFileSync(rexBin, ["version"], {
      encoding: "utf8",
    }).trim();
    const helpAll = JSON.parse(
      execFileSync(rexBin, ["--autostart=false", "api", "call", "help.all"], {
        encoding: "utf8",
      })
    );
    const creators = JSON.parse(
      execFileSync(
        rexBin,
        ["--autostart=false", "api", "call", "block_creator.list"],
        {
          encoding: "utf8",
        }
      )
    );
    const methods = Array.isArray(helpAll.methods)
      ? helpAll.methods
      : Object.values(helpAll.methods ?? {});
    const methodNames = methods.map((m) => m.name ?? m.method ?? String(m));
    const creatorNames = (creators.creators ?? []).map((c) => c.name);
    const termCreator = (creators.creators ?? []).find(
      (c) => c.name === "com.superlogical.terminal"
    );
    const termMethods = Object.keys(termCreator?.api?.methods ?? {});
    const pluginRegMethods = methodNames.filter((n) => PLUGIN_REG_RE.test(n));
    const apiRevMatch = versionOut.match(API_REV_RE);
    rexAudit = {
      available: true,
      version_banner: versionOut.replace(/\n/g, " | "),
      api_revision: apiRevMatch ? Number(apiRevMatch[1]) : null,
      control_method_count: methods.length,
      block_creator_count: creatorNames.length,
      block_creators: creatorNames,
      terminal_block_method_count: termMethods.length,
      client_module_or_plugin_register_rpc_count: pluginRegMethods.length,
      has_data_connect: methodNames.includes("data.connect"),
      has_session_bootstrap: methodNames.includes("session.bootstrap"),
      has_client_perform: methodNames.includes("client.perform"),
      has_client_set_script: methodNames.includes("client.set_script"),
      has_terminal_format: termMethods.includes("format"),
      has_terminal_program_status: termMethods.includes("program_status"),
      has_terminal_write: termMethods.includes("write"),
    };
  } catch (err) {
    rexAudit = { available: false, error: String(err) };
  }
}

const lines = [
  `Lion + Rex host audit run at commit ${commit}, ${isoNow}.`,
  "",
  "== lion_head_audit",
  JSON.stringify(lionAudit, null, 2),
  "",
  "== rex_live_api_audit",
  JSON.stringify(rexAudit, null, 2),
  "",
  "== summary_lines",
  `Lion at HEAD (${commit}) has ${lionAudit.existing_osc7501_source_files} OSC 7501 source files, ${lionAudit.existing_osc7577_source_files} OSC 7577 source files, ${lionAudit.existing_rex_env_source_files} Rex environment/protocol source files, and ${lionAudit.core_node_io_import_files} direct Node I/O imports in @lionlang/core.`,
  `Lion foundations present at HEAD: ui_has_opaque_island=${lionAudit.ui_has_opaque_island}, ui_has_async_ports=${lionAudit.ui_has_async_ports}, repl_has_pan_zoom_semantic_graph=${lionAudit.repl_has_pan_zoom_semantic_graph}, agent_has_shell_adapter=${lionAudit.agent_has_shell_adapter}, agent_has_cow_subagent_fork=${lionAudit.agent_has_cow_subagent_fork}, agent_has_unsafe_tool_invariant=${lionAudit.agent_has_unsafe_tool_invariant}, cli_has_serve_sse_mcp_gossip=${lionAudit.cli_has_serve_sse_mcp_gossip}, cli_has_stdio_mcp=${lionAudit.cli_has_stdio_mcp}, cli_has_rex_subcommand=${lionAudit.cli_has_rex_subcommand}, rex_workspace_package_exists=${lionAudit.rex_workspace_package_exists}.`,
  rexAudit.available
    ? `Live Rex Server (${rexAudit.version_banner}) exposes ${rexAudit.control_method_count} control API methods across API revision ${rexAudit.api_revision}, ${rexAudit.block_creator_count} built-in block creators (${rexAudit.block_creators.join(", ")}), ${rexAudit.terminal_block_method_count} terminal block methods, and ${rexAudit.client_module_or_plugin_register_rpc_count} client module or third-party block plugin registration RPCs.`
    : `Live Rex Server audit unavailable: ${rexAudit.error ?? "not found"}.`,
];

const outRel = `research/sources/${sourceId}.txt`;
emitOrSnapshot(process.cwd(), outRel, `${lines.join("\n")}\n`);
