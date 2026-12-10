/**
 * Local-only, secret-redacted diagnostic bundle export for @lionlang/agent.
 */

import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { isSensitiveEnvName } from "@lionlang/rex/host-security";

interface SecretShapeRule {
  readonly keepGroup1: boolean;
  readonly pattern: RegExp;
}

export interface DiagnosticBundle {
  readonly createdAt: string;
  readonly envNames: readonly string[];
  readonly files: Readonly<Record<string, string>>;
  readonly localOnly: true;
  readonly outputPath?: string;
  readonly privacyWarning: string;
}

export interface DiagnosticBundleInput {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extraSecrets?: readonly string[];
  readonly homeDir?: string;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly outputPath?: string;
  readonly transcript: unknown;
}

export const DIAGNOSTIC_REDACTED = "[REDACTED]";

export const DIAGNOSTIC_PRIVACY_WARNING =
  "Local diagnostic bundle only (not uploaded). Secrets, auth headers, private keys, session nonces, and home-directory paths have been redacted, but conversation messages and tool outputs may still contain domain data—review before sharing.";

const MIN_SECRET_LENGTH = 6;

const NON_SECRET_LITERALS = new Set([
  "false",
  "no",
  "none",
  "null",
  "off",
  "on",
  "true",
  "yes",
]);

const ONLY_DIGITS_RE = /^\d+$/;

const START = "(?:(?<=\\\\[nrt])|(?<![A-Za-z0-9_]))";

const ASSIGNED_PREFIX = `${START}([A-Z0-9_]*(?:TOKEN|KEY|SECRET|PASSW|CREDENTIAL|AUTH(?!ORS?(?![A-Z])))[A-Z0-9_]*=`;

const SECRET_SHAPE_RULES: readonly SecretShapeRule[] = [
  {
    keepGroup1: false,
    pattern: new RegExp(`${START}sk-[A-Za-z0-9_-]{20,}`, "g"),
  },
  {
    keepGroup1: false,
    pattern: new RegExp(`${START}gh[pousr]_[A-Za-z0-9]{20,}`, "g"),
  },
  {
    keepGroup1: false,
    pattern: new RegExp(`${START}github_pat_[A-Za-z0-9_]{20,}`, "g"),
  },
  {
    keepGroup1: false,
    pattern: new RegExp(`${START}AKIA[0-9A-Z]{16}(?![A-Za-z0-9])`, "g"),
  },
  {
    keepGroup1: false,
    pattern: new RegExp(`${START}xox[abprs]-[A-Za-z0-9-]{10,}`, "g"),
  },
  {
    keepGroup1: false,
    pattern: new RegExp(
      `${START}eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}`,
      "g"
    ),
  },
  {
    keepGroup1: true,
    pattern: new RegExp(`${START}(bearer\\s+)[A-Za-z0-9._~+/=-]{16,}`, "gi"),
  },
  {
    keepGroup1: false,
    pattern:
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  },
  {
    keepGroup1: true,
    pattern: new RegExp(
      `${ASSIGNED_PREFIX}\\\\+")[^"\\\\\\n]{6,}(?=\\\\+")`,
      "g"
    ),
  },
  {
    keepGroup1: true,
    pattern: new RegExp(`${ASSIGNED_PREFIX}")[^"\\n]{6,}(?=")`, "g"),
  },
  {
    keepGroup1: true,
    pattern: new RegExp(`${ASSIGNED_PREFIX}')[^'\\n]{6,}(?=')`, "g"),
  },
  {
    keepGroup1: true,
    pattern: new RegExp(
      `${ASSIGNED_PREFIX}(?:\\\\+"|["'])?)[^\\s"'\\\\]{6,}`,
      "g"
    ),
  },
];

const isSubstantiveSecret = (value: string): boolean => {
  if (value.length < MIN_SECRET_LENGTH) {
    return false;
  }
  const lower = value.toLowerCase();
  if (
    NON_SECRET_LITERALS.has(lower) ||
    (ONLY_DIGITS_RE.test(value) && value.length < 12)
  ) {
    return false;
  }
  return true;
};

/** Unconditionally redacts a session steering nonce (including purely numeric hex nonces such as 16-digit decimals) and its JSON-escaped forms from diagnostic text. */
export const redactSessionNonce = (text: string, nonce: string): string => {
  if (nonce.length < MIN_SECRET_LENGTH) {
    return text;
  }
  let out = text.replaceAll(nonce, DIAGNOSTIC_REDACTED);
  const jsonEscaped = JSON.stringify(nonce).slice(1, -1);
  if (jsonEscaped !== nonce) {
    out = out.replaceAll(jsonEscaped, DIAGNOSTIC_REDACTED);
  }
  return out;
};

