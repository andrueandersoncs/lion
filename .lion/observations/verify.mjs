import {execFileSync} from "node:child_process"
import {readFileSync,existsSync,writeFileSync} from "node:fs"
import {createHash} from "node:crypto"
import {strict as assert} from "node:assert"
import {evalLionSync} from "@lionlang/core"
const dir=".lion/observations/"
const run=(cmd,...args)=>execFileSync(cmd,args,{encoding:"utf8"})
const rev=run("git","rev-parse","HEAD").trim(),read=p=>readFileSync(p,"utf8")
const hash=p=>createHash("sha256").update(readFileSync(p)).digest("hex")
const freeze=(p,x)=>existsSync(p)?assert.equal(read(p),x,p):writeFileSync(p,x)
assert.equal(rev,"081721ec48e9253b2f1f0053904eb6c1df39e9e1")
assert.equal(run("git","diff","HEAD","--name-only"),"")
const sources=JSON.parse(read(dir+"observations.json"))
const files=["language.mjs","cases.mjs","check.mjs","browser.mjs","template.html","run.mjs","build.mjs","verify.mjs","lab.html","observations.json",...sources.flatMap(x=>[x.id+"-source.mjs","programs/"+x.id+".json","inputs/"+x.id+".json"])]
const hashes=Object.fromEntries([...files.map(x=>dir+x),...sources.map(x=>x.path)].map(f=>[f,hash(f)]))
run("bun",dir+"build.mjs")
const receipts=[{rev,hashes}]
const result={}
for(const id of ["engineering","bisim","ontology","consensus","compare","browser"]){
 const path=dir+({compare:"check",browser:"browser"}[id]??id+"-source")+".mjs"
 const out=run("bun",path),log=dir+"seen/"+id+".txt",command="bun "+path
 assert.equal(read(log),"$ "+command+"\n"+out+"[exit status 0]\n")
 receipts.push({command,log,digest:hash(log),exit:0})
 if(id==="compare"||id==="browser")result[id]=out.trim().split("\n").map(t=>JSON.parse(t))
}
for(const d of sources)assert.deepEqual(JSON.parse(run("bun",dir+"run.mjs",d.id)),d.entries[0].draft)
for(const [p,h] of Object.entries(hashes))assert.equal(hash(p),h,p)
const [{presets},g,s,c,w,controls]=result.compare
assert.deepEqual(c.witness,{verdict:"different",path:["right","left"],left:"Const(1)",right:"Const(0)"})
assert.deepEqual(w.visible,{verdict:"no",path:["crash_skip"],from:0,to:2})
assert.deepEqual(result.browser.map(r=>r.width),[1420,390])
assert(result.browser.every(r=>r.edited&&r.syntaxErrorCaught&&r.reset&&r.errors.length===0))
const metrics={presets,graphs:g.graphs,stable:g.shortcutSameClosure,splits:s.splits,redirects:c.redirects,pairs:c.pairChecks,wal:w.walChecks,hidden:w.hiddenSkip,controls:controls.controls.length,browser:result.browser.reduce((n,x)=>n+x.cases,0),mismatches:g.graphMismatches+s.salesMismatches+c.cyclicMismatches+w.walMismatches}
const expected={presets:10,graphs:26,stable:true,splits:72,redirects:48,pairs:2352,wal:24,hidden:true,controls:7,browser:20,mismatches:0}
assert.deepEqual(metrics,expected)
const log=dir+"transcript.jsonl"
freeze(log,[...receipts,{metrics}].map(x=>JSON.stringify(x)).join("\n")+"\n")
const basis=["basis",rev,log,hash(log)]
const claim=["supported","finite-controls"],facts=Object.entries(metrics).map(([key,v])=>["result",key,v]),test=facts.at(-1)
const program=["begin",["relation","result",["name","value"]],["relation","basis",["revision","log","digest"]],["relation","conflict",["name"]],["relation","supported",["scope"]],
 ["fact",basis,...facts],
 ["rule",["conflict","?k"],["result","?k","?x"],["result","?k","?y"],["!=","?x","?y"]],
 ["rule",claim,basis,...Object.entries(expected).map(([k,v])=>["result",k,v]),["not",["conflict","?_"]]],
 ["define","p",["proof/prove",claim]],{
  proved:["object/get","p","proved"],valid:["proof/valid?","p",["quote",claim]],vacuous:["object/get","p","vacuous",false],
  omitted:["assuming",["retract",test],claim],
  substituted:["assuming",["retract",test],["fact",["result","mismatches",1]],claim],
  contradictory:["assuming",["fact",["result","mismatches",1]],claim],
  stale:["assuming",["retract",basis],["fact",["basis","different",log,basis[3]]],claim]}]
const answer=evalLionSync(program)
assert.deepEqual(answer,{proved:true,valid:true,vacuous:false,omitted:false,substituted:false,contradictory:false,stale:false})
freeze(".lion/proofs/observations.lion.json","[\n"+program.map(l=>JSON.stringify(l)).join(",\n")+"\n]\n")
console.log(JSON.stringify({metrics,answer}))
