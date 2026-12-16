// Compare the authored COMMIT program with the same program booted by
// SEED. This module makes no changes to the arithmetic declarations.
import invariant from "node:assert/strict";
import ts from "typescript";
import { audit } from "../branch/charge.mjs";
import { expand } from "../commit/compile.mjs";
import { count } from "../commit/count.mjs";
import { prepare } from "../commit/system.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { census, typescript } from "../match/census.mjs";
import { measure } from "../parity/cost.mjs";
import { read, replacement, retired } from "../seed/boot.mjs";

const record = (files) =>
  files instanceof Map ? Object.fromEntries(files) : files;
const vector = ({ nodes, bytes }, sites, conservative = sites) => ({
  nodes,
  sites,
  bytes,
  conservative,
});
function total(...rows) {
  return Object.fromEntries(
    Object.keys(rows[0]).map((key) => [
      key,
      rows.reduce((sum, row) => sum + row[key], 0),
    ])
  );
}
function direct(files, extra = 0) {
  if (!Object.keys(files).length) {
    return vector({ nodes: 0, bytes: 0 }, extra);
  }
  const row = typescript(files);
  return vector(row.raw, row.total + extra);
}

// Recover the added choices from actual operands, even when $ask occurs
// inside a $end payload. A repeated placeholder copies any sites in its
// operand into the expansion, although the source supplied that operand once.
function calls(files, { library, definitions }) {
  const found = { ask: 0, hidden: 0, end: 0, open: 0, guarded: 0 };
  function visit(n) {
    if (ts.isIdentifier(n) && /^\$(?:ask|end|when)/.test(n.text)) {
      const call = n.parent;
      invariant.ok(ts.isCallExpression(call) && call.expression === n, n.text);
      const args = call.arguments;
      invariant.ok(
        !(
          call.typeArguments ||
          call.questionDotToken ||
          args.hasTrailingComma ||
          args.some(ts.isSpreadElement)
        )
      );
      if (n.text.startsWith("$ask")) {
        invariant.ok(Object.hasOwn(library, n.text), n.text);
        const seen = new Set();
        for (const [, hole] of library[n.text].matchAll(/\$(\d+)/g)) {
          const index = Number(hole);
          invariant.ok(index < args.length);
          if (seen.has(index)) {
            found.hidden += direct({
              "operand.ts": `(${args[index].getText()})`,
            }).sites;
          }
          seen.add(index);
        }
        invariant.equal(seen.size, args.length, n.text);
        found.ask++;
      } else {
        invariant.ok(
          n.text.startsWith("$end") && Object.hasOwn(definitions, n.text),
          n.text
        );
        invariant.ok(
          ts.isExpressionStatement(call.parent) &&
            ts.isBlock(call.parent.parent)
        );
        const { test, exit } = definitions[n.text];
        const open = exit === "return" || exit === "throw";
        const inputs = test === "!" || test === "truth" ? 1 : 2;
        const guards = args.length / (inputs + Number(open));
        invariant.ok(Number.isInteger(guards) && guards > 0, n.text);
        found.end++;
        found.guarded += guards;
        if (open) {
          found.open += guards;
        }
      }
    }
    ts.forEachChild(n, visit);
  }
  // Escaped identifier spellings such as \u0024askCopy are calls too.
  for (const [file, source] of Object.entries(files)) {
    const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    invariant.equal(ast.parseDiagnostics.length, 0, file);
    visit(ast);
  }
  return found;
}
function scan(files, base) {
  const raw = direct(files);
  const used = calls(files, base);
  const fixed = raw.sites + used.ask + used.hidden + used.end;
  return { used, size: vector(raw, fixed + used.open, fixed + used.guarded) };
}

// A partial charge includes each supplied file exactly once, with calls.
// Shared definitions, compiler and input specifications belong to cost().
export function charge(programs, base) {
  return scan(record(programs), base).size;
}

