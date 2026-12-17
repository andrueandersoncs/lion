/**
 * Documentation coverage and runtime guarantee fact collectors for the declarative Lion policy gate.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GuaranteeErrorFact, GuaranteeLimitFact } from "./policy.ts";

const readIfExists = (absPath: string): string =>
  existsSync(absPath) ? readFileSync(absPath, "utf8") : "";

const MCP_TOOL_RE = /"?name"?:\s*"(lion_[a-z_]+)"/g;
const HTTP_ROUTE_RE = /(?:case\s+|pathname\s*===\s*)"(\/v1\/[a-z0-9/-]+)"/g;
const DEFAULT_CONST_RE =
  /export\s+const\s+(DEFAULT_[A-Z0-9_]+)\s*=\s*([0-9_]+(?:\s*\*\s*[0-9_]+)*)\s*;/g;
const ERROR_CODES_BLOCK_RE =
  /export\s+const\s+ERROR_CODES\s*=\s*\{([\s\S]*?)\}\s*as\s+const/;
const ERROR_CODE_ENTRY_RE =
  /code:\s*"([a-z0-9_]+)"[\s\S]*?retryable:\s*(true|false)[\s\S]*?status:\s*(\d+)/g;

const pushCsvVersions = (raw: string, pkg: string, out: [string, string][]) => {
  for (const v of raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)) {
    out.push([pkg, v]);
  }
};

const unwrapDocBlock = (
  stmt: unknown
):
  | { readonly kind: string; readonly payload: Record<string, unknown> }
  | undefined => {
  if (!Array.isArray(stmt) || stmt[0] !== "fact") {
    return undefined;
  }
  const atom = typeof stmt[1] === "string" ? stmt.slice(1) : stmt[1];
  if (!Array.isArray(atom) || atom[0] !== "doc_block") {
    return undefined;
  }
  const rawKind = atom[3];
  const kind =
    Array.isArray(rawKind) && rawKind[0] === "quote"
      ? String(rawKind[1])
      : typeof rawKind === "string"
        ? rawKind
        : undefined;
  if (kind === undefined) {
    return undefined;
  }
  const rawPayload = atom[4];
  const payload =
    Array.isArray(rawPayload) && rawPayload[0] === "quote"
      ? (rawPayload[1] as Record<string, unknown>)
      : (rawPayload as Record<string, unknown>);
  return payload ? { kind, payload } : undefined;
};

const collectUiReleaseTags = (
  node: unknown,
  cores: string[],
  clis: string[]
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiReleaseTags(item, cores, clis);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (typeof rec.release === "string") {
    cores.push(rec.release);
  }
  if (typeof rec.cliRelease === "string") {
    clis.push(rec.cliRelease);
  }
  for (const val of Object.values(rec)) {
    collectUiReleaseTags(val, cores, clis);
  }
};

export const extractReleaseGuidesFromModel = (
  relDoc: string
): [string, string][] => {
  const parsed = relDoc ? (JSON.parse(relDoc) as unknown) : null;
  if (!Array.isArray(parsed)) {
    return [];
  }
  const out: [string, string][] = [];
  let pendingCore: string[] = [];
  let pendingCli: string[] = [];
  for (const stmt of parsed.slice(1)) {
    const block = unwrapDocBlock(stmt);
    if (!block) {
      continue;
    }
    if (block.kind === "ui") {
      const cores: string[] = [];
      const clis: string[] = [];
      collectUiReleaseTags(block.payload.program, cores, clis);
      if (cores.length > 0 || clis.length > 0) {
        pendingCore = cores;
        pendingCli = clis;
      }
    } else if (block.kind === "example") {
      for (const raw of pendingCore) {
        pushCsvVersions(raw, "@lionlang/core", out);
      }
      for (const raw of pendingCli) {
        pushCsvVersions(raw, "@lionlang/cli", out);
      }
    }
  }
  return out;
};

export const collectDocsCoverageData = (repoRoot: string) => {
  const cliMcp = [
    readIfExists(join(repoRoot, "packages/cli/src/mcp.ts")),
    readIfExists(join(repoRoot, "packages/cli/src/mcp-protocol.ts")),
  ].join("\n");
  const cliServer = readIfExists(
    join(repoRoot, "packages/server/src/server.ts")
  );
  const cliDoc = readIfExists(
    join(repoRoot, "docs-model/pages/reference/cli.json")
  );
  const relDoc = readIfExists(
    join(repoRoot, "docs-model/pages/reference/releases.json")
  );
  const mcpTools = [
    ...new Set(
      [...cliMcp.matchAll(MCP_TOOL_RE)].map((m) => m[1] ?? "").filter(Boolean)
    ),
  ];
  const httpRoutes = [
    ...new Set(
      [...cliServer.matchAll(HTTP_ROUTE_RE)]
        .map((m) => m[1] ?? "")
        .filter(Boolean)
    ),
  ];
  const docCliMentions = [
    ...mcpTools.filter((tool) => cliDoc.includes(tool)),
    ...httpRoutes.filter((route) => cliDoc.includes(route)),
  ];
  return {
    cliSubcommands: [] as string[],
    docCliMentions,
    docReleaseGuides: extractReleaseGuidesFromModel(relDoc),
    httpRoutes,
    mcpTools,
  };
};

const evalIntProduct = (expr: string): number =>
  expr
    .split("*")
    .map((part) => Number(part.replaceAll("_", "").trim()))
    .reduce((acc, n) => acc * n, 1);

const parseCodeGuaranteesFromFile = (
  absPath: string,
  limitsOut: GuaranteeLimitFact[],
  errorsOut: GuaranteeErrorFact[]
): void => {
  if (!existsSync(absPath)) {
    return;
  }
  const text = readFileSync(absPath, "utf8");
  for (const match of text.matchAll(DEFAULT_CONST_RE)) {
    const name = match[1];
    const expr = match[2];
    if (name !== undefined && expr !== undefined) {
      limitsOut.push({ name, value: evalIntProduct(expr) });
    }
  }
  const block = ERROR_CODES_BLOCK_RE.exec(text)?.[1];
  if (block === undefined) {
    return;
  }
  for (const match of block.matchAll(ERROR_CODE_ENTRY_RE)) {
    const code = match[1];
    const status = Number(match[3] ?? "");
    if (code !== undefined && Number.isFinite(status)) {
      errorsOut.push({
        code,
        retryable: match[2] === "true",
        status,
      });
    }
  }
};

const collectUiGuarantees = (
  node: unknown,
  limitsOut: GuaranteeLimitFact[],
  errorsOut: GuaranteeErrorFact[]
): void => {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectUiGuarantees(item, limitsOut, errorsOut);
    }
    return;
  }
  if (typeof node !== "object" || node === null) {
    return;
  }
  const rec = node as Record<string, unknown>;
  if (
    typeof rec.guaranteeLimit === "string" &&
    rec.guaranteeValue !== undefined
  ) {
    const val = Number(rec.guaranteeValue);
    if (Number.isFinite(val)) {
      limitsOut.push({ name: rec.guaranteeLimit, value: val });
    }
  }
  if (
    typeof rec.guaranteeError === "string" &&
    rec.guaranteeStatus !== undefined &&
    rec.guaranteeRetryable !== undefined
  ) {
    const status = Number(rec.guaranteeStatus);
    const retryable =
      rec.guaranteeRetryable === true || rec.guaranteeRetryable === "true";
    if (Number.isFinite(status)) {
      errorsOut.push({ code: rec.guaranteeError, retryable, status });
    }
  }
  for (const val of Object.values(rec)) {
    collectUiGuarantees(val, limitsOut, errorsOut);
  }
};

export const parseDocGuarantees = (
  docPath: string,
  limitsOut: GuaranteeLimitFact[],
  errorsOut: GuaranteeErrorFact[]
): void => {
  if (!existsSync(docPath)) {
    return;
  }
  try {
    collectUiGuarantees(
      JSON.parse(readFileSync(docPath, "utf8")),
      limitsOut,
      errorsOut
    );
  } catch {
    // Ignore malformed doc files; docs verifier handles syntax errors.
  }
};

export const collectGuaranteeData = (repoRoot: string) => {
  const codeGuaranteeLimits: GuaranteeLimitFact[] = [];
  const codeGuaranteeErrors: GuaranteeErrorFact[] = [];
  const docGuaranteeLimits: GuaranteeLimitFact[] = [];
  const docGuaranteeErrors: GuaranteeErrorFact[] = [];
  for (const rel of ["packages/server/src/http-utils.ts"]) {
    parseCodeGuaranteesFromFile(
      join(repoRoot, rel),
      codeGuaranteeLimits,
      codeGuaranteeErrors
    );
  }
  parseDocGuarantees(
    join(repoRoot, "docs-model/pages/reference/guarantees.json"),
    docGuaranteeLimits,
    docGuaranteeErrors
  );
  return {
    codeGuaranteeErrors,
    codeGuaranteeLimits,
    docGuaranteeErrors,
    docGuaranteeLimits,
  };
};
