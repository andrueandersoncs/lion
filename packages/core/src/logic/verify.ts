/**
 * Graduated solver-plus-fuzzer verification (`proof/verify`), algebraic law bundle certification (`proof/laws`), interface-split proof caching with unsat-core replay, and standalone replayable release certificates.
 */

import { Effect } from "effect";
import { walkLionAst } from "@/evaluation/ast-walk";
import { Delayed } from "@/evaluation/special-forms/delay";
import { call } from "@/evaluation/special-forms/function";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { proveGoal, verifyProof } from "@/logic/proof";
import { checkOptionKeys } from "@/logic/query-options";
import { proofSpecLogicError, proofSpecMsg } from "@/logic/solver";
import {
  DeferredCall,
  forAllGoal,
  isPlainObject,
  LogicForm,
  LogicVariable,
  sameValue,
} from "@/logic/terms";
import {
  classifyCoinductiveVerdictCode,
  classifyVerdictCode,
  meetsRequireProven,
  selectReleaseCertHashMode,
} from "@/logic/verify-kernel";
import { sha256Utf8 } from "@/modules/lib/encoding";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

const VERDICT_NAMES: readonly string[] = [
  "failed",
  "incomplete",
  "assumed",
  "fuzzed",
  "proven",
];

const SAMPLE_INTS: readonly number[] = [
  0, 1, -1, 2, -2, 3, -3, 4, 5, -5, 7, 10, -10, 12, 16, 20, -20, 42, 100, -100,
];

const SAMPLE_STRINGS: readonly string[] = ["", "a", "ab", "test", "0"];

const TYPE_PREDICATES = new Set([
  "value/number?",
  "value/integer?",
  "value/string?",
  "value/boolean?",
  "value/array?",
  "value/object?",
  "value/null?",
  "value/function?",
  "schema/fits?",
]);

const verifySpecError = (caller: string, detail: string) =>
  Effect.fail(proofSpecLogicError(caller, "verification", detail));

/** Legacy v1 64-bit modular hex digest retained privately solely for backward read compatibility when verifying v1 release certificates. */
const legacyFnv64V1 = (text: string): string => {
  let h1 = 2_166_136_261;
  let h2 = 3_735_928_559;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = (h1 * 131 + ch) % 4_294_967_291;
    h2 = (h2 * 137 + (ch + i)) % 4_294_967_279;
  }
  const p1 = h1.toString(16).padStart(8, "0");
  const p2 = h2.toString(16).padStart(8, "0");
  return `${p1}${p2}`;
};

const samplesForDomain = (domainName: unknown): readonly unknown[] => {
  if (domainName === "value/boolean?") {
    return [false, true];
  }
  if (domainName === "value/string?") {
    return SAMPLE_STRINGS;
  }
  return SAMPLE_INTS;
};

const generateCandidates = (
  domains: readonly unknown[],
  limit: number
): readonly (readonly unknown[])[] => {
  const arity = domains.length > 0 ? domains.length : 1;
  const pools = Array.from({ length: arity }, (_, idx) =>
    samplesForDomain(domains[idx])
  );
  const out = [] as Array<readonly unknown[]>;
  const cap = limit > 0 ? limit : 20;
  for (let i = 0; i < cap; i += 1) {
    const tuple = [] as unknown[];
    let rem = i;
    for (let d = 0; d < arity; d += 1) {
      const pool = pools[d] ?? SAMPLE_INTS;
      const len = pool.length;
      tuple.push(pool[rem % len]);
      rem = Math.floor(rem / len);
    }
    out.push(tuple);
  }
  return out;
};

/** Builds a universally quantified algebraic law goal (`associative`, `commutative`, or `idempotent`) using `forAllGoal`; returns `undefined` for unknown law names. */
const buildLawGoal = (
  law: string,
  op: unknown,
  domain: unknown
): LogicForm | undefined => {
  const a = new LogicVariable("a");
  const b = new LogicVariable("b");
  const c = new LogicVariable("c");
  const opName = typeof op === "string" ? op : undefined;
  const applyOp = (x: unknown, y: unknown) =>
    new DeferredCall(op, opName, [x, y]);
  const forAllEqLaw = (
    vars: readonly LogicVariable[],
    lhs: unknown,
    rhs: unknown
  ) =>
    forAllGoal(
      vars.map((v) => v.name),
      vars.map((v) => new LogicForm("schema/fits?", [v, domain])),
      new LogicForm("=", [lhs, rhs])
    );
  if (law === "commutative") {
    return forAllEqLaw([a, b], applyOp(a, b), applyOp(b, a));
  }
  if (law === "idempotent") {
    return forAllEqLaw([a], applyOp(a, a), a);
  }
  if (law === "associative") {
    return forAllEqLaw(
      [a, b, c],
      applyOp(applyOp(a, b), c),
      applyOp(a, applyOp(b, c))
    );
  }
  return undefined;
};

