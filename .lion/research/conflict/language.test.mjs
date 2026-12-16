import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { enumerate } from "../forest/oracle.mjs";
import {
  analyze,
  hit,
  holds,
  product,
  requireFor,
  substitute,
  sum,
} from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const config = { arbitrary: { runs }, timeout: 120_000 };
const word = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 262_143 })
);
const points = [0, 1, 2];
const subset = (m) => points.filter((x) => m & (1 << x));
const sets = Array.from({ length: 8 }, (_, i) => subset(i));
const choose = (m) => sets.filter((_, i) => m & (1 << i));
it.prop(
  "alternatives, joint obligations and substitution agree at every finite interpretation",
  { a: word, b: word, c: word, d: word },
  ({ a, b, c, d }) => {
    const first = choose(a),
      second = choose(b),
      map = [second, choose(c), choose(d)];
    const joint = product([first, second]);
    const composed = substitute(first, (i) => map[i]);
    const normal = sum(first),
      twice = hit(hit(first));
    for (const xs of sets) {
      const present = (t) =>
        t.some((edge) => edge.every((k) => xs.includes(k)));
      expect(holds(joint, xs)).toBe(present(first) && present(second));
      expect(holds(composed, xs)).toBe(
        first.some((e) => e.every((i) => present(map[i])))
      );
      expect(holds(normal, xs)).toBe(present(first));
      expect(holds(twice, xs)).toBe(present(first));
    }
    for (const e of normal) {
      expect(normal.filter((u) => u.every((k) => e.includes(k)))).toHaveLength(
        1
      );
    }
  },
  config
);

it.prop(
  "an assumption excludes every incompatible world including worlds with the same observed inputs",
  { changes: word, actual: word, seen: word },
  ({ changes, actual, seen }) => {
    const bad = sets.filter((_, i) => Boolean(changes & (1 << i)));
    const needed = requireFor(bad, (world) =>
      subset(seen).filter(
        (i) => world.includes(i) !== subset(actual).includes(i)
      )
    );
    for (const xs of sets) {
      expect(holds(needed, xs)).toBe(
        bad.every((world) =>
          xs.some(
            (i) =>
              subset(seen).includes(i) &&
              world.includes(i) !== subset(actual).includes(i)
          )
        )
      );
    }
  },
  config
);

it.prop(
  "a public plan exists at exactly the budgets which exclude all failure sets",
  { answers: word, command: word, initial: word },
  ({ answers, command, initial }) => {
    const game = {
      states: 3,
      initial: subset(1 + (initial % 7)),
      answers: choose(answers),
      commands: [
        Array.from({ length: 18 }, (_, i) => [
          i % 3,
          Math.floor(i / 3) % 2,
          Math.floor(i / 6),
        ]).filter((_, i) => command & (1 << i)),
      ],
    };
    const { depth } = enumerate(game);
    const layers = analyze(game);
    expect(layers.length).toBeLessThanOrEqual(8);
    const min = layers.findIndex((row) => row.conflicts.length === 0);
    expect(min === -1 ? null : min).toBe(depth);
  },
  config
);
