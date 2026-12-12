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
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import ts from "typescript";
import { measureSource } from "./code.ts";
import { checkSpecStubFalsifiability } from "./extract-falsifiability.ts";
import {
  collectSpecGroundingSymbols,
  hasSyntacticReflexiveTautology,
  specTheoremCallsAnySymbol,
} from "./extract-grounding.ts";
import { definitionsForSpec, specTierOf } from "./extract-ts-barrel.ts";
import {
  emitModuleRaw as emitStage0Raw,
  type LionModuleSpec,
  type LionParamSpec,
  type LionTheoremSpec,
  type TheoremVerificationSummary,
} from "./extract-ts-core.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";
import { emitModuleRaw as emitSelfHostedRaw } from "./lion-compiler.ts";
import { type ArityRange, validateSpecAst } from "./spec-grammar-rules.ts";

export interface ExtractionResult {
  readonly code?: string;
  readonly diagnostics?: readonly string[];
  readonly module: string;
  readonly ok: boolean;
  readonly specPath: string;
  readonly target: string;
  readonly theorems: readonly TheoremVerificationSummary[];
}

const CORE_COMPLEXITY_CEILING = 14;
const IMPORT_ALIAS_SPLIT_REGEX = /\s+as\s+/;

const paramArity = (params: readonly LionParamSpec[]): ArityRange => {
  let min = 0;
  let max = 0;
  for (let i = 0; i < params.length; i += 1) {
    const param = params[i];
    if (param === undefined) {
      continue;
    }
    const name = param[0];
    if (name.startsWith("...")) {
      max = Number.POSITIVE_INFINITY;
      continue;
    }
    if (Number.isFinite(max)) {
      max += 1;
    }
    if (!name.endsWith("?") && param.length < 3) {
      min = i + 1;
    }
  }
  return [min, max];
};

const collectFunctionArities = (
  spec: LionModuleSpec,
  repoRoot?: string
): ReadonlyMap<string, ArityRange> => {
  const arities = new Map<string, ArityRange>();
  for (const fn of spec.functions ?? []) {
    arities.set(fn.name, paramArity(fn.params));
  }
  if (repoRoot === undefined) {
    return arities;
  }
  for (const imp of spec.imports ?? []) {
    if (imp.fromSpec === undefined) {
      continue;
    }
    const depAbs = join(repoRoot, imp.fromSpec);
    if (!existsSync(depAbs)) {
      continue;
    }
    const depSpec = JSON.parse(readFileSync(depAbs, "utf8")) as LionModuleSpec;
    const depFns = new Map(depSpec.functions.map((fn) => [fn.name, fn]));
    for (const rawName of imp.names ?? []) {
      const parts = rawName.split(IMPORT_ALIAS_SPLIT_REGEX);
      const sourceName = (parts[0] ?? "").trim();
      const localName = (parts[1] ?? sourceName).trim();
      const depFn = depFns.get(sourceName);
      if (depFn !== undefined && !arities.has(localName)) {
        arities.set(localName, paramArity(depFn.params));
      }
    }
  }
  return arities;
};

/** Validates spec schema keys and expressions via Lion-extracted `validateSpecAst` before compiling TypeScript. */
export const validateSpecExpressions = (
  spec: LionModuleSpec,
  repoRoot?: string
): readonly string[] =>
  validateSpecAst(spec, collectFunctionArities(spec, repoRoot));

const isPropertyOrMemberName = (node: ts.Identifier): boolean => {
  const parent = node.parent;
  if (parent === undefined) {
    return false;
  }
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node) ||
    (ts.isPropertyDeclaration(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isMethodSignature(parent) && parent.name === node) ||
    (ts.isGetAccessorDeclaration(parent) && parent.name === node) ||
    (ts.isSetAccessorDeclaration(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node)
  );
};

