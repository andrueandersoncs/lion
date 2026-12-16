// Generate the complete local table. Use the same declaration isolation and
// fallback as the historical screen. The full ordered tuple digest is pinned.
import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import ts from "typescript";
import { declarations } from "../consumer/sites.mjs";
import { inventory } from "../implicit/inventory.mjs";

export const digest = (x) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const identity = ([kind, path, offset]) =>
  JSON.stringify([kind, path, offset]);
export function diagnostics() {
  const { retry, typeCheck } = createRequire(import.meta.url)(
    "../parity/contract.mjs"
  );
  const { core } = inventory();
  const files = Object.keys(core)
    .sort()
    .map((name) =>
      ts.createSourceFile(
        name.slice("packages/core/".length),
        core[name],
        ts.ScriptTarget.Latest,
        true
      )
    );
  const probes = declarations(files);
  invariant.equal(probes.length, 7608);
  const { serial, parsed } = typeCheck(probes);
  const retries = retry(
    parsed,
    probes.filter((p) => p.tests[0].errors.length)
  );
  const rows = probes.map((p) => [
    p.kind,
    p.path,
    p.offset,
    ...p.tests.map((t) => [...new Set(t.errors)].sort((a, b) => a - b)),
  ]);
  invariant.equal(new Set(rows.map(identity)).size, rows.length);
  invariant.equal(serial, 15_216);
  invariant.equal(retries, 244);
  invariant.equal(
    digest(rows),
    "964df40599c23a765b88f2ff46ff36ecc0a0cb49ce36c9a05d328236635db204"
  );
  return rows;
}
if (import.meta.main) {
  console.log(JSON.stringify(diagnostics()));
}
