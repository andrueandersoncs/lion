// From repository root after build: bun .lion/observations/bisim-source.mjs
// This reads the example as executable source. It does not reimplement its rules.
import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { evalLionSync } from "@lionlang/core"

export const path = "packages/examples/bisimulation-cofix.json"
const original = JSON.parse(readFileSync(path, "utf8"))
const needed = new Set([
  "coalg_state", "coalg_child", "has_slot", "coalg_state_count",
  "datalog_gate_ok", "not_bisim", "bisim"
])
export const sourceForms = original.filter(f =>
  (f[0] === "relation" && needed.has(f[1])) ||
  (f[0] === "rule" && needed.has(f[1][0]))
)
const facts = original.find(f => f[0] === "fact" && f[1][0] === "coalg_state")
const query = original.at(-1).bisimPairsCount[1]
assert.equal(sourceForms.length, 16)
assert.deepEqual(query, ["query", ["bisim", "?x", "?y"]])

// The two-column display encodes the original (tag,payload) as one observation.
// Decode only the original display labels. Other string tags have null payload.
const observations = new Map()
export const fixture = { states: [], edges: [] }
for (const [relation, id, field, value] of facts.slice(1)) {
  if (relation === "coalg_state") {
    const label = value === null ? field : field + "(" + JSON.stringify(value) + ")"
    if (observations.has(label)) assert.deepEqual(observations.get(label), [field, value])
    observations.set(label, [field, value])
    fixture.states.push([id, label])
  } else {
    assert.equal(relation, "coalg_child")
    fixture.edges.push([id, field, value])
  }
}
function rows({ states, edges }) {
  return [
    ...states.map(([id, label]) => ["coalg_state", id, ...(observations.get(label) ?? [label, null])]),
    ...edges.map(([id, slot, target]) => ["coalg_child", id, slot, target])
  ]
}
assert.deepEqual(["fact", ...rows(fixture)], facts)
const compare = (a,b) => typeof a === typeof b ? (a < b ? -1 : a > b ? 1 : 0) : typeof a === "number" ? -1 : 1

// Finite deterministic, closed graphs with unique keys. A state's observation
// includes its payload, and slot names are observable. The source disables its
// Datalog rules above 500 states. Refuse that input instead of implying inequality.
export function current({ states, edges }) {
  if (states.length > 500) throw new RangeError("The example's Datalog gate admits at most 500 states.")
  // Quote input strings so even IDs like "bisim" cannot resolve as bindings.
  const input = rows({ states, edges }).map(([name, ...args]) => [
    name, ...args.map(x => typeof x === "string" ? ["quote", x] : x)
  ])
  const writes = input.length ? [["fact", ...input]] : []
  return evalLionSync(["begin", ...sourceForms, ...writes, query])
    .map(({x, y}) => [x, y])
    .sort(([a,b],[c,d]) => compare(a,c) || compare(b,d))
}

if (import.meta.main) {
  const full = evalLionSync(original)
  const pairs = current(fixture)
  const literal = evalLionSync(["begin", ...sourceForms, facts, query])
  assert.equal(full.bisimPairsCount, pairs.length)
  assert.deepEqual(literal.map(({x,y}) => [x,y]).sort(), [...pairs].sort())
  assert.equal(pairs.length, 15)
  assert.equal(full.notBisimPairsCount, 34)
  assert.equal(full.quotientStates.length, 4)
  const related = (pairs, a, b) => pairs.some(([x, y]) => x === a && y === b)
  assert(related(pairs, "n0", "n1"))
  assert(related(pairs, "c0", "d1"))
  assert(!related(pairs, "c1", "d1"))
  assert(!related(pairs, "n0", "d0"))

  // Keep n0 and n1 locally identical. Their first distinguishing observation
  // now lies two edges away, at right then left.
  const changed = structuredClone(fixture)
  changed.edges.find(([id, slot]) => id === "n2" && slot === "left")[2] = "c0"
  const after = current(changed)
  assert.equal(after.length, 9)
  assert(!related(after, "n0", "n1"))
  function observe(graph, root, slots) {
    for (const step of slots) root = graph.edges.find(([id, slot]) => id === root && slot === step)[2]
    return graph.states.find(([id]) => id === root)[1]
  }
  for (const slots of [[], ["left"], ["right"]])
    assert.equal(observe(changed, "n0", slots), observe(changed, "n1", slots))
  const witness = ["right", "left"]
  const labels = ["n0","n1"].map(id => observe(changed, id, witness))
  assert.deepEqual(labels, ["Const(1)", "Const(0)"])
  assert.deepEqual(current({states: [], edges: []}), [])
  assert.deepEqual(current({states: [[1, "bisim"], [2, "bisim"]], edges: [[1, "left", 1], [2, "right", 2]]}), [[1,1],[2,2]])
  console.log(JSON.stringify({
    path, originalForms: sourceForms.length, fixture, pairs,
    distinctPairs: full.notBisimPairsCount, quotientStates: full.quotientStates.length,
    changed: { edge: ["n2", "left", "c0"], pairs: after, roots: ["n0", "n1"], witness, labels }
  }))
}
