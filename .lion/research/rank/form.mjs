// Each atom has zero or more alternative clauses. A clause is a list
// of required literals. Negative literal -1-i means the denial of i.
export function valid(program) {
  const many = (xs, f) => Array.isArray(xs) && Array.from(xs).every(f);
  const n = program?.length;
  return many(program, (rules) =>
    many(rules, (body) =>
      many(
        body,
        (x) => Number.isSafeInteger(x) && !Object.is(x, -0) && x >= -n && x < n
      )
    )
  );
}