const findStrictModeAsyncYieldErrors = (
  sf: ts.SourceFile,
  target: string
): readonly string[] => {
  const errors: string[] = [];
  const visit = (
    node: ts.Node,
    inGenerator: boolean,
    inAsync: boolean,
    inFunction: boolean
  ) => {
    if (ts.isFunctionLike(node)) {
      const nextGen =
        "asteriskToken" in node && node.asteriskToken !== undefined;
      const nextAsync =
        ts
          .getModifiers(node as ts.HasModifiers)
          ?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword) ?? false;
      ts.forEachChild(node, (child) => visit(child, nextGen, nextAsync, true));
      return;
    }
    if (
      !inGenerator &&
      (ts.isYieldExpression(node) ||
        (ts.isIdentifier(node) &&
          node.text === "yield" &&
          !isPropertyOrMemberName(node)))
    ) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      errors.push(
        `${target}:${line}: strict-mode error: "yield" cannot be used outside a generator function`
      );
    } else if (inFunction && !inAsync && ts.isAwaitExpression(node)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      errors.push(
        `${target}:${line}: strict-mode error: "await" cannot be used outside an async function`
      );
    }
    ts.forEachChild(node, (child) =>
      visit(child, inGenerator, inAsync, inFunction)
    );
  };
  visit(sf, false, false, false);
  return errors;
};

interface BunTranspilerCtor {
  new (options: {
    readonly loader: "ts";
  }): {
    readonly transformSync: (source: string) => string;
  };
}

/** Runs `Bun.Transpiler.transformSync` when executing under Bun to catch strict-mode transpile errors. */
const transpileCheckBun = (code: string, target: string): readonly string[] => {
  const bunRuntime = (
    globalThis as {
      readonly Bun?: { readonly Transpiler?: BunTranspilerCtor };
    }
  ).Bun;
  const Transpiler = bunRuntime?.Transpiler;
  if (typeof Transpiler !== "function") {
    return [];
  }
  try {
    const transpiler = new Transpiler({ loader: "ts" });
    transpiler.transformSync(code);
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [`${target}: transpile error: ${message}`];
  }
};

/** Parses and transpiles emitted TypeScript, returning syntax/strict-mode diagnostics so broken code is never written. */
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
  const parseDiags = (sf.parseDiagnostics ?? []).map((d) => {
    const pos =
      d.start === undefined
        ? ""
        : `:${sf.getLineAndCharacterOfPosition(d.start).line + 1}`;
    const msg = ts.flattenDiagnosticMessageText(d.messageText, " ");
    return `${target}${pos}: syntax error: ${msg}`;
  });
  if (parseDiags.length > 0) {
    return parseDiags;
  }
  const strictDiags = findStrictModeAsyncYieldErrors(sf, target);
  if (strictDiags.length > 0) {
    return strictDiags;
  }
  return transpileCheckBun(code, target);
};

export const checkCoreComplexityCeiling = (
  code: string,
  target: string
): readonly string[] => {
  if (!target.startsWith("packages/core/src/")) {
    return [];
  }
  const metrics = measureSource(target, code);
  if (metrics.worst.cyclomatic > CORE_COMPLEXITY_CEILING) {
    return [
      `${target}: function "${metrics.worst.name}" has cyclomatic complexity ${metrics.worst.cyclomatic} (ceiling ${CORE_COMPLEXITY_CEILING}) — hint: flatten cond string-equality clauses so lion-compiler emits an O(1) lookup table, or split into smaller helpers`,
    ];
  }
  return [];
};

/** Ensures emitted TypeScript ends with a single trailing newline. */
export const normalizeTrailingNewline = (raw: string): string =>
  raw.endsWith("\n") ? raw : `${raw}\n`;

const firstDiffLine = (a: string, b: string): number => {
  const aLines = a.split("\n");
  const bLines = b.split("\n");
  const len = Math.max(aLines.length, bLines.length);
  for (let i = 0; i < len; i += 1) {
    if (aLines[i] !== bLines[i]) {
      return i + 1;
    }
  }
  return 1;
};

