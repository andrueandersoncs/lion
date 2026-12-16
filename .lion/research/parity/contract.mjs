// GF.CONTRACT. Check every policy against the other fixed choices. Clone the
// enclosing declaration into a private namespace. Count only local diagnostics.
// The answer indicates isolated recoverability, never joint recovery.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import ts from "typescript";
import { compile, policy } from "./clause/language.mjs";
import { migrate } from "./clause.mjs";

const root = resolve("packages/core");
const names = Object.keys(policy);
const parse = (name, text) =>
  ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true);
const sha = (s) => createHash("sha256").update(s).digest("hex");
function declarations(programs) {
  const groups = [];
  for (const path of Object.keys(programs).sort()) {
    const program = programs[path];
    const file = parse(path, compile(program));
    for (const stmt of file.statements) {
      function walk(n) {
        if (ts.isBinaryExpression(n)) {
          const key = n.operatorToken.getText();
          const role = names.find((k) => policy[k] === key);
          if (
            role &&
            !(
              ts.isBinaryExpression(n.parent) &&
              n.parent.operatorToken.getText() === key
            )
          ) {
            const terms = [];
            let left = n;
            while (
              ts.isBinaryExpression(left) &&
              left.operatorToken.getText() === key
            ) {
              terms.unshift(left.right.getText());
              left = left.left;
            }
            terms.unshift(left.getText());
            const prefix = file.text.slice(stmt.getStart(), n.getStart()),
              suffix = file.text.slice(n.end, stmt.end);
            const variants = names.map(
              (k) => `${prefix}((${terms.join(`) ${policy[k]} (`)}))${suffix}`
            );
            groups.push({
              path,
              start: stmt.getStart(),
              end: stmt.end,
              offset: n.getStart(),
              role,
              variants,
              sample: n.getText(),
            });
          }
        }
        ts.forEachChild(n, walk);
      }
      walk(stmt);
    }
  }
  return groups;
}

// The local constraints need not be independent. Both differing pairs of
// literals are ill typed, while both agreeing pairs are valid.
function coupled() {
  const variants = [];
  for (const a of names) {
    for (const b of names) {
      variants.push(
        `declare const x: false; declare const y: true; const agree: [true,true]|[false,false]=[x ${policy[a]} y,x ${policy[b]} y];`
      );
    }
  }
  return { path: "src/index.ts", variants };
}

export function typeCheck(groups) {
  const config = ts.readConfigFile(
    resolve(root, "tsconfig.json"),
    ts.sys.readFile
  );
  const parsed = ts.parseJsonConfigFileContent(
    config.config,
    ts.sys,
    root,
    {},
    resolve(root, "tsconfig.json")
  );
  invariant.deepEqual(parsed.errors, []);
  const opts = parsed.options;
  const declarationsByFile = new Map();
  let serial = 0;
  for (const group of groups) {
    const path = resolve(root, group.path);
    if (!declarationsByFile.has(path)) {
      declarationsByFile.set(path, []);
    }
    const list = declarationsByFile.get(path);
    group.tests = group.variants.map((code) => {
      const test = { prefix: `__lion_probe_${serial++}`, code, errors: [] };
      list.push(test);
      return test;
    });
  }
  const host = ts.createCompilerHost(opts);
  const get = host.getSourceFile.bind(host);
  host.getSourceFile = (file, version, ...args) => {
    const targets = declarationsByFile.get(resolve(file));
    if (!targets) {
      return get(file, version, ...args);
    }
    let text = ts.sys.readFile(file);
    invariant.ok(text && !text.includes("__lion_probe_"));
    for (const test of targets) {
      test.start = text.length;
      text += `\nnamespace ${test.prefix} {\n${test.code}\n}\n`;
      test.end = text.length;
    }
    return ts.createSourceFile(file, text, version, true);
  };
  const model = ts.createProgram(parsed.fileNames, opts, host);
  const unexpected = [];
  function account(d) {
    const test = declarationsByFile
      .get(d.file?.fileName)
      ?.find((t) => t.start <= d.start && d.start < t.end);
    if (test) {
      test.errors.push(d.code);
    } else {
      unexpected.push(ts.flattenDiagnosticMessageText(d.messageText, " "));
    }
  }
  for (const d of model.getOptionsDiagnostics()) {
    account(d);
  }
  for (const d of model.getSyntacticDiagnostics()) {
    account(d);
  }
  for (const d of model.getSemanticDiagnostics()) {
    account(d);
  }
  invariant.deepEqual(unexpected, []);
  invariant.ok(
    [...declarationsByFile.values()].every((row) => row.every((x) => x.end > 0))
  );
  return { serial, parsed };
}

