import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { approvals } from "./approval.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const example = JSON.parse(
  readFileSync("packages/examples/approval-tasks.json", "utf8")
);
const find = example[6][2][2][1][2];
const observation = { rows: ["query", find[2]], values: find };
const games = [...approvals()];

function indices(g, rows) {
  return rows
    .map(({ task, person }) =>
      g.tuples.findIndex(([t, p]) => task === t && person === p)
    )
    .sort((a, b) => a - b);
}

function audit(g) {
  invariant.deepEqual(find, ["find", g.view[g.column + 1], g.view]);
  invariant.deepEqual(
    g.actions.map((x) => x.cost),
    [1, 2, 3, 4]
  );
  invariant.equal(g.worlds.length, 16);
  const seen = new Map();
  for (const [mask, world] of g.worlds.entries()) {
    const subset = [0, 1, 2, 3].filter((i) => (mask & (1 << i)) !== 0);
    invariant.deepEqual(world.indices, subset);
    const { rows, values } = evalLionSync([
      ...g.program,
      ...subset.map((i) => g.actions[i].edit),
      observation,
    ]);
    const active = indices(g, rows);
    invariant.deepEqual(active, world.active);
    // Observe actual find ordering and repeated names. Do not sort this output.
    invariant.deepEqual(values, world.values);
    const cost = subset.reduce((n, i) => n + i + 1, 0);
    const key = values.filter((x) => x === "Ana").length;
    if (mask === 0) {
      invariant.deepEqual(g.expected.before, values);
      invariant.equal(g.selection, active.find((i) => i === 0 || i === 2) ?? 0);
    }
    seen.set(mask, { cost, active, ana: key, bo: values.length - key });
  }
  const sorted = [...seen.values()].sort((a, b) => a.cost - b.cost);
  const minimum = (f) => sorted.find(f)?.cost ?? null;
  const bo = seen.get(0).bo;
  invariant.equal(
    g.expected.remove,
    minimum((x) => !x.active.includes(g.selection))
  );
  invariant.equal(
    g.expected.absent,
    minimum((x) => x.ana === 0)
  );
  invariant.equal(
    g.expected.single,
    minimum((x) => x.ana === 1)
  );
  invariant.equal(
    g.expected.protect,
    minimum((x) => x.ana === 0 && x.bo === bo)
  );
}

// Direct executable census precedes the generated hypothetical checks.
beforeAll(() => {
  invariant.equal(games.length, 144);
  invariant.equal(
    new Set(games.map((g) => JSON.stringify(g.program))).size,
    144
  );
  invariant.ok(
    games.some(
      (g) => JSON.stringify(g.program) === JSON.stringify(example.slice(0, 6))
    )
  );
  for (const g of games) {
    audit(g);
  }
}, 60_000);

it.prop(
  "the same edits in a temporary scope permit new witnesses and leave the original projection intact",
  { i: int(143), m: int(14), reverse: Schema.Boolean },
  ({ i, m, reverse }) => {
    const g = games[i];
    const world = g.worlds[m + 1];
    const edits = world.indices.map((k) => g.actions[k].edit);
    if (reverse) {
      edits.reverse();
    }
    const { changed, restored } = evalLionSync([
      ...g.program,
      { changed: ["assuming", ...edits, observation], restored: observation },
    ]);
    expect(changed.values).toEqual(world.values);
    expect(indices(g, changed.rows)).toEqual(world.active);
    expect(restored.values).toEqual(g.expected.before);
    expect(indices(g, restored.rows)).toEqual(g.worlds[0].active);
  },
  options
);

const doubled = games.filter(
  ({ expected }) => expected.before.filter((v) => v === "Ana").length === 2
);
const protectedCases = games.filter(
  ({ expected }) => expected.protect !== expected.absent
);
it.prop(
  "one witness, a name, and preservation constrain different outcomes even on the approval example schema",
  { i: int(143) },
  ({ i }) => {
    const d = doubled[i % doubled.length];
    expect(d.expected.remove).toBeLessThan(d.expected.absent);
    const p = protectedCases[i % protectedCases.length];
    expect(p.expected.protect).toBeGreaterThan(p.expected.absent);
    const g = games[i];
    expect(g.expected.single).not.toBeNull();
    expect(g.expected.single === 0).toBe(
      g.expected.before.filter((v) => v === "Ana").length === 1
    );
  },
  options
);
