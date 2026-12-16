// Offline companion. Evaluate the examples in a built checkout before rendering.
import invariant from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { prepare, programs, scenarios } from "../../observations/cases.mjs";
import { grantClaim, verifyGrant, verifyLog } from "./certificates.mjs";
import { controls, read } from "./grant.mjs";
import { library, program } from "./language.mjs";
import { compare, slices } from "./metrics.mjs";
import { prepareMuseum } from "./museum.mjs";
import { sideBySide } from "./ports.mjs";

const systems = {
  lion: "Lion",
  observation: "Observations",
  candidate: "Finite folds",
};
const cases = {
  grant: {
    title: "Access grants",
    question: "Can we revoke the right grant without knowing its source?",
    scope:
      "Each world grants access through A or B. One policy reads the report, revokes that source and returns the old source. The model never changes a real grant.",
    notes: [
      "The report identifies the source in each world. A fixed choice would fail in one of them.",
      "Both sources report A. Revocation works in the A world and blocks in the B world.",
      "Each world can return either report. Keeping just the successes would turn a possibility into a false guarantee.",
      "A missing response blocks the command. Both tests reject the result, so their agreement alone cannot establish success.",
      "The starting assumptions are inconsistent. An empty list of worlds supplies no evidence for a guarantee.",
    ],
    limit:
      "The checker replays this fixed policy. The caller must keep the same policy across worlds and prevent access to hidden state.",
  },
  bisim: {
    title: "Cycles",
    question: "Can a client tell a loop from a two-node cycle?",
    scope:
      "Compare the labels at two roots, then follow every enabled child slot on this closed deterministic graph.",
    notes: [
      "Both roots read Mul. Every corresponding child also agrees, even though the graph contains cycles of different lengths.",
      "The root labels still agree. Follow right, then left. One child reads Const(1), the other Const(0).",
    ],
    limit:
      "Production returns ordered equivalent pairs. The other programs group roots and can show a distinguishing path. The test domain supplies all nodes.",
  },
  engineering: {
    title: "Dependencies",
    question: "Does the blast radius tell us the direct dependencies?",
    scope:
      "Compare two versions of PR 418. A direct target is one edge away. A reachable target is at least one edge away.",
    notes: [
      "Billing was already reachable. The shortcut changes direct dependencies, so a cache keyed by reachable targets loses information.",
      "Identical inputs give identical reads. This control alone cannot establish that the cache key works for other edits.",
      "The back edge makes the pull request reachable from itself. Its direct targets stay unchanged.",
    ],
    limit:
      "The sufficiency test compares only these two graphs. Production evaluates both queries inside the same hypothetical scope and checks restoration.",
  },
  ontology: {
    title: "Shipments",
    question: "Can a shipment split disappear from the dashboard?",
    scope:
      "Add units per supplier before counting each supplier’s budget once. Then compare the individual shipment records.",
    notes: [
      "A shipment of 25 becomes two shipments of 10 and 15. The dashboard totals stay fixed while the manifest gains one record.",
      "An extra unit changes both views. The supplier budgets remain the same.",
      "The split affects a North American supplier. The European filter excludes the changed rows from both views.",
    ],
    limit:
      "Inputs have valid references and unique identifiers. Rows are ordered by supplier, records by shipment ID. Budget units are thousands of dollars.",
  },
  consensus: {
    title: "Commit log",
    question: "Can a different counter hide an invalid step?",
    scope:
      "At depth three, test two views of a log. Each visible transition may keep the count unchanged or add one.",
    notes: [
      "The skip jumps from zero entries to two. Counting complete pairs turns that jump into a permitted step from zero to one.",
      "Both projections pass. Even when the counts agree, a queued state can flush and an empty state cannot.",
    ],
    limit:
      "Lion validates its own refinement proof. The candidate supplies a reachable-state witness checked independently. The earlier prototype gives a finite verdict. No liveness claim follows.",
  },
  museum: {
    title: "Museum labels",
    question: "Which labels can appear in a complete assignment?",
    scope:
      "Assign one unique label to each object. Classify every allowed pair in input order. This case was selected after freezing the interpreter.",
    notes: [
      "Both first objects need the first two labels between them and the last two need the other two. Pair [1,2] is individually allowed but can never participate.",
      "The two compatible pairs form the only solution. Both are forced.",
      "Two objects compete for the same single label. No total assignment exists, so every supplied pair is impossible.",
    ],
    limit:
      "Both controls are specialized to at most four objects. The candidate enumerates partial matches, which can grow factorially.",
  },
};

