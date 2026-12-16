import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { typescript } from "../match/census.mjs";
import { inspect, opaque, reconcile } from "./bound.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const size = Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 10 }));
const link = Schema.Literals(["&&", "||", "??"]);
const op = Schema.Literals([
  "===",
  "!==",
  "<",
  ">",
  "<=",
  ">=",
  "in",
  "instanceof",
]);
const files = (text) => ({ "sample.ts": text });
it.prop(
  "duplicate operands only waive nested tree uses and outside tests once per omitted copy in the same tree",
  { n: size, depth: size, optional: Schema.Boolean, join: link },
  ({ n, depth, optional, join }) => {
    const leaf = `read(${"!".repeat(depth)}x${optional ? "?.value" : ""})`;
    const decision = `!(${new Array(n).fill(leaf).join(join)})`;
    const input = files(`${decision}; ${decision};`);
    const duplicate = 2 * (n - 1);
    const extra = duplicate * (1 + Number(optional));
    const row = inspect(input);
    expect(opaque(input)).toMatchObject({
      duplicate,
      affected: 2,
      hidden: duplicate * (depth + Number(optional)),
      extra,
      roots: 2 * (n + 1),
      maximum: row.maximum + extra,
    });
  },
  options
);
it.prop(
  "parentheses keep the tree connected but delimit homogeneous groups",
  { n: size, join: link, relation: op, split: Schema.Boolean },
  ({ n, join, relation, split }) => {
    const part = new Array(n).fill(`!(x! ${relation} y)`).join(join);
    const group = split ? `((${part}))` : part;
    const input = files(`const r=${group}${join}${group};`);
    const row = inspect(input);
    const groups = split ? 3 : 1;
    const covered = 4 * n + groups;
    expect(row).toMatchObject({
      covered,
      roots: 1,
      maximum: covered - 1,
      histogram: { [covered]: 1 },
      sites: { [join]: groups, [relation]: 2 * n, "!": 2 * n },
      repeated: 2 * n - 1 - groups,
    });
    reconcile(row, typescript(input));
  },
  options
);
it.prop(
  "a nonselected operator, binder, call or statement starts another maximal term",
  {
    n: size,
    wrap: Schema.Literals([
      "use($)",
      "(()=>$)",
      "(($) as boolean)",
      "void ($)",
      "x+($)",
      "(x,$)",
      "($)!",
      "($)?.x",
    ]),
  },
  ({ n, wrap }) => {
    const inner = `${"!".repeat(n)}x`;
    const outer = `!(${wrap.replace("$", inner)} ? !x : (x!==y))`;
    const row = inspect(
      files(`function f(){if(${outer}){ return ${inner}; }}`)
    );
    expect(row).toMatchObject({
      covered: 4 + 2 * n,
      roots: 3,
      maximum: 1 + 2 * n,
      links: { test: 1 },
    });
  },
  options
);
it.prop(
  "the wider sensitivities add only direct guard roots and neighboring if statements",
  { n: size, gap: Schema.Boolean, opaque: Schema.Boolean },
  ({ n, gap, opaque }) => {
    const guard = opaque ? "call(!x)" : "((!x))";
    const branch = `if (${guard}) if (!y) return; else if (!z) return;`;
    const list = new Array(n).fill(branch).join(gap ? "act();" : " ");
    const rest =
      "while(!x)break; do{}while(!x); for(;!x;)break; switch(x){case !x:break;}";
    const row = inspect(files(`function f(){${list}${rest}}`));
    const test = n * (opaque ? 2 : 3);
    const adjacent = gap ? 0 : n - 1;
    const nested = test + adjacent + 2 * n;
    expect(row).toMatchObject({
      covered: 3 * n + 4,
      maximum: 0,
      links: { test, adjacent, arms: 2 * n, other: 4 },
      sensitivity: {
        ifTest: { maximum: test },
        sequential: { maximum: test + adjacent },
        nested: { maximum: nested },
        guards: { maximum: nested + 4 },
      },
    });
  },
  options
);
it.prop(
  "reconciliation rejects missing classes, stale counts, forged edges and extra files",
  { relation: op, n: size },
  ({ relation, n }) => {
    const input = files(
      `function f(){if (${"!".repeat(n)}(x ${relation} y)) return x?.value;}`
    );
    const row = inspect(input);
    const reference = typescript(input);
    reconcile(row, reference);
    for (const fault of [
      { sites: { "!": n + 1 } },
      { excluded: { IfStatement: 1 } },
      { repeated: 1 },
      { connected: n + 1 },
      { files: 2 },
      { roots: 2, maximum: n - 1, histogram: { 1: 1, [n]: 1 } },
    ]) {
      expect(() => reconcile({ ...row, ...fault }, reference)).toThrow();
    }
  },
  options
);
