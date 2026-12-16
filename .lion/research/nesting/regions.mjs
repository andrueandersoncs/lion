// Every policy occurrence is assigned to exactly one region at each scope.
// These are syntactic projections. No commutation of events is assumed.
import invariant from "node:assert/strict";
import ts from "typescript";
import { typescript } from "../match/census.mjs";
import { syntax } from "../parity/cost.mjs";
import { cover } from "../residual/select.mjs";
import { collect } from "../residual/terms.mjs";
import { retired } from "../seed/boot.mjs";

const tests = new Set(["===", "!==", ">", ">=", "<", "<=", "in", "instanceof"]);
const chain = new Set(["&&", "||", "??"]);
const levels = ["expression", "statement", "body"];
function op(n) {
  if (ts.isBinaryExpression(n)) {
    const name = ts.tokenToString(n.operatorToken.kind);
    if (tests.has(name)) {
      return name;
    }
    if (chain.has(name)) {
      return ts.isBinaryExpression(n.parent) &&
        n.parent.operatorToken.kind === n.operatorToken.kind
        ? ""
        : name;
    }
  }
  if (
    ts.isPrefixUnaryExpression(n) &&
    n.operator === ts.SyntaxKind.ExclamationToken
  ) {
    return "!";
  }
  if (syntax.has(n.kind) && !chain.has(ts.tokenToString(n.kind))) {
    return ts.SyntaxKind[n.kind];
  }
  return null;
}

export function regions(files, strict = false) {
  const labels = [];
  const counts = {},
    expression = [],
    statement = [],
    body = [];
  let held = 0;
  function walk(n, block, row, term) {
    const scope = ts.isFunctionLike(n) ? [] : block;
    const current = scope !== block || ts.isStatement(n) ? [] : row;
    const label = op(n);
    const connect = label === "" || ts.isParenthesizedExpression(n);
    let children = connect ? term : null;
    if (label) {
      counts[label] = (counts[label] ?? 0) + 1;
      const available =
        chain.has(label) ||
        tests.has(label) ||
        label === "!" ||
        label === "QuestionDotToken" ||
        (!strict && label === "ConditionalExpression");
      if (available) {
        const group = term ?? [];
        for (const [words, word] of [
          [expression, group],
          [statement, current],
          [body, scope],
        ]) {
          if (!word.length) {
            words.push(word);
          }
          word.push(labels.length);
        }
        labels.push(`ts:${label}`);
        children = group;
      } else {
        held++;
      }
    }
    ts.forEachChild(n, (child) => walk(child, scope, current, children));
  }
  for (const [name, text] of Object.entries(files)) {
    const node = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
    invariant.equal(node.parseDiagnostics.length, 0);
    walk(node, [], [], null);
  }
  for (const words of [expression, statement, body]) {
    invariant.deepEqual(
      words.flat().sort((a, b) => a - b),
      [...labels.keys()]
    );
    for (const word of words) {
      for (const [j, slot] of word.entries()) {
        if (j) {
          invariant.ok(word[j - 1] < slot);
        }
      }
    }
  }
  const read = (words) => words.map((xs) => xs.map((i) => labels[i]));
  return {
    expression: read(expression),
    statement: read(statement),
    body: read(body),
    held,
    counts,
  };
}
export function confirm({ control, relation, total }, row, prefix) {
  invariant.deepEqual(row.counts, { ...control, ...relation });
  const labels = Object.entries(row.counts).flatMap(([k, n]) =>
    new Array(n).fill(prefix + k)
  );
  const [first, ...rest] = levels.map((level) => row[level].flat().sort());
  for (const t of rest) {
    invariant.deepEqual(first, t);
  }
  const counts = new Map();
  for (const label of labels) {
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  for (const label of first) {
    invariant.ok(counts.get(label) > 0);
    counts.set(label, counts.get(label) - 1);
  }
  invariant.equal(first.length + row.held, total);
  const profile = levels.map((key) => row[key].length);
  invariant.ok(profile[0] >= profile[1] && profile[1] >= profile[2]);
  return profile;
}
export function disjoint(files) {
  let all = 0,
    removed = 0,
    roots = 0,
    cases = 0;
  for (const { file, options } of collect(files)) {
    const { gain } = cover(options, 1);
    all += gain;
    if (retired.includes(file)) {
      removed += gain;
    } else {
      roots += options.length;
      cases += options.filter((x) => x.guard).length;
    }
  }
  return { all, removed, retained: all - removed, roots, cases };
}
export function retained(files) {
  const copy = { ...files };
  for (const f of retired) {
    invariant.ok(Object.hasOwn(copy, f));
    delete copy[f];
  }
  const reference = typescript(copy);
  return { files: copy, reference };
}
