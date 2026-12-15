import {createSession} from "@lionlang/core"
import {strict as assert} from "node:assert"
const names=["alice","bob","carol","dan"]
const subset=mask=>names.filter((_,i)=>mask&(1<<i))
const atom=s=>["given","a",s],drop=s=>["retract",atom(s)], answer=["allowed","a"]
const request={goal:["not",answer],actions:names.map(id=>({id,cost:1,edit:drop(id)})),preserve:[],budget:128}
const q=["quote",request], rows=[]
let checked=0
for(let mask=1;mask<16;mask++){
 const facts=subset(mask), session=createSession(), run=p=>session.evalSync(p)
 run(["begin",["relation","given",["id","source"]],["relation","allowed",["id"]],["rule",["allowed","?x"],["given","?x","?who"]],["fact",...facts.map(atom)]])
 const why=run(["why",answer]), out=run(["plan/make-true",q])
 assert.equal(out.status,"optimal");assert.equal(run(["plan/verify?",q,["quote",out]]),true)
 const rowNames=run(["find","?x",["allowed","?x"]])
 const works=[]
 for(let edits=0;edits<16;edits++){
  const changes=subset(edits).map(drop)
  const query=["find","?x",["allowed","?x"]]
  const after=run(changes.length?["assuming",...changes,query]:query)
  assert.deepEqual(after,(mask&~edits)?["a"]:[])
  if(after.length===0)works.push(subset(edits))
  checked++
 }
 const best=works.sort((a,b)=>a.length-b.length)[0]
 assert.equal(out.cost,best.length)
 assert.deepEqual(out.witness.steps.map(x=>x.action.id).sort(),best)
 assert.deepEqual(run(["why",answer]),why)
 rows.push({facts,rowNames,why,cost:out.cost,edits:best})
}
const examples=rows.filter(x=>x.facts.length<=2&&x.facts.join(",").startsWith("alice")).slice(0,2)
let sameWhy=0,costDiff=0,editsDiff=0,pairs=0,sameRows=0
for(const [i,a]of rows.entries())for(const b of rows.slice(0,i)){
 pairs++
 if(JSON.stringify(a.rowNames)===JSON.stringify(b.rowNames))sameRows++
 if(JSON.stringify(a.why)===JSON.stringify(b.why)){
 sameWhy++
 if(a.cost!==b.cost)costDiff++
 if(JSON.stringify(a.edits)!==JSON.stringify(b.edits))editsDiff++
 }
}
console.log(JSON.stringify({worlds:rows.length,checked,pairs,sameRows,sameWhy,costDiff,editsDiff,examples}))
await Bun.write(import.meta.dir+"/worlds.json",JSON.stringify(rows,null,2))
