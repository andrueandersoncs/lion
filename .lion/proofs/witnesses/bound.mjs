// A result can be stable on a small interval while the smallest world
// revealing a relevant fact needs two disjoint reasons simultaneously.
import { deepStrictEqual as equal } from "node:assert/strict";
import { createSession } from "../../../packages/core/src/index.ts";
import { emit } from "./model.mjs";

const result = {
  widths: 0,
  nativeWorlds: 0,
  nativeErrors: 0,
  boundErrors: 0,
  sharpWidths: 0,
  smallerBoundFails: false,
  distinctLabelErrors: 0,
};
const records = [];
for (const d of [1, 2, 3, 4]) {
  const size = 2 * d;
  const atoms = Array.from({ length: size }, (_, i) => ["item", i]);
  const a = ["and", ...atoms.slice(0, d)],
    b = ["and", ...atoms.slice(d)];
  const read = {
    merged: ["cond", [a, true], [b, false], ["else", true]],
    named: ["cond", [a, "first"], [b, "second"], ["else", "neither"]],
  };
  const worlds = Array.from({ length: 2 ** size }, (_, i) => i);
  const card = (w) => atoms.filter((_, i) => w & (1 << i)).length;
  const mask = (1 << d) - 1;
  const answers = worlds.map((w) => {
    const db = createSession();
    const obs = db.evalSync([
      "begin",
      ["relation", "item", ["id"]],
      ...atoms.filter((_, i) => w & (1 << i)).map((f) => ["fact", f]),
      read,
    ]);
    const hasA = (w & mask) === mask,
      hasB = w >> d === mask;
    const label = hasA ? "first" : hasB ? "second" : "neither";
    if (obs.merged !== (hasA || !hasB) || obs.named !== label) {
      result.nativeErrors++;
    }
    result.nativeWorlds++;
    return obs;
  });
  // Check the interval premise independently, including each intermediate state.
  for (const w of worlds) {
    const stable =
      answers[w].named === "first"
        ? mask
        : answers[w].named === "second"
          ? mask << d
          : 0;
    equal(stable & w, stable);
    for (const t of worlds) {
      if ((stable & t) === stable && (w & t) === t) {
        equal(answers[t], answers[w]);
      }
    }
  }
  const widths = (mode) =>
    atoms.map((_, i) =>
      Math.min(
        ...worlds
          .filter((w) => answers[w][mode] !== answers[w & ~(1 << i)][mode])
          .map(card)
      )
    );
  const merged = widths("merged"),
    named = widths("named");
  if (merged.some((n) => n > 2 * d)) {
    result.boundErrors++;
  }
  if (merged.slice(0, d).every((n) => n === 2 * d)) {
    result.sharpWidths++;
  }
  if (merged.some((n) => n > d)) {
    result.smallerBoundFails = true;
  }
  if (named.some((n) => n !== d)) {
    result.distinctLabelErrors++;
  }
  result.widths++;
  records.push({ d, merged, named });
}
emit(result);
emit(records);