function shared(base) {
  const { all, library, definitions } = base;
  const { "library.json": lib, "exits.json": exits, ...compiler } = all;
  invariant.deepEqual(JSON.parse(lib), library);
  invariant.deepEqual(JSON.parse(exits), definitions);
  const entries = Object.entries(library);
  invariant.ok(entries.every(([key]) => key.startsWith("$ask")));
  const grammar = direct(
    Object.fromEntries(entries.map(([key, body]) => [`${key}.ts`, body]))
  );
  const source = measure("library.json", lib);
  // JSON already counts each expression as a string. Include parsed syntax
  // using the same two-node adjustment per definition as GF.RESIDUAL.
  const asks = vector(
    {
      nodes: source.nodes + grammar.nodes - 2 * entries.length,
      bytes: source.bytes,
    },
    entries.length + grammar.sites
  );
  const templates = Object.values(definitions).reduce(
    (n, r) => n + 3 + Number(r.test !== "truth"),
    0
  );
  const ends = vector(measure("exits.json", exits), templates);
  // The direct expression interpreter has eleven binary operations, !
  // and ?: . The exit interpreter has eight tests and ten exits.
  const engine = direct(compiler, 13 + 8 + 10);
  const native = census();
  const data = vector(total(native.specRaw, native.other), native.specs.total);
  const reference = vector(native.raw, native.implementation.total);
  return { reference, engine, data, asks, ends };
}

function original(files, programs, base) {
  const previous = {};
  let ask = 0,
    hidden = 0;
  for (const [file, text] of Object.entries(programs)) {
    const expanded = expand(text, base.definitions);
    previous[file] = expanded;
    // Compare each expansion site with the original AST. This independent
    // walk follows the repeated *output* spans instead of counting inputs.
    const { applications } = audit(expanded, base.library, files[file]);
    ask += applications.length;
    hidden += applications.reduce((n, a) => n + a.hidden, 0);
  }
  const r = count(previous, programs, base.definitions);
  return { ask, hidden, end: r.uses, open: r.open, guarded: r.sites };
}

export function cost(base = prepare()) {
  const { reference, engine, data, asks, ends } = shared(base);
  const common = total(engine, data, asks, ends);
  const { core, tool } = inventory();
  const native = { ...core, ...tool };
  const programs = record(base.programs);
  invariant.deepEqual(Object.keys(programs).sort(), Object.keys(native).sort());
  const select = (files) =>
    Object.fromEntries(retired.map((f) => [f, files[f]]));
  const keep = Object.fromEntries(
    Object.entries(programs).filter(([f]) => !retired.includes(f))
  );
  const removed = scan(select(programs), base);
  const remaining = scan(keep, base);
  const used = total(remaining.used, removed.used);
  invariant.deepEqual(used, original(native, programs, base));
  invariant.deepEqual(
    removed.used,
    original(select(native), select(programs), base)
  );
  const prior = base.record;
  invariant.deepEqual(
    [used.end, used.open, used.guarded],
    [prior.audit.uses, prior.audit.open, prior.audit.sites]
  );
  const before = total(common, remaining.size, removed.size);
  invariant.deepEqual(
    before,
    vector(prior.after, prior.after.sites, prior.after.conservative)
  );
  invariant.deepEqual(
    reference,
    vector(prior.reference, prior.reference.sites)
  );
  const additions = { ...replacement(), "cold.mjs": read("cold.mjs") };
  for (const file of Object.keys(additions)) {
    invariant.ok(!Object.hasOwn(keep, file));
  }
  const added = charge(additions, base);
  const after = total(common, remaining.size, added);
  // Repeat with a single inventory after replacing shared paths. Check
  // both accounting policies including retired open and closed positions.
  invariant.deepEqual(
    after,
    total(common, charge({ ...keep, ...additions }, base))
  );
  invariant.deepEqual(total(before, added), total(after, removed.size));
  return {
    reference,
    before,
    after,
    common,
    engine,
    data,
    asks,
    ends,
    original: direct(select(native)),
    removed: removed.size,
    added,
    calls: { before: used, removed: removed.used, after: remaining.used },
    files: {
      before: Object.keys(programs).length,
      removed: retired,
      added: Object.keys(additions),
    },
    migration: prior.migration,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(cost()));
}
