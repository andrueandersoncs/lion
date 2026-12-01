/**
 * Verified Lion -> TypeScript Extractor (`bun run extract`).
 *
 * Reads declarative Pure Lion Core module specifications (`specs/*.lion.json`),
 * loads any cross-spec dependencies (`fromSpec`) into the Lion environment,
 * verifies every declared theorem inside Lion (`proof/prove`, `proof/invariant`,
 * `proof/calc`) and checks every returned certificate with Lion's trusted proof
 * kernel (`proof/valid?`), then compiles the verified pure Lion functions into
 * strict, zero-I/O TypeScript source files via `extract-ts-core.ts`.
 *
 * Extraction fails whenever any theorem fails to prove or fails `proof/valid?`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { Effect } from "effect";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  type LionTheoremSpec,
  type TheoremVerificationSummary,
} from "./extract-ts-core.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";
import { emitModuleRaw as emitSelfHostedRaw } from "./lion-compiler.ts";

export interface ExtractionResult {
  readonly code?: string;
  readonly module: string;
  readonly ok: boolean;
  readonly specPath: string;
  readonly target: string;
  readonly theorems: readonly TheoremVerificationSummary[];
}

export interface BootstrapReport {
  readonly allSpecsMatchStage0: boolean;
  readonly mismatchedSpecs: readonly string[];
  readonly ok: boolean;
  readonly selfFixedPoint: boolean;
  readonly specCount: number;
  readonly stage1Bytes: number;
  readonly stage2Bytes: number;
  readonly theoremCount: number;
}

const formatTs = (raw: string, targetPath: string): string => {
  const formatted = spawnSync(
    "bunx",
    ["biome", "check", "--write", "--stdin-file-path", targetPath],
    { encoding: "utf8", input: raw }
  );
  return formatted.status === 0 && formatted.stdout.length > 0
    ? formatted.stdout
    : raw;
};

/** Emits a complete, Biome-formatted TypeScript module using Lion's self-hosted compiler. */
export const emitModuleTs = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[]
): string =>
  formatTs(
    emitSelfHostedRaw(
      spec as unknown as Record<string, unknown>,
      specRelPath,
      theorems as unknown as readonly Record<string, unknown>[]
    ),
    spec.target
  );

const definitionsForSpec = (spec: LionModuleSpec): readonly unknown[] => {
  const fnDefs = spec.functions
    .filter((fn) => fn.runtimeOnly !== true)
    .map((fn) => [
      "define",
      fn.name,
      [
        "lambda",
        fn.params.map(([p]) => (p.endsWith("?") ? p.slice(0, -1) : p)),
        fn.body,
      ],
    ]);
  const constDefs = (spec.constants ?? [])
    .filter((c) => c.runtimeOnly !== true)
    .map((c) => ["define", c.name, c.value]);
  return [...fnDefs, ...constDefs];
};

const collectSpecDefinitions = (
  spec: LionModuleSpec,
  repoRoot: string | undefined,
  seen: Set<string>
): readonly unknown[] => {
  const defs: unknown[] = [];
  for (const imp of spec.imports ?? []) {
    if (imp.lionAliases !== undefined) {
      for (const [localName, lionName] of Object.entries(imp.lionAliases)) {
        defs.push(["define", localName, lionName]);
      }
    }
    if (
      repoRoot !== undefined &&
      imp.fromSpec !== undefined &&
      !seen.has(imp.fromSpec)
    ) {
      seen.add(imp.fromSpec);
      const depAbs = join(repoRoot, imp.fromSpec);
      const depSpec = JSON.parse(
        readFileSync(depAbs, "utf8")
      ) as LionModuleSpec;
      defs.push(...collectSpecDefinitions(depSpec, repoRoot, seen));
    }
  }
  defs.push(...definitionsForSpec(spec));
  return defs;
};

const verifySingleTheorem = (
  lion: Lion,
  db: unknown,
  definitions: readonly unknown[],
  theorem: LionTheoremSpec
): Effect.Effect<TheoremVerificationSummary> =>
  Effect.gen(function* () {
    const kind = theorem.kind ?? "prove";
    let proveExpr: unknown;
    if (kind === "prove") {
      proveExpr = ["proof/prove", theorem.goal];
    } else if (kind === "invariant") {
      proveExpr = ["proof/invariant", theorem.spec];
    } else {
      proveExpr = ["proof/calc", theorem.spec];
    }

    const program = [
      "begin",
      ...definitions,
      ["define", "__thm_res", proveExpr],
      {
        proved: ["object/get", "__thm_res", "proved"],
        valid: [
          "cond",
          [
            ["value/equals?", ["object/get", "__thm_res", "proved"], true],
            ["proof/valid?", ["object/get", "__thm_res", "proof"]],
          ],
          ["else", false],
        ],
      },
    ];

    const outcome = yield* evaluate(lion, program, { database: db });
    if (!outcome.ok) {
      return {
        error: outcome.error,
        kind,
        name: theorem.name,
        proofValid: false,
        proved: false,
      };
    }
    const rec = outcome.value as {
      readonly proved?: unknown;
      readonly valid?: unknown;
    };
    return {
      kind,
      name: theorem.name,
      proofValid: rec.valid === true,
      proved: rec.proved === true,
    };
  });

