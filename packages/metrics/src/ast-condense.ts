/**
 * Offline Stitch-style top-down corpus-guided AST library condensation over
 * pure, unquoted Lion JSON sub-expressions.
 *
 * Strictly skips `quote` subtrees (never refactoring quoted data as code),
 * logic variables (`?x`), `set!`, `eval`, `define`, `lambda`, and stateful
 * database forms; gates every extracted abstraction with Lion's `analyze` +
 * `lint` and optional before/after behavioral equivalence evaluation.
 */
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { safeStdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";

const FORBIDDEN_HEADS = new Set([
  "assuming",
  "begin",
  "define",
  "eval",
  "fact",
  "find",
  "invariant",
  "lambda",
  "match",
  "query",
  "quote",
  "relation",
  "retract",
  "rule",
  "schema",
  "set!",
  "why",
]);

export interface ExtractedAbstraction {
  readonly body: readonly unknown[];
  readonly defineForm: readonly unknown[];
  readonly freeParamPenalty: number;
  readonly name: string;
  readonly netNodesSaved: number;
  readonly occurrences: number;
  readonly params: readonly string[];
  readonly verificationPassed: boolean;
}

export interface CondenseCorpusOptions {
  readonly helperPrefix?: string;
  readonly maxAbstractions?: number;
  readonly minOccurrences?: number;
  readonly sampleBindings?: Readonly<Record<string, unknown>>;
  readonly verifyEquivalence?: boolean;
}

export interface CondenseCorpusResult {
  readonly abstractions: readonly ExtractedAbstraction[];
  readonly condensedCorpus: readonly unknown[];
  readonly nodesAfter: number;
  readonly nodesBefore: number;
}

const isLogicVariable = (value: unknown): boolean =>
  typeof value === "string" && value.startsWith("?");

const isPureCallSubtree = (node: unknown): node is readonly unknown[] => {
  if (!Array.isArray(node) || node.length < 2) {
    return false;
  }
  const head = node[0];
  if (typeof head !== "string" || FORBIDDEN_HEADS.has(head)) {
    return false;
  }
  if (isLogicVariable(head)) {
    return false;
  }
  return containsNoImpureOrQuoted(node);
};

const containsNoImpureOrQuoted = (node: unknown): boolean => {
  if (isLogicVariable(node)) {
    return false;
  }
  if (Array.isArray(node)) {
    if (
      node.length > 0 &&
      typeof node[0] === "string" &&
      FORBIDDEN_HEADS.has(node[0])
    ) {
      return false;
    }
    return node.every((child) => containsNoImpureOrQuoted(child));
  }
  if (node !== null && typeof node === "object") {
    return Object.values(node).every((v) => containsNoImpureOrQuoted(v));
  }
  return true;
};

const countAstNodes = (node: unknown): number => {
  if (Array.isArray(node)) {
    let sum = 1;
    for (const c of node) {
      sum += countAstNodes(c);
    }
    return sum;
  }
  if (node !== null && typeof node === "object") {
    let sum = 1;
    for (const v of Object.values(node)) {
      sum += countAstNodes(v);
    }
    return sum;
  }
  return 1;
};

interface TemplateSpec {
  readonly body: readonly unknown[];
  readonly params: readonly string[];
  readonly templateKey: string;
}

/**
 * Extracts single-hole and exact-subtree parameterized templates from a pure
 * call expression (Stitch-style top-down abstraction candidates).
 */
const templatesOf = (expr: readonly unknown[]): readonly TemplateSpec[] => {
  const out: TemplateSpec[] = [];
  // 0-parameter (exact recurring pure call)
  out.push({
    body: expr,
    params: [],
    templateKey: JSON.stringify({ body: expr, params: [] }),
  });

  // 1-parameter abstractions: abstract any single top-level argument position
  for (let i = 1; i < expr.length; i += 1) {
    const body = [...expr];
    body[i] = "p0";
    out.push({
      body,
      params: ["p0"],
      templateKey: JSON.stringify({ body, params: ["p0"] }),
    });
  }

  // 1-parameter nested abstractions: abstract a single nested leaf inside one argument
  for (let i = 1; i < expr.length; i += 1) {
    const arg = expr[i];
    if (!Array.isArray(arg) || arg.length < 2) {
      continue;
    }
    for (let j = 1; j < arg.length; j += 1) {
      const inner = [...arg];
      inner[j] = "p0";
      const body = [...expr];
      body[i] = inner;
      out.push({
        body,
        params: ["p0"],
        templateKey: JSON.stringify({ body, params: ["p0"] }),
      });
    }
  }
  return out;
};

/** Attempts to match a pure call against a parameterized template, returning bound arguments. */
const matchTemplate = (
  expr: unknown,
  body: unknown,
  params: readonly string[]
): readonly unknown[] | null => {
  const bindings = new Map<string, unknown>();
  const matchRec = (e: unknown, b: unknown): boolean => {
    if (typeof b === "string" && params.includes(b)) {
      const prev = bindings.get(b);
      if (prev === undefined) {
        bindings.set(b, e);
        return true;
      }
      return JSON.stringify(prev) === JSON.stringify(e);
    }
    if (Array.isArray(b)) {
      if (!Array.isArray(e) || e.length !== b.length) {
        return false;
      }
      for (let i = 0; i < b.length; i += 1) {
        if (!matchRec(e[i], b[i])) {
          return false;
        }
      }
      return true;
    }
    return JSON.stringify(e) === JSON.stringify(b);
  };
  if (!matchRec(expr, body)) {
    return null;
  }
  return params.map((p) => bindings.get(p));
};

/** Rewrites all pure unquoted occurrences matching `template` into `[helperName, ...args]`. */
const rewriteCorpusExpr = (
  expr: unknown,
  helperName: string,
  template: TemplateSpec
): { readonly expr: unknown; readonly replacements: number } => {
  // Never descend into quoted data or forbidden special forms!
  if (
    Array.isArray(expr) &&
    expr.length > 0 &&
    typeof expr[0] === "string" &&
    (expr[0] === "quote" || expr[0] === "set!" || expr[0] === "eval")
  ) {
    return { expr, replacements: 0 };
  }
  if (isPureCallSubtree(expr)) {
    const bound = matchTemplate(expr, template.body, template.params);
    if (bound !== null) {
      return { expr: [helperName, ...bound], replacements: 1 };
    }
  }
  if (Array.isArray(expr)) {
    let replacements = 0;
    const next = expr.map((child) => {
      const res = rewriteCorpusExpr(child, helperName, template);
      replacements += res.replacements;
      return res.expr;
    });
    return { expr: next, replacements };
  }
  if (expr !== null && typeof expr === "object") {
    let replacements = 0;
    const next: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(expr)) {
      const res = rewriteCorpusExpr(v, helperName, template);
      replacements += res.replacements;
      next[k] = res.expr;
    }
    return { expr: next, replacements };
  }
  return { expr, replacements: 0 };
};

