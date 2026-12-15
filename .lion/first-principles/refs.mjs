import {Effect} from "effect";
import {loadDatabase, resolveCrossDbRef} from "@lionlang/core";
import {MemoryObjectStore, openDistributedStore} from "@lionlang/core/logic";
const database=await loadDatabase(["begin",["relation","items",["id","v"],{key:"id"}],["fact",["items","A","current"]]]);
const store=openDistributedStore(new MemoryObjectStore());
const commit=await Effect.runPromise(store.commit(database,{branch:"main"}));
console.log(JSON.stringify({tx:commit.tx,before:database.txLog.length,materialized:(await Effect.runPromise(store.commitAsDb(commit.commitId))).txLog.length}));
for(const [kind,entry] of [["database",{database}],["store",{store}]]){
for(const selector of ["","?tx=1","?commit=unknown","?branch=unknown","?commit="+commit.commitId,"?commit="+commit.commitId+"&tx=1"]){
 const uri="lion://project/items/A"+selector;
 try{console.log(kind,selector,JSON.stringify((await Effect.runPromise(resolveCrossDbRef(uri,{project:entry}))).rows))}
 catch(e){console.log(kind,selector,e.message)}
}}
