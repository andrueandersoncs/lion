// An ordered list of universally quantified implications. Each atom is
// [mask, bound index]. A missing premise denotes truth. Search asks for
// the first witness of failure. Checking receives the relevant inputs.
export const rules = [
  { phase: "initiation", over: "initIndices", require: ["invMask", "idx"] },
  {
    phase: "consecution",
    over: "edges",
    given: ["invMask", "u"],
    require: ["invMask", "v"],
  },
  {
    phase: "safety",
    over: "states",
    given: ["invMask", "i"],
    require: ["propMask", "i"],
    optional: true,
  },
];

const indent = (n, block) =>
  block
    .split("\n")
    .map((line) => (line ? " ".repeat(n) + line : ""))
    .join("\n");
const title = (name) => name[0].toUpperCase() + name.slice(1);
const domains = {
  initIndices: { cursor: "idx", range: "const idx of indexed.initIndices" },
  edges: { cursor: "[u, v]", range: "const [u, v] of indexed.edges" },
  states: {
    cursor: "i",
    range: "let i = 0; i < indexed.states.length; i += 1",
  },
};
function fields(r) {
  const used = new Set([r.require[0]]);
  if (r.given) {
    used.add(r.given[0]);
  }
  if (r.over !== "states") {
    used.add(r.over);
  }
  return [...used].sort();
}
const atom = ([mask, index]) => `${mask}[${index}]`;
const violation = (r) =>
  `${r.given ? `${atom(r.given)} && ` : ""}!${atom(r.require)}`;
const variable = (r) => r.require[0];
function search(r) {
  const { cursor, range } = domains[r.over];
  const witness =
    r.over === "edges"
      ? `{
        from: indexed.states[u],
        to: indexed.states[v],
      }`
      : `indexed.states[${cursor}]`;
  const loop = `for (${range}) {
  if (${violation(r)}) {
    return {
      counterexample: ${witness},
      k: 1,
      phase: "${r.phase}",
      proved: false,
    };
  }
}`;
  return r.optional
    ? `if (${variable(r)} !== undefined) {
${indent(2, loop)}
}`
    : loop;
}

const wellFormed = (mask) => `isBoolMask(${mask}, stateCount)`;
function validate(r) {
  const { cursor, range } = domains[r.over];
  const verdict = `if (${violation(r)}) {
      return false;
    }`;
  if (!r.given) {
    return `return (
    ${wellFormed(variable(r))} &&
    isIndexArray(${r.over}, stateCount) &&
    ${r.over}.length > 0 &&
    ${r.over}.every((${cursor}) => ${atom(r.require)} === true)
  );`;
  }
  const [premise] = r.given;
  const pairs = r.over === "edges";
  const constraint = pairs
    ? `Array.isArray(${r.over})`
    : wellFormed(variable(r));
  const header = pairs
    ? `const edge of ${r.over}`
    : range.replace("indexed.states.length", "stateCount");
  const binding = pairs
    ? `const pair = readIndexPair(edge, stateCount);
    if (pair === undefined) {
      return false;
    }
    const ${cursor} = pair;
    `
    : "";
  return `if (
    !(
      ${wellFormed(premise)} &&
      ${premise}.some(Boolean) &&
      ${constraint}
    )
  ) {
    return false;
  }
  for (${header}) {
    ${binding}${verdict}
  }
  return true;`;
}

const replay = (r) => `const verifyFinite${title(r.phase)} = (
  cert: Record<string, unknown>,
  stateCount: number
): boolean => {
  const { ${fields(r).join(", ")} } = cert;
  ${validate(r)}
};`;

function project(r) {
  const items = [...fields(r), "kind", "phase", "stateCount"].sort();
  function entry(k) {
    if (k === "kind") {
      return 'kind: "finite-state-check" as const';
    }
    if (k === "phase") {
      return `phase: "${r.phase}" as const`;
    }
    return k === r.over ? `${k}: indexed.${k}` : k;
  }
  const record = `${r.phase}: {
${indent(2, items.map((k) => `${entry(k)},`).join("\n"))}
},`;
  return r.optional
    ? `...(${variable(r)} === undefined
  ? {}
  : {
${indent(6, record)}
    }),`
    : record;
}

export function generate(frame, rows = rules) {
  const proof = Object.fromEntries(rows.map((r) => [r.phase, project(r)]));
  proof.kind = 'kind: "inductive-invariant" as const,';
  const slots = {
    replay: rows.map(replay).join("\n\n"),
    dispatch: rows
      .map(
        (r) => `    case "${r.phase}":
      return verifyFinite${title(r.phase)}(cert, stateCount);`
      )
      .join("\n"),
    search: indent(2, rows.map(search).join("\n")),
    record: indent(
      8,
      Object.keys(proof)
        .sort()
        .map((k) => proof[k])
        .join("\n")
    ),
  };
  return frame.replace(/\/\*#(\w+)\*\//g, (_, key) => slots[key]);
}
