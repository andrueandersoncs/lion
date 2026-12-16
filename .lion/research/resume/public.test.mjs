import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { run } from "../../../packages/core/src/effect.ts";
import { countOf } from "../../../packages/core/src/errors/evaluation.ts";
import {
  evalLion,
  evalLionSync,
  safeStdlib,
  stdlib,
} from "../../../packages/core/src/index.ts";
import { SPECIAL_FORM_NAMES } from "../../../packages/core/src/schemas/evaluation.ts";
import { audit, authority, callback, chain, measured } from "./public.mjs";

const api = {
  run,
  countOf,
  evalLion,
  evalLionSync,
  safeStdlib,
  stdlib,
  SPECIAL_FORM_NAMES,
};
const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }));
const inventory = await audit(api);
it.prop(
  "mixed immediate, completed and suspended arguments pay each prefix once, stopping on the original error",
  {
    xs: Schema.Array(index).check(Schema.isMaxLength(6)),
    bad: index,
    isMap: Schema.Boolean,
    limit: index,
  },
  ({ xs, bad, isMap, limit }) => {
    const program = (isMap ? callback : chain)(xs, bad);
    const end = xs.indexOf(bad);
    const prefix = end === -1 ? xs : xs.slice(0, end + 1);
    const actual = measured(api, program);
    const price = isMap
      ? 1 + prefix.length * 3
      : 1 + prefix.length + Number(end !== -1);
    expect(actual.steps).toBe(price);
    expect(actual.trace).toEqual(prefix);
    if (end === -1) {
      expect(actual.value).toEqual(isMap ? xs.map((i) => i + 1) : xs);
    } else {
      expect(actual.error).toBe("LogicError");
      expect(actual.message).toBe(isMap ? "stop" : String(bad));
    }
    const paid = measured(api, program, limit);
    if (limit >= price) {
      expect(paid).toEqual(actual);
    } else {
      expect(paid.error).toBe("ResourceLimitError");
      expect(paid.actual).toBe(limit + 1);
      // For callback([0],0), two ticks cover map and lambda entry. The
      // original expectation [0] here missed the registered lambda's tick.
      const frontier = isMap ? Math.floor(limit / 3) : Math.max(0, limit - 1);
      expect(paid.trace).toEqual(prefix.slice(0, frontier));
    }
  },
  options
);

it.prop(
  "a previously accepted proof distinguishes a closed read from reopening a conditional, including restoration",
  {
    b: Schema.Boolean,
    derived: Schema.Boolean,
    form: Schema.Literals(["wait", "match", "begin", "literal", "eval"]),
  },
  ({ b, derived, form }) => {
    expect(Object.values(inventory.metrics).every(Boolean)).toBe(true);
    const result = measured(api, authority(b, derived)).value;
    const now = form === "literal" || form === "eval";
    expect(result.before).toBe(true);
    expect(result.preview.proved.proved).toBe(false);
    expect(result.preview[form]).toBe(now);
    expect(result.preview.inner.proved.facts).toEqual([["grant", "a"]]);
    expect(result.preview.inner[form]).toBe(true);
    expect(result.preview.restored).toBe(false);
    expect(result.after).toBe(true);
  },
  options
);
