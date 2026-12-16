// Finite programs over two hidden states. Each command always takes two
// concrete continuations (reply 0 and reply 1), even if a reply is absent.
// The low two bits say "all executions succeed" at states 0 and 1.
// The high two say "no execution succeeds" at the same states.
const bit = (x) => x === 0 || x === 1;

function command(edges) {
  let enabled = 0;
  for (const edge of edges) {
    if (
      !(Array.isArray(edge) && edge.length === 3 && Array.from(edge).every(bit))
    ) {
      throw new TypeError("Expected binary source, reply and target");
    }
    enabled |= 1 << edge[0];
  }
  // A source without outgoing edges blocks, so it fails the guarantee and
  // admits no success. Each actual edge must preserve a universal test.
  return (left, right) => {
    let code = 12 | enabled;
    for (const [from, reply, to] of edges) {
      const child = reply === 0 ? left : right;
      if (!(child & (1 << to))) {
        code &= ~(1 << from);
      }
      if (!(child & (4 << to))) {
        code &= ~(4 << from);
      }
    }
    return code;
  };
}

const beliefs = [0, 1, 2, 3];
function verdicts(code) {
  const accepts = (mask) => beliefs.map((b) => (mask & b) === b);
  return [...accepts(code), ...accepts(code >> 2)];
}

export function oracle({ states, commands, answers }) {
  if (states !== 2) {
    throw new RangeError("Expected two states");
  }
  const apply = commands.map(command);
  const codes = [];
  const trees = [];
  function add(code, tree) {
    trees[code] = tree;
    codes.push(code);
  }
  for (const [i, support] of answers.entries()) {
    let yes = 0;
    for (const state of support) {
      if (!bit(state)) {
        throw new RangeError("Unknown state");
      }
      yes |= 1 << state;
    }
    const code = yes | ((3 ^ yes) << 2);
    if (trees[code] === undefined) {
      add(code, -1 - i);
    }
  }
  function combine(left, right) {
    for (let k = 0; k < apply.length; k++) {
      const code = apply[k](left, right);
      if (trees[code] === undefined) {
        add(code, [k, trees[left], trees[right]]);
      }
    }
  }
  // Every ordered pair is visited when its later member is popped. Processing
  // may append new codes. Each singleton has only three outcomes, hence at
  // most nine codes. By induction every finite tree factors through these.
  for (let i = 0; i < codes.length; i++) {
    for (let j = 0; j < i; j++) {
      combine(codes[i], codes[j]);
      combine(codes[j], codes[i]);
    }
    combine(codes[i], codes[i]);
  }
  return codes.map((code) => ({ tree: trees[code], results: verdicts(code) }));
}
