import * as dev from "./engineering-source.mjs"
import * as sales from "./ontology-source.mjs"
import * as graph from "./bisim-source.mjs"
import * as wal from "./consensus-source.mjs"
import {evaluate} from "./language.mjs"
import {strict as assert} from "node:assert"
export const src={engineering:dev,ontology:sales,bisim:graph,consensus:wal}
const dir=import.meta.dir
export const code={},programs={}
for(const name in src){
 code[name]=await Bun.file(dir+"/programs/"+name+".json").text()
 programs[name]=JSON.parse(code[name])
}
export const run=(name,inputs,limit)=>evaluate(programs[name],inputs,limit)
const edit=structuredClone(graph.fixture)
edit.edges.find(([n,slot])=>n==="n2"&&slot==="left")[2]="c0"
const off=structuredClone(sales.changed)
off.shipments.at(-1).units++
export const scenarios={
 engineering:[
  ["Add the shortcut",dev.changed],
  ["Leave unchanged",dev.fixture],
  ["Add a back edge",[...dev.fixture,{from:"rel_24",to:"pr_418",rel:"feedback",tone:"warn"}]]
 ],
 ontology:[
  ["Split 25 into 10 + 15",[sales.fixture,sales.changed]],
  ["Add one unit",[sales.fixture,off]],
  ["View Europe only",[{...sales.fixture,region:"eu"},{...sales.changed,region:"eu"}]]
 ],
 bisim:[["Original cycles",graph.fixture],["Redirect n2.left",edit]],
 consensus:[["Skip enabled",{depth:3,fault:true}],["Normal operation",{depth:3,fault:false}]]
}
export function prepare(name,x){
 switch(name){
 case "engineering": return {before:dev.fixture,extra:x.slice(dev.fixture.length)}
 case "ontology":return {before:x[0],after:x[1]}
 case "bisim":{
   const roots=x.states.map(r=>r[0])
   assert(roots.every(n=>typeof n==="string")&&new Set(roots).size===roots.length)
   const slots=Object.fromEntries(roots.map(id=>[id,{}]))
   for(const [id,s,to] of x.edges){
    assert(roots.includes(id)&&roots.includes(to)&&typeof s==="string"&&!Object.hasOwn(slots[id],s))
    slots[id][s]=to
   }
   return {labels:Object.fromEntries(x.states),slots,roots}
 }
 case "consensus":return {...x,init:wal.fixture.init,queued:{c:0,pending:1}}
 }
}
export async function old(name,x){
 switch(name){
  case "engineering":{
   const {before,after}=dev.current(x);return {before,after}
  }
  case "ontology":return {before:await sales.current(x[0]),after:await sales.current(x[1])}
  case "bisim":return {pairs:graph.current(x)}
  case "consensus":{
   const result={}
   for(const observe of ["c","pairs"]){
     const {refines,valid,checkedStates,result:r}=wal.current({...x,observe})
     result[observe]={refines,valid,checkedStates,checkedTransitions:r.checkedTransitions,stutters:r.stutteringSteps,...(r.counterexample?{counterexample:r.counterexample}:{})}
   }
   return result
  }
 }
}
export const defaultInput=name=>prepare(name,scenarios[name][0][1])
if(import.meta.main)for(const name in src){
 const input=defaultInput(name)
 await Bun.write(dir+"/inputs/"+name+".json",JSON.stringify(input,null,2)+"\n")
 for(const [label,x] of scenarios[name])console.log(name,label,JSON.stringify(run(name,prepare(name,x))).slice(0,280))
}
