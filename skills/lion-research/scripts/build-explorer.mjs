#!/usr/bin/env node
// Packs a research model and the plan of its page into one HTML file that
// runs Lion in the browser.
//
//   node build-explorer.mjs <model.json> --page page.json [--out explorer.html]
//
// The plan says what the page is called, the short answer on top, and the
// views it has, each a list of blocks chosen for what this reader wants to
// know. The file carries the model, the plan, and the Lion engine, so it
// opens from disk with no server and no network. It also carries the saved
// text of each source a claim quotes, from sources/ beside the model, so a
// reader can see each quote where it stands.
//
// The engine is the one the lion command gives with `lion worker`: the same
// command, found as lion.mjs finds it, that built the model and that checks
// the page.
//
// It also writes page-check.json beside the page: every query the plan asks,
// as one Lion record, so they can all be run at once with the lion command.
// Runs under node or bun.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claimsOf, whereIn } from "./check-quotes.mjs";
import { checkReportProse, findJudgingWords } from "./check-report.mjs";
import { lion, lionCommand } from "./lion.mjs";

const USAGE =
  "Usage: node build-explorer.mjs <model.json> --page page.json [--out explorer.html] [--report report.md]";
const OPTIONS = ["page", "out", "report"];
const DIGIT = /\d/;
const SHOWN = 70;
const assets = join(dirname(fileURLToPath(import.meta.url)), "..", "assets");
const asset = (name) => readFileSync(join(assets, name));

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const readJson = (path, what) => {
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return fail(`Cannot read the ${what} file ${path}.`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    return fail(`The ${what} file ${path} is not valid JSON: ${error.message}`);
  }
};

const isRecord = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * JSON that is safe inside a <script> element. A "<" is the only way to end
 * the element or open a comment in it, and JSON has one only inside a string,
 * where the escape means the same.
 */
export const embedJson = (value) =>
  JSON.stringify(value).replaceAll("<", "\\u003c");

const escapeHtml = (text) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const words = () => JSON.parse(asset("words.json").toString("utf8"));

/**
 * An expression of the plan as it runs: after the wording helpers the page
 * carries and the plan's own definitions.
 */
export const within = (page, expression) => [
  "begin",
  ...Object.entries({ ...words(), ...(page.define ?? {}) }).map(
    ([name, value]) => ["define", name, value]
  ),
  expression,
];

/** The texts of a block that the plan may compute, each with what it is. */
const textsOfBlock = (block) => [
  // A lookup's answer is a function of the choices, asked with the example.
  ...(block.type === "lookup" ? [] : [["answer", block.answer]]),
  ["note", block.note],
  ["text", block.text],
  ...(block.type === "figures"
    ? (block.items ?? []).flatMap((item) => [
        [`figure: ${item.label}`, item.value],
        [`note on ${item.label}`, item.note],
      ])
    : []),
];

/** The queries one block asks, each under a name that says what it is for. */
const queriesOfBlock = (block) => {
  if (block.type === "answer") {
    return [["evidence", block.evidence]];
  }
  if (block.type === "lookup") {
    const choices = Object.entries(block.choose ?? {});
    return [
      ...choices.map(([name, choice]) => [
        `choices for ${name}`,
        choice.options,
      ]),
      // The query is a function of the choices; the example is one call of it.
      [
        "answer with the example",
        isRecord(block.example) && block.answer !== undefined
          ? [
              block.answer,
              ...choices.map(([name]) => ["quote", block.example[name]]),
            ]
          : undefined,
      ],
      [
        "with the example",
        isRecord(block.example)
          ? [
              block.query,
              ...choices.map(([name]) => ["quote", block.example[name]]),
            ]
          : undefined,
      ],
    ];
  }
  return [["query", block.query]];
};

const computed = (value) => value !== undefined && typeof value !== "string";

/**
 * Everything a plan asks of the model, as one Lion record: each text it
 * computes and each query it runs. Running it shows, before the page is
 * opened, that each one works and what it gives.
 */
