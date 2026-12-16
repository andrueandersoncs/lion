// GF.RIVAL. The primary diagnostics use the original metrics project,
// with paired declaration clones as in GF.CONSUMER. The separate seed
// pass changes the imported bootstrap and keeps just the retained roots.
import invariant from "node:assert/strict";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { compiler } from "../branch/language.mjs";
import { declarations } from "../consumer/sites.mjs";
import { compiler as specialize } from "../direction/lower.mjs";
import { digest } from "../forced/diagnostics.mjs";
import { subjects } from "../forced/guards.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { replacement, retired } from "../seed/boot.mjs";

const root = resolve("packages/metrics");
const id = (file, kind, offset) => JSON.stringify([file, kind, offset]);
const parse = (file, code) =>
  ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

export function select(rows, sources) {
  const probes = new Map();
  for (const [file, text] of Object.entries(sources)) {
    const tree = parse(file, text);
    invariant.deepEqual(tree.parseDiagnostics, []);
    invariant.ok(
      !(tree.commentDirectives?.length || tree.pragmas.has("ts-nocheck")),
      file
    );
    for (const g of declarations([tree])) {
      const key = id(file, g.kind, g.offset);
      invariant.ok(!probes.has(key), key);
      probes.set(key, g);
    }
  }
  return rows.map(({ file, kind, offset }) => {
    const key = id(file, kind, offset);
    const g = probes.get(key);
    invariant.ok(g, key);
    probes.delete(key);
    invariant.notEqual(g.variants[0], g.variants[1]);
    return g;
  });
}

function configuration() {
  const path = join(root, "tsconfig.json");
  const input = ts.readConfigFile(path, ts.sys.readFile);
  invariant.ok(!input.error);
  const config = ts.parseJsonConfigFileContent(
    input.config,
    ts.sys,
    root,
    {},
    path
  );
  invariant.deepEqual(config.errors, []);
  return config;
}
function environment(overlay) {
  const files = new Map();
  if (overlay) {
    for (const file of retired) {
      files.set(resolve(file), undefined);
    }
    for (const [file, text] of Object.entries(replacement())) {
      files.set(resolve(file), text);
    }
  }
  const fileExists = (file) =>
    files.has(resolve(file))
      ? files.get(resolve(file)) !== undefined
      : ts.sys.fileExists(file);
  const readFile = (file) =>
    files.has(resolve(file)) ? files.get(resolve(file)) : ts.sys.readFile(file);
  return { files, fileExists, readFile };
}

// Ordinary unmodified source is included in the same program as all
// clones. Never discard a diagnostic from elsewhere in that program.
function clones(probes, names, options, env) {
  const prefix = "__lion_rival_";
  const byPath = new Map();
  let index = 0;
  for (const p of probes) {
    const file = resolve(p.path);
    if (!byPath.has(file)) {
      byPath.set(file, []);
    }
    const list = byPath.get(file);
    p.tests = p.variants.map((text) => {
      const part = { text, errors: [] };
      list.push(part);
      return part;
    });
  }
  for (const [file, list] of byPath) {
    let text = env.readFile(file);
    invariant.ok(text && !text.includes(prefix));
    for (const t of list) {
      t.start = text.length;
      text += `\nnamespace ${prefix}${index++} {\n${t.text}\n}\n`;
      t.end = text.length;
    }
    env.files.set(file, text);
  }
  const host = ts.createCompilerHost(options);
  const get = host.getSourceFile.bind(host);
  host.readFile = env.readFile;
  host.fileExists = env.fileExists;
  host.getSourceFile = (file, version, ...rest) => {
    const path = resolve(file);
    if (!env.files.has(path)) {
      return get(file, version, ...rest);
    }
    const text = env.files.get(path);
    return text === undefined
      ? undefined
      : ts.createSourceFile(file, text, version, true);
  };
  const model = ts.createProgram(names, options, host);
  for (const file of byPath.keys()) {
    invariant.ok(model.getSourceFile(file)?.text === env.files.get(file), file);
    env.files.delete(file);
  }
  for (const [file, text] of env.files) {
    if (!file.endsWith(".mjs")) {
      invariant.ok(model.getSourceFile(file)?.text === text, file);
    }
  }
  const unexpected = [];
  for (const d of ts.getPreEmitDiagnostics(model)) {
    const list = d.file && byPath.get(resolve(d.file.fileName));
    const t = list?.find((x) => x.start <= d.start && d.start < x.end);
    if (t) {
      t.errors.push(d.code);
    } else {
      unexpected.push([
        d.file?.fileName,
        d.start,
        d.code,
        ts.flattenDiagnosticMessageText(d.messageText, " "),
      ]);
    }
  }
  invariant.deepEqual(unexpected, []);
  invariant.equal(index, 2 * probes.length);
}

