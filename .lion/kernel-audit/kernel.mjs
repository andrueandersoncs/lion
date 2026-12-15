import {strict as assert} from "node:assert"
import {evalLionSync} from "@lionlang/core"
// Representation boundary for this test. Members are finite JSON tuples, strings or small integers.
// Arrays here realize arbitrary enumeration of a mathematical set. Only fold inspects its spine.
const equal=(x,y)=>JSON.stringify(x)===JSON.stringify(y)
const empty=[]
const insert=(x,s)=>s.some(y=>equal(x,y))?s:[...s,x]
const fold=(s,a,f)=>s.reduce(f,a)
const choose=(s,p)=>fold(s,empty,(t,x)=>p(x)?insert(x,t):t)
const any=(s,p)=>fold(s,false,(a,x)=>a||p(x))
const has=(s,x)=>any(s,y=>equal(x,y))
const count=s=>fold(s,0,a=>a+1)
const at=(s,i)=>fold(s,null,(old,[j,v])=>i===j?v:old)
const scan=(s,z,f)=>fold(s,[0,z],([i,a])=>[i+1,f(a,at(s,i))])[1] // Given exactly one row per index 0..n−1.
const move=(nodes,edges)=> {
 const gamma=bound=>choose(nodes,x=>any(edges,([u,v])=>u===x&&!has(bound,v)))
 const lower=fold(nodes,empty,l=>gamma(gamma(l)))
 const upper=gamma(lower)
 return x=>[has(lower,x),!has(upper,x),has(lower,x)||!has(upper,x)]
}
// Independent inputs and observations below are outside the calculus.
const say=x=>console.log(JSON.stringify(x))
function* permutations(xs) {
 if(!xs.length){yield [];return}
 for(let i=0;i<xs.length;i++)
 for(const t of permutations(xs.filter((_,j)=>i!==j)))yield [xs[i],...t]
}
const words=[[]]
for(let i=0;i<4;i++)for(const w of words.filter(w=>w.length===i))for(let x of [1,2,3])words.push([...w,x])
let runs=0,errors=0
const lost=new Map()
for(const xs of words){
 const observed=evalLionSync(["array/reduce",["quote",xs],0,["lambda",["a","x"],["number/subtract","x","a"]]])
 const k=xs.toSorted().join(","),seen=lost.get(k)??new Set()
 seen.add(observed);lost.set(k,seen)
 for(const s of permutations(xs.map((v,i)=>[i,v]))){
  if(scan(s,0,(a,x)=>x-a)!==observed||count(s)!==xs.length)errors++
  runs++
 }
}
const different=[...lost.values()].filter(s=>s.size>1).length
say({words:words.length,runs,indexedMismatches:errors,bagClasses:lost.size,divergent:different,noIndicesFail:different>0})
assert.equal(runs,2128);assert.equal(errors,0);assert(different>0)
const stringTests=["A","😀","e\u0301"].map(s=>({s,length:evalLionSync(["string/length",s]),chars:evalLionSync(["string/chars",s])}))
say({stringTests});assert.equal(stringTests[1].length,2);assert.equal(stringTests[1].chars.length,1)
const nodes=["a","b","c"],all=nodes.flatMap(u=>nodes.map(v=>[u,v]))
let diff=0,undecided=0,checked=0,witness
for(let mask=0;mask<512;mask++){
 const edges=all.filter((_,i)=>mask>>i&1)
 const win=x=>["win",x],q=goal=>["query",goal]
 const test=evalLionSync(["begin",["relation","move",["u","v"]],["relation","win",["n"]],
  ...edges.map(e=>["fact",["move",...e]]),
  ["rule",win("?x"),["move","?x","?y"],["not",win("?y")]],
  ["array/make",...nodes.flatMap(x=>[q(win(x)),q(["not",win(x)]),q(["or",win(x),["not",win(x)]])])]]).map(a=>a.length>0)
 const result=move(nodes,edges)
 nodes.forEach((x,i)=>{
  if(!result(x)[2])undecided++
  result(x).forEach((r,j)=>{if(test[3*i+j]!==r)diff++;checked++})
 })
 if(mask===10){
  const models=[]
  for(let m=0;m<8;m++){
    const w=nodes.filter((_,i)=>m>>i&1)
    if(nodes.every(x=>w.includes(x)===edges.some(([u,v])=>u===x&&!w.includes(v))))models.push(w)
  }
  witness={edges,models,answersAtA:test.slice(0,3),classicalFails:models.length===2&&!test[2]}
 }
}
say({graphs:512,checked,undefinedAtoms:undecided,wellFoundedMismatches:diff,witness})
assert.equal(diff,0);assert(witness.classicalFails)
// Information partitions. All triples of nonempty action sets on three actions.
let triples=0,pairwiseOnly=0,policyFailures=0
const actions=[0,1,2],worlds=[0,1,2]
for(let a=1;a<=7;a++)for(let b=1;b<=7;b++)for(let c=1;c<=7;c++){
 triples++
 const allowed=[a,b,c],ok=(w,i)=>!!(allowed[w]>>i&1)
 const uniform=block=>any(actions,i=>!any(block,w=>!ok(w,i)))
 if((a&b)&&(b&c)&&(c&a)&&!uniform(worlds))pairwiseOnly++
 const policy=uniform([0,1])&&uniform([2])
 let exists=false
 for(const i of actions)for(const j of actions)if(ok(0,i)&&ok(1,i)&&ok(2,j))exists=true
 if(exists!==policy)policyFailures++
}
say({triples,pairwiseOnly,policyFailures})
assert.equal(pairwiseOnly,6);assert.equal(policyFailures,0)
