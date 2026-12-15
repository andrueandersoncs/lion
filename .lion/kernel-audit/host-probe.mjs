import {strict as assert} from "node:assert"
import {Effect} from "effect"
import {makeUiBindings} from "../../packages/ui/src/bindings.ts"
import {UI_KINDS} from "../../packages/ui/src/types.ts"
import {makeTypeSafeBindings,createUnderstudyProxy} from "../../packages/typesafe-ai/src/index.ts"
import {CLI_SUBCOMMAND_REGISTRY} from "../../packages/cli/src/index.ts"
import {TOOL_DEFINITIONS as cliTools} from "../../packages/cli/src/mcp-protocol.ts"
import {TOOL_DEFINITIONS as serverTools} from "../../packages/server/src/mcp-protocol.ts"
import {diffContracts} from "../../packages/contracts/src/index.ts"
import {LOCAL_GATES} from "../../packages/metrics/src/local-gates.ts"
const show=x=>console.log(JSON.stringify(x))
const ui=makeUiBindings(), kinds=new Set(UI_KINDS)
assert.equal(Object.keys(ui).length, kinds.size+1)
for(const k of kinds){
 const result=ui["ui/"+k]({id:k},"X")
 assert(ui["ui/node?"](result)); assert.equal(result.$ui,k)
 assert.equal(result.props.id,k)
 if(k==="why"||k==="proof")assert.equal(result.props.data,"X")
 else assert.deepEqual(result.children,["X"])
}
assert.deepEqual(cliTools,serverTools)
show({uiKinds:kinds.size,uiBindings:Object.keys(ui).length,cli:CLI_SUBCOMMAND_REGISTRY.map(x=>x.name),mcp:cliTools.map(x=>x.name),typeSafeBindings:Object.keys(makeTypeSafeBindings({apiKey:"unused-offline-placeholder"})),gates:LOCAL_GATES.length})
let teacherCalls=0
const opts={auditRate:0.25,teacher:()=>{teacherCalls++;return "yes"}}
const snapshot={version:2,agreements:100,samples:100,auditCount:0,disagreements:[],auditDisagreements:0,exactRules:{fruit:{label:"yes",agreements:20,total:20}},labelCounts:{yes:20},tokenCounts:{yes:{fruit:20}},mode:"graduated"}
for(const n of [0,1,2,3]){
 const a=createUnderstudyProxy({...opts,initialSnapshot:snapshot})
 const step=x=>Effect.runPromise(x.decide("fruit"))
 for(let i=0;i<n;i++)await step(a)
 const b=createUnderstudyProxy({...opts,initialSnapshot:a.exportSnapshot()})
 assert.deepEqual(a.exportSnapshot(),b.exportSnapshot())
 assert.deepEqual(a.getStatus(),b.getStatus())
 assert.deepEqual(a.abstain("fruit"),b.abstain("fruit"))
 teacherCalls=0
 const ra=await step(a),callsA=teacherCalls
 teacherCalls=0
 const rb=await step(b),callsB=teacherCalls
 show({warmup:n,equalSnapshots:true,equalStatus:true,equalPrediction:true,next:[ra.route,rb.route],teacherCalls:[callsA,callsB]})
}
const schema={$schema:"https://json-schema.org/draft/2020-12/schema",type:"string"}
const totals={cases:0,mismatch:0,declaredPairs:0,traces:0}
for(let n=1;n<=4;n++){
 const base={id:"m",producers:["producer"],consumers:["a","b","c","d"].slice(0,n)}
 for(let mask=0;mask<2**n;mask++){
  const next={...base,consumers:base.consumers.filter((_,i)=>!(mask&(1<<i)))}
  const d=await Effect.runPromise(diffContracts(schema,schema,{beforeSnapshot:{messages:[base]},afterSnapshot:{messages:[next]}}))
  assert.deepEqual(d.findings,[])
  const ids=d.changes.flatMap(c=>c.impactedConsumers.map(s=>JSON.stringify([s,c.detail]))).sort()
  const rows=d.impacts.map(x=>JSON.stringify([x.service,x.detail])).sort()
  totals.cases++;totals.declaredPairs+=ids.length;totals.traces+=rows.length
  if(JSON.stringify(ids)!==JSON.stringify(rows))totals.mismatch++
 }
}
show(totals)
