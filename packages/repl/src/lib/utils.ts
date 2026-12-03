// Generated from specs/repl/utils.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Class name merge helper for @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
