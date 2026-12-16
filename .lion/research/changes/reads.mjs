// Interpret a decision as a read protocol. The successful trace discloses
// precisely the positive replies needed to repeat that trace under deletions.
export function trace(program, initial, keep = () => true) {
  const reads = [];
  let part = program;
  while (Array.isArray(part)) {
    const [index, yes, no] = part;
    const reply = initial[index] && keep(index);
    reads.push([index, reply]);
    part = reply ? yes : no;
  }
  return { value: part, reads };
}
export function observe({ program, initial }) {
  if (
    !(
      Array.isArray(initial) &&
      [...initial].every((x) => typeof x === "boolean")
    )
  ) {
    throw new Error("Invalid input");
  }
  const count = initial.length;
  function inspect(p) {
    if (typeof p === "boolean") {
      return;
    }
    if (
      !Array.isArray(p) ||
      p.length !== 3 ||
      !Number.isSafeInteger(p[0]) ||
      p[0] < 0 ||
      p[0] >= count
    ) {
      throw new Error("Invalid decision");
    }
    inspect(p[1]);
    inspect(p[2]);
  }
  inspect(program);
  return {
    count,
    probe(keep) {
      const { value, reads } = trace(program, initial, keep);
      if (!value) {
        return null;
      }
      const support = new Set();
      for (const [index, positive] of reads) {
        if (positive) {
          support.add(index);
        }
      }
      return [...support];
    },
  };
}
