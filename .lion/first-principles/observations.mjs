import {LogicDatabase} from "@lionlang/core/logic"
import {run,watch} from "@lionlang/core/evaluation"
import {safeStdlib} from "@lionlang/core"
import {Effect} from "effect"
const log=x=>console.log(JSON.stringify(x))
const db = new LogicDatabase(), ask=x=>Effect.runPromise(run(x,safeStdlib,{database:db}))
const query=["find","?x",["allowed","?x"]], why=["why",["allowed","a"]]
await ask(["begin",["relation","given",["id","source"]],["relation","allowed",["id"]],["rule",["allowed","?x"],["given","?x","?who"]],["fact",["given","a","alice"],["given","a","bob"]]])
const seen=[],watcher=await Effect.runPromise(watch(query,safeStdlib,db,x=>seen.push(x)))
const reason=await ask(why), original=await ask(["proof/prove",["allowed","a"]])
const state=async phase=> log({phase,rev:db.revision,rows:await ask(query),why:await ask(why),calls:seen.length,oldReplay:await ask(["proof/valid?",["quote",original],["quote",["allowed","a"]]]),fresh:(await ask(["proof/prove",["allowed","a"]])).proved})
await state("two sources")
let first=reason.because[0].fact
const remove=["retract",first]
log({phase:"assuming",preview:await ask(["assuming",remove,{rows:query,reason:why}])})
await state("after assuming")
await ask(remove)
await state("one source")
await ask(["retract",["given","a",first[2]==="alice"?"bob":"alice"]])
await state("zero sources")
watcher.stop()
const db2=new LogicDatabase(), ask2=x=>Effect.runPromise(run(x,safeStdlib,{database:db2}))
await ask2(["begin",["relation","data",["id","n"]],["fact",["data","a",1]]])
const find=["find","?n",["data","?id","?n"]]
let changes=0
const w=await Effect.runPromise(watch(find,safeStdlib,db2,()=>changes++))
for(const update of [true,["fact",["data","b",1]],["fact",["data","c",2]]]){
 await ask2(update)
 log({find:await ask2(find),changes})
}
w.stop()
