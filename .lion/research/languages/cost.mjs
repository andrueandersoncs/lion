import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { typescript } from "../match/census.mjs";
import { games } from "../strategy/oracle.mjs";
import { solve } from "./language.mjs";

// A dense serialized row for the binary suite carries an answer bitmap and
// two commands. Each command has one presence bit and two fixed-width targets.
// Count the starting state for every supported question on both sides.
// A second comparison uses one tag per command plus targets only when live.
function measure(roots, rows) {
  const count = rows.length;
  const width = Math.ceil(Math.log2(count));
  const refs = rows.flatMap((row) =>
    row.calls.flatMap((pair) => pair ?? [])
  ).length;
  const fixed = count * (rows[0].returns.length + 2);
  return {
    count,
    dense: fixed + (4 * count + roots.length) * width,
    sparse: fixed + (refs + roots.length) * width,
  };
}
const blank = () => ({ count: 0, dense: 0, sparse: 0 });
function add(total, row) {
  for (const key of Object.keys(total)) {
    total[key] += row[key];
  }
}

export function costs() {
  const joint = blank(),
    apart = blank();
  let top = 0,
    bottom = 0,
    other = 0,
    both = 0;
  let denseSmaller = 0,
    sparseSmaller = 0;
  for (const game of games()) {
    const { ids, table } = solve(game);
    const full = measure(ids, table);
    add(joint, full);
    const separate = blank();
    const sides = [ids.slice(0, 4), ids.slice(4)].map((xs) => new Set(xs));
    for (const [i, side] of sides.entries()) {
      const rows = Array.from(side, (i) => table[i]);
      invariant.ok(
        rows.every((row) =>
          row.calls.every(
            (pair) => pair === null || pair.every((j) => side.has(j))
          )
        )
      );
      add(separate, measure(ids.slice(4 * i, 4 * i + 4), rows));
    }
    add(apart, separate);
    denseSmaller += Number(full.dense < separate.dense);
    sparseSmaller += Number(full.sparse < separate.sparse);
    // A common always-yes row is forced by the two empty starting beliefs.
    // A common always-no row has no leaves and no productive commands.
    invariant.equal(ids[0], ids[4]);
    let extra = 0;
    for (const id of sides[0]) {
      if (!sides[1].has(id)) {
        continue;
      }
      const row = table[id];
      if (id === ids[0]) {
        top++;
      } else if (
        row.returns.every((v) => !v) &&
        row.calls.every((v) => v === null)
      ) {
        bottom++;
      } else {
        other++;
        extra++;
      }
    }
    both += Number(extra > 0);
  }

  invariant.equal(apart.count - joint.count, top + bottom + other);
  return {
    joint,
    apart,
    top,
    bottom,
    other,
    both,
    denseSmaller,
    sparseSmaller,
  };
}
function source(paths) {
  const texts = Object.fromEntries(
    paths.map((k) => [k, readFileSync(new URL(k, import.meta.url), "utf8")])
  );
  const c = typescript(texts);
  return {
    nodes: c.raw.nodes,
    sites: c.total,
    bytes: Object.values(texts).reduce((n, s) => n + Buffer.byteLength(s), 0),
  };
}
export function implementation() {
  return {
    calculus: source(["language.mjs"]),
    ordered: source(["ordered.mjs"]),
    validation: source(["../strategy/game.mjs"]),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify({ cost: costs(), code: implementation() }));
}
