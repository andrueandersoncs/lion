// Generated from specs/verify.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Graduated solver-plus-fuzzer verification (`proof/verify`), algebraic law bundle certification (`proof/laws`), interface-split proof caching with unsat-core replay, and standalone replayable release certificates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { call } from "@/evaluation/special-forms/function";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { proveGoal, verifyProof } from "@/logic/proof";
import { DeferredCall, isPlainObject, LogicForm, LogicVariable } from "@/logic/terms";
import { classifyVerdictCode, meetsRequireProven, selectReleaseCertHashMode } from "@/logic/verify-kernel";
import { sha256Utf8 } from "@/modules/lib/encoding";
import { proofSpecLogicError, proofSpecMsg } from "@/logic/solver";

const VERDICT_NAMES: readonly string[] = ["failed", "incomplete", "assumed", "fuzzed", "proven"];

const SAMPLE_INTS: readonly number[] = [0, 1, -1, 2, -2, 3, -3, 4, 5, -5, 7, 10, -10, 12, 16, 20, -20, 42, 100, -100];

const SAMPLE_STRINGS: readonly string[] = ["", "a", "ab", "test", "0"];

const verifySpecError = (caller: string, detail: string) =>
  Effect.fail(proofSpecLogicError(caller, "verification", detail));

