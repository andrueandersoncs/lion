import {execFileSync} from "node:child_process"
import {readFileSync,writeFileSync,existsSync} from "node:fs"
import {createHash} from "node:crypto"
import {strict as assert} from "node:assert"
import {evalLionSync} from "@lionlang/core"
const dir=".lion/possible-states/",read=p=>readFileSync(p,"utf8")
const freeze=(p,body)=>{if(!existsSync(p))writeFileSync(p,body);else assert.equal(read(p),body)}
const revision=execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim()
assert.equal(revision,"081721ec48e9253b2f1f0053904eb6c1df39e9e1")
assert.equal(execFileSync("git",["diff","HEAD","--name-only"],{encoding:"utf8"}),"")
const raw=execFileSync("bun",[dir+"check.mjs"],{encoding:"utf8"})
const log=dir+"seen/cases.txt"
assert.equal(read(log),"$ bun "+dir+"check.mjs\n"+raw+"[exit status 0]\n")
const lines=raw.trim().split("\n").map(x=>JSON.parse(x))
const hash=p=>createHash("sha256").update(read(p)).digest("hex")
const inputs=["questions.lion.json","reach.lion.json","check.mjs","seen/cases.txt"].map(x=>[dir+x,hash(dir+x)])
const transcript=dir+"transcript.jsonl"
freeze(transcript,JSON.stringify({revision,inputs,command:"bun "+dir+"check.mjs",exit:0,results:lines})+"\n")
const [q,f,r]=lines
const row=["trial",q.uniformCost,q.adaptiveCost,f.families,f.gaps,r.graphs,r.checks,r.mismatches]
const claim=["supported","finite-sample"]
const program=["begin",
 ["relation","recorded",["revision","transcript","sha256"]],
 ["relation","trial",["fixed","informed","families","gaps","graphs","checks","errors"]],
 ["relation","supported",["scope"]],
 ["fact",["recorded",revision,transcript,hash(transcript)],row],
 ["rule",claim,["trial","?fixed","?informed",16,2,512,3072,0],["number/lessThan","?informed","?fixed"]],
 ["define","p",["proof/prove",claim]],
 {proved:["object/get","p","proved"],valid:["proof/valid?","p",["quote",claim]],vacuous:["object/get","p","vacuous",false],
  omitted:["assuming",["retract",row],claim],
  reversed:["assuming",["retract",row],["fact",["trial",1,2,16,2,512,3072,0]],claim],
  mismatch:["assuming",["retract",row],["fact",["trial",2,1,16,2,512,3072,1]],claim]}]
const a=evalLionSync(program)
console.log(a)
assert.deepEqual(a,{proved:true,valid:true,vacuous:false,omitted:false,reversed:false,mismatch:false})
freeze(".lion/proofs/possible-states.lion.json",program.map(x=>JSON.stringify(x)).join(",\n").replace(/^/,"[\n")+"\n]\n")
