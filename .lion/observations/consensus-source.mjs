// Bun from repository root. Reuses the WAL portion of the example's view lambda.
// Only this harness replaces the UI projection with a machine-readable result.
// sourceForms groups root forms before the view-local defines. Preserve their
// lexical scopes during execution so "wal_fault" in the initial fact stays data.
import {readFileSync} from "node:fs"
import {strict as assert} from "node:assert"
import {evalLionSync} from "@lionlang/core"
export const path = "packages/examples/consensus-liveness-refinement.json"
const source = JSON.parse(readFileSync(path,"utf8"))
const pick=(forms,op,name)=>{
 const hits=forms.filter(f=>Array.isArray(f)&&f[0]===op&&(name===undefined||f[1]===name))
 assert.equal(hits.length,1,"Expected exactly one "+op+" "+(name??""))
 return hits[0]
}
const view=pick(source,"define","view")[2]
assert.deepEqual(view.slice(0,2),["lambda",[]])
assert.equal(view[2][0],"begin")
const setup=[pick(source,"relation","ctrl"),pick(source,"fact"),pick(source,"define","make_wal_step")]
const definitions=["wal_fault","wal_depth","ref_res","ref_ok","ref_valid"].map(n=>pick(view[2],"define",n))
export const sourceForms=[...setup,...definitions]
const spec=pick(definitions,"define","ref_res")[2][1]
assert.deepEqual(spec.map,["lambda",["s"],["object/get","s","c"]])
const setting=k=>setup[1].slice(1).find(t=>t[0]==="ctrl"&&t[1]===k)[2]
export const fixture={depth:setting("wal_depth"),fault:setting("wal_fault"),observe:"c",init:spec.concrete.init[1]}

// current({depth,fault,observe}) evaluates Lion synchronously, returns
// {refines, valid, checkedStates, result} with the full refinement report.
// "c" is exactly the original map. The comparison maps are harness controls.
// "pairs" reports committed pairs, "pending" the buffer length and "constant"
// always reports zero. Only existing Lion primitives are used.
export function current({depth=fixture.depth,fault=fixture.fault,observe=fixture.observe}={}){
 assert.ok(Number.isSafeInteger(depth)&&depth>=0)
 assert.equal(typeof fault,"boolean")
 assert.ok(["c","pairs","pending","constant"].includes(observe))
 const selected=structuredClone(definitions)
 const map=pick(selected,"define","ref_res")[2][1].map
 if(observe==="constant")map[2]=0
 if(observe==="pending")map[2]=["object/get","s","pending"]
 if(observe==="pairs")map[2]=["number/floor",["number/divide",map[2],2]]
 const overrides=[]
 if(depth!==fixture.depth)overrides.push(["fact",["ctrl","wal_depth",depth]])
 if(fault!==fixture.fault)overrides.push(["fact",["ctrl","wal_fault",fault]])
 const result={refines:"ref_ok",valid:"ref_valid",checkedStates:["object/get","ref_res","checkedStates"],result:"ref_res"}
 return evalLionSync(["begin",...setup,...overrides,[["lambda",[],["begin",...selected,result]]]])
}

if(import.meta.main){
 const original=JSON.stringify(sourceForms)
 assert.deepEqual(fixture,{depth:3,fault:false,observe:"c",init:{c:0,pending:0}})
 const reports=[]
 for(const [observe,fault,expected,action] of [
  ["c",false,true],["c",true,false,"crash_skip"],
  ["pairs",false,true],["pairs",true,true],
  ["pending",false,false,"flush"],["pending",true,false,"flush"],
  ["constant",false,true],["constant",true,true]
 ]){
  const {refines,valid,checkedStates,result:r}=current({observe,fault})
  assert.equal(refines,expected)
  assert.equal(valid,expected)
  assert.equal(r.counterexample?.action,action)
  if(observe==="c"&&!fault)assert.deepEqual([checkedStates,r.checkedTransitions,r.stutteringSteps,r.abstractSteps],[10,12,6,6])
  if(action==="crash_skip")assert.deepEqual([r.counterexample.abstractFrom,r.counterexample.abstractTo],[0,2])
  if(action==="flush")assert.deepEqual([r.counterexample.abstractFrom,r.counterexample.abstractTo],[1,0])
  if(observe==="constant")assert.equal(r.stutteringSteps,r.checkedTransitions)
  if(observe==="pairs")assert.ok(r.abstractSteps>0&&r.stutteringSteps>0)
  reports.push({observe,fault,refines,valid,checkedStates,checkedTransitions:r.checkedTransitions,stutters:r.stutteringSteps,abstractSteps:r.abstractSteps,counterexample:r.counterexample})
 }
 assert.equal(current({depth:2}).checkedStates,6)
 assert.equal(JSON.stringify(sourceForms),original)
 console.log(JSON.stringify({path,fixture,reports},null,2))
}