const collectPureSubtrees = (
  expr: unknown,
  out: (readonly unknown[])[]
): void => {
  if (
    Array.isArray(expr) &&
    expr.length > 0 &&
    typeof expr[0] === "string" &&
    (expr[0] === "quote" || expr[0] === "set!" || expr[0] === "eval")
  ) {
    return;
  }
  if (isPureCallSubtree(expr)) {
    out.push(expr);
  }
  if (Array.isArray(expr)) {
    for (const child of expr) {
      collectPureSubtrees(child, out);
    }
  } else if (expr !== null && typeof expr === "object") {
    for (const value of Object.values(expr)) {
      collectPureSubtrees(value, out);
    }
  }
};

interface RankedTemplateCandidate {
  readonly entry: { readonly count: number; readonly spec: TemplateSpec };
  readonly freeParamPenalty: number;
  readonly netNodesSaved: number;
  readonly utility: number;
}

const collectRankedTemplates = (
  working: readonly unknown[],
  minOccurrences: number
): readonly RankedTemplateCandidate[] => {
  const subtrees: (readonly unknown[])[] = [];
  for (const expr of working) {
    collectPureSubtrees(expr, subtrees);
  }
  const candidateMap = new Map<
    string,
    { count: number; readonly spec: TemplateSpec }
  >();
  for (const sub of subtrees) {
    if (countAstNodes(sub) < 4) {
      continue;
    }
    for (const spec of templatesOf(sub)) {
      const entry = candidateMap.get(spec.templateKey);
      if (entry === undefined) {
        candidateMap.set(spec.templateKey, { count: 1, spec });
      } else {
        entry.count += 1;
      }
    }
  }
  return [...candidateMap.values()]
    .filter((entry) => entry.count >= minOccurrences)
    .map((entry) => {
      const bodyNodes = countAstNodes(entry.spec.body);
      const callNodes = 2 + entry.spec.params.length;
      const defOverhead = 4 + entry.spec.params.length + bodyNodes;
      const freeParamPenalty = entry.spec.params.length * 0.5;
      const netNodesSaved = entry.count * (bodyNodes - callNodes) - defOverhead;
      return {
        entry,
        freeParamPenalty,
        netNodesSaved,
        utility: netNodesSaved - freeParamPenalty,
      };
    })
    .filter((item) => item.netNodesSaved > 0)
    .sort(
      (a, b) =>
        b.utility - a.utility ||
        a.entry.spec.templateKey.localeCompare(b.entry.spec.templateKey)
    );
};

