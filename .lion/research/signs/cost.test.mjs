import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { vi } from "vitest";
import { audit } from "../branch/charge.mjs";
import { expand } from "../commit/compile.mjs";
import { count } from "../commit/count.mjs";
import { typescript } from "../match/census.mjs";
import { charge } from "./cost.mjs";

// The compiler closure reads Bun's import.meta.dir at import time. Run the
// full, unmodified measurement under Bun. Only charge() is tested in Node.
vi.mock("../commit/system.mjs", () => ({
  prepare() {
    throw new Error("Whole-program accounting requires Bun");
  },
}));

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const n = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }));
const base = (exit) => ({
  library: { $askCopy: "$0 !== $0" },
  definitions: { $endCase: { test: "!", exit } },
});
const file = (text) => ({ "example.ts": text });

it.prop(
  "each grouped exit costs one call, each open payload one site, and each duplicated argument its hidden operations",
  {
    n,
    exit: Schema.Literals(["return", "throw", "false", "undefined", "void"]),
    copy: Schema.Boolean,
  },
  ({ n: rows, exit, copy }) => {
    const b = base(exit);
    const open = exit === "return" || exit === "throw";
    const args = [];
    for (let i = 0; i < rows; i++) {
      args.push(copy ? `($askCopy(v${i}?.field))` : `v${i}?.field`);
      if (open) {
        args.push(`take${i} ? a : b`);
      }
    }
    const text = `function f() {\n  $endCase(${args.join(", ")});\n}\n`;
    const expanded = expand(text, b.definitions);
    const ends = count(file(expanded), file(text), b.definitions);
    const asks = audit(expanded, b.library).applications;
    expect(ends.sites).toBe(rows);
    expect(ends.uses).toBe(1);
    expect(ends.open).toBe(open ? rows : 0);
    expect(asks).toHaveLength(copy ? rows : 0);
    expect(asks.every((a) => a.hidden === 1)).toBe(true);
    const { raw, total } = typescript(file(text));
    const fixed = total + 1 + 2 * asks.length;
    const charged = charge(file(text), b);
    expect(charged).toEqual({
      nodes: raw.nodes,
      bytes: Buffer.byteLength(text),
      sites: fixed + ends.open,
      conservative: fixed + rows,
    });
  },
  options
);

it.prop(
  "unresolved calls and incomplete groups fail, while lexical lookalikes in ordinary data cost no calls",
  { n, typo: Schema.Literals(["$endAbsent", "$askAbsent", "$whenMissing"]) },
  ({ n: i, typo }) => {
    const b = base("throw");
    const quote = `const v = "${typo}(${i})"; // $endCase(x)\n`;
    expect(charge(file(quote), b).sites).toBe(0);
    const escaped = String.raw`\u0024askCopy(v${i}?.field);`;
    expect(charge(file(escaped), b).sites).toBe(3);
    const invalid = (body) => () =>
      charge(file(`${quote}function f() {\n  ${body};\n}`), b);
    expect(invalid(`${typo}(${i})`)).toThrow();
    expect(invalid(`$endCase(${i})`)).toThrow();
    expect(invalid(`$askCopy(a, ${i})`)).toThrow();
    expect(invalid("const x = $askCopy")).toThrow();
    expect(invalid("const x = $endCase(a, b)")).toThrow();
  },
  options
);

it.prop(
  "disjoint file charges add exactly for either accounting convention",
  { n, open: Schema.Boolean },
  ({ n: width, open }) => {
    const b = base(open ? "return" : "null");
    const parts = Array.from({ length: width }, (_, i) => [
      `part${i}.ts`,
      `function f${i}() {\n  $endCase(($askCopy(x${i}?.value))${open ? ", y" : ""});\n}`,
    ]);
    const expected = charge({}, b);
    for (const [name, code] of parts) {
      const part = charge({ [name]: code }, b);
      for (const k of Object.keys(expected)) {
        expected[k] += part[k];
      }
    }
    expect(charge(new Map(parts), b)).toEqual(expected);
    expect(charge(Object.fromEntries(parts.toReversed()), b)).toEqual(expected);
  },
  options
);

const report = JSON.parse(
  execFileSync("bun", [join(import.meta.dirname, "cost.mjs")], {
    encoding: "utf8",
  })
);
it.prop(
  "the whole program keeps every definition and removes exactly the retired calls and payloads",
  {
    field: Schema.Literals(["nodes", "bytes", "sites", "conservative"]),
    kind: Schema.Literals(["ask", "end", "hidden", "guarded", "open"]),
  },
  ({ field, kind }) => {
    const {
      before,
      after,
      added,
      removed,
      calls,
      common,
      data,
      asks,
      ends,
      engine,
    } = report;
    expect(calls.after[kind] + calls.removed[kind]).toBe(calls.before[kind]);
    expect(calls.removed).toEqual({
      ask: 186,
      end: 40,
      open: 53,
      guarded: 56,
      hidden: 0,
    });
    expect(calls.before).toEqual({
      ask: 3163,
      end: 1484,
      open: 962,
      guarded: 1607,
      hidden: 0,
    });
    expect(before[field] + added[field] - removed[field]).toBe(after[field]);
    expect(common[field]).toBe(
      data[field] + asks[field] + ends[field] + engine[field]
    );
    expect(asks.sites).toBe(217 + 693);
    expect(ends.sites).toBe(24 * 4);
    expect(after.conservative - after.sites).toBe(
      calls.after.guarded - calls.after.open
    );
    expect(after).toEqual({
      nodes: 556_109,
      sites: 24_172,
      bytes: 4_639_871,
      conservative: 24_814,
    });
  },
  options
);
