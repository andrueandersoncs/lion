import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { check, price, solve } from "./balance.mjs";
import { chain, challenge, compare, thresholds } from "./challenge.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

beforeAll(() => {
  expect(challenge()).toMatchObject({
    programs: 1024,
    tested: 1_638_400,
    accepted: 1024,
    unique: 1024,
    projected: 1024,
    zero: 716_800,
    endpoint: 311_296,
    shortFixed: 1024,
    shortWrong: 304,
    naiveFixed: 2017,
    naiveWrong: 993,
    multi: { programs: 64, tested: 102_400, accepted: 64, projected: 64 },
    random: { programs: 512, damaged: 4592 },
    hostile: { tables: 24, programs: 14 },
  });
}, 90_000);

const list = (domain) =>
  Arbitrary.array(domain, { minLength: 0, maxLength: 5 });
const systems = Arbitrary.flatMap(Arbitrary.schema(int(1, 7)), (n) =>
  Arbitrary.array(list(list(Arbitrary.schema(int(-n, n - 1)))), {
    minLength: n,
    maxLength: n,
  })
);

it.prop(
  "signed rules preserve old costs, every raw coordinate is forced, and arbitrary proposals meet the independent cutoff test",
  { program: systems, row: int(0, 100), raw: int(0, 64), p: int(0, 8) },
  ({ program, row, raw, p }) => {
    const source = structuredClone(program);
    const table = compare(program);
    const at = row % table.length;
    const [a, b] = table[at];
    const next = table.slice();
    next[at] = [p, raw];
    expect(check(program, next)).toBe(thresholds(program, next));
    expect(check(program, next)).toBe(p === a && raw === b);
    next[at] = [a, b + 1];
    expect(check(program, next)).toBe(false);
    next[at] = [a === 1 ? 2 : a - 1, b];
    expect(check(program, next)).toBe(false);
    expect(program).toEqual(source);
    const reversed = program.map((rules) =>
      rules.toReversed().map((body) => body.toReversed())
    );
    expect(solve(reversed)).toEqual(table);
  },
  options
);

it.prop(
  "one fewer position per denial interval makes a chain's last assertion and denial both finite",
  { n: int(1, 25) },
  ({ n }) => {
    expect(chain(n)).toMatchObject({
      last: [n, (n + 1) ** 2 - n],
      reducedLast: [n, n ** 2],
      lastDenial: n + 1,
      reducedDenial: n,
    });
  },
  options
);

it.prop(
  "without the decrement any positive self-loop can relabel its denial, whereas negated recursion is truly undecided",
  { n: int(1, 9), seed: int(0, 100), value: int(1, 100) },
  ({ n, seed, value }) => {
    const i = seed % n;
    const top = n + 1;
    const program = Array.from({ length: n }, (_, k) => [[k]]);
    const table = compare(program);
    expect(table[i]).toEqual([top, 0]);
    table[i] = [top, 1 + (value % (top * top))];
    expect(thresholds(program, table, top, 0)).toBe(true);
    expect(check(program, table)).toBe(false);
    program[i] = [[-1 - i]];
    const unknown = compare(program);
    expect(unknown[i]).toEqual([top, top * top - 1]);
    expect(price(program, unknown[i][1])).toBe(top);
    expect(check(program, unknown.slice(1))).toBe(false);
  },
  options
);

it.prop(
  "missing rows, sparse cells, surplus fields, zero positive prices, and negative zero are refused",
  { n: int(1, 9), seed: int(0, 100) },
  ({ n, seed }) => {
    const i = seed % n;
    const p = Array.from({ length: n }, () => []);
    const good = solve(p);
    expect(check(p, good)).toBe(true);
    const missing = good.slice();
    Reflect.deleteProperty(missing, i);
    expect(check(p, missing)).toBe(false);
    for (const row of [
      [n + 1, -0],
      [n + 1],
      [0, 0],
      [n + 1, 0, 1],
      [n + 1, "0"],
      new Array(2),
    ]) {
      const broken = good.slice();
      broken[i] = row;
      expect(check(p, broken)).toBe(false);
    }
    for (const body of [[-0], [n], [-1 - n], new Array(1)]) {
      const bad = p.slice();
      bad[i] = [body];
      expect(check(bad, good)).toBe(false);
      expect(() => solve(bad)).toThrow(TypeError);
    }
  },
  options
);
