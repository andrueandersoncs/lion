import {
  Families,
  supported,
} from "../../../packages/core/src/modules/planning/families.ts";
import { derive } from "./closure.mjs";
import { ground } from "./ground.mjs";

export function lift(p, db, probe, charge) {
  const { atoms, rules, initial, goals, guards, protectedRows, bits, costs } =
    ground(p, db, probe);
  const d = new Families(charge);
  d.zero = 0;
  d.one = 1;
  const base = new Array(atoms).fill(0);
  for (let i = 0; i < bits.length; i++) {
    base[i] = d.branch(i, 0, 1);
  }
  for (const id of initial) {
    base[id] = 1;
  }
  const { lo, hi } = derive(rules, base, d);
  supported(lo.every((v, i) => v === hi[i]));
  const read = (i) => (i < 0 ? d.not(lo[~i]) : lo[i]);
  let safe = 1;
  for (const lit of [...guards, ...goals.slice(1)]) {
    safe = d.and(safe, read(lit));
  }
  const empty = new Set();
  for (const i of protectedRows) {
    const column = lo[i];
    safe = d.and(safe, d.contains(column, empty) ? column : d.not(column));
  }
  supported(d.contains(safe, empty));
  return {
    model: { d, safe, goal: read(goals[0]), bits, costs },
    atoms,
    clauses: rules.length,
  };
}
export const lineage = (runtime, p, db, probe) =>
  lift(p, db, probe, runtime.charge).model;
