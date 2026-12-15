import { strict as assert } from "node:assert"
import {evalLionSync, createSession} from "@lionlang/core"
import {createVectorIndex} from "@lionlang/core/logic"
const seqs=[[]], symbols=["+a","-a","+b","-b"]
for(let length=1;length<=4;length++)for(const prefix of seqs.filter(s=>s.length===length-1))for(const s of symbols)seqs.push([...prefix,s])
const cases=[]
const set=x=>Array.from(new Set(x)).sort()
const group=(items,key,value)=>{
 const clusters=Object.values(Object.groupBy(items,key))
 return {groups:clusters.length,ambiguous:clusters.filter(g=>new Set(g.map(value)).size>1).length}
}
for(const events of seqs) {
 const states=evalLionSync(["begin",["relation","on",["id"]],...events.map(s=>[s[0]==="+"?"fact":"retract",["on",s[1]]]),["find","?x",["on","?x"]]])
 const rows=events.map((s,i)=>({k:s[1],positive:s[0]==="+",i})).reverse()
 // Relational last write wins for the restricted, unkeyed, two-atom domain.
 const last=rows.filter(a=>a.positive&&!rows.some(b=>a.k===b.k&&b.i>a.i)).map(r=>r.k).sort()
 assert.deepEqual(states,last)
 cases.push({events,states:states.join(""),everA:events.includes("+a")})
}
console.log(JSON.stringify({traces:cases.length,mismatches:0,setToState:group(cases,x=>set(x.events).join(","),x=>x.states),bagToState:group(cases,x=>x.events.toSorted().join(","),x=>x.states),stateToEverA:group(cases,x=>x.states,x=>x.everA)}))
const rows=[["x",[1,0]],["y",[1,0]]]
const v=[rows,rows.toReversed()].map(list=>{
 const idx=createVectorIndex("similar","t",1,"cosine",list)
 const winner=idx.search({kind:"vector",limit:1,params:{vector:[1,0]}})[0]
 return {winner:winner.tuple[0],score:winner.score,digest:idx.generationDigest()}
})
console.log(JSON.stringify({tie:v}))
const s=createSession(),t=createSession()
const db=["begin",["relation","done",["id"]]]
const request=["quote",{actions:[{id:"act",edit:["fact",["done","alice"]],cost:1}],goal:["done","alice"],preserve:[],budget:3}]
for(const x of [s,t])x.evalSync(db)
const p=s.evalSync(["plan/make-true",request])
const check=["plan/verify?",request,["quote",p]]
const a=s.evalSync(check),b=t.evalSync(check)
console.log(JSON.stringify({sameSnapshot:JSON.stringify(s.evalSync(["snapshot"]))===JSON.stringify(t.evalSync(["snapshot"])),status:p.status,sameSession:a,differentSession:b}))
assert.equal(a,true);assert.equal(b,false)
assert.deepEqual(v.map(x=>x.winner),["x","y"])
assert.equal(v[0].digest,v[1].digest)
assert.equal(v[0].score,v[1].score)
assert.equal(p.status,"optimal")
assert.deepEqual(s.evalSync(["snapshot"]),t.evalSync(["snapshot"]))
import {stdlib} from "@lionlang/core/modules"
import {existsSync} from "node:fs"
const atlas=await Bun.file("packages/examples/capability-atlas.json").json()
const paths=atlas.filter(a=>a[0]==="fact").flatMap(a=>a.slice(1)).filter(a=>a[0]==="cap_family"&&["distributed-storage-cloud","datomic-reactive"].includes(a[1])).map(a=>[a[1],a[12][1].length,a[12][1].filter(f=>!existsSync(f))])
const inventory=Object.fromEntries(Object.entries(stdlib).filter(([k])=>/^(db|plan|time)\//.test(k)).map(([k,v])=>[k,typeof v]))
console.log(JSON.stringify({inventory,paths}))
