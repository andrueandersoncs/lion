// Generated from specs/rex/host-security.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Unified secret-environment and credential scrubbing primitives shared across @lionlang/rex, @lionlang/agent, and @lionlang/cli (replacing 5 divergent secret-env and credential scrubbers).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { matchesRexEnvAllowlistEntry } from "./supervision-kernel.ts";

export interface SafeSubprocessEnvOptions {
  readonly allowEnvKeys?: readonly string[];
  readonly allowLionPrefix?: boolean;
  readonly extraAllowlist?: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly inherit?: "all" | "core" | "none";
}

export const CORE_SUBPROCESS_ENV_KEYS: ReadonlySet<string> = new Set<string>(["HOME", "LANG", "LC_ALL", "LC_CTYPE", "PATH", "PWD", "SHELL", "TERM", "TMPDIR", "TZ", "USER"]);

export const SENSITIVE_ENV_NAME_RE: RegExp = /(?:TOKEN|KEY|SECRET|PASSW|CREDENTIAL|COOKIE|PRIVATE|AUTH(?!ORS?(?![A-Z])))/i;

export const SECRET_ASSIGNMENT_ARG_RE: RegExp = /(api[_-]?key|secret|token|password|passwd|credential|auth[_-]?token|bearer)=/i;

const CREDENTIAL_URI_RE: RegExp = /:\/\/([^\s:/$]+):([^\s/@$]+)@/g;

const CREDENTIAL_TOKEN_RE: RegExp = /(?:sk-[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{16,}|(?:api[_-]?key|password|secret|token)\s*[:=]\s*["']?[^\s"'$}{]{8,})/gi;

export const REPO_GIT_ENV_KEYS: ReadonlySet<string> = new Set<string>(["GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_COMMON_DIR", "GIT_CONFIG", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS", "GIT_DIR", "GIT_GRAFT_FILE", "GIT_IMPLICIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_NO_REPLACE_OBJECTS", "GIT_OBJECT_DIRECTORY", "GIT_PREFIX", "GIT_REPLACE_REF_BASE", "GIT_SHALLOW_FILE", "GIT_WORK_TREE"]);

/** Returns true iff an environment variable name looks like a secret, token, key, password, credential, cookie, private key, or auth variable (excluding AUTHOR/AUTHORS). */
export const isSensitiveEnvName = (name: string): boolean =>
  SENSITIVE_ENV_NAME_RE.test(name);

const shouldKeepEnvEntry = (key: string, inherit: "all" | "core" | "none", allowLionPrefix: boolean, explicitAllow: ReadonlySet<string>, extraPatterns: readonly string[]): boolean => {
  const explicitlyAllowed = explicitAllow.has(key);
  if (isSensitiveEnvName(key) && !(explicitlyAllowed)) {
    return false;
  }
  if (inherit === "all") {
    return true;
  }
  if (CORE_SUBPROCESS_ENV_KEYS.has(key) || explicitlyAllowed || (allowLionPrefix && key.startsWith("LION_"))) {
    return true;
  }
  return extraPatterns.some(((pat) => matchesRexEnvAllowlistEntry(key, pat)));
};

/** Filters subprocess environment variables using the unified CORE_SUBPROCESS_ENV_KEYS allowlist (including both PWD and LC_CTYPE) and fail-closed secret-name scrubbing. */
export const filterSafeSubprocessEnv = (sourceEnv: Readonly<Record<string, string | undefined>>, options: SafeSubprocessEnvOptions = {  }): Record<string, string> => {
  const inherit = options.inherit ?? "core";
  const allowLionPrefix = options.allowLionPrefix === true;
  const explicitAllow = new Set<string>((options.allowEnvKeys ?? []));
  const extraPatterns = options.extraAllowlist ?? [];
  const out = {  } as Record<string, string>;
  if (inherit !== "none") {
    for (const entry of Object.entries(sourceEnv)) {
      {
        const key = entry[0];
        const val = entry[1];
        if ((val !== undefined) && shouldKeepEnvEntry(key, inherit, allowLionPrefix, explicitAllow, extraPatterns)) {
          out[key] = val;
        }
      }
    }
  }
  if (options.extraEnv !== undefined) {
    for (const entry of Object.entries(options.extraEnv)) {
      out[entry[0]] = entry[1];
    }
  }
  return out;
};

/** Returns true iff a CLI argument contains an inline secret assignment such as API_KEY=... or token=.... */
export const containsSecretAssignmentArg = (arg: string): boolean =>
  SECRET_ASSIGNMENT_ARG_RE.test(arg);

/** Returns true iff text contains an embedded URI credential or API token secret pattern (ignoring ${VAR} placeholders). */
export const containsCredentialSecretPattern = (text: string): boolean => {
  CREDENTIAL_URI_RE.lastIndex = 0;
  CREDENTIAL_TOKEN_RE.lastIndex = 0;
  const uriHit = CREDENTIAL_URI_RE.test(text);
  const tokHit = CREDENTIAL_TOKEN_RE.test(text);
  return uriHit || tokHit;
};

/** Replaces embedded URI credentials and API token patterns in text with [REDACTED]. */
export const redactCredentialSecrets = (text: string): string => {
  CREDENTIAL_URI_RE.lastIndex = 0;
  CREDENTIAL_TOKEN_RE.lastIndex = 0;
  const step1 = text.replace(CREDENTIAL_URI_RE, "://[REDACTED]@");
  return step1.replace(CREDENTIAL_TOKEN_RE, "[REDACTED]");
};

/** Returns a copy of sourceEnv (defaulting to process.env) stripped of all 15 canonical repository-pinning GIT_* hook variables. */
export const cleanGitEnv = (sourceEnv?: Readonly<Record<string, string | undefined>>): NodeJS.ProcessEnv => {
  const base = sourceEnv ?? process.env;
  const pairs = [] as [string, string | undefined][];
  for (const entry of Object.entries((base as Record<string, string | undefined>))) {
    if (!((REPO_GIT_ENV_KEYS).has(entry[0]))) {
      (pairs).push(entry);
    }
  }
  return Object.fromEntries(pairs) as NodeJS.ProcessEnv;
};
