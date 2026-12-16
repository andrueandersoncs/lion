import invariant from "node:assert/strict";
import { createRequire } from "node:module";
import { inventory } from "../implicit/inventory.mjs";
import { retired } from "../seed/boot.mjs";
import { diagnostics, digest, identity } from "./diagnostics.mjs";
import { subjects } from "./guards.mjs";
export function resolve(rows, results) {
  const map = new Map(results.map((row) => [identity(row), row]));
  invariant.equal(map.size, results.length);
  const byClass = {},
    byOperator = {},
    used = new Set(),
    entries = [];
  const status = { accepted: 0, rejected: 0, unknown: 0 };
  for (const { file, kind, op, at, offset } of rows) {
    const path = file.slice("packages/core/".length);
    const key = identity([kind, path, offset]);
    const found = map.get(key);
    let result = "unknown";
    if (offset !== null) {
      invariant.ok(found, key);
      invariant.ok(!used.has(key), key);
      used.add(key);
      const [, , , before, after] = found;
      if (!before.length) {
        result = after.length ? "rejected" : "accepted";
      }
    }
    for (const [table, name] of [
      [byClass, kind],
      [byOperator, op],
    ]) {
      table[name] ??= { accepted: 0, rejected: 0, unknown: 0 };
      table[name][result]++;
    }
    status[result]++;
    entries.push([kind, file, op, at, offset, result]);
  }
  invariant.equal(
    rows.length,
    status.accepted + status.rejected + status.unknown
  );
  return { byClass, byOperator, status, hash: digest(entries), entries };
}

export function screen(original = diagnostics()) {
  invariant.equal(
    digest(original),
    "964df40599c23a765b88f2ff46ff36ecc0a0cb49ce36c9a05d328236635db204"
  );
  const { core, tool } = inventory();
  const { prepare } = createRequire(import.meta.url)("../direction/system.mjs");
  const { programs, files } = prepare();
  const library = JSON.parse(files["library.json"]);
  function collect(area) {
    const inputs = Object.fromEntries(
      Object.keys(area)
        .filter((f) => !retired.includes(f))
        .map((f) => [f, programs[f]])
    );
    const scan = subjects(inputs, library, area);
    const { ledger, rows, opaque, byOperator } = scan;
    return {
      count: rows.length,
      files: Object.keys(inputs).length,
      inventory: ledger.digest,
      total: ledger.sites,
      opaque,
      byOperator,
      rows,
    };
  }
  const { rows, ...coreScope } = collect(core);
  const { rows: toolRows, ...otherScope } = collect(tool);
  invariant.deepEqual(
    [
      coreScope.files,
      otherScope.files,
      coreScope.opaque.length,
      otherScope.opaque.length,
    ],
    [172, 24, 4, 0]
  );
  const { entries, ...joint } = resolve(rows, original);
  const needed = 24_814 - Math.floor(29_310 * 0.75);
  const runtimeUpper = rows.length - joint.status.accepted;
  const broadUpper = runtimeUpper + toolRows.length;
  return {
    metrics: {
      wide: rows.length >= needed,
      accepted: joint.status.accepted >= 1000,
      runtime: runtimeUpper >= needed,
      tools: broadUpper >= needed,
      reuse: original.length === 7608,
    },
    needed,
    coreScope,
    otherScope,
    source: digest(original),
    joint,
    runtimeUpper,
    broadUpper,
    entries,
  };
}
if (import.meta.main) {
  const { entries, ...report } = screen();
  console.log(JSON.stringify(report));
}