const mentionsTypePredicate = (expr: unknown): boolean => {
  let found = false;
  walkLionAst(
    expr,
    (node) => {
      if (found || (typeof node === "string" && TYPE_PREDICATES.has(node))) {
        found = true;
        return false;
      }
    },
    { trackScope: false }
  );
  return found;
};

const proveAciOver = (model: Model, fn: unknown, domain: unknown) =>
  Effect.gen(function* () {
    const lawNames: readonly string[] = [
      "idempotent",
      "commutative",
      "associative",
    ];
    for (const lawName of lawNames) {
      const goal = buildLawGoal(lawName, fn, domain);
      if (goal === undefined) {
        return "refuted";
      }
      const result = yield* proveGoal(model, goal).pipe(
        Effect.catch(() => Effect.succeed(undefined))
      );
      if (result === undefined) {
        return "unknown";
      }
      if (result.proved !== true) {
        return "refuted";
      }
    }
    return "proved";
  });

/** Certifies whether a user-defined two-argument merge lambda forms a join-semilattice (associative, commutative, and idempotent) using Lion's unified `forAllGoal` ACI prover. */
export const certifyMergeAci = (
  fn: unknown,
  body: unknown,
  domain: unknown,
  fallbacks: readonly unknown[]
) =>
  Effect.gen(function* () {
    const empty = new Model(new Map(), []);
    if (domain !== undefined) {
      return (yield* proveAciOver(empty, fn, domain)) === "proved";
    }
    if (mentionsTypePredicate(body) || fallbacks.length === 0) {
      return false;
    }
    let provedAny = false;
    for (const fallback of fallbacks) {
      const status = yield* proveAciOver(empty, fn, fallback);
      if (status === "refuted") {
        return false;
      }
      if (status === "proved") {
        provedAny = true;
      }
    }
    return provedAny;
  });

const LAWS_OPTION_KEYS: readonly string[] = ["mode", "op", "domain", "laws"];

const VERIFY_OPTION_KEYS: readonly string[] = [
  "mode",
  "name",
  "fn",
  "eqUpto",
  "certificate",
  "goal",
  "requires",
  "ensures",
  "domain",
  "domains",
  "fuzzCases",
  "fuzzCount",
  "crossCheck",
  "crossCount",
  "require",
  "holes",
  "hasHole",
  "assumed",
  "allowAssumed",
  "allowIncomplete",
  "coinductionProof",
];

/** Certifies algebraic laws (associative, commutative, idempotent) for a binary Lion operation over a domain, verifying every proof certificate with proof/valid?. */
export const proveLaws = (database: LogicDatabase, spec: unknown) =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* verifySpecError("proof/laws", "spec record");
    }
    yield* checkOptionKeys("proof/laws", LAWS_OPTION_KEYS, spec);
    const op = spec.op;
    const domain = spec.domain;
    if (op === undefined || domain === undefined) {
      return yield* verifySpecError("proof/laws", "op/domain");
    }
    const lawList = Array.isArray(spec.laws)
      ? (spec.laws as readonly string[])
      : ["associative", "commutative", "idempotent"];
    const model = new Model(database.facts, database.rules);
    const results = {} as Record<string, unknown>;
    let allProved = true;
    let allValid = true;
    let anyVacuous = false;
    for (const law of lawList) {
      const goal = buildLawGoal(law, op, domain);
      if (goal === undefined) {
        return yield* verifySpecError("proof/laws", `unknown law ${law}`);
      }
      const res = yield* proveGoal(model, goal);
      const vac = res.vacuous === true;
      const ok = !vac && res.proved === true;
      const val = ok && verifyProof(res);
      results[law] = {
        proved: ok,
        valid: val,
        ...(vac ? { vacuous: true } : {}),
        result: res,
      };
      if (vac) {
        anyVacuous = true;
      }
      if (!ok) {
        allProved = false;
      }
      if (!val) {
        allValid = false;
      }
    }
    return {
      kind: "law-bundle",
      proved: allProved,
      valid: allValid,
      ...(anyVacuous ? { vacuous: true } : {}),
      laws: results,
    };
  });

