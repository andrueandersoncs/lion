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
