// Independent boot. The only preexisting Lion compiler is a JSON value.
// Regenerate executable bodies first. Add verification records only after proof.
import invariant from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { interpret } from "./packages/metrics/src/seed.mjs";

const compiler = "specs/lion-compiler.lion.json";
const inputs = readdirSync("specs", { recursive: true })
  .filter((n) => n.endsWith(".lion.json"))
  .sort()
  .map((n) => `specs/${n}`);
const specs = Object.fromEntries(
  inputs.map((n) => [n, JSON.parse(readFileSync(n, "utf8"))])
);
const source = specs[compiler];
for (const { target } of Object.values(specs)) {
  invariant.ok(!existsSync(target), target);
}
const seed = interpret(source);
const first = seed.emitModuleRaw(source, compiler, []);
writeFileSync(source.target, first, { flag: "wx" });
const compiled = await import(resolve(source.target));
const second = compiled.emitModuleRaw(source, compiler, []);
invariant.ok(first === second, "First and second compiler differ");
const path = resolve("second.ts");
writeFileSync(path, second, { flag: "wx" });
const replay = await import(path);
const third = replay.emitModuleRaw(source, compiler, []);
invariant.ok(second === third, "Unstable self-compilation");

for (const [n, spec] of Object.entries(specs)) {
  const code = compiled.emitModuleRaw(spec, n, []);
  invariant.ok(seed.emitModuleRaw(spec, n, []) === code, n);
  invariant.ok(replay.emitModuleRaw(spec, n, []) === code, n);
  if (n !== compiler) {
    writeFileSync(spec.target, code, { flag: "wx" });
  }
}
const { Effect } = await import("effect");
const { load } = await import("./packages/metrics/src/lion.ts");
const { verifyAndExtractSpec } = await import(
  "./packages/metrics/src/extract-ts.ts"
);
const lion = await Effect.runPromise(load(resolve("packages/core/src")));
let proofs = 0;
const results = {};
for (const [n, spec] of Object.entries(specs)) {
  const res = await Effect.runPromise(
    verifyAndExtractSpec(lion, spec, n, process.cwd())
  );
  invariant.ok(res.ok, `${n} ${JSON.stringify(res.diagnostics)}`);
  invariant.equal(res.theorems.length, spec.theorems.length);
  for (const t of res.theorems) {
    invariant.ok(t.proved && t.proofValid && !t.vacuous, n);
  }
  proofs += res.theorems.length;
  invariant.ok(seed.emitModuleRaw(spec, n, res.theorems) === res.code, n);
  results[spec.target] = res.code;
}
for (const [target, text] of Object.entries(results)) {
  writeFileSync(target, text);
}
console.log(
  JSON.stringify({
    definitions: source.functions.length,
    targets: Object.keys(results).length,
    proofs,
    compiler: [first, second, third].map((t) =>
      new Bun.CryptoHasher("sha256").update(t).digest("hex")
    ),
  })
);
