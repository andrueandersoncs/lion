import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import ts from "typescript"
import {stdlib,UNSAFE_STDLIB_NAMES} from "@lionlang/core/modules"
import {SPECIAL_FORM_NAMES} from "@lionlang/core/schemas"
import {l} from "@lionlang/core"
import {makeUiBindings} from "@lionlang/ui/bindings"
import {collectLiveCapabilityInventory} from "../../packages/site-runtime/src/capability-atlas-sync.ts"
import {FORM_OPTIONS} from "../../packages/core/src/logic/query-options.ts"
import {EXPRESSIONS,POSITIONS} from "../../packages/metrics/src/grid-cases.ts"
import {makeTypeSafeBindings} from "@lionlang/typesafe-ai"
const output=(file,x)=>writeFileSync(import.meta.dir+'/'+file,JSON.stringify(x,null,2))
const git=(...a)=>execFileSync("git",a,{encoding:"utf8"}).trim()
const tracked=git("ls-files").split("\n")
const read=f=>readFileSync(f,"utf8")
const json=f=>JSON.parse(read(f))
const parse=f=>ts.createSourceFile(f,read(f),ts.ScriptTarget.Latest,true)
const bindings=(f,obj)=>{
 let props
 function visit(x){
 if(ts.isVariableDeclaration(x)&&x.name.getText()===obj&&ts.isObjectLiteralExpression(x.initializer))props=x.initializer.properties.filter(p=>p.name).map(p=>p.name.text)
 ts.forEachChild(x,visit)}
 visit(parse(f));if(!props)throw Error(obj);return props
}
const live=collectLiveCapabilityInventory(process.cwd())
const sections=json("packages/examples/capability-atlas.json").filter(f=>f[0]==="fact").flatMap(x=>x.slice(1))
const catalog=Object.fromEntries(sections.filter(x=>x[0]==="ref_section").map(x=>[x[1],x[5][1].flatMap(y=>y.items.map(i=>i.name))]))
const families=sections.filter(x=>x[0]==="cap_family").map(x=>({id:x[1],title:x[7],sections:x[13][1],paths:x[12][1].map(p=>[p,existsSync(p)])}))
const modes=bindings("packages/core/src/modules/proof.ts","PROVE_MODE_HANDLERS")
const certs=[...bindings("packages/core/src/logic/proof.ts","KINDED_PROOF_VERIFIERS"),...bindings("packages/core/src/logic/smt.ts","THEORY_CERT_VERIFIERS")]
const publicJS=[],nonJs=[],declarations=[]
const exportsOf=f=>{
 const out=[]
 for(const x of parse(f).statements){
 if(ts.isExportDeclaration(x)){
 if(x.exportClause&&ts.isNamedExports(x.exportClause))out.push(...x.exportClause.elements.map(s=>s.name.text))
 else throw Error(f+" unsupported "+x.getText().slice(0,55))
 }else if(ts.isExportAssignment(x))out.push("default")
 else if(x.modifiers?.some(m=>m.kind===ts.SyntaxKind.ExportKeyword)){
 if(x.name)out.push(x.name.text)
 else if(x.declarationList)out.push(...x.declarationList.declarations.map(n=>n.name.getText()))
 else throw Error(f+" missing")
 }}
 return out
}
for(const p of tracked.filter(f=>/^packages\/[^/]+\/package.json$/.test(f))){
 const pkg=p.split('/')[1]
 for(const [sub,t] of Object.entries(json(p).exports??{})){
 const dest="packages/"+pkg+"/"+t.replace(/^.\//,""),path=pkg+sub.slice(1)
 if(!t.endsWith('.mjs')){nonJs.push({path,t});continue}
 const names=exportsOf(dest)
 publicJS.push({path,dest,names})
 const d=dest.replace(/\.mjs$/,".d.mts")
 if(existsSync(d))declarations.push({path,d,names:exportsOf(d)})
 }}
const specs=tracked.filter(x=>x.startsWith("api_spec/v1/modules/")).flatMap(path=>json(path).symbols.map(s=>({path,...s})))
const corpus=tracked.filter(p=>/^packages\/metrics\/(corpus|suites\/[^/]+)\/tasks\/.*\.json$/.test(p)).map(path=>{const {id,pillar,tags,statement}=json(path);return {id,path,pillar,tags,statement}})
const namesByPackage={}
for(const row of publicJS)for(const id of row.names)(namesByPackage[row.path.split('/')[0]]??=new Set()).add(id)
const js=Object.fromEntries(Object.entries(namesByPackage).map(([p,set])=>[p,[...set].sort()]))
const regs={forms:[...SPECIAL_FORM_NAMES],functions:Object.keys(stdlib).filter(n=>typeof stdlib[n]==="function"),symbols:Object.keys(stdlib).filter(n=>typeof stdlib[n]!=="function"),unsafe:[...UNSAFE_STDLIB_NAMES],options:Object.entries(FORM_OPTIONS).flatMap(([name,r])=>r.names.map(k=>name+"."+k)),modes,certs,dsl:Object.keys(l),ui:Object.keys(makeUiBindings()),typesafe:Object.keys(makeTypeSafeBindings({apiKey:"local-only"})),cli:live.cliCommands,skills:live.uiSkills,policy:live.policyInvariants,showcases:live.showcaseExamples.map(x=>x.name),grid:EXPRESSIONS.map(x=>x.name),positions:POSITIONS.map(x=>x.name)}
const survey={rev:git("rev-parse","HEAD"),regs,js,publicJS,nonJs,declarations,catalog,families,specs,corpus}
output('inventory.json',survey)
console.log(Object.entries(regs).map(([k,v])=>k+" "+v.length).join(" "),publicJS.length,publicJS.flatMap(x=>x.names).length,corpus.length)
console.log(regs.typesafe,regs.certs,regs.policy)
console.log(Object.entries(js).map(([k,v])=>k+" "+v.length).join(" "))
console.log("Missing",families.flatMap(x=>x.paths).filter(x=>!x[1]).map(x=>x[0]))
