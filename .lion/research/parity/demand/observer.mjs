// Fresh processes use the same absolute package path, including after restoration.
import invariant from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { assemble, build, isolated, reference, revision } from "../build.mjs";
import { generate as exact } from "../forms/generate.mjs";
import { generate as demand } from "./generate.mjs";

const probe = String.raw`
const { evalLionSync } = await import("./core/dist/index.mjs");
const trace = [];
const inspect = () => /^\s*at scan \(/m.test(new Error().stack);
function peek() {
  trace.push(inspect());
  return true;
}
const bare = evalLionSync(["peek"], { environment: { peek } });
const fixed = evalLionSync(["not", ["peek"]], { environment: { peek } });
const sensitive = evalLionSync(["not", ["inspect"]], { environment: { inspect } });

// A second observer uses no callback, function names, source locations or timings.
Error.stackTraceLimit = 48;
function lines(op) {
  try {
    evalLionSync([op, "number/plus"]);
  } catch (error) {
    if (error._tag !== "UnboundNameError") throw error;
    return error.stack.split("\n").length;
  }
  throw new Error("Expected an unbound name");
}
console.log(JSON.stringify({
  version: process.versions.bun ?? process.version,
  trace, bare, fixed, sensitive, unary: lines("not"), variadic: lines("and")
}));
`;

function check([first, repeated, other, again, restored], changed) {
  invariant.deepEqual(first, repeated, "release repeat");
  invariant.deepEqual(other, again, "candidate repeat");
  invariant.deepEqual(first, restored, "restored release");
  invariant.deepEqual(first.trace, [false, false]);
  invariant.ok(first.bare && !first.fixed && first.sensitive);
  invariant.ok(first.unary < first.variadic && first.variadic < 48);
  const distinguished = other.sensitive !== first.sensitive;
  invariant.equal(distinguished, changed, "host callback distinguishes builds");
  if (distinguished) {
    invariant.deepEqual(other, {
      ...first,
      trace: [false, true],
      sensitive: false,
      unary: first.variadic,
    });
  } else {
    invariant.deepEqual(other, first);
  }
  return {
    status: distinguished ? "distinguished" : "equal",
    controls: "passed",
    release: first,
    candidate: other,
  };
}

export function observer(staged) {
  return isolated((path) => {
    const dir = dirname(path);
    const script = join(dir, "observer.mjs");
    writeFileSync(script, probe);
    reference(path);
    build(path);
    const run = () =>
      [process.execPath, "node"].map((host) =>
        JSON.parse(execFileSync(host, [script], { encoding: "utf8" }))
      );
    const pair = (name, source, changed) => {
      const rows = [run(), run()];
      const release = join(dir, "release");
      renameSync(path, release);
      assemble(path, source);
      build(path);
      rows.push(run(), run());
      renameSync(path, join(dir, name));
      renameSync(release, path);
      rows.push(run());
      return {
        bun: check(
          rows.map((row) => row[0]),
          changed
        ),
        node: check(
          rows.map((row) => row[1]),
          changed
        ),
      };
    };
    return {
      revision,
      sequence: "AABBA",
      "GF.EXACT": pair("exact", exact(), false),
      "GF.DEMAND": pair("demand", demand(), true),
      ...(staged ? { "GF.STAGE": pair("stage", staged, false) } : {}),
    };
  });
}

if (import.meta.main) {
  console.log(JSON.stringify(observer()));
}
