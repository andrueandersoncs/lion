// Offline view of GF.SIGNED. All truth, explanation and edit results are
// obtained here. The browser selects displays and never invokes Lion.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { ground } from "./ground.mjs";
import { answer, interpret, replay } from "./language.mjs";
import { native } from "./native.mjs";
import { optimal, scalar } from "./oracle.mjs";
import { controls } from "./trials.mjs";

const ids = [0, 1, 2, 3];
const atoms = ["A", "B", "G"];
const { examples } = native();
const presets = [
  [
    "order",
    "Two grants",
    6,
    -1,
    1,
    "Either A or B grants access G. Which facts must change to revoke access?",
  ],
  [
    "reversed",
    "Reverse order",
    8,
    -1,
    1,
    "B now comes first. Compare the first reason for G with the cost of making G false.",
  ],
  [
    "alternative",
    "Backup",
    8,
    -1,
    1,
    "A can be given directly or derived from B. With both present, the first explanation mentions only A.",
  ],
  [
    "positiveLoop",
    "Positive loop",
    1,
    1,
    0,
    "A depends on itself. Without an independent fact, the rule cannot establish A.",
  ],
  [
    "negativeLoop",
    "Negative loop",
    2,
    -1,
    1,
    "A follows from the absence of A. Remove the supporting fact and inspect both queries.",
  ],
  [
    "negatedPair",
    "Mutual negation",
    1,
    1,
    0,
    "A follows from the absence of B, and B from the absence of A. Without a fact, neither side is settled.",
  ],
];
function compute([key, title, family, sign, attempt, description]) {
  const { program, i: atom } = examples[key];
  const model = interpret(program);
  const ref = (i) => ["r", i];
  const literal = (i) => (i < 0 ? ["not", ref(~i)] : ref(i));
  const rules = program.rules.map((row) => ["rule", ...row.map(literal)]);
  const records = ids.map((world) => {
    const truth = model.truth(world, atom);
    invariant.equal(truth, scalar(program, world)[atom]);
    const facts = program.inputs.filter((_, i) => world & (1 << i)).map(ref);
    const base = [
      "begin",
      ["relation", "r", ["i"]],
      ...(facts.length ? [["fact", ...facts]] : []),
      ...rules,
    ];
    const forms = [atom, ~atom].map((i) => [...base, ["query", literal(i)]]);
    const outputs = forms.map(ground);
    invariant.deepEqual(outputs, [
      truth === 1 ? [{}] : [],
      truth === -1 ? [{}] : [],
    ]);
    const sample = Object.values(examples).find(
      (x) => x.i === atom && JSON.stringify(x.base) === JSON.stringify(base)
    );
    if (sample) {
      invariant.deepEqual(outputs, sample.queries.slice(0, 2));
    }
    const why = model.why(world, atom);
    invariant.equal(why.sign, truth);
    return {
      truth,
      why,
      forms,
      outputs,
      proof: sample ? [sample.proof.proved, sample.negativeProof.proved] : null,
    };
  });
  const choices = {};
  for (let f = 1; f < 16; f++) {
    const worlds = ids.filter((w) => f & (1 << w));
    for (const goal of [1, -1]) {
      const request = { worlds, atom, sign: goal };
      const result = answer(program, request);
      invariant.ok(
        replay(program, request, JSON.parse(JSON.stringify(result)))
      );
      invariant.deepEqual(result.edits, optimal(program, worlds, atom, goal));
      choices[f * goal] = result.edits;
    }
  }
  return {
    title,
    family,
    sign,
    attempt,
    description,
    atom: atoms[atom],
    rules: program.rules,
    records,
    choices,
  };
}
const cases = presets.map(compute);
const { bad, original } = controls();
invariant.equal(examples.supportedLoop.sensitivity.minCutSize, 1);
invariant.deepEqual(examples.negativeLoop.queries.slice(0, 2), [[], []]);
invariant.deepEqual(cases[0].choices[-6], []);
invariant.deepEqual(cases[0].choices[1], [1, 2]);
invariant.deepEqual(
  cases.slice(0, 2).map((c) => c.rules[c.records[3].why.rule][1]),
  [0, 1]
);
const attacks = [
  [
    "original",
    "Unchanged result",
    "Both single toggles are present. The rules, request and derivation agree.",
  ],
  [
    "tied",
    "Drop a tied edit",
    "A works, but so does B. A complete list must contain both.",
  ],
  [
    "blocker",
    "Hide a blocker",
    "The negative explanation must account for each rule that could grant access.",
  ],
  [
    "changed sign",
    "Change the goal",
    "The saved answer addresses making G true. A request to make it false needs a new answer.",
  ],
  [
    "changed basis",
    "Reverse the rules",
    "The result records the original rule order. Even equal truth values cannot validate that record against a different basis.",
  ],
  [
    "missing",
    "Remove a round",
    "The certificate must include the complete sequence of bounds through convergence.",
  ],
].map(([key, label, reason]) => {
  if (key !== "original") {
    invariant.ok(bad.includes(key));
  }
  return {
    label,
    reason,
    accepted:
      key === "original"
        ? replay(original.evidence.basis, original.request, original)
        : !bad.includes(key),
  };
});
invariant.equal(attacks[0].accepted, true);
const data = { cases, attacks };
export function present({ cases, attacks }) {
  const get = (id) => document.getElementById(id);
  const labels = ["Neither", "A only", "B only", "Both"];
  const edits = ["No change", "Toggle A", "Toggle B", "Toggle both"];
  const atoms = ["A", "B", "G"];
  const states = { 1: "True", 0: "Unknown", "-1": "False" };
  const badge = (x) => `<span class="badge s${x}">${states[x]}</span>`;
  const worlds = [0, 1, 2, 3];
  let active = 0,
    family,
    target,
    attempt,
    focus;
  const selected = () => worlds.filter((w) => family & (1 << w));
  const press = (el, state) => el.setAttribute("aria-pressed", String(state));
  const literal = (n) => (n < 0 ? `not ${atoms[~n]}` : atoms[n]);
  function choose(i) {
    const row = cases[i];
    active = i;
    family = row.family;
    target = row.sign;
    attempt = row.attempt;
    focus = selected()[0];
    render();
  }
  function explain(c, w) {
    const { why, truth } = c.records[w],
      name = c.atom;
    if (why.input !== undefined) {
      return `${name} is a given fact in this world.`;
    }
    if (truth === 0) {
      return (
        "The cycle through negation cannot settle " +
        name +
        ". Neither the positive query nor its negation succeeds."
      );
    }
    if (truth === -1) {
      if (c.rules.some(([a, b]) => a === b)) {
        return "A requires A. This circular rule has no independent support, so A is false.";
      }
      return (
        name +
        " has no supporting fact. " +
        why.blocked
          .map(
            ([i]) =>
              "Rule " +
              (i + 1) +
              " fails because " +
              literal(c.rules[i][1]) +
              " does not hold."
          )
          .join(" ")
      );
    }
    const input = literal(c.rules[why.rule][1]);
    return (
      "Rule " +
      (why.rule + 1) +
      " establishes " +
      name +
      " because " +
      input +
      " holds." +
      (c.atom === "G" && w === 3 ? " The other rule also succeeds." : "")
    );
  }
  function detail() {
    const c = cases[active],
      row = c.records[focus];
    get("reason").innerHTML = `${badge(row.truth)} ${explain(c, focus)}`;
    get("traceName").textContent =
      `Why is ${c.atom} ${states[row.truth].toLowerCase()}?`;
    get("world").value = String(focus);
    const [a, b] = row.outputs;
    get("yes").textContent = JSON.stringify(a);
    get("no").textContent = JSON.stringify(b);
    get("yesLabel").textContent = c.atom;
    get("noLabel").textContent = `not ${c.atom}`;
    get("native").textContent = row.proof
      ? "Lion’s proof/prove returned proved = " +
        row.proof[0] +
        " for " +
        c.atom +
        " and " +
        row.proof[1] +
        " for its negation."
      : "These query results come from the bounded interpreter.";
    const pretty = (program) =>
      '["begin",\n  ' +
      program
        .slice(1)
        .map((x) => JSON.stringify(x))
        .join(",\n  ") +
      "\n]";
    get("code").textContent = row.forms.map(pretty).join("\n\n");
  }
  function render() {
    const c = cases[active],
      set = selected();
    if (!set.includes(focus)) {
      focus = set[0];
    }
    const result = c.choices[family * target];
    for (const [i, button] of [...get("cases").children].entries()) {
      press(button, i === active);
    }
    get("description").textContent = c.description;
    get("rules").innerHTML = c.rules
      .map(
        ([a, b], i) =>
          "<span><small>R" +
          (i + 1) +
          "</small> " +
          literal(b) +
          " <i>→</i> " +
          atoms[a] +
          "</span>"
      )
      .join("");
    get("ask").textContent = `Make ${c.atom}`;
    get("current").textContent = `Result for ${c.atom}`;
    for (const i of worlds) {
      const box = get(`include${i}`);
      box.checked = set.includes(i);
      box.disabled = box.checked && set.length === 1;
      box.parentElement.classList.toggle("included", box.checked);
      get(`state${i}`).innerHTML = badge(c.records[i].truth);
      const pass = set.filter((w) => c.records[w ^ i].truth === target).length;
      const el = get(`edit${i}`);
      press(el, i === attempt);
      el.querySelector("small").textContent = `${pass} / ${set.length} pass`;
    }
    press(get("one"), set.length === 1);
    press(get("exclusive"), family === 6);
    press(get("all"), family === 15);
    press(get("true"), target === 1);
    press(get("false"), target === -1);
    get("size").textContent = `${set.length} of 4`;
    get("best").textContent = result.length
      ? result.map((i) => edits[i]).join("  or  ")
      : "No shared change works";
    const individual = set.every((w) => c.choices[target * (1 << w)].length);
    get("note").textContent = result.length
      ? result[0] === 0
        ? "The goal already holds in every selected world."
        : result[0] === 3
          ? "Both toggles are necessary. No cheaper edit works everywhere."
          : result.length === 2
            ? "Two choices tie for the minimum. Each requires one toggle."
            : "One toggle is enough. No other edit is as cheap."
      : individual
        ? "Every world has a solution on its own. No one set of toggles works in every selected world."
        : "At least one world has no solution. Losing a positive proof can leave the answer unknown.";
    get("paths").innerHTML = set
      .map((w) => {
        const end = w ^ attempt,
          x = c.records[end].truth;
        return (
          "<tr><td>" +
          labels[w] +
          "</td><td>→</td><td>" +
          labels[end] +
          "</td><td>" +
          badge(x) +
          '</td><td class="mark">' +
          (x === target ? "Pass" : "Fail") +
          "</td></tr>"
        );
      })
      .join("");
    const failed = set.find((w) => c.records[w ^ attempt].truth !== target);
    get("outcome").textContent =
      failed === undefined
        ? result.includes(attempt)
          ? "This is a minimum solution."
          : "This works, but a cheaper solution exists."
        : "Fails from “" +
          labels[failed] +
          "”. " +
          c.atom +
          " ends " +
          states[c.records[failed ^ attempt].truth].toLowerCase() +
          " instead of " +
          states[target].toLowerCase() +
          ".";
    get("world").innerHTML = set
      .map((w) => `<option value="${w}">${labels[w]}</option>`)
      .join("");
    detail();
  }
  cases.forEach((c, i) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = c.title;
    button.onclick = () => choose(i);
    get("cases").append(button);
  });
  for (const i of worlds) {
    get("worlds").insertAdjacentHTML(
      "beforeend",
      '<label><input type="checkbox" id="include' +
        i +
        '"><strong>' +
        labels[i] +
        '</strong><span id="state' +
        i +
        '"></span></label>'
    );
    get(`include${i}`).onchange = () => {
      family ^= 1 << i;
      render();
    };
    get("edits").insertAdjacentHTML(
      "beforeend",
      `<button type="button" id="edit${i}">${edits[i]}<small></small></button>`
    );
    get(`edit${i}`).onclick = () => {
      attempt = i;
      render();
    };
  }
  get("true").onclick = () => {
    target = 1;
    render();
  };
  get("false").onclick = () => {
    target = -1;
    render();
  };
  get("one").onclick = () => {
    family = 1 << focus;
    render();
  };
  get("exclusive").onclick = () => {
    family = 6;
    render();
  };
  get("all").onclick = () => {
    family = 15;
    render();
  };
  get("world").onchange = (e) => {
    focus = Number(e.target.value);
    detail();
  };
  get("reset").onclick = () => choose(active);
  get("fault").innerHTML = attacks
    .map(({ label }, i) => `<option value="${i}">${label}</option>`)
    .join("");
  get("fault").onchange = () => {
    const test = attacks[Number(get("fault").value)];
    get("accept").textContent = test.accepted ? "Accepted" : "Rejected";
    get("explain").textContent = test.reason;
  };
  get("fault").onchange();
  choose(0);
}
// END BROWSER
const source = readFileSync(new URL(import.meta.url), "utf8");
const script = source.slice(
  source.indexOf("function present("),
  source.indexOf("// END BROWSER")
);
invariant.ok(
  script.startsWith("function present(") && script.trimEnd().endsWith("}")
);
const template = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>What changes the answer? · Lion</title>
<style>
    * {
      box-sizing: border-box;
    }
    :root {
      --ink: #172f2b;
      --muted: #51655e;
      --paper: #f5f4ee;
      --green: #165646;
      --line: #d6dcd2;
      --serif: Georgia, "Times New Roman", serif;
      --mono: ui-monospace, Menlo, Consolas, monospace;
    }
    body {
      margin: 0;
      font:
        16px / 1.48 -apple-system,
        BlinkMacSystemFont,
        "Segoe UI",
        Arial,
        sans-serif;
      color: var(--ink);
      background: var(--paper);
    }
    main,
    header,
    footer {
      max-width: 1176px;
      padding: 0 32px;
      margin: auto;
    }
    header,
    .spread,
    .ruleset,
    header b,
    .group {
      display: flex;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
    }
    header {
      padding-top: 24px;
      padding-bottom: 20px;
    }
    header b {
      font: 700 22px var(--serif);
      letter-spacing: 0.07em;
    }
    header span,
    .kicker,
    th,
    .small {
      font: 600 11px / 1.4 var(--mono);
      text-transform: uppercase;
      letter-spacing: 0.095em;
    }
    header span,
    .small {
      color: var(--muted);
    }
    h1,
    h2,
    h3,
    p {
      margin: 0;
    }
    h1,
    h2,
    h3,
    #best {
      font-family: var(--serif);
      font-weight: 400;
      line-height: 1.08;
      letter-spacing: -0.032em;
    }
    h1 {
      margin: 14px 0 10px;
      font-size: clamp(38px, 4.7vw, 62px);
    }
    h2 {
      font-size: 28px;
    }
    h3 {
      font-size: 24px;
    }
    .intro {
      max-width: 790px;
      font-size: 18px;
      color: var(--muted);
    }
    button,
    select,
    input,
    summary {
      font: inherit;
      accent-color: var(--green);
      cursor: pointer;
    }
    button,
    select {
      min-height: 40px;
      padding: 9px 13px;
      font-size: 14px;
      font-weight: 600;
      line-height: 1.2;
      color: var(--ink);
      background: white;
      border: 1px solid var(--line);
      border-radius: 8px;
    }
    button:hover,
    select:hover {
      background: #edf4ea;
      border-color: var(--green);
    }
    button[aria-pressed="true"] {
      color: white;
      background: var(--green);
      border-color: var(--green);
    }
    button:focus-visible,
    input:focus-visible,
    select:focus-visible,
    summary:focus-visible,
    a:focus-visible {
      outline: 3px solid #db862a;
      outline-offset: 3px;
    }
    #cases {
      display: flex;
      flex-wrap: wrap;
      gap: 7px;
      margin: 26px 0 19px;
    }
    #cases button {
      padding: 10px 16px;
      border-radius: 32px;
    }
    .ruleset {
      gap: 28px;
      justify-content: flex-start;
      padding: 18px 0;
      margin-bottom: 24px;
      border-block: 1px solid #c3cfc5;
    }
    #rules {
      display: flex;
      flex-shrink: 0;
      flex-wrap: wrap;
      gap: 12px 22px;
    }
    #rules span {
      font: 700 17px var(--mono);
      white-space: nowrap;
    }
    #rules i {
      font: 24px var(--serif);
      color: #327055;
    }
    #rules small {
      margin-right: 4px;
      font-size: 11px;
      color: var(--muted);
    }
    #description {
      max-width: 640px;
      font-size: 15px;
    }
    #reset {
      min-width: 76px;
      margin-left: auto;
      background: none;
      border-color: #b0bfb4;
    }
    .layout {
      display: grid;
      grid-template-columns: minmax(0, 0.86fr) minmax(0, 1.26fr);
      gap: 20px;
      align-items: start;
    }
    .panel {
      min-width: 0;
      padding: 26px 28px;
      background: #fffefa;
      border: 1px solid var(--line);
      border-radius: 16px;
    }
    .kicker {
      display: block;
      margin-bottom: 9px;
      color: #487868;
    }
    #size {
      white-space: nowrap;
    }
    .caption,
    #note,
    #native,
    footer p,
    #reason,
    #outcome {
      font-size: 14px;
      line-height: 1.5;
      color: var(--muted);
    }
    .caption {
      margin: 12px 0 16px;
    }
    .group {
      flex-wrap: wrap;
      gap: 5px;
      justify-content: flex-start;
    }
    .group button {
      padding: 8px 11px;
      font-size: 13px;
    }
    .head {
      padding: 8px 0;
      margin-top: 22px;
    }
    #worlds label {
      display: flex;
      gap: 14px;
      align-items: center;
      padding: 13px 15px;
      margin-bottom: 5px;
      font-size: 15px;
      cursor: pointer;
      border: 1px solid var(--line);
      border-radius: 9px;
    }
    #worlds label > span {
      margin-left: auto;
    }
    #worlds label:hover {
      border-color: #659488;
    }
    #worlds strong {
      font-weight: 500;
    }
    #worlds label.included {
      background: #eaf2e8;
      border-color: #b9d1c0;
    }
    #worlds label.included strong {
      font-weight: 650;
    }
    input {
      width: 20px;
      height: 20px;
      margin: 0;
    }
    .badge {
      display: inline-block;
      padding: 3px 9px;
      font-size: 12px;
      font-weight: 650;
      line-height: 1.35;
      color: #5f4972;
      letter-spacing: 0.01em;
      white-space: nowrap;
      background: #ece8f3;
      border-radius: 5px;
    }
    .s1 {
      color: #14503b;
      background: #d2ebd8;
    }
    .s-1 {
      color: #873f24;
      background: #f5e1d5;
    }
    .focus {
      position: relative;
      padding: 24px 28px;
      color: white;
      background: #123d36;
      border-radius: 15px 15px 0 0;
    }
    .answer {
      padding: 0;
      overflow: hidden;
    }
    .focus .kicker {
      color: #9bd4bf;
    }
    .focus .group {
      flex-wrap: nowrap;
    }
    .focus button {
      padding: 7px 15px;
      color: #fff;
      background: none;
      border: 1px solid #68958a;
    }
    .focus button[aria-pressed="true"] {
      color: #18362e;
      background: #dffd99;
      border-color: #dffd99;
    }
    #best {
      display: block;
      margin: 19px 0 8px;
      font-size: clamp(29px, 3vw, 39px);
      color: #e2faa9;
    }
    #note {
      max-width: 520px;
      color: #e4eee7;
    }
    .try {
      padding: 23px 28px 19px;
    }
    #edits {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 6px;
      margin: 16px 0;
    }
    #edits button {
      padding: 11px 4px;
      font-size: 13px;
    }
    #edits small {
      display: block;
      margin-top: 5px;
      font: 11px var(--mono);
      font-weight: 400;
    }
    table {
      width: 100%;
      font-size: 14px;
      text-align: left;
      border-collapse: collapse;
    }
    th {
      padding: 3px 0 8px;
      color: var(--muted);
    }
    td {
      padding: 9px 0;
      border-top: 1px solid #e0e4db;
    }
    .mark {
      font-weight: 600;
      text-align: right;
    }
    td:nth-child(2) {
      padding: 0 6px;
      color: #739284;
    }
    #outcome {
      margin-top: 8px;
    }
    .evidence,
    .test {
      margin-top: 20px;
    }
    .evidence {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 26px;
    }
    #reason,
    #native {
      margin-top: 13px;
    }
    #reason .badge {
      margin-right: 5px;
    }
    .results {
      display: flex;
      gap: 19px;
      margin-top: 19px;
      font-size: 15px;
    }
    .results code {
      padding: 4px 9px;
      background: #ebede4;
      border-radius: 5px;
    }
    details {
      padding-top: 12px;
      margin-top: 16px;
      border-top: 1px solid var(--line);
    }
    summary {
      font-size: 14px;
      font-weight: 600;
    }
    pre {
      padding: 16px;
      font: 13px / 1.65 var(--mono);
      color: #ecf4e8;
      overflow-wrap: anywhere;
      white-space: pre-wrap;
      background: #143d35;
      border-radius: 8px;
    }
    .aside {
      padding-left: 28px;
      border-left: 1px solid var(--line);
    }
    .aside p,
    .test p {
      margin-top: 11px;
      font-size: 15px;
    }
    .test {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 32px;
      background: #efeddf;
    }
    #fault {
      width: 100%;
      margin-bottom: 9px;
    }
    #accept {
      margin-right: 7px;
    }
    footer {
      padding-top: 32px;
      padding-bottom: 55px;
    }
    footer p {
      margin: 8px 0;
    }
    a {
      color: var(--green);
      text-underline-offset: 3px;
    }
    @media (max-width: 970px) {
      .layout {
        grid-template-columns: minmax(0, 1fr) minmax(0, 1.27fr);
        gap: 13px;
      }
      .panel,
      .focus,
      .try {
        padding: 20px;
      }
      .answer {
        padding: 0;
      }
      .ruleset {
        gap: 14px;
      }
      .group button {
        padding: 8px;
      }
      .spread {
        flex-wrap: wrap;
      }
      #edits {
        grid-template-columns: 1fr 1fr;
      }
    }
    @media (max-width: 780px) {
      main,
      header,
      footer {
        padding-right: 17px;
        padding-left: 17px;
      }
      .layout,
      .evidence,
      .test {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 14px;
      }
      .intro {
        font-size: 16px;
      }
      .aside {
        padding: 15px 0 0;
        border: 0;
        border-top: 1px solid var(--line);
      }
      header {
        padding-top: 16px;
        padding-bottom: 9px;
      }
      header span {
        font-size: 10px;
      }
      #cases {
        display: grid;
        grid-template-columns: 1fr 1fr;
        margin-top: 19px;
      }
      #cases button {
        padding: 8px 4px;
        font-size: 13px;
      }
      .ruleset {
        display: grid;
        grid-template-columns: 1fr auto;
        gap: 12px;
      }
      #rules {
        gap: 8px 16px;
      }
      #description {
        grid-row: 2;
        grid-column: 1 / -1;
      }
      .head {
        margin-top: 12px;
      }
      .group button {
        min-height: 42px;
      }
      h2 {
        font-size: 25px;
      }
      #worlds label {
        padding: 10px 13px;
      }
      .focus,
      .try,
      .evidence,
      .test,
      .choose {
        padding: 18px;
      }
      .focus .spread {
        gap: 9px;
      }
      #edits button {
        font-size: 14px;
      }
      .results {
        gap: 12px;
      }
      #world,
      #fault {
        max-width: 100%;
      }
      td,
      th {
        font-size: 12px;
      }
      th {
        font-size: 10px;
      }
      #best {
        margin-top: 15px;
      }
      .badge {
        padding: 3px 6px;
        font-size: 11px;
      }
    }
    </style>
