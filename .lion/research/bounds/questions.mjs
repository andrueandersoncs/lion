// A number names a supplied operand. The first operand of exists names
// the domain. There is no truth policy attached to the name of a consumer.
export const questions = {
  not: ["not", 0],
  implies: ["not", ["and", 0, ["not", 1]]],
  forall: ["not", ["exists", 0, ["not", 1]]],
};

// A request tree. Each node chooses its continuation from the result
// of one read. A negative occurrence interchanges both the bound and
// the continuations. The domain handler controls how rows are visited.
export function request(term, upper, yes = true, no = false) {
  if (typeof term === "number") {
    return { operand: term, upper, yes, no };
  }
  const [op, a, b] = term;
  switch (op) {
    case "not":
      return request(a, !upper, no, yes);
    case "and":
      return request(a, upper, request(b, upper, yes, no), no);
    case "exists":
      return { domain: a, body: request(b, upper), upper, yes, no };
    default:
      throw new TypeError("Unsupported question");
  }
}

// The compiler may leave a compound counterexample as one solver read.
export function outer(term) {
  const [op, inside] = term;
  if (op !== "not" || term.length !== 2) {
    throw new TypeError("Expected a denial");
  }
  return { op, inside, demand: request([op, 0], false) };
}

// Infer the remaining observation by partitioning possible states of
// the child after observing whether its parent succeeded.
export function evidence(term, held) {
  const { demand } = outer(term);
  const cases = [
    [false, false],
    [false, true],
    [true, true],
  ].filter(
    (row) => (row[Number(demand.upper)] ? demand.yes : demand.no) === held
  );
  const label = ([lower, upper]) =>
    lower ? "held" : upper ? "undecided" : "missing";
  if (cases.length === 1) {
    return label(cases[0]);
  }
  for (const upper of [false, true]) {
    const values = cases.map((row) => row[Number(upper)]);
    if (cases.length === 2 && values[0] !== values[1]) {
      return {
        upper,
        yes: label(cases[Number(values[1])]),
        no: label(cases[Number(values[0])]),
      };
    }
  }
  throw new TypeError("No distinguishing read");
}