// A failed control could be a clone-context effect. Repeat both variants
// in place, counting whole-file diagnostics as in GF.CONSUMER.
function retry(groups, names, options, env) {
  let n = 0;
  if (!groups.length) {
    return n;
  }
  const versions = new Map();
  const service = ts.createLanguageService({
    ...ts.sys,
    fileExists: env.fileExists,
    readFile: env.readFile,
    getCompilationSettings: () => options,
    getScriptFileNames: () => names,
    getScriptVersion: (f) => String(versions.get(resolve(f)) ?? 0),
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    getScriptSnapshot: (file) => {
      const text = env.readFile(file);
      return text === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(text);
    },
  });
  try {
    for (const g of groups) {
      const file = resolve(g.path);
      const raw = env.readFile(file);
      for (const test of g.tests) {
        const text = raw.slice(0, g.start) + test.text + raw.slice(g.end);
        env.files.set(file, text);
        versions.set(file, ++n);
        test.errors = [
          ...service.getSyntacticDiagnostics(file),
          ...service.getSemanticDiagnostics(file),
        ].map((d) => d.code);
        invariant.ok(
          service.getProgram()?.getSourceFile(file)?.text === text,
          file
        );
      }
      env.files.delete(file);
      versions.set(file, -n);
    }
  } finally {
    service.dispose();
  }
  return n;
}
const empty = () => ({ accepted: 0, rejected: 0, unknown: 0 });
export function summary(rows, results) {
  invariant.equal(rows.length, results.length);
  const counts = empty(),
    byOperator = {},
    byKind = {},
    diagnostics = {};
  const entries = rows.map(({ file, kind, op, at, offset }, i) => {
    invariant.equal(results[i].length, 2);
    const [before, after] = results[i];
    invariant.ok(Array.isArray(before) && Array.isArray(after));
    const status = before.length
      ? "unknown"
      : after.length
        ? "rejected"
        : "accepted";
    counts[status]++;
    for (const [table, name] of [
      [byOperator, op],
      [byKind, kind],
    ]) {
      table[name] ??= empty();
      table[name][status]++;
    }
    for (const code of after) {
      diagnostics[code] = (diagnostics[code] ?? 0) + 1;
    }
    return [file, kind, op, at, offset, before, after, status];
  });
  return {
    ...counts,
    byOperator,
    byKind,
    diagnostics,
    originalChecks: rows.length,
    originalPassed: rows.length - counts.unknown,
    digest: digest(entries),
  };
}

function check(rows, source, config, overlay) {
  const probes = select(rows, source);
  const names = overlay
    ? Object.keys(source).map((f) => resolve(f))
    : config.fileNames;
  const env = environment(overlay);
  clones(probes, names, config.options, env);
  const failed = probes.filter((g) => g.tests[0].errors.length);
  const retried = retry(failed, names, config.options, env);
  const results = probes.map((g) =>
    g.tests.map((t) => [...new Set(t.errors)].sort((a, b) => a - b))
  );
  return {
    roots: names.length,
    serial: 2 * probes.length,
    originalCloneFailures: failed.length,
    retried,
    ...summary(rows, results),
  };
}

export function tools(rows, prepared) {
  const { programs, files } =
    prepared ??
    createRequire(import.meta.url)("../direction/system.mjs").prepare();
  const { tool } = inventory();
  const held = Object.keys(tool)
    .filter((f) => !retired.includes(f))
    .sort();
  const sources = Object.fromEntries(held.map((f) => [f, tool[f]]));
  const inputs = Object.fromEntries(held.map((f) => [f, programs[f]]));
  const library = JSON.parse(files["library.json"]);
  const scan = subjects(inputs, library, tool);
  invariant.deepEqual(scan.opaque, []);
  invariant.equal(held.length, 24);
  invariant.equal(scan.rows.length, 645);
  if (rows !== undefined) {
    invariant.deepEqual(rows, scan.rows);
  }
  const lower = specialize(),
    emit = compiler(library);
  const dependencies = {};
  for (const file of held) {
    invariant.ok(emit(lower(inputs[file])) === sources[file], file);
    const changed = ts
      .preProcessFile(sources[file], true, true)
      .importedFiles.map(({ fileName }) => join(dirname(file), fileName))
      .filter((f) => retired.includes(f));
    if (changed.length) {
      dependencies[file] = changed;
    }
  }
  const config = configuration();
  invariant.ok(held.every((f) => config.fileNames.includes(resolve(f))));
  const original = check(scan.rows, sources, config, false);
  const seed = check(scan.rows, sources, config, true);
  return {
    ts: ts.version,
    files: held.length,
    sites: scan.rows.length,
    sourceDigest: digest(sources),
    rowsDigest: digest(scan.rows),
    identical: true,
    dependencies,
    ...original,
    seed,
    same: seed.digest === original.digest,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(tools()));
}
