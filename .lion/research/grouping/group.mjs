// Finite total relations with one binding per tuple. The view is a
// relation application whose arguments are distinct logic variables.
const quote = (x) => ["quote", x];
const key = (x) => JSON.stringify(x);
const same = (a, b) => key(a) === key(b);
const count = (xs, v) => xs.filter((y) => y === v).length;
function fresh(source) {
  const used = new Set();
  JSON.stringify(source, (_, x) => {
    if (typeof x === "string") {
      used.add(x);
    }
    return x;
  });
  let n = 0;
  return () => {
    while (used.has(`display_count_${n}`)) {
      n++;
    }
    return `display_count_${n++}`;
  };
}
export function grouping(createSession, source) {
  const { program, actions, budget, view, column, selected } =
    structuredClone(source);
  const [relation, ...vars] = view,
    v = vars[column],
    x = vars.find((q) => q !== v);
  if (
    !(x && v) ||
    new Set(vars).size !== vars.length ||
    !vars.every((q) => /^\?[a-zA-Z][a-zA-Z_0-9]*$/.test(q)) ||
    selected.length !== vars.length
  ) {
    throw new TypeError("Invalid projection");
  }
  const value = selected[column],
    name = fresh(source);
  const totals = name(),
    groups = name();
  const definitions = [
    ["relation", totals, ["size"]],
    ["relation", groups, ["member", "size"]],
    ["rule", [totals, ["aggregate/count", x]], view],
    ["rule", [groups, v, ["aggregate/count", x]], view],
  ];
  function open(src) {
    const session = createSession();
    session.evalSync(src);
    return (t) => session.evalSync(t);
  }
  const run = open([...program, ...definitions]);
  const query = { values: ["find", v, view], rows: ["query", view] };
  function read(evalAt, edits = []) {
    const { values, rows } = evalAt(
      edits.length ? ["assuming", ...edits, query] : query
    );
    return {
      values,
      bindings: rows.map((row) => vars.map((q) => row[q.slice(1)])),
    };
  }
  const before = read(run);
  const keep = before.values.filter((y) => y !== value);
  const group = (y) => [groups, y, count(keep, y)];
  const targets = [...new Set(keep)].map(group);
  const empty = (a) => ["not", ["exists", ["?n"], [...a, "?n"]]];
  const goals = {
    remove: ["not", [relation, ...selected]],
    absent: empty([groups, value]),
    single: [groups, value, 1],
    protect: keep.length
      ? ["and", [totals, keep.length], ...targets]
      : empty([totals]),
  };
  const request = (goal) => quote({ goal, budget, actions, preserve: [] });
  const check = (goal, p) => run(["plan/verify?", request(goal), quote(p)]);
  function plan(k) {
    const goal = goals[k],
      proposal = run(["plan/make-true", request(goal)]);
    if (!check(goal, proposal)) {
      throw new Error("Rejected plan");
    }
    if (proposal.status !== "optimal") {
      return { proposal };
    }
    const replay = run([
      "plan/replay",
      request(goal),
      quote(proposal),
      proposal.digest,
    ]);
    const after = read(open(replay));
    return { proposal, after };
  }
  function evidence(claim) {
    const proof = run(["proof/prove", claim]);
    const reason = run(["why", claim]);
    const valid = run(["proof/valid?", quote(proof), quote(claim)]);
    if (
      proof.proved !== valid ||
      !same(reason, proof.proof ?? proof.reason) ||
      !same(claim, reason.fact ?? reason.absent)
    ) {
      throw new Error("Evidence mismatch");
    }
    return { claim, reason, proof, valid };
  }
  const explain = (tuple) => evidence([relation, ...tuple]);
  const explainCount = (y) => evidence([groups, y, count(before.values, y)]);
  const preview = (indices) =>
    read(
      run,
      indices.map((i) => actions[i].edit)
    );
  return {
    before,
    goals,
    definitions,
    plan,
    check,
    preview,
    explain,
    explainCount,
  };
}
if (import.meta.main) {
  const source = await Bun.file(process.argv[2]).json();
  const { createSession } = await import(process.argv[3] ?? "@lionlang/core");
  const app = grouping(createSession, source);
  console.log(
    JSON.stringify({
      before: app.before,
      goals: app.goals,
      evidence: app.explain(source.selected),
      counts: app.explainCount(source.selected[source.column]),
      plans: Object.fromEntries(
        Object.keys(app.goals).map((k) => [k, app.plan(k)])
      ),
    })
  );
}
