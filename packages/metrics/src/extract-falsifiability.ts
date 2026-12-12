/**
 * Spec theorem falsifiability verifier: rejects specs whose theorems survive global constant stubs
 * (`0, 1, -1, true, false, "", null`) or per-function constant, argument-projection, and
 * boolean-negation stubs.
 */

import { Effect } from "effect";
import { specTheoremCallsAnySymbol } from "./extract-grounding.ts";
import {
  definitionsForSpec,
  type LionModuleSpec,
} from "./extract-ts-barrel.ts";
import { evaluate, type Lion, newDatabase } from "./lion.ts";

const CONSTANT_STUBS: readonly unknown[] = [0, 1, -1, true, false, "", null];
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

// All function bodies in a global constant mutant have lost their dependencies.
// Keep the constants a theorem actually reads, including transitive initializers.
// Otherwise a now ill-typed callback in an unrelated constant can mask every test.
const globalDefinitions = (
  spec: LionModuleSpec,
  goal: unknown,
  body: unknown
) => {
  const constants = spec.constants ?? [];
  const live = new Set<string>();
  const reads = (expr: unknown, name: string) =>
    specTheoremCallsAnySymbol(expr, new Set(), new Set([name]));
  let previous = -1;
  while (previous !== live.size) {
    previous = live.size;
    for (const c of constants) {
      if (
        reads(goal, c.name) ||
        constants.some((d) => live.has(d.name) && reads(d.value, c.name))
      ) {
        live.add(c.name);
      }
    }
  }
  return definitionsForSpec({
    ...spec,
    constants: constants.filter((c) => live.has(c.name)),
    functions: spec.functions.map((fn) => ({ ...fn, body })),
  });
};

const isStubFalsified = (
  lion: Lion,
  definitions: (goal: unknown) => readonly unknown[],
  theorems: readonly LionModuleSpec["theorems"][number][]
): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    for (const thm of theorems) {
      const db = newDatabase(lion);
      const res = yield* evaluate(
        lion,
        ["begin", ...definitions(thm.goal), ["proof/prove", thm.goal]],
        { database: db }
      );
      const rec = res.ok
        ? (res.value as {
            readonly proved?: unknown;
            readonly unknown?: unknown;
            readonly undecided?: unknown;
            readonly vacuous?: unknown;
          })
        : undefined;
      // A crash, an empty antecedent or an indecisive proof does not refute a mutant.
      if (
        res.ok &&
        rec?.proved === false &&
        rec.vacuous !== true &&
        rec.unknown === undefined &&
        rec.undecided === undefined
      ) {
        return true;
      }
    }
    return false;
  });

/** Verifies global constant-stub and per-function constant/projection/boolean-negation stub falsifiability. */
export const checkSpecStubFalsifiability = (
  lion: Lion,
  spec: LionModuleSpec,
  specRelPath: string,
  depDefs: readonly unknown[]
): Effect.Effect<readonly string[]> =>
  Effect.gen(function* () {
    const ownFns = spec.functions.filter((fn) => fn.runtimeOnly !== true);
    const proveThms = spec.theorems.filter(
      (thm) => (thm.kind ?? "prove") === "prove"
    );
    if (ownFns.length === 0) {
      return [];
    }
    const failures: string[] = [];

    for (const stubVal of CONSTANT_STUBS) {
      const stubBody =
        typeof stubVal === "string" ? ["quote", stubVal] : stubVal;
      const falsified = yield* isStubFalsified(
        lion,
        (goal) => [...depDefs, ...globalDefinitions(spec, goal, stubBody)],
        proveThms
      );
      if (!falsified) {
        failures.push(
          `spec "${specRelPath}" fails constant-stub falsifiability: no theorem refutes the replacement when every spec function is stubbed to ${JSON.stringify(stubVal)}`
        );
        return failures;
      }
    }

    const emptyConsts = new Set<string>();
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
        failures.push(
          `spec "${specRelPath}" exported function "${fn.name}" has no executable proof obligation`
        );
        continue;
      }
      let survivingStub: string | undefined;
      for (const stub of stubsForFunction(fn)) {
        const mutatedDefs = definitionsForSpec({
          ...spec,
          functions: ownFns.map((def, i) =>
            i === idx ? { ...def, body: stub.body } : def
          ),
        });
        const falsified = yield* isStubFalsified(
          lion,
          () => [...depDefs, ...mutatedDefs],
          relevantThms
        );
        if (!falsified) {
          survivingStub = stub.label;
          break;
        }
      }
      if (survivingStub !== undefined) {
        failures.push(
          `spec "${specRelPath}" function "${fn.name}" fails per-function stub falsifiability: no theorem refutes the replacement when "${fn.name}" is replaced by ${survivingStub}`
        );
      }
    }
    return failures;
  });
