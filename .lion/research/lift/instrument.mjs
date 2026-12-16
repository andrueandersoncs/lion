// Observe actual dispatch after concrete evaluation, arity and inlining checks.
// Load only this separate instrumented copy. Every public result is checked
// again on the unmodified installation by the caller.
import invariant from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

export async function inspect(action) {
  const entry = fileURLToPath(import.meta.resolve("@lionlang/core"));
  const folder = mkdtempSync(join(tmpdir(), "lion-symbols-"));
  try {
    symlinkSync(resolve("node_modules"), join(folder, "node_modules"), "dir");
    const pending = new Set([entry]);
    let count = 0;
    for (const file of pending) {
      const relative = file.slice(dirname(entry).length + 1);
      invariant.equal(join(dirname(entry), relative), file);
      const target = join(folder, relative);
      mkdirSync(dirname(target), { recursive: true });
      let code = readFileSync(file, "utf8");
      for (const dep of ts.preProcessFile(code, true, true).importedFiles) {
        if (dep.fileName.startsWith(".")) {
          pending.add(resolve(dirname(file), dep.fileName));
        }
      }
      if (code.includes("const applyFunction = (fn, args, context, depth,")) {
        const from = code.indexOf(
          "const applyFunction = (fn, args, context, depth,"
        );
        const to = code.indexOf("const applyCases =", from);
        let part = code.slice(from, to);
        const fragments = [
          "return rule(args, name, ctx, depth);",
          "trySync(() => one(truthSym(pred(args[0], ctx))))",
          'if (name === "array/make") return Effect.succeed',
        ];
        for (const [index, pattern] of fragments.entries()) {
          invariant.equal(part.split(pattern).length, 2, pattern);
          const event = "globalThis[Symbol.for('lion.research.route')](name)";
          part = part.replace(
            pattern,
            () =>
              [
                `${event}; ${pattern}`,
                `(${event}, ${pattern})`,
                `if (name === "array/make") return ${event}, Effect.succeed`,
              ][index]
          );
        }
        code = code.slice(0, from) + part + code.slice(to);
        count++;
      }
      writeFileSync(target, code, { flag: "wx" });
    }
    invariant.equal(count, 1);
    const key = Symbol.for("lion.research.route");
    invariant.ok(!Reflect.has(globalThis, key));
    const calls = [];
    globalThis[key] = (name) => calls.push(name);
    try {
      const { evalLionSync } = await import(join(folder, "index.mjs"));
      return await action(evalLionSync, calls);
    } finally {
      Reflect.deleteProperty(globalThis, key);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
