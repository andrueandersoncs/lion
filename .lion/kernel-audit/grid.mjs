import {Effect} from "effect"
import {load} from "../../packages/metrics/src/lion.ts"
import {runGrid,summarize} from "../../packages/metrics/src/grid.ts"
import {EXPRESSIONS,POSITIONS} from "../../packages/metrics/src/grid-cases.ts"
import {strict as assert} from "node:assert"
const {regs}=await Bun.file(import.meta.dir+"/inventory.json").json()
const lion=await Effect.runPromise(load(process.cwd()+"/packages/core/src"))
assert.deepEqual(lion.forms.toSorted(),regs.forms.toSorted())
assert.deepEqual(Object.keys(lion.stdlib).toSorted(),[...regs.functions,...regs.symbols].sort())
const cells=await Effect.runPromise(runGrid(lion))
assert.equal(cells.length,EXPRESSIONS.length*POSITIONS.length)
const result={summary:summarize(cells),expressions:EXPRESSIONS.map(x=>({name:x.name,form:x.form,setup:x.setup})),cells}
await Bun.write(import.meta.dir+"/grid.json",JSON.stringify(result,(_,v)=>typeof v==="bigint"?String(v):v,2))
console.log(JSON.stringify({summary:result.summary,forms:lion.forms.length,bindings:Object.keys(lion.stdlib).length,unexplained:cells.filter(c=>["different","refused"].includes(c.verdict)&&!c.known).length}))