const checkStage0Parity = (
  spec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[],
  stage1Code: string
): readonly string[] => {
  if (specRelPath === "specs/lion-compiler.lion.json") {
    return [];
  }
  try {
    const stage0Code = normalizeTrailingNewline(
      emitStage0Raw(spec, specRelPath, theorems)
    );
    if (stage0Code !== stage1Code) {
      const line = firstDiffLine(stage1Code, stage0Code);
      return [
        `${spec.target}:${line}: Stage-0 parity mismatch (Stage-0/Stage-1 compiler output mismatch for ${specRelPath}; run \`bun run extract --bootstrap\` to inspect)`,
      ];
    }
    return [];
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [`${spec.target}: Stage-0 parity error: ${message}`];
  }
};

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
      proveExpr = ["proof/prove", theorem.spec];
    } else {
      proveExpr = ["proof/calc", theorem.spec];
    }

    const program = [
      "begin",
      ...definitions,
      ["define", "__thm_res", proveExpr],
      {
        proved: ["object/get", "__thm_res", "proved"],
        trivial: ["object/get", "__thm_res", "trivial", false],
        vacuous: ["object/get", "__thm_res", "vacuous", false],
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
      readonly trivial?: unknown;
      readonly vacuous?: unknown;
      readonly valid?: unknown;
    };
    return {
      kind,
      name: theorem.name,
      proofValid: rec.valid === true,
      proved: rec.proved === true,
      ...(rec.trivial === true ? { trivial: true } : {}),
      ...(rec.vacuous === true ? { vacuous: true } : {}),
    };
  });

const normalizeSpec = (spec: LionModuleSpec): LionModuleSpec => ({
  ...spec,
  functions: spec.functions ?? [],
  theorems: spec.theorems ?? [],
});

