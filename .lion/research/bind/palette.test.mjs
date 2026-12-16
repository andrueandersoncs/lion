import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { palette } from "./palette.mjs";
import { load, rename } from "./rename.mjs";

const lang = await load();
const options = {
  arbitrary: { runs: Number(process.env.LION_RUNS ?? 100), size: 18 },
};
const name = Schema.Literals(["a", "b", "c"]);
const column = Schema.Array(name).check(Schema.isMaxLength(8));
it.prop(
  "a smaller set of handlers misses an outcome in at least one column",
  { null: column, undefined: column },
  (sample) => {
    const out = { a: 0, b: 0, c: 0 };
    const rows = {};
    const missing = {};
    for (const [key, values] of Object.entries(sample)) {
      rows[key] = {};
      missing[key] = { fixed: values.length };
      for (const v of values) {
        out[v]++;
        rows[key][v] = (rows[key][v] ?? 0) + 1;
      }
    }
    const r = palette({ outcomes: out, responses: rows, absent: missing });
    for (const [key, values] of Object.entries(sample)) {
      expect(values.every((v) => r.table.some((row) => row[key] === v))).toBe(
        true
      );
    }
    expect(new Set(sample[r.conflicting]).size).toBe(r.types);
    let best = 0;
    for (const x of Object.keys(out)) {
      for (const y of Object.keys(out)) {
        best = Math.max(
          best,
          sample.null.filter((v) => v === x).length +
            sample.undefined.filter((v) => v === y).length
        );
      }
    }
    expect(r.defaultHits).toBe(best);
  },
  options
);
it.prop(
  "fresh identifier permutations preserve mixed group choices",
  {
    left: Schema.Literals(["isValid", "canRead", "valid", "zzBinding", "x"]),
    right: Schema.Literals(["mustWork", "isValid", "value", "y"]),
    op: Schema.Literals(["&&", "||", "??"]),
    cmp: Schema.Literals(["===", "!==", "<", "in"]),
  },
  ({ left, right, op, cmp }) => {
    const text = `if ((${left}() ${op} ${right}()) || (${left} ${cmp} 3 && ${right} !== undefined)) ${left}();`;
    function observe(s) {
      const log = [];
      const source = lang.read(s, (row) => log.push(row));
      expect(lang.compile(source)).toBe(s);
      return log;
    }
    expect(observe(rename(text).out)).toEqual(observe(text));
  },
  options
);
