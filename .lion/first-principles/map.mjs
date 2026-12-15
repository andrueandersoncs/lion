import {verifyLionArchitecture} from "../../packages/arch/src/index.ts"
import {openProjectDatabase} from "../../packages/factory/src/project.ts"
import {evalLion,safeStdlib} from "@lionlang/core"
import {execFileSync} from "node:child_process"
const files=execFileSync("git",["ls-files"],{encoding:"utf8"}).trim().split("\n")
const arch=verifyLionArchitecture(process.cwd())
const modeled=arch.reflexion.map(x=>x.src+" -> "+x.tgt)
console.log("Architecture",JSON.stringify({ok:arch.ok,anchors:arch.checkedAnchors,edges:modeled.length,issues:arch.problems.length}))
const declared=[]
for (const f of files.filter(x=>/^packages\/[^/]+\/package.json$/.test(x))){
 const p=await Bun.file(f).json(), dir=f.slice(0,f.length-12), ts=files.filter(x=>x.startsWith(dir)&&/\.(?:ts|tsx|mjs)$/.test(x)&&!(/\.test\.|\/tests?\/|\.d\.ts$/.test(x)))
 const content=await Promise.all(ts.map(x=>Bun.file(x).text()))
 for(const type of ["dependencies","peerDependencies","devDependencies","optionalDependencies"]){
 for(const name of Object.keys(p[type]??{}).filter(x=>x.startsWith("@lionlang/")))declared.push([p.name+" -> "+name,type])
 }
 console.log(p.name,ts.length,content.reduce((a,b)=>a+(b.match(/\n/g)?.length??0),0),"public keys",Object.keys(p.exports??{}).length, "outgoing",modeled.filter(x=>x.startsWith(p.name+" ")).length)
}
console.log("Manifest only",JSON.stringify(declared.filter(([k])=>!modeled.includes(k))))
console.log("Reflexion only",JSON.stringify(modeled.filter(k=>!declared.some(([id])=>id===k))))
const proofFiles=files.filter(x=>/^\.lion\/proofs\/[^/]+\.lion\.json$/.test(x)), gaps=[]
for(const f of proofFiles){const p=await Bun.file(f).json(); if(p.some(x=>x[0]==="relation"&&x[1]==="gap")) gaps.push(f.split("/").pop())}
console.log("Receipt files and gap relations",proofFiles.length,gaps.length,JSON.stringify(gaps))
const db=await openProjectDatabase("factory/project.json")
const q=(...items)=>["query",items], stats=xs=>Object.fromEntries(Object.entries(Object.groupBy(xs,x=>x)).map(([k,v])=>[k,v.length]))
const result=await evalLion({
  items:q("project_item","?k","?i","?_","?category","?_","?_"),
  ps:q("project_link","?k","?i","?l","?j"),
  rs:q("register_link","?from","?role","?to"),
  entries:q("register_entry","?ref","?k","?i"),
  checks:q("specification_check","?i","?pos","?neg"),
  obligations:q("agent_review","?i","?_","?work","?_","?status","?_","?_"),
  ms:q("methodology","?id","?source","?text","?_"),
  defs:q("definition","?id","?term","?meaning","?_"),
  res:q("research","?type","?id","?title","?_","?_"),
  decisions:q("decision","?id","?_","?rec"),
  steps:q("agent_step","?id","?_","?source","?_","?_")
},{database:db,environment:safeStdlib})
await Bun.write(import.meta.dir+"/queries.json",JSON.stringify(result))
const {items,ps,rs,entries,checks,obligations,ms,defs,res,decisions}=result
console.log("Items",items.length,JSON.stringify(stats(items.map(x=>x.k))))
console.log("Links",ps.length,rs.length,JSON.stringify(stats(rs.map(x=>x.role))))
const key=x=>x.k+":"+x.i, proj=new Set(ps.map(x=>key(x)+" -> "+x.l+":"+x.j)),lookup=Object.groupBy(entries,x=>x.ref)
const reg=rs.flatMap(x=>(lookup[x.from]??[]).flatMap(a=>(lookup[x.to]??[]).map(b=>({...x,link:key(a)+" -> "+key(b)}))))
const by=Object.groupBy(reg,x=>x.link)
const many=Object.values(by).filter(x=>x.length>1)
console.log("Register links resolved, distinct pairs, collisions, unprojected pairs",reg.length,Object.keys(by).length,many.length,Object.keys(by).filter(x=>!proj.has(x)).length)
console.log("Sample",JSON.stringify(many.slice(0,1)).slice(0,600))
console.log("Task",rs.filter(x=>x.from==="task:DB.2"),checks.find(x=>x.i==="DB.2"))
console.log("Cells",stats(items.filter(x=>x.k==="cell").map(x=>x.category)),"steps",result.steps.length)
console.log("Records",ms.length,defs.length,res.length,decisions.length,"review",stats(obligations.map(o=>o.status)))
console.log("Bare ids appearing more than once",Object.values(stats(items.map(x=>x.i))).filter(n=>n>1).length,"nonunique kind id",Object.values(stats(items.map(key))).filter(n=>n>1).length)
console.log("Names with multiple entries",Object.values(lookup).filter(x=>x.length>1).length)
console.log("DB.2 join examples",ps.filter(x=>x.i==="DB.2"&&x.l!=="definition"))
