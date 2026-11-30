/**
 * Terminating directed term rewriting (`proof/simp`) with kernel-verifiable
 * step-by-step rewrite certificates (`kind: "rewrite"` and `kind: "rewrite-eq"`).
 *
 * Rules are `[lhs, rhs]` JSON term patterns where strings starting with `"?"`
 * are pattern variables. Every step records `{ rule, path, bindings }` so the
 * small proof kernel (`checkRewriteCertificate`) can independently replay and
 * verify the exact transformation without searching.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { isPlainObject, sameValue, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

const DEFAULT_MAX_STEPS = 256;
const MAX_ALLOWED_STEPS = 4096;

export interface RewriteStep {
  readonly bindings: Readonly<Record<string, unknown>>;
  readonly path: readonly (number | string)[];
  readonly rule: number;
}

export interface RewriteCertificate {
  readonly from: unknown;
  readonly kind: "rewrite";
  readonly rules: readonly (readonly [unknown, unknown])[];
  readonly steps: readonly RewriteStep[];
  readonly to: unknown;
}

export interface RewriteEqCertificate {
  readonly kind: "rewrite-eq";
  readonly left: unknown;
  readonly leftSteps: readonly RewriteStep[];
  readonly normalForm: unknown;
  readonly right: unknown;
  readonly rightSteps: readonly RewriteStep[];
  readonly rules: readonly (readonly [unknown, unknown])[];
}

export interface SimpResult {
  readonly equal?: boolean;
  readonly leftNormalForm?: unknown;
  readonly normalForm?: unknown;
  readonly proof?: RewriteCertificate | RewriteEqCertificate;
  readonly proved?: boolean;
  readonly rightNormalForm?: unknown;
  readonly steps?: number;
}

const isPatternVar = (value: unknown): value is string =>
  typeof value === "string" && value.startsWith("?") && value.length > 1;

const matchPattern = (
  pattern: unknown,
  term: unknown,
  bindings: Record<string, unknown>
): boolean => {
  if (isPatternVar(pattern)) {
    if (Object.hasOwn(bindings, pattern)) {
      return sameValue(bindings[pattern], term);
    }
    bindings[pattern] = term;
    return true;
  }
  if (Array.isArray(pattern)) {
    if (!Array.isArray(term) || pattern.length !== term.length) {
      return false;
    }
    return pattern.every((p, i) => matchPattern(p, term[i], bindings));
  }
  if (isPlainObject(pattern)) {
    if (!isPlainObject(term)) {
      return false;
    }
    const pKeys = Object.keys(pattern);
    if (pKeys.length !== Object.keys(term).length) {
      return false;
    }
    return pKeys.every(
      (k) =>
        Object.hasOwn(term, k) && matchPattern(pattern[k], term[k], bindings)
    );
  }
  return sameValue(pattern, term);
};

const instantiatePattern = (
  template: unknown,
  bindings: Readonly<Record<string, unknown>>
): unknown => {
  if (isPatternVar(template)) {
    return Object.hasOwn(bindings, template) ? bindings[template] : template;
  }
  if (Array.isArray(template)) {
    return template.map((item) => instantiatePattern(item, bindings));
  }
  if (isPlainObject(template)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template)) {
      out[k] = instantiatePattern(v, bindings);
    }
    return out;
  }
  return template;
};

const getAtPath = (
  term: unknown,
  path: readonly (number | string)[]
): { readonly found: boolean; readonly value: unknown } => {
  let cur = term;
  for (const seg of path) {
    if (typeof seg === "number") {
      if (!Array.isArray(cur) || seg < 0 || seg >= cur.length) {
        return { found: false, value: undefined };
      }
      cur = cur[seg];
    } else if (isPlainObject(cur) && Object.hasOwn(cur, seg)) {
      cur = cur[seg];
    } else {
      return { found: false, value: undefined };
    }
  }
  return { found: true, value: cur };
};

const replaceAtPath = (
  term: unknown,
  path: readonly (number | string)[],
  replacement: unknown,
  offset = 0
): unknown => {
  if (offset === path.length) {
    return replacement;
  }
  const seg = path[offset];
  if (typeof seg === "number" && Array.isArray(term)) {
    return term.map((item, idx) =>
      idx === seg ? replaceAtPath(item, path, replacement, offset + 1) : item
    );
  }
  if (typeof seg === "string" && isPlainObject(term)) {
    return {
      ...term,
      [seg]: replaceAtPath(term[seg], path, replacement, offset + 1),
    };
  }
  return term;
};

const tryRulesAtRoot = (
  term: unknown,
  rules: readonly (readonly [unknown, unknown])[],
  path: readonly (number | string)[]
): { readonly next: unknown; readonly step: RewriteStep } | undefined => {
  for (let i = 0; i < rules.length; i += 1) {
    const rule = rules[i];
    if (rule === undefined) {
      continue;
    }
    const bindings: Record<string, unknown> = {};
    if (matchPattern(rule[0], term, bindings)) {
      const next = instantiatePattern(rule[1], bindings);
      if (!sameValue(next, term)) {
        return { next, step: { bindings, path, rule: i } };
      }
    }
  }
  return undefined;
};

const stepInnermost = (
  term: unknown,
  rules: readonly (readonly [unknown, unknown])[],
  path: readonly (number | string)[] = []
): { readonly next: unknown; readonly step: RewriteStep } | undefined => {
  if (Array.isArray(term)) {
    for (let i = 0; i < term.length; i += 1) {
      const child = stepInnermost(term[i], rules, [...path, i]);
      if (child !== undefined) {
        const next = term.map((item, idx) => (idx === i ? child.next : item));
        return { next, step: child.step };
      }
    }
  } else if (isPlainObject(term)) {
    for (const [k, v] of Object.entries(term)) {
      const child = stepInnermost(v, rules, [...path, k]);
      if (child !== undefined) {
        return { next: { ...term, [k]: child.next }, step: child.step };
      }
    }
  }
  return tryRulesAtRoot(term, rules, path);
};

const normalizeTerm = (
  term: unknown,
  rules: readonly (readonly [unknown, unknown])[],
  maxSteps: number
): { readonly normalForm: unknown; readonly steps: readonly RewriteStep[] } => {
  let current = term;
  const steps: RewriteStep[] = [];
  for (let i = 0; i < maxSteps; i += 1) {
    const applied = stepInnermost(current, rules);
    if (applied === undefined) {
      break;
    }
    current = applied.next;
    steps.push(applied.step);
  }
  return { normalForm: current, steps };
};

const parseRules = (
  raw: unknown
): Effect.Effect<readonly (readonly [unknown, unknown])[], EvaluationError> => {
  if (
    !(
      Array.isArray(raw) &&
      raw.every((pair) => Array.isArray(pair) && pair.length === 2)
    )
  ) {
    return logicError(
      `proof/simp expects "rules" to be an array of [lhs, rhs] pairs, but found ${show(raw)}.`
    );
  }
  return Effect.succeed(raw as readonly (readonly [unknown, unknown])[]);
};

const parseMaxSteps = (
  raw: unknown
): Effect.Effect<number, EvaluationError> => {
  if (raw === undefined) {
    return Effect.succeed(DEFAULT_MAX_STEPS);
  }
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > MAX_ALLOWED_STEPS
  ) {
    return logicError(
      `proof/simp expects "maxSteps" to be an integer between 1 and ${MAX_ALLOWED_STEPS}, but found ${show(raw)}.`
    );
  }
  return Effect.succeed(raw);
};

const optionsObjectError = (caller: string, value: unknown) =>
  logicError(`${caller} expects an options object, but found ${show(value)}.`);

/**
 * Simplifies `term` (and optionally checks equality against `target`) under
 * directed rewrite `rules`, returning a kernel-verifiable rewrite certificate.
 */
