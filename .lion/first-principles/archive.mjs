import {loadDatabase,evalLion} from "@lionlang/core";
import {isDeepStrictEqual} from "node:util";
const revs=Bun.spawnSync(["git","log","--format=%h","--","factory/project.json"]).stdout.toString().trim().split("\n").reverse();
let prev;
const key=x=>JSON.stringify([x.k,x.id]); const link=x=>JSON.stringify([x.k,x.id,x.target,x.tid]);const uniq=(a,b)=>Array.from(a).filter(v=>!b.has(v));
for(const rev of revs){
const blob=Bun.spawnSync(["git","show",rev+":factory/project.json"],{maxBuffer:5000000}); if (blob.exitCode!==0)throw Error("blob unavailable");
const db=await loadDatabase(JSON.parse(blob.stdout.toString()));
const {items,links}=await evalLion({items:["query",["project_item","?k","?id","?t","?c","?s","?d"]],links:["query",["project_link","?k","?id","?target","?tid"]]},{database:db});
const m=new Map(items.map(i=>[key(i),i])),l=new Set(links.map(link));
if(m.size!==items.length||l.size!==links.length)throw Error("duplicate identity");
const output={rev,items:m.size,links:l.size,txLog:db.txLog.length};
if(prev){
const changed=Array.from(prev.m).filter(([k,v])=>m.has(k)&&!isDeepStrictEqual(m.get(k),v)).map(([k])=>k);
const lost=uniq(prev.l,l),gained=uniq(l,prev.l);
Object.assign(output,{itemsAdded:uniq(m.keys(),prev.m).length,itemsRemoved:uniq(prev.m.keys(),m).length,itemsChanged:changed.length,linksAdded:gained.length,linksRemoved:lost.length,removedExample:lost[0],addedExample:gained[0]});
const example=changed.find(x=>x.includes("DEC-PROTOCOL-003"))??changed[0];
if(example)output.example=[example,prev.m.get(example).s.slice(0,200),m.get(example).s.slice(0,200)];
}
console.log(JSON.stringify(output));
prev={m,l};
}
