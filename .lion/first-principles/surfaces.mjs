// From the project root after build, run bun .lion/first-principles/surfaces.mjs
// No network or persistent writes. Observes outcomes without treating current defects as expected behavior.
import { Effect } from "effect"
import { decodeWire, run } from "@lionlang/core/evaluation"
import { LogicDatabase } from "@lionlang/core/logic"
import { explainEvaluation } from "@lionlang/ui/why-answers"
import { makeEvaluationEnvironment, usesTypeSafeBindings } from "../../packages/repl/src/editor/environment.ts"
import { classifyTypesafeMember } from "../../packages/typesafe-ai/src/index.ts"
import * as cli from "../../packages/cli/src/mcp.ts"
import * as server from "../../packages/server/src/session.ts"
import { TOOL_DEFINITIONS as cliTools } from "../../packages/cli/src/mcp-protocol.ts"
import { TOOL_DEFINITIONS as serverTools } from "../../packages/server/src/mcp-protocol.ts"

const log = x => console.log(JSON.stringify(x))
log({cliTools:cliTools.length,serverTools:serverTools.length,identicalToolDefinitions:JSON.stringify(cliTools)===JSON.stringify(serverTools)})
const rational={"$lion/rational":["1","3"]}
for(const [name,mod] of [["cli",cli],["server",server]]) {
  const s=await Effect.runPromise(mod.LionRuntimeSession.create({}))
  for(const [kind,program] of [["integer",42],["rational",rational],["literal",["quote",{"$lion/escaped":rational}]]]) {
    for(const incomplete of [false,true]) {
      const r=await Effect.runPromise(mod.handleMcpRequest(s,{id:1,jsonrpc:"2.0",method:"tools/call",params:{name:"lion_eval",arguments:{program,incomplete}}}))
      if(r?.result?.isError!==false) throw new Error(JSON.stringify(r))
      const sc=r.result.structuredContent
      const d=await Effect.runPromise(decodeWire(sc))
      log({session:name,kind,incomplete,wireValue:sc.value,decoded:d.value.constructor?.name,decodedPartial:d.holeReport?.partialResult?.constructor?.name,wirePartial:sc.holeReport?.partialResult})
    }
  }
}

for(const [kind,goal] of [
  ["constant",["r",1]],
  ["pre-query write",["r","?x"]],
  ["in-query log",["and",["r","?x"],["=",["console/log","?x"],"?x"]]],
  ["in-query observer",["r",["next"]]],
]) {
  const db=new LogicDatabase()
  const transcript=[]
  let n=0
  const env={...makeEvaluationEnvironment(false,null,transcript),next:()=>++n}
  const program=["begin",["relation","r",["id"]],["fact",["r",kind==="pre-query write"?["next"]:1]],["query",goal]]
  const rows=await Effect.runPromise(run(program,env,{database:db}))
  const state=()=>({observations:n,logs:[...transcript],revision:db.revision})
  const before=state()
  const explanations=await Effect.runPromise(explainEvaluation(program,rows,db,env))
  log({kind,program,rows,before,after:state(),explanations})
}

for(const program of [["quote","typesafe/models"],["typesafe/wilson",4,8],["typesafe/models"],["quote","literal"]]){
  log({program,usesTypeSafeBindings:usesTypeSafeBindings(program)})
}
for(const member of ["wilson","models","driftAudit"])log({member,classification:classifyTypesafeMember(member)})
