import {diffContracts} from "../../packages/contracts/src/index.ts"
import {Effect} from "effect"
const schema = {$schema:"https://json-schema.org/draft/2020-12/schema",type:"string"}
const base = {id:"message",producers:["sender"],consumers:["A","B"]}
for (const [kind,messages] of [
  ["no-change",[base]],
  ["removed-message",[]],
  ["removed-producer",[{...base,producers:[]}]],
  ["removed-consumer",[{...base,consumers:["B"]}]],
  ["removed-both-consumers",[{...base,consumers:[]}]],
  ["operation-changed",[{...base,operation:{method:"POST"}}]]
]) {
  const d=await Effect.runPromise(diffContracts(schema,schema,{
    beforeSnapshot:{messages:[base],serviceOwners:{A:"alpha",B:"beta"}},
    afterSnapshot:{messages}
  }))
  console.log(JSON.stringify({kind,findings:d.findings,changes:d.changes.map(c=>c.impactedConsumers),summary:d.impactedConsumers,impacts:d.impacts.map(i=>[i.service,i.team,i.detail]),...(kind==="removed-consumer"?{whyB:d.impacts.find(i=>i.service==="B")?.why}:{})}))
}
