import {createSession} from "@lionlang/core"
import {strict as assert} from "node:assert"
const here=import.meta.dir
const session=createSession(), programs={}
for(const name of ["questions","reach"]) programs[name]=await Bun.file(here+"/"+name+".lion.json").json()
const call=(name,...args)=>session.evalSync([programs[name],...args.map(x=>["quote",x])])
const grants=[[],["Alice"],["Bob"],["Alice","Bob"]]
const size=code=>Number(!!(code&1))+Number(!!(code&2))
let families=0,gaps=0
for(let mask=0;mask<16;mask++){
 const ids=[0,1,2,3].filter(i=>mask&(1<<i)), worlds=ids.map(i=>grants[i])
 const union=ids.reduce((a,b)=>a|b,0)
 const expected=mask===0?{status:"inconsistent"}:{status:"enumerated",accessCertain:!ids.includes(0),cheapAfterObservation:!ids.includes(3),cheapBeforeObservation:size(union)<2,minimumUniformEdits:[grants[union]]}
 const r=call("questions",worlds,grants)
 assert.deepEqual(r,expected)
 assert.deepEqual(call("questions",worlds.toReversed(),grants.toReversed()),expected)
 if(r.cheapAfterObservation&&!r.cheapBeforeObservation)gaps++
 families++
 if(mask===6){
   const adaptive=Math.max(...worlds.map(w=>call("questions",[w],grants).minimumUniformEdits[0].length))
   console.log(JSON.stringify({worlds,...r,uniformCost:r.minimumUniformEdits[0].length,adaptiveCost:adaptive}))
 }
}
console.log(JSON.stringify({families,gaps,orderings:2}))
const nodes=[0,1,2]
const all=nodes.flatMap(i=>nodes.map(j=>[i,j]))
let checks=0,mismatches=0
for(let mask=0;mask<512;mask++){
 const edges=all.filter((_,i)=>mask&(1<<i))
 const ref=nodes.map(i=>nodes.map(j=>i===j||Boolean(mask&(1<<(3*i+j)))))
 for(const k of nodes)for(const i of nodes)for(const j of nodes)ref[i][j] ||= ref[i][k]&&ref[k][j]
 for(const i of nodes){
  const want=nodes.filter(j=>ref[i][j])
  for(const es of [edges,edges.toReversed()]){
   const got=call("reach",nodes,es,i).toSorted()
   if(JSON.stringify(want)!==JSON.stringify(got))mismatches++
   checks++
  }
 }
}
console.log(JSON.stringify({graphs:512,starts:3,orders:2,checks,mismatches}))
assert.equal(mismatches,0)
