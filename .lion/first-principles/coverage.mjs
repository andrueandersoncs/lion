import {execFileSync} from "node:child_process"
const git=(...a)=>execFileSync("git",a,{encoding:"utf8"}).trim()
const files=git("ls-files").split("\n")
const counts=xs=>Object.fromEntries(Object.entries(Object.groupBy(xs,x=>x)).map(([k,v])=>[k,v.length]))
const src=files.filter(p=>/^packages\/[^/]+\/src\/.*\.(ts|tsx|mjs)$/.test(p)&&!/(\.test\.|\/tests?\/|\.d\.ts$)/.test(p))
const entries=(await Bun.file("policy/spec-targets.json").json()).entries
const markers=[]
for(const f of src) if(/^\/\/ Generated from specs\//m.test(await Bun.file(f).text())) markers.push(f)
console.log("HEAD",git("rev-parse","HEAD"))
console.log("packages",files.filter(p=>/^packages\/[^/]+\/package.json$/.test(p)).length,"indexed files",files.length)
console.log("Non-test under src",src.length,JSON.stringify(counts(src.map(x=>x.split("/")[1]))))
console.log("Manifest",entries.length,"header matches",markers.length,"manifest outside src selection",entries.map(x=>x.target).filter(f=>!src.includes(f)))
console.log("by package",JSON.stringify(counts(entries.map(x=>x.target.split("/")[1]))))
console.log("Manifest target w/o marker",entries.filter(x=>!markers.includes(x.target)).length,"unlisted",markers.filter(f=>!entries.some(x=>x.target===f)).length)
console.log("Separate client roots",JSON.stringify(counts(files.filter(f=>f.startsWith("clients/")).map(x=>x.split("/")[1]))))
console.log("First introductions from Git by path, ignores earlier renames")
for(const f of ["packages/core/src/logic/weights.ts","packages/core/src/logic/proof.ts","packages/core/src/logic/watch.ts","packages/core/src/logic/prolly.ts","packages/core/src/logic/datomic.ts","packages/core/src/logic/reference.ts","packages/core/src/logic/distributed-ops.ts","packages/core/src/evaluation/incomplete.ts","packages/core/src/evaluation/incomplete-logic-analysis.ts","packages/core/src/modules/planning/world.ts","packages/ui/src/why-answers.ts","packages/factory/src/project.ts","packages/contracts/src/contracts-diff.ts","packages/server/src/mcp-core.ts","packages/metrics/src/grid.ts","specs/lion-compiler.lion.json"]){
 console.log(f,git("log","--format=%as %h %s","--diff-filter=A","--",f).split("\n").at(-1))
}