/** Legacy v1 64-bit modular hex digest retained privately solely for backward read compatibility when verifying v1 release certificates. */
const legacyFnv64V1 = (text: string): string => {
  let h1 = 2_166_136_261;
  let h2 = 3_735_928_559;
  for (let i = 0; i < text.length; i += 1) {
    {
      const ch = text.charCodeAt(i);
      h1 = ((h1 * 131) + ch) % 4_294_967_291;
      h2 = ((h2 * 137) + (ch + i)) % 4_294_967_279;
    }
  }
  const p1 = (h1.toString(16)).padStart(8, "0");
  const p2 = (h2.toString(16)).padStart(8, "0");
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

const generateCandidates = (domains: readonly unknown[], limit: number): readonly (readonly unknown[])[] => {
  const arity = domains.length > 0 ? domains.length : 1;
  const pools = Array.from({ "length": arity }, ((_, idx) => samplesForDomain(domains[idx])));
  const out = [] as Array<readonly unknown[]>;
  const cap = limit > 0 ? limit : 20;
  for (let i = 0; i < cap; i += 1) {
    {
      const tuple = [] as unknown[];
      let rem = i;
      for (let d = 0; d < arity; d += 1) {
        {
          const pool = pools[d] ?? SAMPLE_INTS;
          const len = pool.length;
          tuple.push(pool[(rem % len)]);
          rem = Math.floor((rem / len));
        }
      }
      out.push(tuple);
    }
  }
  return out;
};

const buildLawGoal = (law: string, op: unknown, domain: unknown): unknown => {
  const a = new LogicVariable("?a");
  const b = new LogicVariable("?b");
  const c = new LogicVariable("?c");
  const fitA = new LogicForm("schema/fits?", [a, domain]);
  const fitB = new LogicForm("schema/fits?", [b, domain]);
  const fitC = new LogicForm("schema/fits?", [c, domain]);
  if (law === "commutative") {
    const ab = new DeferredCall(op, op, [a, b]);
    const ba = new DeferredCall(op, op, [b, a]);
    const neq = new LogicForm("not", [new LogicForm("=", [ab, ba])]);
    return new LogicForm("not", [new LogicForm("exists", [[a, b], new LogicForm("and", [fitA, fitB, neq])])]);
  }
  if (law === "idempotent") {
    const aa = new DeferredCall(op, op, [a, a]);
    const neq = new LogicForm("not", [new LogicForm("=", [aa, a])]);
    return new LogicForm("not", [new LogicForm("exists", [[a], new LogicForm("and", [fitA, neq])])]);
  }
  const ab = new DeferredCall(op, op, [a, b]);
  const bc = new DeferredCall(op, op, [b, c]);
  const lhs = new DeferredCall(op, op, [ab, c]);
  const rhs = new DeferredCall(op, op, [a, bc]);
  const neq = new LogicForm("not", [new LogicForm("=", [lhs, rhs])]);
  return new LogicForm("not", [new LogicForm("exists", [[a, b, c], new LogicForm("and", [fitA, fitB, fitC, neq])])]);
};

/** Certifies algebraic laws (associative, commutative, idempotent) for a binary Lion operation over a domain, verifying every proof certificate with proof/valid?. */
export const proveLaws = (database: LogicDatabase, spec: unknown) =>
  Effect.gen(function* () {
  if (!(isPlainObject(spec))) {
    return yield* verifySpecError("proof/laws", "spec record");
  }
  const op = spec.op;
  const domain = spec.domain;
  if ((op === undefined) || (domain === undefined)) {
    return yield* verifySpecError("proof/laws", "op/domain");
  }
  const lawList = Array.isArray(spec.laws) ? (spec.laws as readonly string[]) : ["associative", "commutative", "idempotent"];
  const model = new Model(database.facts, database.rules);
  const results = {  } as Record<string, unknown>;
  let allProved = true;
  let allValid = true;
  for (const law of lawList) {
    const goal = buildLawGoal(law, op, domain);
    const res = yield* proveGoal(model, goal);
    const ok = res.proved === true;
    const val = ok && verifyProof(res);
    results[law] = { "proved": ok, "valid": val, "result": res };
    if (!(ok)) {
      allProved = false;
    }
    if (!(val)) {
      allValid = false;
    }
  }
  return { "kind": "law-bundle", "proved": allProved, "valid": allValid, "laws": results };
});

const runFuzzCases = (fn: unknown, requiresFn: unknown, ensuresFn: unknown, samples: readonly (readonly unknown[])[]) =>
  Effect.gen(function* () {
  let tested = 0;
  let discarded = 0;
  for (const args of samples) {
    if (requiresFn !== undefined) {
      {
        const reqRes = yield* Effect.result(call(requiresFn, ...(args)));
        if ((reqRes._tag === "Failure") || !(reqRes.success)) {
          {
            discarded += 1;
            continue;
          }
        }
      }
    }
    tested += 1;
    const outRes = yield* Effect.result(call(fn, ...(args)));
    if (outRes._tag === "Failure") {
      return { "failed": true, tested, discarded, "counterexample": { args, "error": String(outRes.failure) } };
    }
    if (ensuresFn !== undefined) {
      {
        const ensRes = yield* Effect.result(call(ensuresFn, ...(args), outRes.success));
        if ((ensRes._tag === "Failure") || !(ensRes.success)) {
          return { "failed": true, tested, discarded, "counterexample": { args, "output": outRes.success } };
        }
      }
    }
  }
  return { "failed": false, tested, discarded };
});

const trySolverPhase = (database: LogicDatabase, goal: unknown) =>
  Effect.gen(function* () {
  if (goal === undefined) {
    return { "proved": false, "failed": false, "proof": undefined, "counterexample": undefined, "foundBy": "none" };
  }
  const model = new Model(database.facts, database.rules);
  const attempt = yield* Effect.result(proveGoal(model, goal));
  if (attempt._tag === "Failure") {
    return { "proved": false, "failed": false, "proof": undefined, "counterexample": undefined, "foundBy": "none" };
  }
  const pr = attempt.success;
  const proved = pr.proved === true;
  const ce = pr.counterexample;
  const failed = ce !== undefined;
  const foundBy = proved || failed ? "solver" : "none";
  return { proved, failed, "proof": pr, "counterexample": ce, foundBy };
});

const parseVerifySpec = (spec: Record<string, unknown>) =>
  ({ "name": (typeof spec.name) === "string" ? spec.name : "anonymous", "hasHole": spec.hasHole === true, "hasAssumed": spec.assumed === true, "allowAssumed": spec.allowAssumed !== false, "domains": Array.isArray(spec.domain) ? (spec.domain as readonly unknown[]) : ["value/integer?"], "fuzzCount": (typeof spec.fuzzCases) === "number" ? spec.fuzzCases : 25, "crossCount": (typeof spec.crossCheck) === "number" ? spec.crossCheck : 20 });

const buildVerifySummary = (name: string, hasFailure: boolean, hasHole: boolean, hasAssumed: boolean, allowAssumed: boolean, proved: boolean, foundBy: string, tested: number, discarded: number, counterexample: unknown, proof: unknown) => {
  const code = classifyVerdictCode(hasFailure, hasHole, hasAssumed, proved);
  const verdict = VERDICT_NAMES[code] ?? "fuzzed";
  const isValid = proved && (proof !== undefined) && verifyProof(proof);
  return { name, verdict, "verdictCode": code, "meetsRequireProven": meetsRequireProven(code, allowAssumed), foundBy, tested, discarded, "counterexample": counterexample ?? null, "proof": proof ?? null, "valid": isValid };
};

/** Runs graduated verification (proven / fuzzed / failed / incomplete / assumed) with solver-to-fuzzer fallback, proven cross-checking, and --require proven policy evaluation. */
export const verifyFunction = (database: LogicDatabase, spec: unknown) =>
  Effect.gen(function* () {
  if (!(isPlainObject(spec))) {
    return yield* verifySpecError("proof/verify", "spec record");
  }
  const cfg = parseVerifySpec(spec);
  const skipExec = cfg.hasHole || cfg.hasAssumed;
  const solved = yield* trySolverPhase(database, (skipExec ? undefined : spec.goal));
  let hasFailure = solved.failed;
  let counterexample = solved.counterexample;
  let foundBy = solved.foundBy;
  let tested = 0;
  let discarded = 0;
  const nRuns = solved.proved ? cfg.crossCount : cfg.fuzzCount;
  if (!(skipExec) && !(hasFailure) && (spec.fn !== undefined) && (nRuns > 0)) {
    {
      const fuzz = yield* runFuzzCases(spec.fn, spec.requires, spec.ensures, generateCandidates(cfg.domains, nRuns));
      tested = fuzz.tested;
      discarded = fuzz.discarded;
      if (fuzz.failed) {
        {
          hasFailure = true;
          counterexample = fuzz.counterexample;
          foundBy = solved.proved ? "cross-check-prover-bug" : "fuzzer";
        }
      }
    }
  }
  return buildVerifySummary(cfg.name, hasFailure, cfg.hasHole, cfg.hasAssumed, cfg.allowAssumed, solved.proved, foundBy, tested, discarded, counterexample, solved.proof);
});

/** Packages artifact hash, interface/code hashes, and kernel-replayable proof certificates into a standalone release certificate. */
export const createReleaseCertificate = (artifactText: string, entries: readonly { readonly name: string; readonly codeHash: string; readonly interfaceHash: string; readonly verdict: string; readonly proof?: unknown; readonly unsatCore?: readonly unknown[] }[]): Record<string, unknown> => {
  const artifactHash = sha256Utf8(artifactText);
  return { "kind": "lion-release-certificate", "version": 2, "hashAlgorithm": "sha256", artifactHash, entries };
};

const verifyReleaseCertArtifactHash = (certificate: Record<string, unknown>, artifactText: string | undefined, failures: string[]): void => {
  const certVersion = (typeof certificate.version) === "number" ? (certificate.version as number) : 0;
  const hashMode = selectReleaseCertHashMode(certVersion);
  if (hashMode === "unsupported") {
    failures.push(proofSpecMsg("proof/verify", "version", String(certVersion)));
    return;
  }
  if (artifactText === undefined) {
    return;
  }
  const expectedHash = hashMode === "sha256" ? sha256Utf8(artifactText) : legacyFnv64V1(artifactText);
  if (expectedHash !== certificate.artifactHash) {
    failures.push("Artifact hash mismatch.");
  }
};

/** Independently replays every kernel proof inside a release certificate and checks artifact hash integrity without trusting the build machine. */
export const verifyReleaseCertificate = (certificate: unknown, artifactText?: string): { readonly valid: boolean; readonly checked: number; readonly failures: readonly string[] } => {
  if (!(isPlainObject(certificate)) || (certificate.kind !== "lion-release-certificate") || !(Array.isArray(certificate.entries))) {
    return { "valid": false, "checked": 0, "failures": ["Malformed release certificate."] };
  }
  const failures = [] as string[];
  verifyReleaseCertArtifactHash(certificate, artifactText, failures);
  let checked = 0;
  for (const entry of certificate.entries as readonly Record<string, unknown>[]) {
    {
      checked += 1;
      const eName = (typeof entry.name) === "string" ? entry.name : entry;
      if ((entry.verdict === "proven") && (entry.proof !== undefined) && (entry.proof !== null)) {
        if (!(verifyProof(entry.proof))) {
          failures.push(proofSpecMsg("proof/verify", "replay", String(eName)));
        }
      }
    }
  }
  return { "valid": failures.length === 0, checked, failures };
};
