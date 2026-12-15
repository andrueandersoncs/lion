import {strict as assert} from "node:assert"
import {Effect} from "effect"
import {evalLionSync} from "@lionlang/core"
import {createUnderstudyProxy} from "../../packages/typesafe-ai/src/index.ts"
const unique=xs=>new Set(xs.map(x=>JSON.stringify(x))).size
const show=x=>console.log(JSON.stringify(x))
const rows=[]
for(const warm of [0,1,2,3]){
 const f=createUnderstudyProxy({auditRate:0.25,teacher:()=>"yes",initialSnapshot:{version:2,agreements:100,samples:100,auditCount:0,disagreements:[],auditDisagreements:0,exactRules:{fruit:{label:"yes",agreements:20,total:20}},labelCounts:{yes:20},tokenCounts:{yes:{fruit:20}},mode:"graduated"}})
 const request=async()=>await Effect.runPromise(f.decide("fruit"))
 for(let n=0;n<warm;n++)await request()
 const snapshot=f.exportSnapshot(),prediction=f.abstain("fruit"),routes=[]
 for(let n=0;n<8;n++)routes.push((await request()).audited?"A":"L")
 rows.push({warm,snapshot,prediction,routes:routes.join("")})
}
const classes=Array.from({length:9},(_,i)=>unique(rows.map(x=>x.routes.slice(0,i))))
const snapshots=unique(rows.map(x=>x.snapshot)),predictions=unique(rows.map(x=>x.prediction))
show({snapshots,predictions,routes:rows.map(x=>x.routes),classes,three:classes[3]})
assert.deepEqual(classes,[1,2,3,4,4,4,4,4,4])
assert.equal(snapshots,1);assert.equal(predictions,1)
const objects=[]
for(const a of ["a","b","c"])for(const b of ["a","b","c"])for(const c of ["a","b","c"])if(new Set([a,b,c]).size===3)objects.push({[a]:1,[b]:1,[c]:1})
const quote=x=>["quote",x]
let equal=0,differ=0
for(const x of objects)for(const y of objects){
 const o=evalLionSync({same:["value/equals?",quote(x),quote(y)],keysEqual:["value/equals?",["object/keys",quote(x)],["object/keys",quote(y)]]})
 if(o.same)equal++
 if(o.same&&!o.keysEqual)differ++
}
const relation=order=>evalLionSync(["begin",["relation","r",["o"]],...order.map(o=>["fact",["r",quote(o)]]),["find",["object/keys","?o"],["r","?o"]]])
const first=relation(objects),last=relation(objects.toReversed())
show({equal,differ,objectCounterexample:differ>0,first,last})
assert.equal(equal,36);assert.equal(differ,30)
