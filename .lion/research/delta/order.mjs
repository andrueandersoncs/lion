import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { assuming, createDatabase, evalLion, query } from "@lionlang/core";
import { matrix } from "./oracle.mjs";
import { schedule } from "./project.mjs";

const pair = ["pair", "?x", "?z"];
const schema = [
  ["relation", "edge", ["x", "y"]],
  ["relation", "pair", ["x", "z"]],
  ["rule", pair, ["edge", "?x", "?y"], ["edge", "?y", "?z"]],
];
const graphs = Array.from({ length: 16 }, (_, i) => matrix(2, i));
const rows = (list) => list.map(({ x, z }) => [x, z]);
const forms = (edits) => edits.map(([op, row]) => [op, ["edge", ...row]]);
const build = async (edge) => {
  const database = createDatabase();
  await evalLion(
    ["begin", ...schema, ...edge.map((row) => ["fact", ["edge", ...row]])],
    { database }
  );
  return database;
};
const sameMembers = (a, b) => invariant.deepEqual(a.toSorted(), b.toSorted());
const length = (x) => x.start.length + x.edits.length;
export async function order() {
  const misses = {},
    examples = {};
  let cases = 0,
    differences = 0,
    history = 0;
  function check(label, actual, predicted, input) {
    sameMembers(actual, predicted);
    misses[label] ??= 0;
    if (!same(actual, predicted)) {
      misses[label]++;
      if (!examples[label] || length(input) < length(examples[label])) {
        examples[label] = { ...input, predicted, actual };
      }
    }
  }
  for (const [a, start] of graphs.entries()) {
    for (const [b] of graphs.entries()) {
      if (a === b) {
        continue;
      }
      const edits = graphs[15].flatMap((row, i) =>
        (a ^ b) & (1 << i) ? [[b & (1 << i) ? "fact" : "retract", row]] : []
      );
      const arg = { start, edits };
      const db = await build(start);
      const initial = await query(db, pair);
      const changes = forms(edits);
      const preview = rows(await assuming(db, changes, ["query", pair]));
      invariant.deepEqual(await query(db, pair), initial);
      await evalLion(["begin", ...changes], { database: db });
      const after = rows(await query(db, pair));
      const pred = schedule(start, edits);
      const fresh = rows(await query(await build(pred.edge), pair));
      cases++;
      differences += Number(!same(preview, after));
      history += Number(!same(after, fresh));
      check("initial", rows(initial), pred.initial, arg);
      check("preview", preview, pred.preview, arg);
      check("sequential", after, pred.sequential, arg);
      check("bulk", after, pred.bulk, arg);
      check("fresh", fresh, pred.preview, arg);
      check("same", after, preview, arg);
    }
  }
  return { cases, differences, history, misses, examples };
}
if (import.meta.main) {
  console.log(JSON.stringify(await order()));
}

// Replay a longer generated history, with arbitrary insert and retract
// order, including repeated deletion and reinsertion of the same key.
export async function sequence(n, actions) {
  const edge = [];
  const db = await build(edge);
  let result = await query(db, pair);
  const edits = [];
  for (const i of actions) {
    const row = [Math.floor(i / n), i % n];
    const at = edge.findIndex(([u, v]) => u === row[0] && v === row[1]);
    const op = at < 0 ? "fact" : "retract";
    if (at < 0) {
      edge.push(row);
    } else {
      edge.splice(at, 1);
    }
    const single = [[op, row]];
    edits.push(...single);
    const predicted = schedule([], edits);
    const changes = forms(single);
    const preview = rows(await assuming(db, changes, ["query", pair]));
    invariant.deepEqual(preview, predicted.preview);
    invariant.deepEqual(await query(db, pair), result);
    await evalLion(changes[0], { database: db });
    result = await query(db, pair);
    invariant.deepEqual(rows(result), predicted.sequential);
  }
}
