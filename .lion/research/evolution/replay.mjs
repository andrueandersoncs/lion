import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import ts from "typescript";
import { cleanGitEnv } from "../../../packages/metrics/src/git-env.ts";
import { inventory } from "../implicit/inventory.mjs";
import { revision } from "../parity/build.mjs";
import { retired } from "../seed/boot.mjs";
import { interpret } from "../seed/seed.mjs";

const source = "specs/lion-compiler.lion.json";
const target = "packages/metrics/src/lion-compiler.ts";
const files = [source, target, ...retired];
const git = (...args) =>
  execFileSync("git", ["--no-replace-objects", ...args], {
    encoding: "utf8",
    env: cleanGitEnv(),
    maxBuffer: 64 * 1024 * 1024,
  });
const digest = (s) => createHash("sha256").update(s).digest("hex");
const short = (s) => s?.slice(0, 9);
const zero = "0".repeat(40);

// Check both ends of every change, including reversions and merge commits.
export function transitions() {
  const raw = git(
    "log",
    "--first-parent",
    "--diff-merges=first-parent",
    "--format=X %H %P",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    revision,
    "--",
    ...files
  );
  const last = Object.fromEntries(files.map((f) => [f, zero]));
  const changes = [];
  for (const block of raw.trim().split(/^X /m).filter(Boolean).reverse()) {
    const [header, ...rows] = block.trim().split("\n");
    const [id, parent] = header.split(" ");
    const paths = [];
    for (const row of rows.filter(Boolean)) {
      const [meta, path] = row.split("\t");
      const [, , old, next] = meta.split(" ");
      invariant.ok(files.includes(path));
      invariant.equal(last[path], old);
      last[path] = next;
      paths.push(path);
    }
    if (last[source] !== zero || changes.length) {
      changes.push({
        id,
        parent,
        paths: paths.sort(),
        spec: last[source],
        out: last[target],
      });
    }
  }
  for (const f of files) {
    invariant.equal(last[f], git("rev-parse", `${revision}:${f}`).trim());
  }
  return changes;
}
// Only omit the initial generated description. Keep line ends, comments
// within the code, all whitespace and any unexpected header differences.
export function body(text) {
  return text.replace(
    /^(\/\/ Generated from [^\n]*\n)\/\*\*(?:(?!\*\/)[\s\S])*\*\//,
    "$1"
  );
}
const blob = (hash) => git("cat-file", "blob", hash);
function firstDifference(a, b) {
  let i = 0;
  while (i < a.length && a[i] === b[i]) {
    i++;
  }
  return a === b
    ? null
    : { at: i, expected: b.slice(i, i + 56), got: a.slice(i, i + 56) };
}
function capture(compiler, path, client) {
  try {
    const r = compiler.emitModuleRaw(client, path, []);
    invariant.equal(typeof r, "string");
    return { ok: true, hash: digest(r) };
  } catch (error) {
    return { ok: false, error: String(error).slice(0, 130) };
  }
}

