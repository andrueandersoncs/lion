import type { AcpServerCommand } from "../index.ts";
export const predictionScript = `      const nonce=text.match(/one line PREDICT ([^ ]+)/)?.[1];
      const predictions=text.split("\\n").filter(l=>l.startsWith("CASE K.")).map(l=>{
        const x=JSON.parse(l.slice(l.indexOf("{")));
        return x.unresolvedConflicts || x.activeSources!==x.consultedActiveSources || x.bestCorrectCoverage!==x.chosenCorrectCoverage || x.options!==x.distinctOptions || x.untestedDiscriminatingAlternatives || x.unmitigatedCosts || x.stoppingEvidence===false || x.observed!==x.forecast || x.revision!==x.testedRevision || x.mutants!==x.detectedMutants || x.claims!==x.independentlySupportedClaims || x.unresolvedMandatoryClaims ? "B" : "P";
      }).join("");
`;
export const makeHermeticAcpCommand = (
  commitSlug?: string,
  reports?: Readonly<Record<string, string>>,
  mismatch?: string
): AcpServerCommand => {
  const script = `
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const commitSlug = ${JSON.stringify(commitSlug ?? "")};
const reports = ${JSON.stringify(reports ?? {})};
let buf = "";
let cwd = process.cwd();
let model = "";
let mode = "";
const mismatch = ${JSON.stringify(mismatch ?? "")};
const send = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.on("data", (d) => {
  buf += d.toString("utf8");
  const lines = buf.split("\\n");
  buf = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1, agentInfo: { name: "Antigravity ACP Test Server", version: "1.5.29" } } });
    } else if (msg.method === "session/new") {
      cwd = msg.params.cwd;
      if (msg.params.configOptions) {
        if (!Array.isArray(msg.params.additionalDirectories) || process.env.AGY_SESSION_MARKER) process.exit(3);
        const configOptions = msg.params.configOptions.map(({configId, value}) => ({id:configId, currentValue:configId===mismatch?"wrong":value}));
        model = configOptions.find(o => o.id === "model")?.currentValue;
        mode = configOptions.find(o => o.id === "mode")?.currentValue;
        if (process.env.INITIAL_AGENT_MODE !== mode && !mismatch) process.exit(4);
        send({jsonrpc:"2.0",id:msg.id,result:{sessionId:"acp-test-0001",configOptions, modes:{currentModeId:mismatch === "active mode" ? "wrong" : mode}}});
        continue;
      }
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-test-0001", models: { currentModelId: "gemini-4-neon-high" } } });
    } else if (msg.method === "session/set_model") {
      model = msg.params.modelId;
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/set_mode") {
      mode = msg.params.modeId;
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "session/prompt") {
      if (mode === "auto" && process.env.INITIAL_AGENT_MODE) process.exit(5);
      if (mismatch) writeFileSync(cwd + "/prompt-sent", "unexpected");
      if (mode !== "auto" && !["read-only","agent"].includes(mode)) process.exit(2);
      const text = msg.params?.prompt?.[0]?.text ?? "";
      if (commitSlug && text.startsWith("# Lion Software Factory — Stage: implement (")) {
        writeFileSync(cwd + "/" + commitSlug + ".txt", "delivered " + commitSlug + "\\n", "utf8");
        spawnSync("git", ["add", commitSlug + ".txt"], { cwd });
        spawnSync("git", ["commit", "-q", "-m", "feat: " + commitSlug], { cwd });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "acp-test-0001", update: { sessionUpdate: "tool_call_update", name: "run_command", status: "completed", args: { CommandLine: "git commit" } } } });
      }
      for(const [stage,report] of Object.entries(reports)){
        if(text.startsWith("# Lion Software Factory — Stage: "+stage+" (")){
          for(const part of [report.slice(0,5),report.slice(5)+"\\n"]){
            send({jsonrpc:"2.0",method:"session/update",params:{sessionId:"acp-test-0001",update:{sessionUpdate:"agent_message_chunk", content:{type:"text",text:part}}}});
          }
        }
      }
      ${predictionScript}
      const reply = (nonce?"PREDICT "+nonce+" "+predictions+"\\n":"")+( text.startsWith("# Lion Software Factory — Stage: review (")
        ? text.split("\\n").at(-1)+"\\nClean-context ACP review complete (model=" + model + ").\\nVERDICT: APPROVED"
        : "ACP stage completed (model=" + model + ").");
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: "acp-test-0001", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: reply } } } });
      send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn", usage: { totalTokens: 1450 } } });
    } else if (msg.method === "session/close") {
      send({ jsonrpc: "2.0", id: msg.id, result: {} });
      process.exit(0);
    }
  }
});
`;
  return { args: ["-e", script], command: "bun" };
};