const grant = await read("grant.input.json");
const reports = (...rs) => ({
  worlds: grant.worlds.map((w) => ({ ...w, reports: rs })),
});
const examples = {
  ...scenarios,
  grant: [
    ["Reliable read", grant],
    ["Always A", reports("A")],
    ["Either report", reports("A", "B")],
    ["No reply", reports()],
    ["No worlds", { worlds: [] }],
  ],
  museum: [
    ["Crossing edge", await read("museum.input.json")],
    [
      "Unique match",
      {
        n: 2,
        pairs: [
          [1, 0],
          [0, 1],
        ],
      },
    ],
    [
      "Conflict",
      {
        n: 3,
        pairs: [
          [0, 0],
          [1, 0],
          [2, 1],
          [2, 2],
        ],
      },
    ],
  ],
};
const labels = (b) => (b ? "Yes" : "No");
const count = (equal) =>
  `${(equal.left ?? equal.value).length} → ${(equal.right ?? equal.value).length}`;
function facts(task, input, { candidate: r, lion }) {
  switch (task) {
    case "grant": {
      const accepted = verifyGrant(input, grantClaim, {
        basis: input,
        claim: grantClaim,
        leaves: r.leaves,
      });
      invariant.equal(accepted, r.must);
      return {
        Possible: labels(r.may),
        Guaranteed: labels(r.must),
        "Blocked paths": r.leaves.filter((x) => x.blocked).length,
        "Guarantee certified": labels(accepted),
      };
    }
    case "engineering":
      return {
        Reachable: count(r.impact),
        Direct: count(r.dependency),
        "Sufficient on pair": r.sufficient.verdict,
      };
    case "bisim":
      return {
        "Root labels": r.here.verdict,
        "At every depth": r.anyDepth.verdict,
        Classes: r.groups.length,
        "Equivalent pairs": lion.pairs.length,
      };
    case "ontology":
      return {
        Dashboard: r.summary.verdict,
        Units: `${(r.summary.left ?? r.summary.value).units} → ${(r.summary.right ?? r.summary.value).units}`,
        "Manifest rows": count(r.detail),
      };
    case "consensus": {
      for (const claim of ["perEntry", "perPair"]) {
        const basis = { depth: input.depth, fault: input.fault };
        const result = r[claim];
        invariant.equal(
          verifyLog(basis, claim, { basis, claim, result, states: r.witness }),
          result.verdict === "yes"
        );
      }
      return {
        "Entries legal": r.perEntry.verdict,
        "Pairs legal": r.perPair.verdict,
        "Reachable states": r.witness.length,
        "Pair transitions": r.perPair.transitions,
      };
    }
    case "museum":
      return {
        Feasible: labels(r.feasible),
        ...Object.fromEntries(
          ["forced", "optional", "impossible"].map((s) => [
            s,
            r.status.filter((t) => t === s).length,
          ])
        ),
      };
    default:
      throw new Error(`Unknown task ${task}`);
  }
}
const lionSlices = slices();
for (const [key, task] of Object.entries(cases)) {
  const legacy = Object.hasOwn(scenarios, key);
  const fresh = legacy
    ? null
    : await controls(key, key === "grant" ? ["worlds"] : ["n", "pairs"]);
  task.code = {
    lion: legacy ? lionSlices[key] : await read(`programs/${key}.lion.json`),
    observation: legacy
      ? programs[key]
      : await read(`programs/${key}.observation.json`),
    candidate: program(key),
  };
  task.slice = legacy;
  task.views = [];
  invariant.equal(examples[key].length, task.notes.length);
  for (const [label, x] of examples[key]) {
    const input = legacy
      ? prepare(key, x)
      : key === "museum"
        ? prepareMuseum(x)
        : x;
    const replies = legacy
      ? await sideBySide(key, x)
      : Object.fromEntries(
          Object.entries(fresh).map(([name, fn]) => [name, fn(input)])
        );
    const { witness, ...answer } = replies.candidate;
    invariant.deepEqual(answer, replies.observation);
    if (!legacy) {
      invariant.deepEqual(replies.lion, answer);
    }
    task.views.push({
      label,
      input,
      replies,
      facts: facts(key, input, replies),
    });
  }
}
const metrics = await compare();
const data = JSON.stringify({ systems, cases, library, metrics }).replaceAll(
  "<",
  "\\u003c"
);
const template = `<!doctype html>
<html lang="en">
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>Lion · Six questions, three interpreters</title>
  <style>
  * {
    box-sizing: border-box;
  }
  :root {
    --ink: #192f32;
    --green: #076453;
    --line: #d3d9d1;
    --dim: #506262;
    --paper: #faf9f5;
    --mono: ui-monospace, "SF Mono", monospace;
  }
  body {
    margin: 0;
    font:
      16px / 1.5 -apple-system,
      BlinkMacSystemFont,
      "Segoe UI",
      sans-serif;
    color: var(--ink);
    background: var(--paper);
  }
  .wrap {
    width: min(94%, 1370px);
    margin: auto;
  }
  header {
    color: white;
    background: #123a3a;
    border-top: 4px solid #dfa754;
  }
  .brand,
  .between,
  .choices,
  .title {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
  }
  .between {
    justify-content: space-between;
  }
  .brand {
    font: 600 13px var(--mono);
    color: #f8d28d;
    text-transform: uppercase;
    letter-spacing: 0.1em;
  }
  header .wrap {
    padding: 23px 0 25px;
  }
  h1,
  h2,
  h3,
  p {
    margin: 0;
  }
  h1,
  h2 {
    font:
      normal clamp(32px, 4vw, 54px) / 1.05 Georgia,
      serif;
    letter-spacing: -0.035em;
  }
  h1 {
    margin: 18px 0 8px;
  }
  h2 {
    max-width: 920px;
    font-size: clamp(26px, 3vw, 38px);
  }
  header p {
    color: #d4e1db;
  }
  header small {
    font: 12px var(--mono);
    color: #d4e1db;
  }
  nav {
    display: grid;
    grid-template-columns: repeat(6, 1fr);
    gap: 4px;
    margin: 12px 0 26px;
    border-bottom: 1px solid var(--line);
  }
  button,
  summary {
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  button {
    padding: 9px 14px;
    font-size: 14px;
    font-weight: 550;
    background: none;
    border: 1px solid transparent;
    border-radius: 7px;
  }
  button:hover,
  summary:hover {
    background: #e3ede5;
  }
  button:focus-visible,
  summary:focus-visible,
  pre:focus-visible {
    outline: 3px solid #d69320;
    outline-offset: 2px;
  }
  nav button {
    padding: 12px 3px;
    font-size: 15px;
    border-bottom: 3px solid transparent;
    border-radius: 4px 4px 0 0;
  }
  nav span {
    margin-right: 8px;
    font: 12px var(--mono);
    color: var(--dim);
  }
  nav button[aria-pressed="true"] {
    color: var(--green);
    background: #e6eee8;
    border-color: transparent transparent var(--green);
  }
  #scope,
  #limit,
  #caption,
  .muted,
  footer {
    color: var(--dim);
  }
  #scope {
    max-width: 850px;
    margin-top: 10px;
  }
  .choices {
    gap: 6px;
  }
  #presets {
    margin: 18px 0 12px;
  }
  #presets button {
    background: white;
    border-color: var(--line);
  }
  #presets button:hover {
    border-color: var(--green);
  }
  #presets button[aria-pressed="true"],
  #mode button[aria-pressed="true"] {
    color: white;
    background: var(--green);
    border-color: var(--green);
  }
  .summary {
    display: grid;
    grid-template-columns: 2fr 3fr;
    overflow: hidden;
    background: #e6eee8;
    border-radius: 10px;
  }
  #why {
    align-self: center;
    padding: 22px;
    font-size: 17px;
  }
  #facts {
    display: flex;
    align-items: center;
    padding: 10px;
    background: #dce9e1;
  }
  .fact {
    flex: 1;
    padding: 9px 4px;
    text-align: center;
    border-left: 1px solid #bdcec1;
  }
  .fact:first-child {
    border: none;
  }
  .fact span,
  dt {
    display: block;
    font-size: 13px;
    color: #445b53;
  }
  .fact b {
    display: block;
    margin: 4px 0;
    font:
      normal clamp(20px, 2vw, 30px) Georgia,
      serif;
    color: #064e42;
    text-transform: capitalize;
  }
  #limit,
  #caption,
  footer,
  .muted {
    font-size: 14px;
  }
  #limit {
    margin: 11px 0 20px;
  }
  section {
    padding: 20px 0;
    border-top: 1px solid var(--line);
  }
  h3 {
    font-size: 19px;
    letter-spacing: -0.02em;
  }
  #mode {
    margin-left: auto;
  }
  #caption {
    margin: 8px 0 12px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 14px;
  }
  article,
  details {
    overflow: hidden;
    background: white;
    border: 1px solid var(--line);
    border-radius: 9px;
  }
  h4 {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    margin: 0;
    font-size: 16px;
    border-bottom: 1px solid var(--line);
  }
  h4 span {
    font: 12px var(--mono);
    color: var(--dim);
  }
  article:last-child {
    border-color: #63998b;
  }
  article:last-child h4 {
    color: var(--green);
    background: #eff6f1;
  }
  pre {
    max-height: 480px;
    padding: 15px;
    margin: 0;
    overflow: auto;
    font: 13px / 1.6 var(--mono);
    overflow-wrap: anywhere;
    tab-size: 2;
    white-space: pre-wrap;
  }
  pre strong {
    color: #085f55;
  }
  pre em {
    font-style: normal;
    color: #904017;
  }
  pre i {
    font-style: normal;
    color: #684da0;
  }
  details {
    margin-top: 12px;
  }
  summary {
    padding: 12px 16px;
    font-size: 14px;
    font-weight: 600;
  }
  dl {
    margin: 9px 16px 15px;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    padding: 6px 0;
    border-bottom: 1px solid #e7e9e4;
  }
  dd {
    margin: 0;
    font: 15px var(--mono);
  }
  .chart {
    margin: 17px 0;
  }
  .row {
    display: grid;
    grid-template-columns: 140px auto 58px;
    gap: 12px;
    align-items: center;
    margin: 7px 0;
    font-size: 14px;
  }
  .row b {
    font: 14px var(--mono);
    text-align: right;
  }
  .bar {
    display: flex;
    height: 14px;
    overflow: hidden;
    background: #e6e8e4;
    border-radius: 3px;
  }
  .bar span {
    background: #2f796b;
  }
  .bar i {
    background: repeating-linear-gradient(
      120deg,
      #ce832d 0 4px,
      #db9d52 4px 8px
    );
  }
  footer {
    padding: 18px 0 32px;
    border-top: 1px solid var(--line);
  }
  footer pre {
    margin-top: 12px;
    color: var(--ink);
    background: #e9eee9;
    border-radius: 8px;
  }
  @media (max-width: 880px) {
    nav {
      grid-template-columns: repeat(3, 1fr);
    }
    .grid,
    .summary {
      grid-template-columns: 1fr;
    }
    #facts {
      min-height: 80px;
    }
    .grid pre {
      max-height: 340px;
    }
  }
  @media (max-width: 530px) {
    .wrap {
      width: 92%;
    }
    nav {
      grid-template-columns: repeat(2, 1fr);
      margin-bottom: 20px;
    }
    nav button {
      padding: 7px 4px;
      font-size: 14px;
      text-align: left;
    }
    button {
      padding: 8px 10px;
    }
    #facts {
      display: grid;
      grid-template-columns: 1fr 1fr;
    }
    #why {
      padding: 16px;
      font-size: 16px;
    }
    .fact:nth-child(odd) {
      border: none;
    }
    .fact:last-child:nth-child(odd) {
      grid-column: 1 / -1;
    }
    #mode {
      margin: 0;
    }
    .row {
      grid-template-columns: 104px auto 46px;
      gap: 6px;
    }
  }
  </style>
  <header>
    <div class="wrap">
      <div class="between">
        <div class="brand">
          <svg
            width="36"
            height="26"
            viewBox="0 0 36 26"
            fill="none"
            aria-hidden="true"
          >
            <path
              d="M5 13H16L28 4M16 13L28 22"
              stroke="currentColor"
              stroke-width="2"
            />
            <g fill="currentColor">
              <circle cx="5" cy="13" r="4" />
              <circle cx="30" cy="4" r="4" />
              <circle cx="30" cy="22" r="4" />
            </g>
          </svg>Lion &nbsp;/&nbsp; Greenfield.1
        </div>
        <small>Offline study · 377bac0c4</small>
      </div>
      <h1>Six questions, three interpreters</h1>
      <p>
        Change the input to see what each answer promises. Compare the programs
        and the rules they need.
      </p>
    </div>
  </header>
  <main class="wrap">
    <nav id="tasks" aria-label="Question"></nav>
    <h2 id="question"></h2>
    <p id="scope"></p>
    <div id="presets" class="choices" role="group" aria-label="Input"></div>
    <div class="summary" aria-live="polite" aria-atomic="true">
      <p id="why"></p>
      <div id="facts"></div>
    </div>
    <p id="limit"></p>
    <section>
      <div class="between">
        <h3>Side by side</h3>
        <div
          class="choices"
          id="mode"
          role="group"
          aria-label="Comparison view"
        ></div>
      </div>
      <p id="caption"></p>
      <div class="grid" id="panels"></div>
      <details>
        <summary>Prepared input</summary>
        <pre id="input" tabindex="0"></pre>
      </details>
      <details>
        <summary id="helpers"></summary>
        <pre id="library" tabindex="0"></pre>
      </details>
    </section>
    <section>
      <h3>Across all six questions</h3>
      <div class="chart" id="chart"></div>
      <p class="muted">
        Green counts nodes in the programs. Stripes add referenced library
        definitions once. The two earlier systems supply more operations in
        their hosts.
      </p>
      <p id="conclusion" style="margin-top:14px"></p>
    </section>
    <footer>
      <p>
        These are recorded answers from local runs. Switching inputs selects a
        stored run. The original programs, counting rules and checks live in
        <code>.lion/research/greenfield</code>. From the built checkout,
        reproduce the comparisons and check this page against a fresh run.
      </p>
      <pre tabindex="0">for test in grant ports museum explorer
do
  bun ".lion/research/greenfield/$test.mjs" || break
done
bun .lion/research/greenfield/metrics.mjs --compare</pre>
    </footer>
  </main>
  <script type="application/json" id="data">${data}</script>
  <script>
  "use strict";
  const { systems, cases, metrics, library } = JSON.parse(
    document.getElementById("data").textContent
  );
  const $ = (id) => document.getElementById(id);
  function node(tag, text, cls) {
    const n = document.createElement(tag);
    if (text !== undefined) {
      n.textContent = text;
    }
    if (cls) {
      n.className = cls;
    }
    return n;
  }
  function pretty(x, indent = "") {
    const short = JSON.stringify(x);
    if (
      x === null ||
      typeof x !== "object" ||
      indent.length + short.length <= 42
    ) {
      return short;
    }
    const list = Array.isArray(x),
      sub = \`\${indent}  \`;
    const lines = Object.entries(x).map(
      ([k, v]) => sub + (list ? "" : \`\${JSON.stringify(k)}: \`) + pretty(v, sub)
    );
    return (
      (list ? "[" : "{") +
      "\\n" +
      lines.join(",\\n") +
      "\\n" +
      indent +
      (list ? "]" : "}")
    );
  }
  function code(target, x) {
    target.replaceChildren();
    const tokens = pretty(x).split(
      /("(?:\\\\.|[^"\\\\])*"|\\btrue\\b|\\bfalse\\b|\\bnull\\b)/g
    );
    tokens.forEach((s, i) => {
      target.append(
        i % 2
          ? node(s[0] === '"' ? (s[1] === "$" ? "em" : "strong") : "i", s)
          : s
      );
    });
  }
  const fmt = (n) => n.toLocaleString("en-US");
  const modes = ["Answers", "Programs", "Counts"];
  const fields = {
    nodes: "Program nodes",
    bytes: "Compact bytes",
    definitions: "Definitions",
    surface: "Built-in heads",
    rules: "Rules",
    exceptions: "Exceptions",
    host: "Host operations",
    checks: "Check families",
  };
  let key = "grant",
    index = 0,
    mode = 0;
  function choices(id, labels, picked, callback) {
    const parent = $(id);
    parent.replaceChildren(
      ...labels.map((s, i) => {
        const b = node("button");
        if (id === "tasks") {
          b.append(node("span", String(i + 1).padStart(2, "0")));
        }
        b.append(s);
        b.setAttribute("aria-pressed", String(i === picked));
        b.onclick = () => {
          callback(i);
          parent.children[i].focus({ preventScroll: true });
        };
        return b;
      })
    );
  }
  function refresh() {
    const c = cases[key],
      item = c.views[index],
      counts = metrics.rows[key];
    choices(
      "tasks",
      Object.values(cases).map((t) => t.title),
      Object.keys(cases).indexOf(key),
      (i) => {
        key = Object.keys(cases)[i];
        index = key === "bisim" ? 1 : 0;
        refresh();
      }
    );
    choices(
      "presets",
      c.views.map((v) => v.label),
      index,
      (i) => {
        index = i;
        refresh();
      }
    );
    choices("mode", modes, mode, (i) => {
      mode = i;
      refresh();
    });
    $("question").textContent = c.question;
    $("scope").textContent = c.scope;
    $("why").textContent = c.notes[index];
    $("limit").textContent = c.limit;
    $("facts").replaceChildren(
      ...Object.entries(item.facts).map(([label, v]) => {
        const box = node("div", undefined, "fact");
        box.append(node("b", v), node("span", label));
        return box;
      })
    );
    $("caption").textContent = [
      "Returned values from all three runs. The summary above follows the finite interpreter.",
      c.slice
        ? "Lion shows the counted source slice with placeholders for supplied facts. Replay uses the original scopes and adapters. Both other columns show the full task expression."
        : "Native control expressions and the candidate. The candidate’s shared definitions appear below.",
      "The last column includes all referenced operations. Library size is shown separately. Check families describe obligations, not proof strength.",
    ][mode];
    $("panels").replaceChildren(
      ...Object.entries(systems).map(([id, name]) => {
        const box = node("article"),
          head = node("h4", name),
          row = counts[id];
        head.append(node("span", \`\${fmt(row.nodes)} nodes\`));
        box.append(head);
        if (mode === 2) {
          const dl = node("dl");
          const display = (k, v) => {
            const line = node("div");
            line.append(node("dt", k), node("dd", fmt(v)));
            dl.append(line);
          };
          for (const [k, v] of Object.entries(fields)) {
            display(v, row[k]);
          }
          if (id === "candidate") {
            display("Library nodes", counts.library.nodes);
            display("Program + library", counts.withLibrary.nodes);
            display("Expanded program", counts.expanded.nodes);
          }
          box.append(dl);
        } else {
          const pre = node("pre");
          pre.tabIndex = 0;
          code(pre, mode === 0 ? item.replies[id] : c.code[id]);
          box.append(pre);
        }
        return box;
      })
    );
    code($("input"), item.input);
    $("helpers").textContent =
      \`Candidate library · \${counts.helpers.length} referenced bindings\`;
    code(
      $("library"),
      library.filter(([name]) => counts.helpers.includes(name))
    );
  }
  const totals = metrics.total,
    max = Math.max(
      totals.withLibrary.nodes,
      totals.lion.nodes,
      totals.observation.nodes
    );
  for (const [id, name] of Object.entries(systems)) {
    const row = node("div", undefined, "row"),
      bar = node("div", undefined, "bar");
    const size = totals[id].nodes,
      extra = id === "candidate" ? metrics.library.used.nodes : 0;
    const p = node("span"),
      lib = node("i");
    p.style.width = \`\${(100 * size) / max}%\`;
    lib.style.width = \`\${(100 * extra) / max}%\`;
    bar.append(p, lib);
    row.append(node("span", name), bar, node("b", fmt(size + extra)));
    $("chart").append(row);
  }
  $("conclusion").textContent =
    "The finite interpreter uses " +
    totals.candidate.rules +
    " rule contracts, compared with " +
    totals.lion.rules +
    " in these Lion slices and " +
    totals.observation.rules +
    " in Observations. Its " +
    fmt(totals.candidate.nodes) +
    " program nodes require " +
    fmt(metrics.library.used.nodes) +
    " library nodes. The smaller interpreter shifts work into definitions. These task counts do not establish full language compatibility.";
  refresh();
  </script>
</html>
`;
// Apply the same pinned formatter to the embedded JSON as to tracked HTML.
const formatted = Bun.spawnSync({
  cmd: [
    process.execPath,
    "x",
    "biome",
    "format",
    "--stdin-file-path=.lion/research/greenfield/explorer.html",
  ],
  stdin: Buffer.from(template),
});
invariant.equal(formatted.exitCode, 0, formatted.stderr.toString());
const html = formatted.stdout.toString();
const page = new URL("explorer.html", import.meta.url);
if (process.argv.includes("--write")) {
  writeFileSync(page, html);
}
invariant(
  readFileSync(page, "utf8") === html,
  "Explorer drift. Review changes and regenerate with --write."
);
console.log(
  JSON.stringify({
    tasks: Object.keys(cases).length,
    views: Object.values(cases).reduce((s, t) => s + t.views.length, 0),
    bytes: Buffer.byteLength(html),
  })
);