const verifyAndAcceptCandidate = (params: {
  readonly abstractions: readonly ExtractedAbstraction[];
  readonly corpus: readonly unknown[];
  readonly envWithHelpers: Readonly<Record<string, unknown>>;
  readonly helperName: string;
  readonly minOccurrences: number;
  readonly pick: RankedTemplateCandidate;
  readonly verifyEquivalence: boolean;
  readonly working: readonly unknown[];
}): Effect.Effect<
  {
    readonly abstraction: ExtractedAbstraction;
    readonly nextCorpus: unknown[];
  } | null,
  never
> =>
  Effect.gen(function* () {
    const defineForm: readonly unknown[] = [
      "define",
      params.helperName,
      [
        "lambda",
        [...params.pick.entry.spec.params],
        params.pick.entry.spec.body,
      ],
    ];
    const rewritten = params.working.map((expr) =>
      rewriteCorpusExpr(expr, params.helperName, params.pick.entry.spec)
    );
    const totalReplacements = rewritten.reduce(
      (acc, r) => acc + r.replacements,
      0
    );
    if (totalReplacements < params.minOccurrences) {
      return null;
    }

    const nextCorpus = rewritten.map((r) => r.expr);
    const fullProgram = [
      "begin",
      ...params.abstractions.map((a) => a.defineForm),
      defineForm,
      ["array/make", ...nextCorpus],
    ];

    const diags = flattenAnalysis(
      analyze(
        fullProgram as unknown as LionExpressionType,
        params.envWithHelpers
      )
    ).filter(
      (node) => node.diagnostic !== undefined || node.warning !== undefined
    );
    const lintWarnings = yield* lint(fullProgram, []);
    if (diags.length > 0 || lintWarnings.length > 0) {
      return null;
    }

    if (params.verifyEquivalence) {
      const origProgram = ["begin", ["array/make", ...params.corpus]];
      const origOut = yield* Effect.exit(
        run(origProgram, params.envWithHelpers)
      );
      const nextOut = yield* Effect.exit(
        run(fullProgram, params.envWithHelpers)
      );
      if (
        origOut._tag === "Failure" ||
        nextOut._tag === "Failure" ||
        JSON.stringify(origOut.value) !== JSON.stringify(nextOut.value)
      ) {
        return null;
      }
    }

    return {
      abstraction: {
        body: params.pick.entry.spec.body,
        defineForm,
        freeParamPenalty: params.pick.freeParamPenalty,
        name: params.helperName,
        netNodesSaved: params.pick.netNodesSaved,
        occurrences: totalReplacements,
        params: params.pick.entry.spec.params,
        verificationPassed: true,
      },
      nextCorpus,
    };
  });

/**
 * Condenses recurring pure, unquoted sub-expressions across a corpus of Lion
 * JSON ASTs into reusable `["define", name, ["lambda", params, body]]`
 * definitions, gating each extraction with `analyze`, `lint`, and optional
 * behavioral equivalence evaluation.
 */
export const condenseLionCorpus = (
  corpus: readonly unknown[],
  options: CondenseCorpusOptions = {}
): Effect.Effect<CondenseCorpusResult, never> =>
  Effect.gen(function* () {
    const helperPrefix = options.helperPrefix ?? "condensed_fn_";
    const maxAbstractions = options.maxAbstractions ?? 3;
    const minOccurrences = options.minOccurrences ?? 2;
    const verifyEquivalence = options.verifyEquivalence ?? true;
    const sampleBindings = options.sampleBindings ?? {};

    const nodesBefore = corpus.reduce<number>(
      (acc, expr) => acc + countAstNodes(expr),
      0
    );
    let working: unknown[] = [...corpus];
    const abstractions: ExtractedAbstraction[] = [];
    const envWithHelpers: Record<string, unknown> = {
      ...safeStdlib,
      ...sampleBindings,
    };

    for (let step = 0; step < maxAbstractions; step += 1) {
      const ranked = collectRankedTemplates(working, minOccurrences);
      const helperName = `${helperPrefix}${step + 1}`;
      let accepted = false;
      for (const pick of ranked) {
        const result = yield* verifyAndAcceptCandidate({
          abstractions,
          corpus,
          envWithHelpers,
          helperName,
          minOccurrences,
          pick,
          verifyEquivalence,
          working,
        });
        if (result !== null) {
          abstractions.push(result.abstraction);
          working = result.nextCorpus;
          accepted = true;
          break;
        }
      }
      if (!accepted) {
        break;
      }
    }

    const nodesAfter =
      abstractions.reduce((acc, a) => acc + countAstNodes(a.defineForm), 0) +
      working.reduce<number>((acc, expr) => acc + countAstNodes(expr), 0);

    return {
      abstractions,
      condensedCorpus: working,
      nodesAfter,
      nodesBefore,
    };
  });
