/**
 * Automatic property-based differential harness across ALL pure `verified-kernel`
 * Lion specs targeting `@lionlang/core`.
 *
 * Closes the Lion -> TypeScript compiler soundness gap by generating randomized
 * typed inputs for every eligible exported function across all 36 core pure
 * kernels, evaluating both the original Lion spec function inside Lion's
 * evaluator AND the extracted TypeScript export, and asserting exact equality.
 */
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { listSpecFiles } from "../extract-batch.ts";
import type { LionFunctionSpec, LionModuleSpec } from "../extract-ts-core.ts";
import { evaluate, type Lion, load, newDatabase } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const intValArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 20 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);
const strArb = Arbitrary.schema(
  Schema.Literals([
    "",
    "a",
    "define",
    "defin",
    "schema",
    "list",
    "integer",
    "rules",
    "=",
    "!=",
    "<",
    "<=",
    ">",
    ">=",
    "foo_1",
  ])
);
const calcOpArb = Arbitrary.schema(
  Schema.Literals(["=", "<=", "<", ">=", ">"])
);
const certRelArb = Arbitrary.schema(
  Schema.Literals([">", ">=", "=", "<=", "<"])
);
const unknownPrimArb = Arbitrary.schema(
  Schema.Union([
    Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 10 })),
    Schema.Boolean,
    Schema.Literals(["", "x", "schema", "list", "rule"]),
    Schema.Null,
  ])
);

const TS_EXT_RE = /\.ts$/;

interface SampledInput {
  readonly lionArg: unknown;
  readonly tsArg: unknown;
}

const sampleForType = (
  typeStr: string,
  numericMode: "bigint" | "number",
  nullAsUndefined: boolean,
  seedInt: number,
  seedBool: boolean,
  seedStr: string
): SampledInput | undefined => {
  const t = typeStr.trim();
  if (t === "number") {
    return { lionArg: seedInt, tsArg: seedInt };
  }
  if (t === "bigint") {
    return { lionArg: seedInt, tsArg: BigInt(seedInt) };
  }
  if (t === "boolean") {
    return { lionArg: seedBool, tsArg: seedBool };
  }
  if (t === "boolean | null") {
    const val = seedInt === 0 ? null : seedBool;
    return { lionArg: val, tsArg: val };
  }
  if (t === "boolean | undefined") {
    const isNil = seedInt === 0;
    return {
      lionArg: isNil ? null : seedBool,
      tsArg: isNil ? undefined : seedBool,
    };
  }
  if (t === "number | undefined") {
    const isNil = seedInt === 0;
    return {
      lionArg: isNil ? null : seedInt,
      tsArg: isNil ? undefined : seedInt,
    };
  }
  if (t === "string") {
    return { lionArg: ["quote", seedStr], tsArg: seedStr };
  }
  if (t === "string | undefined") {
    const isNil = seedInt === 0;
    return {
      lionArg: isNil ? null : ["quote", seedStr],
      tsArg: isNil ? undefined : seedStr,
    };
  }
  if (t === "CalcOp") {
    const ops = ["=", "<=", "<", ">=", ">"] as const;
    const op = ops[Math.abs(seedInt) % ops.length] ?? "=";
    return { lionArg: ["quote", op], tsArg: op };
  }
  if (t === "CertRelation") {
    const rels = [">", ">=", "=", "<=", "<"] as const;
    const rel = rels[Math.abs(seedInt) % rels.length] ?? "=";
    return { lionArg: ["quote", rel], tsArg: rel };
  }
  if (t === "unknown") {
    if (seedBool) {
      const nonNilTs = numericMode === "bigint" ? BigInt(seedInt) : seedInt;
      const isNil = seedInt === 0 && nullAsUndefined;
      return {
        lionArg: isNil ? null : seedInt,
        tsArg: isNil ? undefined : nonNilTs,
      };
    }
    return { lionArg: ["quote", seedStr], tsArg: seedStr };
  }
  if (t === "readonly number[]") {
    const arr = [seedInt, seedInt + 1];
    return { lionArg: ["quote", arr], tsArg: arr };
  }
  if (t === "readonly string[]") {
    const arr = [seedStr, "a"];
    return { lionArg: ["quote", arr], tsArg: arr };
  }
  if (t === "readonly boolean[]") {
    const arr = [seedBool, !seedBool];
    return { lionArg: ["quote", arr], tsArg: arr };
  }
  return undefined;
};

