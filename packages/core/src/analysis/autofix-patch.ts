// Generated from specs/autofix-patch.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure immutable RFC 6902 JSON Pointer & JSON Patch engine for Lion autofix.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] decodePointer obeys RFC 6902 escaping order (~1 -> /, ~0 -> ~, and ~01 -> ~1 not /) (proved: true, proof/valid?: true)
 * - [prove] applyJsonPatches empty patch list is the identity function for all integers (proved: true, proof/valid?: true)
 * - [prove] replace then valueAtPointer reads back the replaced value for all integers (proved: true, proof/valid?: true)
 * - [prove] array add followed by remove at index 0 restores the original array (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

export interface JsonPatchOp {
  readonly op: "add" | "remove" | "replace";
  readonly path: string;
  readonly value?: unknown;
}

/** Decodes an RFC 6902 JSON Pointer into unescaped path segments (~1 -> /, then ~0 -> ~). */
export const decodePointer = (pointer: string): readonly string[] =>
  pointer === ""
    ? []
    : pointer
        .split("/")
        .slice(1)
        .map((segment) => segment.replaceAll("~1", "/").replaceAll("~0", "~"));

/** Reads the JSON value at an RFC 6902 pointer, or undefined if missing. */
export const valueAtPointer = (root: unknown, pointer: string): unknown =>
  decodePointer(pointer).reduce((current, key) => {
    if (Array.isArray(current)) {
      return current.at(Number(key)) ?? undefined;
    }
    if (isPlainObject(current)) {
      return Object.hasOwn(current, key) ? current[key] : undefined;
    }
    return undefined;
  }, root);

/** Immutably applies an RFC 6902 patch operation inside an array. */
const updateArrayAt = (
  items: readonly unknown[],
  head: string,
  tail: readonly string[],
  op: "add" | "remove" | "replace",
  val: unknown
): unknown[] => {
  const index = head === "-" ? items.length : Number(head);
  const prefix = items.slice(0, index);
  if (tail.length > 0) {
    return [
      ...prefix,
      ...[setAtPointer(items.at(index), tail, op, val)],
      ...items.slice(index + 1),
    ];
  }
  if (op === "remove") {
    return [...prefix, ...items.slice(index + 1)];
  }
  if (op === "add") {
    return [...prefix, ...[val], ...items.slice(index)];
  }
  return [...prefix, ...[val], ...items.slice(index + 1)];
};

/** Immutably applies an RFC 6902 patch operation inside a record. */
const updateRecordAt = (
  obj: Record<string, unknown>,
  head: string,
  tail: readonly string[],
  op: "add" | "remove" | "replace",
  val: unknown
): Record<string, unknown> => {
  if (tail.length > 0) {
    return { ...obj, [head]: setAtPointer(obj[head], tail, op, val) };
  }
  if (op === "remove") {
    return Object.fromEntries(
      Object.entries(obj).filter(([__k]) => __k !== head)
    );
  }
  return { ...obj, [head]: val };
};

/** Immutably applies a single RFC 6902 operation at decoded pointer segments. */
const setAtPointer = (
  root: unknown,
  segments: readonly string[],
  op: "add" | "remove" | "replace",
  val: unknown
): unknown => {
  if (segments.length === 0) {
    if (op === "remove") {
      return undefined;
    }
    return val;
  }
  const segHead = segments.at(0) ?? "";
  const segTail = segments.slice(1);
  if (Array.isArray(root)) {
    return updateArrayAt(root, segHead, segTail, op, val);
  }
  if (isPlainObject(root)) {
    return updateRecordAt(root, segHead, segTail, op, val);
  }
  return root;
};

/** Pure immutable RFC 6902 patch applier for Lion JSON programs. */
export const applyJsonPatches = (
  program: unknown,
  patches: readonly JsonPatchOp[]
): unknown =>
  patches.reduce(
    (current, patch) =>
      setAtPointer(
        current,
        decodePointer(patch.path),
        patch.op,
        Object.hasOwn(patch, "value") ? patch.value : undefined
      ),
    program
  );
