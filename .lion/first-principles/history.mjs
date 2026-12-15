import {MemoryJournalStore,openJournal,evalLion,safeStdlib} from "@lionlang/core";
import {Effect} from "effect";
for(const retainHistory of [true,false]){ console.log('retain',retainHistory);const run=Effect.runPromise,s=new MemoryJournalStore(),j=await run(openJournal(s,safeStdlib)), show=async(label)=>console.log(JSON.stringify({label,journal:j.revision,db:j.database.revision,tx:j.database.nextTxId-1,root:await run(j.merkleRoot())}));
const q=["find","?v",["links","?v"]], temporal=["db/as-of",1,["lambda",[],q]];
await run(j.commit(["begin",["relation","items",["name"]],["relation","links",["name"]],["fact",["items","A"]]]));await show("r1");
await run(j.commit(["rule",["links","?v"],["items","?v"]]));await show("r2");
await run(j.commit(["begin",["retract",["items","A"]],["fact",["items","B"]]]));await show("r3");
await run(j.commit(7,{idempotencyKey:"receipt"}));await show("r4");
const report=async (journal)=>console.log(JSON.stringify({asOf1: await run(journal.read(temporal)),checkout1: await evalLion(q,{database: await run(journal.checkout(1))}),latest: await run(journal.read(q))}));
await report(j);await run(j.compact({retainHistory}));await report(await run(openJournal(s,safeStdlib)));}
