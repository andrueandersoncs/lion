import { binding } from "./binding.mjs";

// This closed application has one positive atom with a possible
// disequality, deletions of individual rows and strictly positive costs.
// Every matching row must go. No other deletion helps to clear the case.
// No order assumption about the planner's chosen path is needed.
export function decision(form, rows, given, prices) {
  const names = form[2].slice(1);
  const key = form[3];
  if (
    form.length > 4 ||
    (key &&
      (key.length !== 2 ||
        key[0] !== "not" ||
        key[1].length !== 3 ||
        key[1][0] !== "=" ||
        key[1].slice(1).some((n) => !names.includes(n))))
  ) {
    throw new TypeError("Unsupported guard");
  }
  const match = binding(names, given, (x, y) => x === y);
  const hits = Array.from(match.answers(rows)).filter(
    ({ answer }) => !key || answer.get(key[1][1]) !== answer.get(key[1][2])
  );
  const events = hits.map(({ slot }) => rows[slot][3]);
  if (
    new Set(events).size !== events.length ||
    events.some((id) => !(prices.get(id) > 0))
  ) {
    throw new RangeError("Invalid deletion menu");
  }
  // Explanation priority is an input convention of this case. The two
  // actors and then the event determine the order for a fixed case.
  const first = hits
    .map(({ slot }) => rows[slot])
    .sort((a, b) => a[1] - b[1] || a[2] - b[2] || a[3] - b[3])[0];
  return {
    first: first?.[3],
    events: events.toSorted((a, b) => a - b),
    price: events.reduce((sum, id) => sum + prices.get(id), 0),
  };
}
