import { readFileSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { heads, inventory, reconcile } from "./inventory.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const original = JSON.parse(
  readFileSync(".lion/kernel-audit/rows.json", "utf8")
);
const index = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: original.length - 1 })
);
const key = ({ area, name, source }) => [area, name, source];
let result;
beforeAll(() => {
  result = inventory(true);
  const { summary, rows } = result;
  expect(rows.map((r) => r.slice(0, 3))).toEqual(original.map(key));
  expect(summary.identities).toBe(1668);
  expect(summary.areas).toBe(24);
  expect(summary.mismatches).toBe(0);
  expect(summary.grid).toMatchObject({
    cells: 2556,
    same: 2372,
    skipped: 182,
    refused: 2,
    different: 0,
    absent: 0,
  });
  expect(summary.atlas).toMatchObject({
    sections: 40,
    symbols: 237,
    primary: { core: 24, client: 10, governance: 4, unsubstantiated: 2 },
  });
  expect(summary.calls).toEqual([374, 7]);
  expect(summary.provedWholeContracts).toBe(0);
  expect(summary.refusals).toBe(9);
  expect(summary.existential).toBe(3);
  expect(summary.bounds.exists).toBeUndefined();
  expect(
    rows
      .filter((r) => r[6] === "consumer")
      .map((r) => r[1])
      .sort()
  ).toEqual(["proof/prove", "proof/valid?", "query", "why"]);
  expect(
    rows
      .filter((r) => r[6] === "question")
      .map((r) => r[1])
      .sort()
  ).toEqual(["forall", "implies", "not"]);
  const duplicates = rows.filter(
    ([area, name]) => area === "API spec" && name === "max-ms"
  );
  expect(duplicates).toHaveLength(2);
  expect(() =>
    reconcile(
      duplicates.map((r) => r.slice(0, 3)),
      duplicates.toReversed()
    )
  ).toThrow();
}, 120_000);

it.prop(
  "a missing, extra, stale or substituted source is detectable even when the name is retained",
  { a: index, b: index },
  ({ a, b }) => {
    const i = a === b ? (b + 1) % original.length : b;
    const [left, right] = [result.rows[a], result.rows[i]];
    const expected = [key(original[a]), key(original[i])];
    reconcile(expected, [left, right]);
    for (const broken of [
      [left],
      [left, right, left],
      [left, left],
      [left.with(2, `${left[2]}#stale`), right],
    ]) {
      expect(() => reconcile(expected, broken)).toThrow();
    }
  },
  options
);

it.prop(
  "quoted data, declaration fields and lexical binders never earn a call",
  { a: index },
  ({ a }) => {
    const name = original[a].name;
    expect(
      heads([
        "begin",
        ["relation", "x", [name]],
        ["quote", [name]],
        ["lambda", [name], ["query", ["not", ["r", 0]]]],
      ])
    ).toEqual(["begin", "lambda", "not", "query", "quote", "relation"]);
  },
  options
);

it.prop(
  "every in-scope head has a primary dispatch or library source and every aggregate has a separate assessment",
  { a: index },
  ({ a }) => {
    const [area, name, source, status, , , role, route, first, extra] =
      result.rows[a];
    if (area === "Atlas") {
      expect(role).toBe("aggregate");
      expect(["core", "client", "governance", "unsubstantiated"]).toContain(
        route
      );
      expect(status).toBe("unresolved");
    } else if (area === "Library" || area === "Forms") {
      expect(first).toBe(result.summary.bounds[name] ?? 0);
      expect(extra).toBe(result.summary.held[name] ?? 0);
      if (first + extra > 0) {
        expect(status).toBe("sameCore");
        if (area === "Library") {
          expect(route).toBe(source);
        } else {
          expect(route).toMatch(/base-forms\/array\.ts#/);
        }
      }
    }
  },
  options
);
