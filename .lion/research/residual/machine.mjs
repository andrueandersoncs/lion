// A request is visible before the first reply. Its arity is observable too.
function check(rows, ...roots) {
  const index = (i) => {
    if (!Number.isSafeInteger(i) || i < 0 || i >= rows.length) {
      throw new RangeError("Missing state");
    }
  };
  if (!Array.isArray(rows)) {
    throw new TypeError("Expected a machine");
  }
  for (const row of rows) {
    if (!Array.isArray(row) || typeof row[0] !== "string" || !row[0]) {
      throw new TypeError("Expected a labeled row");
    }
    for (let i = 1; i < row.length; i++) {
      index(row[i]);
    }
  }
  roots.forEach(index);
}

const output = (row) => [row[0], row.length - 1];

export function trace(rows, start, word) {
  check(rows, start);
  if (!Array.isArray(word)) {
    throw new TypeError("Expected a reply word");
  }
  let i = start;
  const history = [output(rows[i])];
  for (const reply of word) {
    if (!Number.isSafeInteger(reply) || reply < 0) {
      throw new RangeError("Expected a natural reply");
    }
    i = rows[i][reply + 1] ?? i;
    history.push(output(rows[i]));
  }
  return history;
}

// After k rounds the classes agree on all prefixes of length < k. Every
// strict refinement adds a class. First occurrence also fixes class numbers.
export function minimize(rows) {
  check(rows);
  let classes = rows.map(() => 0);
  let rounds = 0;
  while (rows.length) {
    const ids = new Map();
    const states = [];
    const next = rows.map(([label, ...edges]) => {
      const state = [label, ...edges.map((i) => classes[i])];
      const key = JSON.stringify(state);
      if (!ids.has(key)) {
        ids.set(key, states.length);
        states.push(state);
      }
      return ids.get(key);
    });
    rounds++;
    if (next.every((id, i) => classes[i] === id)) {
      return { states, classes, rounds };
    }
    classes = next;
  }
  return { states: [], classes, rounds };
}

// Breadth-first in reply order. At an equal-output pair every larger
// reply returns to this very pair, so it cannot shorten a witness.
export function separate(rows, i, j) {
  check(rows, i, j);
  const queue = [];
  const seen = new Set();
  const visit = (a, b, parent, reply) => {
    const key = `${a},${b}`;
    if (a === b || seen.has(key)) {
      return;
    }
    seen.add(key);
    queue.push({ a, b, parent, reply });
  };
  visit(i, j, null, null);
  for (const pair of queue) {
    const a = rows[pair.a];
    const b = rows[pair.b];
    if (a[0] !== b[0] || a.length !== b.length) {
      const word = [];
      for (let p = pair; p.parent; p = p.parent) {
        word.push(p.reply);
      }
      return word.reverse();
    }
    for (let k = 1; k < a.length; k++) {
      visit(a[k], b[k], pair, k - 1);
    }
  }
  return null;
}

export function controls() {
  function compare(rows, sample) {
    const word = separate(rows, 0, 1);
    const replies = sample ?? word;
    return {
      word,
      ...(sample ? { sample } : {}),
      left: trace(rows, 0, replies),
      right: trace(rows, 1, replies),
    };
  }
  // 0 grants the debit and 1 denies it. Either callback result continues.
  // The same one-unit budget admits the first charge on both schedules.
  const charges = [
    ["debit 1", 2, 6],
    ["debit 1", 3, 6],
    ["callback", 4, 4],
    ["debit 1", 5, 6],
    ["debit 1", 7, 6],
    ["callback", 7, 7],
    ["exhausted"],
    ["done"],
  ];
  return {
    cycle: compare(
      [
        ["wait", 0],
        ["wait", 2],
        ["wait", 1],
      ],
      [0, 0, 0]
    ),
    pending: compare([
      ["ask", 2, 3],
      ["ask", 2, 4],
      ["ok"],
      ["wait", 3],
      ["fault"],
    ]),
    callback: compare([
      ["ask", 2, 3],
      ["ask", 2, 4],
      ["ok"],
      ["callback", 4],
      ["fault"],
    ]),
    failure: compare([
      ["callback", 2, 3],
      ["callback", 2, 4],
      ["ok"],
      ["fault A"],
      ["fault B"],
    ]),
    funded: compare(charges, [0, 0, 0]),
    interrupted: compare(charges, [0, 1, 1]),
    selector: compare([["ask", 2, 3], ["ask", 3, 2], ["ok"], ["fault"]]),
    missing: compare([["ask", 2, 2], ["ask", 2], ["ok"]]),
  };
}
