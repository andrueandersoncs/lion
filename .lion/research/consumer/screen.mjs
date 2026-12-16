// GF.CONSUMER. A successful reversal refutes local uniqueness. A rejected
// reversal gives only an opportunity, even if every other direction fails.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import ts from "typescript";
import { contents } from "../parity/build.mjs";
import { retry, typeCheck } from "../parity/contract.mjs";
import { testFile } from "../parity/cost.mjs";
import { declarations } from "./sites.mjs";

function sourceFiles() {
  const files = [];
  for (const [file, bytes] of contents("packages/core/src")) {
    if (
      testFile.test(file) ||
      !file.endsWith(".ts") ||
      bytes.toString().startsWith("// Generated from")
    ) {
      continue;
    }
    const path = `src/${file}`;
    const source = ts.createSourceFile(
      path,
      bytes.toString(),
      ts.ScriptTarget.Latest,
      true
    );
    invariant.deepEqual(source.parseDiagnostics, []);
    files.push(source);
  }
  return files.sort((a, b) => (a.fileName < b.fileName ? -1 : 1));
}
export function screen() {
  const files = sourceFiles();
  const all = declarations(files);
  const inventory = {
    statement: 4950,
    expression: 2072,
    member: 521,
    element: 37,
    call: 28,
  };
  for (const [kind, n] of Object.entries(inventory)) {
    invariant.equal(all.filter((g) => g.kind === kind).length, n);
  }
  invariant.equal(all.length, 7608);
  const { serial, parsed } = typeCheck(all);
  const uncertain = all.filter((g) => g.tests[0].errors.length);
  const retried = retry(parsed, uncertain);
  const counts = {};
  const representatives = {};
  const diagnostics = {};
  const rows = [];
  for (const g of all) {
    const [before, after] = g.tests.map((t) =>
      [...new Set(t.errors)].sort((a, b) => a - b)
    );
    const status = before.length
      ? "uncertain"
      : after.length
        ? "rejected"
        : "accepted";
    counts[g.kind] ??= {
      accepted: 0,
      rejected: 0,
      uncertain: 0,
    };
    counts[g.kind][status]++;
    for (const code of after) {
      diagnostics[code] = (diagnostics[code] ?? 0) + 1;
    }
    representatives[`${g.kind}/${status}`] ??= [g.path, g.offset, after];
    rows.push([g.kind, g.path, g.offset, before, after]);
  }
  const digest = createHash("sha256")
    .update(JSON.stringify(rows))
    .digest("hex");
  const count = (label) =>
    Object.values(counts).reduce((n, x) => n + x[label], 0);
  const upper = count("uncertain") + count("rejected");
  invariant.equal(upper + count("accepted"), all.length);
  invariant.equal(serial, all.length * 2);
  return {
    ts: ts.version,
    files: files.length,
    sites: all.length,
    serial,
    retried,
    counts,
    diagnostics,
    representatives,
    upper,
    digest,
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(screen()));
}
