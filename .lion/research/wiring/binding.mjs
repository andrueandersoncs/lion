// One port per occurrence, one group per name. The caller supplies distinct
// fresh names for anonymous occurrences. A literal is a private bound name.
// Require dense fixed-width rows of ground values and an equivalence on them.
export function ports(names) {
  const blocks = new Map();
  for (const [index, name] of names.entries()) {
    if (!blocks.has(name)) {
      blocks.set(name, []);
    }
    blocks.get(name).push(index);
  }
  return blocks;
}
export function binding(names, given, same) {
  const blocks = ports(names);
  const anchors = [],
    fresh = [],
    edges = [];
  for (const [name, indices] of blocks) {
    if (given.has(name)) {
      for (const j of indices) {
        anchors.push([j, given.get(name)]);
      }
    } else {
      const [first, ...rest] = indices;
      fresh.push([name, first]);
      for (const j of rest) {
        edges.push([first, j]);
      }
    }
  }
  const width = (row) => {
    if (row.length !== names.length) {
      throw new RangeError("Wrong relation width");
    }
  };
  const known = (row) => {
    width(row);
    return anchors.every(([j, value]) => same(row[j], value));
  };
  // Do not replace a value already supplied by the caller, even with an
  // equal value. Copy the first occurrence, keeping the original object.
  function* answers(rows, debit = () => {}) {
    for (const [slot, row] of rows.entries()) {
      if (!known(row)) {
        continue;
      }
      debit(slot);
      if (!edges.every(([left, right]) => same(row[left], row[right]))) {
        continue;
      }
      const answer = new Map(given);
      for (const [name, first] of fresh) {
        answer.set(name, row[first]);
      }
      yield { slot, answer };
    }
  }
  // These are exact on answers up to the declared equivalence. The public
  // identity of a producer's representative is a stronger requirement.
  const emit = (answer) => {
    if (answer.size !== given.size + fresh.length) {
      return;
    }
    for (const [name, value] of given) {
      if (!(answer.has(name) && same(answer.get(name), value))) {
        return;
      }
    }
    for (const [name] of fresh) {
      if (!answer.has(name)) {
        return;
      }
    }
    return names.map((name) => answer.get(name));
  };
  function check(row, answer) {
    width(row);
    const produced = emit(answer);
    return (
      produced !== undefined &&
      row.every((value, i) => same(value, produced[i]))
    );
  }
  return {
    anchors,
    fresh,
    edges,
    known,
    answers,
    emit,
    check,
    countSuffices: edges.length === 0,
  };
}
