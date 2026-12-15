// Compare pinned, successful runs to a fresh run. Bind the receipt to inputs and retained logs.
import {strict as assert} from "node:assert"
import {readFileSync,existsSync,writeFileSync} from "node:fs"
import {execFileSync} from "node:child_process"
import {createHash} from "node:crypto"
import {evalLionSync} from "@lionlang/core"
const dir=".lion/kernel-audit/",read=p=>readFileSync(p,'utf8'),get=p=>JSON.parse(read(dir+p+'.json'))
const digest=p=>createHash('sha256').update(readFileSync(p)).digest('hex')
const freeze=(p,t)=>{if(existsSync(p))assert.equal(digest(p),createHash('sha256').update(t).digest('hex'),p);else writeFileSync(p,t)}
const run=(bin,...args)=>execFileSync(bin,args,{encoding:"utf8",maxBuffer:20_000_000})
const rev=run("git","rev-parse","HEAD").trim()
assert.equal(rev,"081721ec48e9253b2f1f0053904eb6c1df39e9e1")
assert.equal(run("git","diff","HEAD","--name-only"),"")
const source=get("inventory")
assert.equal(source.rev,rev)
const before=Object.fromEntries(["inventory.json","api.json","corpus.json","atlas.json","expand.json","host-files.json","grid.json","coverage.json","catalog.html","rows.json"].map(f=>[dir+f,digest(dir+f)]))
for(const file of ["surveys","expand","atlas","api","corpus","host-index"])run("bun",dir+file+".mjs")
const cases={},transcripts=[]
const names=["kernel","systems","logic-probes","host-probe","quotient","representatives","grid","coverage","capability","browser"]
for(const s of names){
 const f=s==="capability"?"packages/metrics/capability.ts":dir+(s==="coverage"?"build":s)+".mjs"
 const args=s==="capability"?["run",f]:[f]
 const output=run("bun",...args),log=dir+"seen/"+s+".txt",cmd="bun "+args.join(" ")
 assert.equal(read(log),"$ "+cmd+"\n"+output+"[exit status 0]\n",s)
 transcripts.push({cmd,source:digest(f),log,sha256:digest(log),exit:0})
 if(s==="capability")cases[s]=[...output.matchAll(/^  all\s+(\d+) of\s+(\d+) passed/gm)].map(m=>[+m[1],+m[2]])
 else cases[s]=output.trim().split('\n').map(t=>JSON.parse(t))
}
for(const [p,h] of Object.entries(before))assert.equal(digest(p),h,p)
assert.deepEqual(cases.capability, [65,3,4,4,3,4,7].map(n=>[n,n]))
const [s,v,p]=cases.systems,[q,r]=cases.quotient,[t]=cases.representatives
const [{runs,indexedMismatches},,{graphs,checked,wellFoundedMismatches,witness},{triples,pairwiseOnly,policyFailures}]=cases.kernel
const [inv]=cases.coverage,[grid]=cases.grid
const a=cases['logic-probes'].find(x=>x.name==='partial cardinality').result
const warm=cases['host-probe'].find(x=>x.warmup===3)
assert.equal(a.complete,false);assert.equal(a.named,true);assert.equal(a.inline,"incomplete")
assert.deepEqual(a.completed.map(x=>x.proved),[false,true])
assert.deepEqual(warm.teacherCalls,[1,0]);assert.equal(warm.equalSnapshots,true)
assert.deepEqual(p,{sameSnapshot:true,status:"optimal",sameSession:true,differentSession:false})
assert.equal(v.tie[0].digest,v.tie[1].digest);assert.notEqual(v.tie[0].winner,v.tie[1].winner)
assert.deepEqual(witness.models,[["a"],["b"]]);assert.deepEqual(witness.answersAtA,[false,false,false])
assert.equal(inv.unmapped,0);assert.deepEqual(inv.controls,{omission:1,substitution:2})
assert.equal(cases.browser.length,2);assert.equal(grid.unexplained,0)
assert.equal(s.setToState.ambiguous,7);assert.equal(s.bagToState.ambiguous,29)
const rows=[
 ["metric","forms",inv.counts.Forms],["metric","functions",inv.counts.Library],["metric","symbols",inv.counts.Symbols],["metric","unmapped",inv.unmapped],
 ["metric","workloads",cases.capability.reduce((a,[b])=>a+b,0)],["metric","grid-same",grid.summary.same],["metric","grid-refused",grid.summary.refused],["metric","grid-skipped",grid.summary.skipped],
 ["metric","indexed",runs],["metric","order-errors",indexedMismatches],["metric","graphs",graphs],["metric","graph-tests",checked],["metric","graph-errors",wellFoundedMismatches],
 ["metric","traces",s.traces],["metric","trace-errors",s.mismatches],["metric","triples",triples],["metric","pairwise-only",pairwiseOnly],["metric","policy-errors",policyFailures],
 ["metric","phases",q.three],["metric","equal",r.equal],["metric","distinguishable",r.differ],["metric","permutations",t.trials],["metric","first-errors",t.firstMisses],["metric","sorted-errors",t.canonicalMisses]]
const path=dir+"transcript.jsonl"
const inputs=["kernel","systems","logic-probes","host-probe","grid","quotient","representatives","api","corpus","atlas","host-index","surveys","expand","build","verify","browser"].map(x=>dir+x+".mjs").concat(dir+"bindings.txt",dir+"template.html",dir+"live.json",dir+"logic.md",dir+"systems.md",dir+"hosts.md")
freeze(path,[{rev,generated:before,inputs:Object.fromEntries(inputs.map(p=>[p,digest(p)]))},...transcripts,{facts:rows}].map(v=>JSON.stringify(v)).join('\n')+'\n')
const basis=["basis",rev,path,digest(path)]
const claim=["supports","bounded-run"]
const expected={forms:31,functions:210,symbols:14,unmapped:0,workloads:90,"grid-same":2372,"grid-refused":2,"grid-skipped":182,indexed:2128,"order-errors":0,graphs:512,"graph-tests":4608,"graph-errors":0,traces:341,"trace-errors":0,triples:343,"pairwise-only":6,"policy-errors":0,phases:4,equal:36,distinguishable:30,permutations:720,"first-errors":0,"sorted-errors":600}
const one=rows[0]
const program=["begin",["relation","basis",["commit","path","digest"]],["relation","metric",["name","v"]],["relation","contradiction",["name"]],["relation","supports",["scope"]],["fact",basis,...rows],
 ["rule",["contradiction","?n"],["metric","?n","?a"],["metric","?n","?b"],["!=","?a","?b"]],
 ["rule",claim,basis,...Object.entries(expected).map(([k,v])=>["metric",k,v]),["not",["contradiction","?_"]]],
 ["define","p",["proof/prove",claim]],
 {proved:["object/get","p","proved"],valid:["proof/valid?","p",["quote",claim]],vacuous:["object/get","p","vacuous",false],omitted:["assuming",["retract",one],claim],substituted:["assuming",["retract",one],["fact",["metric","forms",32]],claim],contradictory:["assuming",["fact",["metric","forms",32]],claim],stale:["assuming",["retract",basis],["fact",["basis","different",path,basis[3]]],claim]}]
const answer=evalLionSync(program)
console.log(JSON.stringify(answer))
assert.deepEqual(answer,{proved:true,valid:true,vacuous:false,omitted:false,substituted:false,contradictory:false,stale:false})
freeze(".lion/proofs/kernel-audit.lion.json","[\n"+program.map(l=>JSON.stringify(l)).join(",\n")+"\n]\n")
