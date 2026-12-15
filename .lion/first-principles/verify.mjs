import {readFileSync,writeFileSync,readdirSync,existsSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {strict as assert} from "node:assert"
import {createHash} from "node:crypto"
import {evalLionSync} from "@lionlang/core"
const ids="arch archive causes contracts coverage generator grammar history integrity links map observations partial plans projection refs restore semantics surfaces".split(" ")
const rev="081721ec48e9253b2f1f0053904eb6c1df39e9e1",git=(...a)=>execFileSync("git",a,{encoding:"utf8"}).trim()
assert.equal(git("rev-parse","HEAD"),rev)
assert.equal(git("status","--porcelain","--untracked-files=no"),"")
const dir=".lion/first-principles/", receipt=".lion/proofs/first-principles.lion.json", transcript=dir+"transcript.jsonl"
const read=f=>readFileSync(f,"utf8"), sha=s=>createHash("sha256").update(s).digest("hex")
const save=(f,s)=>{if(process.argv.includes("--record")&&!existsSync(f))writeFileSync(f,s);else assert.equal(read(f),s,"Changed "+f)}
assert.deepEqual(readdirSync(dir+"seen").filter(x=>x.endsWith(".txt")).map(x=>x.slice(0,-4)).sort(),ids)
const data={}, logs=[]
for(const id of ids){
 const path=dir+"seen/"+id+".txt",raw=read(path),command=JSON.parse(read(dir+"seen/"+id+".json")).what
 const lines=raw.trimEnd().split("\n")
 assert.equal(lines.shift(),"$ "+command)
 const exit=Number(lines.pop().match(/^\[exit status (\d+)\]$/)[1])
 assert.equal(exit,id==="arch"?1:0)
 const test=command.split(" ")[1]
 logs.push({rev,id,path,command,exit,sha256:sha(raw),...(test.startsWith(dir)?{test,scriptHash:sha(read(test))}:{})})
 data[id]=lines.filter(x=>x.startsWith('{"')).map(x=>JSON.parse(x))
}
save(transcript,logs.map(l=>JSON.stringify(l)).join("\n")+"\n")
const quotes=JSON.parse(read(dir+"notes/02.json")).observations
for(const o of quotes)for(const q of [o.quote].flat())assert(read(dir+"seen/"+o.source+".txt").includes(q))
assert.equal(quotes.length,27)
const worlds=JSON.parse(read(dir+"worlds.json"))
assert.equal(worlds.length,15)
for(const [i,w]of worlds.entries()){
 const xs=["alice","bob","carol","dan"].filter((_,j)=>(i+1)&(1<<j))
 assert.deepEqual(w.facts,xs);assert.deepEqual(w.edits,xs);assert.equal(w.cost,xs.length);assert.deepEqual(w.rowNames,["a"])
 assert(xs.includes(w.why.because[0].fact[2]))
}
assert.deepEqual(worlds.slice(0,1).concat(worlds.slice(2,3)),data.causes[0].examples)
for(const key of ["projection","restore"]){
 assert.equal(data[key].length,5)
 assert(data[key].every(x=>x.itemsOk&&x.linksOk))
}
assert(data.projection.every(x=>x.rolesOk&&x.txLog===0))
assert(data.restore.every(x=>x.baseOk&&x.restoredLog===0))
assert.equal(data.restore.filter(x=>x.sameProjectViews&&!x.sameBaseFacts).length,2)
assert.equal(data.surfaces.filter(x=>x.kind==="rational"&&x.decoded==="Object"&&x.decodedPartial==="Exact").length,2)
assert.equal(data.generator.filter(x=>x.generated==="[function]").length,6)
assert.equal(data.contracts.find(x=>x.kind==="removed-both-consumers").impacts.length,4)
assert.equal(data.observations.find(x=>x.phase==="one source").oldReplay,false)
const pair=["same_reason","?i","?j"], cheaper=["different_cost","?i","?j"], changed=["different_edits","?i","?j"]
const row=(id,w,c,e)=>["instance",id,w,c,e]
const gap=["gap","?id"]
const names=["opaque","source","one"]
const args=(x,exit=x.exit,revision=x.rev,digest=x.sha256)=>["observed",x.id,exit,revision,digest]
const first=logs[2]
const controls={omitted:["retract",args(first)],status:["fact",args(first,1)],stale:["fact",args(first,0,"older")],conflict:["fact",args(first,0,rev,"different")],extra:["fact",["observed","unknown",0,rev,"new"]]}
const program=["begin",
 ["relation","scope",["revision","transcript","sha","worlds","rows"]],
 ["relation","required",["id","status","revision","digest"]],
 ["relation","observed",["id","status","revision","digest"]],
 ["relation","instance",["id","tree","cost","edits"],{key:"id"}],
 ["relation","gap",["id"]],...["same_reason","different_cost","different_edits"].map(x=>["relation",x,["i","j"]]),
 ["fact",["scope",rev,transcript,sha(read(transcript)),sha(read(dir+"worlds.json")),sha(read(dir+"notes/02.json"))],
 ...logs.map(x=>["required",x.id,x.id==="arch"?1:0,rev,x.sha256]),
 ...logs.map(x=>args(x)),
 ...worlds.map((x,i)=>row(i+1,JSON.stringify(x.why),x.cost,JSON.stringify(x.edits)))],
 ["rule",gap,["required","?id","?s","?r","?d"],["not",["observed","?id","?s","?r","?d"]]],
 ["rule",gap,["observed","?id","?s","?r","?d"],["not",["required","?id","?s","?r","?d"]]],
 ["rule",pair,row("?i","?w","?_","?_"),row("?j","?w","?_","?_"),["number/lessThan","?i","?j"]],
 ["rule",cheaper,pair,row("?i","?_","?a","?_"),row("?j","?_","?b","?_"),["not",["=","?a","?b"]]],
 ["rule",changed,pair,row("?i","?_","?_","?a"),row("?j","?_","?_","?b"),["not",["=","?a","?b"]]],
 ["define","p",["proof/prove",["not",gap]]],
 ["define","d",["proof/prove",["different_cost",1,3]]],
 {proved:["object/get","p","proved"],valid:["proof/valid?",["object/get","p","proof"]],vacuous:["object/get","p","vacuous",false],
 witness:["proof/valid?","d",["quote",["different_cost",1,3]]],
 ...Object.fromEntries([pair,cheaper,changed].map(g=>[g[0],["array/length",["find",["array/make","?i","?j"],g]]])),
 missing:["find","?id",gap],
 ...Object.fromEntries(Object.entries(controls).map(([k,v])=>[k,["assuming",v,["find","?id",gap]]]))}]
const out=evalLionSync(program)
console.log(JSON.stringify(out))
assert.equal(out.valid&&out.proved&&out.witness&&!out.vacuous,true);assert.deepEqual(out.missing,[])
for(const k of Object.keys(controls))assert.deepEqual(out[k],[k==="extra"?"unknown":"causes"])
for(const [k,v] of Object.entries({same_reason:35,different_cost:28,different_edits:35}))assert.equal(out[k],v)
save(receipt,"[\n"+program.map(f=>"  "+JSON.stringify(f)).join(",\n")+"\n]\n")
