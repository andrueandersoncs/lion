/** Trusted Lion rule programs, isolated from the caller. Only ground data can enter the edit list. */

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
export const digest = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
export const requireCondition: (
  condition: unknown,
  message: string
) => asserts condition = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};
export const plainCopy = <T>(input: T): T => {
  const value = JSON.parse(JSON.stringify(input)) as T;
  requireCondition(isDeepStrictEqual(input, value), "Expected JSON data");
  return value;
};
export const strict = (x: unknown, keys: string[]) =>
  requireCondition(
    x !== null &&
      typeof x === "object" &&
      !Array.isArray(x) &&
      Object.keys(x).every((k) => keys.includes(k)),
    "Invalid planner field"
  );
