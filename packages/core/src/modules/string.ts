/**
 * Lion standard library `string/*` string manipulation, slicing, formatting, and search.
 */

import { Effect, Schema, String as Str } from "effect";
import { atLeast, errorMessage, logicError } from "@/errors/evaluation";
import {
  base64DecodeUtf8,
  base64EncodeUtf8,
  sha256Sync,
} from "@/modules/lib/encoding";
import { numbersIn } from "@/modules/lib/numerals";
import {
  checkMaxInputLength,
  hasNestedQuantifierDepth,
  isValidMaxLength,
} from "@/modules/lib/regex-safety-kernel";
import { combining, over, overEffect, slicing } from "@/modules/lib/shared";

const regexPatternError = (name: string, kind: string, detail: string) =>
  logicError(`${name} regex error (${kind}): ${detail}.`);

const onTwo = <A>(operate: (text: string, other: string) => A) =>
  over([Schema.String, Schema.String], operate);

/** Text made as long as `length` with copies of `fill`, as JavaScript pads. */
const padding = (pad: (text: string, length: number, fill: string) => string) =>
  over([Schema.String, Schema.Int, Schema.String], pad);

/** Compiles a Unicode RegExp with only the stateless flags `i`, `m`, `s`. */
const compilePattern = (
  name: string,
  pattern: string,
  flags: string,
  global: boolean
) => {
  if (!SAFE_FLAGS.test(flags)) {
    return logicError(
      `${name} accepts only flags from "i", "m", "s", but found ${JSON.stringify(flags)}.`
    );
  }
  const uniqueFlags = [...new Set(flags)].join("");
  const effective = `${global ? "g" : ""}u${uniqueFlags}`;
  const safetyIssue = findCatastrophicRegexIssue(pattern);
  if (safetyIssue !== undefined) {
    return regexPatternError(
      name,
      "unsafe pattern",
      `${JSON.stringify(pattern)}: ${safetyIssue}`
    );
  }
  try {
    return Effect.succeed(new RegExp(pattern, effective));
  } catch (error) {
    return regexPatternError(
      name,
      "invalid pattern",
      `${JSON.stringify(pattern)}: ${errorMessage(error)}`
    );
  }
};

/** True for regex tokens that open a potentially unbounded repetition. */
const isUnboundedQuantifierChar = (ch: string | undefined): boolean =>
  ch === "*" || ch === "+" || ch === "{";

/** Updates quantifier nesting stack on closing ')' and returns a ReDoS issue message when nested unbounded quantifiers occur. */
const closeRegexGroup = (
  stack: number[],
  next: string | undefined
): string | undefined => {
  const innerQuant = stack.length > 1 ? (stack.pop() ?? 0) : 0;
  const outerUnbounded = isUnboundedQuantifierChar(next);
  if (hasNestedQuantifierDepth(innerQuant, outerUnbounded)) {
    return "nested quantifier in repeated group may cause catastrophic backtracking";
  }
  const topIdx = stack.length - 1;
  stack[topIdx] = (stack[topIdx] ?? 0) + innerQuant + (outerUnbounded ? 1 : 0);
  return undefined;
};

