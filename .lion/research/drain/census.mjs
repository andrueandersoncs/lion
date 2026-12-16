// GF.DRAIN, syntactic ceilings on the authored GF.SEED ledger. A decision
// belongs to its nearest explicit loop (including initializer and update).
// Function and static block boundaries reset that context. The narrower
// ceiling charges an if only once even if both arms are immediate exits.
// A jump itself never cost a site, and the guard, result and effects stay.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";
import { specification, typescript } from "../match/census.mjs";
import { read, replacement, retired } from "../seed/boot.mjs";

const loops = new Set([
  "ForStatement",
  "ForOfStatement",
  "ForInStatement",
  "DoStatement",
  "WhileStatement",
]);
const other = new Set([
  "IfStatement",
  "ConditionalExpression",
  "CaseClause",
  "CatchClause",
  "QuestionDotToken",
]);
const comparison = new Set([
  "===",
  "!==",
  ">",
  "<",
  ">=",
  "<=",
  "in",
  "instanceof",
]);
const chain = new Set(["&&", "||", "??"]);
const count = (record, key) => {
  record[key] = (record[key] ?? 0) + 1;
};
const total = (record) => Object.values(record).reduce((acc, n) => acc + n, 0);
const boundary = (n) =>
  ts.isFunctionLike(n) || ts.isClassStaticBlockDeclaration(n);
const loop = (n) => ts.isIterationStatement(n, false);

function site(n, library) {
  const kind = ts.SyntaxKind[n.kind];
  if (loops.has(kind) || other.has(kind)) {
    return kind;
  }
  if (
    ts.isCallExpression(n) &&
    ts.isIdentifier(n.expression) &&
    n.expression.text.startsWith("$ask")
  ) {
    invariant.ok(Object.hasOwn(library, n.expression.text), n.expression.text);
    return "use";
  }
  if (
    ts.isPrefixUnaryExpression(n) &&
    n.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return "!";
  }
  if (ts.isBinaryExpression(n)) {
    const op = n.operatorToken.getText();
    if (comparison.has(op)) {
      return op;
    }
    if (
      chain.has(op) &&
      !(
        ts.isBinaryExpression(n.parent) &&
        n.parent.operatorToken.kind === n.operatorToken.kind
      )
    ) {
      return op;
    }
  }
}

// Return and throw are syntactic requests. A catch or finally may still
// intercept them. A break aimed only at a switch or a block is not a loop exit.
function jump(n) {
  if (ts.isReturnStatement(n)) {
    return "return";
  }
  if (ts.isThrowStatement(n)) {
    return "throw";
  }
  if (!(ts.isBreakStatement(n) || ts.isContinueStatement(n))) {
    return;
  }
  const name = ts.isBreakStatement(n) ? "break" : "continue";
  if (n.label) {
    for (let p = n.parent; p && !boundary(p); p = p.parent) {
      if (ts.isLabeledStatement(p) && p.label.text === n.label.text) {
        let target = p.statement;
        while (ts.isLabeledStatement(target)) {
          target = target.statement;
        }
        return loop(target) ? name : "otherLabel";
      }
    }
    throw new Error("Unresolved jump");
  }
  if (ts.isBreakStatement(n)) {
    for (let p = n.parent; p && !boundary(p) && !loop(p); p = p.parent) {
      if (ts.isSwitchStatement(p)) {
        return "switch";
      }
    }
  }
  return name;
}
function immediate(arm) {
  const stmt =
    arm && ts.isBlock(arm)
      ? arm.statements.length === 1
        ? arm.statements[0]
        : undefined
      : arm;
  const tag = stmt && jump(stmt);
  return tag === "switch" || tag === "otherLabel" ? undefined : tag;
}

// Separate one direct exit (a likely candidate for a stop law) from
// mixtures. Include comparisons and data-dependent controls in the
// generous site ceiling, regardless of whether they implement iteration.
const kinds = ["fallthrough", "indirect", "single", "mixed"];
const partitions = () =>
  Object.fromEntries(kinds.map((k) => [k, { loops: 0, sites: 0, guards: 0 }]));
function account(groups, owner) {
  let kind = "mixed";
  if (!owner.exits) {
    kind = "fallthrough";
  } else if (!owner.guards) {
    kind = "indirect";
  } else if (owner.exits === 1) {
    kind = "single";
  }
  const group = groups[kind];
  group.loops++;
  group.guards += owner.guards;
  group.sites += owner.sites;
}

