import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";

// Changing the current edition replaces the whole guest list in one write.
// A last-write-wins key makes each listed price the minimum for its edition.
const editions = [
  ["original", 0, "Ana", "Bo", "Bo"],
  ["added", 1, "Bo", "Bo", "Cy"],
  ["swapped", 2, "Bo", "Cy"],
  ["reissued", 5, "Bo", "Bo"],
  ["closed", 7],
];
const current = (name) => ["edition", "current", name];
const quote = (x) => ["quote", x];
const view = ["ticket", "?id", "?guest"];
const database = [
  "begin",
  ["relation", "edition", ["slot", "name"], { key: ["slot"] }],
  ["relation", "booking", ["name", "id", "guest"]],
  ["relation", "ticket", ["id", "guest"]],
  ["relation", "byGuest", ["guest", "n"]],
  ["relation", "headcount", ["n"]],
  [
    "fact",
    current("original"),
    ...editions.flatMap(([name, , ...guests]) =>
      guests.map((g, i) => ["booking", name, `${name}-${i}`, g])
    ),
  ],
  ["rule", view, current("?name"), ["booking", "?name", "?id", "?guest"]],
  ["rule", ["byGuest", "?guest", ["aggregate/count", "?id"]], view],
  ["rule", ["headcount", ["aggregate/count", "?id"]], view],
];
const actions = editions
  .slice(1)
  .map(([id, cost]) => ({ id, cost, edit: ["fact", current(id)] }));
const absent = ["not", ["exists", ["?id"], ["ticket", "?id", "Ana"]]];
const copies = ["byGuest", "Bo", 2];
const total = ["headcount", 2];
const empty = ["not", ["exists", ["?id", "?guest"], view]];

export function controls(createSession) {
  const source = createSession();
  source.evalSync(database);
  const read = (s) =>
    s.evalSync({
      guests: ["find", "?guest", view],
      tickets: ["find", "?id", view],
      counts: ["query", ["byGuest", "?guest", "?n"]],
      totals: ["find", "?n", ["headcount", "?n"]],
    });
  const before = read(source);
  function minimum(goal) {
    const request = quote({ actions, goal, preserve: [], budget: 128 });
    const p = source.evalSync(["plan/make-true", request]);
    const verify = (proposal) =>
      source.evalSync(["plan/verify?", request, quote(proposal)]);
    invariant.equal(p.status, "optimal");
    invariant.equal(verify(p), true);
    invariant.equal(verify({ ...p, cost: p.cost + 1 }), false);
    const after = createSession();
    after.evalSync(
      source.evalSync(["plan/replay", request, quote(p), p.digest])
    );
    return { cost: p.cost, ...read(after) };
  }
  // Keep absence in both weaker requests to isolate the missing condition.
  const groupsOnly = minimum(["and", absent, copies]);
  const totalOnly = minimum(["and", absent, total]);
  const exact = minimum(["and", copies, total]);
  const closed = minimum(empty);
  invariant.deepEqual(read(source), before);
  const changed =
    exact.tickets.length === 2 &&
    exact.tickets.every((id) => !before.tickets.includes(id));
  const desired = before.guests.filter((g) => g !== "Ana");
  const metrics = {
    omissions:
      groupsOnly.cost === 1 &&
      totalOnly.cost === 2 &&
      exact.cost === 5 &&
      same(groupsOnly.guests, ["Bo", "Bo", "Cy"]) &&
      same(totalOnly.guests, ["Bo", "Cy"]) &&
      same(exact.guests, desired) &&
      same(desired, ["Bo", "Bo"]),
    changed,
    empty:
      closed.cost === 7 &&
      !closed.guests.length &&
      !closed.counts.length &&
      !closed.totals.length,
  };
  return { before, groupsOnly, totalOnly, exact, closed, metrics };
}
