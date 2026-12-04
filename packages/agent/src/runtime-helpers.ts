// Generated from specs/agent/runtime-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure shell environment scrubbing, memory workspace prefix listing, and uniform head+tail middle truncation with lossless spill callback for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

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

export const listMemoryEntries = (files: ReadonlyMap<string, string>, prefix: string): readonly string[] => {
  const normalized = normalizeMemoryPrefix(prefix);
  const entries = new Set<string>();
  for (const key of files.keys()) {
    if ((normalized !== "") && !(key.startsWith(normalized))) {
      continue;
    }
    const first = ((key.slice(normalized.length)).split("/"))[0];
    if ((first !== undefined) && (first !== "")) {
      entries.add(first);
    }
  }
  return (Array.from(entries)).sort();
};

/** Filters environment variables for opt-in shell-exec subprocesses, stripping sensitive credential keys by default. */
export const filterShellEnv = (sourceEnv: Readonly<Record<string, string | undefined>>, policy: ShellEnvironmentPolicy = {}): Record<string, string> => {
  const inherit = policy.inherit ?? "all";
  const allow = new Set((policy.allowEnvKeys ?? []));
  const out = {  } as Record<string, string>;
  if (inherit !== "none") {
    for (const [key, value] of Object.entries(sourceEnv)) {
      if (value === undefined) {
        continue;
      }
      if ((inherit === "core") && !(CORE_SHELL_ENV_KEYS.has(key)) && !(allow.has(key))) {
        continue;
      }
      if (SENSITIVE_ENV_KEY_RE.test(key) && !(allow.has(key))) {
        continue;
      }
      out[key] = value;
    }
  }
  if (policy.extraEnv !== undefined) {
    for (const [key, value] of Object.entries(policy.extraEnv)) {
      out[key] = value;
    }
  }
  return out;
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

/** Uniform head+tail middle truncation preserving leading context and trailing diagnostics, with an optional lossless spill callback. */
export const truncateMiddleWithSpill = (value: unknown, options: MiddleTruncateOptions): unknown => {
  const maxChars = Math.max(16, Math.floor(options.maxChars));
  const serialized = (typeof value) === "string" ? value : JSON.stringify((value ?? null));
  if (serialized.length <= maxChars) {
    return value;
  }
  const spillId = options.spillId;
  if ((spillId !== undefined) && (options.onSpill !== undefined)) {
    options.onSpill(spillId, serialized);
  }
  const spillRef = spillId === undefined ? "" : `; full output in tool_output_spill("${spillId}")`;
  if ((typeof value) === "string") {
    {
      let lo = 0;
      let hi = Math.max(0, maxChars);
      while (lo < hi) {
        const mid = Math.ceil(((lo + hi) / 2));
        if ((buildMiddleTextPreview(serialized, maxChars, spillRef, mid)).length <= maxChars) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      return buildMiddleTextPreview(serialized, maxChars, spillRef, lo);
    }
  }
  const makeEnvelope = (keepBudget: number) => ({ maxChars, "originalChars": serialized.length, "preview": buildMiddleTextPreview(serialized, maxChars, spillRef, keepBudget), ...((spillId === undefined ? {  } : { spillId })), "truncated": true });
  let hi = Math.max(0, maxChars);
  let lo = 0;
  while (lo < hi) {
    const mid = Math.ceil(((lo + hi) / 2));
    if ((JSON.stringify(makeEnvelope(mid))).length <= maxChars) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return makeEnvelope(lo);
};
