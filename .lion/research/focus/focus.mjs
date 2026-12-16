// The source is one native database, its named view and the projected
// member. Each distinct relational binding contributes one display row.
// Inputs here are trusted, finite, total, and have plain scalar names.
const quote = (x) => ["quote", x];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const neg = (a) => ["not", a];
const both = (a, b) =>
  a === false || b === false
    ? false
    : a === true
      ? b
      : b === true
        ? a
        : ["and", a, b];
const either = (a, b) =>
  a === true || b === true
    ? true
    : a === false
      ? b
      : b === false
        ? a
        : ["or", a, b];

// Compose a predicate on the output with a finite view. Merge equal
// branches and use ordinary total Boolean laws to avoid constant arms.
export function pullback(atoms, test) {
  if (!atoms.length) {
    throw new Error("Need a ground atom to express a constant");
  }
  function decide(i, present) {
    if (i === atoms.length) {
      return test(present);
    }
    const yes = decide(i + 1, [...present, i]),
      no = decide(i + 1, present);
    if (same(yes, no)) {
      return yes;
    }
    const x = atoms[i];
    return either(both(x, yes), both(neg(x), no));
  }
  const f = decide(0, []);
  if (typeof f !== "boolean") {
    return f;
  }
  const a = atoms[0];
  return [f ? "or" : "and", a, neg(a)];
}

function open(createSession, program) {
  const s = createSession();
  s.evalSync(program);
  return (t) => s.evalSync(t);
}
const scalar = (x) =>
  (typeof x === "string" && !x.startsWith("?")) ||
  typeof x === "boolean" ||
  Number.isSafeInteger(x);
export function viewOf(view, column) {
  const [name, ...vars] = view;
  if (
    !vars[column] ||
    new Set(vars).size !== vars.length ||
    !vars.every((v) => /^\?[a-zA-Z][a-zA-Z_0-9]*$/.test(v))
  ) {
    throw new Error("Use a distinct variable for each column");
  }
  const rows = ["query", view],
    display = ["find", vars[column], view];
  const atom = (tuple) => [name, ...tuple];
  const membership = (value) => {
    const variables = vars.filter((_, i) => i !== column);
    const match = atom(vars.map((v, i) => (i === column ? value : v)));
    return variables.length ? ["exists", variables, match] : match;
  };
  function read(evaluate, edits = []) {
    const fields = { rows, display };
    const result = evaluate(
      edits.length ? ["assuming", ...edits, fields] : fields
    );
    return {
      values: result.display,
      bindings: result.rows.map((r) => vars.map((v) => r[v.slice(1)])),
    };
  }
  return { atom, read, membership };
}

export function focus(createSession, source) {
  const { program, view, column, actions, selected, budget } =
    structuredClone(source);
  const evaluate = open(createSession, program);
  const { read, atom, membership } = viewOf(view, column);
  if (
    !(
      Array.isArray(selected) &&
      selected.length === view.length - 1 &&
      selected.every(scalar)
    )
  ) {
    throw new Error("Need a ground selection");
  }
  const value = selected[column],
    before = read(evaluate);
  const why = (tuple) => {
    const claim = atom(tuple);
    const reason = evaluate(["why", claim]);
    const proof = evaluate(["proof/prove", claim]);
    const valid = evaluate(["proof/valid?", quote(proof)]);
    if (
      proof.proved !== valid ||
      !same(
        claim,
        (proof.proof ?? proof.reason)?.fact ?? proof.reason?.absent
      ) ||
      !same(proof.proof ?? proof.reason, reason)
    ) {
      throw new Error("Unverified binding");
    }
    return { claim, reason, proof, valid };
  };
  // Derive the domain by evaluating the view in every allowed history.
  // Ground, unconditional, independent edits here may be used once each.
  const possible = new Map([[JSON.stringify(selected), selected]]);
  const previews = [];
  function explore(prefix, rest) {
    const state = prefix.length
      ? read(
          evaluate,
          prefix.map((a) => a.edit)
        )
      : before;
    for (const t of state.bindings) {
      if (!t.every(scalar)) {
        throw new Error("Non-scalar result");
      }
      possible.set(JSON.stringify(t), t);
    }
    previews.push({ actions: prefix.map((a) => a.id), state });
    for (const a of rest) {
      explore(
        [...prefix, a],
        rest.filter((b) => b !== a)
      );
    }
  }
  explore([], actions);
  const tuples = [...possible.values()];
  const matches = (state) =>
    state.bindings.map((t) => {
      const i = tuples.findIndex((b) => same(b, t));
      if (i < 0) {
        throw new Error("Unknown binding");
      }
      return i;
    });
  const occurrence = (i) => tuples[i][column];
  const count = (xs, y) => xs.filter((i) => occurrence(i) === y).length;
  const others = [...new Set(tuples.map((t) => t[column]))].filter(
    (x) => x !== value
  );
  const current = matches(before);
  const keep = (xs) => others.every((y) => count(xs, y) === count(current, y));
  const requirements = {
    remove: (xs) => !xs.includes(0),
    absent: (xs) => count(xs, value) === 0,
    single: (xs) => count(xs, value) === 1,
    protect: (xs) => count(xs, value) === 0 && keep(xs),
  };
  const atoms = tuples.map(atom);
  const goals = Object.fromEntries(
    Object.entries(requirements).map(([name, test]) => [
      name,
      pullback(atoms, test),
    ])
  );
  const request = (goal) => ["quote", { goal, budget, actions, preserve: [] }];
  const cost = (goal) => evaluate(["plan/make-true", request(goal)]);
  const check = (goal, proposal) =>
    evaluate(["plan/verify?", request(goal), quote(proposal)]);
  function plan(key) {
    const goal = goals[key],
      proposal = cost(goal);
    if (!check(goal, proposal)) {
      throw new Error("Unverified plan");
    }
    if (proposal.status !== "optimal") {
      return { proposal };
    }
    const replay = evaluate([
      "plan/replay",
      request(goal),
      quote(proposal),
      proposal.digest,
    ]);
    const after = read(open(createSession, replay));
    if (!requirements[key](matches(after))) {
      throw new Error("Replay missed the requested change");
    }
    return { proposal, after };
  }
  return {
    before,
    previews,
    tuples,
    goals,
    why,
    plan,
    cost,
    check,
    exists: membership(value),
  };
}
if (import.meta.main) {
  const file = await Bun.file(process.argv[2]).json();
  const { createSession } = await import(process.argv[3] ?? "@lionlang/core");
  const answer = focus(createSession, file);
  const plans = Object.keys(answer.goals).map((k) => [k, answer.plan(k)]);
  console.log(
    JSON.stringify({
      before: answer.before,
      goals: answer.goals,
      evidence: answer.tuples.map(answer.why),
      plans: Object.fromEntries(plans),
    })
  );
}