export const runSimplifier = (
  spec: unknown
): Effect.Effect<SimpResult, EvaluationError> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* optionsObjectError("proof/simp", spec);
    }
    if (!("term" in spec)) {
      return yield* logicError(
        'proof/simp expects a "term" field to simplify.'
      );
    }
    const rules = yield* parseRules(spec.rules);
    const maxSteps = yield* parseMaxSteps(spec.maxSteps);
    const left = normalizeTerm(spec.term, rules, maxSteps);

    if (!("target" in spec) || spec.target === undefined) {
      return {
        normalForm: left.normalForm,
        proof: {
          from: spec.term,
          kind: "rewrite" as const,
          rules,
          steps: left.steps,
          to: left.normalForm,
        },
        proved: true,
        steps: left.steps.length,
      };
    }

    const right = normalizeTerm(spec.target, rules, maxSteps);
    const equal = sameValue(left.normalForm, right.normalForm);
    if (!equal) {
      return {
        equal: false,
        leftNormalForm: left.normalForm,
        proved: false,
        rightNormalForm: right.normalForm,
        steps: left.steps.length + right.steps.length,
      };
    }
    return {
      equal: true,
      normalForm: left.normalForm,
      proof: {
        kind: "rewrite-eq" as const,
        left: spec.term,
        leftSteps: left.steps,
        normalForm: left.normalForm,
        right: spec.target,
        rightSteps: right.steps,
        rules,
      },
      proved: true,
      steps: left.steps.length + right.steps.length,
    };
  });

