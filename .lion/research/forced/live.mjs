import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { declarations } from "../consumer/sites.mjs";
import { assemble, isolated } from "../parity/build.mjs";

const path = "src/modules/array.ts";
const original = "before === undefined";
const guards = [original, `!(${original})`, "!before"];
function target() {
  const text = readFileSync(join("packages/core", path), "utf8");
  const file = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
  invariant.deepEqual(file.parseDiagnostics, []);
  invariant.equal(text.split(original).length, 2);
  const offset = text.indexOf(original);
  const probe = declarations([file]).find((g) => g.offset === offset);
  invariant.equal(probe.kind, "statement");
  const { start, end, variants } = probe;
  const change = (condition) => variants[0].replace(original, condition);
  invariant.equal(variants[1], change(guards[1]));
  // The same local scanner used in GF.CONSUMER, plus a falsity alternative
  // and a deliberately unbound name to catch a vacuous diagnostic pass.
  variants.push(change(guards[2]), change("__missingComparator"));
  const line = file.getLineAndCharacterOfPosition(offset).line + 1;
  const sources = guards.map((g, i) => {
    const next = text.slice(0, start) + variants[i] + text.slice(end);
    invariant.equal(next, text.replace(original, g));
    return next;
  });
  return { probe, sources, site: { kind: probe.kind, path, offset, line } };
}

// A legitimate ascending comparator agrees with the default on the return
// value. The caller can still see the arguments of each comparison.
export function client({ evalLionSync, safeStdlib }, n) {
  const list = ["quote", [n, 0]];
  const calls = [];
  const environment = {
    ...safeStdlib,
    observe(a, b) {
      calls.push([a, b]);
      return a < b;
    },
  };
  function sort(...args) {
    try {
      return evalLionSync(["array/sort", list, ...args], { environment });
    } catch (e) {
      invariant.equal(e._tag, "LogicError");
      return { error: e._tag, message: e.message };
    }
  }
  return {
    input: list[1],
    descending: sort("number/greaterThan"),
    ascending: sort("observe"),
    calls,
    omitted: sort(),
    zero: sort(0),
  };
}

// New process and complete core copy per spelling. The inserted module is
// exactly the one checked in place by retry. All other files stay unchanged.
export function sample(inputs, sources = target().sources) {
  const here = JSON.stringify(fileURLToPath(import.meta.url));
  const script = `import {client} from ${here};
    import * as core from "./src/index.ts";
    console.log(JSON.stringify(${JSON.stringify(inputs)}.map(n => client(core, n))))`;
  return sources.map((source) =>
    isolated((cwd) => {
      assemble(cwd, { [path]: source });
      invariant.equal(readFileSync(join(cwd, path), "utf8"), source);
      return JSON.parse(
        execFileSync("bun", ["-e", script], { cwd, encoding: "utf8" })
      );
    })
  );
}

export function live() {
  const { retry, typeCheck } = createRequire(import.meta.url)(
    "../parity/contract.mjs"
  );
  const { probe, sources, site } = target();
  const { parsed, serial } = typeCheck([probe]);
  invariant.equal(serial, 4);
  const codes = () => probe.tests.map((t) => t.errors);
  const local = codes();
  invariant.deepEqual(local, [[], [], [], [2304]]);
  invariant.equal(retry(parsed, [probe]), 4);
  const actual = codes();
  invariant.deepEqual(actual, local);
  const observations = sample([1], sources).map(([row]) => row);
  const [native, reversed, falsy] = observations;
  invariant.deepEqual(native.descending, [1, 0]);
  invariant.deepEqual(reversed.descending, [0, 1]);
  invariant.deepEqual(native.ascending, reversed.ascending);
  invariant.deepEqual(native.calls, [[0, 1]]);
  invariant.deepEqual(reversed.calls, []);
  invariant.equal(native.zero.error, "LogicError");
  invariant.deepEqual(falsy.zero, [0, 1]);
  invariant.deepEqual(falsy, { ...native, zero: [0, 1] });
  return {
    public: true,
    site,
    guards,
    ts: ts.version,
    diagnostics: { local, actual, control: "__missingComparator" },
    observations,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(live()));
}
