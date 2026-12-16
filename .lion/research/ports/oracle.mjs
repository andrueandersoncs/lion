// GF.PORTS. A prefix returns to port 0 or 1 in either world, or blocks.
// The two 5-bit fields of a code retain all those outcomes per start.
const block = 16;
const field = 31;
const size = 1024;
const bit = (x) => x === 0 || x === 1;

// One reply relates sources to destinations by a four-bit incidence matrix.
// Copy each reachable destination's entire effect to the incoming source.
// These sixteen maps are independent of the games and answer contracts.
const pull = Array.from({ length: 16 }, (_, matrix) => {
  const images = new Uint16Array(size);
  for (let code = 0; code < size; code++) {
    for (let edge = 0; edge < 4; edge++) {
      if (matrix & (1 << edge)) {
        const target = (code >> (5 * (edge & 1))) & field;
        images[code] |= target << (5 * (edge >> 1));
      }
    }
  }
  return images;
});

function compile(edges) {
  const matrix = [0, 0];
  let stopped = block | (block << 5);
  for (const edge of edges) {
    if (
      !(Array.isArray(edge) && edge.length === 3 && Array.from(edge).every(bit))
    ) {
      throw new TypeError("Expected a binary edge");
    }
    const [s, reply, t] = edge;
    matrix[reply] |= 1 << (2 * s + t);
    stopped &= ~(block << (5 * s));
  }
  return { stopped, left: pull[matrix[0]], right: pull[matrix[1]] };
}

export function closure({ states, commands }) {
  if (states !== 2) {
    throw new RangeError("Expected exactly two hidden states");
  }
  const moves = commands.map(compile);
  function step(k, leftCode, rightCode) {
    const move = moves[k];
    return move.stopped | move.left[leftCode] | move.right[rightCode];
  }
  // The prefix language has two ports even in games with one final answer.
  const first = 1 | (2 << 5);
  const second = first << 2;
  const codes = [first, second];
  const trees = new Array(size);
  trees[first] = -1;
  trees[second] = -2;
  function combine(a, b) {
    for (let k = 0; k < moves.length; k++) {
      const code = step(k, a, b);
      if (trees[code] === undefined) {
        codes.push(code);
        trees[code] = [k, trees[a], trees[b]];
      }
    }
  }
  // Process the square of the growing list in successive shells. Each
  // ordered pair enters once, when both effects have been discovered.
  for (let i = 0; i < codes.length; i++) {
    for (let j = 0; j < i; j++) {
      combine(codes[i], codes[j]);
      combine(codes[j], codes[i]);
    }
    combine(codes[i], codes[i]);
  }
  return { codes, trees, step };
}

// l and r are whole verdict vectors for two complete continuations. A block
// prevents a guarantee but contributes no success. Both universal tests hold
// on the empty belief. Each holds on the union iff it holds at both starts.
export function verdict(code, l, r) {
  const a = code & 3;
  const b = (code >> 2) & 3;
  const c = (code >> 5) & 3;
  const d = (code >> 7) & 3;
  const yes0 = !(code & block) && l[a] && r[b];
  const yes1 = !(code & (block << 5)) && l[c] && r[d];
  const no0 = l[4 + a] && r[4 + b];
  const no1 = l[4 + c] && r[4 + d];
  return (
    17 |
    (yes0 << 1) |
    (yes1 << 2) |
    ((yes0 && yes1) << 3) |
    (no0 << 5) |
    (no1 << 6) |
    ((no0 && no1) << 7)
  );
}
