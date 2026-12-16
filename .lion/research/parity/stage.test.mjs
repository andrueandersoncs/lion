import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { profile } from "./profile.mjs";
import { generate } from "./stage/generate.mjs";

const { rows } = profile();
const logic = "src/evaluation/special-forms/logic.ts";
const original = readFileSync(`packages/core/${logic}`, "utf8");
const runs = Number(process.env.LION_RUNS ?? 100);
const options = { arbitrary: { runs } };
const pos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 79 }))
);
it.prop(
  "reordering the complete product preserves the source, substituting another key fails",
  { a: pos, step: pos },
  ({ a, step }) => {
    const b = (a + 1 + (step % 79)) % 80;
    const input = rows.with(a, rows[b]).with(b, rows[a]);
    expect(generate(input)[logic]).toBe(original);
    expect(() => generate(input.with(a, rows[a]))).toThrow();
  },
  options
);
it.prop(
  "independent changes of role affect exactly their corresponding residual choices",
  {
    unary: Schema.Boolean,
    many: Schema.Boolean,
    premise: Schema.Boolean,
    stop: Schema.Boolean,
  },
  ({ unary, many, premise, stop }) => {
    const input = rows.map((row) => {
      const changed = { ...row };
      if (unary && ["not", "was"].includes(row.op)) {
        changed.op = row.op === "not" ? "was" : "not";
      }
      if (premise && row.op === "implies") {
        changed.first = !row.first;
      }
      if (["and", "or"].includes(row.op)) {
        if (many) {
          changed.op = row.op === "and" ? "or" : "and";
        }
        if (stop && row.open && row.reply === String(row.decisive)) {
          changed.action = "stop";
        }
      }
      return changed;
    });
    let expected = original;
    if (unary) {
      expected = expected.replace(
        'form === "not" ? !made',
        'form === "was" ? !made'
      );
    }
    if (many) {
      expected = expected.replace(
        'decides = form === "or"',
        'decides = form === "and"'
      );
    }
    if (premise) {
      expected = expected
        .replace("prem === false", "prem === true")
        .replace("return concl;", "return !concl;");
    }
    if (stop) {
      expected = expected.replace(
        "value === decides && goals.length === 0",
        "value === decides"
      );
    }
    expect(generate(input)[logic]).toBe(expected);
  },
  options
);
