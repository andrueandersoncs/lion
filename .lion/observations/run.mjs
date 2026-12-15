import {evaluate} from './language.mjs'
const [name="engineering",input,limit="400"]=process.argv.slice(2)
const load=path=>Bun.file(path).json()
const file=name.endsWith(".json")?name:import.meta.dir+"/programs/"+name+".json"
const bindings=input??import.meta.dir+"/inputs/"+name+".json"
console.log(JSON.stringify(evaluate(await load(file),await load(bindings),Number(limit)),null,2))
