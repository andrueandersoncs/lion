/**
 * Snapshots write a logic database out as a Lion program (`relation`, `schema`, `define`, `rule`, `fact`, `invariant`) that rebuilds it.
 */

import { Effect } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";

export {
  databaseSnapshotParts,
  type FormatLionProgramOptions,
  formatLionProgram,
  formatSnapshot,
  type SnapshotOptions,
  saveDatabase,
  snapshotWriter,
} from "@/logic/snapshot-write";

/** Evaluates a snapshot, or any Lion program, into a new database. */
export const loadDatabase = (
  program: unknown,
  environment: Record<string, unknown>
): ReturnType<typeof run> extends Effect.Effect<unknown, infer E, infer R>
  ? Effect.Effect<LogicDatabase, E, R>
  : never => {
  const database = new LogicDatabase();
  return Effect.map(run(program, environment, { database }), () => database);
};
