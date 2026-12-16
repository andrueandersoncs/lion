// GF.NESTING. Enumerate whole segmentations, including those incurring a
// loss. No dynamic program or dictionary choices are imported here. Costs
// and savings are integers in thousandths. Token labels exclude commas.
import invariant from "node:assert/strict";

const unit = 1000;
function matches(words, piece) {
  let count = 0;
  for (const word of words) {
    for (let i = 0; i + piece.length <= word.length; i++) {
      if (piece.every((token, j) => word[i + j] === token)) {
        count++;
      }
    }
  }
  return count;
}

// Every gap between adjacent tokens either has a cut or does not.
// Never join the last token of one word to the first token of the next.
function* cuts(word) {
  for (let mask = 0; mask < 2 ** Math.max(0, word.length - 1); mask++) {
    const parts = [];
    let first = 0;
    for (let end = 1; end <= word.length; end++) {
      if (end === word.length || Math.floor(mask / 2 ** (end - 1)) % 2 === 1) {
        parts.push(word.slice(first, end));
        first = end;
      }
    }
    if (parts.every((p) => p.length <= 8)) {
      yield parts;
    }
  }
}

export function tiny(words) {
  const price = new Map(),
    gains = new Map();
  let raw = 0,
    free = 0,
    bound = 0,
    optimum = 0,
    segmentations = 0,
    dictionary = [];
  const domains = words.map((word) => {
    for (const x of word) {
      invariant.ok(typeof x === "string" && x.length > 0 && !x.includes(","));
    }
    raw += word.length * unit;
    return Array.from(cuts(word), (pieces) =>
      pieces.map((piece) => {
        const n = piece.length;
        if (n === 1) {
          return null;
        }
        const key = piece.join(",");
        if (!price.has(key)) {
          const count = matches(words, piece);
          invariant.ok(count > 0);
          const definition = unit * (n + 1);
          price.set(key, { definition, share: Math.floor(definition / count) });
        }
        return key;
      })
    );
  });
  function choose(i, pieces) {
    if (i < domains.length) {
      for (const body of domains[i]) {
        choose(i + 1, pieces.concat(body));
      }
      return;
    }
    segmentations++;
    let discount = raw - unit * pieces.length;
    free = Math.max(free, discount);
    const used = new Set();
    let paid = discount;
    for (const key of pieces) {
      if (key !== null) {
        const { definition, share } = price.get(key);
        discount -= share;
        if (!used.has(key)) {
          paid -= definition;
          used.add(key);
        }
      }
    }
    invariant.ok(paid <= discount);
    bound = Math.max(bound, discount);
    if (paid > optimum) {
      dictionary = [...used];
      optimum = paid;
    }
    gains.set(paid, (gains.get(paid) ?? 0) + 1);
  }
  choose(0, []);
  invariant.ok(
    gains.has(0) && gains.has(optimum) && optimum <= bound && bound <= free
  );
  const attainable = [...gains.keys()]
    .filter((x) => x >= 0)
    .sort((a, b) => a - b);
  return {
    free,
    bound,
    optimum,
    segmentations,
    optima: gains.get(optimum),
    attainable,
    dictionary,
  };
}

export function verify(reference, actual) {
  for (const key of ["free", "bound", "gain"]) {
    invariant.ok(
      Object.hasOwn(actual, key) && Number.isSafeInteger(actual[key]),
      key
    );
  }
  invariant.equal(actual.free, reference.free, "free");
  invariant.equal(actual.bound, reference.bound, "bound");
  invariant.ok(actual.gain >= 0 && actual.gain <= reference.optimum, "gain");
  invariant.ok(reference.attainable.includes(actual.gain), "unattainable gain");
}
function* binary(max) {
  for (let n = 0; n <= max; n++) {
    for (let code = 0; code < 2 ** n; code++) {
      yield Array.from({ length: n }, (_, i) => String((code >> i) & 1));
    }
  }
}
function* inputs() {
  for (const w of binary(7)) {
    yield [w];
  }
  for (const a of binary(3)) {
    for (const b of binary(3)) {
      yield [a, b];
    }
  }
}
function evaluate(words, solve) {
  const reference = tiny(words);
  const call = structuredClone(words);
  const answer = solve(call);
  invariant.deepEqual(call, words);
  verify(reference, answer);
  const { free, bound, gain } = answer;
  return { words, free, bound, gain, optimum: reference.optimum, reference };
}
function cohort(wordsList, solve) {
  let segmentations = 0,
    single = 0,
    pairs = 0,
    strict = 0,
    missed = 0,
    tied = 0,
    profitable = 0,
    installed = 0;
  let witness,
    miss = null;
  const seen = new Set(),
    optima = new Set(),
    bounds = new Set();
  for (const words of wordsList) {
    seen.add(JSON.stringify(words));
    const run = evaluate(words, solve);
    const { reference, free, bound, optimum, gain } = run;
    single += Number(words.length === 1);
    pairs += Number(words.length === 2);
    segmentations += reference.segmentations;
    tied += Number(reference.optima > 1);
    optima.add(optimum);
    bounds.add(bound);
    if (optimum < bound) {
      strict++;
      witness ??= { words, free, bound, optimum, gain };
    }
    missed += Number(gain < optimum);
    profitable += Number(optimum > 0);
    installed += Number(gain > 0);
    if (gain < optimum) {
      miss ??= run;
    }
  }
  invariant.ok(witness);
  return {
    tested: seen.size,
    single,
    pairs,
    segmentations,
    tied,
    strict,
    missed,
    profitable,
    installed,
    miss,
    optima: [...optima].sort((a, b) => a - b),
    distinctBounds: bounds.size,
    witness,
  };
}
export function oracle(solve) {
  const small = cohort(inputs(), solve);
  const { tested, single, pairs, witness } = small;
  invariant.deepEqual([tested, single, pairs], [480, 255, 225]);
  // This second cohort includes all single words of the first cohort.
  const longer = cohort(
    Array.from(binary(10), (word) => [word]),
    solve
  );
  invariant.equal(longer.tested, 2047);
  invariant.ok(longer.profitable > 0);
  // Outside the registered sizes, exercise strictly profitable entries,
  // a boundary at eight, and independent words with a common dictionary.
  const extra = [
    Array.from({ length: 4 }, () => ["a", "b"]),
    [new Array(8).fill("x")],
    [new Array(9).fill("x")],
    [
      ["a", "b", "c"],
      ["a", "b", "c"],
      ["a", "b", "c"],
    ],
    [Array.from("abababababab")],
    [
      ...Array.from({ length: 4 }, () => ["a", "b"]),
      ...Array.from({ length: 4 }, () => ["b", "a"]),
    ],
  ].map((w) => evaluate(w, solve));
  const positive = extra[0];
  invariant.equal(positive.optimum, unit);
  invariant.deepEqual(extra.at(-1).reference.dictionary, ["a,b", "b,a"]);
  const faults = {
    swapped: { ...witness, bound: witness.free, free: witness.bound },
    missing: { free: witness.free, bound: witness.bound },
    spurious: { ...witness, gain: witness.bound },
    negative: { ...witness, gain: -unit },
  };
  const reference = tiny(witness.words);
  for (const bad of Object.values(faults)) {
    invariant.throws(() => verify(reference, bad));
  }
  invariant.throws(
    () => verify(positive.reference, { ...positive, gain: 1 }),
    /unattainable/
  );
  return {
    ...small,
    longer,
    extra,
    controls: Object.keys(faults).length + 1,
  };
}

if (import.meta.main) {
  const { solve } = await import("./select.mjs");
  console.log(JSON.stringify(oracle(solve)));
}