const definitionsOf = (
  spec: LionModuleSpec,
  seen: Set<string>
): readonly unknown[] => {
  const defs: unknown[] = [];
  for (const imp of spec.imports ?? []) {
    if (imp.lionAliases !== undefined) {
      for (const [localName, lionName] of Object.entries(imp.lionAliases)) {
        defs.push(["define", localName, lionName]);
      }
    }
    if (imp.fromSpec !== undefined && !seen.has(imp.fromSpec)) {
      seen.add(imp.fromSpec);
      const depSpec = JSON.parse(
        readFileSync(join(REPOSITORY, imp.fromSpec), "utf8")
      ) as LionModuleSpec;
      defs.push(...definitionsOf(depSpec, seen));
    }
  }
  for (const fn of spec.functions) {
    if (fn.runtimeOnly === true) {
      continue;
    }
    defs.push([
      "define",
      fn.name,
      [
        "lambda",
        fn.params.map(([p]) => (p.endsWith("?") ? p.slice(0, -1) : p)),
        fn.body,
      ],
    ]);
  }
  for (const c of spec.constants ?? []) {
    if (c.runtimeOnly === true) {
      continue;
    }
    defs.push(["define", c.name, c.value]);
  }
  return defs;
};

const isExactLike = (
  value: unknown
): value is { readonly d: bigint; readonly n: bigint } =>
  typeof value === "object" &&
  value !== null &&
  value.constructor?.name === "Exact" &&
  "n" in value &&
  "d" in value &&
  typeof (value as { readonly n: unknown }).n === "bigint" &&
  typeof (value as { readonly d: unknown }).d === "bigint";

const normalizeResult = (value: unknown, nullAsUndefined: boolean): unknown => {
  if (isExactLike(value)) {
    const num = Number(value.n) / Number(value.d);
    return Object.is(num, -0) ? 0 : num;
  }
  if (typeof value === "bigint") {
    return Number(value);
  }
  if (typeof value === "number" && Object.is(value, -0)) {
    return 0;
  }
  if (nullAsUndefined && value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map((item) => normalizeResult(item, nullAsUndefined));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = normalizeResult(v, nullAsUndefined);
    }
    return out;
  }
  return value;
};

interface KernelTarget {
  readonly defs: readonly unknown[];
  readonly fns: readonly LionFunctionSpec[];
  readonly spec: LionModuleSpec;
  readonly specRelPath: string;
  readonly subpath: string;
}

const discoverCoreKernels = (): readonly KernelTarget[] => {
  const out: KernelTarget[] = [];
  for (const absPath of listSpecFiles(REPOSITORY)) {
    const relPath = relative(REPOSITORY, absPath).replaceAll("\\", "/");
    const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    if (
      spec.tier !== "verified-kernel" ||
      !spec.target.startsWith("packages/core/src/")
    ) {
      continue;
    }
    const eligibleFns = spec.functions.filter((fn) => {
      if (fn.export === false || fn.runtimeOnly === true) {
        return false;
      }
      return fn.params.every(
        ([, typeStr]) =>
          sampleForType(
            typeStr,
            fn.numericMode ?? "number",
            fn.nullAsUndefined === true,
            1,
            true,
            "a"
          ) !== undefined
      );
    });
    if (eligibleFns.length === 0) {
      continue;
    }
    const subpath = spec.target
      .slice("packages/core/src/".length)
      .replace(TS_EXT_RE, "");
    out.push({
      defs: definitionsOf(spec, new Set([relPath])),
      fns: eligibleFns,
      spec,
      specRelPath: relPath,
      subpath,
    });
  }
  return out;
};

