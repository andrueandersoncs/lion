// Secondary instrumented runs only. Record which module requested a database
// while a question was being built. Check the same outputs without this tap.

import { strictEqual } from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
export function tap(temp) {
  for (const name of ["db", "planning/native", "proof"]) {
    const p = `${temp}/src/modules/${name}.ts`;
    let s = readFileSync(p, "utf8");
    const method = 'import { LionDatabaseService } from "@/services/database";';
    strictEqual(s.split(method).length, 2);
    s = s
      .replace(method, "")
      .replaceAll(
        "Effect.provideService(LionDatabaseService, view)",
        "Effect.provideService(BaseDatabase, view)"
      );
    if (name === "db") {
      s = s.replace(
        "(db) => [...db.txLog]",
        "(db) => { globalThis.observeHistory?.(db); return [...db.txLog] }"
      );
    }
    writeFileSync(
      p,
      `import { LionDatabaseService as BaseDatabase } from "@/services/database";
import { isWriting as composing } from "@/evaluation/asking";
const LionDatabaseService=Effect.flatMap(composing,writing=>Effect.map(BaseDatabase,db=>{
 const phase=globalThis.readerPhase??={};
 const k="${name}"+(writing?" composing":" reading");
 phase[k]=(phase[k]??0)+1;
 return db;
}));
${s}`
    );
  }
}