/** Collects substantive secret values from an environment map and explicit extras (such as session steering nonces). */
export const collectRedactionSecrets = (
  env: Readonly<Record<string, string | undefined>> = process.env,
  extraSecrets: readonly string[] = []
): readonly string[] => {
  const secrets = new Set<string>();
  for (const [key, rawValue] of Object.entries(env)) {
    if (
      rawValue !== undefined &&
      isSensitiveEnvName(key) &&
      isSubstantiveSecret(rawValue)
    ) {
      secrets.add(rawValue);
    }
  }
  for (const extra of extraSecrets) {
    if (isSubstantiveSecret(extra)) {
      secrets.add(extra);
    }
  }
  return Array.from(secrets);
};

const expandSecretForms = (secrets: readonly string[]): readonly string[] => {
  const forms = new Set<string>();
  for (const secret of secrets) {
    if (!isSubstantiveSecret(secret)) {
      continue;
    }
    forms.add(secret);
    const jsonEscaped = JSON.stringify(secret).slice(1, -1);
    if (jsonEscaped.length >= MIN_SECRET_LENGTH) {
      forms.add(jsonEscaped);
    }
    const doubleEscaped = JSON.stringify(jsonEscaped).slice(1, -1);
    if (doubleEscaped.length >= MIN_SECRET_LENGTH) {
      forms.add(doubleEscaped);
    }
  }
  return Array.from(forms).sort((a, b) => b.length - a.length);
};

const redactHomePaths = (text: string, homeDir: string): string => {
  const normalized = homeDir.replace(/\/+$/, "");
  if (normalized.length <= 1) {
    return text;
  }
  let out = text.replaceAll(normalized, "~");
  const jsonHome = JSON.stringify(normalized).slice(1, -1);
  if (jsonHome !== normalized) {
    out = out.replaceAll(jsonHome, "~");
  }
  const dashEncoded = normalized.replace(/[^A-Za-z0-9]/g, "-");
  if (dashEncoded.length > 2) {
    out = out.replaceAll(dashEncoded, "~");
  }
  return out;
};

/** Multi-pass redaction for diagnostic exports: raw/JSON-escaped secret values (longest-first), credential shapes, and home-directory paths. */
export const redactDiagnosticText = (
  text: string,
  options: {
    readonly homeDir?: string;
    readonly secrets?: readonly string[];
  } = {}
): string => {
  let out = text;
  for (const form of expandSecretForms(options.secrets ?? [])) {
    out = out.replaceAll(form, DIAGNOSTIC_REDACTED);
  }
  for (const rule of SECRET_SHAPE_RULES) {
    out = out.replace(
      rule.pattern,
      (_match: string, group1: string | undefined) =>
        rule.keepGroup1 && typeof group1 === "string"
          ? `${group1}${DIAGNOSTIC_REDACTED}`
          : DIAGNOSTIC_REDACTED
    );
  }
  const homeDir = options.homeDir ?? homedir();
  return redactHomePaths(out, homeDir);
};

/** Builds (and optionally writes with 0o600 permissions) a local-only, redacted diagnostic bundle. */
export const buildDiagnosticBundle = (
  input: DiagnosticBundleInput
): DiagnosticBundle => {
  const env = input.env ?? process.env;
  const secrets = collectRedactionSecrets(env, input.extraSecrets ?? []);
  const redactOpts = {
    ...(input.homeDir === undefined ? {} : { homeDir: input.homeDir }),
    secrets,
  };
  const envNames = Object.keys(env).sort();
  const createdAt = new Date().toISOString();
  const summaryJson = redactDiagnosticText(
    JSON.stringify(
      {
        createdAt,
        envNames,
        localOnly: true,
        metadata: input.metadata,
        privacyWarning: DIAGNOSTIC_PRIVACY_WARNING,
      },
      null,
      2
    ),
    redactOpts
  );
  const transcriptJson = redactDiagnosticText(
    JSON.stringify(input.transcript, null, 2),
    redactOpts
  );
  const files = {
    "summary.json": summaryJson,
    "transcript.json": transcriptJson,
  };
  if (input.outputPath !== undefined) {
    const dir = dirname(input.outputPath);
    mkdirSync(dir, { mode: 448, recursive: true });
    const bundlePayload = JSON.stringify(
      {
        createdAt,
        envNames,
        files,
        localOnly: true,
        privacyWarning: DIAGNOSTIC_PRIVACY_WARNING,
      },
      null,
      2
    );
    writeFileSync(input.outputPath, bundlePayload, {
      encoding: "utf8",
      mode: 384,
    });
    chmodSync(input.outputPath, 384);
  }
  return {
    createdAt,
    envNames,
    files,
    localOnly: true as const,
    ...(input.outputPath === undefined ? {} : { outputPath: input.outputPath }),
    privacyWarning: DIAGNOSTIC_PRIVACY_WARNING,
  };
};
