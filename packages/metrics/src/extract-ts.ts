/**
 * Verified Lion -> TypeScript Extractor (`bun run extract`).
 *
 * Reads declarative Lion module specifications (`specs/*.lion.json`), loads any
 * cross-spec dependencies (`fromSpec`) into the Lion environment, verifies
 * every declared theorem inside Lion (`proof/prove`, `proof/invariant`,
 * `proof/calc`) and checks every returned certificate with Lion's trusted proof
 * kernel (`proof/valid?`), then compiles the verified functions into strict,
 * zero-I/O TypeScript deterministically in-process via Lion's self-hosted
 * compiler (`lion-compiler.ts`).
 *
 * Extraction fails whenever any theorem fails to prove or fails `proof/valid?`,
 * or when a `verified-kernel` spec lacks theorems or contains `runtimeOnly` code.
 */
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { Effect } from "effect";
import ts from "typescript";
import { measureSource } from "./code.ts";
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
  readonly diagnostics?: readonly string[];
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

const CORE_COMPLEXITY_CEILING = 14;

const INVALID_OPERATOR_HINTS: Readonly<Record<string, string>> = {
  "!": 'use ["not", x]',
  "!=": 'use ["not", ["=", a, b]]',
  "!==": 'use ["not", ["=", a, b]]',
  "&&": 'use ["and", ...]',
  "==": 'use ["=", a, b]',
  "===": 'use ["=", a, b]',
  "||": 'use ["or", ...]',
};

const walkSpecExpr = (expr: unknown, where: string, errors: string[]): void => {
  if (!Array.isArray(expr) || expr.length === 0) {
    return;
  }
  const head = expr[0];
  if (head === "quote" || head === "regex") {
    return;
  }
  if (typeof head === "string" && Object.hasOwn(INVALID_OPERATOR_HINTS, head)) {
    errors.push(
      `${where}: invalid Lion spec operator "${head}" (${INVALID_OPERATOR_HINTS[head]})`
    );
  }
  for (let i = 1; i < expr.length; i += 1) {
    walkSpecExpr(expr[i], where, errors);
  }
};

/** Validates spec expressions for disallowed operator heads before compiling TypeScript. */
export const validateSpecExpressions = (
  spec: LionModuleSpec
): readonly string[] => {
  const errors: string[] = [];
  for (const fn of spec.functions) {
    walkSpecExpr(fn.body, `function ${fn.name}`, errors);
  }
  for (const c of spec.constants ?? []) {
    walkSpecExpr(c.value, `constant ${c.name}`, errors);
  }
  for (const cls of spec.classes ?? []) {
    for (const m of cls.methods ?? []) {
      walkSpecExpr(m.body, `method ${cls.name}.${m.name}`, errors);
    }
  }
  return errors;
};

/** Parses emitted TypeScript and returns syntax diagnostics so broken code is never written. */
export const validateEmittedTypeScript = (
  code: string,
  target: string
): readonly string[] => {
  const sf = ts.createSourceFile(
    target,
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  ) as ts.SourceFile & { readonly parseDiagnostics?: readonly ts.Diagnostic[] };
  const parseDiags = sf.parseDiagnostics ?? [];
  return parseDiags.map((d) => {
    const pos =
      d.start === undefined
        ? ""
        : `:${sf.getLineAndCharacterOfPosition(d.start).line + 1}`;
    const msg = ts.flattenDiagnosticMessageText(d.messageText, " ");
    return `${target}${pos}: syntax error: ${msg}`;
  });
};

const checkCoreComplexityCeiling = (
  code: string,
  target: string
): readonly string[] => {
  if (!target.startsWith("packages/core/src/")) {
    return [];
  }
  const metrics = measureSource(target, code);
  if (metrics.worst.cyclomatic > CORE_COMPLEXITY_CEILING) {
    return [
      `${target}: function "${metrics.worst.name}" has cyclomatic complexity ${metrics.worst.cyclomatic} (ceiling ${CORE_COMPLEXITY_CEILING})`,
    ];
  }
  return [];
};

const normalizeTrailingNewline = (raw: string): string =>
  raw.endsWith("\n") ? raw : `${raw}\n`;

