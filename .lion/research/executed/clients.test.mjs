import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { prefersByKey } from "../../../packages/core/src/logic/aggregate-kernel.ts";
import { ask } from "./ask.mjs";
import { clients } from "./clients.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
let targets;
beforeAll(async () => {
  const result = await clients((data) => {
    targets = data;
  });
  expect(result).toMatchObject({
    cartons: true,
    outside: true,
    actual: true,
    replay: {
      multiplication: { result: "false", inputs: [[12]], completed: 1 },
      refusal: { result: "error", inputs: [[12], [20]], completed: 1 },
      missed: { result: "true", inputs: [[12], [20]], completed: 2 },
      after: { result: "false", inputs: [[16]], completed: 1 },
    },
    selector: {
      correct: { result: "true", completed: 5 },
      reversed: { result: "false", completed: 4 },
    },
  });
}, 120_000);

it.prop(
  "a new ground question catches the missed error exactly at four cartons",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 12 })) },
  ({ n }) => {
    const { spec, original, wrongAt16 } = targets;
    const goal = ["=", ["cartons", 4 * n], n];
    expect(ask(spec, goal).result).toBe("true");
    for (const cartons of [original, wrongAt16]) {
      const { result, calls } = ask(spec, goal, { cartons });
      expect(calls).toEqual(["cartons"]);
      expect(result).toBe(n === 4 && cartons === wrongAt16 ? "false" : "true");
    }
  },
  options
);
const order = Schema.Literals([-1, 0, 1]);
it.prop(
  "the alternate selector reverses exactly the unequal payloads on tied keys",
  { descending: Schema.Boolean, key: order, value: order },
  ({ descending, key, value }) => {
    const real = prefersByKey(descending, key, value);
    const changed = targets.changed.prefersByKey(descending, key, value);
    expect(real).toBe(key === 0 ? value < 0 : descending ? key > 0 : key < 0);
    expect(changed !== real).toBe(key === 0 && value !== 0);
  },
  options
);
