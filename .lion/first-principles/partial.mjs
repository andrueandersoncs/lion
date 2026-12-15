import {evalLionSync, safeStdlib} from "@lionlang/core"
import {runIncomplete} from "@lionlang/core/effect"
import {Effect} from "effect"
const rows=["find","?x",["r","?x"]]
const p=["begin",["relation","r",["id"]],["fact",["r","b"],["r",["func/hole","q"]]],["define","rows",rows],{viaName:["proof/prove",["=",["array/length","rows"],1]],inline:["proof/prove",["=",["array/length",rows],1]],preview:"rows"}]
const x=Effect.runSync(runIncomplete(p,safeStdlib))
console.log(JSON.stringify(x.partialResult))
for (const v of ["a","b"]) {p[2][2][1]=v;const t=evalLionSync(p); console.log(JSON.stringify({v,preview:t.preview,viaName:t.viaName.proved,inline:t.inline.proved}))}
