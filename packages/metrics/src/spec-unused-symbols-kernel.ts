// Generated from specs/metrics/spec-unused-symbols-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel governing Lion spec import alias resolution, export local binding extraction, compiler-implicit helper recognition, and unused import / non-exported constant / non-exported helper function classification.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] importLocalBindingName resolves plain, aliased, and inline type-prefixed specifiers (proved: true, proof/valid?: true)
 * - [prove] exportLocalBindingName resolves local left-hand bindings for plain, aliased, and type-prefixed exports (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedConstant never flags exported or referenced constants (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedConstant flags unreferenced non-exported constants and exempts _-prefixed side-effect bindings (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedFunction never flags exported or referenced functions (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedFunction flags unreferenced non-exported functions including _-prefixed helpers and ignores empty names (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedImport flags non-empty unreferenced imports and never flags referenced or empty bindings (proved: true, proof/valid?: true)
 * - [prove] compiler-implicit Effect and ownGet recognizers match exact compiler emission conditions (proved: true, proof/valid?: true)
 * - [invariant] liveness reachability fixpoint preserves monotonic bounds and exact flagged complement (proved: true, proof/valid?: true)
 * - [invariant] joint constant and helper-function liveness fixpoint preserves per-kind and total symbol partitions (proved: true, proof/valid?: true)
 */

/** Trims an import or export specifier and strips a leading `type ` modifier if present. */
export const stripLeadingTypePrefix = (raw: string): string => {
  const trimmed = (raw).trim();
  if ((trimmed).startsWith("type ")) {
    return ((trimmed).slice(5)).trim();
  }
  return trimmed;
};

/** Extracts the local bound identifier introduced by a spec import specifier (handling plain names, `foo as bar` aliases, and inline `type Foo as Bar` modifiers). */
export const importLocalBindingName = (raw: string): string => {
  const cleaned = stripLeadingTypePrefix(raw);
  const asIdx = (cleaned).indexOf(" as ");
  if (asIdx >= 0) {
    return ((cleaned).slice((asIdx + 4))).trim();
  }
  return cleaned;
};

/** Extracts the local referenced identifier from a spec exportNames entry (returning the left-hand symbol before ` as ` when aliased). */
export const exportLocalBindingName = (raw: string): string => {
  const cleaned = stripLeadingTypePrefix(raw);
  const asIdx = (cleaned).indexOf(" as ");
  if (asIdx >= 0) {
    return ((cleaned).slice(0, asIdx)).trim();
  }
  return cleaned;
};

/** Returns true iff a non-exported constant name uses the conventional leading `_` prefix to denote an intentionally ignored module-init side-effect binding. */
export const isSideEffectBindingName = (name: string): boolean =>
  (name).startsWith("_");

/** Returns true iff an import introduces a non-empty local binding name that is not referenced by any live root in the spec. */
export const shouldFlagUnusedImport = (localName: string, isReferenced: boolean): boolean =>
  ((localName).length > 0) && !(isReferenced);

/** Returns true iff a spec constant is non-exported, non-underscore-prefixed, and not reachable from any live root in the spec. */
export const shouldFlagUnusedConstant = (name: string, isExported: boolean, isReferenced: boolean): boolean =>
  ((name).length > 0) && !(isExported) && !(isSideEffectBindingName(name)) && !(isReferenced);

/** Returns true iff a spec helper function is non-exported and not reachable from any live root in the spec (unlike constants, function declarations have no module-init side effect so leading `_` does not exempt dead functions). */
export const shouldFlagUnusedFunction = (name: string, isExported: boolean, isReferenced: boolean): boolean =>
  ((name).length > 0) && !(isExported) && !(isReferenced);

/** Returns true iff a Lion spec call head implicitly compiles to an `Effect.*` reference. */
export const isImplicitEffectOp = (head: string): boolean =>
  (head).startsWith("effect/");

/** Returns true iff a Lion spec call implicitly compiles to `ownGet(...)` under `dynamicTypes: true` (3-argument `object/get`, i.e. 4-element form). */
export const isImplicitOwnGetOp = (head: string, dynamicTypes: boolean, formLength: number): boolean =>
  dynamicTypes && (head === "object/get") && (formLength >= 4);

/** Advances the monotonic liveness fixpoint counter by 1 when below total symbols, clamping at total. */
export const nextFixpointLiveCount = (live: number, total: number): number =>
  live < total ? (live + 1) : live;
