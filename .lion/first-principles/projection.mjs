import {loadDatabase,evalLion,snapshot} from "@lionlang/core";
import {MemoryObjectStore, openDistributedStore} from "@lionlang/core/logic";
import {Effect} from "effect";
import {isDeepStrictEqual} from "node:util";
const revs=Bun.spawnSync(["git","log","--format=%h","--","factory/project.json"]).stdout.toString().trim().split("\n").reverse();
const store=openDistributedStore(new MemoryObjectStore());
const q={roles:["query",["register_link","?from","?role","?to"]],items:["query",["project_item","?k","?id","?t","?c","?s","?d"]],links:["query",["project_link","?k","?id","?target","?tid"]]};
const fields=async database=>{const {items,links,roles}=await evalLion(q,{database});return {roles:new Set(roles.map(x=>JSON.stringify([x.from,x.role,x.to]))),items:new Map(items.map(i=>[JSON.stringify([i.k,i.id]),i])),links:new Set(links.map(x=>JSON.stringify([x.k,x.id,x.target,x.tid])))}};
const cache=[];
for(const rev of revs){
const blob=Bun.spawnSync(["git","show",rev+":factory/project.json"],{maxBuffer:5000000}); if (blob.exitCode!==0)throw Error("blob unavailable");
const db=await loadDatabase(JSON.parse(blob.stdout.toString()));
const expected=await fields(db);
const c=await Effect.runPromise(store.commit(db,{branch:"main",meta:{rev}}));
cache.push({rev,expected,c});
console.log("loaded",rev,c.commitId,c.tx);
}
for(const {rev,c,expected} of cache){
try {
const db=await Effect.runPromise(store.commitAsDb(c.commitId));
const actual=await fields(db);
console.log(JSON.stringify({rev,items:actual.items.size,links:actual.links.size,itemsOk:isDeepStrictEqual(actual.items,expected.items),linksOk:isDeepStrictEqual(actual.links,expected.links),roles:actual.roles.size,rolesOk:isDeepStrictEqual(actual.roles,expected.roles),txLog:db.txLog.length}));
}catch(e){throw e}
}
