import {loadDatabase,evalLion,safeStdlib} from "@lionlang/core"
import {lionProgramJsonSchema} from "@lionlang/core/logic"
const source=await Bun.file("packages/core/src/logic/tests/json-schema.test.ts").text()
const check=source.slice(source.indexOf("const matchesJsonSchema ="),source.indexOf("const smallPos ="))
const match = Function(new Bun.Transpiler({loader:"ts"}).transformSync(check)+"\nreturn matchesJsonSchema")()
const database=await loadDatabase(["relation","r",["id"]])
const read=["find","?x",["r","?x"]], add=["fact",["r","a"]], yes=["assuming",add,read], bad=["assuming",true,read]
for(const mode of ["query","full"]){
 const s=lionProgramJsonSchema({database,mode,functions:Object.keys(safeStdlib)})
 console.log(JSON.stringify({mode,add_read_yes_bad:[add,read,yes,bad].map(v=>match(v,s,s.$defs))}))
}
for(const p of [read,yes,read,bad])try{console.log(JSON.stringify({p,result:await evalLion(p,{database})}))}catch(e){console.log(String(e).slice(0,200))}