/**
 * Verifies every theorem in `spec` using Lion's prover + trusted `proof/valid?`
 * kernel, and emits TypeScript code only when all theorems pass.
 */
export const verifyAndExtractSpec = (
  lion: Lion,
  spec: LionModuleSpec,
  specRelPath: string,
  repoRoot?: string
): Effect.Effect<ExtractionResult> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    const definitions = collectSpecDefinitions(
      spec,
      repoRoot,
      new Set([specRelPath])
    );

    const theorems: TheoremVerificationSummary[] = [];
    for (const theorem of spec.theorems) {
      theorems.push(yield* verifySingleTheorem(lion, db, definitions, theorem));
    }

    const allPassed =
      theorems.length > 0 && theorems.every((t) => t.proved && t.proofValid);
    if (!allPassed) {
      return {
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

    const code = emitModuleTs(spec, specRelPath, theorems);
    return {
      code,
      module: spec.module,
      ok: true,
      specPath: specRelPath,
      target: spec.target,
      theorems,
    };
  });

/** Discovers all `specs/*.lion.json` files in sorted order. */
export const listSpecFiles = (repoRoot: string): readonly string[] => {
  const dir = join(repoRoot, "specs");
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir)
    .filter((name) => name.endsWith(".lion.json"))
    .sort()
    .map((name) => join(dir, name));
};

const applyExtractedOutput = (
  repoRoot: string,
  target: string,
  code: string,
  checkOnly: boolean,
  drift: string[]
): void => {
  const targetAbs = join(repoRoot, target);
  if (!checkOnly) {
    writeFileSync(targetAbs, code, "utf8");
    return;
  }
  const existing = existsSync(targetAbs) ? readFileSync(targetAbs, "utf8") : "";
  if (existing !== code) {
    drift.push(target);
  }
};

/** Loads, verifies, and either checks or writes all `specs/*.lion.json` targets. */
export const runAllExtractions = (
  lion: Lion,
  repoRoot: string,
  checkOnly: boolean
): Effect.Effect<{
  readonly drift: readonly string[];
  readonly ok: boolean;
  readonly results: readonly ExtractionResult[];
}> =>
  Effect.gen(function* () {
    const results: ExtractionResult[] = [];
    const drift: string[] = [];

    for (const absPath of listSpecFiles(repoRoot)) {
      const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
      const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
      const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
      results.push(res);
      if (res.ok && res.code !== undefined) {
        applyExtractedOutput(repoRoot, spec.target, res.code, checkOnly, drift);
      }
    }

    return {
      drift,
      ok: results.every((r) => r.ok) && drift.length === 0,
      results,
    };
  });

/**
 * Verifies the 3-stage self-hosting bootstrap fixed point:
 * - Stage 1 (lion-compiler.ts, compiled from specs/lion-compiler.lion.json)
 *   recompiles specs/lion-compiler.lion.json -> Stage 2; asserts Stage 1 === Stage 2 byte-for-byte.
 * - Stage 1 compiles every spec in specs/*.lion.json identically to Stage 0 (extract-ts-core.ts).
 */
export const verifyBootstrapFixedPoint = (
  lion: Lion,
  repoRoot: string
): Effect.Effect<BootstrapReport> =>
  Effect.gen(function* () {
    const mismatchedSpecs: string[] = [];
    let theoremCount = 0;
    let selfFixedPoint = false;
    let stage1Bytes = 0;
    let stage2Bytes = 0;
    const files = listSpecFiles(repoRoot);

    for (const absPath of files) {
      const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
      const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
      const res = yield* verifyAndExtractSpec(lion, spec, relPath, repoRoot);
      if (!res.ok || res.code === undefined) {
        mismatchedSpecs.push(`${relPath} (verification failed)`);
        continue;
      }
      theoremCount += res.theorems.length;
      const stage0Code = formatTs(
        emitStage0Raw(spec, relPath, res.theorems),
        spec.target
      );
      if (res.code !== stage0Code) {
        mismatchedSpecs.push(relPath);
      }
      if (relPath === "specs/lion-compiler.lion.json") {
        const stage1OnDisk = readFileSync(join(repoRoot, spec.target), "utf8");
        stage1Bytes = Buffer.byteLength(stage1OnDisk, "utf8");
        stage2Bytes = Buffer.byteLength(res.code, "utf8");
        selfFixedPoint = stage1OnDisk === res.code;
      }
    }

    const allSpecsMatchStage0 = mismatchedSpecs.length === 0;
    return {
      allSpecsMatchStage0,
      mismatchedSpecs,
      ok: selfFixedPoint && allSpecsMatchStage0 && files.length > 0,
      selfFixedPoint,
      specCount: files.length,
      stage1Bytes,
      stage2Bytes,
      theoremCount,
    };
  });
