import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { held } from "./held.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }));
const rows = held(evalLionSync);

beforeAll(() => {
  expect(rows).toHaveLength(7);
  expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
  expect(new Set(rows.map(({ program }) => JSON.stringify(program))).size).toBe(
    rows.length
  );
  expect(held(evalLionSync)).toStrictEqual(rows);
});

it.prop(
  "one recorded value for each public invocation, retaining the error tag and message at exactly the failing position",
  { pos: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 })), n },
  ({ pos, n }) => {
    let index = 0;
    const report = held((program) => {
      const current = index++;
      expect(program).toEqual(rows[current].program);
      if (current === pos) {
        throw Object.assign(new Error(String(n)), { _tag: "Failure" });
      }
      return current;
    });
    expect(index).toBe(7);
    expect(report.map(({ value }) => value)).toEqual(
      rows.map((_, i) =>
        i === pos ? { tag: "Failure", message: String(n) } : i
      )
    );
  },
  options
);

it.prop(
  "only the converse refutes the implication and its sole integer counterexample is the threshold",
  { n, reverse: Schema.Boolean },
  ({ n, reverse }) => {
    const program = structuredClone(rows[0].program);
    const implication = program[2][1][2][1];
    const [head, a, b] = implication;
    expect(head).toBe("implies");
    a[2] = n;
    b[2] = n;
    if (reverse) {
      [implication[1], implication[2]] = [b, a];
    }
    expect(evalLionSync(program)).toEqual(reverse ? [{ x: n }] : []);
  },
  options
);

it.prop(
  "an unresolved required clearance stays undecided until the grant, independent of names and fact order",
  { n, reverse: Schema.Boolean, grant: Schema.Boolean },
  ({ n, reverse, grant }) => {
    const rename = (part) =>
      Array.isArray(part)
        ? part.map(rename)
        : part === "ann" || part === "bob"
          ? `${part}${n}`
          : part;
    const read = (id) => {
      const program = rename(
        rows.find((row) => row.id === (grant ? `grant-${id}` : id)).program
      );
      if (reverse) {
        program[4] = ["fact", ...program[4].slice(1).reverse()];
      }
      return evalLionSync(program);
    };
    const proof = read("proof"),
      tree = read("why");
    expect(read("query")).toEqual(grant ? [{}] : []);
    expect(proof.proved).toBe(grant);
    if (grant) {
      expect(tree.fact).toEqual(["gate", "team"]);
      expect(proof.facts).toContainEqual(["clear", `bob${n}`]);
    } else {
      expect(tree.absent).toEqual(["gate", "team"]);
      expect(proof.reason.undecided[0]).toBe("exists");
      expect(tree.because[0].but).toEqual(proof.reason);
    }
  },
  options
);
