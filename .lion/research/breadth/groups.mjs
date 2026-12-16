import { isDeepStrictEqual as same } from "node:util";
// Direct finite sources, a single nonempty group, safe integer data,
// no other rules. These are ordinary Lion rule heads.
export function groups(run, question) {
  const { rule, rows } = structuredClone(question);
  const [op, [out, ...columns], [relation, ...vars]] = rule;
  const valid = (term) => {
    if (!Array.isArray(term)) {
      return false;
    }
    const [name, arg, ...rest] = term;
    if (rest.length) {
      return false;
    }
    if (name === "aggregate/min" || name === "aggregate/max") {
      return vars.includes(arg);
    }
    return (
      (name === "aggregate/argMin" || name === "aggregate/argMax") &&
      Array.isArray(arg) &&
      arg.length === 3 &&
      arg[0] === "array/make" &&
      vars.includes(arg[1]) &&
      vars.includes(arg[2])
    );
  };
  if (
    ![rule, rule[1], rule[2], rows].every(Array.isArray) ||
    op !== "rule" ||
    rule.length !== 3 ||
    !columns.length ||
    !columns.every(valid) ||
    out !== "winners" ||
    relation !== "offer" ||
    !vars.every((v) => typeof v === "string" && /^\?[a-z][a-z0-9]*$/.test(v)) ||
    new Set(vars).size !== vars.length ||
    !rows.every(
      (r) =>
        Array.isArray(r) &&
        r.length === vars.length &&
        r.every((n) => Number.isSafeInteger(n) && !Object.is(n, -0))
    ) ||
    new Set(rows.map((r) => JSON.stringify(r))).size !== rows.length
  ) {
    throw new Error("Outside the finite selection contract");
  }
  const names = columns.map((_, i) => `selected${i}`);
  const width = new Set(columns.map((c) => JSON.stringify(c))).size;
  function answer(ids) {
    if (
      !Array.isArray(ids) ||
      ids.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= rows.length) ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error("Invalid group");
    }
    if (!ids.length) {
      return null;
    }
    const matches = run([
      "begin",
      ["relation", relation, vars.map((v) => v.slice(1))],
      ["relation", out, names],
      rule,
      ["fact", ...ids.map((i) => [relation, ...rows[i]])],
      ["query", [out, ...names.map((n) => `?${n}`)]],
    ]);
    if (matches.length !== 1) {
      throw new Error("Missing group");
    }
    const values = names.map((n) => matches[0][n]);
    if (!values.every(Number.isSafeInteger)) {
      throw new Error("Invalid group result");
    }
    return values;
  }
  function prove() {
    const instances = [];
    function take(start, ids) {
      if (ids.length) {
        instances.push({ ids, answer: answer(ids) });
      }
      if (ids.length === width) {
        return;
      }
      for (let i = start; i < rows.length; i++) {
        take(i + 1, [...ids, i]);
      }
    }
    take(0, []);
    return structuredClone({ rule, rows, width, instances });
  }
  return { answer, prove, check: (proof) => same(proof, prove()) };
}
if (import.meta.main) {
  const { evalLionSync } = await import(process.argv[3] ?? "@lionlang/core");
  const source = await Bun.file(process.argv[2]).json();
  const q = groups(evalLionSync, source);
  const proof = q.prove();
  const actual = q.answer(source.rows.map((_, i) => i));
  const witnesses = proof.instances
    .filter((r) => same(r.answer, actual))
    .sort((a, b) => a.ids.length - b.ids.length);
  console.log(
    JSON.stringify({
      actual,
      witness: witnesses[0],
      valid: q.check(proof),
      groups: proof.instances.length,
      answers: new Set(proof.instances.map((r) => JSON.stringify(r.answer)))
        .size,
    })
  );
}
