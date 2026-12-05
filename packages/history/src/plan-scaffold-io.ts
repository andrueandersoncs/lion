// Generated from specs/history/plan-scaffold-io.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zero-dependency filesystem writer for `bun run history new-note <topic>` plan scaffolds (note, starter probe, and optional `policy/friction/<topic>.json`).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface PlanScaffoldFilesInput {
  readonly friction?: readonly unknown[] | undefined;
  readonly note: unknown;
  readonly probes: readonly unknown[];
  readonly topic: string;
}

export const writePlanScaffoldFiles = (repository: string, scaffold: PlanScaffoldFilesInput, cheatsheet: string): { readonly ok: boolean; readonly text: string } => {
  const __d0 = scaffold;
  const friction = __d0.friction;
  const note = __d0.note;
  const probes = __d0.probes;
  const topic = __d0.topic;
  const notesDir = join(repository, "history", "notes");
  const probesDir = join(repository, "history", "research", "probes");
  const frictionDir = join(repository, "policy", "friction");
  const notePath = join(notesDir, `${topic}.json`);
  const probePath = join(probesDir, `${topic}.json`);
  const frictionPath = join(frictionDir, `${topic}.json`);
  if (existsSync(notePath)) {
    {
      return { "ok": false, "text": `Refusing to overwrite existing plan note: ${notePath}` };
    }
  }
  if (existsSync(probePath)) {
    {
      return { "ok": false, "text": `Refusing to overwrite existing probe file: ${probePath}` };
    }
  }
  if ((friction !== undefined) && existsSync(frictionPath)) {
    {
      return { "ok": false, "text": `Refusing to overwrite existing friction ledger: ${frictionPath}` };
    }
  }
  mkdirSync(notesDir, { "recursive": true });
  mkdirSync(probesDir, { "recursive": true });
  writeFileSync(notePath, `${JSON.stringify(note, null, 2)}\n`, "utf8");
  writeFileSync(probePath, `${JSON.stringify(probes, null, 2)}\n`, "utf8");
  const created = [`Created history/notes/${topic}.json`, `Created history/research/probes/${topic}.json`];
  if (friction !== undefined) {
    {
      mkdirSync(frictionDir, { "recursive": true });
      writeFileSync(frictionPath, `${JSON.stringify(friction, null, 2)}\n`, "utf8");
      created.push(`Created policy/friction/${topic}.json`);
    }
  }
  return { "ok": true, "text": ([...(created), `Next: bun run history plan ${topic}`, cheatsheet]).join("\n") };
};
