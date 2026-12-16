import { interpret } from "../signed/language.mjs";
import { validate } from "./game.mjs";

function signatures(command, belief) {
  const groups = new Map(),
    waiting = new Set(belief);
  for (const [from, reply, to] of command) {
    if (!belief.includes(from)) {
      continue;
    }
    waiting.delete(from);
    if (!groups.has(reply)) {
      groups.set(reply, new Set());
    }
    groups.get(reply).add(to);
  }
  if (waiting.size) {
    return null;
  }
  return new Map(
    [...groups].map(([label, post]) => [label, [...post].sort((a, b) => a - b)])
  );
}

export function compile(game) {
  validate(game);
  const ids = new Map(),
    beliefs = [],
    rules = [],
    labels = [];
  function intern(b) {
    const key = b.join(",");
    if (!ids.has(key)) {
      ids.set(key, beliefs.length);
      beliefs.push(b);
    }
    return ids.get(key);
  }
  intern(game.initial);
  for (const [head, belief] of beliefs.entries()) {
    for (const [i, accepts] of game.answers.entries()) {
      if (belief.every((s) => accepts.includes(s))) {
        rules.push([head]);
        labels.push(-i - 1);
      }
    }
    for (const [i, edges] of game.commands.entries()) {
      const next = signatures(edges, belief);
      if (next === null) {
        continue;
      }
      rules.push([head, ...[...next.values()].map(intern)]);
      labels.push(i);
    }
  }
  return {
    basis: { atoms: beliefs.length, inputs: [], rules },
    beliefs,
    labels,
  };
}

export function search(game) {
  const { basis, beliefs, labels } = compile(game);
  const value = interpret(basis);
  const rows = beliefs.map((belief, i) => {
    const reason = value.why(0, i);
    return [belief, reason.sign === 1 ? reason.rank - 1 : null, []];
  });
  for (const [i, [head, ...needs]] of basis.rules.entries()) {
    const [, d, best] = rows[head];
    if (d === null) {
      continue;
    }
    let cost = 0;
    for (const j of needs) {
      const r = rows[j][1];
      cost = r === null ? Number.POSITIVE_INFINITY : Math.max(cost, r + 1);
    }
    if (d === cost) {
      best.push(labels[i]);
    }
  }
  return {
    evidence: value.evidence,
    certificate: { basis: structuredClone(game), rows: structuredClone(rows) },
  };
}
export function plan(game) {
  return search(game).certificate;
}
