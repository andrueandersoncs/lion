import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { check } from "./batches.mjs";
import { generate } from "./generate.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const options = { arbitrary: { runs } };

it.prop(
  "ordered delivery includes empty completion and stops at the first failure",
  {
    groups: Schema.Array(Schema.NullOr(Schema.Array(Schema.Int))),
    capacity: Schema.Int,
    stop: Schema.Int,
  },
  ({ groups, capacity, stop }) => {
    const n = 1 + Math.abs(capacity % 11),
      end = Math.abs(stop % 7);
    const trace = check(n, groups, end);
    const sent = trace.filter(([kind]) => kind === "send");
    const completed = trace.at(-1)[0] !== "error";
    if (completed) {
      expect(sent.at(-1)[1].length).toBeLessThan(n);
      expect(sent.flatMap((x) => x[1])).toEqual(groups.flat());
    }
    expect(trace.filter(([kind]) => kind === "error")).toHaveLength(
      completed ? 0 : 1
    );
  },
  options
);

it.prop(
  "a change in the number of producers cannot affect the projection in the other clauses",
  {
    n: Schema.Int,
    tag: Schema.Literals(["𝄞", "x", "\n"]),
  },
  ({ n, tag }) => {
    const input = ["direct", "groups", "ordered", "atom", "prefix"]
      .map((id) => `  $push("${id}");`)
      .join("\n");
    const copies = 1 + Math.abs(n % 5);
    const program = Array.from({ length: copies }, () => input).join("\n");
    const text = generate(`${program}\n${tag}`);
    expect(text.split('isForm(literal, "was")')).toHaveLength(2 * copies + 1);
    expect(text.split("out.length >= BATCH")).toHaveLength(3 * copies + 1);
    expect(text.split("runObservedStep(")).toHaveLength(5 * copies + 1);
    expect(text.split("projectedOutputs")).toHaveLength(2 * copies + 1);
    expect(text.endsWith(tag)).toBe(true);
  },
  options
);
