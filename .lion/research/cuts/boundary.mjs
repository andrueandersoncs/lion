import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { isDeepStrictEqual as equal } from "node:util";
import { createSession } from "@lionlang/core";

// The two long rules control proof order. The two singleton rules determine
// the one possible minimal cut, at a prescribed rank in the Cartesian product.
export function caseFor(position) {
  if (!Number.isInteger(position) || position < 1 || position > 72) {
    throw new RangeError("Expected a pair position from 1 through 72");
  }
  const digit = position - 1;
  const facts = Array.from({ length: 17 }, (_, i) => ["signal", i]);
  const query = ["alarm", 1];
  const pair = [Math.floor(digit / 9), 8 + (digit % 9)];
  const supports = [
    Array.from({ length: 8 }, (_, i) => i),
    Array.from({ length: 9 }, (_, i) => i + 8),
    [pair[0]],
    [pair[1]],
  ];
  const setup = [
    "begin",
    ["relation", "signal", ["id"]],
    ["relation", "alarm", ["id"]],
    ["fact", ...facts],
    ...supports.map((indices) => [
      "rule",
      query,
      ...indices.map((i) => facts[i]),
    ]),
  ];
  return { facts, query, setup, supports, pair, prices: facts.map(() => 1) };
}

function start(c) {
  const session = createSession();
  session.evalSync(c.setup);
  return session;
}

// Start afresh so unrelated reads cannot change the proof via prior retractions.
export function reader(c) {
  return (indices) => {
    const withdrawn = [...indices];
    const retained = new Set(c.facts.keys());
    for (const i of withdrawn) {
      ok(retained.delete(i), "unknown or repeated fact index");
    }
    const session = start(c);
    if (withdrawn.length > 0) {
      session.evalSync(["retract", ...withdrawn.map((i) => c.facts[i])]);
    }
    const witness = session.evalSync(["proof/prove", c.query]);
    strictEqual(typeof witness.proved, "boolean");
    deepStrictEqual(
      session.evalSync(["query", c.query]),
      witness.proved ? [{}] : []
    );
    if (!witness.proved) {
      return null;
    }
    strictEqual(
      session.evalSync([
        "proof/valid?",
        ["quote", witness],
        ["quote", c.query],
      ]),
      true
    );
    const leaves = session.evalSync(["proof/facts", ["quote", witness.proof]]);
    // Lion omits the optional list when the rule needs no facts.
    deepStrictEqual(leaves, witness.facts === undefined ? [] : witness.facts);
    return leaves.map((leaf) => {
      const index = c.facts.findIndex((fact) => equal(leaf, fact));
      ok(retained.delete(index), "proof cites missing or repeated fact");
      return index;
    });
  };
}

function bits(indices) {
  return indices.reduce((mask, i) => mask | (1 << i), 0);
}

// Every rule has one ground head and a conjunction of extensional atoms.
// Thus direct subset evaluation is complete for this family. Cross-check it
// against the upward closure of the cuts measured by Lion itself.
export function oracle(c, pairs) {
  const supports = c.supports.map(bits);
  const cuts = pairs.map(bits);
  const subsets = 2 ** c.facts.length;
  let defeats = 0;
  for (let gone = 0; gone < subsets; gone++) {
    let holds = false;
    for (const support of supports) {
      if ((support & gone) === 0) {
        holds = true;
        break;
      }
    }
    let hit = false;
    for (const cut of cuts) {
      if ((cut & gone) === cut) {
        hit = true;
        break;
      }
    }
    if (holds === hit) {
      return { mismatch: gone };
    }
    if (hit) {
      defeats++;
    }
  }
  return { subsets, defeats };
}

function observe(position) {
  const c = caseFor(position);
  const read = reader(c);
  const first = read([]);
  const alternatives = first.map((i) => read([i]));
  const session = start(c);
  const native = session.evalSync(["proof/sensitivity", c.query]);
  const pairs = [];
  for (const [i, left] of c.facts.entries()) {
    for (let j = i + 1; j < c.facts.length; j++) {
      const holds = session.evalSync([
        "assuming",
        ["retract", left, c.facts[j]],
        c.query,
      ]);
      strictEqual(typeof holds, "boolean");
      if (!holds) {
        pairs.push([i, j]);
      }
    }
  }
  deepStrictEqual(session.evalSync(["query", c.query]), [{}]);
  return {
    position,
    first,
    alternatives,
    pairs,
    native,
    defeated: read(c.pair) === null,
    truth: oracle(c, pairs),
  };
}

export function classify(row) {
  const { position, first, alternatives, pairs, native, defeated, truth } = row;
  const c = caseFor(position);
  const candidates = first.flatMap(
    (i, k) => alternatives[k]?.map((j) => [i, j]) ?? []
  );
  const basis =
    equal(first, c.supports[0]) &&
    equal(
      alternatives,
      first.map(() => c.supports[1])
    ) &&
    candidates.length === 72 &&
    equal(candidates[position - 1], c.pair) &&
    equal(pairs, [c.pair]) &&
    defeated === true &&
    equal(truth, { subsets: 131_072, defeats: 32_768 }) &&
    native.holds === true &&
    native.resilient === true &&
    equal(
      native.redundant,
      first.map((i) => c.facts[i])
    ) &&
    equal(native.critical, []);
  return {
    basis,
    found:
      basis &&
      native.minCutSize === 2 &&
      equal(native.minimalCuts, [c.pair.map((i) => c.facts[i])]),
    missed:
      basis && native.minCutSize === null && equal(native.minimalCuts, []),
  };
}

export function boundary(details = false) {
  const rows = Array.from({ length: 72 }, (_, i) => observe(i + 1));
  const checks = rows.map(classify);
  return {
    metrics: {
      basis: checks.every((r) => r.basis),
      edge: checks[63].found && checks[64].missed,
      late: checks[71].missed,
    },
    positions: rows.length,
    found: checks.filter((r) => r.found).length,
    missed: checks.filter((r) => r.missed).length,
    subsets: rows.reduce((n, r) => n + (r.truth.subsets ?? 0), 0),
    examples: details
      ? rows
      : rows.filter((r) => [1, 64, 65, 72].includes(r.position)),
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(boundary(process.argv.includes("--details"))));
}
