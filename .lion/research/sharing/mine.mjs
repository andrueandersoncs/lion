// Discover binder-free decision trees. Each different opaque operand is a
// formal parameter. Repeated syntax is invoked once per occurrence.
import invariant from "node:assert/strict";
import ts from "typescript";
import { inventory } from "../implicit/inventory.mjs";

const words = {
  "===": "Same",
  "!==": "Different",
  "<": "Less",
  ">": "Greater",
  "<=": "AtMost",
  ">=": "AtLeast",
  in: "Member",
  instanceof: "Instance",
  "&&": "All",
  "||": "Any",
  "??": "Present",
  "!": "Not",
  "?": "Choose",
};
const links = new Set(["&&", "||", "??"]);
const operation = (n) =>
  ts.isBinaryExpression(n)
    ? n.operatorToken.getText()
    : ts.isConditionalExpression(n)
      ? "?"
      : ts.isPrefixUnaryExpression(n) &&
          n.operator === ts.SyntaxKind.ExclamationToken
        ? "!"
        : null;

export function pattern(root, text, minimum = 2) {
  let cost = 0,
    output = "",
    at = root.getStart();
  const parameters = new Map(),
    names = [];
  function visit(n, parent) {
    const op = operation(n);
    if (ts.isParenthesizedExpression(n)) {
      visit(n.expression, null);
    } else if (Object.hasOwn(words, op)) {
      if (!(op === parent && links.has(op))) {
        cost++;
        names.push(words[op]);
      }
      const nodes = ts.isBinaryExpression(n)
        ? [n.left, n.right]
        : op === "!"
          ? [n.operand]
          : [n.condition, n.whenTrue, n.whenFalse];
      for (const child of nodes) {
        visit(child, op);
      }
    } else {
      const key = n.getText();
      if (!parameters.has(key)) {
        parameters.set(key, parameters.size);
      }
      output += `${text.slice(at, n.getStart())}$${parameters.get(key)}`;
      at = n.end;
    }
  }
  visit(root, null);
  output += text.slice(at, root.end);
  if (cost < minimum || !/^[\s$0-9!.<>?=:|&inestafoc]+$/.test(output)) {
    return;
  }
  const args = [...parameters.keys()];
  if (args.some((arg) => arg.includes("//"))) {
    return;
  }
  return { cost, output, args, label: `$ask${names.join("")}` };
}

export function mine(files) {
  const records = [],
    counts = new Map();
  let possible = 0;
  for (const [file, text] of Object.entries(files)) {
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    invariant.equal(tree.parseDiagnostics.length, 0);
    const options = [];
    function scan(n) {
      if (ts.isIdentifier(n) && n.text.startsWith("$ask")) {
        throw new Error("Reserved helper");
      }
      const op = operation(n);
      if (
        Object.hasOwn(words, op) &&
        !(links.has(op) && operation(n.parent) === op)
      ) {
        const key = pattern(n, text);
        if (key) {
          const { output, cost, label, args } = key;
          if (!counts.has(output)) {
            counts.set(output, {
              output,
              cost,
              label,
              total: 0,
              arity: args.length,
            });
          }
          const row = counts.get(output);
          invariant.equal(row.cost, cost);
          row.total++;
          options.push({ row, args, begin: n.getStart(), end: n.end });
          possible++;
        }
      }
      ts.forEachChild(n, scan);
    }
    scan(tree);
    records.push({ file, text, options });
  }
  return select(records, counts, possible);
}

export function select(records, counts, possible) {
  const candidates = [...counts.values()].filter(
    (x) => x.total * (x.cost - 1) > x.cost + 1
  );
  // A forest of non-overlapping actual occurrences. Account for each retained
  // operation in the cost, including any copies of an uncovered expression.
  const enabled = new Set(candidates);
  let kept;
  for (;;) {
    kept = new Map();
    for (const { options } of records) {
      let end = 0;
      for (const site of options) {
        if (site.begin >= end && enabled.has(site.row)) {
          const x = site.row;
          if (!kept.has(x)) {
            kept.set(x, []);
          }
          kept.get(x).push(site);
          end = site.end;
        }
      }
    }
    const losses = candidates.filter(
      (x) =>
        enabled.has(x) &&
        kept.has(x) &&
        kept.get(x).length * (x.cost - 1) <= x.cost + 1
    );
    if (!losses.length) {
      break;
    }
    for (const x of losses) {
      enabled.delete(x);
    }
  }
  const library = {},
    applications = [];
  for (const [x, sites] of kept) {
    let name = x.label;
    let suffix = 1;
    while (Object.hasOwn(library, name)) {
      name = x.label + ++suffix;
    }
    library[name] = x.output;
    applications.push({
      name,
      uses: sites.length,
      controls: x.cost,
      arity: x.arity,
    });
    for (const site of sites) {
      site.name = name;
    }
  }
  const programs = {},
    changed = {};
  for (const { file, text, options } of records) {
    let out = "",
      start = 0,
      n = 0;
    for (const site of options) {
      if (!site.name) {
        continue;
      }
      invariant.ok(site.begin >= start);
      out += `${text.slice(start, site.begin) + site.name}(${site.args.join(", ")})`;
      start = site.end;
      n++;
    }
    programs[file] = out + text.slice(start);
    if (n) {
      changed[file] = n;
    }
  }
  return {
    programs,
    library,
    applications,
    changed,
    possible,
    variants: counts.size,
    candidates: candidates.length,
  };
}

if (import.meta.main) {
  const x = inventory();
  const { programs, ...result } = mine({ ...x.core, ...x.tool });
  console.log(JSON.stringify(result));
}
