import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { typescript } from "../match/census.mjs";
import { inspect } from "./census.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const forms = [
  ["for(let i=0; i<n; ++i)", "", 1],
  ["for(const x in xs)", "", 0],
  ["for(const x of xs)", "", 0],
  ["for await(const x of xs)", "", 0],
  ["while(active)", "", 0],
  ["do", "while(!done);", 1],
];
const verbs = ["return", "continue", "break", "throw"];
const parse = (body) => ({ "cases.ts": `async function f(xs,n){${body}}` });

it.prop(
  "nested loops own their sites once, including headers, and each exit arm shares one if",
  {
    kind: int(0, forms.length - 1),
    action: Schema.Literals(verbs),
    dual: Schema.Boolean,
    depth: int(1, 6),
    block: Schema.Boolean,
    intervene: Schema.Boolean,
  },
  ({ kind, action, dual, depth, block, intervene }) => {
    const [start, end, extra] = forms[kind];
    const payload = action === "return" || action === "throw";
    const exit = payload ? `${action} (ok?1:0);` : `${action};`;
    const arm =
      block || intervene ? `{${intervene ? "work();" : ""}${exit}}` : exit;
    const guard = `if (x === n && y && $askStop(x)) ${arm}${dual ? " else break;" : ""}`;
    let body = "";
    for (let i = 0; i < depth; i++) {
      body = `${start}{${guard}${body}}${end}`;
    }
    const files = parse(`if(!active)return; ${body}`);
    const row = inspect(files, { $askStop: "!$0" });
    const direct = dual || !intervene;
    expect(row).toMatchObject({
      roots: 1,
      iterations: depth,
      wide: depth * (5 + extra + Number(payload)),
      limited: depth * (1 + Number(direct)),
      dual: dual && !intervene ? depth : 0,
      plain: dual || intervene ? 0 : depth,
      withExit: depth,
      withStop: direct ? depth : 0,
      oneStop: dual || intervene ? 0 : depth,
    });
    expect(row.sites).toBe(typescript(files).total + depth);
    expect(row.sites - row.wide).toBe(2);
    expect(row.covered.use).toBe(depth);
  },
  options
);

it.prop(
  "function-local loops, switch breaks, labelled jumps and uncharged exits stay distinct",
  {
    index: int(0, 500),
    hidden: Schema.Boolean,
    jump: Schema.Literals(["break", "continue"]),
    repeat: int(1, 4),
  },
  ({ index, hidden, jump, repeat }) => {
    const inside = "while(active){if(ok) return;}";
    const context = `if (!v) return; ${inside}`;
    const payload = hidden ? `xs.map(v=>{${context}});` : context;
    const files = parse(`outer: for(;;){
      switch(i){case ${index}: if (ok) break; default: if (absent) ${jump} outer;}
      skip: {if(no)break skip;}
      ${payload.repeat(repeat)}
    }`);
    const row = inspect(files);
    expect(row.iterations).toBe(1 + repeat);
    expect(row.roots).toBe(1 + (hidden ? repeat : 0));
    expect(row.sites).toBe(5 + repeat * 4);
    expect(row.wide).toBe(row.sites - (hidden ? 2 * repeat : 0));
    expect(row.guards).toBe(1 + (hidden ? 1 : 2) * repeat);
    expect(row.exits.switch).toBe(1);
    expect(row.exits.otherLabel).toBe(1);
    expect(row.partition.single.loops).toBe(repeat + Number(hidden));
    expect(row.direct[jump]).toBe(1);
  },
  options
);

it.prop(
  "reject an unaccounted question, missing delimiter or unresolved jump",
  { index: int(1, 1000), bad: int(0, 2) },
  ({ index, bad }) => {
    const body = `while(active){ if(q)break; x=${index}; }`;
    const corrupt = [
      body.replace("q", `$askUnknown${index}(x)`),
      body.slice(0, -1),
      body.replace("break", `continue label${index}`),
    ];
    expect(() => inspect(parse(corrupt[bad]))).toThrow();
    expect(inspect(parse(body)).limited).toBe(2);
  },
  options
);
