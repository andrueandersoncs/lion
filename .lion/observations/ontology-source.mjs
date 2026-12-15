// Reproduce the example unchanged except for its input facts. The detail join
// below is a second question over the same evaluated database.
import assert from "node:assert/strict"
import { createDatabase, evalLion, query, safeStdlib } from "../../packages/core/src/index.ts"
import { makeUiBindings } from "../../packages/ui/src/bindings.ts"

export const path = "packages/examples/governed-enterprise-ontology.json"
const source = await Bun.file(path).json()
const declarations = source.slice(1).filter(x => x[0] === "relation")
const facts = source.find(x => x[0] === "fact")
const view = source.find(x => x[0] === "define" && x[1] === "view")
const body = view[2][2]
export const sourceForms = [
  ...declarations,
  source.find(x => x[0] === "rule" && x[1][0] === "shipped_per_supplier"),
  ...body.slice(1).filter(x => x[0] === "define"),
]
const columns = Object.fromEntries(declarations.map(([,name,keys]) => [name,keys]))
const records = name => facts.slice(1).filter(row => row[0] === name)
  .map(row => Object.fromEntries(columns[name].map((key,i) => [key,row[1+i]])))
const encode = (name,rows) => rows.map(row => [name,...columns[name].map(key => row[key])])
export const fixture = {
  regions: records("region"),
  suppliers: records("supplier"),
  shipments: records("shipment"),
  region: records("filter").find(r => r.k === "active_region").v,
}
function program(input) {
  return source.map(form => form === facts ? [
    "fact",
    ...encode("region",input.regions),
    ...encode("supplier",input.suppliers),
    ...encode("shipment",input.shipments),
    ["filter","active_region",input.region],
  ] : form)
}

export function split(input = fixture) {
  const result = structuredClone(input)
  const hit = result.shipments.find(r => r.id === "sh3")
  assert.ok(hit && hit.units > 10 && !result.shipments.some(r => r.id === "sh6"))
  result.shipments.push({...hit,id:"sh6",units:hit.units-10})
  hit.units = 10
  return result
}
export const changed = split()

export const detailGoal = [
  "and",
  ["supplier","?supplier_id","?supplier","?region_id","?budget"],
  ["region","?region_id","?region"],
  ["shipment","?id","?supplier_id","?units"],
]
const by = field => (a,b) => a[field] < b[field] ? -1 : a[field] > b[field] ? 1 : 0
export async function current(input = fixture) {
  const database = createDatabase()
  const screen = await evalLion(program(input),{database,environment:{...safeStdlib,...makeUiBindings()}})
  const nodes = []
  function collect(n) {
    if(!n?.$ui) return
    nodes.push(n)
    for(const child of n.children) collect(child)
  }
  collect(screen)
  const metric = label => nodes.find(n => n.$ui === "metric" && n.props.label === label).props.value
  const joined = (await query(database,detailGoal)).filter(row => input.region === "all" || row.region_id === input.region)
  return {
    budget:metric("Certified Budget ($k)"),
    units:metric("Units Shipped"),
    rows:[...nodes.find(n => n.$ui === "table").props.rows].sort(by("supplier")),
    detail:joined.map(({id,supplier_id,units}) => ({id,supplier_id,units})).sort(by("id")),
    naiveBudget:joined.reduce((sum,r) => sum+r.budget,0),
  }
}

if(import.meta.main){
  assert.deepEqual(program(fixture),source)
  assert.equal(sourceForms.length,10)
  for (const [region,budget,units,count,added,naive] of [
    ["all",3600,230,5,1,6300],
    ["na",2100,100,3,1,3300],
    ["eu",1500,130,2,0,3000]
  ]){
    const a = await current({...fixture,region})
    const b = await current({...changed,region})
    assert.deepEqual([a.budget,a.units,b.budget,b.units],[budget,units,budget,units])
    assert.deepEqual(a.rows,b.rows)
    assert.deepEqual([a.detail.length,b.detail.length],[count,count+added])
    assert.deepEqual([a.naiveBudget,b.naiveBudget],[naive,naive+900*added])
    if(added) assert.notDeepEqual(a.detail,b.detail)
    else assert.deepEqual(a,b)
    console.log(JSON.stringify({region,before:a,after:b}))
  }
  // Vary every positive integer split of 25. Test one unequal-total control.
  const base = await current()
  for(let first=1;first<=24;first++){
    const input=structuredClone(changed)
    input.shipments.find(r=>r.id==="sh3").units=first
    input.shipments.find(r=>r.id==="sh6").units=25-first
    const observed=await current(input)
    assert.deepEqual(observed.rows,base.rows)
    assert.deepEqual([observed.budget,observed.units,observed.detail.length,observed.naiveBudget],[3600,230,6,7200])
  }
  const unequal=structuredClone(changed)
  unequal.shipments.find(r=>r.id==="sh6").units++
  const result=await current(unequal)
  assert.notDeepEqual(result.rows,base.rows)
  assert.deepEqual([result.units,result.budget],[231,3600])
  console.log(JSON.stringify({equalSumSplits:24,unequalTotal:result.units}))
}