/** Linear-time static check rejecting regexes with nested unbounded quantifiers (star height >= 2, catastrophic ReDoS backtracking risk). */
export const findCatastrophicRegexIssue = (
  pattern: string
): string | undefined => {
  const stack = [0] as number[];
  let inClass = false;
  let escaped = false;
  let i = 0;
  while (i < pattern.length) {
    const ch = pattern[i];
    if (escaped) {
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (inClass) {
      if (ch === "]") {
        inClass = false;
      }
    } else if (ch === "[") {
      inClass = true;
    } else if (ch === "(") {
      stack.push(0);
    } else if (ch === ")") {
      const issue = closeRegexGroup(stack, pattern[i + 1]);
      if (issue !== undefined) {
        return issue;
      }
    } else if (isUnboundedQuantifierChar(ch)) {
      const topIdx = stack.length - 1;
      stack[topIdx] = (stack[topIdx] ?? 0) + 1;
    }
    i += 1;
  }
  return undefined;
};

const onPattern = <A>(
  name: string,
  global: boolean,
  run: (text: string, re: RegExp) => A
) =>
  overEffect(
    [
      Schema.String,
      Schema.String,
      Schema.String,
      Schema.Record(Schema.String, Schema.Unknown),
    ],
    (text, pattern, flags, options) => {
      if (options !== undefined) {
        for (const key of Object.keys(options)) {
          if (key !== "maxLength") {
            return regexPatternError(
              name,
              "unknown option",
              JSON.stringify(key)
            );
          }
        }
        const maxLength = options.maxLength;
        if (maxLength !== undefined) {
          if (
            typeof maxLength !== "number" ||
            !Number.isInteger(maxLength) ||
            !isValidMaxLength(maxLength)
          ) {
            return regexPatternError(
              name,
              "invalid maxLength",
              JSON.stringify(maxLength)
            );
          }
          if (!checkMaxInputLength(text.length, maxLength)) {
            return regexPatternError(
              name,
              "exceeds maxLength",
              `${text.length} > ${maxLength}`
            );
          }
        }
      }
      return Effect.map(
        compilePattern(name, pattern, flags ?? "", global),
        (re) => run(text, re)
      );
    },
    2
  );

/** Converts a RegExp match into pure JSON data (null for unmatched optional groups). */
const matchRecord = (found: RegExpMatchArray) => ({
  match: found[0] ?? "",
  index: found.index ?? 0,
  groups: found.slice(1).map((group) => group ?? null),
  named: Object.fromEntries(
    Object.entries(found.groups ?? {}).map(([key, value]) => [
      key,
      value ?? null,
    ])
  ),
});

/** Canonical text normalization for quote verification and entity matching: NFKC, typographic quotes/dashes/ellipsis to ASCII, collapsed single spaces, and trimmed ends. */
export const normalizeText = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(SINGLE_QUOTES, "'")
    .replace(DOUBLE_QUOTES, '"')
    .replace(DASHES, "-")
    .replace(ELLIPSIS, "...")
    .replace(WHITESPACE, " ")
    .trim();

const SAFE_FLAGS = /^[ims]*$/;

const SINGLE_QUOTES = /[\u2018\u2019\u201a\u201b\u2032]/g;

const DOUBLE_QUOTES = /[\u201c\u201d\u201e\u201f\u2033]/g;

const DASHES = /[\u2010-\u2015\u2212]/g;

const ELLIPSIS = /\u2026/g;

const WHITESPACE = /\s+/g;

export const module = {
  symbol: Symbol("string"),
  "equals?": onTwo((a, b) => a === b),
  lessThan: onTwo((a, b) => a < b),
  greaterThan: onTwo((a, b) => a > b),
  lessThanOrEqualTo: onTwo((a, b) => a <= b),
  greaterThanOrEqualTo: onTwo((a, b) => a >= b),
  length: over([Schema.String], Str.length),
  concat: combining(
    Schema.String,
    (texts) => Effect.succeed(texts.join("")),
    atLeast(0),
    ""
  ),
  startsWith: onTwo((text, search) => text.startsWith(search)),
  endsWith: onTwo((text, search) => text.endsWith(search)),
  includes: onTwo((text, search) => text.includes(search)),
  indexOf: onTwo((text, search) => text.indexOf(search)),
  join: over(
    [Schema.Array(Schema.String), Schema.String, Schema.String],
    (texts, between, before = between) =>
      texts.length < 2
        ? texts.join("")
        : `${(texts.slice(0, -1)).join(between)}${before}${texts.at(-1)}`,
    2
  ),
  split: onTwo((text, separator): string[] => text.split(separator)),
  chars: over([Schema.String], (text): string[] => Array.from(text)),
  trim: over([Schema.String], (text) => text.trim()),
  toLowerCase: over([Schema.String], (text) => text.toLowerCase()),
  toUpperCase: over([Schema.String], (text) => text.toUpperCase()),
  replaceAll: over(
    [Schema.String, Schema.String, Schema.String],
    (text, search, replacement) => text.replaceAll(search, () => replacement)
  ),
  slice: slicing(Schema.String),
  padStart: padding((text, length, fill) => text.padStart(length, fill)),
  padEnd: padding((text, length, fill) => text.padEnd(length, fill)),
  "matches?": onPattern("string/matches?", false, (text, re) => re.test(text)),
  match: onPattern("string/match", false, (text, re) => {
    const found = re.exec(text);
    return found === null ? null : matchRecord(found);
  }),
  matchAll: onPattern("string/matchAll", true, (text, re) =>
    Array.from(text.matchAll(re), matchRecord)
  ),
  normalize: over([Schema.String], normalizeText),
  numbers: over([Schema.String, Schema.String], numbersIn, 1),
  sha256: over([Schema.String], sha256Sync),
  "base64-encode": over([Schema.String], base64EncodeUtf8),
  "base64-decode": overEffect([Schema.String], (encoded) => {
    const decoded = base64DecodeUtf8(encoded);
    return decoded === undefined
      ? logicError(
          `string/base64-decode expects valid Base64 UTF-8 text, but found ${JSON.stringify(encoded)}.`
        )
      : Effect.succeed(decoded);
  }),
};
