import {readFileSync,writeFileSync} from "node:fs"
import {src,scenarios,old,prepare,run,code} from "./cases.mjs"
const dir=import.meta.dir+"/",read=p=>readFileSync(dir+p,"utf8")
const data=[]
const meta={
 bisim:{
  tab:"Cyclic data",question:"Can any sequence of child lookups distinguish two trees?",
  idea:"A self-loop and a two-node cycle can unfold into exactly the same tree. Compare the visible labels, then let follow test every enabled child path. Switch one left child to see the first distinguishing path.",
  source:"Two of the rules for distinguishing states, then the rule that derives equivalence. The source also checks payloads and missing slots in both directions.",
  proposal:"The input dictionaries encode the original tag and payload as a label and index edges by slot. Both slots and labels are visible. The IDs only select roots.",
  foot:"The unmodified example and all 48 single-edge redirects agreed on all ordered pairs. The displayed shortest path is supplied by the prototype.",
  focus:[10,14,15],initial:1,
  outcomes:[
   ["Same at every depth","n0 loops into itself. n1 alternates with n2. No child path can reveal the difference.","15 equivalent ordered pairs","4 groups of roots"],
   ["Same here, different below","Both roots read Mul. Follow right, then left. The first tree reads Const(1), the second Const(0).","9 equivalent ordered pairs","6 groups of roots"]
  ]
 },
 engineering:{
  tab:"Dependencies",question:"Can we replace direct dependencies with the blast radius?",
  idea:"The migration shortcut adds a direct edge from PR #418 to Billing. Billing was already reachable through Migration #88 and Checkout. One question sees a change that the other misses.",
  source:"Two recursive rules and the exact hypothetical edge query. The UI scopes assuming to the edge list. The comparison harness also asks direct and transitive questions inside that same branch.",
  proposal:"Both questions take the edge list as a value. Reach follows one or more edges. Determines checks every pair in the supplied family and returns a collision if the first question loses information the second needs.",
  foot:"The two graph queries matched on the base graph and all 25 missing non-self edge additions. The sufficiency claim below is scoped to the selected two graphs.",
  focus:[2,3],initial:0,
  outcomes:[
   ["Same impact, new dependency","Four nodes are still reachable. The direct targets change from Migration alone to Migration and Billing.","Reachable 4 → 4","Direct 1 → 2"],
   ["Both observations agree","No edge changed. This is the identical-input control. It says nothing about other graph edits.","Reachable 4 → 4","Direct 1 → 1"],
   ["New impact, same dependency","Adding a return edge from the release to PR #418 makes the PR reachable from itself. The new reachable set distinguishes these two inputs.","Reachable 4 → 5","Direct 1 → 1"]
  ]
 },
 ontology:{
  tab:"Shipments",question:"Which reports survive splitting a shipment?",
  idea:"Northstar Bio ships 25 units. Replace that record with two shipments. The supplier dashboard groups by supplier before adding budgets. The manifest preserves every shipment ID.",
  source:"The keyed rollup, the original region filter and the two totals. The reference runner executes the full UI, extracts its metrics and rows, and separately queries the manifest.",
  proposal:"The dashboard consumes the same manifest used by the detailed comparison. Each supplier contributes its budget once. The units and displayed supplier rows are both part of the observation.",
  foot:"All 24 positive splits of 25 were compared under three filters. Budget figures in the program are in thousands of dollars. Manifest and supplier rows are ordered by ID and name respectively.",
  focus:[4,5,8,9],initial:0,
  outcomes:[
   ["Same dashboard, extra shipment","The three supplier rows, $3.6 million budget and 230 units agree. A raw join would count a budget again for every additional shipment.","Units 230 → 230","Shipments 5 → 6"],
   ["The dashboard can tell","Increasing the second part from 15 to 16 raises the unit total to 231. The budget is unchanged.","Units 230 → 231","Shipments 5 → 6"],
   ["Neither view can tell","The edit concerns a North American supplier. The European filter admits only Alpen Optics and its two shipments.","Units 130 → 130","Shipments 2 → 2"]
  ]
 },
 consensus:{
  tab:"Commit log",question:"Can a weaker observation hide an invalid commit?",
  idea:"The abstract counter can stay put or increase by one. Compare the same write-ahead log under two readings. Counting complete pairs hides a jump that counting individual entries exposes.",
  source:"The checked-in map reads c. The second run replaces that map with floor(c / 2). The source also checks the refinement certificate. Its separate quorum liveness proof is outside this example.",
  proposal:"Follow packages a reading with enabled actions. Compare asks a two-sided question about a pair of states. Refines checks each projected transition in one direction, with the stuttering rule written explicitly.",
  foot:"Both readings were compared to Lion at depths 1–6, with and without the skip. The prototype checks the finite state graph. It does not issue a Lion proof certificate.",
  focus:[5,6,7],initial:0,
  outcomes:[
   ["A hidden skipped entry","crash_skip jumps from 0 to 2 entries. Complete pairs instead go from 0 to 1, a legal step. Both readings describe the very same machine.","Entries fail","Pairs pass · 21 edges"],
   ["Both projections pass","The normal depth-three machine has 10 reachable states and 12 transitions. The empty and queued states still differ because only the second can flush.","Entries pass","Pairs pass"]
  ]
 }
}
function pretty(x,level=0){
 const v=JSON.stringify(x)
 const short=v.replace(/([,:])(?=(?:[^"]*"[^"]*")*[^"]*$)/g,"$1 ")
 if(short.length+2*level<=61||!x||typeof x!=="object")return short
 const indent="  ".repeat(level),p=indent+"  "
 if(Array.isArray(x)){
  if(!x.length)return "[]"
  const lead=typeof x[0]==="string"?1:0
  return "["+(lead?JSON.stringify(x[0])+",":"")+"\n"+x.slice(lead).map(y=>p+pretty(y,level+1)).join(",\n")+"\n"+indent+"]"
 }
 return "{\n"+Object.entries(x).map(([k,y])=>p+JSON.stringify(k)+": "+pretty(y,level+1)).join(",\n")+"\n"+indent+"}"
}
const forms=xs=>xs.map(x=>pretty(x)).join("\n\n")
const serial=x=>JSON.stringify(x).replaceAll("<","\\u003c")
for(const [name,m] of Object.entries(meta)){
 const {path,sourceForms}=src[name]
 const xs=m.focus.map(i=>sourceForms[i])
 if(name==="engineering")xs.push(sourceForms[4][2][1][1])
 if(name==="bisim")xs.push(["query",["bisim","?x","?y"]])
 const entries=[]
 for(const [j,[nameOfCase,x]] of scenarios[name].entries()){
   const input=prepare(name,x),now=await old(name,x),draft=run(name,input)
   entries.push({title:nameOfCase,summary:m.outcomes[j],input,now,draft})
 }
 data.push({...m,id:name,entries,path,focus:forms(xs),sourceCode:forms(sourceForms),raw:readFileSync(path,"utf8"),code:code[name]})
}
const evalScript=read("language.mjs").replace("export function evaluate","function evaluate")
const html=read("template.html").replace("/*DATA*/",()=>serial(data)).replace("/*WORKER*/",()=>serial(evalScript))
writeFileSync(dir+"lab.html",html)
writeFileSync(dir+"observations.json",JSON.stringify(data.map(d=>({id:d.id,path:d.path,entries:d.entries})),null,2)+"\n")
console.log(JSON.stringify({cases:data.length,presets:data.flatMap(d=>d.entries).length}))