export function inspect(files, library = {}) {
  const all = {},
    covered = {},
    exits = {},
    direct = {},
    profiles = {},
    partition = partitions();
  const names = Object.keys(files).sort();
  const hash = createHash("sha256");
  let iterations = 0,
    roots = 0,
    guards = 0,
    plain = 0,
    top = 0,
    dual = 0,
    withExit = 0,
    withStop = 0,
    oneStop = 0;
  for (const file of names) {
    const tree = ts.createSourceFile(
      file,
      files[file],
      ts.ScriptTarget.Latest,
      true
    );
    invariant.equal(tree.parseDiagnostics.length, 0, file);
    hash.update(file);
    function visit(n, outer) {
      let owner = boundary(n) ? null : outer;
      const iteration = loop(n);
      if (iteration) {
        roots += Number(!owner);
        owner = { node: n, exits: 0, guards: 0, sites: 0, types: new Set() };
        iterations++;
      }
      const tag = site(n, library);
      if (tag) {
        count(all, tag);
        if (owner) {
          owner.sites++;
          count(covered, tag);
        }
        hash.update(
          JSON.stringify([n.getStart(), tag, owner?.node.getStart()])
        );
      }
      if (owner) {
        const exit = jump(n);
        if (exit) {
          count(exits, exit);
          if (exit !== "switch" && exit !== "otherLabel") {
            owner.exits++;
          }
        }
        if (ts.isIfStatement(n)) {
          const left = immediate(n.thenStatement),
            right = immediate(n.elseStatement);
          if (left || right) {
            for (const x of [left, right]) {
              if (x) {
                count(direct, x);
                owner.types.add(x);
              }
            }
            dual += Number(Boolean(left && right));
            guards++;
            owner.guards++;
            const single = !n.elseStatement;
            plain += Number(single);
            const body = owner.node.statement;
            top += Number(
              single && (body === n || (ts.isBlock(body) && body === n.parent))
            );
            hash.update(JSON.stringify([n.getStart(), left, right]));
          }
        }
      }
      ts.forEachChild(n, (child) => visit(child, owner));
      if (iteration) {
        account(partition, owner);
        withExit += Number(owner.exits > 0);
        withStop += Number(owner.guards > 0);
        oneStop += Number(owner.guards === 1 && owner.exits === 1);
        count(profiles, [...owner.types].sort().join("+") || "none");
      }
    }
    visit(tree, null);
  }
  const sites = total(all),
    wide = total(covered);
  const free = iterations + guards;
  invariant.equal(
    iterations,
    [...loops].reduce((n, k) => n + (covered[k] ?? 0), 0)
  );
  invariant.equal(total(profiles), iterations);
  invariant.equal(total(direct), guards + dual);
  invariant.ok(free <= wide && wide <= sites);
  return {
    files: names.length,
    sites,
    all,
    covered,
    exits,
    direct,
    profiles,
    partition,
    iterations,
    roots,
    guards,
    plain,
    top,
    dual,
    withExit,
    withStop,
    oneStop,
    wide,
    limited: free,
    digest: hash.digest("hex"),
  };
}

const normalize = (text) =>
  text
    .replace(/\$handler\((\d)\)/g, "$handler$1,")
    .replace(/\| \$role\((\w+)\)/g, "| $role$1");