// A cloned class can acquire a new private identity. Retest every group
// whose original failed in the actual enclosing file, without cloning.
export function retry(parsed, groups) {
  const saved = new Map();
  const versions = new Map();
  const host = {
    ...ts.sys,
    getCompilationSettings: () => parsed.options,
    getScriptFileNames: () => parsed.fileNames,
    getScriptVersion: (file) => String(versions.get(file) ?? 0),
    getScriptSnapshot: (file) => {
      const text = saved.get(file) ?? ts.sys.readFile(file);
      return text === undefined
        ? undefined
        : ts.ScriptSnapshot.fromString(text);
    },
    getDefaultLibFileName: ts.getDefaultLibFilePath,
  };
  const service = ts.createLanguageService(host);
  let tested = 0;
  try {
    for (const group of groups) {
      const file = resolve(root, group.path);
      const text = ts.sys.readFile(file);
      for (const [i, test] of group.tests.entries()) {
        saved.set(
          file,
          text.slice(0, group.start) + group.variants[i] + text.slice(group.end)
        );
        versions.set(file, ++tested);
        const errors = [
          ...service.getSyntacticDiagnostics(file),
          ...service.getSemanticDiagnostics(file),
        ];
        test.errors = errors.map((d) => d.code);
      }
      saved.delete(file);
      versions.set(file, -tested);
    }
    return tested;
  } finally {
    service.dispose();
  }
}

export function contract() {
  const groups = declarations(migrate());
  invariant.equal(groups.length, 3232);
  const pair = coupled();
  const { serial: checks, parsed } = typeCheck([...groups, pair]);
  const failed = groups.filter(
    (g) => g.tests[names.indexOf(g.role)].errors.length
  );
  const retried = retry(parsed, failed);
  invariant.equal(retried, 3 * failed.length);
  const ok = (t) => !t.errors.length;
  const matrix = names.map((_, i) =>
    pair.tests.slice(3 * i, 3 * i + 3).map(ok)
  );
  invariant.equal(matrix[1][1], true);
  invariant.equal(matrix[0][0], true);
  invariant.deepEqual(matrix[1], [false, true, false]);
  invariant.deepEqual(
    matrix.map((row) => row[1]),
    [false, true, false]
  );
  const counts = {},
    samples = {};
  const data = groups.map((g) => {
    const codes = g.tests.map((t) =>
      [...new Set(t.errors)].sort((a, b) => a - b)
    );
    const original = names.indexOf(g.role);
    const accepted = names.filter((_, i) => ok(g.tests[i]));
    const status = ok(g.tests[original])
      ? accepted.length === 1
        ? "unique"
        : "ambiguous"
      : "lost";
    const bucket = `${g.role}/${status}`;
    counts[bucket] = (counts[bucket] ?? 0) + 1;
    samples[bucket] ??= {
      path: g.path,
      offset: g.offset,
      expr: g.sample,
      accepted,
      codes,
    };
    return [g.path, g.offset, g.role, status, codes];
  });
  const tally = (what) => data.filter((row) => row[3] === what).length;
  const unique = tally("unique"),
    ambiguous = tally("ambiguous"),
    lost = tally("lost");
  invariant.equal(unique + ambiguous + lost, groups.length);
  const proof = execFileSync("lean", [".lion/proofs/parity/Choice.lean"], {
    encoding: "utf8",
  })
    .trim()
    .split("\n");
  invariant.doesNotMatch(proof.join("\n"), /sorryAx|warning:|error:/);
  invariant.ok(
    ["hitting", "joint", "optimal", "least", "Controls.coupled"].every((name) =>
      proof.some((l) => l.startsWith(`'Lion.Choice.${name}' `))
    )
  );
  return {
    ts: ts.version,
    groups: groups.length,
    checks,
    retried,
    proof,
    counts,
    names,
    matrix,
    unique,
    ambiguous,
    lost,
    samples,
    digest: sha(JSON.stringify(data)),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(contract()));
}
