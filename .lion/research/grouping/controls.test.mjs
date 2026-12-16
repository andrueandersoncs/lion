import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { controls } from "./controls.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const label = Schema.Literals(["Ana", "Bo", "Cy", "Di"]);
const bag = Arbitrary.array(Arbitrary.schema(label), { maxLength: 15 });
const count = (rows, name) => rows.filter((x) => x === name).length;
beforeAll(() => {
  const { before, groupsOnly, totalOnly, exact, closed, metrics } =
    controls(createSession);
  expect(metrics).toEqual({ omissions: true, changed: true, empty: true });
  expect(before.guests).toEqual(["Ana", "Bo", "Bo"]);
  for (const { guests, tickets, counts, totals } of [
    before,
    groupsOnly,
    totalOnly,
    exact,
    closed,
  ]) {
    expect(new Set(tickets).size).toBe(guests.length);
    expect(totals).toEqual(guests.length ? [guests.length] : []);
    expect(counts).toHaveLength(new Set(guests).size);
    for (const guest of new Set(guests)) {
      expect(counts).toContainEqual({ guest, n: count(guests, guest) });
    }
  }
});

it.prop(
  "all required groups fill the retained total exactly when the displayed bag survives deletion",
  { before: bag, proposed: bag, target: label },
  ({ before, proposed, target }) => {
    const wanted = before.filter((v) => v !== target).sort();
    // Reorder, add an unseen key, or replace one occurrence when possible.
    for (const next of [
      proposed,
      wanted.toReversed(),
      [...wanted, "new"],
      ["new", ...wanted.slice(1)],
    ]) {
      const full =
        next.length === wanted.length &&
        [...new Set(wanted)].every((v) => count(next, v) >= count(wanted, v));
      expect(full).toBe(
        JSON.stringify(next.toSorted()) === JSON.stringify(wanted)
      );
    }
  },
  { arbitrary: { runs } }
);
