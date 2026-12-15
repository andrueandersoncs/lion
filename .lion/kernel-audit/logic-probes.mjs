// Run at repository root with bun .lion/kernel-audit/logic-probes.mjs after build.
import {strict as assert} from "node:assert"
import {evalLionSync, createSession, safeStdlib} from "@lionlang/core"
import {SPECIAL_FORM_NAMES as forms} from "@lionlang/core/schemas"
import {runIncomplete} from "@lionlang/core/effect"
import {Effect} from "effect"
const covered = new Set()
function scan(x) {
  if(Array.isArray(x)){
    if(forms.includes(x[0]))covered.add(x[0])
    if(x[0]!=="quote")for(const y of x) scan(y)
  }else if (x && typeof x==="object")for(const y of Object.values(x))scan(y)
}
const run=(x,session)=>{scan(x);return session?session.evalSync(x):evalLionSync(x)}
const log=(name,result)=>console.log(JSON.stringify({name,result}))
const recurse=["lambda",["self","n"],["cond",[["=","n",0],0],["else",["number/add",1,["self","self",["number/subtract","n",1]]]]]]
const y=run(["begin",["define","countdown",recurse],["countdown","countdown",9]])
assert.equal(y,9)
log("self-application",y)
const m=run(["begin",["define","x",0],["define","p",["delay",["set!","x",["number/add",1,"x"]]]],["array/make","x",["value/force","p"],["value/force","p"],"x",["eval",["quote",["number/add","x",1]]]]])
assert.deepEqual(m,[0,1,1,1,2]);log("force twice and eval",m)
const s=run(["begin",["schema","Box",{"n":"value/integer?"}],["match",{"n":3},["Box",["lambda",["b"],["object/get","b","n"]]]]])
assert.equal(s,3);log("schema match",s)
const a=run(["begin",["relation","cost",["id","v"]],["fact",["cost","x",5],["cost","y",5],["cost","y",5]],{rows:["query",["cost","?id","?v"]],values:["find","?v",["cost","?id","?v"]],selected:["query",["and",["cost","?id","?v"],["in","?id",["quote",["x","y"]]],["!=","?id","y"]]]}])
assert.equal(a.rows.length,2);assert.deepEqual(a.values,[5,5]);assert.deepEqual(a.selected,[{id:"x",v:5}]);log("distinct bindings before projection",a)
const e=run(["begin",["relation","person",["name"]],["relation","mother",["child","parent"]],["fact",["person","a"]],["rule",["exists",["?m"],["mother","?c","?m"]],["person","?c"]],{invented:["find","?m",["mother","a","?m"]],named:["some","?m",["mother","a","?m"]]}])
assert.equal(JSON.stringify(e.invented[0]),JSON.stringify(e.named));log("existential identity",e)
const db=createSession()
run(["begin",["relation","epoch",["k","n"],{key:"k"}],["fact",["epoch","node",4]],["invariant",["and",["was",["epoch","?k","?old"]],["epoch","?k","?new"],["number/lessThan","?new","?old"]],{assert:"none"}]],db)
const q=["find","?n",["epoch","node","?n"]]
assert.throws(()=>run(["fact",["epoch","node",3]],db))
const t=run({observed:q,preview:["assuming",["fact",["epoch","node",5]],q],retracted:["assuming",["retract",["epoch","node",4]],q],source:["snapshot"]},db)
assert.deepEqual(t.observed,[4]);assert.deepEqual(t.preview,[5]);assert.deepEqual(t.retracted,[]);assert.deepEqual(run(q,db),[4]);log("transition and rollback",t)
for(const edges of [[["move","a","a"]],[["move","a","b"],["move","b","a"]],[["move","a","b"]]]){
 const goal=["win","a"], not=["not",goal]
 const result=run(["begin",["relation","move",["from","to"]],["relation","win",["node"]],["fact",...edges],["rule",["win","?x"],["move","?x","?y"],["not",["win","?y"]]],{pos:["query",goal],neg:["query",not],either:["query",["or",goal,not]],proof:["proof/prove",not],why:["why",goal]}])
 assert.equal(result.either.length,edges[0][2]==="b"&&edges.length===1?1:0);if(!result.either.length)assert.deepEqual(result.proof.reason.undecided,goal)
 log("recursive negation",{edges,...result})
}
for(const lo of [1,4]){
 const goal=["forall",["?x"],["implies",["and",["schema/fits?","?x","value/integer?"],["number/greaterThanOrEqualTo","?x",lo],["number/lessThanOrEqualTo","?x",3]],["number/greaterThanOrEqualTo",["number/add","?x",1],1]]]
 const p=run(["begin",["define","p",["proof/prove",goal]],{result:"p",valid:["proof/valid?","p"]}])
 assert.equal(p.result.proved,lo===1);assert.equal(p.valid,lo===1)
 log("guarded universal",{lo,proved:p.result.proved,valid:p.valid,vacuous:p.result.vacuous})
}
const list=["find","?x",["r","?x"]],test=x=>["proof/prove",["=",["array/length",x],1]]
const partial=["begin",["relation","r",["id"]],["fact",["r","b"],["r",["func/hole","h"]]],["define","rows",list],{named:test("rows"),inline:test(list)}]
const x=Effect.runSync(runIncomplete(partial,safeStdlib))
const completed=["a","b"].map(value=>{const p=structuredClone(partial);p[2][2][1]=value;const v=run(p);assert.equal(v.named.proved,v.inline.proved);return {value,proved:v.inline.proved}})
log("partial cardinality",{complete:x.complete,named:x.partialResult.named.proved,inline:x.partialResult.inline.verdict,completed})
const missing=forms.filter(f=>!covered.has(f))
const groups=["schema","aggregate","proof","graph"].map(g=>[g,Object.keys(safeStdlib).filter(k=>k.startsWith(g+"/")&&typeof safeStdlib[k]==="function").length])
log("input-head inventory",{forms:forms.length,missing,groups})
assert.deepEqual(missing,[])