if (process.argv.includes("--browser")) {
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({ headless: true });
  try {
    for (const width of [1420, 390]) {
      const tab = await browser.newPage({
        viewport: { width, height: 950 },
        offline: true,
      });
      const errors = [];
      tab.on("pageerror", (e) => errors.push(e.message));
      tab.setDefaultTimeout(5000);
      await tab.goto(page.href);
      const checkWidth = async () =>
        invariant(
          await tab.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth
          )
        );
      const choose = async (id, n) => {
        const button = tab.locator(`#${id} button`).nth(n);
        await button.click();
        invariant.equal(await button.getAttribute("aria-pressed"), "true");
        await checkWidth();
      };
      let views = 0;
      invariant.equal(
        await tab.locator("#tasks button").count(),
        Object.keys(cases).length
      );
      for (const [i, task] of Object.values(cases).entries()) {
        await choose("tasks", i);
        invariant.equal(
          await tab.locator("#question").textContent(),
          task.question
        );
        for (const [j, item] of task.views.entries()) {
          await choose("presets", j);
          const values = await tab.locator("#panels pre").allTextContents();
          invariant.deepEqual(
            values.map((s) => JSON.parse(s)),
            Object.values(systems).map((_, i) =>
              JSON.parse(JSON.stringify(item.replies[Object.keys(systems)[i]]))
            )
          );
          invariant.deepEqual(
            JSON.parse(await tab.locator("#input").textContent()),
            item.input
          );
          views++;
        }
        await choose("mode", 1);
        invariant.deepEqual(
          (await tab.locator("#panels pre").allTextContents()).map((s) =>
            JSON.parse(s)
          ),
          Object.values(task.code)
        );
        await choose("mode", 2);
        invariant.equal(await tab.locator("#panels dl").count(), 3);
        await choose("mode", 0);
      }
      for (const detail of await tab.locator("summary").all()) {
        await detail.click();
        await checkWidth();
      }
      invariant.deepEqual(errors, []);
      console.log(JSON.stringify({ width, views, errors }));
      await tab.close();
    }
  } finally {
    await browser.close();
  }
}
