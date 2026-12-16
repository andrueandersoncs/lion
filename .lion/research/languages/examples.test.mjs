import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { validate } from "../strategy/game.mjs";
import { bind, controls, examples, run } from "./examples.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const labels = Arbitrary.array(
  Arbitrary.schema(Schema.Literals([-1, -2, 0, 1])),
  { maxLength: 15 }
);
function tree(xs, i = 0) {
  const op = xs[i] ?? -1;
  return op < 0 ? op : [op, tree(xs, 2 * i + 1), tree(xs, 2 * i + 2)];
}
const pairs = examples();
const known = pairs.filter((x) => x.equal);
const game = (name) => pairs.find((row) => row.name === name).game;
beforeAll(() => {
  const { rows, composition } = controls();
  expect(pairs).toHaveLength(17);
  expect(known).toHaveLength(9);
  expect(new Set(pairs.map((p) => p.name)).size).toBe(pairs.length);
  for (const [i, p] of pairs.entries()) {
    validate(p.game);
    const { name, a, b, certificate } = rows[i];
    expect(p.name).toBe(name);
    expect(a.accept === b.accept).toBe(p.equal);
    if (p.equal) {
      expect(certificate.vectors).toBeGreaterThan(0);
      expect(certificate.products).toBe(2 * certificate.vectors ** 2);
    } else {
      expect(certificate).toBeNull();
    }
  }
  const row = (n) => rows.find((r) => r.name === n);
  const { a, b } = row("same guarantees");
  expect([a.must, b.must, a.may, b.may]).toEqual([false, false, true, false]);
  expect(b.paths).toEqual([[[], null, false]]);
  expect(row("unreachable beliefs").a.paths).toEqual([]);
  expect(row("unreachable beliefs").a.must).toBe(true);
  expect(row("ordered guarantees").a.paths).toEqual([
    [[0], 0, true],
    [[1], 0, true],
  ]);
  expect(row("ordered guarantees").b.paths).toEqual([
    [[1], 0, true],
    [[0], 0, true],
  ]);
  expect(composition.before).toEqual([
    [true, true],
    [true, true],
  ]);
  expect(composition.after).toEqual([
    [true, false],
    [true, true],
  ]);
});

it.prop(
  "all certified agreements survive arbitrary sampled finite programs and substitution of both answer continuations at that same final question",
  { source: labels, a: labels, b: labels },
  ({ source, a, b }) => {
    const t = tree(source);
    const extended = bind(t, [tree(a), tree(b)]);
    for (const { game: g, left, right, name } of known) {
      for (const p of [t, extended]) {
        invariant.equal(run(g, left, p).accept, run(g, right, p).accept, name);
      }
    }
  },
  options
);

it.prop(
  "reordering or duplicating outcomes preserves both success tests while changing the public list of paths",
  { zero: labels, one: labels, command: Schema.Literals([0, 1]) },
  ({ zero, one, command }) => {
    const g = game("ordered guarantees");
    const p = [command, tree(zero), tree(one)];
    const a = run(g, 1, p),
      b = run(g, 2, p);
    expect([a.may, a.must]).toEqual([b.may, b.must]);
    expect(a.paths).not.toEqual(b.paths);
    if (command === 0) {
      const group = (r) => a.paths.filter(([labels]) => labels[0] === r);
      expect(b.paths).toEqual([...group(1), ...group(0)]);
    } else {
      expect(a.paths).toEqual([...b.paths, ...b.paths]);
    }
  },
  options
);

it.prop(
  "a raw command child reaching a dead state prevents guarantee, and a total successor prevents absence of success",
  { zero: labels, one: labels, s: Schema.Literals([1, 2]) },
  ({ zero, one, s }) => {
    const p = [0, tree(zero), tree(one)];
    expect(run(game("dead successor"), s, p).must).toBe(false);
    expect(run(game("total successor"), 8 + s, p).accept).toBe(false);
  },
  options
);
