// GF.STRATEGY. Enumerate partial public strategy trees, increasing the
// maximum path length until all shortest root choices have been tried.
// There is no table of values, transitions between beliefs, or policy
// shared between distinct public histories.
const id = (x) => Number.isSafeInteger(x) && x >= 0 && !Object.is(x, -0);
function validate({ states, initial, answers, commands }) {
  function state(s) {
    if (!id(s) || s >= states) {
      throw new RangeError("Unknown state");
    }
  }
  if (
    !(
      id(states) &&
      Array.isArray(initial) &&
      Array.isArray(answers) &&
      Array.isArray(commands)
    ) ||
    answers.length > 2 ** 31
  ) {
    throw new TypeError("Invalid finite game or answer encoding");
  }
  for (const s of initial) {
    state(s);
  }
  for (const answer of answers) {
    if (!Array.isArray(answer)) {
      throw new TypeError("Expected answer support");
    }
    for (const s of answer) {
      state(s);
    }
  }
  for (const transitions of commands) {
    if (!Array.isArray(transitions)) {
      throw new TypeError("Expected a command table");
    }
    for (const edge of transitions) {
      if (!Array.isArray(edge) || edge.length !== 3 || !id(edge[1])) {
        throw new TypeError("Expected a transition with a public reply");
      }
      state(edge[0]);
      state(edge[2]);
    }
  }
}

// A node represents one public history. Retain an endpoint for EVERY
// compatible hidden path, even repeated endpoints. Never make a different
// decision on two paths through that same node. Only a real reply branches.
function children(node, command) {
  const replies = new Map();
  for (const state of node.ends) {
    let moves = false;
    for (const [from, reply, to] of command) {
      if (state !== from) {
        continue;
      }
      moves = true;
      if (!replies.has(reply)) {
        replies.set(reply, []);
      }
      replies.get(reply).push(to);
    }
    if (!moves) {
      return null;
    }
  }
  const prior = [...node.prior, node.ends];
  return Array.from(replies.values(), (ends) => ({ ends, prior }));
}

const common = (ends, support) => ends.every((s) => support.includes(s));
// Repeated support permits splicing the later subtree into the earlier
// occurrence. This preserves success and can only shorten paths. If the
// earlier node is the root, the ENTIRE worst-case length strictly drops,
// so no shortest first choice is lost. Only prune ancestors on this path.
const repeats = ({ prior, ends }) =>
  prior.some((old) => common(old, ends) && common(ends, old));

// Each stack entry is the unfinished frontier of ONE candidate strategy.
// A node admitting an immediate return never needs expansion to meet a
// depth bound. If a frontier hits the horizon it might succeed later.
function attempt(root, forced, game, horizon) {
  const start = children(root, forced);
  if (!start) {
    return false;
  }
  const stack = [start];
  let open = false;
  while (stack.length) {
    const pending = stack.pop();
    if (!pending.length) {
      return true;
    }
    const node = pending.pop();
    if (game.answers.some((support) => common(node.ends, support))) {
      stack.push(pending);
    } else if (!repeats(node)) {
      if (node.prior.length === horizon) {
        open = true;
        continue;
      }
      for (const command of game.commands) {
        const next = children(node, command);
        if (next) {
          stack.push([...pending, ...next]);
        }
      }
    }
  }
  return open ? null : false;
}

export function direct(game) {
  validate(game);
  const impossible = { depth: null, best: [] };
  if (!game.initial.length) {
    return impossible;
  }
  const root = { ends: game.initial, prior: [] };
  const best = [];
  for (const [i, support] of game.answers.entries()) {
    if (common(game.initial, support)) {
      best.push(~i);
    }
  }
  if (best.length) {
    return { depth: 0, best };
  }
  for (let depth = 1; ; depth++) {
    let open = false;
    for (const [k, command] of game.commands.entries()) {
      const result = attempt(root, command, game, depth);
      if (result === null) {
        open = true;
      }
      if (result === true) {
        best.push(k);
      }
    }
    if (best.length) {
      return { depth, best };
    }
    if (!open) {
      return impossible;
    }
  }
}

export function* games() {
  for (let mask = 0; mask < 2 ** 16; mask++) {
    const commands = [[], []];
    for (let bit = 0; bit < 16; bit++) {
      if (mask & (1 << bit)) {
        commands[bit >> 3].push([(bit >> 2) & 1, (bit >> 1) & 1, bit & 1]);
      }
    }
    const copy = commands.map((c) => c.map((edge) => [...edge]));
    yield { states: 2, initial: [0, 1], answers: [[0]], commands };
    yield {
      states: 2,
      initial: [0, 1],
      answers: [[0], [1]],
      commands: copy,
    };
  }
}

if (import.meta.main) {
  console.log(JSON.stringify(direct(JSON.parse(process.argv[2]))));
}
