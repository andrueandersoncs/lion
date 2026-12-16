import { readFileSync } from "node:fs";

const example = JSON.parse(
  readFileSync("packages/examples/approval-tasks.json", "utf8")
);
const tasks = ["task-1", "task-2"];
const stages = ["pending", "approved", null];
const has = (mask, i) => Math.floor(mask / 2 ** i) % 2 === 1;

// Compute the join directly on a task's owner bits and its keyed stage.
// In particular Ana can acquire a new witness even on an initially empty DB.
function instance(owners, stage) {
  const tuples = tasks.flatMap((t) => [
    [t, "Ana"],
    [t, "Bo"],
  ]);
  const facts = tuples
    .filter((_, i) => has(owners, i))
    .map((tuple) => ["owner", ...tuple]);
  for (const [t, status] of stage.entries()) {
    if (status !== null) {
      facts.push(["stage", tasks[t], status]);
    }
  }
  const program = structuredClone(example.slice(0, 4));
  if (facts.length) {
    program.push(["fact", ...facts]);
  }
  program.push(structuredClone(example[5]));
  const actions = [
    ...tasks.map((task, t) => ({
      id: `stage-${t + 1}`,
      cost: t + 1,
      edit: [
        "fact",
        ["stage", task, stage[t] === "approved" ? "pending" : "approved"],
      ],
    })),
    ...tasks.map((task, t) => ({
      id: `owner-${t + 1}`,
      cost: t + 3,
      edit: [has(owners, 2 * t) ? "retract" : "fact", ["owner", task, "Ana"]],
    })),
  ];
  const worlds = Array.from({ length: 16 }, (_, mask) => {
    const active = [];
    for (const t of tasks.keys()) {
      if ((stage[t] === "approved") !== has(mask, t)) {
        if (has(owners, 2 * t) !== has(mask, 2 + t)) {
          active.push(2 * t);
        }
        if (has(owners, 2 * t + 1)) {
          active.push(2 * t + 1);
        }
      }
    }
    return {
      indices: [...actions.keys()].filter((i) => has(mask, i)),
      active,
      values: active.map((i) => tuples[i][1]).sort(),
    };
  });
  const before = worlds[0].values;
  const selection = worlds[0].active.find((i) => tuples[i][1] === "Ana") ?? 0;
  const price = (test) => {
    const costs = worlds
      .filter(test)
      .map(({ indices }) => indices.reduce((n, i) => n + actions[i].cost, 0));
    return costs.length === 0 ? null : Math.min(...costs);
  };
  const count = (xs, name) => xs.filter((x) => x === name).length;
  const expected = {
    before,
    remove: price(({ active }) => !active.includes(selection)),
    absent: price(({ values }) => !values.includes("Ana")),
    single: price(({ values }) => count(values, "Ana") === 1),
    // Preserve the displayed multiplicity, allowing the supporting task to change.
    protect: price(
      ({ values }) =>
        !values.includes("Ana") && count(values, "Bo") === count(before, "Bo")
    ),
  };
  return {
    program,
    view: ["ready", "?task", "?person"],
    column: 1,
    tuples,
    actions,
    selection,
    expected,
    worlds,
  };
}

export function* approvals() {
  for (let owners = 0; owners < 16; owners++) {
    for (const first of stages) {
      for (const second of stages) {
        yield instance(owners, [first, second]);
      }
    }
  }
}
