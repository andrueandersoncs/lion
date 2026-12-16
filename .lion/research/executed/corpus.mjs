import invariant from "node:assert/strict";
import { resolve } from "node:path";
import { inventory } from "../implicit/inventory.mjs";
import { ask } from "./ask.mjs";

export function verdict(source, target) {
  if (!(source && target)) {
    return "unsupported";
  }
  if (source.result === "true" && target.result === "false") {
    return "conflict";
  }
  if (source.result !== "true") {
    return `source-${source.result}`;
  }
  if (target.result !== "true") {
    return `target-${target.result}`;
  }
  if (!target.calls.length) {
    return "unobserved";
  }
  return "exercised";
}

export async function corpus(mode = 3) {
  const rows = [],
    files = [],
    observed = new Set();
  let calls = 0;
  const inputs = Object.entries(inventory().specs).sort(([a], [b]) =>
    a < b ? -1 : 1
  );
  for (const [path, raw] of inputs) {
    const spec = JSON.parse(raw);
    const exported = [];
    let loaded = null,
      error = null;
    try {
      loaded = await import(resolve(spec.target));
    } catch (e) {
      error = e.name;
    }
    for (const f of spec.functions ?? []) {
      if (
        !f.runtimeOnly &&
        loaded &&
        Object.hasOwn(loaded, f.name) &&
        typeof loaded[f.name] === "function"
      ) {
        exported.push(f.name);
      }
    }
    const reached = new Set();
    for (const [index, { kind = "prove", name, goal }] of (
      spec.theorems ?? []
    ).entries()) {
      const applicable = kind === "prove" && goal !== undefined;
      if (process.env.TRACE_EXECUTED) {
        console.error(path, index, "source");
      }
      const a = applicable
        ? ask(structuredClone(spec), structuredClone(goal))
        : null;
      if (process.env.TRACE_EXECUTED) {
        console.error(path, index, "target");
      }
      const b =
        applicable && loaded
          ? ask(structuredClone(spec), structuredClone(goal), loaded, mode)
          : null;
      const status = verdict(a, b);
      const called = [...new Set(b?.calls ?? [])].sort();
      for (const key of called) {
        invariant.ok(exported.includes(key), key);
        if (status === "exercised") {
          reached.add(key);
          observed.add(`${path}/${key}`);
        }
      }
      if (status === "exercised") {
        calls += b.calls.length;
      }
      const view = (x) =>
        x?.result === "error" ? x.reason : (x?.result ?? null);
      rows.push({
        path,
        index,
        kind,
        name,
        source: view(a),
        target: view(b),
        status,
        called,
        calls: b?.calls.length ?? 0,
      });
    }
    files.push({
      path,
      target: spec.target,
      error,
      exported,
      reached: [...reached].sort(),
    });
  }
  const counts = {};
  for (const { status } of rows) {
    counts[status] = (counts[status] ?? 0) + 1;
  }
  const summary = {
    modules: files.length,
    theorems: rows.length,
    loaded: files.filter((r) => !r.error).length,
    used: files.filter((r) => r.reached.length).length,
    exported: files.reduce((s, r) => s + r.exported.length, 0),
    reached: observed.size,
    calls,
    counts,
  };
  return { summary, files, rows };
}
if (import.meta.main) {
  console.log(JSON.stringify(await corpus()));
}
