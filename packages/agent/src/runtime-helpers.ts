// Generated from specs/agent/runtime-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure shell environment scrubbing, memory workspace prefix listing, and uniform head+tail middle truncation with lossless spill callback for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

export { filterShellEnv, listMemoryEntries, truncateMiddleWithSpill } from "./context-helpers.ts";

export interface ShellEnvironmentPolicy {
  readonly allowEnvKeys?: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly inherit?: "all" | "core" | "none";
}

export interface MiddleTruncateOptions {
  readonly maxChars: number;
  readonly onSpill?: (spillId: string, fullText: string) => void;
  readonly spillId?: string;
}

const SENSITIVE_ENV_KEY_RE = /(?:^|_)(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)(?:$|_)/i;

const CORE_SHELL_ENV_KEYS = new Set(["HOME", "LANG", "LC_ALL", "PATH", "PWD", "SHELL", "TERM", "TMPDIR", "TZ", "USER"]);

export const normalizeMemoryPrefix = (prefix: string): string => {
  if ((prefix === ".") || (prefix === "") || (prefix === "/")) {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

const buildMiddleTextPreview = (serialized: string, maxChars: number, spillRef: string, keepBudget: number): string => {
  const budget = Math.max(0, keepBudget);
  const headLen = Math.ceil((budget / 2));
  const tailLen = Math.floor((budget / 2));
  const removed = Math.max(0, ((serialized.length - headLen) - tailLen));
  const marker = `\n…[${removed} chars truncated${spillRef}]…\n`;
  if (budget === 0) {
    return marker.slice(0, maxChars);
  }
  return `${serialized.slice(0, headLen)}${marker}${serialized.slice((serialized.length - tailLen))}`;
};
