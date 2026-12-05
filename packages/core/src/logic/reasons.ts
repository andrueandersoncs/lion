// Generated from specs/reasons.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Canonical explanations for why a schema cannot be listed or solved symbolically, shared across listing and the solver.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] prefixSchemaOpen prepends 'schema/open ' to any diagnostic detail (proved: true, proof/valid?: true)
 */

import { expectsSuffix } from "@/errors/evaluation";
import { show } from "@/logic/terms";

/** Prefixes a schema/open diagnostic reason with the form name. */
const prefixSchemaOpen = (detail: string): string =>
  `${"schema/open "}${detail}`;

/** A schema met again inside its own values. */
export const namesItself = (name: string): string =>
  `"${name}" names itself inside its values, so it allows values of any size`;

/** A predicate, such as a lambda, which says nothing a listing or the solver can use. */
export const isPredicate = (schema: unknown): string =>
  `${show(schema)} is a predicate, which says neither which values it accepts nor what kind they are`;

/** `schema/open` without the schema of its rest. */
export const openWithoutRest = (schema: unknown): string =>
  `${show(schema)} allows any other keys or items; give it the schema of the rest`;

/** `schema/arrayOf` without the most items a list may have. */
export const listWithoutMost = (schema: unknown, item: unknown): string =>
  `${show(schema)} allows lists of any length; give it the most items a list may have, as in ["schema/arrayOf", ${show(item)}, 3]`;

/** What `schema/open` says of a shape that is not one. */
export const notRecord = (found: unknown): string =>
  expectsSuffix("a record or a list of schemas, or a schema that names one", found);

/** The shape `schema/open` is given, when it is not one. */
export const notAShape = (shape: unknown): string =>
  prefixSchemaOpen(notRecord(shape));

/** Canonical [standing] message when a schema is referenced while still being declared. */
export const schemaBeingDeclaredMsg = (name: string, checking = false): string =>
  `Schema "${name}" is still being declared${checking ? " yet." : ""}`;

/** Canonical [standing] reason when schema/allOf has no parts. */
export const allOfNoSchemasMsg = (): string =>
  "schema/allOf of no schemas allows every value";

/** Canonical [standing] reason when a relation is used as an enumerating schema. */
export const relationBindGoalMsg = (name: string): string =>
  `"${name}" is a relation; bind the value with the relation goal ["${name}", value] instead`;

/** Canonical [standing] wrapper explaining why a schema cannot stand for its values. */
export const schemaStandsSentenceMsg = (why: string): string =>
  `A schema binds the value it checks only when it can stand for each value it allows, and here ${why}.`;

/** Canonical [standing] reason phrase when a schema cannot enumerate its values. */
export const unlistedReason = (subject: string, detail: string): string =>
  `${subject} cannot be listed (${detail})`;

/** Canonical [standing] reason when no part of schema/allOf declares a value kind. */
export const allOfNoKindMsg = (): string =>
  "no part of schema/allOf says what kind its values are";

/** Canonical [standing] reason when schema/fn cannot be shaped. */
export const schemaFnNoValuesMsg = (): string =>
  "schema/fn does not say which function values it accepts";

/** Canonical [standing] reason when schema/dependent lacks a concrete field value. */
export const dependentConcreteFieldMsg = (): string =>
  "schema/dependent requires a concrete field value to determine the rest schema";

/** Canonical [standing] reason when a schema does not specify what kind its values are. */
export const schemaNoKindMsg = (name: string): string =>
  `${name} does not say what kind its values are`;

/** Canonical [standing] reason when a shaped schema leaves no number variable open. */
export const leavesNoNumberOpenMsg = (): string =>
  "it leaves no number open";