export const queriesOf = (page) =>
  Object.fromEntries(
    numbered(
      [
        ["summary", page.summary],
        ...(page.views ?? []).flatMap((view, viewAt) =>
          (view.blocks ?? []).flatMap((block, blockAt) => {
            const title =
              block.question ?? block.title ?? `${block.type} ${blockAt + 1}`;
            const place = `${view.name ?? `view ${viewAt + 1}`} › ${title}`;
            return [...textsOfBlock(block), ...queriesOfBlock(block)].map(
              ([name, expression]) => [`${place} › ${name}`, expression]
            );
          })
        ),
      ]
        .filter(([, expression]) => computed(expression))
        .map(([name, expression]) => [name, within(page, expression)])
    )
  );

/**
 * The entries with each name told apart: a name that comes again, as it
 * does for two blocks with one title, is numbered, so no entry replaces
 * another.
 */
const numbered = (entries) => {
  const seen = new Map();
  return entries.map(([name, value]) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return [count === 1 ? name : `${name} (${count})`, value];
  });
};

/**
 * The goals whose first argument is a question with its readings left out,
 * which they look up the readings of, so naming one there is how a plan
 * should ask about it.
 */
const BASES = new Set(["meant", "ambiguous", "readings", "base"]);

/**
 * Every record the plan's expressions hold, except a base given to one of
 * the goals above. A pattern among them, such as `{"revenue": "?company"}`,
 * is compared as data, so it matches no question.
 */
const recordsIn = (value, found = []) => {
  if (Array.isArray(value)) {
    const skip = BASES.has(value[0]) ? 1 : -1;
    for (const [at, item] of value.entries()) {
      if (at !== skip) {
        recordsIn(item, found);
      }
    }
  } else if (isRecord(value)) {
    found.push(value);
    for (const item of Object.values(value)) {
      recordsIn(item, found);
    }
  }
  return found;
};

/**
 * A check for page-check.json: the questions the plan names as they stand
 * that the reader's choices set aside, or that sources answer in more than
 * one sense nobody chose between. A plan reaches those through `meant`.
 */
export const namedReadingsOf = (page) => {
  const named = recordsIn(Object.values(queriesOf(page)).map((e) => e.at(-1)));
  return named.length === 0
    ? {}
    : {
        "Questions the plan names that a choice set aside, or that have readings nobody chose between. This must be empty: reach each through meant, or ask the reader which sense they mean":
          [
            "find",
            "?question",
            [
              "and",
              ["in", "?question", ["quote", named]],
              [
                "or",
                ["set_aside", "?question", "?_", "?_", "?_"],
                ["ambiguous", "?question", "?_", "?_"],
              ],
            ],
          ],
      };
};

/**
 * What a reviewer should look at: text typed into the plan that holds a
 * digit, since a figure should be worked out from the model, and a figure
 * whose value was typed in.
 */
export const typedFigures = (page) =>
  [
    ["summary", page.summary],
    ...(page.views ?? []).flatMap((view) =>
      (view.blocks ?? []).flatMap((block) =>
        textsOfBlock(block).map(([name, text]) => [
          `${view.name} › ${block.question ?? block.title ?? block.type} › ${name}`,
          text,
        ])
      )
    ),
  ].filter(([name, text]) =>
    name.includes("figure: ")
      ? typeof text === "string" || typeof text === "number"
      : typeof text === "string" && DIGIT.test(text)
  );

const GRAPH_REL_OPS = new Set([
  "graph/cycles",
  "graph/dominators",
  "graph/influence",
  "graph/pageRank",
  "graph/components",
  "graph/shortestPath",
  "graph/topologicalOrder",
]);

/** Collects every declared relation and schema name from a saved Lion database. */
const declaredBindingsOf = (database) => {
  const names = new Set();
  const walk = (node) => {
    if (!Array.isArray(node)) {
      return;
    }
    const [head, name] = node;
    if (
      (head === "relation" || head === "schema") &&
      typeof name === "string"
    ) {
      names.add(name);
      return;
    }
    if (head === "begin") {
      for (const item of node.slice(1)) {
        walk(item);
      }
    }
  };
  walk(database);
  return names;
};

const addLambdaParams = (bound, params) => {
  const next = new Set(bound);
  if (typeof params === "string") {
    next.add(params);
  } else if (Array.isArray(params)) {
    for (const param of params) {
      if (typeof param === "string") {
        next.add(param);
      }
    }
  }
  return next;
};

