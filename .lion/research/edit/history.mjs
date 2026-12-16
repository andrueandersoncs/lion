// GF.EDIT. Train once, before all 24 changes. Cache blob computations only.
// We inspect source edits. No claim is made about whether a historical edit
// changed an observable outcome or how much effort a maintainer spent on it.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import ts from "typescript";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { compiler } from "../branch/language.mjs";
import { mine } from "../branch/mine.mjs";
import { testFile } from "../parity/cost.mjs";
import { pattern } from "../sharing/mine.mjs";

const tip = "377bac0c42ec2cbccbf5e6eecebe6adaeceb6390";
const dir = "packages/core/src";
const env = { ...cleanGitEnv(), GIT_NO_REPLACE_OBJECTS: "1" };
const git = (...args) =>
  execFileSync("git", args, {
    env,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
const compare = /^(===|!==|[<>]=?)$/;
const mode = (branch) => (branch ? "$when" : "$ask");
const plus = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);

function census(text, patterns) {
  const root = ts.createSourceFile(
    "file.ts",
    text,
    ts.ScriptTarget.Latest,
    true
  );
  invariant.equal(root.parseDiagnostics.length, 0);
  const calls = [],
    sites = [],
    slots = new Map();
  let at = 0;
  // Associate an operator with its exact template offset. A comparison
  // inside an opaque argument must remain an independent residual edit.
  function offer(term, branch) {
    const begin = branch ? term.parent.getStart() : term.getStart();
    if (begin < at) {
      return;
    }
    const shape = pattern(term, text, branch ? 1 : 2);
    if (!shape) {
      return;
    }
    const { output, args } = shape;
    const id = patterns.get(mode(branch) + output);
    if (id === undefined) {
      return;
    }
    at = term.end + Number(branch);
    const call = { id, begin, end: at, args };
    calls.push(call);
    let shift = term.getStart();
    const expanded = output.replace(
      /\$(\d+)|===|!==|[<>]=?/g,
      (token, hole, index) => {
        if (hole === undefined) {
          slots.set(shift + index, { call, index });
          return token;
        }
        const arg = args[Number(hole)];
        shift += arg.length - token.length;
        return arg;
      }
    );
    invariant.equal(expanded, term.getText());
  }
  function scan(n, enclosing) {
    let scope = enclosing;
    if (ts.isIdentifier(n)) {
      invariant.ok(!/^\$(ask|when)/.test(n.text));
    }
    if (
      (ts.isFunctionLike(n) ||
        ts.isVariableDeclaration(n) ||
        ts.isClassDeclaration(n)) &&
      n.name
    ) {
      scope = [...scope, n.name.getText()];
    }
    if (
      ts.isIfStatement(n) &&
      text.slice(n.getStart(), n.expression.getStart()) === "if (" &&
      text[n.expression.end] === ")"
    ) {
      offer(n.expression, true);
    }
    if (
      ts.isConditionalExpression(n) ||
      ts.isPrefixUnaryExpression(n) ||
      ts.isBinaryExpression(n)
    ) {
      const op = n.operatorToken?.getText();
      if (
        !(
          ["&&", "||", "??"].includes(op) &&
          n.parent.operatorToken?.getText() === op
        )
      ) {
        offer(n, false);
      }
      if (compare.test(op)) {
        const token = n.operatorToken,
          start = token.getStart();
        const key = JSON.stringify([
          scope,
          text.slice(n.getStart(), start),
          text.slice(token.end, n.end),
        ]);
        const statement = ts.findAncestor(n, ts.isStatement);
        invariant.ok(statement);
        sites.push({
          key,
          start,
          op,
          slot: slots.get(start),
          statement: [statement.getStart(), statement.end],
        });
        slots.delete(start);
      }
    }
    ts.forEachChild(n, (child) => scan(child, scope));
  }
  scan(root, []);
  invariant.equal(slots.size, 0);
  return { sites, calls, text };
}

export function freeze(library) {
  const names = Object.keys(library);
  const labels = names.map((name, i) => {
    const prefix = mode(name.startsWith("$when"));
    const label =
      prefix + i.toString(36).padStart(name.length - prefix.length, "0");
    invariant.equal(label.length, name.length);
    return label;
  });
  invariant.equal(new Set(labels).size, names.length);
  const patterns = new Map(
    names.map((name, i) => [mode(name.startsWith("$when")) + library[name], i])
  );
  invariant.equal(patterns.size, names.length);
  const reverse = new Map(labels.map((label, i) => [label, names[i]]));
  const engines = [names, labels].map((keys) => ({
    keys,
    decode: compiler(
      Object.fromEntries(keys.map((k, i) => [k, library[names[i]]]))
    ),
  }));
  function encode(text) {
    const data = census(text, patterns);
    const programs = engines.map(({ keys, decode }) => {
      let out = "",
        at = 0;
      for (const { begin, end, id, args } of data.calls) {
        out += `${text.slice(at, begin) + keys[id]}(${args.join(", ")})`;
        at = end;
      }
      out += text.slice(at);
      invariant.ok(decode(out) === text, "Source mismatch");
      return out;
    });
    invariant.ok(
      programs[0] ===
        programs[1].replace(/\$(?:ask|when)[A-Za-z0-9]+(?=\()/g, (label) =>
          reverse.get(label)
        )
    );
    return { ...data, programs };
  }
  // Replace a definition in each distribution. Require exactly a one-token
  // change per application wherever it occurs, including unchanged modules.
  encode.replay = (files, id, index, to) => {
    const original = library[names[id]];
    const op = original.slice(index).match(/^(===|!==|[<>]=?)/)[0];
    const body =
      original.slice(0, index) + to + original.slice(index + op.length);
    const compile = engines.map(({ keys }) =>
      compiler(
        Object.fromEntries(
          keys.map((k, i) => [k, i === id ? body : library[names[i]]])
        )
      )
    );
    let count = 0;
    for (const { sites, text, programs } of files) {
      let out = "",
        at = 0;
      for (const site of sites
        .filter((x) => x.slot?.call.id === id && x.slot.index === index)
        .sort((a, b) => a.start - b.start)) {
        invariant.equal(site.op, op);
        out += text.slice(at, site.start) + to;
        at = site.start + op.length;
        count++;
      }
      if (at) {
        out += text.slice(at);
        for (const [i, build] of compile.entries()) {
          invariant.ok(build(programs[i]) === out);
        }
      }
    }
    return count;
  };
  return encode;
}

// Strict one-to-one matching. Count a shared substitution only when its exact
// span recurs after the edit, with no change to any other part of the call.
// All calls in all old files contribute to the denominator, even those in
// files with no edits. A single surviving user cannot demonstrate sharing.
export function revisions(before, after, replay) {
  const uses = new Map(),
    changes = new Map();
  const old = Object.values(before);
  for (const file of old) {
    for (const { id } of file.calls) {
      plus(uses, id);
    }
  }
  const files = new Set([...Object.keys(before), ...Object.keys(after)]);
  const result = {
    files: 0,
    sides: 0,
    old: 0,
    new: 0,
    matched: 0,
    ambiguousOld: 0,
    ambiguousNew: 0,
    covered: 0,
    statements: 0,
    intervened: 0,
    coordinated: 0,
    edits: [],
  };
  for (const path of files) {
    const a = before[path],
      b = after[path];
    if (a === b) {
      continue;
    }
    result.files++;
    result.sides += Number(!!a) + Number(!!b);
    result.old += a?.sites.length ?? 0;
    result.new += b?.sites.length ?? 0;
    const left = Map.groupBy(a?.sites ?? [], (x) => x.key);
    const right = Map.groupBy(b?.sites ?? [], (x) => x.key);
    for (const [key, group] of left) {
      const targets = right.get(key);
      if (!targets) {
        continue;
      }
      if (group.length !== 1 || targets.length !== 1) {
        result.ambiguousOld += group.length;
        result.ambiguousNew += targets.length;
        continue;
      }
      result.matched++;
      const [x] = group,
        [y] = targets;
      if (x.op === y.op) {
        continue;
      }
      const edit = { path, offset: x.start, from: x.op, to: y.op };
      edit.statement =
        a.text.slice(x.statement[0], x.start) +
          y.op +
          a.text.slice(x.start + x.op.length, x.statement[1]) ===
        b.text.slice(...y.statement);
      result.statements += Number(edit.statement);
      result.edits.push(edit);
      if (!x.slot) {
        continue;
      }
      const { call, index } = x.slot;
      const begin = y.start - (x.start - call.begin);
      const expected =
        a.text.slice(call.begin, x.start) +
        y.op +
        a.text.slice(x.start + x.op.length, call.end);
      if (begin < 0 || !b.text.startsWith(expected, begin)) {
        continue;
      }
      result.covered++;
      const change = JSON.stringify([call.id, index, y.op]);
      edit.uses = uses.get(call.id);
      if (!changes.has(change)) {
        changes.set(change, []);
      }
      changes.get(change).push(edit);
    }
  }
  for (const [change, edits] of changes) {
    const { uses } = edits[0];
    if (replay) {
      const count = replay(old, ...JSON.parse(change));
      invariant.equal(count, uses);
      result.intervened += count;
    }
    invariant.ok(edits.length <= uses);
    if (uses > 1 && edits.length === uses) {
      result.coordinated += uses;
    }
  }
  return result;
}

export function history() {
  const commits = git(
    "log",
    "--first-parent",
    "-24",
    "--format=%H",
    tip,
    "--",
    dir
  )
    .trim()
    .split("\n")
    .reverse();
  invariant.equal(commits.length, 24);
  const train = git("rev-parse", `${commits[0]}^1`).trim();
  const sources = new Map(),
    cache = new Map();
  function tree(revision) {
    const files = {};
    for (const line of git("ls-tree", "-rz", revision, dir).split("\0")) {
      if (!line) {
        continue;
      }
      const [meta, path] = line.split("\t");
      if (!path.endsWith(".ts") || testFile.test(path)) {
        continue;
      }
      const id = meta.split(" ")[2];
      if (!sources.has(id)) {
        const text = git("cat-file", "blob", id);
        const digest = createHash("sha1")
          .update(`blob ${Buffer.byteLength(text)}\0${text}`)
          .digest("hex");
        invariant.equal(digest, id);
        sources.set(id, text);
      }
      if (!sources.get(id).startsWith("// Generated from specs/")) {
        files[path] = id;
      }
    }
    return files;
  }
  const initial = tree(train);
  const learned = mine(
    Object.fromEntries(
      Object.entries(initial).map(([path, id]) => [path, sources.get(id)])
    )
  );
  const encode = freeze(learned.library);
  function snapshot(files) {
    const state = {};
    for (const [path, id] of Object.entries(files)) {
      if (!cache.has(id)) {
        cache.set(id, encode(sources.get(id)));
      }
      state[path] = cache.get(id);
    }
    return state;
  }
  let files = initial,
    prev = snapshot(files);
  const steps = [];
  for (const rev of commits) {
    invariant.deepEqual(tree(`${rev}^1`), files);
    files = tree(rev);
    const next = snapshot(files);
    steps.push({ rev, ...revisions(prev, next, encode.replay) });
    prev = next;
  }
  invariant.deepEqual(tree(tip), files);
  const totals = {};
  for (const step of steps) {
    for (const [key, value] of Object.entries(step)) {
      if (typeof value === "number") {
        totals[key] = (totals[key] ?? 0) + value;
      }
    }
  }
  totals.changed = steps.reduce((s, x) => s + x.edits.length, 0);
  const applications = [...cache.values()].reduce(
    (s, x) => s + x.calls.length,
    0
  );
  invariant.ok(applications > 0 && totals.sides > 0);
  return {
    train,
    files: Object.keys(initial).length,
    definitions: Object.keys(learned.library).length,
    blobs: cache.size,
    applications,
    totals,
    steps,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(history()));
}
