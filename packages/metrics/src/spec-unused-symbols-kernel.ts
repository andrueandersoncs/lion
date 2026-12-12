// Generated from specs/metrics/spec-unused-symbols-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel governing Lion spec import alias resolution, export local binding extraction, private type/interface header parsing, compiler-implicit helper recognition, and unused import / non-exported constant / non-exported helper function / non-exported class / private: type and interface classification.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] nextFixpointLiveCount agrees with its boundary and decision cases (proved: true, proof/valid?: true)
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
 * - [prove] isPrivateTypeDecl, typeDeclLocalName, and typeDeclHeaderTail resolve plain, generic, constrained, and extends headers (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedClass never flags exported or referenced classes (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedClass flags unreferenced non-exported classes including _-prefixed names and ignores empty names (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedPrivateType never flags public or referenced interface/type declarations (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedPrivateType flags unreferenced private: plain, generic, and _-prefixed keys and ignores empty private: keys (proved: true, proof/valid?: true)
 * - [invariant] unified 4-kind private liveness fixpoint preserves monotonic bounds and per-kind symbol partitions (proved: true, proof/valid?: true)
 * - [prove] genericValuePrefix and genericTypeArgSuffix strictly partition value prefixes from generic type arguments at `<` without masking (proved: true, proof/valid?: true)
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

/** Returns true iff a Lion spec interfaces/types key uses the `private:` visibility prefix emitted without `export` by lion-compiler. */
export const isPrivateTypeDecl = (raw: string): boolean =>
  (raw).startsWith("private:");

/** Strips a leading `private:` prefix from a Lion spec interface or type key and trims surrounding whitespace. */
export const stripPrivateTypePrefix = (raw: string): string =>
  isPrivateTypeDecl(raw) ? ((raw).slice(8)).trim() : (raw).trim();

/** Returns the end offset of the leading declared identifier in a trimmed interface/type declaration header (stopping at `<` or space). */
const typeDeclIdentEnd = (body: string): number => {
  const ltIdx = (body).indexOf("<");
  const spIdx = (body).indexOf(" ");
  if ((ltIdx >= 0) && (spIdx >= 0)) {
    if (ltIdx < spIdx) {
      return ltIdx;
    }
    return spIdx;
  }
  if (ltIdx >= 0) {
    return ltIdx;
  }
  if (spIdx >= 0) {
    return spIdx;
  }
  return (body).length;
};

/** Extracts the declared local type or interface identifier from a Lion spec interfaces/types key (stripping any leading `private:` prefix and trailing generic parameters or `extends` clauses). */
export const typeDeclLocalName = (raw: string): string => {
  const body = stripPrivateTypePrefix(raw);
  return ((body).slice(0, typeDeclIdentEnd(body))).trim();
};

/** Extracts the remainder of an interface/type declaration header after its declared identifier (such as generic type parameter constraints `<T extends Foo>` or `extends Bar` clauses) without including the `private:` prefix or declared identifier itself. */
export const typeDeclHeaderTail = (raw: string): string => {
  const body = stripPrivateTypePrefix(raw);
  return (body).slice(typeDeclIdentEnd(body));
};

/** Returns true iff a spec class is non-exported and not reachable from any live root in the spec (unlike constants, class declarations have no module-init side-effect `_` exemption). */
export const shouldFlagUnusedClass = (name: string, isExported: boolean, isReferenced: boolean): boolean =>
  ((name).length > 0) && !(isExported) && !(isReferenced);

/** Returns true iff a spec interface or type alias key uses the `private:` prefix, declares a non-empty local identifier, and is not reachable from any live root in the spec. */
export const shouldFlagUnusedPrivateType = (rawKey: string, isReferenced: boolean): boolean =>
  isPrivateTypeDecl(rawKey) && ((typeDeclLocalName(rawKey)).length > 0) && !(isReferenced);

/** Returns true iff a Lion spec call head implicitly compiles to an `Effect.*` reference. */
export const isImplicitEffectOp = (head: string): boolean =>
  (head).startsWith("effect/");

/** Returns true iff a Lion spec call implicitly compiles to `ownGet(...)` under `dynamicTypes: true` (3-argument `object/get`, i.e. 4-element form). */
export const isImplicitOwnGetOp = (head: string, dynamicTypes: boolean, formLength: number): boolean =>
  dynamicTypes && (head === "object/get") && (formLength >= 4);

/** Advances the monotonic liveness fixpoint counter by 1 when below total symbols, clamping at total. */
export const nextFixpointLiveCount = (live: number, total: number): number =>
  live < total ? (live + 1) : live;

/** Extracts the root identifier prefix before the first `.` when `.` appears after index 0 (e.g. `Foo` from `Foo.bar`), or `""` when no non-empty dotted root prefix exists. */
export const extractDottedRootPrefix = (raw: string): string => {
  const dotIdx = (raw).indexOf(".");
  if (dotIdx > 0) {
    return (raw).slice(0, dotIdx);
  }
  return "";
};

/** Extracts the trimmed value/callee prefix before `<` from a potentially generic call head or callee string (e.g. `ns.fn` from `ns.fn<T>`), returning the trimmed input when no `<` is present. */
export const genericValuePrefix = (raw: string): string => {
  const ltIdx = (raw).indexOf("<");
  if (ltIdx >= 0) {
    return ((raw).slice(0, ltIdx)).trim();
  }
  return (raw).trim();
};

/** Extracts the trailing generic type-argument slice starting at the first `<` (e.g. `<A, B>` from `map<A, B>`), returning `""` when no `<` is present so leading method/callee names never leak into type-argument tokenization. */
export const genericTypeArgSuffix = (raw: string): string => {
  const ltIdx = (raw).indexOf("<");
  if (ltIdx >= 0) {
    return (raw).slice(ltIdx);
  }
  return "";
};