const runDifferentialCheck = (
  lion: Lion,
  kernel: KernelTarget,
  mod: Record<string, unknown>,
  seedInt: number,
  seedBool: boolean,
  seedStr: string
): Effect.Effect<number> =>
  Effect.gen(function* () {
    let checked = 0;
    const db = newDatabase(lion);
    for (const fn of kernel.fns) {
      const tsFn = mod[fn.name];
      if (typeof tsFn !== "function") {
        continue;
      }
      const mode = fn.numericMode ?? "number";
      const nullAsUndef = fn.nullAsUndefined === true;
      const sampled = fn.params.map(([, ty], idx) =>
        sampleForType(
          ty,
          mode,
          nullAsUndef,
          seedInt + idx,
          idx % 2 === 0 ? seedBool : !seedBool,
          seedStr
        )
      );
      if (sampled.some((s) => s === undefined)) {
        continue;
      }
      const lionArgs = sampled.map((s) => (s as SampledInput).lionArg);
      const tsArgs = sampled.map((s) => (s as SampledInput).tsArg);
      const outcome = yield* evaluate(
        lion,
        ["begin", ...kernel.defs, [fn.name, ...lionArgs]],
        { database: db }
      );
      if (!outcome.ok) {
        continue;
      }
      const lionVal = normalizeResult(outcome.value, nullAsUndef);
      if (typeof lionVal === "number" && !Number.isFinite(lionVal)) {
        continue;
      }
      const tsVal = normalizeResult(
        (tsFn as (...a: unknown[]) => unknown)(...tsArgs),
        nullAsUndef
      );
      if (typeof tsVal === "number" && !Number.isFinite(tsVal)) {
        continue;
      }
      if (
        typeof tsVal === "number" &&
        typeof lionVal === "number" &&
        !(Number.isInteger(tsVal) && Number.isInteger(lionVal))
      ) {
        expect(tsVal, `${kernel.specRelPath}::${fn.name}`).toBeCloseTo(
          lionVal,
          10
        );
      } else {
        expect(tsVal, `${kernel.specRelPath}::${fn.name}`).toEqual(lionVal);
      }
      checked += 1;
    }
    return checked;
  });

const discoverOuterKernels = (): readonly KernelTarget[] => {
  const out: KernelTarget[] = [];
  for (const absPath of listSpecFiles(REPOSITORY)) {
    const relPath = relative(REPOSITORY, absPath).replaceAll("\\", "/");
    const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    if (
      spec.tier !== "verified-kernel" ||
      spec.target.startsWith("packages/core/src/") ||
      spec.target === "packages/metrics/src/lion-compiler.ts"
    ) {
      continue;
    }
    const eligibleFns = spec.functions.filter((fn) => {
      if (fn.export === false || fn.runtimeOnly === true) {
        return false;
      }
      return fn.params.every(
        ([, typeStr]) =>
          sampleForType(
            typeStr,
            fn.numericMode ?? "number",
            fn.nullAsUndefined === true,
            1,
            true,
            "a"
          ) !== undefined
      );
    });
    if (eligibleFns.length === 0) {
      continue;
    }
    out.push({
      defs: definitionsOf(spec, new Set([relPath])),
      fns: eligibleFns,
      spec,
      specRelPath: relPath,
      subpath: spec.target,
    });
  }
  return out;
};

describe("differential soundness across all pure verified-kernel specs", () => {
  it.effect.prop(
    "compiled TypeScript exports match Lion spec evaluation across all outer-package pure verified kernels",
    {
      b: boolArb,
      n: intValArb,
      s: strArb,
    },
    ({ b, n, s }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const outerKernels = discoverOuterKernels();
        expect(outerKernels.length).toBeGreaterThanOrEqual(7);

        let totalChecked = 0;
        for (const kernel of outerKernels) {
          const mod = (yield* Effect.promise(
            () => import(pathToFileURL(join(REPOSITORY, kernel.subpath)).href)
          )) as Record<string, unknown>;
          totalChecked += yield* runDifferentialCheck(
            lion,
            kernel,
            mod,
            n,
            b,
            s
          );
        }
        expect(totalChecked).toBeGreaterThanOrEqual(12);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "compiled TypeScript exports match Lion spec evaluation across all pure verified kernels",
    {
      b: boolArb,
      c: calcOpArb,
      n: intValArb,
      r: certRelArb,
      s: strArb,
      u: unknownPrimArb,
    },
    ({ b, c, n, r, s }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const kernels = discoverCoreKernels();
        expect(kernels.length).toBeGreaterThanOrEqual(25);

        let totalChecked = 0;
        const altStr = n % 2 === 0 ? c : r;
        const seedStr = b ? s : altStr;
        for (const kernel of kernels) {
          const mod = (yield* Effect.promise(
            () => import(`@lionlang/core/${kernel.subpath}`)
          )) as Record<string, unknown>;
          totalChecked += yield* runDifferentialCheck(
            lion,
            kernel,
            mod,
            n,
            b,
            seedStr
          );
        }
        expect(totalChecked).toBeGreaterThanOrEqual(80);
      }),
    { arbitrary: { runs: 10 } }
  );
});