function scopes() {
  // Materializing the actual authored distribution requires Bun. Keep
  // the independent syntax counter usable by Node-based property tests.
  const { prepare } = createRequire(import.meta.url)("../direction/system.mjs");
  const {
    files: { "library.json": data, ...compiler },
    programs,
  } = prepare();
  const { core, tool, specs, other: json } = inventory();
  invariant.deepEqual(
    Object.keys(programs).sort(),
    [...Object.keys(core), ...Object.keys(tool)].sort()
  );
  for (const path of retired) {
    invariant.ok(Object.hasOwn(programs, path));
    delete programs[path];
  }
  const section = (scope) =>
    Object.fromEntries(
      Object.entries(programs)
        .filter(([path]) => Object.hasOwn(scope, path))
        .map(([path, text]) => [path, normalize(text)])
    );
  const library = JSON.parse(data);
  const templates = {};
  for (const [name, text] of Object.entries(library)) {
    invariant.match(name, /^\$ask[A-Za-z0-9]+$/);
    templates[`${name}.ts`] = text;
  }
  const groups = {
    runtime: section(core),
    extractor: section(tool),
    seed: { ...replacement(), "cold.mjs": read("cold.mjs") },
    compiler,
    templates,
  };
  const sources = Object.assign({}, ...Object.values(groups));
  invariant.equal(
    Object.keys(sources).length,
    Object.values(groups).reduce((n, files) => n + Object.keys(files).length, 0)
  );
  // Guard against a later specification acquiring a statement loop. In
  // this closure loops introduced by tail-call lowering are generated.
  const statement = new Set([
    "for",
    "for-in",
    "for-of",
    "for-await",
    "for-range",
    "while",
    "do",
  ]);
  function check(x) {
    if (!x || typeof x !== "object") {
      return;
    }
    if (Array.isArray(x)) {
      if (x[0] === "quote") {
        return;
      }
      invariant.ok(!statement.has(x[0]), "Explicit specification loop");
    }
    Object.values(x).forEach(check);
  }
  for (const text of Object.values(specs)) {
    const spec = JSON.parse(text);
    for (const fn of spec.functions) {
      check(fn.body);
    }
    for (const constant of spec.constants ?? []) {
      check(constant.value);
    }
    for (const stmt of spec.statements ?? []) {
      check(stmt);
    }
    invariant.equal(spec.classes?.length ?? 0, 0);
  }
  for (const text of Object.values(json)) {
    check(JSON.parse(text));
  }
  return {
    groups,
    library,
    shared: {
      specifications: specification(specs, specs).specs.total,
      otherJson: 0,
      definitions: Object.keys(library).length,
      primitives: comparison.size + chain.size + 2,
    },
  };
}

export function census() {
  const { groups, library, shared } = scopes();
  const rows = {};
  for (const [key, files] of Object.entries(groups)) {
    const row = inspect(files, library);
    invariant.equal(
      row.sites,
      typescript(files).total + (row.all.use ?? 0),
      key
    );
    rows[key] = row;
  }
  invariant.equal(rows.templates.iterations, 0);
  const sum = (k) => Object.values(rows).reduce((s, r) => s + r[k], 0);
  const baseline = sum("sites") + total(shared);
  invariant.equal(baseline, 24_782);
  const needed = baseline - Math.floor(29_310 * 0.75);
  const wide = sum("wide"),
    limited = sum("limited"),
    loops = sum("iterations"),
    roots = sum("roots"),
    stops = sum("guards");
  const bounds = (free) => ({
    free,
    onePerRegion: free - roots,
    onePerLoop: free - loops,
    onePerLoopAndStop: free - loops - stops,
  });
  const partition = partitions();
  for (const row of Object.values(rows)) {
    for (const key of kinds) {
      for (const field of ["loops", "sites", "guards"]) {
        partition[key][field] += row.partition[key][field];
      }
    }
  }
  const partitionsSum = (key) =>
    Object.values(partition).reduce((s, r) => s + r[key], 0);
  invariant.deepEqual(["loops", "sites", "guards"].map(partitionsSum), [
    loops,
    wide,
    stops,
  ]);
  invariant.equal(partition.single.loops, sum("oneStop"));
  return {
    metrics: { wide: wide >= needed, limited: limited >= needed },
    baseline,
    needed,
    wide: bounds(wide),
    limited: bounds(limited),
    loops,
    roots,
    stops,
    strictNoElse: loops + sum("plain"),
    immediateBody: loops + sum("top"),
    alternativeExitUnits:
      loops +
      Object.values(rows).reduce(
        (s, r) =>
          s +
          total(r.exits) -
          (r.exits.switch ?? 0) -
          (r.exits.otherLabel ?? 0),
        0
      ),
    withExit: sum("withExit"),
    withDirect: sum("withStop"),
    singleDirect: sum("oneStop"),
    partition,
    shared,
    rows,
    scope: [
      "GF.SEED authoring sources. Count each control, comparison and question call once. Definitions and primitive choices remain charged.",
      "A loop owns its header and descendants up to the next loop or function. Nested loops contribute once. Static blocks start a fresh region.",
      "Limited credits a loop and one if for either single direct exit arm, allowing one pair of braces. The predicate, its uses and any result computation stay.",
      "Returns and throws are syntactic. Catches and finally may intervene. Breaks to switches and non-loop labels are excluded. Alternative exit units are not in the baseline.",
      "The partition gives loops with no syntactic exits, only indirect exits, one direct and no other exit, and the remaining mixtures. A region is one outermost loop in its function.",
      "No implicit iteration, callback, tail-recursion or generated loop earns savings. Neither ceiling shows that any control can actually be removed.",
    ],
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(census(), null, 2));
}
