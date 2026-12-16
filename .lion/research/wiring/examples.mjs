import { ports } from "./binding.mjs";

// Each bit in an observation assigns a Boolean value to a position.
// Nontrivial cuts are oriented by keeping the first occurrence at false.
function* splits(rest, row, start = 0) {
  for (let i = start; i < rest.length; i++) {
    const changed = row.slice();
    changed[rest[i]] = true;
    yield changed;
    yield* splits(rest, changed, i + 1);
  }
}
export function examples(names) {
  const blocks = [...ports(names).values()];
  const result = [];
  const row = () => new Array(names.length).fill(false);
  // An injective binary code on the blocks. Reading a column across
  // positive examples gives its code, even for a singleton block.
  for (let mask = 1; mask < blocks.length; mask *= 2) {
    const yes = row();
    for (const [code, positions] of blocks.entries()) {
      if (Math.floor(code / mask) % 2) {
        for (const p of positions) {
          yes[p] = true;
        }
      }
    }
    result.push({ row: yes, accepted: true });
  }
  for (const [, ...tail] of blocks) {
    for (const no of splits(tail, row())) {
      result.push({ row: no, accepted: false });
    }
  }
  return result;
}

// Diagnose an arbitrary set of labelled examples against one target.
// A failed negative must violate precisely one block to isolate a split.
// Matching only the number of tests would accept repeated examples.
export function identifies(names, tests) {
  const blocks = [...ports(names).values()];
  const cuts = blocks.map(() => new Set());
  const signatures = blocks.map(() => "");
  for (const { row, accepted } of tests) {
    if (
      !Array.isArray(row) ||
      row.length !== names.length ||
      typeof accepted !== "boolean"
    ) {
      return false;
    }
    for (const value of row) {
      if (typeof value !== "boolean") {
        return false;
      }
    }
    let split,
      which = -1;
    for (const [i, [head, ...tail]] of blocks.entries()) {
      const code = tail.map((p) => Number(row[p] !== row[head])).join("");
      if (!code.includes("1")) {
        continue;
      }
      if (which >= 0) {
        which = -2;
        break;
      }
      which = i;
      split = code;
    }
    if (accepted !== (which === -1)) {
      return false;
    }
    if (accepted) {
      for (const [i, [head]] of blocks.entries()) {
        signatures[i] += Number(row[head]);
      }
    } else if (which >= 0) {
      cuts[which].add(split);
    }
  }
  return (
    new Set(signatures).size === blocks.length &&
    blocks.every((b, i) => cuts[i].size === 2 ** (b.length - 1) - 1)
  );
}
