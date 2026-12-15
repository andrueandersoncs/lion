import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {LOCAL_GATES} from '../../packages/metrics/src/local-gates.ts'
const read=f=>readFileSync(f,'utf8')
const paths=execFileSync("git",["ls-files","specs/*.lion.json"],{encoding:"utf8"}).trim().split("\n")
const rules=read('packages/core/src/analysis/lint.ts').split('export const lintProgram =')[1].split('export const extractHoles')[0]
const lints=[...rules.matchAll(/\["([a-z]+_[a-z_]+)", "\?p?"|\["(join_fanout)", "\?at"/g)].map(x=>x[1]??x[2])
const gates=LOCAL_GATES.map(g=>"bun "+g.join(" "))
const specs=paths.map(path=>{const s=JSON.parse(read(path));return {path,target:s.target,module:s.module,description:s.description,functions:s.functions?.map(x=>x.name)??[],theorems:s.theorems?.map(x=>x.name)??[]}})
console.log({lints,gates:gates.length,specs:specs.length,functions:specs.flatMap(s=>s.functions).length,theorems:specs.flatMap(s=>s.theorems).length})
await Bun.write(import.meta.dir+"/expand.json",JSON.stringify({specs,gates,lints},null,2))