const defineNameOf = (target) => {
  if (typeof target === "string") {
    return target;
  }
  if (Array.isArray(target) && typeof target[0] === "string") {
    return target[0];
  }
  return undefined;
};

const visitBeginItems = (items, bound, where, visit) => {
  const next = new Set(bound);
  for (const item of items) {
    if (Array.isArray(item) && item[0] === "define") {
      const target = item[1];
      const name = defineNameOf(target);
      const inner = Array.isArray(target)
        ? addLambdaParams(next, target.slice(1))
        : next;
      for (const val of item.slice(2)) {
        visit(val, inner, where);
      }
      if (name !== undefined) {
        next.add(name);
      }
    } else {
      visit(item, next, where);
    }
  }
};

const visitLetForm = (node, bound, where, visit) => {
  const sequential = node[0] === "let*";
  const next = new Set(bound);
  const bindings = Array.isArray(node[1]) ? node[1] : [];
  for (const pair of bindings) {
    if (Array.isArray(pair) && pair.length >= 2) {
      visit(pair[1], sequential ? next : bound, where);
      if (typeof pair[0] === "string") {
        next.add(pair[0]);
      }
    }
  }
  for (const body of node.slice(2)) {
    visit(body, next, where);
  }
};

const visitCondForm = (clauses, bound, where, visit) => {
  for (const clause of clauses) {
    if (!(Array.isArray(clause) && clause.length >= 2)) {
      continue;
    }
    if (clause[0] !== "else") {
      visit(clause[0], bound, where);
    }
    for (const body of clause.slice(1)) {
      visit(body, bound, where);
    }
  }
};

const visitSpecialArray = (node, bound, where, visit) => {
  const head = node[0];
  if (head === "quote") {
    return true;
  }
  if (head === "lambda") {
    const next = addLambdaParams(bound, node[1]);
    for (const body of node.slice(2)) {
      visit(body, next, where);
    }
    return true;
  }
  if (head === "begin") {
    visitBeginItems(node.slice(1), bound, where, visit);
    return true;
  }
  if (head === "let" || head === "let*") {
    visitLetForm(node, bound, where, visit);
    return true;
  }
  if (head === "cond") {
    visitCondForm(node.slice(1), bound, where, visit);
    return true;
  }
  if (head === "query" || head === "why") {
    if (node.length >= 2) {
      visit(node[1], bound, where);
    }
    return true;
  }
  if (head === "find") {
    for (const part of node.slice(1, 3)) {
      visit(part, bound, where);
    }
    return true;
  }
  return false;
};

const visitCallArgs = (node, bound, where, visit) => {
  const head = node[0];
  if (Array.isArray(head)) {
    visit(head, bound, where);
  }
  const skipRelArg = typeof head === "string" && GRAPH_REL_OPS.has(head);
  for (let i = 1; i < node.length; i += 1) {
    if (!(skipRelArg && i === 1)) {
      visit(node[i], bound, where);
    }
  }
};

/**
 * Finds bare string literals in `page`'s Lion expressions that collide with a
 * relation or schema declared in `database` (and are not lexically shadowed or
 * wrapped in `["quote", ...]`). Such strings evaluate to the relation/schema
 * object rather than a string, causing runtime "value that is not data" errors.
 */
export const bareBindingsIn = (page, database) => {
  const declared = declaredBindingsOf(database);
  if (declared.size === 0) {
    return [];
  }
  const findings = [];
  const visit = (node, bound, where) => {
    if (typeof node === "string") {
      if (!(node.startsWith("?") || bound.has(node)) && declared.has(node)) {
        findings.push({ name: node, where });
      }
      return;
    }
    if (Array.isArray(node)) {
      if (node.length > 0 && !visitSpecialArray(node, bound, where, visit)) {
        visitCallArgs(node, bound, where, visit);
      }
      return;
    }
    if (isRecord(node)) {
      for (const val of Object.values(node)) {
        visit(val, bound, where);
      }
    }
  };
  for (const [where, expr] of Object.entries(queriesOf(page))) {
    visit(expr, new Set(), where);
  }
  return findings;
};

