import {execFileSync} from "node:child_process"
import {readFileSync,writeFileSync} from "node:fs"
import {createHash} from "node:crypto"
const groups={
cli:{"C2":/^(?:ingest|bundle|fmt|db-diff|holes|worker|duckbox|profiler|span)/,"C3":/^(?:mcp)/,"C4":/^dis-command/,"C1":/./},
server:{"C3":/^mcp/,"C4":/^(?:distributed|projections|remote-replica)/,"C5":/./},
contracts:{"C6":/./},arch:{"U3":/^ui-/,"C7":/./},
"typesafe-ai":{"A1":/^shadow/,"A2":/./},
ui:{"U2":/^(?:dom|vdom|lower|ssr|html|render-rich|compile|styles|live-shell|session|browser|viewport)/,"U3":/^(?:verify|oracle|craft|skills)/,"U4":/^(?:arch|geometry|graph|proof|hole|why)/,"U5":/^(?:dynamic|artifact|share|static|worker|search|duckbox|pagination)/,"U1":/./},
repl:{"E3":/^(?:dis-|use-live|live-server|worker-|editor.worker)/,"E2":/^(?:planner|explain|dynamic|graph|semantic|jev|proof|typed-hole|moldable|ontology)/,"E1":/./},
"site-runtime":{"D1":/./},
metrics:{"M1":/^(?:extract|lion-compiler|spec-|realize-imports)/,"M2":/^(?:policy|component|grammar|vocabulary|cli-surface|unused|tsdown|lockfile|bundled|api-spec|variants|quality|message)/,"M3":/^(?:audit|decision|discovery|knowledge|agent-|context)/,"M4":/^(?:oracle|mutat|acceptance|diff-mutator|capability|grid|pairs|planning-grid|compare|bwc|doc-programs|historical-replay|consumer)/,"M5":/^(?:measure|surface|scale|bench|dis-|workloads|paired|scoreboard|profiler|proof-envelope|release)/,"M6":/./},
factory:{"F1":/^(?:ofs|yaml)/,"F2":/^(?:runtime|reconcile|scheduler|worker-clock|acp-client|harness|factory-exec|factory-orchestrator|verified-merge|factory-gate|factory-types)/,"F3":/^(?:discov|intent|codex|plan|deployment)/,"F4":/^(?:studio|project|factory-ui|inspector)/,"F5":/^(?:acceptance|bench|improvement|judgment|engineering|evidence|scorers|factory-metrics|scout|factory-prompts)/,"F6":/./},
examples:{"X1":/./}}
const files=execFileSync("git",["ls-files","-z"],{encoding:"utf8"}).split("\0")
const rows=[]
for(const file of files){
 let group
 if(/^clients\/python\/lion_client\/.*\.py$/.test(file))group="C5"
 else {
 const m=/^packages\/([^/]+)\/(.+)$/.exec(file)
 if(!m||!groups[m[1]])continue
 const [_,pkg,p]=m
 if(/(?:^|\/)tests?\/|\.test\.|\.d\.ts$/.test(p))continue
 if(!(/^src\/.*\.(?:ts|json|mjs|css)$/.test(p)||(/^[^/]+\.(?:ts|mjs)$/.test(p)&&!p.endsWith(".config.ts"))||(pkg==="examples"&&/^[^/]+\.json$/.test(p)&&!["package.json","tsconfig.json"].includes(p))))continue
 const short=p.replace(/^src\/(?:editor\/|lion\/)?/,"")
 group=Object.entries(groups[pkg]).find(([,r])=>r.test(short))[0]
 }
 rows.push({family:group,file,sha256:createHash("sha256").update(readFileSync(file)).digest("hex")})
}
const keys=Object.keys(Object.groupBy(rows,x=>x.family)).sort()
console.log({files:rows.length,groups:keys.length,byFamily:Object.fromEntries(keys.map(x=>[x,rows.filter(row=>row.family===x).length]))})
writeFileSync(import.meta.dir+"/host-files.json",JSON.stringify(rows,null,2)+"\n")
