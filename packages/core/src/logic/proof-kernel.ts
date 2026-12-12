// Generated from specs/proof-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified structural proof-kernel checkers for trivial, lemma, cases, induction, rule-header, and absent proof records.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] verifyInductionCase agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isValidInductionBasis agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] verifyCasesProof agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] unwrapInnerProof agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isExistentialUnknown accepts well-formed some unknowns and rejects concrete values or malformed arrays (proved: true, proof/valid?: true)
 * - [prove] isAbsentProofRecord rejects forged { check: true }, bare { absent }, empty { absent, because: [] }, and { vacuous: true } (proved: true, proof/valid?: true)
 * - [prove] verifyFiniteExhaustionProof accepts all positive checkedCases >= 1 and rejects checkedCases <= 0, vacuous: true, or invalid sub-certificates (proved: true, proof/valid?: true)
 * - [prove] verifyTrivialProof accepts exact { kind: trivial, value: true } and rejects false or extra-key objects (proved: true, proof/valid?: true)
 * - [prove] verifyLemmaProof requires non-empty claim and valid subproofs (proved: true, proof/valid?: true)
 * - [prove] verifyInductionProof accepts all 4 valid bases with valid cases and rejects proved:false (proved: true, proof/valid?: true)
 * - [prove] isRuleHeader accepts matching or existential heads and rejects mismatched heads (proved: true, proof/valid?: true)
 * - [prove] unwrapInnerProof unwraps proved envelopes, preserves bare records, and rejects primitives (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

/** Whether a string names one of Lion's 4 sound induction bases. */
export const isValidInductionBasis = (basis: unknown): boolean =>
  (basis === "schema") || (basis === "list") || (basis === "integer") || (basis === "rules");

/** Whether a serialized rule header matches the derived relation head (or an existential rule head). */
export const isRuleHeader = (rawRule: unknown, headName: string): boolean => {
  if (!((Array.isArray(rawRule) && ((rawRule).length >= 3) && ((rawRule).at(0) === "rule")))) {
    return false;
  }
  const head = (rawRule).at(1);
  return Array.isArray(head) && (((head).at(0) === "exists") || ((head).at(0) === headName));
};

/** Accepts only exact `{ kind: "trivial", value: true }` with no extra keys. */
export const verifyTrivialProof = (rec: Record<string, unknown>): boolean =>
  ((Object.hasOwn(rec, "value") ? (rec).value : null) === true) && ((Object.keys(rec)).length === 2);

/** Verifies a non-empty case-split proof `{ kind: "cases", cases: [...] }`. */
export const verifyCasesProof = (rec: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  const entries = Object.hasOwn(rec, "cases") ? (rec).cases : null;
  return Array.isArray(entries) && ((entries).length > 0) && (entries).every(((item) => verifySub(item)));
};

/** Verifies a lemma composition proof `{ kind: "lemma", claim, proof, in }`. */
export const verifyLemmaProof = (rec: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  if (!(Object.hasOwn(rec, "claim"))) {
    return false;
  }
  const claimVal = Object.hasOwn(rec, "claim") ? (rec).claim : null;
  return !((((claimVal) === null) || ((claimVal) === undefined))) && (claimVal !== "") && verifySub((Object.hasOwn(rec, "proof") ? (rec).proof : null)) && verifySub((Object.hasOwn(rec, "in") ? (rec).in : null));
};

/** Verifies a single induction case entry carrying either `proof` or non-empty `certificates`. */
export const verifyInductionCase = (entry: unknown, verifySub: (sub: unknown) => boolean): boolean => {
  if (!(isPlainObject(entry) && typeof ((Object.hasOwn(entry, "case") ? (entry).case : null)) === "string")) {
    return false;
  }
  if (Object.hasOwn(entry, "proof")) {
    return verifySub((Object.hasOwn(entry, "proof") ? (entry).proof : null));
  }
  if (Object.hasOwn(entry, "certificates")) {
    const certs = Object.hasOwn(entry, "certificates") ? (entry).certificates : null;
    return Array.isArray(certs) && ((certs).length > 0) && (certs).every(((c) => verifySub(c)));
  }
  return false;
};

/** Verifies a structural/mathematical induction certificate `{ kind: "induction", basis, target, cases }`. */
export const verifyInductionProof = (rec: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  if (((Object.hasOwn(rec, "proved") ? (rec).proved : null) === false) || !(isValidInductionBasis((Object.hasOwn(rec, "basis") ? (rec).basis : null)))) {
    return false;
  }
  const tgt = Object.hasOwn(rec, "target") ? (rec).target : null;
  const caseList = Object.hasOwn(rec, "cases") ? (rec).cases : null;
  const validTarget = (typeof (tgt) === "string") || (Array.isArray(tgt) && ((tgt).length > 0) && (tgt).every(((t) => typeof (t) === "string")));
  return validTarget && Array.isArray(caseList) && ((caseList).length > 0) && (caseList).every(((entry) => verifyInductionCase(entry, verifySub)));
};

/** Verifies a non-empty finite-domain exhaustion certificate `{ kind: "finite-exhaustion", checkedCases >= 1, certificates? }`. */
export const verifyFiniteExhaustionProof = (rec: Record<string, unknown>, verifySub: (sub: unknown) => boolean): boolean => {
  const checked = Object.hasOwn(rec, "checkedCases") ? (rec).checkedCases : 0;
  const certs = Object.hasOwn(rec, "certificates") ? (rec).certificates : null;
  return ((Object.hasOwn(rec, "kind") ? (rec).kind : null) === "finite-exhaustion") && ((Object.hasOwn(rec, "vacuous") ? (rec).vacuous : false) !== true) && (typeof (checked) === "number" && Number.isFinite(checked)) && Number.isInteger(checked) && (checked >= 1) && ((certs === null) || (Array.isArray(certs) && ((certs).length > 0) && (certs).every(((c) => verifySub(c)))));
};

/** Accepts only single-key `{ same: [a, b] }` or non-vacuous justified `{ absent, certificate|induction|exhaustion|non-empty because }` records; rejects forged `{ check: true }`, empty `because: []`, and `vacuous: true`. */
export const isAbsentProofRecord = (rec: Record<string, unknown>): boolean => {
  const becauseList = Object.hasOwn(rec, "because") ? (rec).because : null;
  if ((Object.hasOwn(rec, "vacuous") ? (rec).vacuous : false) === true) {
    return false;
  }
  return (Object.hasOwn(rec, "same") && ((Object.keys(rec)).length === 1)) || (Object.hasOwn(rec, "absent") && (Object.hasOwn(rec, "certificate") || Object.hasOwn(rec, "induction") || Object.hasOwn(rec, "exhaustion") || (Object.hasOwn(rec, "because") && Array.isArray(becauseList) && ((becauseList).length > 0))));
};

/** Unwraps a `{ proved: true, proof: { ... } }` envelope when present, returning the inner certificate record or `undefined` for non-object values. */
export const unwrapInnerProof = (value: unknown): Record<string, unknown> | undefined => {
  if (!(isPlainObject(value))) {
    return undefined;
  }
  const inner = Object.hasOwn(value, "proof") ? (value).proof : undefined;
  if (((Object.hasOwn(value, "proved") ? (value).proved : false) === true) && isPlainObject(inner)) {
    return inner;
  }
  return value;
};

/** Whether a value is a well-formed chase existential unknown term `["some", "?var", goal]`. */
export const isExistentialUnknown = (value: unknown): boolean =>
  Array.isArray(value) && ((value).length === 3) && ((value).at(0) === "some") && (typeof ((value).at(1)) === "string") && ((value).at(1)).startsWith("?") && Array.isArray((value).at(2));