/**
 * The saved text of each source a claim quotes, and where each claim's
 * quote stands in it, so the page can show a quote in its place. `textOf`
 * gives a source's saved text, or undefined when none was saved.
 */
export const passagesOf = (database, textOf) => {
  const texts = {};
  const marks = {};
  for (const claim of claimsOf(database)) {
    const text = textOf(String(claim.source));
    const at =
      text === undefined ? undefined : whereIn(text, String(claim.quote));
    if (at !== undefined) {
      texts[claim.source] = text;
      marks[claim.id] = at;
    }
  }
  return { marks, texts };
};

/**
 * The page for a model: the shell, with the data, engine, and script added.
 * `passages`, from `passagesOf`, lets the page show each quote in its source.
 * `engine` is the script of the Web Worker that runs Lion, as text or bytes.
 */
export const buildExplorer = ({
  database,
  page,
  generated,
  passages,
  engine,
}) => {
  const data = embedJson({
    generated,
    database,
    page,
    words: words(),
    ...passages,
  });
  const script = asset("explorer.js")
    .toString("utf8")
    .replaceAll("</script", "<\\/script");
  const scripts = [
    `<script type="application/json" id="lion-data">${data}</script>`,
    `<script type="text/plain" id="lion-engine">${Buffer.from(engine).toString("base64")}</script>`,
    `<script>${script}</script>`,
  ];
  const title = String(page?.title ?? "Research model");
  // Functions as replacements, so a "$" in the data is not read as a pattern.
  return asset("explorer.html")
    .toString("utf8")
    .replace(
      "<title>Research model</title>",
      () => `<title>${escapeHtml(title)}</title>`
    )
    .replace("<!--LION:SCRIPTS-->", () => scripts.join("\n"));
};

/**
 * The Lion engine of the lion command, as the bytes of a Web Worker script.
 * The page runs it, so the page runs the Lion that checks it.
 */
const engineOf = () => {
  const made = lion(["worker"], "buffer");
  if (made.status !== 0) {
    const said = `${made.error?.message ?? ""}${made.stderr ?? ""}${made.stdout ?? ""}`;
    return fail(
      `${lionCommand()} worker did not give the Lion engine for the page: ${said.trim()}\nThe page runs the Lion of the command that checks it, which has \`lion worker\` in @lionlang/cli after 0.13.1. Run \`bunx @lionlang/cli@latest --version\` once, or name a lion command in LION_CLI.`
    );
  }
  return made.stdout;
};

/** Splits the arguments into the `--name value` options and the paths. */
const parseArguments = (args) => {
  const options = {};
  const paths = [];
  const rest = [...args];
  while (rest.length > 0) {
    const arg = rest.shift();
    const name = arg.startsWith("--") ? arg.slice(2) : undefined;
    if (name !== undefined && OPTIONS.includes(name)) {
      options[name] = rest.shift();
    } else {
      paths.push(arg);
    }
  }
  return { options, paths };
};

/**
 * Checks static prose fields in an explorer page plan (title, static summary,
 * and static block text/notes) for uncalibrated judging words using
 * `check-report.mjs`, and optionally verifies an accompanying markdown report
 * against the model database.
 */
export const checkExplorerPageProse = (page, database, reportText) => {
  const staticEntries = [
    ["title", page?.title],
    ["summary", page?.summary],
    ...(page?.views ?? []).flatMap((view, viewAt) =>
      (view.blocks ?? []).flatMap((block, blockAt) => {
        const place = `${view.name ?? `view ${viewAt + 1}`} › ${
          block.question ?? block.title ?? `${block.type} ${blockAt + 1}`
        }`;
        return [
          [`${place} › answer`, block.answer],
          [`${place} › text`, block.text],
          [`${place} › note`, block.note],
        ];
      })
    ),
  ].filter(([, value]) => typeof value === "string" && value.length > 0);

  const findings = [];
  const allJudging = new Set();
  for (const [where, text] of staticEntries) {
    const words = findJudgingWords(text);
    if (words.length > 0) {
      findings.push({ where, words });
      for (const word of words) {
        allJudging.add(word);
      }
    }
  }

  const reportCheck =
    typeof reportText === "string"
      ? checkReportProse(reportText, database ?? [])
      : undefined;

  return {
    findings,
    judgingWords: [...allJudging].sort(),
    ok: findings.length === 0 && (reportCheck === undefined || reportCheck.ok),
    ...(reportCheck === undefined ? {} : { reportCheck }),
  };
};

