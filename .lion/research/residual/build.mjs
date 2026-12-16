import invariant from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "../branch/system.mjs";
import { score } from "./cost.mjs";
import { thresholds } from "./public.mjs";

export async function paired(data) {
  const tmp = mkdtempSync(join(tmpdir(), "lion-ordered-"));
  try {
    const checked = build(data);
    const { path, complete, authored, independent } = build(
      data,
      join(tmp, "paired")
    );
    invariant.deepEqual(
      [complete, authored, independent],
      [checked.complete, checked.authored, checked.report.input]
    );
    const api = await thresholds(resolve(path, "../.."));
    return { checked, api };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  const { data, cost } = score();
  if (process.argv[2] === "emit") {
    const target = resolve(process.argv[3]);
    console.log(JSON.stringify(build(data, target)));
  } else {
    console.log(JSON.stringify({ cost, ...(await paired(data)) }));
  }
}
