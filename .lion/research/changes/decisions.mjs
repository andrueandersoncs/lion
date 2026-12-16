// GF.READS. Closed ground rules over scalar data. Each clause is tried
// in declaration order and each body in source order. These are the reads
// of this compiler's Boolean interpreter, not a trace of Lion's optimizer.
const reserved = new Set(
  "begin define eval quote lambda cond match relation schema rule fact retract query find assuming exists forall some why was not and or implies = != in snapshot invariant set! delay __proto__".split(
    " "
  )
);

function requireForm(ok) {
  if (!ok) {
    throw new Error("Unsupported ground program");
  }
}

// Each compiled expression takes its two continuations. A read remains
// observable even when both continuations yield the same value.
const success = (yes) => yes;
const failure = (_, no) => no;

function chain(op, tests) {
  const identity = op === "and" ? success : failure;
  const stop = op === "and" ? failure : success;
  const live = [];
  for (const test of tests) {
    if (test !== identity) {
      live.push(test);
    }
    if (test === stop) {
      break;
    }
  }
  if (live.length <= 1) {
    return live[0] ?? identity;
  }
  return (yes, no) =>
    op === "and"
      ? live.reduceRight((next, run) => run(next, no), yes)
      : live.reduceRight((next, run) => run(yes, next), no);
}

export function instructions(sequence, target) {
  requireForm(Array.isArray(sequence) && sequence[0] === "begin");
  const arity = new Map();
  const alternatives = new Map();
  const facts = [];
  const slots = new Set();
  function scalar(x) {
    return (
      x === null ||
      typeof x === "boolean" ||
      Number.isFinite(x) ||
      (typeof x === "string" && !x.startsWith("?") && !arity.has(x))
    );
  }
  function key(atom) {
    requireForm(Array.isArray(atom));
    const [name, ...args] = atom;
    requireForm(arity.get(name) === args.length && args.every(scalar));
    return JSON.stringify(atom);
  }
  function add(id, clause) {
    if (!alternatives.has(id)) {
      alternatives.set(id, []);
    }
    alternatives.get(id).push(clause);
  }
  for (const form of sequence.slice(1)) {
    requireForm(Array.isArray(form));
    const [op, head, ...body] = form;
    if (op === "relation") {
      requireForm(
        typeof head === "string" &&
          head.length > 0 &&
          !head.startsWith("?") &&
          !reserved.has(head) &&
          !arity.has(head)
      );
      const [columns] = body;
      requireForm(
        body.length === 1 &&
          Array.isArray(columns) &&
          columns.every((x) => typeof x === "string")
      );
      arity.set(head, columns.length);
    } else if (op === "fact") {
      for (const fact of [head, ...body]) {
        const id = key(fact);
        requireForm(!slots.has(id));
        slots.add(id);
        add(id, facts.length);
        facts.push(fact);
      }
    } else {
      requireForm(op === "rule" && body.length > 0);
      add(key(head), ["and", ...body]);
    }
  }

  function expression(test) {
    if (typeof test === "boolean") {
      return test ? success : failure;
    }
    requireForm(Array.isArray(test));
    const [op, ...args] = test;
    if (op === "not") {
      requireForm(args.length === 1);
      const inner = expression(args[0]);
      if (inner === success) {
        return failure;
      }
      if (inner === failure) {
        return success;
      }
      return (yes, no) => inner(no, yes);
    }
    if (op === "and" || op === "or") {
      return chain(op, args.map(expression));
    }
    return compile(key(test));
  }
  const compiled = new Map();
  const active = new Set();
  function compile(id) {
    if (compiled.has(id)) {
      return compiled.get(id);
    }
    if (active.has(id)) {
      throw new Error("Cyclic ground rule");
    }
    active.add(id);
    const choices = (alternatives.get(id) ?? []).map((clause) =>
      typeof clause === "number"
        ? (yes, no) => [clause, yes, no]
        : expression(clause)
    );
    active.delete(id);
    const run = chain("or", choices);
    compiled.set(id, run);
    return run;
  }
  // Validate inactive clauses and untargeted rules before specializing.
  for (const id of alternatives.keys()) {
    compile(id);
  }
  return { facts, program: compile(key(target))(true, false) };
}
