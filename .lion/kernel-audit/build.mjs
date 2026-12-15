import {strict as assert} from "node:assert"
import {readFileSync,writeFileSync,existsSync} from "node:fs"
import {execFileSync} from "node:child_process"
const dir=import.meta.dir+'/',read=f=>readFileSync(dir+f,'utf8'),get=f=>JSON.parse(read(f+'.json')),save=(f,x)=>writeFileSync(dir+f+'.json',JSON.stringify(x,null,2)+'\n')
const i=get('inventory'),r=i.regs,live=get('live'),grid=get('grid'),extra=get('expand'),api=get('api'),atlas=get('atlas'),tasks=get('corpus')
const rev=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(rev,i.rev)
const host=JSON.parse(read('host-probe.jsonl').split('\n')[0])
const clean=s=>s.replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replaceAll('`','').replaceAll('*','').trim()
const table=f=>read(f).split('\n').filter(x=>x.startsWith('| ')).map(s=>s.slice(2,-2).split(' | ').map(clean))
const logic=table('logic.md'),app=table('hosts.md').filter(x=>/^[A-Z]\d ·/.test(x[0]))
const rows=[]
const add=(area,name,kind,recipe,limit,source,detail='')=>{
 for(const item of [area,name,kind,recipe,limit,source])assert(typeof item==='string'&&item.length>0,JSON.stringify([area,name,kind,recipe,limit,source]))
 rows.push({area,name,kind,recipe,limit,source,detail})
}
const regs={...r,lints:extra.lints}
const category={forms:'Forms',functions:'Library',symbols:'Symbols',options:'Options',modes:'Proof modes',certs:'Certificate keys',ui:'UI bindings',typesafe:'TypeSafe',cli:'Commands',skills:'UI skills',policy:'Policy',showcases:'Examples',dsl:'DSL',grid:'Grid expressions',positions:'Grid positions',lints:'Lints'}
const links={options:'packages/core/src/logic/query-options.ts',certs:'packages/core/src/logic/proof.ts • packages/core/src/logic/smt.ts',cli:'packages/cli/src/index.ts',policy:'packages/metrics/src/policy.ts',typesafe:'packages/typesafe-ai/src/index.ts',lints:'packages/core/src/analysis/lint.ts'}
const registry=(key,name,kind,recipe,limit,path,detail)=>add(category[key],name,kind,recipe,limit,path,detail)
let module
for(const line of read('bindings.txt').trim().split('\n')){
 if(line.startsWith('#')||!line)continue
 if(line.startsWith('[')){module=line.slice(1,-1);continue}
 const [names,kind,recipe,limit,...bad]=line.split('|')
 assert.equal(bad.length,0)
 for(const x of names.split(' ')){
  const k=module.startsWith('@')?module.slice(1):'functions'
  const name=k==='functions'?module+'/'+x:x
  const path=k==='showcases'?'packages/examples/'+x:links[k]??'packages/core/src/modules/'+(module==='plan'?'planning/make-true':module)+'.ts'
  registry(k,name,kind,recipe,limit,path,r.unsafe.includes(name)?'Excluded from safeStdlib.':'')
 }}