const runFuzzCases = (
  fn: unknown,
  requiresFn: unknown,
  ensuresFn: unknown,
  samples: readonly (readonly unknown[])[]
) =>
  Effect.gen(function* () {
    let tested = 0;
    let discarded = 0;
    for (const args of samples) {
      if (requiresFn !== undefined) {
        const reqRes = yield* Effect.result(call(requiresFn, ...args));
        if (reqRes._tag === "Failure" || !reqRes.success) {
          discarded += 1;
          continue;
        }
      }
      tested += 1;
      const outRes = yield* Effect.result(call(fn, ...args));
      if (outRes._tag === "Failure") {
        return {
          failed: true,
          tested,
          discarded,
          counterexample: { args, error: String(outRes.failure) },
        };
      }
      if (ensuresFn !== undefined) {
        const ensRes = yield* Effect.result(
          call(ensuresFn, ...args, outRes.success)
        );
        if (ensRes._tag === "Failure" || !ensRes.success) {
          return {
            failed: true,
            tested,
            discarded,
            counterexample: { args, output: outRes.success },
          };
        }
      }
    }
    return { failed: false, tested, discarded };
  });

const trySolverPhase = (database: LogicDatabase, goal: unknown) =>
  Effect.gen(function* () {
    if (goal === undefined) {
      return {
        proved: false,
        failed: false,
        proof: undefined,
        counterexample: undefined,
        foundBy: "none",
      };
    }
    const model = new Model(database.facts, database.rules);
    const attempt = yield* Effect.result(proveGoal(model, goal));
    if (attempt._tag === "Failure") {
      return {
        proved: false,
        failed: false,
        proof: undefined,
        counterexample: undefined,
        foundBy: "none",
      };
    }
    const pr = attempt.success;
    const vacuous = pr.vacuous === true;
    const proved = !vacuous && pr.proved === true;
    const ce = pr.counterexample;
    const failed = ce !== undefined;
    const foundBy = proved || failed ? "solver" : "none";
    return { proved, failed, proof: pr, counterexample: ce, foundBy, vacuous };
  });

const parseVerifySpec = (spec: Record<string, unknown>) => ({
  name: typeof spec.name === "string" ? spec.name : "anonymous",
  hasHole: spec.hasHole === true,
  hasAssumed: spec.assumed === true,
  allowAssumed: spec.allowAssumed !== false,
  domains: Array.isArray(spec.domain)
    ? (spec.domain as readonly unknown[])
    : ["value/integer?"],
  fuzzCount: typeof spec.fuzzCases === "number" ? spec.fuzzCases : 25,
  crossCount: typeof spec.crossCheck === "number" ? spec.crossCheck : 20,
});

const buildVerifySummary = (
  name: string,
  hasFailure: boolean,
  hasHole: boolean,
  hasAssumed: boolean,
  allowAssumed: boolean,
  proved: boolean,
  foundBy: string,
  tested: number,
  discarded: number,
  counterexample: unknown,
  proof: unknown,
  vacuous = false
) => {
  const code = classifyVerdictCode(
    hasFailure,
    hasHole || vacuous,
    hasAssumed,
    proved && !vacuous
  );
  const verdict = VERDICT_NAMES[code] ?? "fuzzed";
  const isValid =
    !vacuous && proved && proof !== undefined && verifyProof(proof);
  return {
    name,
    verdict,
    verdictCode: code,
    meetsRequireProven: meetsRequireProven(code, allowAssumed),
    foundBy,
    tested,
    discarded,
    counterexample: counterexample ?? null,
    proof: proof ?? null,
    valid: isValid,
    ...(vacuous ? { vacuous: true } : {}),
  };
};

