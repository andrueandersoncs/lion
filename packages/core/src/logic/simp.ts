/**
 * Terminating directed & conditional term rewriting (`proof/simp`) with
 * kernel-verifiable step-by-step rewrite certificates (`kind: "rewrite"` and
 * `kind: "rewrite-eq"`).
 *
 * Rules may be:
 * - Unconditional `[lhs, rhs]` pairs
 * - Conditional `[lhs, rhs, when]` triples or `{ lhs, rhs, when }` objects,
 *   whose instantiated `when` guard is discharged under `assumptions` by `solveSmt`
 *   and attached as `conditionProof` in the certificate
 * - Certified equalities passed via `using: [provedEq1, ...]` from `proof/simp`
 *   (`rewrite-eq`) or `proof/calc` (`=`).
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { checkDpllTCertificate, solveSmt } from "@/logic/smt";
import { isPlainObject, sameValue, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

const DEFAULT_MAX_STEPS = 256;
const MAX_ALLOWED_STEPS = 4096;

export type SimpRule =
  | readonly [unknown, unknown]
  | readonly [unknown, unknown, unknown];

export interface RewriteStep {
  readonly bindings: Readonly<Record<string, unknown>>;
  readonly conditionProof?: unknown;
  readonly path: readonly (number | string)[];
  readonly rule: number;
}

export interface RewriteCertificate {
  readonly assumptions?: readonly unknown[];
  readonly from: unknown;
  readonly kind: "rewrite";
  readonly rules: readonly SimpRule[];
  readonly steps: readonly RewriteStep[];
  readonly to: unknown;
}

export interface RewriteEqCertificate {
  readonly assumptions?: readonly unknown[];
  readonly kind: "rewrite-eq";
  readonly left: unknown;
  readonly leftSteps: readonly RewriteStep[];
  readonly normalForm: unknown;
  readonly right: unknown;
  readonly rightSteps: readonly RewriteStep[];
  readonly rules: readonly SimpRule[];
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

const dischargeCondition = (
  cond: unknown,
  assumptions: readonly unknown[]
): Effect.Effect<
  { readonly ok: boolean; readonly proof?: unknown },
  EvaluationError
> =>
  Effect.gen(function* () {
    if (cond === true) {
      return { ok: true, proof: { kind: "trivial", value: true } };
    }
    if (assumptions.some((a) => sameValue(a, cond))) {
      return { ok: true, proof: { kind: "trivial", value: true } };
    }
    const negated = ["not", cond];
    const formula =
      assumptions.length > 0 ? ["and", ...assumptions, negated] : negated;
    const smtRes = yield* solveSmt(formula).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    );
    if (
      smtRes !== undefined &&
      !smtRes.satisfiable &&
      smtRes.proof !== undefined
    ) {
      return { ok: true, proof: smtRes.proof };
    }
    return { ok: false };
  });

const tryRulesAtRoot = (
  term: unknown,
  rules: readonly SimpRule[],
  assumptions: readonly unknown[],
  path: readonly (number | string)[]
): Effect.Effect<
  { readonly next: unknown; readonly step: RewriteStep } | undefined,
  EvaluationError
> =>
  Effect.gen(function* () {
    for (let i = 0; i < rules.length; i += 1) {
      const rule = rules[i];
      if (rule === undefined) {
        continue;
      }
      const bindings: Record<string, unknown> = {};
      if (!matchPattern(rule[0], term, bindings)) {
        continue;
      }
      const next = instantiatePattern(rule[1], bindings);
      if (sameValue(next, term)) {
        continue;
      }
      if (rule.length === 3 && rule[2] !== undefined) {
        const guard = instantiatePattern(rule[2], bindings);
        const check = yield* dischargeCondition(guard, assumptions);
        if (!check.ok) {
          continue;
        }
        return {
          next,
          step: {
            bindings,
            conditionProof: check.proof,
            path,
            rule: i,
          },
        };
      }
      return { next, step: { bindings, path, rule: i } };
    }
    return undefined;
  });

const stepInnermost = (
  term: unknown,
  rules: readonly SimpRule[],
  assumptions: readonly unknown[],
  path: readonly (number | string)[] = []
): Effect.Effect<
  { readonly next: unknown; readonly step: RewriteStep } | undefined,
  EvaluationError
> =>
  Effect.gen(function* () {
    if (Array.isArray(term)) {
      for (let i = 0; i < term.length; i += 1) {
        const child = yield* stepInnermost(term[i], rules, assumptions, [
          ...path,
          i,
        ]);
        if (child !== undefined) {
          const next = term.map((item, idx) => (idx === i ? child.next : item));
          return { next, step: child.step };
        }
      }
    } else if (isPlainObject(term)) {
      for (const [k, v] of Object.entries(term)) {
        const child = yield* stepInnermost(v, rules, assumptions, [...path, k]);
        if (child !== undefined) {
          return { next: { ...term, [k]: child.next }, step: child.step };
        }
      }
    }
    return yield* tryRulesAtRoot(term, rules, assumptions, path);
  });

const normalizeTerm = (
  term: unknown,
  rules: readonly SimpRule[],
  assumptions: readonly unknown[],
  maxSteps: number
): Effect.Effect<
  { readonly normalForm: unknown; readonly steps: readonly RewriteStep[] },
  EvaluationError
> =>
  Effect.gen(function* () {
    let current = term;
    const steps: RewriteStep[] = [];
    for (let i = 0; i < maxSteps; i += 1) {
      const applied = yield* stepInnermost(current, rules, assumptions);
      if (applied === undefined) {
        break;
      }
      current = applied.next;
      steps.push(applied.step);
    }
    return { normalForm: current, steps };
  });

const parseSingleRule = (item: unknown): SimpRule | undefined => {
  if (Array.isArray(item) && (item.length === 2 || item.length === 3)) {
    return item.length === 2 ? [item[0], item[1]] : [item[0], item[1], item[2]];
  }
  if (isPlainObject(item) && "lhs" in item && "rhs" in item) {
    return "when" in item && item.when !== undefined
      ? [item.lhs, item.rhs, item.when]
      : [item.lhs, item.rhs];
  }
  return undefined;
};

const extractCertifiedRules = (rawUsing: unknown): readonly SimpRule[] => {
  if (!Array.isArray(rawUsing)) {
    return [];
  }
  const out: SimpRule[] = [];
  for (const entry of rawUsing) {
    if (!isPlainObject(entry) || entry.proved !== true) {
      continue;
    }
    const cert = isPlainObject(entry.proof) ? entry.proof : entry;
    if (cert.kind === "rewrite-eq" && "left" in cert && "right" in cert) {
      out.push([cert.left, cert.right]);
    } else if (
      cert.kind === "calc" &&
      cert.op === "=" &&
      "start" in cert &&
      "end" in cert
    ) {
      out.push([cert.start, cert.end]);
    }
  }
  return out;
};

const parseRules = (
  raw: unknown,
  rawUsing: unknown
): Effect.Effect<readonly SimpRule[], EvaluationError> => {
  const certified = extractCertifiedRules(rawUsing);
  if (raw === undefined && certified.length > 0) {
    return Effect.succeed(certified);
  }
  if (!Array.isArray(raw)) {
    return logicError(
      `proof/simp expects "rules" to be an array of [lhs, rhs] pairs, but found ${show(raw)}.`
    );
  }
  const parsed: SimpRule[] = [];
  for (const item of raw) {
    const rule = parseSingleRule(item);
    if (rule === undefined) {
      return logicError(
        `proof/simp expects "rules" to be an array of [lhs, rhs] pairs, but found ${show(raw)}.`
      );
    }
    parsed.push(rule);
  }
  return Effect.succeed([...parsed, ...certified]);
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
 * directed, conditional, or certified rewrite `rules`, returning a
 * kernel-verifiable rewrite certificate.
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
    const rules = yield* parseRules(spec.rules, spec.using);
    const maxSteps = yield* parseMaxSteps(spec.maxSteps);
    const assumptions = Array.isArray(spec.assumptions) ? spec.assumptions : [];
    const left = yield* normalizeTerm(spec.term, rules, assumptions, maxSteps);
    const assumField = assumptions.length > 0 ? { assumptions } : {};

    if (!("target" in spec) || spec.target === undefined) {
      return {
        normalForm: left.normalForm,
        proof: {
          ...assumField,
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

    const right = yield* normalizeTerm(
      spec.target,
      rules,
      assumptions,
      maxSteps
    );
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
        ...assumField,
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

const checkConditionProof = (
  guard: unknown,
  condProof: unknown,
  assumptions: readonly unknown[]
): boolean => {
  if (!isPlainObject(condProof)) {
    return false;
  }
  if (condProof.kind === "trivial" && condProof.value === true) {
    return guard === true || assumptions.some((a) => sameValue(a, guard));
  }
  return checkDpllTCertificate(condProof);
};

const parseStepRecord = (
  rawStep: unknown,
  ruleCount: number
):
  | {
      readonly bindings: Readonly<Record<string, unknown>>;
      readonly conditionProof: unknown;
      readonly path: readonly (number | string)[];
      readonly ruleIdx: number;
    }
  | undefined => {
  if (!isPlainObject(rawStep)) {
    return undefined;
  }
  const { bindings, conditionProof, path, rule: ruleIdx } = rawStep;
  if (
    typeof ruleIdx !== "number" ||
    !Number.isInteger(ruleIdx) ||
    ruleIdx < 0 ||
    ruleIdx >= ruleCount ||
    !Array.isArray(path) ||
    !path.every((s) => typeof s === "number" || typeof s === "string") ||
    !isPlainObject(bindings)
  ) {
    return undefined;
  }
  return { bindings, conditionProof, path, ruleIdx };
};

const replayRewriteChain = (
  start: unknown,
  expectedEnd: unknown,
  rules: readonly SimpRule[],
  steps: readonly unknown[],
  assumptions: readonly unknown[]
): boolean => {
  let current = start;
  for (const rawStep of steps) {
    const parsed = parseStepRecord(rawStep, rules.length);
    if (parsed === undefined) {
      return false;
    }
    const rule = rules[parsed.ruleIdx] as SimpRule;
    const target = getAtPath(current, parsed.path);
    if (!target.found) {
      return false;
    }
    const expectedLhs = instantiatePattern(rule[0], parsed.bindings);
    if (!sameValue(target.value, expectedLhs)) {
      return false;
    }
    if (rule.length === 3 && rule[2] !== undefined) {
      const guard = instantiatePattern(rule[2], parsed.bindings);
      if (!checkConditionProof(guard, parsed.conditionProof, assumptions)) {
        return false;
      }
    }
    const nextSubterm = instantiatePattern(rule[1], parsed.bindings);
    current = replaceAtPath(current, parsed.path, nextSubterm);
  }
  return sameValue(current, expectedEnd);
};

const checkRewriteEqCertificate = (
  proof: Record<string, unknown>,
  rules: readonly SimpRule[],
  assumptions: readonly unknown[]
): boolean =>
  "left" in proof &&
  "right" in proof &&
  "normalForm" in proof &&
  Array.isArray(proof.leftSteps) &&
  Array.isArray(proof.rightSteps) &&
  replayRewriteChain(
    proof.left,
    proof.normalForm,
    rules,
    proof.leftSteps,
    assumptions
  ) &&
  replayRewriteChain(
    proof.right,
    proof.normalForm,
    rules,
    proof.rightSteps,
    assumptions
  );

/** Small trusted kernel checker for `rewrite` and `rewrite-eq` certificates. */
export const checkRewriteCertificate = (proof: unknown): boolean => {
  if (!(isPlainObject(proof) && Array.isArray(proof.rules))) {
    return false;
  }
  const rules: SimpRule[] = [];
  for (const raw of proof.rules) {
    const parsed = parseSingleRule(raw);
    if (parsed === undefined) {
      return false;
    }
    rules.push(parsed);
  }
  const assumptions = Array.isArray(proof.assumptions) ? proof.assumptions : [];
  if (proof.kind === "rewrite") {
    return (
      "from" in proof &&
      "to" in proof &&
      Array.isArray(proof.steps) &&
      replayRewriteChain(proof.from, proof.to, rules, proof.steps, assumptions)
    );
  }
  return proof.kind === "rewrite-eq"
    ? checkRewriteEqCertificate(proof, rules, assumptions)
    : false;
};