const emitVerifiedCode = (
  normalizedSpec: LionModuleSpec,
  specRelPath: string,
  theorems: readonly TheoremVerificationSummary[],
  useStage0: boolean
): { readonly code?: string; readonly error?: string } => {
  try {
    return {
      code: useStage0
        ? normalizeTrailingNewline(
            emitStage0Raw(normalizedSpec, specRelPath, theorems)
          )
        : emitModuleTs(normalizedSpec, specRelPath, theorems),
    };
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

const collectDependencyDefinitions = (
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
  return defs;
};

const checkConstantStubFalsifiability = (
  lion: Lion,
  spec: LionModuleSpec,
  specRelPath: string,
  repoRoot: string | undefined
): Effect.Effect<readonly string[]> =>
  checkSpecStubFalsifiability(
    lion,
    spec,
    specRelPath,
    collectDependencyDefinitions(spec, repoRoot, new Set([specRelPath]))
  );

const collectTheoremRequirementDiagnostics = (
  tier: string,
  spec: LionModuleSpec,
  hasRuntimeOnly: boolean,
  theorems: readonly TheoremVerificationSummary[]
): readonly string[] => {
  const reasons: string[] = [];
  if (tier !== "compiled-module" && theorems.length === 0) {
    reasons.push(
      `tier "${tier}" requires at least one verified theorem (set "tier": "compiled-module" for non-kernel modules)`
    );
  }
  if (tier !== "compiled-module" && hasRuntimeOnly) {
    reasons.push(
      `tier "${tier}" cannot contain runtimeOnly functions (set "tier": "compiled-module" or remove runtimeOnly)`
    );
  }
  const { consts, fns } = collectSpecGroundingSymbols(spec);
  for (let i = 0; i < theorems.length; i += 1) {
    const thm = theorems[i] as TheoremVerificationSummary;
    const rawThm = spec.theorems[i];
    const expr = rawThm?.goal ?? rawThm?.spec;
    if (thm.vacuous === true) {
      reasons.push(`theorem "${thm.name}" is vacuous (vacuous=true)`);
    } else if (thm.trivial === true) {
      reasons.push(
        `theorem "${thm.name}" is a trivial tautology (trivial=true)`
      );
    } else if (!(thm.proved && thm.proofValid)) {
      reasons.push(
        `theorem "${thm.name}" failed (proved=${String(thm.proved)}, proof/valid?=${String(thm.proofValid)})`
      );
    }
    if (
      tier !== "compiled-module" &&
      expr !== undefined &&
      !specTheoremCallsAnySymbol(expr, fns, consts)
    ) {
      reasons.push(
        `theorem "${thm.name}" does not invoke any spec/imported function in call position or reference a spec constant`
      );
    }
    if (expr !== undefined && hasSyntacticReflexiveTautology(expr)) {
      reasons.push(
        `theorem "${thm.name}" asserts a syntactic reflexive tautology (X = X)`
      );
    }
  }
  return reasons;
};

/**
 * Verifies every theorem in `spec` using Lion's prover + trusted `proof/valid?`
 * kernel, and emits TypeScript code only when all declared theorems pass.
 */
export const verifyAndExtractSpec = (
  lion: Lion,
  spec: LionModuleSpec,
  specRelPath: string,
  repoRoot?: string,
  options?: { readonly useStage0?: boolean }
): Effect.Effect<ExtractionResult> =>
  Effect.gen(function* () {
    const normalizedSpec = normalizeSpec(spec);
    const specErrors = validateSpecExpressions(normalizedSpec, repoRoot);
    if (specErrors.length > 0) {
      return {
        diagnostics: specErrors,
        module: normalizedSpec.module,
        ok: false,
        specPath: specRelPath,
        target: normalizedSpec.target,
        theorems: [],
      };
    }

    const db = newDatabase(lion);
    const definitions = collectSpecDefinitions(
      normalizedSpec,
      repoRoot,
      new Set([specRelPath])
    );

    const theorems: TheoremVerificationSummary[] = [];
    for (const theorem of normalizedSpec.theorems) {
      theorems.push(yield* verifySingleTheorem(lion, db, definitions, theorem));
    }

    const tier = specTierOf(normalizedSpec);
    const hasRuntimeOnly = normalizedSpec.functions.some(
      (fn) => fn.runtimeOnly === true
    );
    const requirementErrors = [
      ...collectTheoremRequirementDiagnostics(
        tier,
        normalizedSpec,
        hasRuntimeOnly,
        theorems
      ),
      ...(tier === "compiled-module"
        ? []
        : yield* checkConstantStubFalsifiability(
            lion,
            normalizedSpec,
            specRelPath,
            repoRoot
          )),
    ];

    if (requirementErrors.length > 0) {
      return {
        diagnostics: requirementErrors,
        module: normalizedSpec.module,
        ok: false,
        specPath: specRelPath,
        target: normalizedSpec.target,
        theorems,
      };
    }

    const emitted = emitVerifiedCode(
      normalizedSpec,
      specRelPath,
      theorems,
      options?.useStage0 === true
    );
    if (emitted.code === undefined) {
      return {
        diagnostics: [
          `${normalizedSpec.target}: compiler error: ${emitted.error ?? "unknown"}`,
        ],
        module: normalizedSpec.module,
        ok: false,
        specPath: specRelPath,
        target: normalizedSpec.target,
        theorems,
      };
    }
    const code = emitted.code;
    const syntaxErrors = validateEmittedTypeScript(code, normalizedSpec.target);
    const complexityErrors =
      syntaxErrors.length === 0
        ? checkCoreComplexityCeiling(code, normalizedSpec.target)
        : [];
    const parityErrors =
      syntaxErrors.length === 0 && options?.useStage0 !== true
        ? checkStage0Parity(normalizedSpec, specRelPath, theorems, code)
        : [];
    const diagnostics = [...parityErrors, ...syntaxErrors, ...complexityErrors];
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