/** Emits a complete TypeScript module deterministically in-process using Lion's self-hosted compiler. */
export const emitModuleTs = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[]
): string =>
  normalizeTrailingNewline(
    emitSelfHostedRaw(
      spec as unknown as Record<string, unknown>,
      specRelPath,
      theorems as unknown as readonly Record<string, unknown>[]
    )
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

const specTierOf = (
  spec: LionModuleSpec
): "verified-kernel" | "compiled-module" => {
  const tier = (spec as { readonly tier?: unknown }).tier;
  if (tier === "verified-kernel" || tier === "compiled-module") {
    return tier;
  }
  return spec.functions.some((fn) => fn.runtimeOnly === true)
    ? "compiled-module"
    : "verified-kernel";
};

/**
 * Verifies every theorem in `spec` using Lion's prover + trusted `proof/valid?`
 * kernel, and emits TypeScript code only when all declared theorems pass.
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

    const tier = specTierOf(spec);
    const hasRuntimeOnly = spec.functions.some((fn) => fn.runtimeOnly === true);
    const theoremRequirementMet =
      tier === "compiled-module"
        ? theorems.every((t) => t.proved && t.proofValid)
        : !hasRuntimeOnly &&
          theorems.length > 0 &&
          theorems.every((t) => t.proved && t.proofValid);

    if (!theoremRequirementMet) {
      return {
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

    const specErrors = validateSpecExpressions(spec);
    if (specErrors.length > 0) {
      return {
        diagnostics: specErrors,
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

    const code = emitModuleTs(spec, specRelPath, theorems);
    const syntaxErrors = validateEmittedTypeScript(code, spec.target);
    const complexityErrors =
      syntaxErrors.length === 0
        ? checkCoreComplexityCeiling(code, spec.target)
        : [];
    const diagnostics = [...syntaxErrors, ...complexityErrors];
    if (diagnostics.length > 0) {
      return {
        diagnostics,
        module: spec.module,
        ok: false,
        specPath: specRelPath,
        target: spec.target,
        theorems,
      };
    }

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

const COMPILER_FILES = new Set([
  "specs/lion-compiler.lion.json",
  "packages/metrics/src/lion-compiler.ts",
  "packages/metrics/src/extract-ts-core.ts",
  "packages/metrics/src/extract-ts.ts",
]);

const gitChangedFiles = (repoRoot: string): Set<string> => {
  const gitOut = (args: readonly string[]): string[] => {
    try {
      return execFileSync("git", args, { cwd: repoRoot, encoding: "utf8" })
        .split("\n")
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
    } catch {
      return [];
    }
  };
  return new Set([
    ...gitOut(["diff", "--name-only", "HEAD"]),
    ...gitOut(["diff", "--cached", "--name-only"]),
    ...gitOut(["ls-files", "--others", "--exclude-standard"]),
  ]);
};

const indexSpecGraph = (repoRoot: string, allSpecs: readonly string[]) => {
  const targetToSpec = new Map<string, string>();
  const dependents = new Map<string, string[]>();
  for (const absPath of allSpecs) {
    const relPath = relative(repoRoot, absPath).replaceAll("\\", "/");
    const spec = JSON.parse(readFileSync(absPath, "utf8")) as LionModuleSpec;
    targetToSpec.set(spec.target, relPath);
    for (const imp of spec.imports ?? []) {
      if (imp.fromSpec !== undefined) {
        const list = dependents.get(imp.fromSpec) ?? [];
        list.push(relPath);
        dependents.set(imp.fromSpec, list);
      }
    }
  }
  return { dependents, targetToSpec };
};

/**
 * Lists `specs/*.lion.json` files affected by working-tree changes (including
 * staged, unstaged, untracked changes, generated targets edited directly, and
 * transitive `fromSpec` dependents). If the compiler spec changed, returns all specs.
 */
export const listChangedSpecFiles = (repoRoot: string): readonly string[] => {
  const allSpecs = listSpecFiles(repoRoot);
  const changedFiles = gitChangedFiles(repoRoot);
  if ([...changedFiles].some((f) => COMPILER_FILES.has(f))) {
    return allSpecs;
  }

  const { dependents, targetToSpec } = indexSpecGraph(repoRoot, allSpecs);
  const queue: string[] = [];
  const selected = new Set<string>();
  const add = (relSpec: string) => {
    if (!selected.has(relSpec)) {
      selected.add(relSpec);
      queue.push(relSpec);
    }
  };

  for (const file of changedFiles) {
    if (file.startsWith("specs/") && file.endsWith(".lion.json")) {
      add(file);
    }
    const specForTarget = targetToSpec.get(file);
    if (specForTarget !== undefined) {
      add(specForTarget);
    }
  }

  while (queue.length > 0) {
    const current = queue.shift();
    for (const dep of current === undefined
      ? []
      : (dependents.get(current) ?? [])) {
      add(dep);
    }
  }

  return allSpecs.filter((abs) =>
    selected.has(relative(repoRoot, abs).replaceAll("\\", "/"))
  );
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
    const tmpAbs = `${targetAbs}.tmp.${process.pid}`;
    writeFileSync(tmpAbs, code, "utf8");
    renameSync(tmpAbs, targetAbs);
    return;
  }
  const existing = existsSync(targetAbs) ? readFileSync(targetAbs, "utf8") : "";
  if (existing !== code) {
    drift.push(target);
  }
};

/** Loads, verifies, and either checks or writes the selected (or all) `specs/*.lion.json` targets. */
export const runAllExtractions = (
  lion: Lion,
  repoRoot: string,
  checkOnly: boolean,
  specFiles?: readonly string[]
): Effect.Effect<{
  readonly drift: readonly string[];
  readonly ok: boolean;
  readonly results: readonly ExtractionResult[];
}> =>
  Effect.gen(function* () {
    const results: ExtractionResult[] = [];
    const drift: string[] = [];
    const files = specFiles ?? listSpecFiles(repoRoot);

    for (const absPath of files) {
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
      const stage0Code = normalizeTrailingNewline(
        emitStage0Raw(spec, relPath, res.theorems)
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
