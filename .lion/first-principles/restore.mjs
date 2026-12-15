import {loadDatabase,evalLion} from "@lionlang/core";
import {MemoryObjectStore, openDistributedStore} from "@lionlang/core/logic";
import {Effect} from "effect";
import {isDeepStrictEqual} from "node:util";
import {strict as assert} from "node:assert";
const revisions=Bun.spawnSync(["git","log","--format=%H","--","factory/project.json"]);
assert.equal(revisions.exitCode,0);
const revs=revisions.stdout.toString().trim().split("\n").reverse();
assert.equal(revs.length,5);
const store=openDistributedStore(new MemoryObjectStore());
const q={items:["query",["project_item","?k","?id","?t","?c","?s","?d"]],links:["query",["project_link","?k","?id","?target","?tid"]]};
const fields=async database=>{
  const {items,links}=await evalLion(q,{database});
  const rows=new Map(items.map(i=>[JSON.stringify([i.k,i.id]),i]));
  const edges=new Set(links.map(x=>JSON.stringify([x.k,x.id,x.target,x.tid])));
  assert.equal(rows.size,items.length);
  assert.equal(edges.size,links.length);
  const base=new Map(Array.from(database.facts,([k,v])=>[k,new Set(v.values())]));
  return {rows,edges,base};
};
const cache=[];
for(const rev of revs){
  const blob=Bun.spawnSync(["git","show",rev+":factory/project.json"],{maxBuffer:5000000});
  assert.equal(blob.exitCode,0);
  const db=await loadDatabase(JSON.parse(blob.stdout.toString()));
  const expected=await fields(db);
  const c=await Effect.runPromise(store.commit(db,{branch:"main",meta:{rev}}));
  cache.push({rev,expected,c,originalLog:db.txLog.length});
}
let prev;
for(const {rev,c,expected,originalLog} of cache){
  const db=await Effect.runPromise(store.commitAsDb(c.commitId));
  const actual=await fields(db);
  const total=Array.from(actual.base.values()).reduce((n,s)=>n+s.size,0);
  const same=(field)=>isDeepStrictEqual(actual[field],expected[field]);
  const output={rev,items:actual.rows.size,links:actual.edges.size,baseFacts:total,itemsOk:same("rows"),linksOk:same("edges"),baseOk:same("base"),originalLog,restoredLog:db.txLog.length};
  if(prev){
    output.sameProjectViews=isDeepStrictEqual(prev.rows,actual.rows)&&isDeepStrictEqual(prev.edges,actual.edges);
    output.sameBaseFacts=isDeepStrictEqual(prev.base,actual.base);
  }
  console.log(JSON.stringify(output));
  assert(output.itemsOk&&output.linksOk&&output.baseOk);
  prev=actual;
}
