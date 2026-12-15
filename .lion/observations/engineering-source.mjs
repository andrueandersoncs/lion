import {evalLionSync} from "@lionlang/core"
import {strict as assert} from "node:assert"
export const path="packages/examples/engineering-dev-graph.json"
const s=await Bun.file(path).json(), body=s[8][2][2]
const def=n=>body.find(x=>x[0]==="define"&&x[1]===n)
const assuming=def("edges")[2][1][1]
assert.equal(assuming[0],"assuming")
const edit=assuming[1][1]
const facts=s[4].slice(1),toRow=([,from,to,rel,tone])=>({from,to,rel,tone})
export const fixture=facts.filter(x=>x[0]==="dep").map(toRow)
export const shortcut=toRow(edit)
export const changed=[...fixture,shortcut]
export const sourceForms=[s[2],...s.slice(5,8),def("edges"),def("blast_rows"),def("why_rel")]
export const extra={blast:["find","?dst",["impacts","pr_418","?dst"]], direct:["find","?dst",["dep","pr_418","?dst","?r","?t"]]}
export function current(candidate=changed){
 const expr=e=>["dep",e.from,e.to,e.rel,e.tone]
 // Compare two questions INSIDE one hypothetical scope. The source's UI scopes only edges.
 const original=fixture.map(expr),next=candidate.map(expr),has=(xs,e)=>xs.some(x=>JSON.stringify(x)===JSON.stringify(e))
 const edits=[...original.filter(e=>!has(next,e)).map(e=>["retract",e]),...next.filter(e=>!has(original,e)).map(e=>["fact",e])]
 const result=evalLionSync(["begin",...s.slice(1,8),{before:extra,after:edits.length?["assuming",...edits,extra]:extra,restored:extra}])
 assert.deepEqual(result.before,result.restored)
 for(const row of Object.values(result))for(const k of Object.keys(row))row[k].sort()
 return result
}
if(import.meta.main) {
 const check=current()
 assert.deepEqual(check.before.blast,check.after.blast)
 assert.notDeepEqual(check.before.direct,check.after.direct)
 assert.deepEqual(assuming[1],["fact",["dep","pr_418","billing_svc","UNMIGRATED_WRITE (P0 RISK)","warn"]])
 console.log(JSON.stringify({shortcut,check}))
}