const replayRewriteChain = (
  start: unknown,
  expectedEnd: unknown,
  rules: readonly (readonly [unknown, unknown])[],
  steps: readonly unknown[]
): boolean => {
  let current = start;
  for (const rawStep of steps) {
    if (!isPlainObject(rawStep)) {
      return false;
    }
    const ruleIdx = rawStep.rule;
    const path = rawStep.path;
    const bindings = rawStep.bindings;
    if (
      typeof ruleIdx !== "number" ||
      !Number.isInteger(ruleIdx) ||
      ruleIdx < 0 ||
      ruleIdx >= rules.length ||
      !Array.isArray(path) ||
      !path.every((s) => typeof s === "number" || typeof s === "string") ||
      !isPlainObject(bindings)
    ) {
      return false;
    }
    const rule = rules[ruleIdx] as readonly [unknown, unknown];
    const target = getAtPath(current, path);
    if (!target.found) {
      return false;
    }
    const expectedLhs = instantiatePattern(rule[0], bindings);
    if (!sameValue(target.value, expectedLhs)) {
      return false;
    }
    const nextSubterm = instantiatePattern(rule[1], bindings);
    current = replaceAtPath(current, path, nextSubterm);
  }
  return sameValue(current, expectedEnd);
};

const checkRewriteEqCertificate = (
  proof: Record<string, unknown>,
  rules: readonly (readonly [unknown, unknown])[]
): boolean =>
  "left" in proof &&
  "right" in proof &&
  "normalForm" in proof &&
  Array.isArray(proof.leftSteps) &&
  Array.isArray(proof.rightSteps) &&
  replayRewriteChain(proof.left, proof.normalForm, rules, proof.leftSteps) &&
  replayRewriteChain(proof.right, proof.normalForm, rules, proof.rightSteps);

/** Small trusted kernel checker for `rewrite` and `rewrite-eq` certificates. */
export const checkRewriteCertificate = (proof: unknown): boolean => {
  if (!(isPlainObject(proof) && Array.isArray(proof.rules))) {
    return false;
  }
  const rawRules = proof.rules;
  if (!rawRules.every((r) => Array.isArray(r) && r.length === 2)) {
    return false;
  }
  const rules = rawRules as readonly (readonly [unknown, unknown])[];
  if (proof.kind === "rewrite") {
    return (
      "from" in proof &&
      "to" in proof &&
      Array.isArray(proof.steps) &&
      replayRewriteChain(proof.from, proof.to, rules, proof.steps)
    );
  }
  return proof.kind === "rewrite-eq"
    ? checkRewriteEqCertificate(proof, rules)
    : false;
};
