// The initial argument is the state, which can be any value. A check
// supplies a verdict, optionally a successor state, a nonnegative safe
// integer cost and an array of trace entries. Keep the full event even
// on rejection, failure or blockage. Only rejection permits another ask.
export function search(candidates, check, initial) {
  const events = [],
    trace = [];
  let cost = 0,
    state = initial;
  for (const [index, witness] of candidates.entries()) {
    const event = check(witness, state);
    const { kind, cost: paid = 0, trace: entries = [] } = event;
    if (!["accept", "reject", "error", "blocked"].includes(kind)) {
      throw new TypeError("Unknown verdict");
    }
    if (
      !Number.isSafeInteger(paid) ||
      paid < 0 ||
      !Number.isSafeInteger(cost + paid)
    ) {
      throw new RangeError("Invalid check cost");
    }
    cost += paid;
    if (!Array.isArray(entries)) {
      throw new TypeError("Expected a trace array");
    }
    for (const entry of entries) {
      trace.push(entry);
    }
    events.push(event);
    if (Object.hasOwn(event, "state")) {
      state = event.state;
    }
    if (kind === "accept") {
      return { kind, index, witness, state, cost, trace, events };
    }
    if (kind !== "reject") {
      return { kind, index: -1, witness: null, state, cost, trace, events };
    }
  }
  return {
    kind: "reject",
    index: -1,
    witness: null,
    state,
    cost,
    trace,
    events,
  };
}

export const singleton = (witness, check, initial) =>
  search([witness], check, initial);

// Oracle
const labels = ["accept", "reject", "error", "blocked"];
function requireEqual(a, b) {
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(JSON.stringify({ actual: a, expected: b }));
  }
}

// The ordered history is a decimal number starting at 7. The latest
// candidate id sets the price for the next request. A failed request
// still pays and records its state change.
function ask({ id, kind }, state) {
  const cost = state % 10;
  const event = {
    kind,
    state: 10 * state + id,
    cost,
    trace: [
      ["pay", cost],
      ["ask", id],
    ],
  };
  if (kind === "error") {
    event.error = { id };
  }
  return event;
}

// Independent static construction from the full sequence. No progression
// through the answer of a previous check or callback into the interpreter.
function expected(words) {
  const i = words.findIndex((w) => w.kind !== "reject");
  const prefix = i < 0 ? words : words.slice(0, i + 1);
  const history = ["7", ...prefix.map((w) => String(w.id))];
  const kind = words[i]?.kind ?? "reject";
  const index = kind === "accept" ? i : -1;
  const events = prefix.map((w, j) => {
    const cost = Number(history[j]);
    return {
      kind: w.kind,
      state: Number(history.slice(0, j + 2).join("")),
      cost,
      trace: [
        ["pay", cost],
        ["ask", w.id],
      ],
      ...(w.kind === "error" ? { error: { id: w.id } } : {}),
    };
  });
  return {
    kind,
    index,
    witness: words[index] ?? null,
    state: Number(history.join("")),
    cost: history.slice(0, -1).reduce((s, d) => s + Number(d), 0),
    trace: events.flatMap((x) => x.trace),
    events,
  };
}

// A rejected prefix contributes its observations and its final state.
// In every other case the suffix is deliberately left unrequested.
function split(words, at, check) {
  const p = search(words.slice(0, at), check, 7);
  if (p.kind !== "reject") {
    return p;
  }
  const q = search(words.slice(at), check, p.state);
  return {
    ...q,
    index: q.index === -1 ? -1 : at + q.index,
    cost: p.cost + q.cost,
    trace: p.trace.concat(q.trace),
    events: p.events.concat(q.events),
  };
}

function verify(words, run) {
  const issued = [];
  const result = run((w, state) => {
    if (w !== words[issued.length]) {
      throw new Error("Unexpected candidate");
    }
    const event = ask(w, state);
    issued.push(event);
    return event;
  });
  if (
    issued.length !== result.events.length ||
    issued.some((x, i) => x !== result.events[i]) ||
    result.witness !== (words[result.index] ?? null)
  ) {
    throw new Error("Lost request or identity");
  }
  return result;
}

export function oracle() {
  let words = 0,
    splits = 0,
    singletons = 0,
    order = 0,
    changedWinner = 0,
    changedVerdict = 0,
    hiddenError = 0,
    hiddenBlock = 0,
    paidFailures = 0;
  const stops = { accept: 0, reject: 0, error: 0, blocked: 0 };
  for (let n = 0; n <= 6; n++) {
    for (let k = 0; k < 4 ** n; k++) {
      const input = Array.from({ length: n }, (_, j) => ({
        id: j + 1,
        kind: labels[(k >> (2 * j)) & 3],
      }));
      const reference = expected(input);
      const outcome = verify(input, (check) => search(input, check, 7));
      requireEqual(outcome, reference);
      words++;
      stops[outcome.kind]++;
      for (let j = 0; j <= n; j++) {
        requireEqual(
          verify(input, (check) => split(input, j, check)),
          reference
        );
        splits++;
      }
      if (n === 1) {
        requireEqual(
          verify(input, (check) => singleton(input[0], check, 7)),
          reference
        );
        singletons++;
      }
      if (outcome.kind === "accept") {
        const later = input.slice(outcome.index + 1);
        hiddenError += Number(later.some((w) => w.kind === "error"));
        hiddenBlock += Number(later.some((w) => w.kind === "blocked"));
      }
      if (outcome.kind === "blocked" || outcome.kind === "error") {
        const wrong = search(
          input,
          (w, state) => {
            const e = ask(w, state);
            return e.kind === "reject"
              ? e
              : { ...e, cost: 0, trace: e.trace.slice(1) };
          },
          7
        );
        requireEqual(
          [wrong.kind, wrong.state],
          [reference.kind, reference.state]
        );
        if (
          wrong.cost >= reference.cost ||
          wrong.trace.length + 1 !== reference.trace.length
        ) {
          throw new Error("Failure charge is undetectable");
        }
        paidFailures++;
      }
      const reversed = input.toReversed();
      const other = verify(reversed, (check) => search(reversed, check, 7));
      requireEqual(other, expected(reversed));
      order += Number(
        JSON.stringify(outcome.trace) !== JSON.stringify(other.trace)
      );
      changedVerdict += Number(outcome.kind !== other.kind);
      changedWinner += Number(
        outcome.index !== -1 &&
          other.index !== -1 &&
          outcome.witness !== other.witness
      );
    }
  }
  return {
    words,
    splits,
    singletons,
    stops,
    order,
    changedVerdict,
    changedWinner,
    hiddenError,
    hiddenBlock,
    paidFailures,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(oracle()));
}
