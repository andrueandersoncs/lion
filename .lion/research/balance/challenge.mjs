// GF.BALANCE. Independent cutoff test for well-formed tables. Neither
// taking extrema nor iterating the producer is part of this test.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { check as previousCheck } from "../rank/check.mjs";
import { solve as previous } from "../rank/rank.mjs";
import { check, price, solve } from "./balance.mjs";

// Is there a clause with every premise strictly cheaper than the cutoff?
// ceil(raw / width) < limit iff raw ≤ width * (limit - 1).
const cheaper = (rules, table, width, limit) =>
  rules.some((body) =>
    body.every((l) =>
      l < 0 ? table[-1 - l][1] <= width * (limit - 1) : table[l][0] < limit
    )
  );

// Can a nonempty level k be supported? Even an empty body has a ceiling.
const reaches = (rules, table, width, k) =>
  k <= width * (table.length + 1) &&
  rules.some((body) =>
    body.every((l) =>
      l < 0 ? width * table[-1 - l][0] >= k : table[l][1] >= k
    )
  );

export function thresholds(
  program,
  table,
  width = program.length + 1,
  decrement = 1
) {
  const top = program.length + 1;
  for (const [i, rules] of program.entries()) {
    const [p, q] = table[i];
    if (
      p < 1 ||
      p > top ||
      q < 0 ||
      q > width * top ||
      (p < top && !cheaper(rules, table, width, p)) ||
      (p > 1 && cheaper(rules, table, width, p - 1)) ||
      (q > 0 && !reaches(rules, table, width, q + decrement)) ||
      reaches(rules, table, width, q + decrement + 1)
    ) {
      return false;
    }
  }
  return true;
}

// A projected certificate for the PREVIOUS checker. On ties in decoded
// denial cost the positive children must still increase their raw denial.
export function projection(program, table) {
  const top = program.length + 1;
  return table.map(([p, q]) => {
    const decoded = price(program, q);
    invariant.equal(decoded, Math.floor((q + top - 1) / top));
    return [p, decoded, top * top - q];
  });
}
const coordinates = (rows) => rows.map(([p, q]) => [p, q]);

export function compare(program) {
  const table = solve(program);
  const prior = previous(program);
  const projected = projection(program, table);
  invariant.ok(check(program, table));
  invariant.ok(thresholds(program, table));
  invariant.ok(
    previousCheck(program, prior) && previousCheck(program, projected)
  );
  invariant.deepEqual(coordinates(projected), coordinates(prior));
  return table;
}

// Each head can have a fact plus any singleton-premise rule over
// atoms 0 and 1 in either polarity. Denial of i is written -1-i.
function* programs() {
  for (let mask = 0; mask < 256; mask++) {
    for (let world = 0; world < 4; world++) {
      yield [0, 1].map((head) => {
        const rules = world & (1 << head) ? [[]] : [];
        for (const [offset, lit] of [0, 1, -1, -2].entries()) {
          if (mask & (1 << (4 * head + offset))) {
            rules.push([lit]);
          }
        }
        return rules;
      });
    }
  }
}

// Separately enumerate tables, including inadmissible zero prices and
// both endpoints of every raw denial interval.
function* candidates(n) {
  const top = n + 1;
  const rows = [];
  for (let p = 0; p <= top; p++) {
    for (let q = 0; q <= top * top; q++) {
      rows.push([p, q]);
    }
  }
  function* extend(part) {
    if (part.length === n) {
      yield part;
      return;
    }
    for (const row of rows) {
      yield* extend([...part, row]);
    }
  }
  yield* extend([]);
}

const same = (table, projected, width) =>
  table.every(([p, q], i) => {
    const [x, y] = projected[i];
    return x === p && q <= width * y && q > width * (y - 1);
  });

function exhaustive(corpus, n) {
  const choices = Array.from(candidates(n));
  invariant.equal(
    new Set(choices.map((t) => JSON.stringify(t))).size,
    ((n + 2) * ((n + 1) ** 2 + 1)) ** n
  );
  const count = {
    programs: 0,
    tested: 0,
    accepted: 0,
    unique: 0,
    projected: 0,
    zero: 0,
    endpoint: 0,
    shortFixed: 0,
    shortWrong: 0,
    naiveFixed: 0,
    naiveWrong: 0,
  };
  const seen = new Set();
  const hash = createHash("sha256");
  for (const p of corpus) {
    invariant.equal(p.length, n);
    seen.add(JSON.stringify(p));
    const target = compare(p);
    const prior = previous(p);
    const hits = [];
    for (const table of choices) {
      const ok = check(p, table);
      const expected = thresholds(p, table);
      if (ok !== expected) {
        throw new Error(JSON.stringify({ p, table, ok, expected }));
      }
      count.tested++;
      if (table.some(([a]) => a === 0)) {
        count.zero++;
      }
      if (table.some(([, b]) => b === (n + 1) ** 2)) {
        count.endpoint++;
      }
      if (ok) {
        hits.push(table);
        count.accepted++;
        if (same(table, prior, n + 1)) {
          count.projected++;
        }
      }
      // Alter one convention at a time. Retain n+1 as positive top.
      if (thresholds(p, table, n)) {
        count.shortFixed++;
        if (!same(table, prior, n)) {
          count.shortWrong++;
        }
      }
      if (thresholds(p, table, n + 1, 0)) {
        count.naiveFixed++;
        if (!same(table, prior, n + 1)) {
          count.naiveWrong++;
        }
      }
    }
    // A singleton here demands both completeness and uniqueness.
    count.unique += Number(hits.length === 1);
    invariant.deepEqual(hits, [target], JSON.stringify(p));
    hash.update(JSON.stringify([p, hits]));
    count.programs++;
  }
  invariant.equal(seen.size, count.programs);
  invariant.equal(count.accepted, count.projected);
  return { ...count, digest: hash.digest("hex") };
}

