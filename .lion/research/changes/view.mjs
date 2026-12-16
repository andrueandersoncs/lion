// Compile one stratum of ground rules to the finite question calculus.
// Expose both the native bounded projection and a separate certificate of
// the real minimum. Editable facts are ground and have one string column.
import { compile, search, verify } from "./solve.mjs";

const key = (x) => JSON.stringify(x);
const need = (x) => {
  if (!x) {
    throw new Error("Unsupported ground program");
  }
};
function problem(sequence) {
  const [start, ...declarations] = sequence;
  need(start === "begin");
  const columns = {},
    rules = [],
    facts = [];
  for (const [op, ...args] of declarations) {
    if (op === "relation") {
      need(args[1].length === 1 && !Object.hasOwn(columns, args[0]));
      columns[args[0]] = 1;
    } else if (op === "fact") {
      facts.push(...args);
    } else {
      need(op === "rule" && args.length >= 2);
      rules.push([op, ...args]);
    }
  }
  const head = rules[0][1];
  const atom = (t) =>
    Array.isArray(t) &&
    t.length === 2 &&
    typeof t[1] === "string" &&
    !t[1].startsWith("?") &&
    t[0] !== head[0] &&
    Object.hasOwn(columns, t[0]);
  need(Object.hasOwn(columns, head[0]) && facts.every(atom));
  for (const [, target, ...body] of rules) {
    need(key(target) === key(head) && body.every(atom));
  }
  // The match table keeps the last representative of a full binding key.
  // Reverse the clauses so the first matching ground rule supplies evidence.
  const clauses = rules.map(([, , ...body]) => ["and", ...body]).reverse();
  return {
    instance: { columns, facts, goal: ["or", ...clauses] },
    head,
    rules,
  };
}
const order = (a, b) => (key(a) < key(b) ? -1 : Number(key(a) > key(b)));
function native(get, compare) {
  const first = get([]);
  const holds = first !== null,
    critical = [],
    redundant = [],
    pairs = new Map(),
    cuts = [];
  for (const x of first ?? []) {
    const second = get([x]);
    if (second === null) {
      critical.push(x);
      cuts.push([x]);
      continue;
    }
    redundant.push(x);
    for (const y of second) {
      const pair = [x, y].sort(compare);
      if (pairs.size < 64) {
        pairs.set(key(pair), pair);
      }
    }
  }
  if (!critical.length) {
    for (const pair of pairs.values()) {
      if (get(pair) === null) {
        cuts.push(pair);
      }
    }
  }
  return {
    critical,
    holds,
    minCutSize: holds ? (cuts[0]?.length ?? null) : 0,
    minimalCuts: cuts,
    redundant,
    resilient: holds && !critical.length,
  };
}
export function analyze(sequence, budget) {
  const { instance, head } = problem(sequence);
  const { probe } = compile(instance);
  const get = (removed) => probe((i) => !removed.includes(i));
  const receipt = search(instance, budget);
  const compare = (i, j) => order(instance.facts[i], instance.facts[j]);
  const data = native(
    (removed) => get(removed)?.sort(compare) ?? null,
    compare
  );
  const rows = (ids) => ids.map((i) => instance.facts[i]);
  const sensitivity = {
    ...data,
    critical: rows(data.critical),
    redundant: rows(data.redundant),
    minimalCuts: data.minimalCuts.map(rows).sort(order),
  };
  return {
    head,
    sensitivity,
    receipt,
    verified: verify(instance, receipt),
    proposals: receipt.cuts?.map((ids) => rows(ids).sort(order)).sort(order),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(analyze(JSON.parse(process.argv[2]))));
}