const unfoldCoinductive = (
  val: unknown,
  unfoldFn: unknown
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> => {
  if (unfoldFn !== undefined) {
    return call(unfoldFn, val);
  }
  if (val instanceof Delayed) {
    return val.force();
  }
  return Effect.succeed(val);
};

const eqUptoLayer = (
  childDepth: number,
  a: unknown,
  b: unknown,
  eqSpec: Record<string, unknown>
): Effect.Effect<boolean, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    if (a instanceof Delayed || b instanceof Delayed) {
      return yield* eqUptoMatch(childDepth, a, b, eqSpec);
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      if (a.length !== b.length) {
        return false;
      }
      for (let i = 0; i < a.length; i += 1) {
        if (!(yield* eqUptoLayer(childDepth, a[i], b[i], eqSpec))) {
          return false;
        }
      }
      return true;
    }
    if (isPlainObject(a) && isPlainObject(b)) {
      const keys = Object.keys(a);
      if (keys.length !== Object.keys(b).length) {
        return false;
      }
      for (const k of keys) {
        if (
          !(
            Object.hasOwn(b, k) &&
            (yield* eqUptoLayer(childDepth, a[k], b[k], eqSpec))
          )
        ) {
          return false;
        }
      }
      return true;
    }
    return sameValue(a, b);
  });

const eqUptoMatch = (
  depth: number,
  left: unknown,
  right: unknown,
  eqSpec: Record<string, unknown>
): Effect.Effect<boolean, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    if (depth <= 0) {
      return true;
    }
    if (eqSpec.check !== undefined) {
      return (yield* call(eqSpec.check, depth, left, right)) === true;
    }
    const lx = yield* unfoldCoinductive(left, eqSpec.unfold);
    const ly = yield* unfoldCoinductive(right, eqSpec.unfold);
    if (eqSpec.lift !== undefined) {
      const rel = (a: unknown, b: unknown) =>
        eqUptoMatch(depth - 1, a, b, eqSpec);
      return (yield* call(eqSpec.lift, rel, lx, ly)) === true;
    }
    if (eqSpec.zip !== undefined && eqSpec.every !== undefined) {
      const zipped = yield* call(eqSpec.zip, lx, ly);
      if (zipped === null || zipped === undefined) {
        return false;
      }
      const pairPred = (pair: unknown) =>
        Array.isArray(pair)
          ? eqUptoMatch(depth - 1, pair[0], pair[1], eqSpec)
          : Effect.succeed(false);
      return (yield* call(eqSpec.every, pairPred, zipped)) === true;
    }
    return yield* eqUptoLayer(depth - 1, lx, ly, eqSpec);
  });

const runEqUptoRefuter = (eqSpec: Record<string, unknown>, depth: number) =>
  Effect.gen(function* () {
    for (let d = 1; d <= depth; d += 1) {
      const step = yield* Effect.result(
        eqUptoMatch(d, eqSpec.left, eqSpec.right, eqSpec)
      );
      if (step._tag === "Failure") {
        return {
          failed: true,
          tested: d,
          eqUptoPassed: false,
          counterexample: { depth: d, error: String(step.failure) },
        };
      }
      if (step.success !== true) {
        return {
          failed: true,
          tested: d,
          eqUptoPassed: false,
          counterexample: { depth: d, kind: "eq-upto-divergence" },
        };
      }
    }
    return {
      failed: false,
      tested: depth,
      eqUptoPassed: depth > 0,
      counterexample: undefined,
    };
  });

const parseEqUptoDepth = (
  eqSpec: Record<string, unknown>
): number | undefined => {
  const raw =
    eqSpec.depth === undefined
      ? eqSpec.k === undefined
        ? 8
        : eqSpec.k
      : eqSpec.depth;
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0
    ? raw
    : undefined;
};

const tryCoinductionPhase = (
  database: LogicDatabase,
  spec: Record<string, unknown>
) =>
  Effect.gen(function* () {
    if (spec.goal !== undefined) {
      const solved = yield* trySolverPhase(database, spec.goal);
      const valid =
        solved.proved &&
        solved.proof !== undefined &&
        verifyProof(solved.proof);
      return {
        coindProved: valid,
        failed: solved.failed,
        counterexample: solved.counterexample,
        proof: solved.proof,
        foundBy: solved.foundBy,
      };
    }
    if (
      spec.coinductionProof !== undefined &&
      verifyProof(spec.coinductionProof)
    ) {
      return {
        coindProved: true,
        failed: false,
        counterexample: undefined,
        proof: spec.coinductionProof,
        foundBy: "coinduction-certificate",
      };
    }
    return {
      coindProved: false,
      failed: false,
      counterexample: undefined,
      proof: undefined,
      foundBy: "none",
    };
  });