const main = (args) => {
  const { options, paths } = parseArguments(args);
  if (paths.length !== 1 || options.page === undefined) {
    fail(USAGE);
  }
  const [path] = paths;
  const database = readJson(path, "model");
  if (!(Array.isArray(database) && database[0] === "begin")) {
    fail(
      `${path} is not a saved Lion database. Pass the file that the lion command was given as --database.`
    );
  }
  const page = readJson(options.page, "page plan");
  if (!(isRecord(page) && Array.isArray(page.views) && page.views.length > 0)) {
    fail(
      `${options.page} must hold one JSON record with "title", "summary", and "views": a list of views, each with a "name" and its "blocks".`
    );
  }
  const bare = bareBindingsIn(page, database);
  if (bare.length > 0) {
    const details = bare
      .map(
        ({ name, where }) =>
          `  - ${where}: bare "${name}" resolves to a declared relation/schema — wrap in ["quote", "${name}"]`
      )
      .join("\n");
    fail(
      `${options.page} contains ${bare.length} unquoted relation/schema binding(s) in value position:\n${details}`
    );
  }
  const out = resolve(options.out ?? join(dirname(path), "explorer.html"));
  const engine = engineOf();
  const passages = passagesOf(database, (source) => {
    const saved = join(dirname(path), "sources", `${source}.txt`);
    return existsSync(saved) ? readFileSync(saved, "utf8") : undefined;
  });
  const html = buildExplorer({
    database,
    page,
    generated: new Date().toISOString().slice(0, 10),
    passages,
    engine,
  });
  writeFileSync(out, html);
  const check = join(dirname(out), "page-check.json");
  const checks = { ...queriesOf(page), ...namedReadingsOf(page) };
  writeFileSync(check, `${JSON.stringify(checks, null, 1)}\n`);
  console.log(
    `${out} (${Math.round(html.length / 1024)} KB, with the saved text of ${Object.keys(passages.texts).length} sources, so ${Object.keys(passages.marks).length} quotes show where they stand)`
  );
  console.log(
    `${check} (${Object.keys(checks).length} texts, queries, and checks). The page runs the Lion of \`${lionCommand()}\`; check it with the same: ${lionCommand()} ${check} --database ${resolve(path)}`
  );
  if (Object.keys(namedReadingsOf(page)).length > 0) {
    console.log(
      "The plan names questions as records. The last check in page-check.json lists those a choice set aside or that have senses nobody chose; run it, and change the plan until it gives []."
    );
  }
  const typed = typedFigures(page);
  for (const [name, text] of typed) {
    console.log(`typed in  ${name}: ${String(text).slice(0, SHOWN)}`);
  }
  if (typed.length > 0) {
    console.log(
      "The texts above were typed into the plan and hold a digit. A figure should be a Lion expression, so the model works it out. A digit in a name, such as a product's, is fine."
    );
  }
  const reportText =
    options.report !== undefined && existsSync(options.report)
      ? readFileSync(options.report, "utf8")
      : undefined;
  const prose = checkExplorerPageProse(page, database, reportText);
  for (const finding of prose.findings) {
    console.log(`judging in ${finding.where}: ${finding.words.join(", ")}`);
  }
  if (prose.reportCheck !== undefined && !prose.reportCheck.ok) {
    fail(
      `Report prose check failed for ${options.report}:\n  - ${prose.reportCheck.problems.join("\n  - ")}`
    );
  }
};

// True when this file is the program that was started, by whatever path:
// the skill is often installed as a link.
const started = () => {
  try {
    return (
      realpathSync(process.argv[1] ?? "") ===
      realpathSync(fileURLToPath(import.meta.url))
    );
  } catch {
    return false;
  }
};

if (started()) {
  main(process.argv.slice(2));
}