for(const x of r.symbols)registry('symbols',x,'Data','Use one identity token for the module instance and share it on every lookup.','Token identity cannot be recovered from the printed description alone.','packages/core/src/modules/'+x.split('/')[0]+'.ts')
const formKinds={Pure:'quote lambda cond',Data:'match schema find in',State:'begin define set! delay fact retract assuming was invariant snapshot',Policy:'relation query exists forall some why not and or implies = !=',Partial:'rule eval'}
const limits={Pure:'Direct expression, with lexical scope and evaluation strategy fixed.',Data:'Requires the relevant structured representation, traversal and identity.',State:'Requires explicit state, transition order and any observable history.',Policy:'The language must specify the interpretation. Computation alone does not select it.',Partial:'The finite derivation requires a bound. General evaluation can diverge or remain unfinished.'}
for(const x of r.forms){
 const kind=Object.keys(formKinds).find(k=>formKinds[k].split(' ').includes(x))
 const row=logic.find(q=>q[0]===x)
 registry('forms',x,kind,row[1],limits[kind],'logic.md • '+x)
}
for(const x of r.modes){
 const row=logic.find(q=>q.length===3&&[x,x+' and proof/'+x].includes(q[0]))
 registry('modes',x,'Evidence',row[1],row[2],'logic.md • packages/core/src/modules/proof.ts')
}
for(const x of r.ui)registry('ui',x,'Data',x==='ui/node?'?'Recognize a UI node by its declared tag and shape.':'Build a tagged '+x.slice(3)+' node with properties and '+(['ui/proof','ui/why'].includes(x)?'the evidence operand in its data field.':'ordered normalized children.'),'The probe checks construction. Events, focus, layout and rendering need an environment.','packages/ui/src/bindings.ts')
for(const x of r.skills)registry('skills',x,'Policy','Apply the named design rubric to the declared UI tree and facts. Retain scores and violations.','The rubric, thresholds, browser inputs and any human evaluation are supplied.','packages/ui/src/skills.ts')
const dslTargets={add:'number/add',allOf:'schema/allOf',anyOf:'schema/anyOf',array:'array/make',asOf:'db/as-of',atom:'relation call',bounds:'proof/bounds',call:'ordinary application',concat:'string/concat',count:'aggregate/count',describe:'db/describe',div:'number/divide',else:'cond fallback',eq:'=',gt:'number/greaterThan',gte:'number/greaterThanOrEqualTo',import:'module import resolved before evaluation',let:'immediate lambda application',liveness:'proof/liveness',lt:'number/lessThan',lte:'number/lessThanOrEqualTo',max:'aggregate/max',min:'aggregate/min',mul:'number/multiply',neq:'!=',open:'schema/open',optimize:'proof/optimize',prove:'proof/prove',pull:'db/pull',rel:'relation declaration and typed atom builder',sensitivity:'proof/sensitivity',set:'set!',since:'db/since',sub:'number/subtract',sum:'aggregate/sum',valid:'proof/valid?',var:'logic variable'}
for(const x of r.dsl){
 const y=dslTargets[x]??x
 assert(dslTargets[x]||r.forms.includes(x),x)
 const hit=rows.find(a=>a.name===y&&['Forms','Library'].includes(a.area))
 registry('dsl',x,'Data','Construct the syntax for '+y+' from the supplied operands. '+(hit?.recipe??''),hit?.limit??'Keep variable spelling, lexical binding, argument order and phase. File resolution is external.','packages/core/src/dsl.ts')
}
for(const x of grid.expressions){
 const a=grid.cells.filter(c=>c.expression===x.name),n=v=>a.filter(c=>c.verdict===v).length
 const t=JSON.stringify(x.form)
 const found=rows.filter(o=>['Forms','Library'].includes(o.area)&&t.includes('"'+o.name+'"'))
 registry('grid',x.name,'Test',t,'Current Lion across 18 contexts. '+n('same')+' same, '+n('refused')+' refused, '+n('skipped')+' skipped. '+a.filter(c=>c.known).map(c=>c.known).join(' '),'packages/metrics/src/grid-cases.ts',JSON.stringify(x.setup??[])+'\n'+found.map(o=>o.name+' — '+o.recipe).join('\n'))
}
for(const x of r.positions){
 const c=grid.cells.filter(k=>k.position===x)
 registry('positions',x,'Test','Place eligible expressions in this context and compare against plain evaluation on the grid world.',c.filter(t=>t.verdict==='same').length+' agreed. '+c.filter(t=>t.verdict==='skipped').length+' skipped. '+c.filter(t=>t.known).map(t=>t.known).join(' '),'packages/metrics/src/grid.ts')
}
for(const [title,recipe,limit] of app){
 const files=get('host-files').filter(x=>x.family===title.slice(0,2))
 add('Systems',title,'Family',recipe,limit,'hosts.md',files.map(f=>f.file).join('\n'))
}
for(const x of host.mcp){
 const command=x.slice(5)
 add('MCP',x,'Host','Validate request shape, dispatch to '+command+' on the chosen session, encode success or failure.','Headers and tool definitions can agree while scheduling and actual IO differ.','packages/cli/src/mcp-protocol.ts • packages/server/src/mcp-protocol.ts')
}
for(const x of extra.gates)add('Local gates',x,'Host','Model the gate as a request on a pinned checkout and toolchain. Record its exit, findings and input digests.','The command must run to supply that evidence. This is an inventory, not a full gate run.','packages/metrics/src/local-gates.ts')
for(const x of api){
 const paths=i.publicJS.filter(q=>q.path.split('/')[0]===x.package&&q.names.includes(x.name)).map(q=>q.path)
 add('JS exports',x.package+' / '+x.name,'Family',x.recipe,x.limit,x.family,paths.join('\n'))
}
for(const x of i.specs){
 const target=api.find(s=>s.name===x.name)
 add('API spec',x.name,'Family',target?.recipe??'Parse a positive integer budget, propagate it to the evaluator and compare metered use to the bound.',target?.limit??'Time needs a clock. Cooperative checks only interrupt at observed boundaries.',x.path+' • '+x.subpath,x.notes)
}
for(const x of atlas){
 const family=i.families.find(v=>v.id===x.family),s=family.sections.find(z=>z.title===x.title)
 add('Atlas',x.title,'Family',x.recipe,x.limit,x.family,'Atlas claims, subject to the listed caveats\n'+s.bullets.join('\n'))
}
for(const x of tasks){
 const src=i.corpus.find(t=>t.id===x.id)
 add('Workloads',x.id,'Test',x.recipe,x.limit,src.path,src.statement)
}
for(const s of extra.specs)add('Lion specs',s.module,'Source',s.description,'Interpret these function bodies as Lion syntax and check each stated obligation against its own assumptions. Extraction and correspondence to emitted code require separate evidence.',s.path,'Target '+s.target+'\nFunctions\n'+s.functions.join('\n')+'\nStated theorems\n'+s.theorems.join('\n'))
const mismatch=(a,b)=>({missing:a.filter(x=>!b.includes(x)),extra:b.filter(x=>!a.includes(x)),duplicates:[...new Set(b.filter((x,k)=>b.indexOf(x)!==k))]})
const inspect=aa=>{
 const checks={}
 for(const [k,v] of Object.entries(category))checks[v]=mismatch(regs[k],aa.filter(o=>o.area===v).map(o=>o.name))
 checks.api=mismatch(Object.entries(i.js).flatMap(([p,ns])=>ns.map(n=>p+' / '+n)),aa.filter(x=>x.area==='JS exports').map(x=>x.name))
 checks.corpus=mismatch(i.corpus.map(x=>x.id),aa.filter(x=>x.area==='Workloads').map(x=>x.name))
 checks.atlas=mismatch(i.families.flatMap(f=>f.sections.map(s=>f.id+'/'+s.title)),aa.filter(x=>x.area==='Atlas').map(x=>x.source+'/'+x.name))
 return checks
}
const checks=inspect(rows),count=o=>Object.values(o).flatMap(v=>Object.values(v)).flat().length
if(count(checks))console.log(Object.entries(checks).filter(([,q])=>Object.values(q).flat().length))
assert.equal(count(checks),0)
const drop=rows.filter(x=>x.area!=='Library'||x.name!=='array/reduce')
const mutation=rows.map(x=>x.name==='array/reduce'&&x.area==='Library'?{...x,name:'array/map'}:x)
assert.equal(count(inspect(drop)),1)
assert.equal(count(inspect(mutation)),2)
assert.equal(app.length,31)
assert.deepEqual(live.specialForms.toSorted(),r.forms.toSorted())
assert.deepEqual(live.stdlibFunctions.map(x=>x.name).sort(),r.functions.toSorted())
assert.deepEqual(live.uiKinds.map(x=>'ui/'+x).sort(),r.ui.filter(x=>x!=='ui/node?').sort())
assert.deepEqual(host.typeSafeBindings.toSorted(),r.typesafe.toSorted())
assert.deepEqual(host.cli,r.cli)
assert.equal(extra.specs.length,live.totalSpecs)
assert.equal(extra.specs.flatMap(s=>s.theorems).length,live.totalTheorems)
const compare={}
for(const [k,observed] of Object.entries({'special-forms':r.forms,stdlib:r.functions,proofs:r.certs,cli:r.cli.map(x=>'lion '+x),ui:[...r.ui,...r.skills],lints:regs.lints,policy:r.policy,examples:r.showcases})){
 const d=mismatch(i.catalog[k],observed)
 compare[k]={onlyInAtlas:d.missing,onlyInRegistry:d.extra,duplicatesRuntime:d.duplicates}
}
const counts=arr=>Object.fromEntries(Object.entries(Object.groupBy(arr,s=>s)).map(([k,v])=>[k,v.length]))
const stats={rev,unmapped:count(checks),controls:{omission:count(inspect(drop)),substitution:count(inspect(mutation))},areas:counts(rows.map(x=>x.area)),primary:counts(rows.filter(x=>['Library','Forms','Symbols'].includes(x.area)).map(x=>x.kind)),compare,unresolvedAtlasPaths:[...new Set(i.families.flatMap(f=>f.paths).filter(x=>!x[1]).map(x=>x[0]))],absentSources:[...new Set(rows.filter(x=>x.source.startsWith('packages/')&&!existsSync(x.source.split(' • ')[0])).map(x=>x.source))],checks}
save('coverage',stats)
save('rows',rows)
console.log(JSON.stringify({unmapped:stats.unmapped,controls:stats.controls,counts:stats.areas,core:stats.primary,missingSources:stats.absentSources}))
console.log(JSON.stringify(compare))
if(existsSync(dir+'template.html'))writeFileSync(dir+'catalog.html',read('template.html').replace('/*ROWS*/',()=>JSON.stringify(rows).replaceAll('<','\\u003c')))