const buildCoinductiveSummary = (
  cfg: ReturnType<typeof parseVerifySpec>,
  hasFailure: boolean,
  coindProved: boolean,
  eqUptoPassed: boolean,
  depth: number,
  tested: number,
  foundBy: string,
  counterexample: unknown,
  proof: unknown
) => {
  const code = classifyCoinductiveVerdictCode(
    hasFailure,
    cfg.hasHole,
    cfg.hasAssumed,
    coindProved,
    eqUptoPassed
  );
  const verdict = VERDICT_NAMES[code] ?? "incomplete";
  const isValid =
    !hasFailure && coindProved && proof !== undefined && verifyProof(proof);
  const refuted =
    hasFailure &&
    (foundBy === "eq-upto-refuter" || foundBy === "cross-check-prover-bug");
  return {
    name: cfg.name,
    verdict,
    verdictCode: code,
    meetsRequireProven: meetsRequireProven(code, cfg.allowAssumed),
    foundBy,
    tested,
    discarded: 0,
    counterexample: counterexample ?? null,
    proof: proof ?? null,
    valid: isValid,
    eqUpto: {
      depth,
      checkedDepth: tested,
      passed: !hasFailure && eqUptoPassed,
      refuted,
    },
  };
};

const verifyCoinductive = (
  database: LogicDatabase,
  spec: Record<string, unknown>,
  cfg: ReturnType<typeof parseVerifySpec>
) =>
  Effect.gen(function* () {
    const eqSpec = spec.eqUpto;
    if (!isPlainObject(eqSpec)) {
      return yield* verifySpecError("proof/verify", "eqUpto record");
    }
    const depth = parseEqUptoDepth(eqSpec);
    if (depth === undefined) {
      return yield* verifySpecError("proof/verify", "eqUpto depth");
    }
    const skipExec = cfg.hasHole || cfg.hasAssumed;
    const phase = skipExec
      ? {
          coindProved: false,
          failed: false,
          counterexample: undefined,
          proof: undefined,
          foundBy: "none",
        }
      : yield* tryCoinductionPhase(database, spec);
    let hasFailure = phase.failed;
    let counterexample = phase.counterexample as unknown;
    let foundBy = phase.foundBy;
    let tested = 0;
    let eqUptoPassed = false;
    if (!(skipExec || hasFailure)) {
      const ref = yield* runEqUptoRefuter(eqSpec, depth);
      tested = ref.tested;
      eqUptoPassed = ref.eqUptoPassed;
      if (ref.failed) {
        hasFailure = true;
        counterexample = ref.counterexample;
        foundBy = phase.coindProved
          ? "cross-check-prover-bug"
          : "eq-upto-refuter";
      } else if (!phase.coindProved && eqUptoPassed) {
        foundBy = "eq-upto-bounded";
      }
    }
    return buildCoinductiveSummary(
      cfg,
      hasFailure,
      phase.coindProved,
      eqUptoPassed,
      depth,
      tested,
      foundBy,
      counterexample,
      phase.proof
    );
  });

const runVerifyFuzzPhase = (
  spec: Record<string, unknown>,
  cfg: ReturnType<typeof parseVerifySpec>,
  solved: {
    readonly counterexample: unknown;
    readonly failed: boolean;
    readonly foundBy: string;
    readonly proof: unknown;
    readonly proved: boolean;
    readonly vacuous?: boolean;
  },
  skipExec: boolean
) =>
  Effect.gen(function* () {
    const nRuns = solved.proved ? cfg.crossCount : cfg.fuzzCount;
    const base = {
      counterexample: solved.counterexample,
      discarded: 0,
      foundBy: solved.foundBy,
      hasFailure: solved.failed,
      tested: 0,
      vacuous: solved.vacuous === true,
    };
    if (skipExec || solved.failed || spec.fn === undefined || nRuns <= 0) {
      return base;
    }
    const fuzz = yield* runFuzzCases(
      spec.fn,
      spec.requires,
      spec.ensures,
      generateCandidates(cfg.domains, nRuns)
    );
    if (fuzz.failed) {
      return {
        ...base,
        counterexample: fuzz.counterexample,
        discarded: fuzz.discarded,
        foundBy: solved.proved ? "cross-check-prover-bug" : "fuzzer",
        hasFailure: true,
        tested: fuzz.tested,
      };
    }
    const vacuous =
      base.vacuous ||
      (!solved.proved && fuzz.tested === 0 && fuzz.discarded > 0);
    return {
      ...base,
      discarded: fuzz.discarded,
      tested: fuzz.tested,
      vacuous,
    };
  });

