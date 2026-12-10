/**
 * Spec theorem falsifiability verifier: rejects specs whose theorems survive global constant stubs
 * (`0, 1, -1, true, false, "", null`) or per-function constant, argument-projection, and
 * boolean-negation stubs (with a shrink-only brownfield ratchet in `policy/per-function-stub-baseline.json`).
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import {
  type LionModuleSpec,
  specTheoremCallsAnySymbol,
} from "./extract-ts-barrel.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";

const CONSTANT_STUBS: readonly unknown[] = [0, 1, -1, true, false, "", null];
const PER_FN_STUB_BASELINE_REL = "policy/per-function-stub-baseline.json";

const cleanParamNames = (
  params: LionModuleSpec["functions"][number]["params"]
): readonly string[] =>
  params.map((p) => p[0].replace(/^\.\.\./, "").replace(/\?$/, ""));

const stubsForFunction = (
  fn: LionModuleSpec["functions"][number]
): readonly { readonly body: unknown; readonly label: string }[] => {
  const stubs: { readonly body: unknown; readonly label: string }[] = [];
  const constVals: readonly unknown[] =
    fn.returns === "boolean"
      ? [true, false]
      : fn.returns === "number"
        ? [0, 1, -1]
        : fn.returns === "string"
          ? [""]
          : CONSTANT_STUBS;
  for (const val of constVals) {
    stubs.push({
      body: typeof val === "string" ? ["quote", val] : val,
      label: `constant stub ${JSON.stringify(val)}`,
    });
  }
  const paramNames = cleanParamNames(fn.params);
  for (let i = 0; i < paramNames.length; i += 1) {
    const pName = paramNames[i] as string;
    const pType = fn.params[i]?.[1];
    if (
      fn.body !== pName &&
      (pType === fn.returns || fn.returns === "unknown" || pType === "unknown")
    ) {
      stubs.push({
        body: pName,
        label: `argument projection (${pName})`,
      });
    }
  }
  if (fn.returns === "boolean") {
    stubs.push({
      body: ["not", fn.body],
      label: "boolean negation (not body)",
    });
  }
  return stubs;
};

const transitiveCallersOf = (
  fnName: string,
  ownFns: readonly LionModuleSpec["functions"][number][]
): ReadonlySet<string> => {
  const affected = new Set<string>([fnName]);
  const empty = new Set<string>();
  let changed = true;
  while (changed) {
    changed = false;
    for (const candidate of ownFns) {
      if (
        !affected.has(candidate.name) &&
        specTheoremCallsAnySymbol(candidate.body, affected, empty)
      ) {
        affected.add(candidate.name);
        changed = true;
      }
    }
  }
  return affected;
};

const isStubFalsified = (
  lion: Lion,
  prefixDefs: readonly unknown[],
  theorems: readonly LionModuleSpec["theorems"][number][]
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const db = newDatabase(lion);
    for (const thm of theorems) {
      const res = yield* evaluate(
        lion,
        ["begin", ...prefixDefs, ["proof/prove", thm.goal]],
        { database: db }
      );
      const rec = res.ok
        ? (res.value as {
            readonly proved?: unknown;
            readonly vacuous?: unknown;
          })
        : undefined;
      if (!res.ok || rec?.proved !== true || rec?.vacuous === true) {
        return true;
      }
    }
    return false;
  });

const loadPerFunctionStubBaseline = (
  repoRoot: string | undefined,
  specRelPath: string
): ReadonlySet<string> => {
  if (repoRoot === undefined) {
    return new Set();
  }
  const abs = join(repoRoot, PER_FN_STUB_BASELINE_REL);
  if (!existsSync(abs)) {
    return new Set();
  }
  try {
    const parsed = JSON.parse(readFileSync(abs, "utf8")) as {
      readonly functions?: Readonly<Record<string, readonly string[]>>;
    };
    const list = parsed.functions?.[specRelPath];
    return Array.isArray(list) ? new Set(list) : new Set();
  } catch {
    return new Set();
  }
};

/** Verifies global constant-stub and per-function constant/projection/boolean-negation stub falsifiability. */
export const checkSpecStubFalsifiability = (
  lion: Lion,
  spec: LionModuleSpec,
  specRelPath: string,
  repoRoot: string | undefined,
  depDefs: readonly unknown[]
): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
    const ownFns = spec.functions.filter((fn) => fn.runtimeOnly !== true);
    const proveThms = spec.theorems.filter(
      (thm) => (thm.kind ?? "prove") === "prove"
    );
    if (ownFns.length === 0 || proveThms.length === 0) {
      return [];
    }
    const ownConsts = (spec.constants ?? [])
      .filter((c) => c.runtimeOnly !== true && c.value !== undefined)
      .map((c) => ["define", c.name, c.value]);
    const failures: string[] = [];

    for (const stubVal of CONSTANT_STUBS) {
      const stubBody =
        typeof stubVal === "string" ? ["quote", stubVal] : stubVal;
      const stubDefs = ownFns.map((fn) => [
        "define",
        fn.name,
        ["lambda", cleanParamNames(fn.params), stubBody],
      ]);
      const falsified = yield* isStubFalsified(
        lion,
        [...depDefs, ...ownConsts, ...stubDefs],
        proveThms
      );
      if (!falsified) {
        failures.push(
          `spec "${specRelPath}" fails constant-stub falsifiability: all theorems still pass when every spec function is stubbed to ${JSON.stringify(stubVal)}`
        );
        return failures;
      }
    }

    const baselinedFns = loadPerFunctionStubBaseline(repoRoot, specRelPath);
    const realFnDefs = ownFns.map((fn) => [
      "define",
      fn.name,
      ["lambda", cleanParamNames(fn.params), fn.body],
    ]);
    const emptyConsts = new Set<string>();
    const checkedBaselineHits = new Set<string>();
    for (let idx = 0; idx < ownFns.length; idx += 1) {
      const fn = ownFns[idx] as LionModuleSpec["functions"][number];
      if (fn.export === false) {
        continue;
      }
      const affected = transitiveCallersOf(fn.name, ownFns);
      const relevantThms = proveThms.filter((thm) =>
        specTheoremCallsAnySymbol(thm.goal, affected, emptyConsts)
      );
      if (relevantThms.length === 0) {
        continue;
      }
      const params = cleanParamNames(fn.params);
      let survivingStub: string | undefined;
      for (const stub of stubsForFunction(fn)) {
        const mutatedDefs = realFnDefs.map((def, i) =>
          i === idx ? ["define", fn.name, ["lambda", params, stub.body]] : def
        );
        const falsified = yield* isStubFalsified(
          lion,
          [...depDefs, ...ownConsts, ...mutatedDefs],
          relevantThms
        );
        if (!falsified) {
          survivingStub = stub.label;
          break;
        }
      }
      if (survivingStub !== undefined) {
        if (baselinedFns.has(fn.name)) {
          checkedBaselineHits.add(fn.name);
        } else {
          failures.push(
            `spec "${specRelPath}" function "${fn.name}" fails per-function stub falsifiability: all theorems still pass when "${fn.name}" is replaced by ${survivingStub}`
          );
        }
      } else if (baselinedFns.has(fn.name)) {
        failures.push(
          `spec "${specRelPath}" function "${fn.name}" now passes per-function stub falsifiability — remove it from ${PER_FN_STUB_BASELINE_REL} to lock in the ratchet`
        );
      }
    }
    for (const staleName of baselinedFns) {
      if (
        !(
          checkedBaselineHits.has(staleName) ||
          ownFns.some((fn) => fn.name === staleName)
        )
      ) {
        failures.push(
          `spec "${specRelPath}" lists removed function "${staleName}" in ${PER_FN_STUB_BASELINE_REL} — remove stale entry`
        );
      }
    }
    return failures;
  });
