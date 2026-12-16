import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { controls, minimize, separate, trace } from "./machine.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const nat = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const vector = (maximum, maxLength) =>
  Arbitrary.array(Arbitrary.schema(nat(maximum)), { maxLength });

// Independent oracle. Enumerate every binary word through length n-1
// directly. A strict increase in distinguishable classes can occur at
// most n-1 times, and replies >= 2 are identity on this domain.
function verifySmall(rows) {
  const words = [[]];
  for (const w of words) {
    if (w.length + 1 < rows.length) {
      words.push([...w, 0], [...w, 1]);
    }
  }
  const responses = rows.map((_, i) =>
    words.map((w) => {
      const q = w.reduce((s, r) => rows[s].slice(1)[r] ?? s, i);
      return `${rows[q].length}:${rows[q][0]}`;
    })
  );
  const { states, classes } = minimize(rows);
  const keys = responses.map((sequence) => JSON.stringify(sequence));
  const distinct = [...new Set(keys)];
  if (states.length !== distinct.length) {
    throw new Error("Incorrect cardinality");
  }
  for (const [i, [label, ...edges]] of rows.entries()) {
    const id = distinct.indexOf(keys[i]);
    const expected = [label, ...edges.map((j) => distinct.indexOf(keys[j]))];
    if (
      classes[i] !== id ||
      JSON.stringify(states[id]) !== JSON.stringify(expected)
    ) {
      throw new Error("Incorrect quotient transition");
    }
    for (const j of rows.keys()) {
      const word =
        words.find((_, k) => responses[i][k] !== responses[j][k]) ?? null;
      if (JSON.stringify(separate(rows, i, j)) !== JSON.stringify(word)) {
        throw new Error(
          `Incorrect shortest witness ${JSON.stringify({ rows, i, j, word })}`
        );
      }
    }
  }
}

it.prop(
  "all one to three state machines on two labels with zero to two successors agree with direct execution",
  { prefix: Schema.String },
  ({ prefix }) => {
    let checked = 0;
    for (const n of [1, 2, 3]) {
      const choices = [];
      for (const label of [`${prefix}a`, `${prefix}a,0`]) {
        choices.push([label]);
        for (let i = 0; i < n; i++) {
          choices.push([label, i]);
          for (let j = 0; j < n; j++) {
            choices.push([label, i, j]);
          }
        }
      }
      for (let m = 0; m < choices.length ** n; m++) {
        const rows = Array.from(
          { length: n },
          (_, k) =>
            choices[Math.floor(m / choices.length ** k) % choices.length]
        );
        verifySmall(rows);
        checked++;
      }
    }
    expect(checked).toBe(17_778);
  },
  { arbitrary: { runs: 1 } }
);

const graph = Arbitrary.array(vector(50, 6), { minLength: 1, maxLength: 18 });
it.prop(
  "the quotient commutes with each transition and retains every output even after out-of-range replies",
  { graph, word: vector(9, 25), x: nat(50), y: nat(50) },
  ({ graph, word, x, y }) => {
    const n = graph.length;
    const rows = graph.map(([h = 0, ...tail]) => [
      String(h % 3),
      ...tail.map((i) => i % n),
    ]);
    const { states, classes, rounds } = minimize(rows);
    expect(rounds).toBeLessThanOrEqual(n);
    expect(minimize(states).states).toEqual(states);
    expect(
      rows.map(([s, ...edges]) => [s, ...edges.map((j) => classes[j])])
    ).toEqual(classes.map((id) => states[id]));
    const i = x % n;
    const j = y % n;
    const observed = trace(rows, i, word);
    expect(trace(states, classes[i], word)).toEqual(observed);
    expect(trace(rows, i, [6, ...word])).toEqual([observed[0], ...observed]);
    const witness = separate(rows, i, j);
    expect(witness === null).toBe(classes[i] === classes[j]);
    if (witness !== null) {
      expect(witness.length).toBeLessThan(n);
      expect(trace(rows, i, witness)).not.toEqual(trace(rows, j, witness));
    }
  },
  options
);

it.prop(
  "invalid labels, holes, missing states and invalid words fail before comparison, including unreachable rows",
  { x: nat(100) },
  ({ x }) => {
    const row = ["done"];
    const rows = [row];
    for (const bad of [
      [],
      [""],
      [x],
      ["ask", -x - 1],
      ["ask", x + 2],
      ["ask", x + 0.5],
      new Array(2),
    ]) {
      const damaged = [row, bad];
      expect(() => minimize(damaged)).toThrow();
      expect(() => separate(damaged, 0, 0)).toThrow();
      expect(() => trace(damaged, 0, [])).toThrow();
    }
    expect(() => separate(rows, 0, x + 1)).toThrow();
    expect(() => trace(rows, 0, [x + 0.5])).toThrow();
    expect(trace(rows, 0, [x])).toEqual([
      ["done", 0],
      ["done", 0],
    ]);
  },
  options
);

it.prop(
  "callback order, failure identity and edge changes remain visible on a shared prefix of arbitrary length",
  { depth: nat(24) },
  ({ depth }) => {
    const cases = controls();
    expect(cases.cycle.word).toBeNull();
    expect(cases.cycle.left).toEqual(cases.cycle.right);
    for (const name of ["pending", "callback", "failure"]) {
      expect(cases[name].word).toEqual([1]);
    }
    expect(cases.selector.word).toEqual([0]);
    expect(cases.missing.word).toEqual([]);
    const events = (path) => path.map(([label]) => label);
    for (const side of ["left", "right"]) {
      expect(
        events(cases.funded[side]).filter((label) => label === "debit 1")
      ).toHaveLength(2);
      expect(events(cases.funded[side]).at(-1)).toBe("done");
      expect(events(cases.interrupted[side]).at(-1)).toBe("exhausted");
    }
    expect(events(cases.interrupted.left)).toContain("callback");
    expect(events(cases.interrupted.right)).not.toContain("callback");
    for (const [name, { left, right }] of Object.entries(cases)) {
      if (name !== "cycle") {
        expect(left).not.toEqual(right);
      }
    }
    // Each new layer lets the caller loop with 0 or progress with 1.
    const rows = [["fault A"], ["fault B"], ["ask", 0, 1], ["ask", 1, 0]];
    for (let k = 0; k < depth; k++) {
      const p = rows.length;
      rows.push(["step", p, p - 2], ["step", p + 1, p - 1]);
    }
    expect(separate(rows, rows.length - 2, rows.length - 1)).toEqual([
      ...new Array(depth).fill(1),
      0,
    ]);
    expect(minimize(rows).states).toEqual(rows);
  },
  options
);
