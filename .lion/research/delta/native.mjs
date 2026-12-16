// GF.DELTA. Only the projected pair relation is compared to the callback.
// Its contract is a distinct lexicographic array. Keep native multiplicities
// visible while sorting query and delta rows. The separate history checks
// below compare entire selected why trees, including ordered premises.
import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import {
  assuming,
  createDatabase,
  evalLion,
  query,
  why,
  zsetDelta,
} from "@lionlang/core";

const edge = ["relation", "edge", ["x", "y"]];
const pair = ["pair", "?x", "?z"];
const join = ["rule", pair, ["edge", "?x", "?y"], ["edge", "?y", "?z"]];
const schema = [edge, ["relation", "pair", ["x", "z"]], join];
const tuples = [
  [0, 0],
  [0, 1],
  [1, 0],
  [1, 1],
];
const graphs = Array.from({ length: 16 }, (_, mask) =>
  tuples.filter((_, i) => mask & (1 << i))
);
const order = ([x, z], [u, v]) => x - u || z - v;
const sorted = (rows) => rows.map(({ x, z }) => [x, z]).sort(order);
const edits = (before, after) =>
  tuples.flatMap((row) => {
    const was = before.includes(row);
    return was === after.includes(row)
      ? []
      : [[was ? "retract" : "fact", ["edge", ...row]]];
  });
const apply = (database, forms) => evalLion(["begin", ...forms], { database });

async function load(forms) {
  const db = createDatabase();
  await apply(db, forms);
  return db;
}

// Independent finite existential check, retaining canonical tuple references.
const square = (edges) =>
  tuples.filter(([x, z]) =>
    [0, 1].some(
      (y) =>
        edges.includes(tuples[2 * x + y]) && edges.includes(tuples[2 * y + z])
    )
  );
function checkPairs(pairs) {
  for (const edges of graphs) {
    invariant.deepEqual(
      pairs(structuredClone(edges)),
      square(edges),
      JSON.stringify(edges)
    );
  }
}

async function transitions() {
  let deltas = 0,
    commits = 0,
    previewOrderDifferences = 0;
  for (const from of graphs) {
    for (const to of graphs) {
      const db = await load([...schema, ...edits([], from)]);
      const before = await query(db, pair);
      const expected = square(to);
      invariant.deepEqual(sorted(before), square(from));
      const changes = edits(from, to);
      const { entries } = await zsetDelta(db, changes);
      const weights = tuples.map((row) => [
        ...row,
        Number(expected.includes(row)) - Number(square(from).includes(row)),
      ]);
      invariant.deepEqual(
        entries
          .filter((e) => e.relation === "pair")
          .map((e) => [...e.tuple, e.weight])
          .sort(order),
        weights.filter(([, , w]) => w)
      );
      invariant.deepEqual(await query(db, pair), before);
      deltas++;
      // assuming requires at least one edit. zsetDelta also admits no-ops.
      if (!changes.length) {
        continue;
      }
      const preview = await assuming(db, changes, ["query", pair]);
      invariant.deepEqual(sorted(preview), expected);
      invariant.deepEqual(await query(db, pair), before);
      await apply(db, changes);
      const after = await query(db, pair);
      invariant.deepEqual(sorted(after), expected);
      if (!isDeepStrictEqual(preview, after)) {
        previewOrderDifferences++;
      }
      commits++;
    }
  }
  return { deltas, commits, previewOrderDifferences };
}

const given = (fact) => ({ fact, given: true });
const holds = (fact, rule, ...because) => ({
  rows: [{}],
  proof: { fact, rule, because },
});
const fails = (absent, ...because) => ({
  rows: [],
  proof: { absent, because },
});

// Compare the ordered proof before an edit, in the hypothetical world,
// after restoration and after committing the identical edit.
async function history(forms, goal, initial, ...steps) {
  const db = await load(forms);
  const observe = async () => ({
    rows: await query(db, goal),
    proof: await why(db, goal),
  });
  let prior = initial;
  invariant.deepEqual(await observe(), initial);
  for (const [change, next] of steps) {
    invariant.notDeepEqual(prior.proof, next.proof);
    invariant.deepEqual(
      await assuming(db, [change], {
        rows: ["query", goal],
        proof: ["why", goal],
      }),
      next
    );
    invariant.deepEqual(await observe(), prior);
    await apply(db, [change]);
    invariant.deepEqual(await observe(), next);
    prior = next;
  }
}

async function histories() {
  const target = ["pair", 0, 1];
  const via = (y) =>
    holds(target, join, given(["edge", 0, y]), given(["edge", y, 1]));
  // Two supports. Removing the selected support changes only the proof.
  await history([...schema, ...edits([], tuples)], target, via(0), [
    ["retract", ["edge", 0, 0]],
    via(1),
  ]);

  const open = ["open", 0, 1],
    bar = ["bar", 0, 1];
  const allow = [
    "rule",
    ["open", "?x", "?z"],
    pair,
    ["not", ["bar", "?x", "?z"]],
  ];
  const free = holds(open, allow, via(0).proof, {
    absent: bar,
    because: [],
    closedWorld: true,
  });
  await history(
    [
      ...schema,
      ["relation", "bar", ["x", "z"]],
      ["relation", "open", ["x", "z"]],
      allow,
      ["fact", ["edge", 0, 0], ["edge", 0, 1]],
    ],
    open,
    free,
    [["fact", bar], fails(open, { rule: allow, because: [], but: given(bar) })],
    [["retract", bar], free]
  );

  const reached = ["reachable", 0],
    ground = ["ground", 0],
    loop = ["edge", 0, 0];
  const seed = ["rule", ["reachable", "?x"], ["ground", "?x"]];
  const step = [
    "rule",
    ["reachable", "?y"],
    ["reachable", "?x"],
    ["edge", "?x", "?y"],
  ];
  const based = holds(reached, seed, given(ground));
  await history(
    [
      edge,
      ["relation", "ground", ["x"]],
      ["relation", "reachable", ["x"]],
      seed,
      step,
      ["fact", loop, ground],
    ],
    reached,
    based,
    [
      ["retract", ground],
      fails(
        reached,
        { rule: seed, because: [], but: { absent: ground, because: [] } },
        { rule: step, because: [given(loop)], but: { absent: reached } }
      ),
    ],
    [["fact", ground], based]
  );
}

export async function native(pairs) {
  invariant.throws(() => checkPairs(() => []), invariant.AssertionError);
  checkPairs(pairs);
  const counts = await transitions();
  invariant.equal(counts.deltas, graphs.length ** 2);
  invariant.equal(counts.commits, counts.deltas - graphs.length);
  await histories();
  return {
    graphs: graphs.length,
    ...counts,
    grounded: true,
    absenceChanges: true,
    whyChanges: true,
    publicAgreement: true,
  };
}