/** Runs graduated verification (proven / fuzzed / failed / incomplete / assumed) with solver-to-fuzzer fallback, proven cross-checking, and --require proven policy evaluation. */
export const verifyFunction = (database: LogicDatabase, spec: unknown) =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* verifySpecError("proof/verify", "spec record");
    }
    yield* checkOptionKeys("proof/verify", VERIFY_OPTION_KEYS, spec);
    const cfg = parseVerifySpec(spec);
    if (spec.eqUpto !== undefined) {
      return yield* verifyCoinductive(database, spec, cfg);
    }
    const skipExec = cfg.hasHole || cfg.hasAssumed;
    const solved = yield* trySolverPhase(
      database,
      skipExec ? undefined : spec.goal
    );
    const phase = yield* runVerifyFuzzPhase(spec, cfg, solved, skipExec);
    return buildVerifySummary(
      cfg.name,
      phase.hasFailure,
      cfg.hasHole,
      cfg.hasAssumed,
      cfg.allowAssumed,
      solved.proved,
      phase.foundBy,
      phase.tested,
      phase.discarded,
      phase.counterexample,
      solved.proof,
      phase.vacuous
    );
  });

/** Packages artifact hash, interface/code hashes, and kernel-replayable proof certificates into a standalone release certificate. */
export const createReleaseCertificate = (
  artifactText: string,
  entries: readonly {
    readonly name: string;
    readonly codeHash: string;
    readonly interfaceHash: string;
    readonly verdict: string;
    readonly proof?: unknown;
    readonly unsatCore?: readonly unknown[];
  }[]
): Record<string, unknown> => {
  return {
    kind: "lion-release-certificate",
    version: 2,
    hashAlgorithm: "sha256",
    artifactHash: sha256Utf8(artifactText),
    entries,
  };
};

const verifyReleaseCertArtifactHash = (
  certificate: Record<string, unknown>,
  artifactText: string | undefined,
  failures: string[]
): void => {
  const certVersion =
    typeof certificate.version === "number" ? certificate.version : 0;
  const hashMode = selectReleaseCertHashMode(certVersion);
  if (
    hashMode === "unsupported" ||
    (hashMode === "sha256" && certificate.hashAlgorithm !== "sha256")
  ) {
    failures.push(proofSpecMsg("proof/verify", "version", String(certVersion)));
    return;
  }
  const hash = hashMode === "sha256" ? sha256Utf8 : legacyFnv64V1;
  if (
    artifactText === undefined ||
    hash(artifactText) !== certificate.artifactHash
  ) {
    failures.push("Artifact hash mismatch.");
  }
};

/** Independently replays every kernel proof inside a release certificate and checks artifact hash integrity without trusting the build machine. */
export const verifyReleaseCertificate = (
  certificate: unknown,
  artifactText?: string
): {
  readonly valid: boolean;
  readonly checked: number;
  readonly failures: readonly string[];
} => {
  if (
    !isPlainObject(certificate) ||
    certificate.kind !== "lion-release-certificate" ||
    !Array.isArray(certificate.entries) ||
    certificate.entries.length === 0
  ) {
    const failures = ["Malformed release certificate."];
    return { valid: false, checked: 0, failures };
  }
  const failures: string[] = [];
  verifyReleaseCertArtifactHash(certificate, artifactText, failures);
  let checked = 0;
  const names = new Set<string>();
  for (const entry of certificate.entries) {
    if (
      !(
        isPlainObject(entry) &&
        ["name", "codeHash", "interfaceHash"].every(
          (k) => typeof entry[k] === "string" && entry[k].trim()
        )
      ) ||
      typeof entry.name !== "string" ||
      names.has(entry.name) ||
      entry.verdict !== "proven" ||
      !verifyProof(entry.proof)
    ) {
      failures.push(proofSpecMsg("proof/verify", "replay", String(checked)));
      continue;
    }
    names.add(entry.name);
    checked++;
  }
  return { valid: failures.length === 0, checked, failures };
};