export function chain(n) {
  const program = Array.from({ length: n }, (_, i) =>
    i === 0 ? [[]] : [[i - 1]]
  );
  const top = n + 1;
  const raw = (width) => program.map((_, i) => [i + 1, width * top - i - 1]);
  const full = compare(program);
  const reduced = raw(n);
  invariant.deepEqual(full, raw(top));
  invariant.ok(thresholds(program, reduced, n));
  invariant.ok(!same(reduced, previous(program), n));
  return {
    n,
    first: full[0],
    last: full.at(-1),
    reducedLast: reduced.at(-1),
    lastDenial: price(program, full.at(-1)[1]),
    reducedDenial: Math.ceil(reduced.at(-1)[1] / n),
  };
}

function hostile() {
  const absent = [[]];
  const good = [[2, 0]];
  invariant.ok(check(absent, good));
  const badTables = [
    null,
    {},
    0,
    "",
    [],
    [null],
    [[2]],
    [[2, 0, 0]],
    [
      [2, 0],
      [2, 0],
    ],
    [[-0, 0]],
    [[2, -0]],
    [[2, false]],
    [[2, "0"]],
    [[2, null]],
    [[2, -1]],
    [[2, 0.1]],
    [[2, Number.MAX_SAFE_INTEGER + 1]],
    [[2, 5]],
    [[3, 0]],
    [new Array(2)],
    new Array(1),
    [[2, undefined]],
    [[2, Number.NaN]],
    [[2, Number.POSITIVE_INFINITY]],
  ];
  const badPrograms = [
    null,
    {},
    false,
    [null],
    [[false]],
    [[[null]]],
    [[[-0]]],
    [[[1]]],
    [[[-2]]],
    [[["0"]]],
    [[[0.5]]],
    [[new Array(1)]],
    [new Array(1)],
    new Array(1),
  ];
  for (const x of badTables) {
    invariant.equal(check(absent, x), false);
  }
  for (const x of badPrograms) {
    invariant.equal(check(x, good), false);
    invariant.throws(() => solve(x), TypeError);
  }
  return { tables: badTables.length, programs: badPrograms.length };
}

function loop(literal) {
  const program = [[[literal]]];
  const table = compare(program);
  const loose = Array.from(candidates(1)).filter((c) =>
    thresholds(program, c, 2, 0)
  );
  return { program, table, prior: previous(program), loose };
}

// Deterministic variation, separate from the 1,024-program census.
export function varied(seed, n) {
  let word = seed;
  const pick = (size) => {
    word = (Math.imul(word, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((word * size) / 4_294_967_296);
  };
  return Array.from({ length: n }, () =>
    Array.from({ length: pick(5) }, () =>
      Array.from({ length: pick(5) }, () => pick(2 * n) - n)
    )
  );
}

export function challenge() {
  const main = exhaustive(programs(), 2);
  invariant.equal(main.programs, 1024);
  invariant.equal(main.tested, 1024 * 40 ** 2);
  const positive = loop(0);
  const negative = loop(-1);
  invariant.deepEqual(positive.table, [[2, 0]]);
  invariant.deepEqual(negative.table, [[2, 3]]);
  invariant.ok(positive.loose.some((t) => t[0][1] === 4));
  invariant.ok(!check(positive.program, [[2, 4]]));
  const chains = [1, 2, 3, 8, 64, 129].map(chain);
  invariant.ok(
    chains.every((c) => c.lastDenial === c.n + 1 && c.reducedDenial === c.n)
  );
  invariant.ok(main.shortWrong > 0 && main.naiveWrong > 0);
  const multi = exhaustive(
    Array.from({ length: 64 }, (_, i) => {
      const p = varied(i + 731, 2);
      // Every ordered triple of signed premises occurs once at this site.
      p[0].unshift(
        Array.from({ length: 3 }, (_, b) => ((i >> (2 * b)) & 3) - 2)
      );
      return p;
    }),
    2
  );
  let damaged = 0;
  for (let i = 0; i < 512; i++) {
    const p = varied(167 * i + 769, i % 10);
    const table = compare(p);
    for (const [j, entry] of table.entries()) {
      for (const column of [0, 1]) {
        const bad = table.slice();
        const row = entry.slice();
        row[column] += row[column] === 0 ? 1 : -1;
        bad[j] = row;
        invariant.ok(!(thresholds(p, bad) || check(p, bad)));
        damaged++;
      }
    }
  }
  return {
    ...main,
    multi,
    random: { programs: 512, damaged },
    hostile: hostile(),
    examples: { positive, negative, chains },
    metrics: {
      fixed: main.accepted === main.programs,
      unique: main.unique === main.programs,
      projection: main.projected === main.programs,
      short: main.shortWrong > 0,
      naive: main.naiveWrong > 0,
    },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(challenge()));
}
