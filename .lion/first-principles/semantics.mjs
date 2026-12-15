import {evalLionSync, safeStdlib} from "@lionlang/core"
import {runIncomplete} from "@lionlang/core/effect"
import {Effect} from "effect"
const log=x=>console.log(JSON.stringify(x))
const partial=p=>Effect.runSync(runIncomplete(p,safeStdlib))
for(const n of ["high","item/high","high-again"]){
const p=["begin",["relation",n,["id"]],["relation","node",["id"]],["relation","ok",["id"]],["fact",["node","a"],["node","b"],[n,"b"],[n,["func/hole","q"]]],["rule",["ok","?x"],["node","?x"],["not",[n,"?x"]]],["define","z",["proof/prove",["ok","a"]]],{pos:["find","?x",["and",["node","?x"],[n,"?x"]]],neg:["find","?x",["ok","?x"]],unrelated:["proof/prove",["node","a"]],negativeProof:"z",validInPartial:["proof/valid?","z",["quote",["ok","a"]]]}]
const x=partial(p), y=x.partialResult
log({n,complete:x.complete,truncated:x.truncated,blocked:x.blockedRelations,pos:y.pos,neg:y.neg,unrelated:y.unrelated.proved,proved:y.negativeProof.proved,verdict:y.negativeProof.verdict,assumptions:y.negativeProof.assumptions,validInPartial:y.validInPartial})
for (const v of ["a","b"]) {const f=structuredClone(p); f[4][4][1]=v; if(y.negativeProof.proved)f[7].replayPartialProof=["proof/valid?",["quote",y.negativeProof],["quote",["ok","a"]]]; const z=evalLionSync(f); log({n,fill:v,pos:z.pos,neg:z.neg,proved:z.negativeProof.proved,replay:z.replayPartialProof})}
}
for(const typed of [false,true]){
 const f=["lambda",[],["begin",["define","local",42],"local"]]
 if(typed) f.push("value/number?")
 for (const tail of ["local",["f"]]){
 const p=["begin",["define","f",f],tail]
 try{log({typed,tail,strict:evalLionSync(p)})}catch(e){log({typed,tail,error:String(e).slice(0,180)})}
 }
}
for(const params of [["a","b"],"args"]){
const p=["begin",["define","f",["lambda",params,typeof params==="string"?params:["array/make","a","b"]]],["f",1,2]]
const x=partial(p)
log({params,strict:evalLionSync(p),partial:x.partialResult,complete:x.complete,reasons:x.holes?.map(h=>h.reason)})
}
