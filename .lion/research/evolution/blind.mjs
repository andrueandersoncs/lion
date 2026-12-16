import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Effect } from "effect";
import { emitModuleRaw as stage0 } from "../../../packages/metrics/src/extract-ts-core.ts";
import { load } from "../../../packages/metrics/src/lion.ts";
import { adapter } from "../seed/adapter.mjs";
import { interpret } from "../seed/seed.mjs";

const compiler = "specs/lion-compiler.lion.json";
const path = "specs/cartons.lion.json";
const client = {
  module: "cartons",
  target: "cartons.ts",
  description: "Each carton holds four cups.",
  functions: [
    {
      name: "cartons",
      params: [["cups", "number"]],
      returns: "number",
      body: ["number/divide", "cups", 4],
    },
  ],
  theorems: [
    {
      name: "Cartons for filled cases",
      goal: ["and", ["=", ["cartons", 12], 3], ["=", ["cartons", 20], 5]],
    },
  ],
};
// Exact original emitted client including the checked theorem header.
const pin = "4e9e5fbb723455b39b51f6b57920045643844fdbc7ec9f70b459a5b0376e5e5a";
const hash = (s) => createHash("sha256").update(s).digest("hex");
const read = (file) => readFileSync(file, "utf8");
const write = (root, file, text) => writeFileSync(join(root, file), text);
const metrics = "packages/metrics/src";
function replace(root, file, old, updated) {
  const f = join(root, metrics, file);
  const text = read(f);
  invariant.equal(text.split(old).length, 2);
  writeFileSync(f, text.replace(old, updated));
}

// Use the real extraction and proof checks in separate trees. The shared
// version replaces precisely the three stage-0 files via GF.SEED.
async function extractor(root, spec, code, kind) {
  mkdirSync(join(root, "specs"), { recursive: true });
  write(root, compiler, JSON.stringify(spec));
  cpSync(metrics, join(root, metrics), {
    recursive: true,
    filter: (f) => !(f.endsWith(".test.ts") || f.endsWith("/lion-compiler.ts")),
  });
  symlinkSync(resolve("packages/core"), join(root, "packages/core"), "dir");
  write(root, spec.target, code);
  if (kind === "shared") {
    rmSync(join(root, metrics, "extract-ts-stmts.ts"));
    for (const [f, text] of Object.entries(adapter())) {
      write(root, f, text);
    }
    write(
      root,
      join(metrics, "seed.mjs"),
      read(new URL("../seed/seed.mjs", import.meta.url))
    );
  } else if (kind === "omit") {
    replace(
      root,
      "extract-ts.ts",
      "checkStage0Parity(normalizedSpec, specRelPath, theorems, code)",
      "[]"
    );
  } else if (kind === "changed") {
    replace(
      root,
      "extract-ts-barrel.ts",
      '"number/divide": "/"',
      '"number/divide": "*"'
    );
  }
  const { verifyAndExtractSpec } = await import(
    join(root, metrics, "extract-ts.ts")
  );
  return (lion, input = client, file = path) =>
    Effect.runPromise(verifyAndExtractSpec(lion, input, file));
}

async function trial(root, lion, op, receive) {
  const spec = JSON.parse(read(compiler));
  const binary = spec.functions.find((f) => f.name === "binaryOpOf");
  const entries = binary.body.filter((c) => c[0]?.[2]?.[1] === "number/divide");
  invariant.equal(entries.length, 1);
  invariant.equal(entries[0][1], "/");
  entries[0][1] = op;
  mkdirSync(root);
  const seed = interpret(spec);
  const first = seed.emitModuleRaw(spec, compiler, []);
  write(root, "first.ts", first);
  const generated = await import(join(root, "first.ts"));
  const second = generated.emitModuleRaw(spec, compiler, []);
  write(root, "second.ts", second);
  const replay = await import(join(root, "second.ts"));
  const third = replay.emitModuleRaw(spec, compiler, []);
  const check = async (kind) => extractor(join(root, kind), spec, first, kind);
  const shared = await check("shared");
  const boot = await shared(lion, spec, compiler);
  invariant.ok(boot.ok, JSON.stringify(boot.diagnostics));
  invariant.equal(boot.theorems.length, spec.theorems.length);
  invariant.equal(boot.code, seed.emitModuleRaw(spec, compiler, boot.theorems));
  if (op === "/") {
    invariant.ok(boot.code === read(spec.target), "Original compiler changed");
  }
  const factored = await shared(lion);
  invariant.ok(factored.ok, JSON.stringify(factored.diagnostics));
  const { code, theorems } = factored;
  invariant.equal(theorems.length, 1);
  invariant.ok(
    theorems[0].proved && theorems[0].proofValid && !theorems[0].vacuous
  );
  const independent = await (await check("original"))(lion);
  invariant.deepEqual(independent.theorems, theorems);
  const original = stage0(client, path, theorems);
  invariant.equal(hash(original), pin);
  if (independent.ok) {
    invariant.equal(independent.code, original);
  } else {
    invariant.equal(independent.diagnostics.length, 1);
    invariant.match(independent.diagnostics[0], /Stage-0 parity mismatch/);
  }
  const emit = (engine) => engine.emitModuleRaw(client, path, theorems);
  write(root, client.target, code);
  const { cartons } = await import(join(root, client.target));
  receive(op, cartons, structuredClone(client));
  const controls = {};
  if (op === "*") {
    for (const kind of ["omit", "changed"]) {
      const masked = await (await check(kind))(lion);
      controls[kind] = masked.ok && masked.code === code;
    }
  }
  return {
    op,
    stable: first === second && second === third,
    compiler: hash(first),
    proofs: [boot.theorems.length, theorems.length],
    agree: [seed, generated, replay].every((engine) => emit(engine) === code),
    stage0: independent.ok,
    line: code.trimEnd().split("\n").at(-1).trim(),
    pinned: hash(code) === pin,
    runtime: [cartons(12), cartons(20)],
    ...controls,
  };
}

export async function blind(receive = () => {}) {
  const root = mkdtempSync(join(tmpdir(), "lion-cartons-"));
  try {
    symlinkSync(resolve("node_modules"), join(root, "node_modules"), "dir");
    const lion = await Effect.runPromise(load(resolve("packages/core/src")));
    const run = (dir, op) => trial(join(root, dir), lion, op, receive);
    const original = await run("original", "/");
    const fault = await run("fault", "*");
    const spacing = await run("spacing", " / ");
    const stable = [original, fault, spacing].every((x) => x.stable && x.agree);
    const output = (x, a, b) => x.runtime[0] === a && x.runtime[1] === b;
    return {
      blind:
        stable &&
        original.stage0 &&
        output(original, 3, 5) &&
        !fault.stage0 &&
        output(fault, 48, 80),
      fixed: original.pinned && !fault.pinned && fault.omit && fault.changed,
      stale: !(spacing.stage0 || spacing.pinned) && output(spacing, 3, 5),
      original,
      fault,
      spacing,
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
if (import.meta.main) {
  console.log(JSON.stringify(await blind()));
}
