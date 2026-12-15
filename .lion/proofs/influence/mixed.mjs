// Independent oracle. Refine partitions by single raw edits until stable.
// The oracle never complements coordinates or constructs an enlarged world.
export const range = (n) => Array.from({ length: n }, (_, i) => i);
export function classify(values) {
  const ids = new Map();
  return values.map((v) => {
    const s = JSON.stringify(v);
    if (!ids.has(s)) {
      ids.set(s, ids.size);
    }
    return ids.get(s);
  });
}
export function refine(table, policy) {
  const moves = table.map((_, w) =>
    policy.flatMap((p, i) => {
      const bit = 2 ** i;
      return [
        ...(p === "+" ? [] : [w & ~bit]),
        ...(p === "-" ? [] : [w | bit]),
      ];
    })
  );
  let ids = classify(table);
  for (;;) {
    const next = classify(
      moves.map((steps, w) => [ids[w], ...steps.map((v) => ids[v])])
    );
    if (next.every((x, i) => x === ids[i])) {
      return { ids, moves };
    }
    ids = next;
  }
}
const mask = (policy, p) =>
  policy.reduce((m, t, i) => m | (p === t ? 2 ** i : 0), 0);
const subset = (x, y) => (x & y) === x;
function test() {
  const result = {
    tables: 256,
    policies: 27,
    experiments: 0,
    pairs: 0,
    equivalenceErrors: 0,
    leastErrors: 0,
    transitionErrors: 0,
    removalFails: false,
    globalTooLarge: false,
    wrongPolarityFails: false,
    noRawLeast: false,
    receiptBreaks: false,
  };
  const examples = {};
  const record = (label, data) => {
    result[label] = true;
    examples[label] ??= data;
  };
  const states = range(8);
  for (const id of range(result.tables)) {
    const table = states.map((w) => (id >> w) & 1);
    // Change just one bit, then take the union over smaller states.
    const sensitive = states.map((w) =>
      [1, 2, 4].reduce((m, b) => (table[w] === table[w ^ b] ? m : m | b), 0)
    );
    for (const n of range(result.policies)) {
      const policy = range(3).map((i) => "-+*"[Math.floor(n / 3 ** i) % 3]);
      const { ids, moves } = refine(table, policy);
      const flip = mask(policy, "+"),
        both = mask(policy, "*");
      const core = states.map((u) =>
        states.reduce(
          (m, s) => (subset(s, u) ? m | (s & sensitive[s ^ flip]) : m),
          0
        )
      );
      const keys = states.map((w) => (w ^ flip) & core[(w ^ flip) | both]);
      result.experiments++;
      for (const w of states) {
        const cls = states.filter((t) => ids[t] === ids[w]);
        const least = cls.filter((t) =>
          cls.every((u) => subset(t ^ flip, u ^ flip))
        );
        if (least.length !== 1 || (least[0] ^ flip) !== keys[w]) {
          result.leastErrors++;
        }
        const witness = { table, policy: policy.join(""), w, cls };
        if (!cls.some((t) => cls.every((u) => subset(t, u)))) {
          record("noRawLeast", witness);
        }
        for (const [j, t] of moves[w].entries()) {
          const reduced = moves[keys[w] ^ flip][j];
          if (keys[reduced] !== keys[t]) {
            result.transitionErrors++;
          }
        }
        for (const v of states.slice(w + 1)) {
          result.pairs++;
          const same = ids[v] === ids[w];
          if (same !== (keys[v] === keys[w])) {
            result.equivalenceErrors++;
          }
          const data = { ...witness, v };
          if (!same && core[w ^ flip] === core[v ^ flip] && flip === 0) {
            record("removalFails", data);
          }
          if (same && ((w ^ v) & core[7]) !== 0) {
            record("globalTooLarge", data);
          }
          if (
            flip === 7 &&
            same &&
            keys[w] !== w &&
            table[w] !== table[keys[w]]
          ) {
            record("wrongPolarityFails", data);
          }
          if (
            same &&
            moves[w].some((t, i) => (t === w) !== (moves[v][i] === v))
          ) {
            record("receiptBreaks", data);
          }
        }
      }
    }
  }
  console.log(JSON.stringify(result));
  console.log(JSON.stringify(examples));
}
if (import.meta.main) {
  test();
}
