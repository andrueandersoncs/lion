import {strict as assert} from 'node:assert'
import {evalLionSync} from '@lionlang/core'
function* perm(a){
 if(a.length===0){yield [];return}
 for(const x of a)for(const rest of perm(a.filter(t=>t!==x)))yield [x,...rest]
}
const shapes=[...perm(["a","b","c"])]
let trials=0,firstMisses=0,canonicalMisses=0,otherCardinality=0
const seen={}
for(const order of perm(shapes)){
 const rows=evalLionSync(["begin",["relation","r",["obj"]],...order.map(ks=>["fact",["r",["quote",Object.fromEntries(ks.map(k=>[k,1]))]]]),["find",["object/keys","?obj"],["r","?obj"]]])
 trials++
 if(rows.length!==1){otherCardinality++;continue}
 const text=rows[0].join("")
 seen[text]=(seen[text]??0)+1
 if(text!==order[0].join(""))firstMisses++
 if(text!=="abc")canonicalMisses++
}
console.log(JSON.stringify({trials,otherCardinality,firstMisses,canonicalMisses,seen}))
assert.equal(trials,720);assert.equal(otherCardinality,0);assert.equal(firstMisses,0);assert.equal(canonicalMisses,600)
