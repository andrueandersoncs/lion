// Generated from specs/metrics/cli-args-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified decision kernel classifying CLI tokens (--, --opt=value, --opt, --flag, positional) and checking flag membership.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyLongOptionToken distinguishes --, positionals, --opt=value, --opt, and boolean flags (proved: true, proof/valid?: true)
 * - [prove] extractOptionName and extractInlineOptionValue split on first '=' while preserving embedded '=' characters (proved: true, proof/valid?: true)
 * - [prove] isKnownFlagName accepts listed flags and rejects unknown flags (proved: true, proof/valid?: true)
 */

/** Classifies a single CLI token against known value-taking option names: '--' is terminator, non-'--' is positional, '--opt=val' for known opt is option-inline, '--opt' for known opt is option-next, and any other '--...' token is flag. */
export const classifyLongOptionToken = (word: string, options: readonly string[]): "terminator" | "positional" | "option-inline" | "option-next" | "flag" => {
  if (word === "--") {
    return "terminator";
  }
  if (!((word).startsWith("--"))) {
    return "positional";
  }
  const body = (word).slice(2);
  const eqIdx = (body).indexOf("=");
  if ((eqIdx > 0) && (options).includes((body).slice(0, eqIdx))) {
    return "option-inline";
  }
  if ((options).includes(body)) {
    return "option-next";
  }
  return "flag";
};

/** Extracts the option name from '--opt=value' or '--opt'. */
export const extractOptionName = (word: string): string => {
  const body = (word).slice(2);
  const eqIdx = (body).indexOf("=");
  if (eqIdx > 0) {
    return (body).slice(0, eqIdx);
  }
  return body;
};

/** Extracts the value portion after the first '=' in '--opt=value', preserving any additional '=' characters inside the value. */
export const extractInlineOptionValue = (word: string): string => {
  const body = (word).slice(2);
  const eqIdx = (body).indexOf("=");
  if (eqIdx > 0) {
    return (body).slice((eqIdx + 1));
  }
  return "";
};

/** Returns true iff flag is present in knownFlags. */
export const isKnownFlagName = (flag: string, knownFlags: readonly string[]): boolean =>
  (knownFlags).includes(flag);
