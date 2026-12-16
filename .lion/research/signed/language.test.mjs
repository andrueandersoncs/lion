import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { answer, interpret, replay } from "./language.mjs";
import { optimal, scalar } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const slots = (type, maxLength, minLength = 0) =>
  Arbitrary.array(Arbitrary.schema(type), { minLength, maxLength });
const atom = int(0, 3);
const clauses = Arbitrary.array(
  Arbitrary.all([Arbitrary.schema(atom), slots(int(-4, 3), 4)]),
  { maxLength: 9 }
);
const common = {
  rows: clauses,
  worlds: slots(int(0, 7), 5, 1),
  inputs: slots(atom, 3, 3),
  atom,
  sign: Schema.Literals([1, -1]),
};
const setup = ({ inputs, rows }) => ({
  atoms: 4,
  inputs,
  rules: rows.map(([head, lits]) => [head, ...lits]),
});
it.prop(
  "simultaneous columns project to the least scalar model under every edit and every literal order",
  common,
  (test) => {
    const p = setup(test),
      v = interpret(p);
    const permuted = interpret({
      ...p,
      rules: p.rules.toReversed().map(([h, ...xs]) => [h, ...xs.toReversed()]),
    });
    for (let w = 0; w < 8; w++) {
      const expected = scalar(p, w);
      for (const [i, s] of expected.entries()) {
        expect(v.truth(w, i)).toBe(s);
        expect(permuted.truth(w, i)).toBe(s);
        const reason = v.why(w, i);
        expect(reason.sign).toBe(s);
        if (s === -1) {
          const rows = p.rules
            .map(([h], r) => (h === i ? r : null))
            .filter((x) => x !== null);
          expect(reason.blocked.map(([r]) => r)).toStrictEqual(rows);
          for (const [r, j] of reason.blocked) {
            const t = p.rules[r][j + 1];
            expect(t < 0 ? -expected[~t] : expected[t]).toBe(-1);
          }
        } else if (reason.input === undefined) {
          const [head, ...body] = p.rules[reason.rule];
          expect(head).toBe(i);
          for (const t of body) {
            const value = t < 0 ? -expected[~t] : expected[t];
            expect(value >= s).toBe(true);
          }
        } else {
          expect(p.inputs[reason.input]).toBe(i);
          expect((w >>> reason.input) & 1).toBe(1);
        }
      }
    }
  },
  options
);

it.prop(
  "replaying each chosen action yields the requested sign in every compatible world with no cheaper mask or omitted tie",
  common,
  ({ rows, inputs, ...q }) => {
    const p = setup({ rows, inputs });
    const result = JSON.parse(JSON.stringify(answer(p, q)));
    expect(result.edits).toStrictEqual(optimal(p, q.worlds, q.atom, q.sign));
    expect(replay(p, q, result)).toBe(true);
    expect(replay(p, { ...q, sign: -q.sign }, result)).toBe(false);
    for (const mask of result.edits) {
      for (const w of q.worlds) {
        expect(scalar(p, w ^ mask)[q.atom]).toBe(q.sign);
      }
    }
    result.evidence.trace.pop();
    expect(replay(p, q, result)).toBe(false);
    expect(replay(p, { ...q, worlds: [] }, result)).toBe(false);
  },
  options
);

it.prop(
  "caller edits cannot retroactively change an interpreted explanation",
  common,
  ({ rows, inputs, ...q }) => {
    const p = setup({ rows, inputs }),
      v = interpret(p);
    const before = q.worlds.map((w) => v.why(w, q.atom));
    const edits = v.changes(q.worlds, q.atom, q.sign);
    p.inputs.fill(3);
    p.rules.length = 0;
    expect(q.worlds.map((w) => v.why(w, q.atom))).toStrictEqual(before);
    expect(v.changes(q.worlds, q.atom, q.sign)).toStrictEqual(edits);
  },
  options
);
it.prop(
  "malformed literals and noncanonical masks cannot change a question by integer coercion",
  { atom, bad: Schema.Literals(["-1", false, null, -4_294_967_296, 0.25, 4]) },
  ({ atom, bad }) => {
    const p = { atoms: 4, inputs: [0], rules: [[atom, bad]] };
    expect(() => interpret(p)).toThrow();
    expect(() => interpret({ ...p, rules: [] }).truth(bad, atom)).toThrow();
  },
  options
);
