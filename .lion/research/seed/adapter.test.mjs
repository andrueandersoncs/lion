import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import ts from "typescript";
import {
  emitModuleRaw as originalEmit,
  SPEC_DIALECT_TABLE,
  STATEMENT_ONLY_FORMS,
  SUPPORTED_SPEC_OPERATORS,
} from "../../../packages/metrics/src/extract-ts-core.ts";
import { emitModuleRaw } from "../../../packages/metrics/src/lion-compiler.ts";
import { buildSpecJsonSchema } from "../../../packages/metrics/src/spec-grammar-rules.ts";
import { inventory } from "../implicit/inventory.mjs";
import { adapter } from "./adapter.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }));

// Import the real grammar from an isolated tree. Neither previous compiler
// implementation nor its generated TypeScript is present in that tree.
async function isolated(files) {
  const src = "packages/metrics/src/";
  for (const name of [
    "specs/lion-compiler.lion.json",
    "packages/core/src/evaluation/edit-distance-kernel.ts",
    ...[
      "expr-refs",
      "grammar-helpers",
      "grammar-rules",
      "unresolved-constant-kernel",
      "unresolved-constants",
      "unused-symbols",
      "unused-symbols-kernel",
    ].map((base) => `${src}spec-${base}.ts`),
  ]) {
    files[name] = readFileSync(name, "utf8");
  }
  files[`${src}seed.mjs`] = readFileSync(
    new URL("./seed.mjs", import.meta.url)
  );
  const root = mkdtempSync(join(tmpdir(), "lion-seed-"));
  try {
    for (const [name, text] of Object.entries(files)) {
      const path = join(root, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const load = (name) => import(join(root, src, `${name}.ts`));
    return {
      core: await load("extract-ts-core"),
      helpers: await load("extract-ts-barrel"),
      grammar: await load("spec-grammar-rules"),
    };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const { core, helpers, grammar } = await isolated(adapter());
const missing = adapter();
const entry = "packages/metrics/src/extract-ts-core.ts";
missing[entry] = missing[entry].replace('"number/add",', '"number/replaced",');
const fault = await isolated(missing);

// Exercise the actual consumers, including type-only imports that Bun erases.
// The TypeScript contract ends at seed.d.mts. Execution is tested separately.
function diagnostics(files) {
  const base = resolve("packages/metrics");
  const config = JSON.parse(readFileSync(join(base, "tsconfig.json"), "utf8"));
  const { options: settings } = ts.convertCompilerOptionsFromJson(
    config.compilerOptions,
    base
  );
  const overlay = new Map();
  for (const name of ["core", "barrel", "stmts"]) {
    overlay.set(join(base, `src/extract-ts-${name}.ts`), undefined);
  }
  for (const [key, text] of Object.entries(files)) {
    overlay.set(resolve(key), text);
  }
  const host = ts.createCompilerHost(settings);
  const { fileExists, readFile } = host;
  host.fileExists = (file) =>
    overlay.has(resolve(file))
      ? overlay.get(resolve(file)) !== undefined
      : fileExists(file);
  host.readFile = (file) =>
    overlay.has(resolve(file)) ? overlay.get(resolve(file)) : readFile(file);
  const rootNames = Object.keys(inventory().tool)
    .map((key) => resolve(key))
    .filter((key) => host.fileExists(key));
  const program = ts.createProgram({ rootNames, options: settings, host });
  return ts
    .getPreEmitDiagnostics(program)
    .map((d) => ts.flattenDiagnosticMessageText(d.messageText, " "));
}

const intact = diagnostics(adapter());
const lostTypes = adapter();
lostTypes[entry] = lostTypes[entry].replace(
  /export type \{[^}]+\}/,
  "export type {}"
);
const rejected = diagnostics(lostTypes);

it.prop(
  "unmodified extraction consumers require each type-only re-export even when the emitter runs",
  {
    port: Schema.Literals([
      "LionBarrelEntrySpec",
      "LionModuleSpec",
      "LionParamSpec",
      "LionTheoremSpec",
      "TheoremVerificationSummary",
    ]),
  },
  ({ port }) => {
    expect(intact).toEqual([]);
    expect(rejected.some((message) => message.includes(`'${port}'`))).toBe(
      true
    );
  },
  options
);

it.prop(
  "compiler and grammar retain visible proof headers, reject a missing operator and recover on repair",
  { n: index, op: Schema.Literals(["number/add", "number/subtract"]) },
  ({ n, op }) => {
    const name = `sum${n}`;
    const path = `specs/${name}.lion.json`;
    const make = (head) => ({
      description: "Seed grammar probe",
      module: name,
      target: `${name}.ts`,
      functions: [
        {
          name,
          params: [["input", "number"]],
          returns: "number",
          body: [head, "input", n],
        },
      ],
      theorems: [],
    });
    const proof = {
      name: `claim${n}`,
      kind: "prove",
      proofValid: true,
      proved: true,
    };
    const invalid = `number/removed${n}`;
    const errors = grammar.validateSpecAst(make(invalid), new Map());
    expect(errors.join(" ")).toContain(
      `unknown Lion spec operator "${invalid}"`
    );
    const spec = make(op);
    expect(grammar.validateSpecAst(spec, new Map())).toEqual([]);
    expect(
      fault.grammar.validateSpecAst(make("number/add"), new Map()).join(" ")
    ).toContain('unknown Lion spec operator "number/add"');
    const actual = core.emitModuleRaw(spec, path, [proof]);
    expect(actual).toEqual(originalEmit(spec, path, [proof]));
    expect(actual).toEqual(emitModuleRaw(spec, path, [proof]));
    expect(actual).toContain(proof.name);
    expect(actual).not.toEqual(core.emitModuleRaw(spec, path, []));
  },
  options
);

it.prop(
  "verification retains non-runtime definitions, strips optional markers and respects explicit tiers",
  { n: index, hideFn: Schema.Boolean, hideValue: Schema.Boolean },
  ({ n, hideFn, hideValue }) => {
    const name = `probe${n}`;
    const spec = {
      functions: [
        { name, runtimeOnly: hideFn, params: [["x?", "number"]], body: "x" },
      ],
      constants: [{ name: "C", runtimeOnly: hideValue, value: n }],
    };
    const expected = [];
    if (!hideFn) {
      expected.push(["define", name, ["lambda", ["x"], "x"]]);
    }
    if (!hideValue) {
      expected.push(["define", "C", n]);
    }
    expect(helpers.definitionsForSpec(spec)).toEqual(expected);
    expect(helpers.specTierOf(spec)).toBe(
      hideFn ? "compiled-module" : "verified-kernel"
    );
    for (const tier of ["compiled-module", "verified-kernel"]) {
      expect(helpers.specTierOf({ ...spec, tier })).toBe(tier);
    }
  },
  options
);

it.prop(
  "the complete ordered grammar retains every namespace and identifies a substitution of equal size",
  { op: Schema.Literals(SUPPORTED_SPEC_OPERATORS) },
  ({ op }) => {
    expect(core.SPEC_DIALECT_TABLE).toEqual(SPEC_DIALECT_TABLE);
    expect([...core.STATEMENT_ONLY_FORMS]).toEqual([...STATEMENT_ONLY_FORMS]);
    expect(grammar.buildSpecJsonSchema()).toEqual(buildSpecJsonSchema());
    expect(fault.grammar.buildSpecJsonSchema()).not.toEqual(
      buildSpecJsonSchema()
    );
    const members = grammar.operatorsInNamespace(op);
    expect(members).toEqual(
      SUPPORTED_SPEC_OPERATORS.filter(
        (item) => item.split("/")[0] === op.split("/")[0]
      )
    );
    expect(members).toContain(op);
  },
  options
);
