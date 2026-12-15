import {evalLionSync} from "@lionlang/core"
const c={}, names=[], keys=["ordinary","toString","valueOf","constructor","hasOwnProperty","toLocaleString",""]
let sites=0, files=0, tested=0
for(const {spec,target} of (await Bun.file("policy/spec-targets.json").json()).entries){
  const src=await Bun.file(target).text()
  const all=[...src.matchAll(/\w+_TABLE\[.*\] \?\?/g)]
  if(all.length){sites+=all.length;files++}
  for(const m of src.matchAll(/export const (\w+) = \((\w+): string\): .*? =>\n  \w+_TABLE\[\2\] \?\?/g)){
    const {body,params}=(await Bun.file(spec).json()).functions.find(f=>f.name===m[1])
    const fn=(await import("../../"+target))[m[1]]
    names.push([m[1],spec,target])
    for(const k of keys){
      const interpreted=evalLionSync([["lambda",params.map(p=>p[0]),body],["quote",k]]), generated=fn(k)
      tested++
      if(!Object.is(interpreted,generated)) c[k==="toString"?"k:toString":"k:"+k]=(c["k:"+k]??0)+1
      if(k==="toString"||k==="ordinary") console.log(JSON.stringify({fn:m[1],k,interpreted,generated:typeof generated==="function"?"[function]":generated}))
    }
  }
}
console.log(JSON.stringify({sites,files,eligible:names.length,tested,keys,mismatches:c,names}))
