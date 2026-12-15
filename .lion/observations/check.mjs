import {strict as assert} from "node:assert"
import {isDeepStrictEqual as equal} from "node:util"
import {src,old,run,prepare,scenarios,defaultInput,programs} from "./cases.mjs"
import {evaluate} from "./language.mjs"
function matches(answer,left,right){
 if(equal(left,right))assert.deepEqual(answer,{verdict:"same",value:left})
 else assert.deepEqual(answer,{verdict:"different",left,right})
}
function check(k,ref,v){
 switch(k){
 case "engineering":{
  matches(v.dependency,ref.before.direct,ref.after.direct)
  matches(v.impact,ref.before.blast,ref.after.blast)
  const suffices=!equal(ref.before.blast,ref.after.blast)||equal(ref.before.direct,ref.after.direct)
  assert.equal(v.sufficient.verdict,suffices?"yes":"no")
  break
 }
 case "ontology":{
  const screen=({budget,units,rows})=>({budget,units,rows})
  matches(v.summary,screen(ref.before),screen(ref.after))
  matches(v.detail,ref.before.detail,ref.after.detail)
  break
 }
 case "bisim":{
  const pairs=v.groups.flatMap(group=>group.flatMap(x=>group.map(y=>[x,y])))
  assert.deepEqual(pairs.sort(),[...ref.pairs].sort())
  assert.equal(v.anyDepth.verdict,pairs.some(([a,b])=>a==="n0"&&b==="n1")?"same":"different")
  break
 }
 case "consensus":{
  for(const [key,visible] of [["perEntry","c"],["perPair","pairs"]]){
    const hit=ref[visible],ans=v[key]
    assert.equal(ans.verdict,hit.refines?"yes":"no")
    assert.equal(hit.valid,hit.refines)
    if(hit.refines)assert.deepEqual([ans.states,ans.transitions,ans.stutters],[hit.checkedStates,hit.checkedTransitions,hit.stutters])
    else assert.deepEqual([ans.path.at(-1),ans.from,ans.to],[hit.counterexample.action,hit.counterexample.abstractFrom,hit.counterexample.abstractTo])
  }
  assert.equal(v.now.verdict,"same")
  assert.equal(v.future.verdict,"different")
  break
 }
 }
}
const say=x=>console.log(JSON.stringify(x))
let hits=0
for(const [k,list] of Object.entries(scenarios)){
 const inputs=await Bun.file(import.meta.dir+"/inputs/"+k+".json").json()
 assert.deepEqual(inputs,defaultInput(k))
 for(const [,x] of list){check(k,await old(k,x),run(k,prepare(k,x)));hits++}
}
say({presets:hits})
const edges=src.engineering.fixture,vertices=[...new Set(edges.flatMap(e=>[e.from,e.to]))]
const candidates=[edges]
for(const from of vertices)for(const to of vertices){
 if(from!==to&&!edges.some(e=>e.from===from&&e.to===to))
 candidates.push([...edges,{from,to,rel:"test",tone:"warn"}])
}
for(const x of candidates)check("engineering",await old("engineering",x),run("engineering",prepare("engineering",x)))
const shortcut=run("engineering",defaultInput("engineering"))
assert.equal(shortcut.sufficient.verdict,"no")
say({graphs:candidates.length,graphMismatches:0,shortcutSameClosure:shortcut.impact.verdict==="same",direct:shortcut.dependency})
let splits=0
for(const region of ["all","na","eu"]){
 const a={...src.ontology.fixture,region}
 const before=await src.ontology.current(a)
 for(let units=1;units<25;units++){
   const b={...src.ontology.split(),region}
   b.shipments.find(r=>r.id==="sh3").units=units
   b.shipments.at(-1).units=25-units
   const v=run("ontology",prepare("ontology",[a,b]))
   check("ontology",{before,after:await src.ontology.current(b)},v)
   assert.equal(v.summary.verdict,"same")
   assert.equal(v.detail.verdict,region==="eu"?"same":"different")
   splits++
 }
}
say({splits,salesMismatches:0,units:run("ontology",defaultInput("ontology")).summary.value.units})
const graph=src.bisim.fixture
let edits=0,total=0
for(const [i,edge] of graph.edges.entries())for(const [n] of graph.states){
 if(n===edge[2])continue
 const changed=structuredClone(graph)
 changed.edges[i][2]=n
 const input=prepare("bisim",changed),v=run("bisim",input)
 const ref=await old("bisim",changed)
 check("bisim",ref,v)
 // Reconstruct winners only from the observed partition, including every singleton.
 total+=graph.states.length**2
 edits++
}
const changed=run("bisim",prepare("bisim",scenarios.bisim[1][1]))
assert.deepEqual(changed.anyDepth.path,["right","left"])
assert.equal(run("bisim",defaultInput("bisim"),1).anyDepth.verdict,"open")
assert.equal(run("bisim",defaultInput("bisim"),1).groups.verdict,"open")
say({redirects:edits,pairChecks:total,cyclicMismatches:0,witness:changed.anyDepth})
let checks=0
for(let depth=1;depth<=6;depth++)for(const fault of [true,false]){
 const x={depth,fault},v=run("consensus",prepare("consensus",x))
 check("consensus",await old("consensus",x),v)
 checks+=2
}
const log=defaultInput("consensus"),v=run("consensus",log)
assert.equal(run("consensus",log,1).perPair.verdict,"open")
const weaker=structuredClone(programs.consensus)
weaker.find(x=>x[0]==="legal")[1][2]=["=", "$b", ["+", "$a",1]]
assert.equal(evaluate(weaker,{...log,fault:false}).perEntry.verdict,"no")
say({walChecks:checks,walMismatches:0,hiddenSkip:v.perPair.verdict==="yes"&&v.perEntry.verdict==="no",visible:v.perEntry,hidden:v.perPair})
// Equality for canonical records. A non-structural behavior must not be accepted as an ordinary record.
const data=[{a:1,b:2},{b:2,a:1}]
assert.equal(evaluate(["=", "$a","$b"],{a:data[0],b:data[1]}),true)
assert.throws(()=>evaluate(["=" ,["follow",["fn",["x"],0],["fn",["x"],{}]],{}]))
assert.throws(()=>evaluate(["compare",["fn",["x"],"$missing"],0,1]))
say({controls:["bounded comparison","bounded partition","bounded refinement","forbid stutter","record order","machine opacity","missing name"]})