function assess(hash, clients) {
  if (hash === zero) {
    return { error: "missing source" };
  }
  const input = blob(hash);
  const spec = JSON.parse(input);
  invariant.equal(spec.target, target);
  try {
    const compiler = interpret(spec);
    // No theorem metadata is supplied for the body or the client tests.
    const text = compiler.emitModuleRaw(spec, source, []);
    const outputs = clients.map(([path, c]) => capture(compiler, path, c));
    // Predict only the shape of the published header. A match here
    // neither executes a historical theorem nor grants verification credit.
    const annotated = compiler.emitModuleRaw(
      spec,
      source,
      (spec.theorems ?? []).map(({ kind, name }) => ({
        kind: kind ?? "prove",
        name,
        proved: true,
        proofValid: true,
      }))
    );
    invariant.equal(body(annotated), body(text));
    return { text, annotated, outputs };
  } catch (error) {
    return { error: String(error).slice(0, 150) };
  }
}
// Follow-up after finding a single textual difference on the fixed clients.
// Do not execute any archived code, nor identify pretty-print equality with
// observable program equivalence.
export function projection(before, after) {
  const b = new Bun.Transpiler({ loader: "ts" });
  return {
    sameBun: b.transformSync(before) === b.transformSync(after),
    ...projectTypescript(before, after),
  };
}
export function projectTypescript(before, after) {
  const js = (src) =>
    ts.transpileModule(src, {
      compilerOptions: {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
      },
      reportDiagnostics: true,
    });
  const x = js(before),
    y = js(after);
  invariant.deepEqual(x.diagnostics, []);
  invariant.deepEqual(y.diagnostics, []);
  const a = x.outputText.split("\n"),
    c = y.outputText.split("\n");
  const changed = a.flatMap((line, i) =>
    line === c[i] ? [] : [{ before: line, after: c[i] }]
  );
  return {
    sameTypescript: x.outputText === y.outputText,
    changed,
    sameLineCount: a.length === c.length,
  };
}
export function replay() {
  const changes = transitions();
  const current = Object.entries(inventory().specs)
    .filter(([p]) => p !== source)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([path, s]) => [path, JSON.parse(s)]);
  invariant.equal(current.length, 51);
  const cache = new Map();
  const records = [];
  const examples = [];
  const edges = [];
  for (const c of changes) {
    if (!cache.has(c.spec)) {
      cache.set(c.spec, assess(c.spec, current));
    }
    const data = cache.get(c.spec);
    const want = c.out === zero ? "" : blob(c.out);
    const success = !data.error && c.out !== zero;
    const match = success && body(data.text) === body(want);
    const row = {
      id: c.id,
      spec: c.spec,
      out: c.out,
      paths: c.paths,
      match,
      raw: success && want === data.text,
      metadata: success && want === data.annotated,
      clients: data.outputs?.filter((x) => x.ok).length ?? 0,
      issue: data.error ?? firstDifference(body(data.text), body(want)),
    };
    const prev = records.at(-1);
    if (prev) {
      const joint =
        c.paths.includes(source) && c.paths.some((f) => retired.includes(f));
      const pair = prev.match && row.match;
      const before = cache.get(prev.spec);
      const diff = [];
      let common = 0;
      for (const [i, [path]] of current.entries()) {
        const a = before.outputs?.[i],
          b = data.outputs?.[i];
        if (a?.ok && b?.ok) {
          common++;
          if (a.hash !== b.hash) {
            diff.push(path);
          }
        }
      }
      if (pair && joint && diff.length) {
        const name = diff[0];
        const spec = current.find(([p]) => p === name)[1];
        const emit = (h) =>
          interpret(JSON.parse(blob(h))).emitModuleRaw(spec, name, []);
        examples.push({
          id: short(c.id),
          name,
          ...firstDifference(emit(c.spec), emit(prev.spec)),
          projection: projection(emit(prev.spec), emit(c.spec)),
        });
      }
      edges.push({ id: c.id, pair, joint, common, diff });
    }
    records.push(row);
  }
  const counts = {
    versions: cache.size,
    matchedVersions: new Set(records.filter((r) => r.match).map((r) => r.spec))
      .size,
    snapshots: records.length,
    matched: records.filter((r) => r.match).length,
    raw: records.filter((r) => r.raw).length,
    metadata: records.filter((r) => r.metadata).length,
    cochanges: edges.filter((r) => r.joint).length,
    paired: edges.filter((r) => r.joint && r.pair).length,
    changing: examples.length,
    changesObserved: edges
      .filter((r) => r.joint && r.pair)
      .reduce((s, r) => s + r.diff.length, 0),
  };
  const last = records.at(-1);
  invariant.ok(last.match && last.metadata && last.clients === 51);
  return { changes, records, edges, examples, counts };
}
if (import.meta.main) {
  console.log(JSON.stringify(replay()));
}