</head>
<body>
<header><b><svg width="40" height="34" viewBox="0 0 40 34" aria-hidden="true"><g stroke="#165646" fill="none" stroke-width="2.5"><path d="M8 6v4q0 5 5 5h14q5 0 5-5V6M20 15v11"/></g><g fill="#165646"><circle cx="8" cy="6" r="5"/><circle cx="32" cy="6" r="5"/><path d="M20 20l7 6-7 7-7-7z"/></g></svg>LION</b><span>GF.SIGNED &nbsp; / &nbsp; Bounded model</span></header>
<main>
<h1>What changes the answer?</h1>
<p class="intro">Choose which starting facts are possible. Can one change guarantee the same answer in every world you selected?</p>
<nav aria-label="Rule examples" id="cases"></nav>
<section class="ruleset" aria-label="Current rules"><div id="rules"></div><p id="description"></p><button type="button" id="reset">Reset</button></section>
<div class="layout">
<section class="panel choose">
<span class="kicker">01 &nbsp; Knowledge</span>
<div class="spread"><h2>Which worlds are possible?</h2><span class="small" id="size"></span></div>
<p class="caption">A world is one set of starting facts. Keep at least one. You can toggle A or B, even if a rule also derives it.</p>
<div class="group" role="group" aria-label="Quick selections"><button type="button" id="one">One world</button><button type="button" id="exclusive">Exactly one fact</button><button type="button" id="all">All worlds</button></div>
<div class="small spread head"><span>Facts given</span><span id="current"></span></div>
<div id="worlds"></div>
<p class="caption">True means the rules establish the claim. False means they establish its negation. Unknown leaves both unresolved.</p>
</section>
<section class="panel answer">
<div class="focus">
<span class="kicker">02 &nbsp; Guarantee</span>
<div class="spread"><h2 id="ask"></h2><div class="group" role="group" aria-label="Desired result"><button type="button" id="true">True</button><button type="button" id="false">False</button></div></div>
<div aria-live="polite"><strong id="best"></strong><p id="note"></p></div>
</div>
<div class="try">
<h3>Try a change</h3><p class="caption">Each toggle costs one. It removes a given fact or adds a missing one. Apply the same toggles to every starting world.</p>
<div id="edits" role="group" aria-label="Try a uniform change"></div>
<table aria-label="Outcome in each selected world"><thead><tr><th>Before</th><th></th><th>After</th><th>Result</th><th class="mark">Goal</th></tr></thead><tbody id="paths"></tbody></table>
<p id="outcome" aria-live="polite"></p>
</div>
</section>
</div>
<section class="panel evidence">
<div><span class="kicker">03 &nbsp; One starting world</span>
<div class="spread"><h2 id="traceName"></h2><select id="world" aria-label="Inspect a selected starting world"></select></div>
<p id="reason"></p>
<div class="results"><span>Query <b id="yesLabel"></b> <code id="yes"></code></span><span>Query <b id="noLabel"></b> <code id="no"></code></span></div>
<p id="native"></p>
<details><summary>Show the original Lion queries</summary><p class="caption">Run each expression separately. A, B and G correspond to r(0), r(1) and r(2). An empty list means no answers. A list containing one empty binding means success.</p><pre id="code"></pre></details>
</div>
<div class="aside"><span class="kicker">Counterexample</span>
<h3>Can a proof disappear without proving the opposite?</h3>
<p>Yes. In the negative loop, A starts as a given fact. Remove it and only the rule “if not A, then A” remains.</p>
<p>Lion reports a minimum cut of one fact for the original proof. After removal, both queries return <code>[]</code>. The result is <b>unknown</b>. No toggle establishes that A is false.</p></div>
</section>
<section class="panel test">
<div><span class="kicker">04 &nbsp; Check a saved result</span><h3>Would the evidence still pass?</h3>
<p>This fixed case starts with neither fact and asks for G to be true under Two grants. Both single toggles solve it. Change the saved result or the question and inspect the replay.</p></div>
<div><select id="fault" aria-label="Change the evidence or request"></select><p aria-live="polite"><strong id="accept"></strong><span id="explain"></span></p></div>
</section>
</main>
<footer><span class="small">What this covers</span>
<p>This bounded model has two editable facts, four worlds and up to three ground atoms. It uses well-founded semantics. Every displayed edit list was checked by exhaustive scalar evaluation. The query outputs use the ground fragment. Native proof readings appear where the same example ran in Lion. Replay recomputes the saved answer. These checks cover this fragment only.</p>
<p>Read the work behind <a href="https://www.sciencedirect.com/science/article/pii/002200009390024Q">alternating fixed points</a>, <a href="https://static.aminer.org/pdf/PDF/000/950/401/the_well_founded_semantics_for_general_logic_programs.pdf#page=6">unfounded sets</a>, <a href="https://arxiv.org/pdf/2412.07986#page=17">positive and negative evidence</a> and <a href="https://arxiv.org/pdf/1309.2655">provenance games</a>.</p></footer>
<script>"use strict";${script}present(${JSON.stringify(data).replaceAll("<", "\\u003c")});</script>
</body>
</html>
`;
const html = execFileSync(
  "bun",
  [
    "x",
    "biome",
    "format",
    "--stdin-file-path=.lion/research/signed/exhibit.html",
  ],
  { input: template, encoding: "utf8" }
);
const page = new URL("exhibit.html", import.meta.url);
if (process.argv.includes("--write")) {
  writeFileSync(page, html);
}
invariant.ok(
  readFileSync(page, "utf8") === html,
  "Review the changed results, then run exhibit.mjs --write."
);
console.log(
  JSON.stringify({
    presets: cases.length,
    worlds: cases.length * 4,
    requests: cases.length * 30,
    controls: attacks.length - 1,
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
      tab.on("request", (r) => {
        if (r.url() !== page.href) {
          errors.push(r.url());
        }
      });
      tab.setDefaultTimeout(5000);
      await tab.goto(page.href);
      await tab.locator("summary").click();
      let views = 0;
      for (const [i, c] of cases.entries()) {
        await tab.locator("#cases button").nth(i).click();
        invariant.equal(
          await tab.locator("#description").textContent(),
          c.description
        );
        await tab.locator("#exclusive").click();
        await tab.locator("#one").click();
        invariant.equal(await tab.locator("#worlds :disabled").count(), 1);
        await tab.locator("#all").click();
        for (const w of ids) {
          await tab.locator("#world").selectOption(String(w));
          const content = await tab.locator("#code").textContent();
          invariant.deepEqual(
            content.split("\n\n").map((s) => JSON.parse(s)),
            c.records[w].forms
          );
          const results = await tab.locator(".results code").allTextContents();
          invariant.deepEqual(
            results.map((s) => JSON.parse(s)),
            c.records[w].outputs
          );
        }
        views += await tab.evaluate((row) => {
          const get = (id) => document.getElementById(id);
          function check(ok, what) {
            if (!ok) {
              throw new Error(what);
            }
          }
          const outcomes = { 1: "True", "-1": "False", 0: "Unknown" };
          let count = 0;
          for (let f = 1; f < 16; f++) {
            get("all").click();
            const worlds = [];
            for (let i = 0; i < 4; i++) {
              if (f & (1 << i)) {
                worlds.push(i);
              } else {
                get(`include${i}`).click();
              }
            }
            check(
              get("size").textContent === `${worlds.length} of 4`,
              "Selection count"
            );
            for (const sign of [1, -1]) {
              get(String(sign === 1)).click();
              const matches = row.choices[f * sign];
              const words = [
                "No change",
                "Toggle A",
                "Toggle B",
                "Toggle both",
              ];
              check(
                get("best").textContent ===
                  (matches.length
                    ? matches.map((k) => words[k]).join("  or  ")
                    : "No shared change works"),
                "Minimum list"
              );
              for (let j = 0; j < 4; j++) {
                get(`edit${j}`).click();
                const rows = get("paths").rows;
                check(rows.length === worlds.length, "Missing outcome");
                let pass = 0;
                for (const [k, w] of worlds.entries()) {
                  const truth = row.records[w ^ j].truth;
                  check(
                    rows[k].cells[3].textContent === outcomes[truth],
                    "Changed verdict"
                  );
                  check(
                    rows[k].cells[4].textContent ===
                      (truth === sign ? "Pass" : "Fail"),
                    "Wrong goal"
                  );
                  pass += Number(truth === sign);
                }
                check(
                  get(`edit${j}`).lastElementChild.textContent ===
                    `${pass} / ${worlds.length} pass`,
                  "Score"
                );
                check(
                  get("outcome").textContent.startsWith("Fails") ===
                    pass < worlds.length,
                  "Counterexample"
                );
                check(
                  document.documentElement.scrollWidth <= innerWidth,
                  "Viewport overflow"
                );
                count++;
              }
            }
          }
          return count;
        }, c);
        await tab.locator("#reset").click();
        invariant.equal(
          await tab.locator(`#edit${c.attempt}`).getAttribute("aria-pressed"),
          "true"
        );
      }
      for (const [i, test] of attacks.entries()) {
        await tab.locator("#fault").selectOption(String(i));
        invariant.equal(
          await tab.locator("#accept").textContent(),
          test.accepted ? "Accepted" : "Rejected"
        );
        invariant.equal(
          await tab.locator("#explain").textContent(),
          test.reason
        );
      }
      invariant.deepEqual(errors, []);
      invariant.equal(views, 720);
      console.log(
        JSON.stringify({ width, views, replays: attacks.length, errors })
      );
      await tab.close();
    }
  } finally {
    await browser.close();
  }
}
